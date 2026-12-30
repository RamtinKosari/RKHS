import io
import json
import unittest
import zipfile

from flask import Flask
from PIL import Image
from werkzeug.datastructures import MultiDict

from Backend.utilities_images import make_blueprint, process, ImageToolError, encode


def image_bytes(size=(12, 8), color=(100, 120, 140, 255), fmt="PNG", **kwargs):
    out = io.BytesIO()
    image = Image.new("RGBA", size, color)
    if fmt == "JPEG":
        image = image.convert("RGB")
    image.save(out, fmt, **kwargs)
    return out.getvalue()


class ImageToolsTests(unittest.TestCase):
    def setUp(self):
        app = Flask(__name__)
        app.register_blueprint(make_blueprint())
        self.client = app.test_client()
        self.base = "/api/utilities/images"

    def post(self, endpoint, ops=None, **fields):
        data = {"file": (io.BytesIO(image_bytes()), "sample.png"), "operations": json.dumps(ops or []), **fields}
        return self.client.post(self.base + "/" + endpoint, data=data)

    def test_preview_and_info(self):
        response = self.post("preview", [{"type": "rotate", "angle": 90}, {"type": "resize", "width": 4, "height": 6}])
        self.assertEqual(response.status_code, 200)
        info = json.loads(response.headers["X-Image-Info"])
        self.assertEqual((info["width"], info["height"]), (4, 6))
        self.assertEqual(info["sourceWidth"], 12)
        self.assertTrue(info["palette"])
        self.assertEqual(Image.open(io.BytesIO(response.data)).size, (4, 6))

    def test_filters_and_regions(self):
        original = Image.new("RGBA", (12, 8), (100, 120, 140, 255))
        for kind in ("grayscale", "threshold", "sobel", "edges", "denoise", "adjust", "levels", "curves"):
            op = {"type": kind, "points": [[0, 0], [128, 150], [255, 255]]}
            self.assertEqual(process(original.copy(), [op]).size, original.size)
        image = process(original.copy(), [{"type": "crop", "region": [0, 0, .5, .5]},
                        {"type": "flip", "axis": "horizontal"}, {"type": "canvas", "width": 10, "height": 10},
                        {"type": "blur", "region": [0, 0, .5, .5], "value": 2},
                        {"type": "pixelate", "value": 2}, {"type": "watermark", "text": "Hi", "size": 8}])
        self.assertEqual(image.size, (10, 10))
        with self.assertRaises(ImageToolError):
            process(original, [{"type": "crop", "region": [0, 0, 2, 1]}])

    def test_export_formats_and_target(self):
        for fmt in ("jpeg", "png", "webp", "bmp", "tiff"):
            response = self.post("export", format=fmt)
            self.assertEqual(response.status_code, 200, fmt)
            self.assertEqual(Image.open(io.BytesIO(response.data)).size, (12, 8))
        response = self.post("export", format="jpeg", targetKB="0.1")
        self.assertEqual(response.headers["X-Target-Met"], "false")
        self.assertEqual(self.post("export", format="png", targetKB="10").status_code, 400)

    def test_metadata_stripped_and_optional(self):
        exif = Image.Exif()
        exif[271] = "Test Camera"
        data = image_bytes(fmt="JPEG", exif=exif)
        for strip in ("true", "false"):
            response = self.client.post(self.base + "/export", data={
                "file": (io.BytesIO(data), "photo.jpg"), "format": "jpeg", "strip": strip})
            result = Image.open(io.BytesIO(response.data))
            self.assertEqual(result.getexif().get(271), None if strip == "true" else "Test Camera")

    def test_png_metadata_is_removed(self):
        exif = Image.Exif()
        exif[271] = "Private Camera"
        data = image_bytes(fmt="PNG", exif=exif)
        response = self.client.post(self.base + "/export", data={
            "file": (io.BytesIO(data), "photo.png"), "format": "png", "strip": "true"})
        self.assertNotIn(271, Image.open(io.BytesIO(response.data)).getexif())
        preview = self.client.post(self.base + "/preview", data={"file": (io.BytesIO(data), "photo.png")})
        self.assertEqual(json.loads(preview.headers["X-Image-Info"])["metadata"]["Make"], "Private Camera")

    def test_batch_and_validation(self):
        data = MultiDict([("files", (io.BytesIO(image_bytes()), "same.png")),
                          ("files", (io.BytesIO(image_bytes()), "same.png")), ("format", "webp")])
        response = self.client.post(self.base + "/batch", data=data)
        self.assertEqual(response.status_code, 200)
        with zipfile.ZipFile(io.BytesIO(response.data)) as archive:
            self.assertEqual(archive.namelist(), ["same.webp", "same-2.webp"])
        self.assertEqual(self.post("preview", [{"type": "unknown"}]).status_code, 400)
        self.assertEqual(self.post("preview", [{"type": "resize", "width": 9000, "height": 1}]).status_code, 400)
        self.assertEqual(self.client.post(self.base + "/preview", data={"file": (io.BytesIO(b"bad"), "x.png")}).status_code, 400)


if __name__ == "__main__":
    unittest.main()
