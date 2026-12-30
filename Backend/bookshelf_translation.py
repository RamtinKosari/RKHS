"""Local translation using installed Argos models and CTranslate2.

The caller supplies text only. Model discovery reads installed packages and never
updates the package index or downloads a sentence splitter.
"""
import os
import re
import sys
import textwrap
import threading
from collections import deque
from functools import lru_cache
from pathlib import Path

_LOCK = threading.RLock()


def configure_local_translation():
    """Use a project-local installation when present, preserving explicit overrides."""
    local = Path(__file__).resolve().parents[1] / ".local" / "translation"
    python_dir = local / "python"
    if python_dir.is_dir():
        if str(python_dir) not in sys.path:
            sys.path.append(str(python_dir))
        os.environ.setdefault("ARGOS_PACKAGES_DIR", str(local / "packages"))


configure_local_translation()


def _packages():
    try:
        from argostranslate import package
    except ImportError as exc:
        raise RuntimeError("Install Argos Translate and language models on the server.") from exc
    return [p for p in package.get_installed_packages()
            if p.type == "translate" and p.from_code and p.to_code]


def _routes(packages):
    """Find shortest installed directions, including paths through a pivot."""
    edges, names = {}, {}
    for p in packages:
        edges.setdefault(p.from_code, {})[p.to_code] = p
        names[p.from_code] = p.from_name
        names[p.to_code] = p.to_name
    routes = {}
    for source in names:
        queue = deque([(source, [])])
        seen = {source}
        while queue:
            code, path = queue.popleft()
            for target, package in edges.get(code, {}).items():
                if target not in seen:
                    seen.add(target)
                    next_path = path + [package]
                    routes[source, target] = next_path
                    queue.append((target, next_path))
    return names, routes


def translation_languages():
    with _LOCK:
        try:
            names, routes = _routes(_packages())
            return {"available": True,
                    "languages": [{"code": c, "name": n} for c, n in sorted(names.items())],
                    "pairs": [{"source": s, "target": t} for s, t in sorted(routes)],
                    "indirectPairs": [{"source": s, "target": t, "via": [p.to_code for p in path[:-1]]}
                                      for (s, t), path in sorted(routes.items()) if len(path) > 1]}
        except RuntimeError as exc:
            return {"available": False, "languages": [], "pairs": [], "error": str(exc)}
        except Exception:
            return {"available": False, "languages": [], "pairs": [], "error": "Could not read installed models."}


@lru_cache(maxsize=2)
def _translator(path, device, compute_type, threads):
    import ctranslate2
    return ctranslate2.Translator(path, device=device, compute_type=compute_type, intra_threads=threads)


def _translate_chunk(package, text):
    translator = _translator(str(package.package_path / "model"),
                             os.environ.get("ARGOS_DEVICE_TYPE", "cpu"),
                             os.environ.get("ARGOS_COMPUTE_TYPE", "auto"),
                             int(os.environ.get("ARGOS_INTRA_THREADS", "0")))
    tokens = package.tokenizer.encode(text)
    prefix = [[package.target_prefix]] if package.target_prefix else None
    result = translator.translate_batch([tokens], target_prefix=prefix, replace_unknowns=True,
                                        beam_size=4, num_hypotheses=1, length_penalty=0.2)
    value = package.tokenizer.decode(result[0].hypotheses[0])
    if package.target_prefix and value.startswith(package.target_prefix):
        value = value[len(package.target_prefix):]
    return value.lstrip()


def translate_selection(text, source, target):
    if (not isinstance(text, str) or not text.strip() or len(text) > 3000
            or not isinstance(source, str) or not isinstance(target, str)):
        raise ValueError("Select up to 3000 characters and choose a language pair.")
    with _LOCK:
        try:
            _, routes = _routes(_packages())
            route = routes.get((source, target))
            if not route:
                raise ValueError("This translation direction is not installed.")
            lines = []
            for paragraph in text.splitlines():
                sentences = re.split(r"(?<=[.!?…؟])\s+|(?<=[。！？])", paragraph.strip())
                chunks = [chunk for sentence in sentences
                          for chunk in textwrap.wrap(sentence, width=400, break_long_words=True)]
                translated = []
                for chunk in chunks:
                    for package in route:
                        chunk = _translate_chunk(package, chunk)
                    translated.append(chunk)
                lines.append(" ".join(translated))
            return "\n".join(lines)
        except (ValueError, RuntimeError):
            raise
        except Exception as exc:
            raise RuntimeError("Local translation failed. Check the installed models and server logs.") from exc
