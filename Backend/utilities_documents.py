"""Stateless document tools for RKHS. Uploaded files are never stored in the library."""
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

from flask import Blueprint, jsonify, request, send_file

_local = Path(__file__).resolve().parents[1] / ".local" / "utilities" / "python"
if _local.is_dir() and str(_local) not in sys.path:
    sys.path.append(str(_local))

MAX_BYTES = 40 * 1024 * 1024
MAX_PAGES = 200
OCR_PAGES = 10
MAX_TEXT = 1_000_000


class ToolError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _pdf_reader(data):
    try:
        from pypdf import PdfReader
    except ImportError as exc:
        raise ToolError("Install the Utilities Python requirements to use PDF tools.", 503) from exc
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise ToolError("Password-protected PDFs must be unlocked before processing.")
        if len(reader.pages) > MAX_PAGES:
            raise ToolError(f"PDFs are limited to {MAX_PAGES} pages per file.")
        if not reader.pages:
            raise ToolError("The PDF has no pages.")
        return reader
    except ToolError:
        raise
    except Exception as exc:
        raise ToolError("Could not read this PDF.") from exc


def _uploads():
    files = request.files.getlist("files")
    if not files or len(files) > 20:
        raise ToolError("Choose between 1 and 20 files.")
    result, total = [], 0
    for file in files:
        data = file.stream.read(MAX_BYTES - total + 1)
        total += len(data)
        if total > MAX_BYTES:
            raise ToolError("Files must total 40 MB or less.", 413)
        if not data:
            raise ToolError("Empty files cannot be processed.")
        result.append((file.filename or "file", data))
    return result


def page_numbers(spec, count, default_all=False):
    """Parse 1-based page lists and inclusive ranges, preserving order."""
    if not spec.strip():
        if default_all:
            return list(range(1, count + 1))
        raise ToolError("Enter page numbers, such as 1,3-5,2.")
    result = []
    for part in spec.split(","):
        match = re.fullmatch(r"\s*(\d+)(?:\s*-\s*(\d+))?\s*", part)
        if not match:
            raise ToolError("Use page numbers and ranges such as 1,3-5.")
        first, last = int(match[1]), int(match[2] or match[1])
        if not 1 <= first <= last <= count:
            raise ToolError(f"Page ranges must be between 1 and {count}.")
        result.extend(range(first, last + 1))
        if len(result) > MAX_PAGES:
            raise ToolError(f"Select at most {MAX_PAGES} pages.")
    return result


def _pdf_bytes(pages, rotation=0, rotate_positions=None):
    from pypdf import PdfWriter
    writer = PdfWriter()
    for position, page in enumerate(pages, 1):
        added = writer.add_page(page)
        if rotation and (rotate_positions is None or position in rotate_positions):
            added.rotate(rotation)
    out = io.BytesIO()
    writer.write(out)
    out.seek(0)
    return out


def _download(stream, name, mimetype):
    stream.seek(0)
    response = send_file(stream, mimetype=mimetype, as_attachment=True, download_name=name)
    response.headers["Cache-Control"] = "no-store"
    return response


def _ocr_languages():
    if not shutil.which("tesseract"):
        return []
    try:
        proc = subprocess.run(["tesseract", "--list-langs"], capture_output=True, text=True, timeout=10)
        return [s.strip() for s in proc.stdout.splitlines()[1:] if re.fullmatch(r"[a-zA-Z0-9_]+", s.strip()) and s.strip() != "osd"]
    except (OSError, subprocess.TimeoutExpired):
        return []


def make_blueprint():
    bp = Blueprint("utilities_documents", __name__, url_prefix="/api/utilities/documents")

    @bp.before_request
    def check_size():
        if request.content_length and request.content_length > MAX_BYTES + 1024 * 1024:
            raise ToolError("Request exceeds the 40 MB file limit.", 413)

    @bp.errorhandler(ToolError)
    def tool_error(error):
        return jsonify({"error": str(error)}), error.status

    @bp.get("/capabilities")
    def capabilities():
        try:
            import pypdf  # noqa: F401
            import markdown  # noqa: F401
            import markdownify  # noqa: F401
            pdf = True
        except ImportError:
            pdf = False
        languages = _ocr_languages()
        return jsonify({"pdf": pdf, "ocr": bool(languages), "pdfOcr": bool(languages and shutil.which("pdftoppm")),
                        "languages": languages, "maxMB": 40, "maxPages": MAX_PAGES, "ocrPages": OCR_PAGES})

    @bp.post("/inspect")
    def inspect_pdf():
        files = _uploads()
        if len(files) != 1:
            raise ToolError("Choose one PDF.")
        reader = _pdf_reader(files[0][1])
        return jsonify({"pages": len(reader.pages)})

    @bp.post("/pdf")
    def pdf_tool():
        files = _uploads()
        operation = request.form.get("operation", "")
        if operation not in {"merge", "extract", "reorder", "rotate", "split", "text"}:
            raise ToolError("Unknown PDF operation.")
        if operation != "merge" and len(files) != 1:
            raise ToolError("Choose one PDF for this operation.")
        readers = [_pdf_reader(data) for _, data in files]
        if sum(len(r.pages) for r in readers) > MAX_PAGES:
            raise ToolError(f"The combined document is limited to {MAX_PAGES} pages.")
        try:
            if operation == "merge":
                return _download(_pdf_bytes(page for reader in readers for page in reader.pages), "merged.pdf", "application/pdf")
            reader = readers[0]
            count = len(reader.pages)
            spec = request.form.get("pages", "")
            if operation == "text":
                numbers = page_numbers(spec, count, default_all=True)
                text = "\n\n".join(reader.pages[n - 1].extract_text() or "" for n in numbers)
                return jsonify({"text": text[:MAX_TEXT], "truncated": len(text) > MAX_TEXT})
            if operation == "split":
                groups = [page_numbers(s, count) for s in spec.split(";")] if spec.strip() else [[n] for n in range(1, count + 1)]
                if len(groups) > 100 or sum(map(len, groups)) > MAX_PAGES:
                    raise ToolError("Split at most 100 files and 200 total pages.")
                output = io.BytesIO()
                total_output = 0
                with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
                    for i, group in enumerate(groups, 1):
                        part = _pdf_bytes(reader.pages[n - 1] for n in group).getvalue()
                        total_output += len(part)
                        if total_output > 100 * 1024 * 1024:
                            raise ToolError("Split output exceeds 100 MB. Select fewer pages.")
                        archive.writestr(f"part-{i:03}.pdf", part)
                return _download(output, "split-pdf.zip", "application/zip")
            numbers = page_numbers(spec, count, default_all=operation == "rotate")
            rotation = 0
            if operation == "rotate":
                try:
                    rotation = int(request.form.get("rotation", "90"))
                except ValueError as exc:
                    raise ToolError("Invalid rotation.") from exc
                if rotation not in (90, 180, 270):
                    raise ToolError("Choose 90, 180 or 270 degrees.")
                return _download(_pdf_bytes(reader.pages, rotation, set(numbers)), "rotated.pdf", "application/pdf")
            return _download(_pdf_bytes((reader.pages[n - 1] for n in numbers), rotation), f"{operation}.pdf", "application/pdf")
        except ToolError:
            raise
        except Exception as exc:
            raise ToolError("Could not process this PDF.") from exc

    @bp.post("/ocr")
    def ocr():
        files = _uploads()
        if len(files) != 1:
            raise ToolError("Choose one image or PDF.")
        lang = request.form.get("language", "eng")
        available = _ocr_languages()
        if not available:
            raise ToolError("Install Tesseract and language data on the server to use OCR.", 503)
        if lang not in available:
            raise ToolError("Choose an installed OCR language.")
        name, data = files[0]
        deadline = time.monotonic() + 180
        with tempfile.TemporaryDirectory(prefix="rkhs-ocr-") as temp:
            folder = Path(temp)
            if data.startswith(b"%PDF-"):
                if not shutil.which("pdftoppm"):
                    raise ToolError("Install Poppler (pdftoppm) for PDF OCR.", 503)
                reader = _pdf_reader(data)
                count = len(reader.pages)
                spec = request.form.get("pages", "")
                numbers = page_numbers(spec, count) if spec.strip() else list(range(1, min(count, OCR_PAGES) + 1))
                if len(numbers) > OCR_PAGES or len(set(numbers)) != len(numbers):
                    raise ToolError(f"Choose up to {OCR_PAGES} distinct pages for OCR.")
                source = folder / "source.pdf"
                source.write_bytes(data)
                images = []
                for i, n in enumerate(numbers):
                    prefix = folder / f"page-{i}"
                    try:
                        subprocess.run(["pdftoppm", "-f", str(n), "-l", str(n), "-scale-to", "2200",
                                        "-singlefile", "-png", str(source), str(prefix)],
                                       capture_output=True, check=True, timeout=max(1, deadline - time.monotonic()))
                    except (OSError, subprocess.SubprocessError) as exc:
                        raise ToolError("Could not render the PDF for OCR.") from exc
                    images.append(prefix.with_suffix(".png"))
            else:
                try:
                    from PIL import Image
                except ImportError as exc:
                    raise ToolError("Install the Utilities Python requirements for image OCR.", 503) from exc
                try:
                    with Image.open(io.BytesIO(data)) as image:
                        if image.format not in {"PNG", "JPEG", "WEBP", "TIFF", "BMP"} or image.width * image.height > 25_000_000:
                            raise ToolError("Use a supported image with at most 25 megapixels.")
                        image_path = folder / "image.png"
                        image.convert("RGB").save(image_path)
                except ToolError:
                    raise
                except Exception as exc:
                    raise ToolError("Could not read this image.") from exc
                images = [image_path]
            text = []
            for image in images:
                try:
                    proc = subprocess.run(["tesseract", str(image), "stdout", "-l", lang],
                                          capture_output=True, text=True, check=True,
                                          timeout=max(1, deadline - time.monotonic()))
                    text.append(proc.stdout.strip())
                except (OSError, subprocess.SubprocessError) as exc:
                    raise ToolError("OCR failed or exceeded its time limit.") from exc
            return jsonify({"text": "\n\n".join(text), "pagesProcessed": len(images)})

    @bp.post("/convert")
    def convert():
        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict):
            raise ToolError("Invalid conversion request.")
        text, source, target = data.get("text"), data.get("from"), data.get("to")
        if not isinstance(text, str) or len(text) > MAX_TEXT or source not in ("txt", "md", "html") or target not in ("txt", "md", "html"):
            raise ToolError("Choose valid formats and provide at most one million characters.")
        if source == target:
            return jsonify({"text": text})
        try:
            from bs4 import BeautifulSoup
            from markdown import markdown
            from markdownify import markdownify
        except ImportError as exc:
            raise ToolError("Install the Utilities Python requirements for document conversion.", 503) from exc
        if source == "txt":
            import html
            rendered = "<p>" + html.escape(text).replace("\n", "<br>\n") + "</p>"
        elif source == "md":
            rendered = markdown(text, extensions=["fenced_code", "tables"])
        else:
            rendered = text
        soup = BeautifulSoup(rendered, "html.parser")
        for element in soup(["script", "style", "iframe", "object"]):
            element.decompose()
        if target == "txt":
            result = soup.get_text("\n", strip=True)
        elif target == "md":
            result = markdownify(str(soup), heading_style="ATX").strip()
        else:
            result = str(soup)
        return jsonify({"text": result})

    return bp
