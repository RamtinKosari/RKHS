"""Browse and compare locally discovered Hugging Face model metadata."""
import json
import re
import time

from flask import jsonify, request

MODEL_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*")


def ensure_models(db):
    db.execute("""CREATE TABLE IF NOT EXISTS model_explorer(
        model_id TEXT PRIMARY KEY, metadata TEXT NOT NULL DEFAULT '{}', fetched REAL NOT NULL DEFAULT 0)""")


def model_metadata(row):
    if not isinstance(row, dict):
        raise ValueError("Invalid model metadata.")
    tags = row.get("tags") if isinstance(row.get("tags"), list) else []
    card = row.get("cardData") if isinstance(row.get("cardData"), dict) else {}
    def tag_value(prefix):
        return next((t[len(prefix):] for t in tags if isinstance(t, str) and t.startswith(prefix)), "")
    siblings = row.get("siblings") if isinstance(row.get("siblings"), list) else []
    formats = {}
    for file in siblings:
        if not isinstance(file, dict):
            continue
        name = str(file.get("rfilename") or "").lower()
        fmt = next((ext for ext in ("safetensors", "gguf", "onnx") if name.endswith("." + ext)), None)
        if fmt:
            size = file.get("size")
            if not isinstance(size, int) and isinstance(file.get("lfs"), dict):
                size = file["lfs"].get("size")
            entry = formats.setdefault(fmt, {"files": 0, "bytes": 0, "complete": True})
            entry["files"] += 1
            if type(size) is int and size >= 0:
                entry["bytes"] += size
            else:
                entry["complete"] = False
    safe = row.get("safetensors") if isinstance(row.get("safetensors"), dict) else {}
    total = safe.get("total")
    return dict(task=row.get("pipeline_tag") or "", license=card.get("license") or tag_value("license:"),
                gated=row.get("gated") or False, downloads=row.get("downloads"), likes=row.get("likes"),
                parameters=total if type(total) is int else None, formats=formats,
                languages=card.get("language") or [], tags=[t for t in tags if isinstance(t, str)][:100])


def register_models(bp, news, fetch):
    @bp.get("/models")
    def list_models():
        query = request.args.get("q", "").casefold()[:200]
        with news.connect() as db:
            ensure_models(db)
            models = {}
            for row in db.execute("""SELECT title,summary FROM articles WHERE summary LIKE 'Hugging Face model card%'
                                      AND url LIKE 'https://huggingface.co/%' ORDER BY published DESC LIMIT 3000"""):
                ident = row["title"]
                if MODEL_ID.fullmatch(ident):
                    models.setdefault(ident, dict(id=ident, summary=row["summary"], metadata={}, fetched=0))
            for row in db.execute("SELECT * FROM model_explorer ORDER BY fetched DESC"):
                models.setdefault(row["model_id"], dict(id=row["model_id"], summary="", metadata={}, fetched=0))
                models[row["model_id"]].update(metadata=json.loads(row["metadata"]), fetched=row["fetched"])
            items = [m for m in models.values() if query in (m["id"] + " " + m["summary"] +
                     json.dumps(m["metadata"])).casefold()]
            return jsonify(items=items[:500], total=len(items))

    @bp.post("/models/refresh")
    def refresh_model():
        data = request.get_json(silent=True) or {}
        ident = data.get("id")
        if not isinstance(ident, str) or len(ident) > 200 or not MODEL_ID.fullmatch(ident):
            raise ValueError("Enter a Hugging Face model ID such as organization/model.")
        try:
            raw, _, _, _ = fetch("https://huggingface.co/api/models/" + ident + "?blobs=true")
            row = json.loads(raw)
            if not isinstance(row, dict) or row.get("private") or row.get("disabled"):
                raise ValueError("Model is unavailable.")
            metadata = model_metadata(row)
        except (OSError, ValueError) as exc:
            raise ValueError("Could not load model metadata: " + str(exc)[:200]) from exc
        with news.connect() as db:
            ensure_models(db)
            db.execute("INSERT OR REPLACE INTO model_explorer VALUES (?,?,?)", (ident, json.dumps(metadata), time.time()))
        return jsonify(id=ident, metadata=metadata)
