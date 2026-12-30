"""Stateless local image processing for Utilities. Source files are never saved."""
import io
import json
import os
import sys
import warnings
import zipfile
from pathlib import Path

from flask import Blueprint, jsonify, request, send_file
from werkzeug.utils import secure_filename

_local = Path(__file__).resolve().parents[1] / ".local" / "utilities" / "python"
if _local.is_dir() and str(_local) not in sys.path:
    sys.path.append(str(_local))

try:
    from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps, UnidentifiedImageError
    import numpy as np
except ImportError:
    Image = None
    np = None

MAX_BYTES = 100 * 1024 * 1024
MAX_PIXELS = 24_000_000
MAX_SIDE = 8192
FORMATS = {"jpeg": ("JPEG", "jpg"), "png": ("PNG", "png"), "webp": ("WEBP", "webp"),
           "bmp": ("BMP", "bmp"), "tiff": ("TIFF", "tiff")}


class ImageToolError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _check_size(w, h):
    if not 1 <= w <= MAX_SIDE or not 1 <= h <= MAX_SIDE or w * h > MAX_PIXELS:
        raise ImageToolError("Images must be at most 8192 pixels per side and 24 megapixels.")


def _read_image(data):
    if Image is None:
        raise ImageToolError("Install the Utilities image requirements on the backend.", 503)
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as original:
                _check_size(*original.size)
                if getattr(original, "n_frames", 1) != 1:
                    raise ImageToolError("Animated and multi-page images are not supported. Export a single frame first.")
                fmt = original.format or "unknown"
                exif = original.getexif()
                image = ImageOps.exif_transpose(original).convert("RGBA")
                exif.pop(274, None)
                metadata = exif.tobytes() if exif else b""
                return image, fmt, metadata
    except ImageToolError:
        raise
    except (OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ImageToolError("Could not read this image.") from exc


def _number(value, low, high, label):
    try:
        value = float(value)
        if not np.isfinite(value) or not low <= value <= high:
            raise ValueError()
        return value
    except (TypeError, ValueError, OverflowError) as exc:
        raise ImageToolError(f"Invalid {label}.") from exc


def _region(value, size):
    if not isinstance(value, list) or len(value) != 4:
        raise ImageToolError("Select a rectangular region first.")
    x, y, w, h = [_number(v, 0, 1, "selection") for v in value]
    if w <= 0 or h <= 0 or x + w > 1.00001 or y + h > 1.00001:
        raise ImageToolError("Selection must be inside the image.")
    iw, ih = size
    left, top = min(iw - 1, round(x * iw)), min(ih - 1, round(y * ih))
    return left, top, max(left + 1, min(iw, round((x + w) * iw))), max(top + 1, min(ih, round((y + h) * ih)))


def _rgb_filter(image, operation):
    rgb = image.convert("RGB")
    alpha = image.getchannel("A")
    name = operation["type"]
    if name == "grayscale":
        rgb = ImageOps.grayscale(rgb).convert("RGB")
    elif name == "threshold":
        threshold = _number(operation.get("value", 128), 0, 255, "threshold")
        rgb = ImageOps.grayscale(rgb).point(lambda p: 255 if p >= threshold else 0).convert("RGB")
    elif name in ("sobel", "edges"):
        gray = np.asarray(ImageOps.grayscale(rgb), dtype=np.float32)
        p = np.pad(gray, 1, mode="edge")
        gx = -p[:-2, :-2] + p[:-2, 2:] - 2*p[1:-1, :-2] + 2*p[1:-1, 2:] - p[2:, :-2] + p[2:, 2:]
        gy = -p[:-2, :-2] - 2*p[:-2, 1:-1] - p[:-2, 2:] + p[2:, :-2] + 2*p[2:, 1:-1] + p[2:, 2:]
        magnitude = np.hypot(gx, gy) if name == "sobel" else np.abs(gx) + np.abs(gy)
        rgb = Image.fromarray(np.uint8(np.clip(magnitude, 0, 255))).convert("RGB")
    elif name == "denoise":
        rgb = rgb.filter(ImageFilter.MedianFilter(3 if operation.get("strength", 1) == 1 else 5))
    elif name == "adjust":
        def n(key, lo=-100, hi=100):
            return _number(operation.get(key, 0), lo, hi, key)
        rgb = ImageEnhance.Brightness(rgb).enhance(1 + n("brightness") / 100)
        rgb = ImageEnhance.Contrast(rgb).enhance(1 + n("contrast") / 100)
        rgb = ImageEnhance.Color(rgb).enhance(1 + n("saturation") / 100)
        rgb = ImageEnhance.Sharpness(rgb).enhance(1 + n("sharpness") / 100)
        exposure = n("exposure", -3, 3)
        highlights, shadows = n("highlights"), n("shadows")
        tint, temperature = n("tint"), n("temperature")
        if any((exposure, highlights, shadows, tint, temperature)):
            # Apply channel lookup tables to avoid allocating full-size float arrays.
            table = []
            for shift in (temperature * .65 + tint * .25, -tint * .5, -temperature * .65 + tint * .25):
                for v in range(256):
                    t = v / 255
                    adjusted = v * (2 ** exposure) + highlights * t*t * .65 + shadows * (1-t)**2 * .65 + shift
                    table.append(round(max(0, min(255, adjusted))))
            rgb = rgb.point(table)
    elif name == "levels":
        black = _number(operation.get("black", 0), 0, 254, "black point")
        white = _number(operation.get("white", 255), 1, 255, "white point")
        gamma = _number(operation.get("gamma", 1), .1, 5, "gamma")
        if black >= white:
            raise ImageToolError("White point must be above black point.")
        lut = [round(255 * max(0, min(1, (v-black)/(white-black))) ** (1/gamma)) for v in range(256)]
        rgb = rgb.point(lut * 3)
    elif name == "curves":
        points = operation.get("points", [])
        if not isinstance(points, list) or not 2 <= len(points) <= 16:
            raise ImageToolError("Curves need 2 to 16 points.")
        try:
            xs = [_number(p[0], 0, 255, "curve input") for p in points]
            ys = [_number(p[1], 0, 255, "curve output") for p in points]
        except (IndexError, TypeError) as exc:
            raise ImageToolError("Invalid curve points.") from exc
        if xs[0] != 0 or xs[-1] != 255 or any(a >= b for a, b in zip(xs, xs[1:])):
            raise ImageToolError("Curve inputs must increase from 0 to 255.")
        lut = np.rint(np.interp(np.arange(256), xs, ys)).astype(int).tolist()
        rgb = rgb.point(lut * 3)
    else:
        raise ImageToolError("Unknown image filter.")
    rgb.putalpha(alpha)
    return rgb


def _background(image, model):
    if model not in ("u2netp", "u2net", "isnet-general-use"):
        raise ImageToolError("Unknown background model.")
    home = Path(os.environ.get("U2NET_HOME", str(Path.home() / ".u2net"))).expanduser()
    if not (home / (model + ".onnx")).is_file():
        raise ImageToolError("Install the selected local model first. See IMAGE_TOOLS.md.", 503)
    try:
        from rembg import remove, new_session
    except ImportError as exc:
        raise ImageToolError("Install the optional background removal dependencies. See IMAGE_TOOLS.md.", 503) from exc
    # rembg reads U2NET_HOME when creating the session. Models must already exist.
    try:
        return remove(image, session=new_session(model)).convert("RGBA")
    except Exception as exc:
        raise ImageToolError("Local background removal failed. Check the model and ONNX Runtime installation.", 503) from exc


def process(image, operations, watermark=None):
    if not isinstance(operations, list) or len(operations) > 40:
        raise ImageToolError("Use at most 40 editing operations.")
    for op in operations:
        if not isinstance(op, dict):
            raise ImageToolError("Invalid editing operation.")
        kind = op.get("type")
        if kind == "resize":
            w = round(_number(op.get("width"), 1, MAX_SIDE, "width"))
            h = round(_number(op.get("height"), 1, MAX_SIDE, "height"))
            _check_size(w, h)
            image = image.resize((w, h), Image.Resampling.LANCZOS)
        elif kind == "crop":
            image = image.crop(_region(op.get("region"), image.size))
        elif kind == "rotate":
            angle = _number(op.get("angle", 90), -360, 360, "angle")
            # Check the expanded bounds before allocating the rotated image.
            import math
            a = math.radians(angle)
            w, h = image.size
            _check_size(max(1, math.ceil(abs(w*math.cos(a)) + abs(h*math.sin(a)) - 1e-8)),
                        max(1, math.ceil(abs(w*math.sin(a)) + abs(h*math.cos(a)) - 1e-8)))
            image = image.rotate(-angle, Image.Resampling.BICUBIC, expand=True)
        elif kind == "flip":
            image = ImageOps.mirror(image) if op.get("axis") == "horizontal" else ImageOps.flip(image)
        elif kind == "canvas":
            w = round(_number(op.get("width"), 1, MAX_SIDE, "width"))
            h = round(_number(op.get("height"), 1, MAX_SIDE, "height"))
            _check_size(w, h)
            try:
                canvas = Image.new("RGBA", (w, h), op.get("color", "#00000000"))
            except ValueError as exc:
                raise ImageToolError("Invalid canvas color.") from exc
            canvas.alpha_composite(image, ((w-image.width)//2, (h-image.height)//2))
            image = canvas
        elif kind in ("blur", "pixelate"):
            box = _region(op["region"], image.size) if op.get("region") else (0, 0, *image.size)
            patch = image.crop(box)
            strength = round(_number(op.get("value", 12), 1, 100, "strength"))
            if kind == "blur":
                patch = patch.filter(ImageFilter.GaussianBlur(strength))
            else:
                patch = patch.resize((max(1, patch.width//strength), max(1, patch.height//strength)), Image.Resampling.BOX).resize(patch.size, Image.Resampling.NEAREST)
            image.paste(patch, box)
        elif kind == "watermark":
            layer = Image.new("RGBA", image.size)
            opacity = _number(op.get("opacity", .7), 0, 1, "opacity")
            if op.get("image"):
                if watermark is None:
                    raise ImageToolError("Select a watermark image.")
                stamp = watermark.copy()
                stamp.thumbnail((max(1, image.width//3), max(1, image.height//3)), Image.Resampling.LANCZOS)
            else:
                text = str(op.get("text", ""))[:120]
                if not text:
                    raise ImageToolError("Enter watermark text.")
                size = round(_number(op.get("size", 32), 8, 200, "font size"))
                try:
                    font = ImageFont.truetype("DejaVuSans.ttf", size)
                except OSError:
                    font = ImageFont.load_default(size=size)
                box = ImageDraw.Draw(layer).textbbox((0, 0), text, font=font)
                stamp = Image.new("RGBA", (max(1, box[2]-box[0]+4), max(1, box[3]-box[1]+4)))
                ImageDraw.Draw(stamp).text((2-box[0], 2-box[1]), text, font=font, fill="white", stroke_width=1, stroke_fill="black")
            stamp.putalpha(stamp.getchannel("A").point(lambda p: round(p * opacity)))
            pos = op.get("position", "bottom-right")
            x = 8 if "left" in pos else (image.width-stamp.width)//2 if pos == "center" else image.width-stamp.width-8
            y = 8 if "top" in pos else (image.height-stamp.height)//2 if pos == "center" else image.height-stamp.height-8
            layer.alpha_composite(stamp, (max(0, x), max(0, y)))
            image = Image.alpha_composite(image, layer)
        elif kind == "background":
            image = _background(image, op.get("model", "u2netp"))
        elif kind in ("adjust", "levels", "curves", "grayscale", "threshold", "sobel", "edges", "denoise"):
            image = _rgb_filter(image, op)
        else:
            raise ImageToolError("Unknown editing operation.")
    return image


def image_info(image):
    small = image.copy()
    small.thumbnail((192, 192))
    rgb = small.convert("RGB")
    mask = small.getchannel("A").point(lambda a: 255 if a else 0)
    hist = rgb.histogram(mask=mask)
    quant = rgb.quantize(colors=8)
    palette = quant.getpalette()
    colors = []
    for count, index in sorted(quant.getcolors() or [], reverse=True):
        color = palette[index*3:index*3+3]
        if len(color) == 3:
            colors.append("#%02x%02x%02x" % tuple(color))
    bins = [[sum(hist[c*256+i:c*256+i+8]) for i in range(0, 256, 8)] for c in range(3)]
    return {"width": image.width, "height": image.height, "palette": colors, "histogram": bins}


def encode(image, fmt, quality, target_kb=0, exif=b""):
    if fmt not in FORMATS:
        raise ImageToolError("Unsupported output format.")
    if target_kb and fmt not in ("jpeg", "webp"):
        raise ImageToolError("Target size is available for JPEG and WebP.")
    pil_format = FORMATS[fmt][0]
    if fmt in ("jpeg", "bmp"):
        flat = Image.new("RGB", image.size, "white")
        flat.paste(image, mask=image.getchannel("A"))
        image = flat
    options = {}
    if exif and fmt in ("jpeg", "png", "webp", "tiff"):
        options["exif"] = exif
    if fmt == "png":
        options["optimize"] = True
    def save(q):
        output = io.BytesIO()
        image.save(output, format=pil_format, **options, **({"quality": q} if fmt in ("jpeg", "webp") else {}))
        return output.getvalue()
    data = save(quality)
    if target_kb and len(data) > target_kb * 1024:
        # Keep the best quality that fits. The minimum may still exceed the target.
        lo, hi = 1, quality - 1
        data = save(1)
        while lo <= hi:
            mid = (lo + hi) // 2
            candidate = save(mid)
            if len(candidate) <= target_kb * 1024:
                data, lo = candidate, mid + 1
            else:
                hi = mid - 1
    return data


def _read_upload(file, remaining):
    if file is None:
        raise ImageToolError("Choose an image.")
    data = file.stream.read(remaining + 1)
    if len(data) > remaining:
        raise ImageToolError("Uploads must total 100 MB or less.", 413)
    if not data:
        raise ImageToolError("Empty images cannot be processed.")
    return data


def make_blueprint():
    bp = Blueprint("utilities_images", __name__, url_prefix="/api/utilities/images")

    @bp.errorhandler(ImageToolError)
    def handle_error(error):
        return jsonify(error=str(error)), error.status

    @bp.get("/capabilities")
    def capabilities():
        home = Path(os.environ.get("U2NET_HOME", str(Path.home() / ".u2net"))).expanduser()
        import importlib.util
        return jsonify(available=Image is not None, formats=list(FORMATS), maxMB=100, maxPixels=MAX_PIXELS,
                       rembg=importlib.util.find_spec("rembg") is not None,
                       models={m: (home / (m + ".onnx")).is_file() for m in ("u2netp", "u2net", "isnet-general-use")})

    def settings():
        try:
            ops = json.loads(request.form.get("operations", "[]"))
        except (ValueError, RecursionError) as exc:
            raise ImageToolError("Invalid editing operations.") from exc
        fmt = request.form.get("format", "png").lower()
        quality = round(_number(request.form.get("quality", 90), 1, 100, "quality"))
        target = _number(request.form.get("targetKB", 0), 0, 102400, "target size")
        stamp = request.files.get("watermark")
        watermark = _read_image(_read_upload(stamp, MAX_BYTES))[0] if stamp else None
        return ops, fmt, quality, target, watermark, request.form.get("strip", "true") != "false"

    @bp.post("/preview")
    def preview():
        ops, _, _, _, stamp, _ = settings()
        data = _read_upload(request.files.get("file"), MAX_BYTES)
        image, fmt, _ = _read_image(data)
        original_size = image.size
        image = process(image, ops, stamp)
        info = image_info(image)
        info.update(sourceFormat=fmt, sourceBytes=len(data), sourceWidth=original_size[0], sourceHeight=original_size[1])
        image.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        image.save(out, format="PNG")
        out.seek(0)
        response = send_file(out, mimetype="image/png")
        response.headers["X-Image-Info"] = json.dumps(info, separators=(",", ":"))
        response.headers["Cache-Control"] = "no-store"
        response.headers["Access-Control-Expose-Headers"] = "X-Image-Info"
        return response

    @bp.post("/export")
    def export():
        ops, fmt, quality, target, stamp, strip = settings()
        file = request.files.get("file")
        image, _, exif = _read_image(_read_upload(file, MAX_BYTES))
        image = process(image, ops, stamp)
        data = encode(image, fmt, quality, target, b"" if strip else exif)
        name = secure_filename(Path(file.filename or "image").stem) or "image"
        response = send_file(io.BytesIO(data), as_attachment=True, download_name=name + "." + FORMATS[fmt][1], mimetype="application/octet-stream")
        response.headers["X-Target-Met"] = "true" if not target or len(data) <= target*1024 else "false"
        response.headers["Access-Control-Expose-Headers"] = "X-Target-Met"
        return response

    @bp.post("/batch")
    def batch():
        ops, fmt, quality, target, stamp, strip = settings()
        files = request.files.getlist("files")
        if not 1 <= len(files) <= 20 or fmt not in FORMATS:
            raise ImageToolError("Choose 1 to 20 images and a supported output format.")
        out, used, total = io.BytesIO(), set(), 0
        with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as archive:
            for file in files:
                data = _read_upload(file, MAX_BYTES - total)
                total += len(data)
                image, _, exif = _read_image(data)
                result = encode(process(image, ops, stamp), fmt, quality, target, b"" if strip else exif)
                if out.tell() + len(result) > 500 * 1024 * 1024:
                    raise ImageToolError("Batch output exceeds 500 MB.", 413)
                stem = secure_filename(Path(file.filename or "image").stem) or "image"
                name, index = stem + "." + FORMATS[fmt][1], 2
                while name in used:
                    name = f"{stem}-{index}.{FORMATS[fmt][1]}"
                    index += 1
                used.add(name)
                archive.writestr(name, result)
        out.seek(0)
        return send_file(out, mimetype="application/zip", as_attachment=True, download_name="rkhs-images.zip")

    return bp
