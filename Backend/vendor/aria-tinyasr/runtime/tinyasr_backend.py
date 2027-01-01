"""TinyASR adapter shared by the full and standalone workers."""
import ctypes
import json
import os
from audio_io import audio

cache = {}
sessions = {}

def load_tiny(opt, language=None):
    libpath = opt.get("library_path") or os.environ.get("ARIA_TINYASR_LIBRARY")
    german = (language or "").lower().replace("_", "-").split("-")[0] == "de"
    model = (opt.get("model_path")
             or (os.environ.get("ARIA_TINYASR_GERMAN_MODEL") if german else None)
             or os.environ.get("ARIA_TINYASR_MODEL"))
    vad = opt.get("vad_path") or os.environ.get("ARIA_TINYASR_VAD")
    if not all((libpath, model, vad)):
        raise ValueError("tinyasr requires library_path, model_path and vad_path")
    key = ("tinyasr", libpath, model, vad, int(opt.get("threads", 1)))
    if key not in cache:
        lib = ctypes.CDLL(libpath)
        ptr, size, string = ctypes.c_void_p, ctypes.c_size_t, ctypes.c_char_p
        signatures = {
            "tinyasr_version": ([], ctypes.c_uint32),
            "tinyasr_session_new": ([ptr, string, ptr, ctypes.c_uint32, ctypes.c_int, string, size], ptr),
            "tinyasr_session_push": ([ptr, ctypes.POINTER(ctypes.c_float), size], string),
            "tinyasr_session_finish": ([ptr], string),
            "tinyasr_session_free": ([ptr], None),
            "tinyasr_load_file": ([string, string, string, size], ptr),
            "tinyasr_free": ([ptr], None),
            "tinyasr_set_threads": ([ptr, ctypes.c_uint32], None),
            "tinyasr_file_new": ([ptr, string, ctypes.c_uint32, string, size], ptr),
            "tinyasr_file_push": ([ptr, ctypes.POINTER(ctypes.c_float), size], None),
            "tinyasr_file_finish": ([ptr], None),
            "tinyasr_file_next": ([ptr], string),
            "tinyasr_file_free": ([ptr], None),
        }
        for name, (args, ret) in signatures.items():
            fn = getattr(lib, name)
            fn.argtypes, fn.restype = args, ret
        if lib.tinyasr_version() != 10:
            raise ValueError("TinyASR C API version 10 required")
        err = ctypes.create_string_buffer(512)
        handle = lib.tinyasr_load_file(os.fsencode(model), os.fsencode(vad), err, len(err))
        if not handle:
            raise ValueError(err.value.decode(errors="replace"))
        lib.tinyasr_set_threads(handle, key[-1])
        cache[key] = (lib, handle)
    return cache[key]

def join_words(words):
    text = ""
    for word in words:
        if text and not word.get("join", False):
            text += " "
        text += word["text"]
    return text

def tiny_stream(req, opt):
    op = req["op"]
    sid = opt.get("stream_id")
    if sid is None:
        raise ValueError("stream_id required")
    if op == "stream_open":
        if sid in sessions:
            raise ValueError("stream already open")
        if req.get("sample_rate") != 16000:
            raise ValueError("native TinyASR streaming requires 16000 Hz")
        lang = req.get("language")
        if not lang:
            raise ValueError("tinyasr requires one language code")
        lib, model = load_tiny(opt, lang)
        err = ctypes.create_string_buffer(512)
        handle = lib.tinyasr_session_new(model, lang.encode(), None,
                    int(opt.get("beam", 4)), int(opt.get("low_cpu", 0)), err, len(err))
        if not handle:
            raise ValueError(err.value.decode(errors="replace"))
        sessions[sid] = (lib, handle, [])
        return {"stream_id": sid}
    if sid not in sessions:
        raise ValueError("unknown TinyASR stream")
    lib, handle, words = sessions[sid]
    if op == "stream_close":
        lib.tinyasr_session_free(handle)
        del sessions[sid]
        return {"closed": True}
    if op == "stream_push":
        samples = req.get("samples")
        if samples is None or req.get("sample_rate") not in (None, 16000):
            raise ValueError("expected 16000 Hz mono samples")
        buf = (ctypes.c_float * len(samples))(*samples)
        data = lib.tinyasr_session_push(handle, buf, len(samples))
    else:
        data = lib.tinyasr_session_finish(handle)
    try:
        events = json.loads(data) if data else []
        for event in events:
            if event["type"] == "commit":
                words.extend(event["words"])
            elif event["type"] == "replace":
                words[:] = event["words"]
        if op == "stream_finish":
            return {"text": join_words(words), "words": words}
        return {"events": events}
    finally:
        if op == "stream_finish":
            lib.tinyasr_session_free(handle)
            del sessions[sid]

def tinyasr(req, opt):
    if req["op"].startswith("stream_"):
        return tiny_stream(req, opt)
    if req["op"] != "transcribe":
        raise ValueError("tinyasr supports transcribe and streaming")
    lang = req.get("language")
    if not lang:
        raise ValueError("tinyasr requires one language code")
    lib, handle = load_tiny(opt, lang)
    samples, _ = audio(req, 16000)
    err = ctypes.create_string_buffer(512)
    f = lib.tinyasr_file_new(handle, lang.encode(), int(opt.get("beam", 4)), err, len(err))
    if not f:
        raise ValueError(err.value.decode(errors="replace"))
    words = []
    try:
        def drain():
            while True:
                data = lib.tinyasr_file_next(f)
                if data is None:
                    break
                words.extend(json.loads(data))
        for i in range(0, len(samples), 16000):
            chunk = samples[i:i+16000]
            buf = (ctypes.c_float * len(chunk))(*chunk)
            lib.tinyasr_file_push(f, buf, len(chunk))
            drain()
        lib.tinyasr_file_finish(f)
        drain()
    finally:
        lib.tinyasr_file_free(f)
    return {"text": join_words(words), "words": words, "language": lang}
