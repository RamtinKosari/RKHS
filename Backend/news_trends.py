"""Trend statistics over locally indexed News articles."""
from datetime import datetime, timedelta, timezone

from flask import jsonify, request


def trend_report(db, days, now=None):
    today = (now or datetime.now(timezone.utc)).astimezone(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    start = today - timedelta(days=days - 1)
    previous = start - timedelta(days=days)
    end = today + timedelta(days=1)
    dates = [(previous + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(days * 2)]
    totals = db.execute("""SELECT count(*) AS total,
        sum(published>=?) AS current FROM articles WHERE published>=? AND published<?""",
        (start.timestamp(), previous.timestamp(), end.timestamp())).fetchone()
    topics = []
    for topic in db.execute("SELECT id,name,color FROM topics WHERE enabled=1 ORDER BY name"):
        rows = db.execute("""SELECT strftime('%Y-%m-%d',a.published,'unixepoch') AS day,
            count(*) AS n FROM article_topics t JOIN articles a ON a.id=t.article_id
            WHERE t.topic_id=? AND a.published>=? AND a.published<? GROUP BY day""",
            (topic["id"], previous.timestamp(), end.timestamp())).fetchall()
        counts = {r["day"]: r["n"] for r in rows}
        series = [counts.get(d, 0) for d in dates]
        sources = db.execute("""SELECT count(DISTINCT a.source) FROM article_topics t JOIN articles a ON a.id=t.article_id
            WHERE t.topic_id=? AND a.published>=? AND a.published<?""",
            (topic["id"], start.timestamp(), end.timestamp())).fetchone()[0]
        topics.append(dict(topic, current=sum(series[days:]), previous=sum(series[:days]), sources=sources,
                           series=series[days:]))
    topics.sort(key=lambda t: (t["current"] - t["previous"], t["current"]), reverse=True)
    return dict(days=days, dates=dates[days:], start=start.strftime("%Y-%m-%d"),
                previous_start=previous.strftime("%Y-%m-%d"), total=totals["total"] or 0,
                current_total=totals["current"] or 0, topics=topics)


def register_trends(bp, news):
    @bp.get("/trends")
    def trends():
        try:
            days = int(request.args.get("days", 7))
        except ValueError:
            raise ValueError("Invalid trend period.")
        if days not in (7, 30):
            raise ValueError("Choose 7 or 30 days.")
        with news.connect() as db:
            return jsonify(trend_report(db, days))
