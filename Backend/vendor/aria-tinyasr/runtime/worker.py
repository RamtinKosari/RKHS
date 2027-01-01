"""Standalone A.R.I.A worker with only the TinyASR backend."""
import contextlib
import json
import os
from pathlib import Path
import sys
import traceback

root = Path(__file__).resolve().parents[1]
suffix = ".dylib" if sys.platform == "darwin" else ".so"
os.environ["ARIA_TINYASR_LIBRARY"] = str(root / "lib" / ("libtinyasr" + suffix))
models = root / "models"
default_model = models / "en-fa.tzf"
if not default_model.exists():
    default_model = models / "fr-de.tzf"
os.environ["ARIA_TINYASR_MODEL"] = str(default_model)
if (models / "fr-de.tzf").exists():
    os.environ["ARIA_TINYASR_GERMAN_MODEL"] = str(models / "fr-de.tzf")
else:
    os.environ.pop("ARIA_TINYASR_GERMAN_MODEL", None)
os.environ["ARIA_TINYASR_VAD"] = str(models / "silero_vad.onnx")

# Reserve stdout for the JSON protocol, including when native code logs.
protocol = os.fdopen(os.dup(sys.stdout.fileno()), "w", buffering=1, encoding="utf-8")
os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
from tinyasr_backend import tinyasr

for line in sys.stdin:
    try:
        with contextlib.redirect_stdout(sys.stderr):
            request = json.loads(line)
            if request.get("backend") != "tinyasr":
                raise ValueError("This bundle only includes the tinyasr backend")
            result = tinyasr(request, request.get("options") or {})
        response = {"result": result}
    except Exception as exc:
        traceback.print_exc(file=sys.stderr)
        response = {"error": f"{type(exc).__name__}: {exc}"}
    print(json.dumps(response, allow_nan=False), file=protocol, flush=True)
