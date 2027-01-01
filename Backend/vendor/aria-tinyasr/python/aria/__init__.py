"""A.R.I.A TinyASR-only Python SDK. Uses a standard-library worker process."""
import json
from pathlib import Path
import subprocess
import sys
import threading


class AriaError(RuntimeError):
    pass


class Engine:
    def __init__(self):
        root = Path(__file__).resolve().parents[2]
        self._worker = subprocess.Popen(
            [sys.executable, "-u", str(root / "runtime/worker.py")],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            text=True, encoding="utf-8", bufsize=1)
        self._lock = threading.Lock()
        self._next_stream = 1

    def call(self, op, backend="", **kwargs):
        backend = backend or "tinyasr"
        if backend != "tinyasr":
            raise AriaError("This bundle only includes the tinyasr backend")
        with self._lock:
            if self._worker is None:
                raise AriaError("engine is closed")
            request = dict(op=op, backend=backend, **kwargs)
            if op == "stream_open":
                options = dict(request.get("options") or {})
                options["stream_id"] = self._next_stream
                self._next_stream += 1
                request["options"] = options
            payload = json.dumps(request, allow_nan=False)
            try:
                self._worker.stdin.write(payload + "\n")
                self._worker.stdin.flush()
                line = self._worker.stdout.readline()
            except (OSError, ValueError) as exc:
                raise AriaError(f"worker communication failed: {exc}") from exc
            if not line:
                raise AriaError("worker exited; recreate the engine")
            response = json.loads(line)
            if "error" in response:
                raise AriaError(response["error"])
            return response["result"]

    def transcribe(self, audio_path, backend="tinyasr", language="en", **options):
        return self.call("transcribe", backend, audio_path=str(audio_path),
                         language=language, options=options)

    def close(self):
        with self._lock:
            if self._worker is None:
                return
            worker, self._worker = self._worker, None
            try:
                worker.stdin.close()
                worker.wait(timeout=5)
            except (OSError, subprocess.TimeoutExpired):
                worker.kill()
                worker.wait()
            finally:
                worker.stdout.close()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()
