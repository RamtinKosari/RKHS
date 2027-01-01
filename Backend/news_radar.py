"""Research watches backed by OpenAlex metadata."""
import json
import re
import time
from urllib.parse import urlencode, urlsplit

from flask import jsonify, request


def ensure_radar(db):
    db.execute("""CREATE TABLE IF NOT EXISTS research_watches(
        article_id TEXT PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
        work_id TEXT NOT NULL DEFAULT '', checked REAL NOT NULL DEFAULT 0,
        citation_count INTEGER, error TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1)""")
    db.execute("""CREATE TABLE IF NOT EXISTS research_citations(
        watch_id TEXT REFERENCES research_watches(article_id) ON DELETE CASCADE,
        work_id TEXT NOT NULL, data TEXT NOT NULL, unread INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(watch_id,work_id))""")


def work_id(value):
    match = re.fullmatch(r"https://openalex.org/(W[0-9]+)", str(value or ""))
    return match.group(1) if match else ""


def normalized_title(value):
    return " ".join(re.findall(r"[^\W_]+", str(value or "").casefold()))


def openalex_get(path, params, fetch):
    try:
        data, _, _, _ = fetch("https://api.openalex.org/" + path + "?" + urlencode(params))
    except OSError as exc:
        raise ValueError("OpenAlex is unavailable. Try again later.") from exc
    result = json.loads(data)
    if not isinstance(result, dict):
        raise ValueError("Invalid OpenAlex response.")
    return result


def compact_work(row):
    ident = work_id(row.get("id"))
    if not ident:
        return None
    return dict(id=ident, title=str(row.get("display_name") or row.get("title") or "Untitled")[:500],
                url="https://openalex.org/" + ident, doi=str(row.get("doi") or "")[:2048],
                date=str(row.get("publication_date") or "")[:20], citations=row.get("cited_by_count") or 0)


def refresh_watch(news, fetch, ident):
    with news.connect() as db:
        ensure_radar(db)
        row = db.execute("""SELECT w.*,a.title FROM research_watches w JOIN articles a ON a.id=w.article_id
                            WHERE w.article_id=?""", (ident,)).fetchone()
        if not row:
            raise ValueError("Research watch not found.")
        watch = dict(row)
    try:
        wid = watch["work_id"]
        if not wid:
            results = openalex_get("works", {"search": watch["title"], "per_page": 10}, fetch).get("results", [])
            match = next((r for r in results if normalized_title(r.get("display_name") or r.get("title")) ==
                          normalized_title(watch["title"]) and work_id(r.get("id"))), None)
            if not match:
                raise ValueError("No exact title match in OpenAlex. Check the paper title.")
            wid = work_id(match["id"])
        work = openalex_get("works/" + wid, {}, fetch)
        if work_id(work.get("id")) != wid:
            raise ValueError("Invalid OpenAlex work.")
        results = openalex_get("works", {"filter": "cites:" + wid, "sort": "publication_date:desc",
                                         "per_page": 50}, fetch).get("results", [])
        now = time.time()
        with news.connect() as db:
            ensure_radar(db)
            db.execute("UPDATE research_watches SET work_id=?,checked=?,citation_count=?,error='' WHERE article_id=?",
                       (wid, now, work.get("cited_by_count", 0), ident))
            for result in results[:50]:
                item = compact_work(result)
                if item:
                    db.execute("INSERT OR IGNORE INTO research_citations VALUES (?,?,?,?)",
                               (ident, item["id"], json.dumps(item), int(bool(watch["work_id"]))))
    except Exception as exc:
        # Keep the last successful snapshot available when the service is down.
        message = str(exc)[:250] if isinstance(exc, (ValueError, OSError)) else "OpenAlex request failed."
        with news.connect() as db:
            ensure_radar(db)
            db.execute("UPDATE research_watches SET checked=?,error=? WHERE article_id=?", (time.time(), message, ident))
        raise ValueError(message) from exc


def refresh_due_watches(news, fetch):
    with news.connect() as db:
        ensure_radar(db)
        ids = [r[0] for r in db.execute("""SELECT article_id FROM research_watches WHERE enabled=1
            AND checked<? ORDER BY checked LIMIT 10""", (time.time() - 86400,))]
    for ident in ids:
        try:
            refresh_watch(news, fetch, ident)
        except ValueError:
            pass


def register_radar(bp, news, fetch):
    @bp.get("/radar")
    def radar_list():
        with news.connect() as db:
            ensure_radar(db)
            rows = db.execute("""SELECT w.*,a.title,a.url,
                (SELECT count(*) FROM research_citations c WHERE c.watch_id=w.article_id AND c.unread=1) AS unread
                FROM research_watches w JOIN articles a ON a.id=w.article_id ORDER BY w.checked DESC""").fetchall()
            items = []
            for row in rows:
                citations = [dict(json.loads(c["data"]), unread=bool(c["unread"])) for c in db.execute(
                    "SELECT data,unread FROM research_citations WHERE watch_id=? ORDER BY unread DESC, rowid DESC",
                    (row["article_id"],))]
                items.append(dict(row, citations=citations))
            return jsonify(items=items)

    @bp.post("/radar")
    def radar_add():
        data = request.get_json(silent=True) or {}
        ident = data.get("article_id")
        if not isinstance(ident, str):
            raise ValueError("Choose a paper.")
        with news.connect() as db:
            ensure_radar(db)
            article = db.execute("SELECT category FROM articles WHERE id=?", (ident,)).fetchone()
            if not article or article["category"] != "paper":
                raise ValueError("Choose an existing paper.")
            db.execute("INSERT OR IGNORE INTO research_watches(article_id) VALUES (?)", (ident,))
        return jsonify(ok=True)

    @bp.post("/radar/<ident>/refresh")
    def radar_refresh(ident):
        refresh_watch(news, fetch, ident)
        return jsonify(ok=True)

    @bp.post("/radar/<ident>/read")
    def radar_read(ident):
        with news.connect() as db:
            ensure_radar(db)
            db.execute("UPDATE research_citations SET unread=0 WHERE watch_id=?", (ident,))
        return jsonify(ok=True)

    @bp.put("/radar/<ident>")
    def radar_update(ident):
        data = request.get_json(silent=True) or {}
        if type(data.get("enabled")) is not bool:
            raise ValueError("Enabled must be a boolean.")
        with news.connect() as db:
            ensure_radar(db)
            db.execute("UPDATE research_watches SET enabled=? WHERE article_id=?", (int(data["enabled"]), ident))
        return jsonify(ok=True)

    @bp.delete("/radar/<ident>")
    def radar_remove(ident):
        with news.connect() as db:
            ensure_radar(db)
            db.execute("DELETE FROM research_watches WHERE article_id=?", (ident,))
        return jsonify(ok=True)
