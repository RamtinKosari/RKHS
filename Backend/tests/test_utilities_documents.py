import io
import shutil
import unittest
import zipfile

from flask import Flask
from werkzeug.datastructures import MultiDict

from Backend.utilities_documents import make_blueprint, page_numbers, ToolError, _ocr_languages

try:
    from pypdf import PdfReader, PdfWriter
    from PIL import Image, ImageDraw, ImageFont
    HAVE_PDF = True
except ImportError:
    HAVE_PDF = False


def make_pdf(widths, encrypted=False):
    writer = PdfWriter()
    for width in widths:
        writer.add_blank_page(width=width, height=300)
    if encrypted:
        writer.encrypt("secret")
    stream = io.BytesIO()
    writer.write(stream)
    return stream.getvalue()


@unittest.skipUnless(HAVE_PDF, "Install Backend/requirements-utilities.txt")
class DocumentToolsTests(unittest.TestCase):
    def setUp(self):
        app = Flask(__name__)
        app.register_blueprint(make_blueprint())
        self.client = app.test_client()
        self.base = "/api/utilities/documents"

    def post_pdf(self, operation, documents, **fields):
        data = MultiDict([("files", (io.BytesIO(d), f"{i}.pdf")) for i, d in enumerate(documents)])
        data.add("operation", operation)
        for key, value in fields.items():
            data.add(key, value)
        return self.client.post(self.base + "/pdf", data=data)

    def test_merge_extract_reorder_and_rotate(self):
        a, b = make_pdf([100, 200]), make_pdf([250])
        response = self.post_pdf("merge", [a, b])
        self.assertEqual(response.status_code, 200)
        self.assertEqual([int(p.mediabox.width) for p in PdfReader(io.BytesIO(response.data)).pages], [100, 200, 250])
        response = self.post_pdf("reorder", [a], pages="2,1")
        self.assertEqual([int(p.mediabox.width) for p in PdfReader(io.BytesIO(response.data)).pages], [200, 100])
        response = self.post_pdf("extract", [a], pages="2")
        self.assertEqual(len(PdfReader(io.BytesIO(response.data)).pages), 1)
        response = self.post_pdf("rotate", [a], pages="2", rotation="90")
        pages = PdfReader(io.BytesIO(response.data)).pages
        self.assertEqual([p.rotation for p in pages], [0, 90])

    def test_split_and_validation(self):
        response = self.post_pdf("split", [make_pdf([100, 200, 250])], pages="1-2;3")
        with zipfile.ZipFile(io.BytesIO(response.data)) as archive:
            self.assertEqual(len(archive.namelist()), 2)
            self.assertEqual(len(PdfReader(io.BytesIO(archive.read("part-001.pdf"))).pages), 2)
        self.assertEqual(self.post_pdf("extract", [make_pdf([100])], pages="2").status_code, 400)
        self.assertEqual(self.post_pdf("merge", [b"not a pdf"]).status_code, 400)
        self.assertEqual(self.post_pdf("rotate", [make_pdf([100], encrypted=True)]).status_code, 400)
        self.assertEqual(page_numbers("3,1-2", 3), [3, 1, 2])
        with self.assertRaises(ToolError):
            page_numbers("0-2", 3)

    def test_conversion_and_capabilities(self):
        caps = self.client.get(self.base + "/capabilities").json
        self.assertTrue(caps["pdf"])
        r = self.client.post(self.base + "/convert", json={"text": "# Hello\n\n**world**", "from": "md", "to": "html"})
        self.assertIn("<h1>Hello</h1>", r.json["text"])
        r = self.client.post(self.base + "/convert", json={"text": "<p>Hello</p><script>bad()</script>", "from": "html", "to": "txt"})
        self.assertEqual(r.json["text"], "Hello")
        r = self.client.post(self.base + "/convert", json={"text": "<h1>Hello</h1>", "from": "html", "to": "md"})
        self.assertIn("# Hello", r.json["text"])
        self.assertEqual(self.client.post(self.base + "/convert", json={"text": "x", "from": "bad", "to": "txt"}).status_code, 400)

    @unittest.skipUnless(shutil.which("tesseract") and "eng" in _ocr_languages(), "English Tesseract data unavailable")
    def test_real_image_ocr(self):
        image = Image.new("RGB", (850, 150), "white")
        font = ImageFont.load_default(size=48)
        ImageDraw.Draw(image).text((20, 35), "RKHS document test", fill="black", font=font)
        stream = io.BytesIO()
        image.save(stream, format="PNG")
        data = stream.getvalue()
        stream.seek(0)
        r = self.client.post(self.base + "/ocr", data={"files": (stream, "test.png"), "language": "eng"})
        self.assertEqual(r.status_code, 200, r.json)
        self.assertIn("document", r.json["text"].lower())
        self.assertEqual(self.client.post(self.base + "/ocr", data={"files": (io.BytesIO(data), "test.png"), "language": "../../bad"}).status_code, 400)

    @unittest.skipUnless(shutil.which("tesseract") and shutil.which("pdftoppm") and "eng" in _ocr_languages(), "PDF OCR dependencies unavailable")
    def test_real_scanned_pdf_ocr(self):
        image = Image.new("RGB", (850, 150), "white")
        ImageDraw.Draw(image).text((20, 35), "Scanned document test", fill="black", font=ImageFont.load_default(size=48))
        stream = io.BytesIO()
        image.save(stream, format="PDF")
        stream.seek(0)
        r = self.client.post(self.base + "/ocr", data={"files": (stream, "scan.pdf"), "language": "eng", "pages": "1"})
        self.assertEqual(r.status_code, 200, r.json)
        self.assertIn("document", r.json["text"].lower())


if __name__ == "__main__":
    unittest.main()
