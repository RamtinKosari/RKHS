"""Feed fetch health and recent response history."""
import time
from flask import jsonify


def timed_fetch(fetch, url):
    start = time.monotonic()
    try:
        result, error = fetch(url), None
    except Exception as exc:
        result, error = None, exc
    return (time.monotonic() - start) * 1000, result, error


def ensure_health(db):
    db.execute("""CREATE TABLE IF NOT EXISTS feed_health_checks(
        id INTEGER PRIMARY KEY, feed_id INTEGER REFERENCES feeds(id) ON DELETE CASCADE,
        checked REAL NOT NULL, milliseconds REAL NOT NULL, error TEXT NOT NULL DEFAULT '')""")
    db.execute("CREATE INDEX IF NOT EXISTS feed_health_time ON feed_health_checks(checked)")


def record_health(db, feed_id, elapsed, error=""):
    ensure_health(db)
    now = time.time()
    db.execute("INSERT INTO feed_health_checks(feed_id,checked,milliseconds,error) VALUES (?,?,?,?)",
               (feed_id, now, elapsed, str(error)[:300]))
    db.execute("DELETE FROM feed_health_checks WHERE checked<?", (now - 30 * 86400,))


def health_report(db):
    ensure_health(db)
    now = time.time()
    rows = db.execute("""SELECT f.id,f.name,f.url,f.enabled,f.interval,f.last_fetch,f.last_success,f.error,
        count(h.id) AS checks,coalesce(sum(h.error<>''),0) AS failures,avg(h.milliseconds) AS average_ms,
        max(h.checked) AS last_check FROM feeds f LEFT JOIN feed_health_checks h
        ON h.feed_id=f.id AND h.checked>=? GROUP BY f.id ORDER BY f.name""", (now - 7 * 86400,)).fetchall()
    result = []
    for row in rows:
        item = dict(row)
        if not row["enabled"]:
            status = "paused"
        elif row["error"]:
            status = "failing"
        elif not row["last_success"]:
            status = "unverified"
        elif now - row["last_success"] > max(row["interval"] * 180, 3600):
            status = "stale"
        else:
            status = "healthy"
        item["status"] = status
        item["recent_articles"] = db.execute("SELECT count(*) FROM articles WHERE feed_id=? AND published>=?",
                                            (row["id"], now - 7 * 86400)).fetchone()[0]
        result.append(item)
    return result


def register_health(bp, news):
    @bp.get("/health")
    def feed_health():
        with news.connect() as db:
            return jsonify(items=health_report(db))
