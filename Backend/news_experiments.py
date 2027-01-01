"""Local experiment queue for research and model evaluations."""
import time

from flask import jsonify, request


def ensure_experiments(db):
    db.execute("""CREATE TABLE IF NOT EXISTS research_experiments(
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'queued', hardware TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '', results TEXT NOT NULL DEFAULT '',
        created REAL NOT NULL, updated REAL NOT NULL)""")


def register_experiments(bp, news, canonical_url, text_field):
    def fields(data, old=None):
        def value(key, default=""):
            return data.get(key, old[key] if old else default)
        name = text_field(value("name"), "Experiment name", 500)
        url = value("url")
        if url:
            url = canonical_url(url)
        status = value("status", "queued")
        if status not in ("queued", "testing", "completed", "paused"):
            raise ValueError("Invalid experiment status.")
        return (name, url, status, text_field(value("hardware"), "Hardware", 1000, False),
                text_field(value("notes"), "Notes", 30000, False),
                text_field(value("results"), "Results", 30000, False))

    @bp.get("/experiments")
    def experiments_list():
        with news.connect() as db:
            ensure_experiments(db)
            return jsonify(items=[dict(r) for r in db.execute("SELECT * FROM research_experiments ORDER BY updated DESC")])

    @bp.post("/experiments")
    def experiment_add():
        data = request.get_json(silent=True) or {}
        values = fields(data)
        with news.connect() as db:
            ensure_experiments(db)
            if values[1]:
                existing = db.execute("SELECT * FROM research_experiments WHERE url=? LIMIT 1", (values[1],)).fetchone()
                if existing:
                    return jsonify(item=dict(existing), existing=True)
            now = time.time()
            ident = db.execute("""INSERT INTO research_experiments(name,url,status,hardware,notes,results,created,updated)
                VALUES (?,?,?,?,?,?,?,?)""", (*values, now, now)).lastrowid
            return jsonify(item=dict(db.execute("SELECT * FROM research_experiments WHERE id=?", (ident,)).fetchone()), existing=False), 201

    @bp.put("/experiments/<int:ident>")
    def experiment_update(ident):
        data = request.get_json(silent=True) or {}
        with news.connect() as db:
            ensure_experiments(db)
            old = db.execute("SELECT * FROM research_experiments WHERE id=?", (ident,)).fetchone()
            if not old:
                raise ValueError("Experiment not found.")
            values = fields(data, old)
            db.execute("""UPDATE research_experiments SET name=?,url=?,status=?,hardware=?,notes=?,results=?,updated=?
                WHERE id=?""", (*values, time.time(), ident))
            return jsonify(item=dict(db.execute("SELECT * FROM research_experiments WHERE id=?", (ident,)).fetchone()))

    @bp.delete("/experiments/<int:ident>")
    def experiment_delete(ident):
        with news.connect() as db:
            ensure_experiments(db)
            db.execute("DELETE FROM research_experiments WHERE id=?", (ident,))
        return jsonify(ok=True)
