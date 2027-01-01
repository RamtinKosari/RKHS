"""Local creative documents and image assets."""
import os
import math
import re
import uuid
from pathlib import Path
from urllib.parse import urlparse

from flask import Blueprint, jsonify, request, send_file, send_from_directory

if __package__:
    from .studio_store import StudioStore
else:
    from studio_store import StudioStore


def make_blueprint(path=None, asset_dir=None, get_upload_folder=None, on_document_saved=None):
    bp = Blueprint("creative", __name__, url_prefix="/api/creative")
    store = StudioStore("creative", path or os.environ.get("RKHS_CREATIVE_DB"))
    assets = Path(asset_dir or os.environ.get("RKHS_CREATIVE_ASSETS") or
                  Path(__file__).resolve().parents[1] / ".local/creative/assets")

    def fail(message, status=400):
        return jsonify(error=str(message)), status

    def validate(data):
        if not isinstance(data, dict):
            raise ValueError("Expected a document")
        title, kind = data.get("title"), data.get("kind")
        if not isinstance(title, str) or not title.strip() or len(title) > 200 or kind not in ("drawing", "diagram", "moodboard", "storyboard"):
            raise ValueError("Invalid title or document type")
        content = data.get("content", {})
        if not isinstance(content, dict):
            raise ValueError("Invalid document content")
        xml = content.get("xml", "")
        shapes = content.get("shapes", [])
        if not isinstance(xml, str) or len(xml) > 5000000 or not isinstance(shapes, list) or len(shapes) > 3000:
            raise ValueError("Document is too large")
        for shape in shapes:
            if not isinstance(shape, dict) or shape.get("type") not in ("pen", "rect", "ellipse", "line", "text", "image", "panel"):
                raise ValueError("Invalid shape")
            if not isinstance(shape.get("id"), str) or len(shape["id"]) > 100:
                raise ValueError("Invalid shape identifier")
            for field in ("x", "y", "w", "h"):
                n = shape.get(field)
                if n is not None and (type(n) not in (int, float) or not math.isfinite(n) or abs(n) > 5000):
                    raise ValueError("Invalid shape coordinates")
            if "x" not in shape or "y" not in shape:
                raise ValueError("Shape coordinates are required")
            if shape.get("color") and not re.fullmatch(r"#[a-fA-F0-9]{6}", str(shape["color"])):
                raise ValueError("Invalid color")
            if shape.get("text") is not None and (not isinstance(shape["text"], str) or len(shape["text"]) > 200):
                raise ValueError("Invalid shape text")
            if shape.get("asset") and not re.fullmatch(r"[a-f0-9]{32}\.(png|jpg|webp)", str(shape["asset"])):
                raise ValueError("Invalid asset")
            points = shape.get("points", [])
            if not isinstance(points, list) or len(points) > 10000 or any(
                not isinstance(p, dict) or any(type(p.get(k)) not in (int, float) or not math.isfinite(p[k]) or abs(p[k]) > 5000 for k in ("x", "y"))
                for p in points):
                raise ValueError("Invalid pen points")
            if len(str(shape)) > 150000:
                raise ValueError("Shape is too large")
        return {"title": title.strip(), "kind": kind, "content": {"xml": xml, "shapes": shapes}}

    drawio_site = Path(os.environ.get("RKHS_DRAWIO_SITE") or
                       Path(__file__).resolve().parents[1] / ".local/drawio/site")

    @bp.get("/drawio/<path:filename>")
    def drawio_file(filename):
        if not (drawio_site / "index.html").is_file():
            return fail("Local draw.io is not installed", 404)
        response = send_from_directory(drawio_site, filename)
        if filename.endswith(".html"):
            response.headers["Content-Security-Policy"] = (
                "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; "
                "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; "
                "connect-src 'self' data: blob:; frame-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'")
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @bp.get("/diagram-file")
    def diagram_file():
        try:
            if not get_upload_folder:
                return fail("Storage is unavailable", 503)
            relative = request.args.get("path", "")
            parts = relative.split("/")
            if (not relative or relative.startswith(("/", chr(92))) or chr(92) in relative
                    or any(not p or p.startswith(".") for p in parts) or chr(0) in relative):
                raise ValueError("Use a relative Storage path")
            root = Path(get_upload_folder()).resolve()
            file = (root / relative).resolve()
            if not file.is_relative_to(root) or file.suffix.lower() not in (".drawio", ".xml") or not file.is_file():
                return fail("Diagram file not found", 404)
            if file.stat().st_size > 5000000:
                raise ValueError("Diagram is too large")
            xml = file.read_text(encoding="utf-8")
            if "<mxfile" not in xml and "<mxGraphModel" not in xml:
                raise ValueError("Not a draw.io diagram")
            return jsonify(xml=xml, title=file.stem)
        except (ValueError, OSError, UnicodeError) as exc:
            return fail(exc)

    @bp.get("/config")
    def config():
        url = os.environ.get("RKHS_DRAWIO_URL", "").strip()
        if not url and (drawio_site / "index.html").is_file():
            return jsonify(drawio_url="/api/creative/drawio/index.html")
        try:
            parsed = urlparse(url)
            if url and (parsed.scheme not in ("http", "https") or not parsed.netloc or parsed.username or parsed.password):
                url = ""
        except ValueError:
            url = ""
        return jsonify(drawio_url=url)

    @bp.get("/documents")
    def documents():
        with store.transaction() as db:
            return jsonify(documents=db.all("documents"))

    @bp.route("/documents", methods=["POST"])
    @bp.route("/documents/<key>", methods=["PUT", "DELETE"])
    def document(key=None):
        try:
            with store.transaction() as db:
                if key and not db.get("documents", key):
                    return fail("Document not found", 404)
                if request.method == "DELETE":
                    db.delete("documents", key)
                    return jsonify(ok=True)
                data = validate(request.get_json(silent=True))
                result = db.put("documents", key or uuid.uuid4().hex, data)
            if on_document_saved:
                on_document_saved(result)
            return jsonify(document=result), 200 if key else 201
        except (ValueError, TypeError) as exc:
            return fail(exc)

    @bp.get("/assets")
    def list_assets():
        keys = sorted(p.name for p in assets.iterdir() if p.is_file() and
                      re.fullmatch(r"[a-f0-9]{32}\.(png|jpg|webp)", p.name)) if assets.exists() else []
        return jsonify(assets=keys)

    @bp.delete("/assets/<key>")
    def delete_asset(key):
        if not re.fullmatch(r"[a-f0-9]{32}\.(png|jpg|webp)", key):
            return fail("Image not found", 404)
        with store.transaction() as db:
            if any(s.get("asset") == key for d in db.all("documents") for s in d["content"]["shapes"]):
                return fail("Image is used by a saved document", 409)
            if not (assets / key).is_file():
                return fail("Image not found", 404)
            (assets / key).unlink()
        return jsonify(ok=True)

    @bp.post("/assets")
    def upload():
        f = request.files.get("file")
        if not f:
            return fail("Choose an image")
        data = f.stream.read(10 * 1024 * 1024 + 1)
        if len(data) > 10 * 1024 * 1024:
            return fail("Images are limited to 10 MB")
        ext = ("png" if data.startswith(b"\x89PNG\r\n\x1a\n") else
               "jpg" if data.startswith(b"\xff\xd8\xff") else
               "webp" if data[:4] == b"RIFF" and data[8:12] == b"WEBP" else None)
        if not ext:
            return fail("Choose a PNG, JPEG or WebP image")
        key = uuid.uuid4().hex + "." + ext
        assets.mkdir(parents=True, exist_ok=True)
        (assets / key).write_bytes(data)
        return jsonify(id=key), 201

    @bp.get("/assets/<key>")
    def asset(key):
        if not re.fullmatch(r"[a-f0-9]{32}\.(png|jpg|webp)", key) or not (assets / key).is_file():
            return fail("Image not found", 404)
        response = send_file(assets / key)
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    return bp
