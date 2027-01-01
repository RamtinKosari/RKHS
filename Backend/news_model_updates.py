"""Follow Hugging Face model repositories and discover family releases."""
import hashlib
import json
import re
import time
from urllib.parse import urlencode

from flask import jsonify, request

if __package__:
    from .news_models import MODEL_ID, model_metadata
else:
    from news_models import MODEL_ID, model_metadata

SOUNDS = ("chime", "bell", "pulse", "digital", "silent")


def ensure_updates(db):
    db.execute("""CREATE TABLE IF NOT EXISTS model_watches(
        id INTEGER PRIMARY KEY, kind TEXT NOT NULL, owner TEXT NOT NULL, term TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1, alert INTEGER NOT NULL DEFAULT 1, sound TEXT NOT NULL DEFAULT 'chime',
        checked REAL NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', initialized INTEGER NOT NULL DEFAULT 0,
        UNIQUE(kind,owner,term))""")
    db.execute("""CREATE TABLE IF NOT EXISTS model_watch_snapshots(
        watch_id INTEGER REFERENCES model_watches(id) ON DELETE CASCADE, model_id TEXT NOT NULL,
        fingerprint TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(watch_id,model_id))""")
    db.execute("""CREATE TABLE IF NOT EXISTS model_update_events(
        id TEXT PRIMARY KEY, watch_id INTEGER REFERENCES model_watches(id) ON DELETE CASCADE,
        model_id TEXT NOT NULL, kind TEXT NOT NULL, changes TEXT NOT NULL, created REAL NOT NULL, unread INTEGER NOT NULL DEFAULT 1)""")


def snapshot(row):
    ident = row.get("id") or row.get("modelId")
    if not isinstance(ident, str) or not MODEL_ID.fullmatch(ident) or row.get("private") or row.get("disabled"):
        return None
    meta = model_metadata(row)
    return dict(id=ident, revision=str(row.get("sha") or "")[:100], modified=str(row.get("lastModified") or "")[:50],
                task=meta["task"], license=meta["license"], gated=meta["gated"], parameters=meta["parameters"],
                tags=sorted(meta["tags"]))


def refresh_model_watch(news, fetch, ident):
    with news.connect() as db:
        ensure_updates(db)
        row = db.execute("SELECT * FROM model_watches WHERE id=?", (ident,)).fetchone()
        if not row:
            raise ValueError("Model watch not found.")
        watch = dict(row)
    try:
        if watch["kind"] == "model":
            url = "https://huggingface.co/api/models/" + watch["owner"] + "/" + watch["term"]
        else:
            url = "https://huggingface.co/api/models?" + urlencode(dict(author=watch["owner"], search=watch["term"],
                     sort="createdAt", direction=-1, limit=30, full="true"))
        raw, _, _, _ = fetch(url)
        payload = json.loads(raw)
        rows = [payload] if watch["kind"] == "model" else payload
        if not isinstance(rows, list):
            raise ValueError("Invalid model response.")
        snapshots = [s for row in rows[:30] if isinstance(row, dict) and (s := snapshot(row))]
        if watch["kind"] == "model" and not snapshots:
            raise ValueError("Model is unavailable.")
        events = []
        now = time.time()
        with news.connect() as db:
            ensure_updates(db)
            if not db.execute("SELECT 1 FROM model_watches WHERE id=?", (ident,)).fetchone():
                return
            for data in snapshots:
                previous = db.execute("SELECT data FROM model_watch_snapshots WHERE watch_id=? AND model_id=?",
                                      (ident, data["id"])).fetchone()
                changes = []
                if previous:
                    old = json.loads(previous["data"])
                    for field in ("revision", "task", "license", "gated", "parameters", "tags") + (() if old.get("revision") and data.get("revision") else ("modified",)):
                        if old.get(field) != data.get(field):
                            if field in ("task", "license", "gated", "parameters"):
                                changes.append(f"{field}: {str(old.get(field))[:80]} → {str(data.get(field))[:80]}")
                            else:
                                changes.append(field)
                kind = "new model" if not previous else "updated"
                if watch["initialized"] and (not previous or changes):
                    fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
                    key = hashlib.sha256(f"{ident}:{data['id']}:{fingerprint}:{now}".encode()).hexdigest()
                    inserted = db.execute("INSERT OR IGNORE INTO model_update_events VALUES (?,?,?,?,?,?,1)",
                                          (key, ident, data["id"], kind, json.dumps(changes), now)).rowcount
                    if inserted:
                        events.append((key, data["id"], kind, changes))
                fp = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
                db.execute("INSERT OR REPLACE INTO model_watch_snapshots VALUES (?,?,?,?)",
                           (ident, data["id"], fp, json.dumps(data)))
            db.execute("UPDATE model_watches SET checked=?,error='',initialized=1 WHERE id=?", (now, ident))
        if watch["alert"] and news.on_notice:
            for key, model, kind, changes in events:
                try:
                    news.on_notice("model-" + key, "[RKHS] Model " + kind + " · " + model +
                                  (" · " + ", ".join(changes) if changes else ""), watch["sound"], "https://huggingface.co/" + model)
                except Exception:
                    pass
    except Exception as exc:
        with news.connect() as db:
            ensure_updates(db)
            db.execute("UPDATE model_watches SET checked=?,error=? WHERE id=?", (time.time(), str(exc)[:250], ident))
        raise ValueError("Could not check model watch: " + str(exc)[:200]) from exc


def refresh_due_models(news, fetch):
    with news.connect() as db:
        ensure_updates(db)
        ids = [r[0] for r in db.execute("""SELECT id FROM model_watches WHERE enabled=1 AND
            (checked=0 OR (error='' AND checked<?) OR (error<>'' AND checked<?)) ORDER BY checked LIMIT 5""",
            (time.time() - 86400, time.time() - 3600))]
    for ident in ids:
        try:
            refresh_model_watch(news, fetch, ident)
        except ValueError:
            pass


def register_model_updates(bp, news, fetch):
    @bp.get("/model-updates")
    def update_list():
        with news.connect() as db:
            ensure_updates(db)
            watches = [dict(r) for r in db.execute("SELECT * FROM model_watches ORDER BY owner,term")]
            events = [dict(r, changes=json.loads(r["changes"])) for r in db.execute(
                "SELECT * FROM model_update_events ORDER BY created DESC LIMIT 200")]
            return jsonify(watches=watches, events=events)

    @bp.post("/model-updates")
    def add_watch():
        data = request.get_json(silent=True) or {}
        kind, owner, term = data.get("kind"), data.get("owner"), data.get("term")
        if kind not in ("model", "family") or not isinstance(owner, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,99}", owner):
            raise ValueError("Choose a model or family and a valid publisher.")
        if not isinstance(term, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,199}", term):
            raise ValueError("Enter a model name or family search term.")
        sound = data.get("sound", "chime")
        if sound not in SOUNDS:
            raise ValueError("Invalid sound.")
        with news.connect() as db:
            ensure_updates(db)
            db.execute("INSERT OR IGNORE INTO model_watches(kind,owner,term,alert,sound) VALUES (?,?,?,?,?)",
                       (kind, owner, term, int(data.get("alert", True) is True), sound))
            ident = db.execute("SELECT id FROM model_watches WHERE kind=? AND owner=? AND term=?", (kind, owner, term)).fetchone()[0]
        return jsonify(id=ident), 201

    @bp.post("/model-updates/<int:ident>/refresh")
    def refresh_watch(ident):
        refresh_model_watch(news, fetch, ident)
        return jsonify(ok=True)

    @bp.put("/model-updates/<int:ident>")
    def update_watch(ident):
        data = request.get_json(silent=True) or {}
        if type(data.get("enabled")) is not bool or type(data.get("alert")) is not bool or data.get("sound") not in SOUNDS:
            raise ValueError("Invalid watch settings.")
        with news.connect() as db:
            ensure_updates(db)
            db.execute("UPDATE model_watches SET enabled=?,alert=?,sound=? WHERE id=?",
                       (int(data["enabled"]), int(data["alert"]), data["sound"], ident))
        return jsonify(ok=True)

    @bp.delete("/model-updates/<int:ident>")
    def delete_watch(ident):
        with news.connect() as db:
            ensure_updates(db)
            db.execute("DELETE FROM model_watches WHERE id=?", (ident,))
        return jsonify(ok=True)

    @bp.post("/model-updates/read")
    def read_updates():
        with news.connect() as db:
            ensure_updates(db)
            db.execute("UPDATE model_update_events SET unread=0")
        return jsonify(ok=True)
