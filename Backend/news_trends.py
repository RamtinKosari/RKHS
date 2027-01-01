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


def parse_day(value):
    try:
        if not isinstance(value, str) or len(value) != 10:
            raise ValueError()
        return datetime.strptime(value, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        raise ValueError("Use dates in YYYY-MM-DD format.") from None


def date_window(start, end):
    first, last = parse_day(start), parse_day(end)
    days = (last - first).days + 1
    if not 1 <= days <= 366:
        raise ValueError("Choose a period between 1 and 366 days.")
    if last.date() > datetime.now(timezone.utc).date():
        raise ValueError("The end date cannot be in the future.")
    return first, last + timedelta(days=1), days


def trend_details(db, topic_id, start, end, offset=0):
    first, stop, _ = date_window(start, end)
    topic = db.execute("SELECT id,name,color FROM topics WHERE id=?", (topic_id,)).fetchone()
    if not topic:
        raise ValueError("Topic not found.")
    args = (topic_id, first.timestamp(), stop.timestamp())
    joined = """ FROM article_topics t JOIN articles a ON a.id=t.article_id
        WHERE t.topic_id=? AND a.published>=? AND a.published<?"""
    total = db.execute("SELECT count(*)" + joined, args).fetchone()[0]
    sources = [dict(r) for r in db.execute("SELECT a.source,count(*) AS count" + joined +
        " GROUP BY a.source ORDER BY count DESC,a.source LIMIT 10", args)]
    rows = db.execute("SELECT a.id,a.title,a.url,a.source,a.published,a.date_inferred,a.date_only,a.category" + joined +
                      " ORDER BY a.published DESC,a.id LIMIT 30 OFFSET ?", (*args, offset)).fetchall()
    return dict(topic=dict(topic), start=start, end=end, total=total, sources=sources,
                items=[dict(r) for r in rows], offset=offset)


def register_trends(bp, news):
    @bp.get("/trends")
    def trends():
        if "start" in request.args or "end" in request.args:
            _, last, days = date_window(request.args.get("start"), request.args.get("end"))
            anchor = last - timedelta(days=1)
        else:
            try:
                days = int(request.args.get("days", 7))
            except ValueError:
                raise ValueError("Invalid trend period.")
            if days not in (7, 30):
                raise ValueError("Choose 7 or 30 days.")
            anchor = None
        with news.connect() as db:
            return jsonify(trend_report(db, days, anchor))

    @bp.get("/trends/details")
    def details():
        try:
            topic_id = int(request.args.get("topic", ""))
            offset = int(request.args.get("offset", 0))
            if topic_id < 1 or offset < 0:
                raise ValueError()
        except ValueError:
            raise ValueError("Invalid topic or page.")
        with news.connect() as db:
            return jsonify(trend_details(db, topic_id, request.args.get("start"), request.args.get("end"), offset))
