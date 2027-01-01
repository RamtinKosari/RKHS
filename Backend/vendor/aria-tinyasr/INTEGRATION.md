# A.R.I.A TinyASR Python integration

This is a self-contained, CPU-only speech recognition bundle. It contains the TinyASR native library, selected models, a Python SDK and a standard-library worker. No Kokoro, PyTorch, NumPy, pip installation, API key or internet connection is required for inference.

## Requirements

Use Python 3.10+ and a compatible OS, CPU architecture and system libraries. Check `manifest.json` for the build platform, architecture, included packs and required glibc version on Linux. Compare with `uname -sm` and `ldd --version` on the VPS. Rebuild the native library on a compatible system if the VPS has an older glibc or a different architecture.

## Add to an application

Copy this entire directory to a stable location such as `vendor/aria-tinyasr`. From your Python application:

```python
import sys
from pathlib import Path

bundle = Path(__file__).resolve().parent / "vendor" / "aria-tinyasr"
sys.path.insert(0, str(bundle / "python"))
from aria import Engine, AriaError

with Engine() as audio:
    try:
        result = audio.transcribe("speech.wav", language="en", threads=4)
        print(result["text"])
        print(result["words"])
    except AriaError as exc:
        print(f"Transcription failed: {exc}")
```

Adjust the bundle path to your app layout. Input files are PCM16 WAV. Use `en`, `fa` or `de` when the corresponding model pack is included. English and Persian share a pack. German is bundled with French. The worker discovers models within this directory.

Reuse the engine for multiple requests and close it during application shutdown. The worker is a separate Python process and loads the model on first use. Calls on one engine are serialized. Do not close an engine while another thread is using it.

## Streaming

```python
with Engine() as audio:
    sid = audio.call("stream_open", "tinyasr", language="en",
                     sample_rate=16000)["stream_id"]
    options = {"stream_id": sid}
    try:
        # Replace capture_chunks with your application's audio source.
        for samples in capture_chunks:
            for event in audio.call("stream_push", samples=samples,
                                    options=options)["events"]:
                if event["type"] == "commit":
                    print(event["words"])
    except BaseException:
        audio.call("stream_close", options=options)
        raise
    print(audio.call("stream_finish", options=options)["text"])
```

Push mono float samples in [-1, 1] at 16 kHz. Partial events replace the previous partial display. Audio capture is the application's responsibility. This bundle has no microphone capture packages.

## Coding assistant checklist

1. Read this guide and inspect the application's audio pipeline and deployment configuration.
2. Integrate the bundled Python `Engine` without installing ML dependencies. Keep the bundle together and configure its path.
3. Reuse the engine, handle errors and close it on shutdown. Add tests for transcription and any required streaming.
4. Verify with a recording in each required language. Copy the bundle with the application to the VPS and check platform compatibility.
5. Avoid running the full A.R.I.A setup or installing Kokoro, PyTorch or extra model packages.

## Deployment checks

Run `python3 vendor/aria-tinyasr/verify.py` to check file hashes. The manifest checks integrity against the bundled hashes. Verify the archive's origin separately.

If native loading fails, check architecture, glibc and libgcc_s compatibility. Worker diagnostics go to stderr. Only copy bundles from a trusted source.

See `licenses/` for A.R.I.A and TinyASR licenses.
