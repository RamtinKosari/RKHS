"""
Personal Bookshelf module for RKHS.

Scans Documents/Bookshelf/ on the server and exposes a JSON library plus
persistent per-book user metadata (rating, review, notes, tags, reading
status, current page / progress) backed by a JSON file on disk — the same
approach the Cinema module uses.

Library layout (mirrors Cinema):
  <root>/<Category>/<file.pdf>                  loose book file
  <root>/<Category>/<Book Folder>/              folder per book (cover,
      <file.pdf>, cover.jpg, author.txt...      author.txt, description.txt)
  <root>/<file.pdf>                             root acts as one category

Future hooks (RAG retrieval over pages): ``scan_library`` already records
``pageCount`` per book when pypdf is available; a page-text extraction pass
can reuse ``resolve_book_path`` + pypdf to index content without changing
any client-facing contract.
"""

import os
import re
import csv
import io
import json
import time
import shutil
import logging
import mimetypes
import threading
import uuid
import math

if __package__:
    from .bookshelf_translation import translation_languages, translate_selection
else:
    from bookshelf_translation import translation_languages, translate_selection

from flask import Blueprint, Response, abort, jsonify, request, send_file
from werkzeug.utils import secure_filename

_DEFAULT_ROOTS = ("Documents/Bookshelf",)
_BOOK_EXTS = {"pdf", "epub"}
_IMAGE_EXTS = {"jpg", "jpeg", "png", "webp"}
_COVER_MAX_BYTES = 20 * 1024 * 1024  # 20 MB safety cap on cover uploads
_ALLOWED_STATUS = {"none", "plan", "reading", "completed", "dropped"}
_STATE_SAVE_LOCK = threading.Lock()
_STATE_TRANSACTION_LOCK = threading.RLock()

try:  # Optional dependency — page counts are best-effort.
    from pypdf import PdfReader as _PdfReader  # type: ignore
except Exception:  # pragma: no cover
    try:
        from PyPDF2 import PdfReader as _PdfReader  # type: ignore
    except Exception:
        _PdfReader = None

mimetypes.add_type("application/pdf", ".pdf")
mimetypes.add_type("application/epub+zip", ".epub")


def _slugify(text: str) -> str:
    """Generate a URL-safe id from a string."""
    text = (text or "").strip().lower()
    text = re.sub(r"[^a-z0-9]+", "-", text)
    return text.strip("-") or "book"


def _human_size(num: int) -> str:
    if num < 1024:
        return f"{num} B"
    if num < 1024 * 1024:
        return f"{num / 1024:.1f} KB"
    if num < 1024 * 1024 * 1024:
        return f"{num / (1024 * 1024):.1f} MB"
    return f"{num / (1024 * 1024 * 1024):.2f} GB"


def _read_text(path: str) -> str | None:
    try:
        with open(path, "r", encoding="utf-8") as f:
            return f.read().strip()
    except (OSError, UnicodeDecodeError):
        return None


def _file_safe_join(base: str, *parts: str) -> str | None:
    """Join paths under base, rejecting escape attempts."""
    base_abs = os.path.abspath(base)
    candidate = os.path.abspath(os.path.join(base_abs, *parts))
    if os.path.commonpath([base_abs, candidate]) != base_abs:
        return None
    return candidate


def _parse_title(stem: str) -> dict:
    """Parse ``Title (YYYY)`` / ``Title YYYY`` style names into title + year.

    Also picks up an optional ``Author - Title`` / ``Title - Author``
    ambiguity by NOT guessing: authors come from sidecar files or the
    state store instead. Keeps titles predictable.
    """
    name = (stem or "").strip()
    year = None
    title = name
    m = re.search(r"\((\d{4})\)\s*$", name)
    if m:
        year = int(m.group(1))
        title = name[: m.start()].strip()
    else:
        m = re.search(r"[\s_\-]((?:19|20)\d{2})[\s_\-]", name)
        if m:
            year = int(m.group(1))
            title = name[: m.start()].strip()
    title = title.replace(".", " ").replace("_", " ").strip()
    title = re.sub(r"\s+", " ", title).strip("-")
    if not title:
        title = name
    return {"title": title, "year": year}


def _pdf_page_count(path: str) -> int | None:
    """Best-effort page count via pypdf; returns None when unavailable."""
    if _PdfReader is None or not path.lower().endswith(".pdf"):
        return None
    try:
        reader = _PdfReader(path)
        return len(reader.pages)
    except Exception:
        return None


class StateStore:
    """JSON-backed store for per-book user metadata (thread-safe enough)."""

    def __init__(self, path: str):
        self.path = path
        self._cache: dict | None = None

    def _load(self) -> dict:
        if self._cache is not None:
            return self._cache
        if not os.path.exists(self.path):
            self._cache = {}
            return self._cache
        try:
            with open(self.path, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict):
                    self._cache = data
                    return data
        except (OSError, json.JSONDecodeError):
            pass
        self._cache = {}
        return self._cache

    def _save(self) -> None:
        data = self._cache if self._cache is not None else {}
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        with _STATE_SAVE_LOCK:
            tmp = self.path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=2, ensure_ascii=False)
            os.replace(tmp, self.path)

    def get(self, book_id: str) -> dict:
        return self._load().get(book_id, {})

    def all(self) -> dict:
        return dict(self._load())

    def upsert(self, book_id: str, patch: dict) -> dict:
        with _STATE_TRANSACTION_LOCK:
            data = self._load()
            existing = data.get(book_id, {})
            merged = {**existing, **patch}
            merged["updatedAt"] = int(time.time())
            merged.setdefault("createdAt", merged["updatedAt"])
            data[book_id] = merged
            self._save()
            return merged

    def delete(self, book_id: str) -> bool:
        with _STATE_TRANSACTION_LOCK:
            data = self._load()
            if book_id in data:
                del data[book_id]
                self._save()
                return True
            return False

    def replace_all(self, data: dict) -> None:
        """Overwrite the whole store atomically (used for key migrations)."""
        with _STATE_TRANSACTION_LOCK:
            self._cache = dict(data)
            self._save()


# ------------------------------------------------------------------ #
# Library scanning
# ------------------------------------------------------------------ #


def _is_scannable_book(filename: str) -> bool:
    if not filename or filename.startswith("."):
        return False
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    return ext in _BOOK_EXTS


def _is_image(filename: str) -> bool:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    return ext in _IMAGE_EXTS


def _list_subdirs(folder: str) -> list[str]:
    if not os.path.isdir(folder):
        return []
    return sorted(
        e for e in os.listdir(folder)
        if not e.startswith(".")
        and e.lower() not in {".ds_store", "thumbs.db"}
        and os.path.isdir(os.path.join(folder, e))
    )


def _list_books(folder: str) -> list[str]:
    if not os.path.isdir(folder):
        return []
    return sorted(
        e for e in os.listdir(folder)
        if _is_scannable_book(e) and os.path.isfile(os.path.join(folder, e))
    )


def _detect_cover(folder: str, book_stem: str | None = None) -> str | None:
    """Find cover artwork. Prefers ``cover.<ext>`` / ``poster.<ext>`` /
    ``folder.<ext>``, then ``<slug>.cover.<ext>`` for loose files, then any
    image in the folder."""
    names: list[str] = ["cover", "poster", "folder", "front"]
    candidates: list[str] = []
    if book_stem:
        slug = _slugify(book_stem)
        candidates += [f"{slug}.{n}.{ext}" for n in names for ext in _IMAGE_EXTS]
    candidates += [f"{n}.{ext}" for n in names for ext in _IMAGE_EXTS]
    for name in candidates:
        full = os.path.join(folder, name)
        if os.path.isfile(full):
            return name
    for e in sorted(os.listdir(folder)):
        if _is_image(e) and not e.startswith("."):
            return e
    return None


def _scan_book_file(dir_abs: str, dir_rel: str, category: str, filename: str,
                    folder_cover: str | None = None,
                    author: str | None = None,
                    description: str | None = None) -> dict:
    """Build a normalized book item for one PDF/EPUB file."""
    stem, ext = os.path.splitext(filename)
    ext = ext.lstrip(".").lower()
    full = os.path.join(dir_abs, filename)
    try:
        size = os.path.getsize(full)
    except OSError:
        size = 0
    parsed = _parse_title(stem)
    item_rel = f"{dir_rel}/{stem}".replace("\\", "/")
    file_rel = f"{dir_rel}/{filename}".replace("\\", "/")
    slug = _slugify(item_rel)
    cover = _detect_cover(dir_abs, stem) or folder_cover
    return {
        "id": slug,
        "title": parsed["title"],
        "author": author,
        "year": parsed["year"],
        "format": ext,
        "category": category,
        "path": file_rel,
        "dirPath": dir_rel.replace("\\", "/"),
        "filename": filename,
        "cover": cover,
        "description": description or "",
        "size": _human_size(size),
        "sizeBytes": size,
        "pageCount": _pdf_page_count(full),
    }


def scan_library(upload_folder: str, roots) -> list[dict]:
    """Walk configured roots recursively and return a normalized book library.

    Categories are nested: every directory under a root becomes a (sub)shelf
    and its ``category`` field is the slash-joined path from the root, e.g.
    ``"Educational/Machine Learning"``. Root-level books use ``""``.
    """
    items: list[dict] = []

    def _join_rel(root_rel: str, cat: str) -> str:
        if cat:
            return f"{root_rel}/{cat}".replace("\\", "/")
        return root_rel.replace("\\", "/")

    def scan_dir(dir_abs: str, cat: str, root_rel: str) -> None:
        folder_author = _read_text(os.path.join(dir_abs, "author.txt"))
        folder_desc = (
            _read_text(os.path.join(dir_abs, "description.txt"))
            or _read_text(os.path.join(dir_abs, "overview.txt"))
        )
        books = _list_books(dir_abs)
        dir_rel = _join_rel(root_rel, cat)
        folder_cover = _detect_cover(dir_abs)
        if len(books) == 1:
            # Folder-per-book layout: sidecars + cover belong to the book.
            items.append(_scan_book_file(
                dir_abs, dir_rel, cat, books[0],
                folder_cover=folder_cover,
                author=folder_author, description=folder_desc,
            ))
        else:
            for b in books:
                items.append(_scan_book_file(
                    dir_abs, dir_rel, cat, b,
                    folder_cover=_detect_cover(dir_abs, os.path.splitext(b)[0]) or folder_cover,
                    author=folder_author, description=folder_desc,
                ))
        for sub in _list_subdirs(dir_abs):
            scan_dir(os.path.join(dir_abs, sub), f"{cat}/{sub}" if cat else sub, root_rel)

    for root_rel in roots or _DEFAULT_ROOTS:
        root_abs = _file_safe_join(upload_folder, root_rel.replace("\\", "/"))
        if not root_abs or not os.path.isdir(root_abs):
            continue
        scan_dir(root_abs, "", root_rel)

    items.sort(key=lambda b: ((b.get("title") or "").lower()))
    return items


def all_shelves(upload_folder: str, roots) -> list[str]:
    """Every directory under the roots — including EMPTY ones — as slash-joined
    paths relative to the root. This is what makes freshly created shelves
    visible before any book is dropped inside."""
    out: set[str] = set()
    ignored = {".ds_store", "thumbs.db"}
    for root_rel in roots or _DEFAULT_ROOTS:
        root_abs = _file_safe_join(upload_folder, root_rel.replace("\\", "/"))
        if not root_abs or not os.path.isdir(root_abs):
            continue
        for dirpath, dirnames, _files in os.walk(root_abs):
            dirnames[:] = sorted(
                d for d in dirnames
                if not d.startswith(".") and d.lower() not in ignored
            )
            rel = os.path.relpath(dirpath, root_abs)
            if rel == ".":
                continue
            out.add(rel.replace(os.sep, "/"))
    return sorted(out)


def resolve_book_path(upload_folder: str, roots, book_id: str, file_path: str | None = None):
    """Return absolute path to a book file if it's actually inside the library."""
    library = scan_library(upload_folder, roots)
    book = next((b for b in library if b["id"] == book_id), None)
    if not book:
        return None
    rel = (file_path or book["path"]).replace("\\", "/")
    if rel != book["path"]:
        return None
    full = _file_safe_join(upload_folder, rel)
    if not full or not os.path.isfile(full):
        return None
    for root in roots or _DEFAULT_ROOTS:
        root_abs = os.path.abspath(os.path.join(upload_folder, root.replace("\\", "/")))
        if os.path.commonpath([root_abs, full]) == root_abs:
            return full
    return None


# ------------------------------------------------------------------ #
# Export helpers
# ------------------------------------------------------------------ #


def export_state(state: dict, library: list[dict], fmt: str) -> tuple[str, str]:
    """Serialize reading state to json / csv / markdown. Returns (filename, body)."""
    index = {b["id"]: b for b in library}
    stamp = time.strftime("%Y%m%d")

    if fmt == "json":
        payload = {
            "exportedAt": int(time.time()),
            "books": [
                {"id": k, **v} for k, v in state.items()
            ],
        }
        return f"bookshelf-state-{stamp}.json", json.dumps(payload, indent=2, ensure_ascii=False)

    rows = []
    for bid, s in state.items():
        b = index.get(bid, {})
        rows.append({
            "title": b.get("title", bid),
            "category": b.get("category", ""),
            "status": s.get("status", "none"),
            "rating": s.get("rating", ""),
            "currentPage": s.get("currentPage", ""),
            "pageCount": b.get("pageCount") or s.get("pageCount") or "",
            "review": s.get("review", ""),
            "notes": s.get("notes", ""),
            "tags": ",".join(s.get("tags") or []),
        })

    if fmt == "csv":
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fieldnames=list(rows[0].keys()) if rows else
                                ["title", "category", "status", "rating", "currentPage",
                                 "pageCount", "review", "notes", "tags"])
        writer.writeheader()
        writer.writerows(rows)
        return f"bookshelf-state-{stamp}.csv", buf.getvalue()

    lines = ["# Bookshelf", ""]
    for r in rows:
        stars = ""
        if isinstance(r["rating"], (int, float)) and r["rating"] != "":
            stars = " " + "★" * max(1, round(float(r["rating"]) / 2))
        lines.append(f"## {r['title']}{stars}")
        meta = [r["category"], r["status"]]
        if r["currentPage"] != "" and r["pageCount"] != "":
            meta.append(f"page {r['currentPage']}/{r['pageCount']}")
        lines.append("*" + " · ".join(m for m in meta if m) + "*")
        if r["tags"]:
            lines.append(f"Tags: {r['tags']}")
        if r["review"]:
            lines.append("")
            lines.append(r["review"])
        if r["notes"]:
            lines.append("")
            lines.append(f"> {r['notes']}")
        lines.append("")
    return f"bookshelf-state-{stamp}.md", "\n".join(lines)


def _compute_book_id(root_rel: str, cat: str, stem: str) -> str:
    """Replicate the scanner's id derivation (used by shelf-rename migration)."""
    dir_rel = f"{root_rel}/{cat}".replace("\\", "/") if cat else root_rel.replace("\\", "/")
    return _slugify(f"{dir_rel}/{stem}")


# ------------------------------------------------------------------ #
# Blueprint
# ------------------------------------------------------------------ #


def make_blueprint(get_upload_folder, get_roots=None) -> Blueprint:
    """Build the Flask blueprint for the Bookshelf tab."""
    bp = Blueprint("bookshelf", __name__, url_prefix="/api/bookshelf")
    roots_getter = get_roots or (lambda: _DEFAULT_ROOTS)
    state_path_holder = {"path": None}

    def _state_path() -> str:
        if state_path_holder["path"] is None:
            state_path_holder["path"] = os.path.join(
                get_upload_folder(), ".bookshelf_state.json"
            )
        return state_path_holder["path"]

    def _state_store() -> StateStore:
        return StateStore(_state_path())

    def _library() -> list[dict]:
        return scan_library(get_upload_folder(), roots_getter())

    def _get_book(book_id: str) -> dict | None:
        return next((b for b in _library() if b["id"] == book_id), None)

    # ------------------------- Routes -------------------------

    @bp.get("/library")
    def library():
        try:
            items = _library()
        except Exception as exc:
            return jsonify({"error": f"Failed to scan library: {exc}"}), 500
        state = _state_store().all()
        for b in items:
            st = dict(state.get(b["id"], {}))
            st.pop("annotations", None)
            st.pop("research", None)
            if not b.get("pageCount"):
                b["pageCount"] = st.get("pageCount")
            b["state"] = st
        categories = sorted({b["category"] for b in items if b["category"]})
        shelves = all_shelves(get_upload_folder(), roots_getter())
        return jsonify({
            "items": items,
            "count": len(items),
            "categories": categories,
            "shelves": shelves,
        })

    @bp.get("/state")
    def get_state():
        return jsonify({"state": _state_store().all()})

    @bp.get("/research/<book_id>")
    def get_research(book_id):
        if not _get_book(book_id):
            return jsonify({"error": "Book not found"}), 404
        state = _state_store().get(book_id)
        return jsonify({"annotations": state.get("annotations", []), "research": state.get("research", {})})

    @bp.put("/research/<book_id>")
    def save_research(book_id):
        if not _get_book(book_id):
            return jsonify({"error": "Book not found"}), 404
        data = request.get_json(silent=True) or {}
        fields = ("citation", "summary", "findings", "limitations", "questions")
        if not isinstance(data, dict) or any(not isinstance(data.get(k, ""), str) for k in fields):
            return jsonify({"error": "Research fields must be text"}), 400
        if any(len(data.get(k, "")) > 12000 for k in fields):
            return jsonify({"error": "Research fields are limited to 12000 characters"}), 400
        research = {k: data.get(k, "") for k in fields}
        _state_store().upsert(book_id, {"research": research})
        return jsonify({"research": research})

    @bp.post("/research/<book_id>/annotations")
    def add_annotation(book_id):
        if not _get_book(book_id):
            return jsonify({"error": "Book not found"}), 404
        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict):
            return jsonify({"error": "Invalid annotation"}), 400
        page = data.get("page")
        quote, comment = data.get("quote", ""), data.get("comment", "")
        color, rects = data.get("color", "yellow"), data.get("rects", [])
        if (type(page) is not int or not 1 <= page <= 1000000
                or not isinstance(quote, str) or len(quote) > 4000
                or not isinstance(comment, str) or len(comment) > 12000
                or color not in ("yellow", "green", "blue", "pink")
                or not isinstance(rects, list) or len(rects) > 300
                or not (quote.strip() and rects or comment.strip())):
            return jsonify({"error": "Invalid annotation"}), 400
        for rect in rects:
            if not isinstance(rect, dict):
                return jsonify({"error": "Invalid highlight position"}), 400
            values = [rect.get(k) for k in ("x", "y", "width", "height")]
            if (any(type(v) not in (int, float) or not math.isfinite(v) for v in values)
                    or any(v < 0 or v > 1 for v in values)
                    or values[0] + values[2] > 1.001 or values[1] + values[3] > 1.001
                    or values[2] == 0 or values[3] == 0):
                return jsonify({"error": "Invalid highlight position"}), 400
        annotation = {"id": uuid.uuid4().hex, "page": page, "quote": quote, "comment": comment,
                      "color": color, "rects": rects, "createdAt": int(time.time())}
        with _STATE_TRANSACTION_LOCK:
            store = _state_store()
            annotations = list(store.get(book_id).get("annotations", []))
            if len(annotations) >= 500:
                return jsonify({"error": "Annotation limit reached"}), 400
            annotations.append(annotation)
            store.upsert(book_id, {"annotations": annotations})
        return jsonify({"annotation": annotation}), 201

    @bp.patch("/research/<book_id>/annotations/<annotation_id>")
    @bp.delete("/research/<book_id>/annotations/<annotation_id>")
    def change_annotation(book_id, annotation_id):
        if not _get_book(book_id):
            return jsonify({"error": "Book not found"}), 404
        data = request.get_json(silent=True) or {}
        if request.method == "PATCH" and (
            not isinstance(data, dict) or not isinstance(data.get("comment", ""), str)
            or len(data.get("comment", "")) > 12000
            or data.get("color", "yellow") not in ("yellow", "green", "blue", "pink")
        ):
            return jsonify({"error": "Invalid annotation"}), 400
        with _STATE_TRANSACTION_LOCK:
            store = _state_store()
            annotations = list(store.get(book_id).get("annotations", []))
            index = next((i for i, a in enumerate(annotations) if a.get("id") == annotation_id), None)
            if index is None:
                return jsonify({"error": "Annotation not found"}), 404
            if request.method == "DELETE":
                annotations.pop(index)
            else:
                annotations[index] = {**annotations[index], **{k: data[k] for k in ("comment", "color") if k in data}}
            store.upsert(book_id, {"annotations": annotations})
        return jsonify({"annotations": annotations})

    @bp.get("/translate/languages")
    def translate_languages():
        return jsonify(translation_languages())

    @bp.post("/translate")
    def translate_text():
        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict):
            return jsonify({"error": "Invalid request"}), 400
        try:
            result = translate_selection(data.get("text"), data.get("source"), data.get("target"))
            return jsonify({"text": result})
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        except RuntimeError as exc:
            return jsonify({"error": str(exc)}), 503

    @bp.get("/state/<book_id>")
    def get_one_state(book_id):
        return jsonify({"state": _state_store().get(book_id)})

    @bp.post("/state/<book_id>")
    def upsert_state(book_id):
        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict) or any(k in data for k in ("annotations", "research")):
            return jsonify({"error": "Use the research endpoints for annotations and reviews"}), 400
        if "status" in data and data["status"] not in _ALLOWED_STATUS:
            return jsonify({"error": f"status must be one of {sorted(_ALLOWED_STATUS)}"}), 400
        if "rating" in data and data["rating"] is not None:
            try:
                r = float(data["rating"])
            except (TypeError, ValueError):
                return jsonify({"error": "rating must be a number"}), 400
            if r < 0 or r > 10:
                return jsonify({"error": "rating must be between 0 and 10"}), 400
            data["rating"] = r
        for int_field in ("currentPage", "pageCount"):
            if int_field in data and data[int_field] is not None:
                try:
                    v = int(data[int_field])
                except (TypeError, ValueError):
                    return jsonify({"error": f"{int_field} must be an integer"}), 400
                data[int_field] = max(0, v)
        if "tags" in data and data["tags"] is not None:
            if not isinstance(data["tags"], list):
                return jsonify({"error": "tags must be an array"}), 400
        merged = _state_store().upsert(book_id, data)
        return jsonify({"state": merged})

    @bp.delete("/state/<book_id>")
    def delete_state(book_id):
        ok = _state_store().delete(book_id)
        return jsonify({"deleted": ok})

    @bp.get("/file/<book_id>")
    def serve_book(book_id):
        """Serve the book bytes inline (for react-pdf / downloads)."""
        file_path = request.args.get("file") or None
        abs_path = resolve_book_path(get_upload_folder(), roots_getter(), book_id, file_path)
        if not abs_path:
            abort(404)
        download = request.args.get("download") in ("1", "true", "yes")
        mimetype, _ = mimetypes.guess_type(abs_path)
        if download:
            return send_file(
                abs_path,
                mimetype=mimetype or "application/octet-stream",
                as_attachment=True,
                download_name=os.path.basename(abs_path),
            )
        response = send_file(abs_path, mimetype=mimetype, conditional=True)
        response.headers["Accept-Ranges"] = "bytes"
        return response

    @bp.get("/cover/<book_id>")
    def serve_cover(book_id):
        book = _get_book(book_id)
        if not book:
            abort(404)
        name = request.args.get("name") or book.get("cover")
        if not name:
            abort(404)
        base = _file_safe_join(get_upload_folder(), book.get("dirPath") or "")
        if not base or not os.path.isdir(base):
            abort(404)
        safe_name = secure_filename(name)
        target = _file_safe_join(base, safe_name)
        if not target or not os.path.isfile(target):
            abort(404)
        mimetype, _ = mimetypes.guess_type(target)
        try:
            stat = os.stat(target)
            etag = f'W/"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
        except OSError:
            etag = None
        response = send_file(target, mimetype=mimetype, conditional=True)
        if etag:
            response.headers["ETag"] = etag
        response.headers["Cache-Control"] = "no-cache, must-revalidate"
        return response

    @bp.post("/cover/<book_id>")
    def upload_cover(book_id):
        """Upload a cover image. Form fields: ``file`` (image)."""
        book = _get_book(book_id)
        if not book:
            return jsonify({"error": "Book not found"}), 404
        upload = request.files.get("file")
        if not upload or not upload.filename:
            return jsonify({"error": "No file provided"}), 400
        original = secure_filename(upload.filename)
        ext = original.rsplit(".", 1)[-1].lower() if "." in original else ""
        if ext not in _IMAGE_EXTS:
            return jsonify({"error": f"Unsupported image type: .{ext}"}), 400
        base = _file_safe_join(get_upload_folder(), book.get("dirPath") or "")
        if not base or not os.path.isdir(base):
            return jsonify({"error": "Book folder missing on disk"}), 404
        # Loose-file book (file directly in a shared folder): prefix the
        # cover with the book slug so it doesn't leak onto sibling books.
        parent_listing_has_multiple = len(_list_books(base)) > 1
        if parent_listing_has_multiple:
            target_name = f"{book['id']}.cover.{ext}"
        else:
            target_name = f"cover.{ext}"
        target_path = os.path.join(base, target_name)
        try:
            upload.seek(0, os.SEEK_END)
            if upload.tell() > _COVER_MAX_BYTES:
                return jsonify({"error": "Cover image too large (max 20 MB)"}), 400
            upload.seek(0)
            upload.save(target_path)
        except OSError as exc:
            return jsonify({"error": f"Failed to write file: {exc}"}), 500
        return jsonify({"ok": True, "name": target_name})

    @bp.delete("/cover/<book_id>")
    def delete_cover(book_id):
        book = _get_book(book_id)
        if not book:
            return jsonify({"error": "Book not found"}), 404
        base = _file_safe_join(get_upload_folder(), book.get("dirPath") or "")
        if not base or not os.path.isdir(base):
            return jsonify({"error": "Book folder missing on disk"}), 404
        removed = []
        candidates = [f"{book['id']}.cover.{e}" for e in _IMAGE_EXTS]
        candidates += [f"cover.{e}" for e in _IMAGE_EXTS]
        for name in candidates:
            p = os.path.join(base, name)
            if os.path.isfile(p):
                try:
                    os.remove(p)
                    removed.append(name)
                except OSError:
                    pass
        return jsonify({"ok": True, "removed": removed})

    @bp.post("/folders")
    def create_folder():
        """Create a nested shelf folder.

        JSON body: ``{"path": "Educational/Machine Learning"}`` — relative to
        a bookshelf root. Intermediate folders are created as needed.
        """
        data = request.get_json(silent=True) or {}
        raw = (data.get("path") or "").strip().replace("\\", "/")
        segments = [s.strip() for s in raw.split("/") if s.strip()]
        if not segments:
            return jsonify({"error": "path is required"}), 400
        if any(s in {".", ".."} for s in segments):
            return jsonify({"error": "Invalid path segment"}), 400
        safe_segments = [secure_filename(s) for s in segments]
        if any(not s for s in safe_segments):
            return jsonify({"error": "Folder name contains invalid characters"}), 400

        for root in roots_getter() or _DEFAULT_ROOTS:
            root_abs = _file_safe_join(get_upload_folder(), root.replace("\\", "/"))
            if not root_abs or not os.path.isdir(root_abs):
                continue
            candidate = _file_safe_join(root_abs, *safe_segments)
            if not candidate:
                continue
            try:
                os.makedirs(candidate, exist_ok=True)
            except OSError as exc:
                return jsonify({"error": f"Failed to create folder: {exc}"}), 500
            return jsonify({"ok": True, "path": "/".join(safe_segments)})
        return jsonify({"error": "No bookshelf root available"}), 400

    # ------------------------- Shelf metadata -------------------------
    #
    # Per-shelf extras (tags / notes / todo list / photo flag) live in
    # ``.bookshelf_shelves.json`` keyed by shelf path. The photo itself is
    # stored centrally under ``<uploads>/.bookshelf-art/<slug>.<ext>``
    # (dot-folder → ignored by every scanner and the Storage tab).

    def _shelf_meta_store() -> StateStore:
        return StateStore(os.path.join(get_upload_folder(), ".bookshelf_shelves.json"))

    def _shelf_art_dir() -> str:
        d = os.path.join(get_upload_folder(), ".bookshelf-art")
        os.makedirs(d, exist_ok=True)
        return d

    def _norm_shelf_path(raw) -> str | None:
        """Normalize a client-supplied shelf path; None if invalid."""
        raw = (raw or "").strip().replace("\\", "/")
        parts = [p.strip() for p in raw.split("/") if p.strip()]
        safe: list[str] = []
        for p in parts:
            if p in {".", ".."}:
                return None
            sp = secure_filename(p)
            if not sp:
                return None
            safe.append(sp)
        return "/".join(safe)

    @bp.get("/shelves-meta")
    def get_shelves_meta():
        return jsonify({"meta": _shelf_meta_store().all()})

    @bp.post("/shelf-meta")
    def post_shelf_meta():
        data = request.get_json(silent=True) or {}
        path = _norm_shelf_path(data.get("path"))
        if path is None:
            return jsonify({"error": "Invalid shelf path"}), 400
        patch = data.get("patch") or {}
        allowed: dict = {}
        if "tags" in patch:
            if not isinstance(patch["tags"], list):
                return jsonify({"error": "tags must be an array"}), 400
            allowed["tags"] = [str(t).strip()[:100] for t in patch["tags"] if str(t).strip()]
        if "notes" in patch:
            allowed["notes"] = str(patch["notes"] or "")[:20000]
        if "todos" in patch:
            if not isinstance(patch["todos"], list):
                return jsonify({"error": "todos must be an array"}), 400
            cleaned: list[dict] = []
            for t in patch["todos"]:
                if not isinstance(t, dict):
                    continue
                text = str(t.get("text") or "").strip()
                if not text:
                    continue
                cleaned.append({
                    "id": str(t.get("id") or f"t{int(time.time() * 1000)}"),
                    "text": text[:500],
                    "done": bool(t.get("done")),
                })
            allowed["todos"] = cleaned
        merged = _shelf_meta_store().upsert(path, allowed)
        return jsonify({"meta": merged})

    @bp.get("/shelf-photo")
    def serve_shelf_photo():
        path = _norm_shelf_path(request.args.get("path"))
        if path is None:
            abort(404)
        slug = _slugify(path) if path else "_root"
        for ext in _IMAGE_EXTS:
            full = os.path.join(_shelf_art_dir(), f"{slug}.{ext}")
            if os.path.isfile(full):
                mimetype, _ = mimetypes.guess_type(full)
                response = send_file(full, mimetype=mimetype, conditional=True)
                try:
                    stat = os.stat(full)
                    response.headers["ETag"] = f'W/"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
                except OSError:
                    pass
                response.headers["Cache-Control"] = "no-cache, must-revalidate"
                return response
        abort(404)

    @bp.post("/shelf-photo")
    def upload_shelf_photo():
        path = _norm_shelf_path(request.form.get("path"))
        if path is None:
            return jsonify({"error": "Invalid shelf path"}), 400
        upload = request.files.get("file")
        if not upload or not upload.filename:
            return jsonify({"error": "No file provided"}), 400
        original = secure_filename(upload.filename)
        ext = original.rsplit(".", 1)[-1].lower() if "." in original else ""
        if ext not in _IMAGE_EXTS:
            return jsonify({"error": f"Unsupported image type: .{ext}"}), 400
        slug = _slugify(path) if path else "_root"
        # Remove other extensions first so exactly one variant exists.
        for e in _IMAGE_EXTS:
            stale = os.path.join(_shelf_art_dir(), f"{slug}.{e}")
            if os.path.isfile(stale):
                try:
                    os.remove(stale)
                except OSError:
                    pass
        target = os.path.join(_shelf_art_dir(), f"{slug}.{ext}")
        try:
            upload.seek(0, os.SEEK_END)
            if upload.tell() > _COVER_MAX_BYTES:
                return jsonify({"error": "Image too large (max 20 MB)"}), 400
            upload.seek(0)
            upload.save(target)
        except OSError as exc:
            return jsonify({"error": f"Failed to write file: {exc}"}), 500
        meta_store = _shelf_meta_store()
        merged = meta_store.upsert(path, {"photo": True})
        return jsonify({"ok": True, "meta": merged, "version": int(os.stat(target).st_mtime)})

    @bp.delete("/shelf-photo")
    def delete_shelf_photo():
        path = _norm_shelf_path(request.args.get("path"))
        if path is None:
            return jsonify({"error": "Invalid shelf path"}), 400
        slug = _slugify(path) if path else "_root"
        removed = []
        for ext in _IMAGE_EXTS:
            full = os.path.join(_shelf_art_dir(), f"{slug}.{ext}")
            if os.path.isfile(full):
                try:
                    os.remove(full)
                    removed.append(f"{slug}.{ext}")
                except OSError:
                    pass
        meta_store = _shelf_meta_store()
        merged = meta_store.upsert(path, {"photo": False})
        return jsonify({"ok": True, "removed": removed, "meta": merged})

    # ------------------------- Book upload -------------------------

    @bp.post("/upload")
    def upload_books():
        """Upload PDF/EPUB file(s) into a shelf.

        Form fields: ``path`` (shelf path, empty = root) and ``files``
        (one or more). Duplicate names get a `` (1)`` suffix like the
        Storage tab.
        """
        shelf = _norm_shelf_path(request.form.get("path"))
        if shelf is None:
            return jsonify({"error": "Invalid shelf path"}), 400
        target = None
        for root_rel in roots_getter() or _DEFAULT_ROOTS:
            root_abs = _file_safe_join(get_upload_folder(), root_rel.replace("\\", "/"))
            if not root_abs or not os.path.isdir(root_abs):
                continue
            segs = [s for s in shelf.split("/") if s]
            cand = _file_safe_join(root_abs, *segs) if segs else root_abs
            if cand and os.path.isdir(cand):
                target = cand
                break
        if not target:
            return jsonify({"error": "Shelf folder not found on disk — create it first"}), 404

        uploads = request.files.getlist("files")
        if not uploads:
            single = request.files.get("file")
            if single and single.filename:
                uploads = [single]
        saved: list[str] = []
        skipped: list[str] = []
        for up in uploads:
            if not up or not up.filename:
                continue
            original = secure_filename(up.filename)
            ext = original.rsplit(".", 1)[-1].lower() if "." in original else ""
            if ext not in _BOOK_EXTS:
                skipped.append(up.filename)
                continue
            dest = os.path.join(target, original)
            base, dot_ext = os.path.splitext(original)
            counter = 1
            while os.path.exists(dest):
                dest = os.path.join(target, f"{base} ({counter}){dot_ext}")
                counter += 1
            try:
                up.save(dest)
            except OSError as exc:
                return jsonify({"error": f"Failed to write file: {exc}"}), 500
            saved.append(os.path.basename(dest))
        if not saved:
            return jsonify({
                "error": "No valid PDF/EPUB files were provided",
                "skipped": skipped,
            }), 400
        return jsonify({"ok": True, "saved": saved, "skipped": skipped})

    # ------------------------- Rename / delete shelf -------------------------

    @bp.post("/shelf-rename")
    def shelf_rename():
        """Rename a shelf folder on disk and migrate all derived ids.

        Book state keys are slugified paths, so a rename would orphan
        ratings/notes — we rebuild the id mapping from the pre-rename
        library and move every affected entry (books + nested shelves).
        """
        data = request.get_json(silent=True) or {}
        old = _norm_shelf_path(data.get("path"))
        new_name = secure_filename((data.get("name") or "").strip())
        if not old:
            return jsonify({"error": "path is required"}), 400
        if not new_name:
            return jsonify({"error": "name is required"}), 400
        parent = old.rsplit("/", 1)[0] if "/" in old else ""
        new = f"{parent}/{new_name}" if parent else new_name
        if new == old:
            return jsonify({"ok": True, "path": old})

        uf = get_upload_folder()
        roots = list(roots_getter() or _DEFAULT_ROOTS)

        # Pre-rename id mapping: old book id -> new book id.
        mapping: dict[str, str] = {}
        for b in scan_library(uf, roots):
            cat = b["category"]
            if cat == old or cat.startswith(old + "/"):
                stem = b["filename"].rsplit(".", 1)[0]
                new_cat = new if cat == old else new + cat[len(old):]
                root_rel = next(
                    (r for r in roots
                     if os.path.isdir(os.path.join(uf, r.replace("\\", "/")))
                     and _file_safe_join(uf, *f"{r}/{cat}".replace("\\", "/").split("/"))),
                    roots[0] if roots else "",
                )
                mapping[b["id"]] = _compute_book_id(root_rel, new_cat, stem)

        performed = False
        for root_rel in roots:
            root_abs = _file_safe_join(uf, root_rel.replace("\\", "/"))
            if not root_abs or not os.path.isdir(root_abs):
                continue
            src = _file_safe_join(root_abs, *old.split("/"))
            dst = _file_safe_join(root_abs, *new.split("/"))
            if not src or not os.path.isdir(src):
                continue
            if os.path.exists(dst):
                return jsonify({"error": "A shelf with that name already exists"}), 409
            try:
                os.rename(src, dst)
            except OSError as exc:
                return jsonify({"error": f"Rename failed: {exc}"}), 500
            performed = True

            st = _state_store()
            sd = st.all()
            changed = False
            for oid, nid in mapping.items():
                if oid != nid and oid in sd:
                    sd[nid] = sd.pop(oid)
                    changed = True
            if changed:
                st.replace_all(sd)

            mst = _shelf_meta_store()
            md = mst.all()
            mchanged = False
            for k in list(md.keys()):
                if k == old or k.startswith(old + "/"):
                    nk = new + k[len(old):]
                    if nk != k:
                        md[nk] = md.pop(k)
                        mchanged = True
            if mchanged:
                mst.replace_all(md)

            # Migrate the shelf photo artifact too.
            art_dir = _shelf_art_dir()
            old_slug = _slugify(old) if old else "_root"
            new_slug = _slugify(new) if new else "_root"
            if old_slug != new_slug:
                for ext in _IMAGE_EXTS:
                    src_img = os.path.join(art_dir, f"{old_slug}.{ext}")
                    if os.path.isfile(src_img):
                        try:
                            os.replace(src_img, os.path.join(art_dir, f"{new_slug}.{ext}"))
                        except OSError:
                            pass
            break
        if not performed:
            return jsonify({"error": "Shelf folder not found on disk"}), 404
        return jsonify({"ok": True, "path": new})

    @bp.delete("/folders")
    def delete_empty_folder():
        """Delete an EMPTY shelf folder (os.rmdir enforces emptiness)."""
        path = _norm_shelf_path(request.args.get("path"))
        if not path:
            return jsonify({"error": "Cannot delete the bookshelf root"}), 400
        uf = get_upload_folder()
        removed_any = False
        for root_rel in roots_getter() or _DEFAULT_ROOTS:
            root_abs = _file_safe_join(uf, root_rel.replace("\\", "/"))
            if not root_abs or not os.path.isdir(root_abs):
                continue
            target = _file_safe_join(root_abs, *path.split("/"))
            if target and os.path.isdir(target):
                try:
                    os.rmdir(target)
                except OSError:
                    return jsonify({"error": "Shelf is not empty — remove its books and sub-shelves first"}), 409
                removed_any = True
                break
        if not removed_any:
            return jsonify({"error": "Shelf folder not found on disk"}), 404
        _shelf_meta_store().delete(path)
        slug = _slugify(path)
        for ext in _IMAGE_EXTS:
            img = os.path.join(_shelf_art_dir(), f"{slug}.{ext}")
            if os.path.isfile(img):
                try:
                    os.remove(img)
                except OSError:
                    pass
        return jsonify({"ok": True})

    # ------------------------- Book move / copy / delete -------------------------

    def _locate_book_file(book: dict) -> tuple[str | None, str | None]:
        """Return (abs_path, owning_root_rel) for a scanned book, or (None, None).

        ``book['path']`` is already relative to the uploads dir; the owning
        root is whichever configured root contains the resolved file.
        """
        uf = get_upload_folder()
        full = _file_safe_join(uf, *book["path"].replace("\\", "/").split("/"))
        if not full or not os.path.isfile(full):
            return None, None
        for root_rel in roots_getter() or _DEFAULT_ROOTS:
            root_abs = os.path.abspath(os.path.join(uf, root_rel.replace("\\", "/")))
            try:
                if os.path.commonpath([root_abs, os.path.abspath(full)]) == root_abs:
                    return full, root_rel
            except ValueError:
                continue
        return None, None

    def _resolve_target_dir(target: str):
        """Return (abs_dir, owning_root_rel) for an existing shelf path."""
        segs = [s for s in target.split("/") if s]
        for root_rel in roots_getter() or _DEFAULT_ROOTS:
            root_abs = _file_safe_join(get_upload_folder(), root_rel.replace("\\", "/"))
            if not root_abs or not os.path.isdir(root_abs):
                continue
            cand = _file_safe_join(root_abs, *segs) if segs else root_abs
            if cand and os.path.isdir(cand):
                return cand, root_rel
        return None, None

    def _collision_free_path(directory: str, filename: str) -> str:
        dest = os.path.join(directory, filename)
        base, ext = os.path.splitext(filename)
        counter = 1
        while os.path.exists(dest):
            dest = os.path.join(directory, f"{base} ({counter}){ext}")
            counter += 1
        return dest

    def _move_book_art(src_dir: str, dst_dir: str, old_stem: str, new_stem: str) -> None:
        """Move per-file cover art (<slug>.cover.<ext>) along with the book."""
        old_slug = _slugify(old_stem)
        new_slug = _slugify(new_stem)
        for ext in _IMAGE_EXTS:
            src = os.path.join(src_dir, f"{old_slug}.cover.{ext}")
            if os.path.isfile(src):
                try:
                    shutil.move(src, os.path.join(dst_dir, f"{new_slug}.cover.{ext}"))
                except OSError:
                    pass

    @bp.post("/books/move")
    def move_book():
        """Move a book file into another shelf. Migrates its reading state."""
        data = request.get_json(silent=True) or {}
        book_id = str(data.get("id") or "")
        target = _norm_shelf_path(data.get("target"))
        if not book_id or target is None:
            return jsonify({"error": "id and target are required"}), 400
        book = next((b for b in _library() if b["id"] == book_id), None)
        if not book:
            return jsonify({"error": "Book not found"}), 404
        if (book["category"] or "") == target:
            return jsonify({"error": "Book is already in that shelf"}), 400
        src_abs, owner_root = _locate_book_file(book)
        if not src_abs or not owner_root:
            return jsonify({"error": "File missing on disk"}), 404
        dst_dir, dst_root = _resolve_target_dir(target)
        if not dst_dir:
            return jsonify({"error": "Target shelf does not exist"}), 404

        filename = os.path.basename(src_abs)
        old_stem = os.path.splitext(filename)[0]
        dest = _collision_free_path(dst_dir, filename)
        try:
            shutil.move(src_abs, dest)
        except OSError as exc:
            return jsonify({"error": f"Move failed: {exc}"}), 500

        # Migrate the per-book state to the new slug-derived id.
        new_stem = os.path.splitext(os.path.basename(dest))[0]
        new_id = _compute_book_id(dst_root, target, new_stem)
        st = _state_store()
        sd = st.all()
        if book_id != new_id and book_id in sd:
            sd[new_id] = sd.pop(book_id)
            st.replace_all(sd)
        _move_book_art(os.path.dirname(src_abs), dst_dir, old_stem, new_stem)
        return jsonify({"ok": True, "newId": new_id})

    @bp.post("/books/copy")
    def copy_book():
        """Copy a book file into another shelf (independent duplicate)."""
        data = request.get_json(silent=True) or {}
        book_id = str(data.get("id") or "")
        target = _norm_shelf_path(data.get("target"))
        if not book_id or target is None:
            return jsonify({"error": "id and target are required"}), 400
        book = next((b for b in _library() if b["id"] == book_id), None)
        if not book:
            return jsonify({"error": "Book not found"}), 404
        src_abs, _owner = _locate_book_file(book)
        if not src_abs:
            return jsonify({"error": "File missing on disk"}), 404
        dst_dir, dst_root = _resolve_target_dir(target)
        if not dst_dir:
            return jsonify({"error": "Target shelf does not exist"}), 404
        filename = os.path.basename(src_abs)
        dest = _collision_free_path(dst_dir, filename)
        try:
            shutil.copy2(src_abs, dest)
        except OSError as exc:
            return jsonify({"error": f"Copy failed: {exc}"}), 500
        new_stem = os.path.splitext(os.path.basename(dest))[0]
        _move_book_art(os.path.dirname(src_abs), dst_dir,
                       os.path.splitext(filename)[0], new_stem)
        return jsonify({"ok": True, "newId": _compute_book_id(dst_root, target, new_stem)})

    @bp.delete("/books/<book_id>")
    def delete_book(book_id):
        """Permanently delete a book file from disk (and its cover art + state)."""
        book = next((b for b in _library() if b["id"] == book_id), None)
        if not book:
            return jsonify({"error": "Book not found"}), 404
        src_abs, _owner = _locate_book_file(book)
        if not src_abs:
            return jsonify({"error": "File missing on disk"}), 404
        try:
            os.remove(src_abs)
        except OSError as exc:
            return jsonify({"error": f"Delete failed: {exc}"}), 500
        src_dir = os.path.dirname(src_abs)
        old_stem = os.path.splitext(os.path.basename(src_abs))[0]
        slug = _slugify(old_stem)
        removed_art = []
        for ext in _IMAGE_EXTS:
            p = os.path.join(src_dir, f"{slug}.cover.{ext}")
            if os.path.isfile(p):
                try:
                    os.remove(p)
                    removed_art.append(f"{slug}.cover.{ext}")
                except OSError:
                    pass
        _state_store().delete(book_id)
        return jsonify({"ok": True, "removedArt": removed_art})

    @bp.get("/export")
    def export():
        fmt = (request.args.get("format", "json") or "json").lower()
        if fmt not in {"json", "csv", "md", "markdown"}:
            return jsonify({"error": "format must be one of json, csv, md"}), 400
        if fmt == "markdown":
            fmt = "md"
        filename, body = export_state(_state_store().all(), _library(), fmt)
        mimetype = {
            "json": "application/json; charset=utf-8",
            "csv": "text/csv; charset=utf-8",
            "md": "text/markdown; charset=utf-8",
        }[fmt]
        return Response(
            body,
            mimetype=mimetype,
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    @bp.get("/health")
    def health():
        roots = list(roots_getter())
        found = any(
            os.path.isdir(os.path.join(get_upload_folder(), r.replace("\\", "/")))
            for r in roots
        )
        return jsonify({"roots": roots, "rootExists": found, "pypdf": _PdfReader is not None})

    return bp
