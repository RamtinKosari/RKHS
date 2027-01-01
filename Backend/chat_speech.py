"""Local TinyASR transcription. Only the bundled A.R.I.A Python SDK is used."""
import atexit
import math
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import wave
from pathlib import Path

BUNDLE = Path(__file__).resolve().parent / "vendor" / "aria-tinyasr"
LANGUAGES = ("en", "fa", "de")
MAX_BYTES = 20 * 1024 * 1024
MAX_SECONDS = 120
_lock = threading.RLock()
_engine = None
_streams = {}


class SpeechError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _get_engine():
    global _engine
    if _engine is None:
        if not (BUNDLE / "lib/libtinyasr.so").is_file() or sys.platform != "linux":
            raise SpeechError("TinyASR requires the bundled Linux x86_64 SDK and compatible glibc.", 503)
        try:
            path = str(BUNDLE / "python")
            if path not in sys.path:
                sys.path.insert(0, path)
            from aria import Engine
            _engine = Engine()
        except (ImportError, OSError) as exc:
            raise SpeechError("Could not start the bundled A.R.I.A engine.", 503) from exc
    return _engine


def close():
    global _engine
    with _lock:
        if _engine:
            _engine.close()
            _engine = None
        _streams.clear()


atexit.register(close)


def _language(language):
    if language not in LANGUAGES:
        raise SpeechError("Choose English, Persian or German.")
    return language


def _call(op, **kwargs):
    try:
        return _get_engine().call(op, "tinyasr", **kwargs)
    except SpeechError:
        raise
    except Exception as exc:
        # A dead worker cannot be reused.
        if "worker exited" in str(exc) or "communication failed" in str(exc):
            close()
        raise SpeechError("TinyASR could not process the audio. Check the backend logs and SDK compatibility.", 503) from exc


def capabilities():
    import platform
    return {"available": sys.platform == "linux" and platform.machine() in ("x86_64", "AMD64")
            and (BUNDLE / "lib/libtinyasr.so").is_file(),
            "languages": list(LANGUAGES), "ffmpeg": bool(shutil.which("ffmpeg")),
            "maxSeconds": MAX_SECONDS, "maxMB": MAX_BYTES // (1024 * 1024)}


def transcribe(data, language):
    language = _language(language)
    if not data or len(data) > MAX_BYTES:
        raise SpeechError("Audio must be between 1 byte and 20 MB.")
    if data.startswith(b"RIFF") and data[8:12] == b"WAVE":
        fmt = "wav"
    elif data.startswith(b"OggS"):
        fmt = "ogg"
    elif data.startswith(b"\x1aE\xdf\xa3"):
        fmt = "matroska"
    elif data[4:8] == b"ftyp":
        fmt = "mov"
    elif data.startswith(b"ID3") or (len(data) > 1 and data[0] == 255 and data[1] & 224 == 224):
        fmt = "mp3"
    else:
        raise SpeechError("Use a WAV, WebM, Ogg, MP3 or MP4 audio recording.")
    with tempfile.TemporaryDirectory(prefix="rkhs-speech-") as directory:
        source, normalized = Path(directory) / "input", Path(directory) / "audio.wav"
        source.write_bytes(data)
        direct = False
        if fmt == "wav":
            try:
                with wave.open(str(source), "rb") as wav:
                    duration = wav.getnframes() / wav.getframerate()
                    if duration > MAX_SECONDS:
                        raise SpeechError("Audio is limited to 120 seconds.")
                    direct = wav.getsampwidth() == 2 and wav.getcomptype() == "NONE"
            except (wave.Error, EOFError, ZeroDivisionError) as exc:
                raise SpeechError("Invalid WAV audio.") from exc
        if direct:
            normalized = source
        else:
            ffmpeg = shutil.which("ffmpeg")
            if not ffmpeg:
                raise SpeechError("Install ffmpeg to transcribe this audio format.", 503)
            try:
                result = subprocess.run([ffmpeg, "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
                    "-f", fmt, "-i", str(source), "-t", str(MAX_SECONDS + 1), "-vn", "-ac", "1",
                    "-ar", "16000", "-c:a", "pcm_s16le", str(normalized)],
                    capture_output=True, timeout=40, check=False)
                if result.returncode:
                    raise SpeechError("Could not decode this audio recording.")
                with wave.open(str(normalized), "rb") as wav:
                    if wav.getnframes() / wav.getframerate() > MAX_SECONDS:
                        raise SpeechError("Audio is limited to 120 seconds.")
            except (OSError, wave.Error, subprocess.TimeoutExpired) as exc:
                raise SpeechError("Audio conversion failed or timed out.") from exc
        with _lock:
            try:
                return _get_engine().transcribe(str(normalized), language=language, threads=2)
            except SpeechError:
                raise
            except Exception as exc:
                raise SpeechError("TinyASR transcription failed. Check SDK compatibility.", 503) from exc


def _cleanup():
    now = time.monotonic()
    for sid, state in list(_streams.items()):
        if now - state["updated"] > 90:
            try:
                _call("stream_close", options={"stream_id": state["native"]})
            except SpeechError:
                pass
            _streams.pop(sid, None)


def stream_open(owner, language):
    language = _language(language)
    with _lock:
        _cleanup()
        if len(_streams) >= 4:
            raise SpeechError("Speech recognition is busy. Try again shortly.", 429)
        result = _call("stream_open", language=language, sample_rate=16000, options={"threads": 2})
        sid = secrets.token_urlsafe(24)
        _streams[sid] = {"owner": owner, "native": result["stream_id"], "updated": time.monotonic(), "samples": 0}
        return {"stream": sid}


def stream_action(owner, sid, action, samples=None):
    with _lock:
        _cleanup()
        state = _streams.get(sid)
        if not state or state["owner"] != owner:
            raise SpeechError("Speech session expired or was not found.", 404)
        options = {"stream_id": state["native"]}
        if action == "push":
            if not isinstance(samples, list) or not 1 <= len(samples) <= 16000:
                raise SpeechError("Send at most 16000 mono samples per chunk.")
            if any(not isinstance(x, (float, int)) or not math.isfinite(x) or abs(x) > 1 for x in samples):
                raise SpeechError("Samples must be finite values between -1 and 1.")
            if state["samples"] + len(samples) > MAX_SECONDS * 16000:
                stream_action(owner, sid, "close")
                raise SpeechError("Speech sessions are limited to 120 seconds.")
            state["samples"] += len(samples); state["updated"] = time.monotonic()
            return _call("stream_push", samples=samples, sample_rate=16000, options=options)
        try:
            return _call("stream_finish" if action == "finish" else "stream_close", options=options)
        finally:
            _streams.pop(sid, None)
