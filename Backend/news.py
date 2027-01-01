"""Local news subscriptions, reading library and topic matching."""
import contextlib
import hashlib
import http.client
import ssl
import ipaddress
import json
import logging
import os
import re
import socket
import sqlite3
import threading
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit, urlunsplit
from urllib.request import getproxies, proxy_bypass
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from flask import Blueprint, Response, jsonify, request

if __package__:
    from .utilities_developer import PinnedConnection
else:
    from utilities_developer import PinnedConnection

log = logging.getLogger(__name__)
MAX_RESPONSE = 4 * 1024 * 1024
FEEDS = [
    ("Hugging Face Daily Papers", "https://huggingface.co/api/daily_papers", "hf_papers"),
    ("arXiv · Computation and Language", "https://rss.arxiv.org/rss/cs.CL", "rss"),
    ("arXiv · Sound", "https://rss.arxiv.org/rss/cs.SD", "rss"),
    ("arXiv · Machine Learning", "https://rss.arxiv.org/rss/cs.LG", "rss"),
    ("arXiv · Astrophysics", "https://rss.arxiv.org/rss/astro-ph", "rss"),
    ("NASA", "https://www.nasa.gov/feed/", "rss"),
    ("Spaceflight Now", "https://spaceflightnow.com/feed/", "rss"),
    ("Minecraft", "https://www.minecraft.net/en-us/feeds/community-content/rss", "rss"),
]
TOPICS = [
    ("Language models", "#6366f1", ["language model", "language models", "large language", "LLM", "LLMs", "transformer", "transformers", "generative AI"]),
    ("Small & local models", "#0ea5e9", ["small language model", "small language models", "SLM", "quantization", "quantisation", "on-device", "edge AI", "low-resource", "GGUF", "distillation", "efficient language"]),
    ("Speech · STT & TTS", "#14b8a6", ["speech recognition", "speech synthesis", "text-to-speech", "speech-to-text", "ASR", "STT", "TTS", "TinyASR", "voice activity", "VAD"]),
    ("Astrophysics", "#a855f7", ["astrophysics", "cosmology", "black hole", "black holes", "exoplanet", "exoplanets", "neutron star", "neutron stars", "galaxy", "galaxies", "gravitational wave", "gravitational waves", "dark matter"]),
    ("Space & SpaceX", "#f59e0b", ["SpaceX", "Starship", "Falcon 9", "NASA", "space exploration", "spaceflight", "lunar", "Mars mission", "rocket launch"]),
    ("Minecraft", "#22c55e", ["Minecraft", "Mojang", "Minecraft snapshot", "Fabric mod", "NeoForge"]),
]


def canonical_url(value):
    if not isinstance(value, str) or len(value) > 2048 or any(ord(c) < 32 for c in value):
        raise ValueError("Enter a valid public HTTP or HTTPS URL.")
    try:
        p = urlsplit(value.strip())
        port = p.port
        if p.scheme.lower() not in ("http", "https") or not p.hostname or p.username or p.password or port not in (None, 80, 443):
            raise ValueError()
        host = p.hostname.encode("idna").decode("ascii").lower()
        if host == "localhost" or host.endswith(".localhost"):
            raise ValueError()
        try:
            address = ipaddress.ip_address(host)
        except ValueError:
            address = None
        if address and (not address.is_global or address.is_multicast):
            raise ValueError()
        if ":" in host:
            host = "[" + host + "]"
        if port and port != (443 if p.scheme.lower() == "https" else 80):
            host += ":" + str(port)
        return urlunsplit((p.scheme.lower(), host, p.path or "/", p.query, ""))
    except (ValueError, UnicodeError):
        raise ValueError("Enter a valid public HTTP or HTTPS URL.") from None


class NewsConnection(PinnedConnection):
    """Use a configured HTTP CONNECT proxy while keeping the destination IP pinned."""
    def connect(self):
        proxies = getproxies()
        proxy = proxies.get("https" if self.secure else "http")
        if not proxy or proxy_bypass(self.host):
            return super().connect()
        p = urlsplit(proxy if "://" in proxy else "http://" + proxy)
        if p.scheme != "http" or not p.hostname or p.username or p.password:
            raise ValueError("News requires an HTTP CONNECT proxy without credentials.")
        tunnel = http.client.HTTPConnection(p.hostname, p.port or 80, timeout=self.timeout)
        tunnel.set_tunnel(self.address, self.port)
        try:
            tunnel.connect()
            self.sock, tunnel.sock = tunnel.sock, None
            if self.secure:
                self.sock = ssl.create_default_context().wrap_socket(self.sock, server_hostname=self.host)
        finally:
            tunnel.close()


def public_fetch(url):
    """Pin each connection to a validated public IP, including every redirect."""
    for _ in range(5):
        url = canonical_url(url)
        p = urlsplit(url)
        port = p.port or (443 if p.scheme == "https" else 80)
        addresses = list(dict.fromkeys(r[4][0] for r in socket.getaddrinfo(p.hostname, port, type=socket.SOCK_STREAM)))
        if not addresses:
            raise ValueError("The host could not be resolved.")
        for address in addresses:
            ip = ipaddress.ip_address(address)
            if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
                ip = ip.ipv4_mapped
            if not ip.is_global or ip.is_multicast:
                raise ValueError("Only public internet addresses are allowed.")
        conn = NewsConnection(p.hostname, port, addresses[0], p.scheme == "https")
        try:
            conn.request("GET", (p.path or "/") + ("?" + p.query if p.query else ""),
                         headers={"User-Agent": "RKHS-News/1.0", "Accept-Encoding": "identity",
                                  "Accept": "application/rss+xml, application/atom+xml, application/json, text/html, */*;q=0.5"})
            res = conn.getresponse()
            if res.status in (301, 302, 303, 307, 308):
                location = res.getheader("Location")
                if not location:
                    raise ValueError("Redirect without a destination.")
                url = urljoin(url, location)
                continue
            if not 200 <= res.status < 300:
                raise ValueError(f"Source returned HTTP {res.status}.")
            if res.getheader("Content-Encoding", "identity").lower() != "identity":
                raise ValueError("Compressed responses are not supported.")
            data = res.read(MAX_RESPONSE + 1)
            if len(data) > MAX_RESPONSE:
                raise ValueError("Source exceeds the 4 MB limit.")
            return data, res.getheader("Content-Type", ""), res.getheader("Cache-Control", ""), url
        finally:
            conn.close()
    raise ValueError("Too many redirects.")


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "noscript", "nav", "footer", "header"):
            self.skip += 1
        if not self.skip and tag in ("p", "br", "div", "li", "h1", "h2", "h3", "blockquote"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript", "nav", "footer", "header") and self.skip:
            self.skip -= 1
        if not self.skip and tag in ("p", "li", "div", "h1", "h2", "h3"):
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def plain(value):
    parser = PlainText()
    parser.feed(str(value or ""))
    return re.sub(r"\n[ \t]*\n(?:[ \t]*\n)+", "\n\n",
                  "\n".join(line.strip() for line in "".join(parser.parts).splitlines())).strip()[:100000]


def date_stamp(value):
    if value:
        for parse in (lambda s: datetime.fromisoformat(s.replace("Z", "+00:00")), parsedate_to_datetime):
            try:
                dt = parse(str(value))
                return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).timestamp()
            except (ValueError, TypeError, OverflowError):
                pass
    return time.time()


def safe_xml(data):
    # Some publishers, including Minecraft, serve UTF-16 RSS.
    if b"\x00" in data:
        if data.startswith((b"\xff\xfe", b"\xfe\xff")):
            data = data.decode("utf-16")
        elif data.startswith(b"<\x00"):
            data = data.decode("utf-16-le")
        elif data.startswith(b"\x00<"):
            data = data.decode("utf-16-be")
        else:
            raise ValueError("Unsupported XML encoding.")
    pattern = r"<!\s*(DOCTYPE|ENTITY)" if isinstance(data, str) else br"<!\s*(DOCTYPE|ENTITY)"
    if re.search(pattern, data, re.I):
        raise ValueError("XML declarations with entities are not supported.")
    return ET.fromstring(data)


def local(tag):
    return tag.rsplit("}", 1)[-1].lower()


def parse_feed(data, kind, base):
    if kind == "hf_papers":
        rows = json.loads(data)
        if not isinstance(rows, list):
            raise ValueError("Invalid daily papers response.")
        result = []
        for row in rows[:500]:
            paper = row.get("paper") or {}
            ident = paper.get("id")
            if not isinstance(ident, str) or not re.fullmatch(r"(?:\d{4}\.\d{4,5}|[a-zA-Z.-]+/\d{7})", ident):
                continue
            result.append(dict(title=plain(row.get("title") or paper.get("title")),
                               url="https://huggingface.co/papers/" + str(ident),
                               summary=plain(row.get("summary") or paper.get("summary")),
                               published=date_stamp(row.get("publishedAt") or paper.get("publishedAt")),
                               score=max(0, int(paper.get("upvotes") or 0))))
        return result
    root = safe_xml(data)
    result = []
    for entry in root.iter():
        if local(entry.tag) not in ("item", "entry"):
            continue
        fields = {}
        for child in entry:
            key = local(child.tag)
            if key == "link":
                if child.get("rel", "alternate") == "alternate":
                    fields["link"] = child.get("href") or (child.text or "").strip()
            elif key not in fields:
                fields[key] = "".join(child.itertext()).strip()
        try:
            url = canonical_url(urljoin(base, fields.get("link", "")))
        except ValueError:
            continue
        if not fields.get("link") or not fields.get("title"):
            continue
        result.append(dict(title=plain(fields["title"])[:500], url=url,
                           summary=plain(fields.get("description") or fields.get("summary") or fields.get("encoded") or fields.get("content"))[:30000],
                           published=date_stamp(fields.get("pubdate") or fields.get("published") or fields.get("date") or fields.get("updated")),
                           score=None))
        if len(result) >= 500:
            break
    return result


def matches(text, keywords, exclude):
    def found(term):
        term = str(term).strip().casefold()
        if not term:
            return False
        return bool(re.search(r"(?<!\w)" + re.escape(term) + r"(?!\w)", text.casefold()))
    return any(found(k) for k in keywords) and not any(found(k) for k in exclude)


class News:
    def __init__(self, path=None, on_match=None):
        self.path = Path(path or os.environ.get("RKHS_NEWS_DB") or Path(__file__).resolve().parents[1] / ".local/news/news.sqlite3")
        self.on_match = on_match
        self.lock = threading.Lock()
        self.start_lock = threading.Lock()
        self.worker = None
        self.wake = threading.Event()

    @contextlib.contextmanager
    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=20)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            db.executescript("""
            CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS feeds(id INTEGER PRIMARY KEY, name TEXT NOT NULL, url TEXT UNIQUE NOT NULL,
                kind TEXT NOT NULL, enabled INTEGER NOT NULL, interval INTEGER NOT NULL, last_fetch REAL,
                last_success REAL, error TEXT);
            CREATE TABLE IF NOT EXISTS topics(id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL,
                keywords TEXT NOT NULL, exclude TEXT NOT NULL, enabled INTEGER NOT NULL, alert INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS articles(id TEXT PRIMARY KEY, feed_id INTEGER REFERENCES feeds(id) ON DELETE SET NULL,
                source TEXT NOT NULL, title TEXT NOT NULL, url TEXT UNIQUE NOT NULL, summary TEXT NOT NULL,
                published REAL NOT NULL, score INTEGER, added REAL NOT NULL, body TEXT NOT NULL DEFAULT '',
                saved INTEGER NOT NULL DEFAULT 0, favorite INTEGER NOT NULL DEFAULT 0, is_read INTEGER NOT NULL DEFAULT 0,
                note TEXT NOT NULL DEFAULT '', highlights TEXT NOT NULL DEFAULT '[]');
            CREATE INDEX IF NOT EXISTS news_published ON articles(published DESC);
            CREATE TABLE IF NOT EXISTS article_topics(article_id TEXT REFERENCES articles(id) ON DELETE CASCADE,
                topic_id INTEGER REFERENCES topics(id) ON DELETE CASCADE, PRIMARY KEY(article_id, topic_id));
            CREATE TABLE IF NOT EXISTS collections(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL);
            CREATE TABLE IF NOT EXISTS collection_items(collection_id INTEGER REFERENCES collections(id) ON DELETE CASCADE,
                article_id TEXT REFERENCES articles(id) ON DELETE CASCADE, PRIMARY KEY(collection_id, article_id));
            CREATE TABLE IF NOT EXISTS reading(id INTEGER PRIMARY KEY, article_id TEXT REFERENCES articles(id) ON DELETE CASCADE,
                started REAL NOT NULL, seconds INTEGER NOT NULL);
            """)
            if db.execute("INSERT OR IGNORE INTO meta VALUES ('seeded','1')").rowcount:
                for name, url, kind in FEEDS:
                    db.execute("INSERT OR IGNORE INTO feeds(name,url,kind,enabled,interval) VALUES (?,?,?,1,60)", (name, url, kind))
                for name, color, keywords in TOPICS:
                    db.execute("INSERT INTO topics(name,color,keywords,exclude,enabled,alert) VALUES (?,?,?,?,1,0)",
                               (name, color, json.dumps(keywords), "[]"))
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def rebuild_topics(self, db):
        db.execute("DELETE FROM article_topics")
        topics = list(db.execute("SELECT * FROM topics WHERE enabled=1"))
        for a in db.execute("SELECT id,title,summary FROM articles").fetchall():
            self.match_article(db, a["id"], a["title"] + " " + a["summary"], topics)

    @staticmethod
    def match_article(db, ident, text, topics):
        result = []
        for topic in topics:
            if matches(text, json.loads(topic["keywords"]), json.loads(topic["exclude"])):
                db.execute("INSERT OR IGNORE INTO article_topics VALUES (?,?)", (ident, topic["id"]))
                result.append(topic)
        return result

    def refresh(self, feed_id=None, due_only=False):
        if not self.lock.acquire(blocking=False):
            return False
        try:
            with self.connect() as db:
                feeds = list(db.execute("SELECT * FROM feeds" + (" WHERE id=?" if feed_id else ""),
                                        (feed_id,) if feed_id else ()))
            for feed in feeds:
                now = time.time()
                if due_only and (not feed["enabled"] or (feed["last_fetch"] and now - feed["last_fetch"] < feed["interval"] * 60)):
                    continue
                try:
                    data, _, _, final = public_fetch(feed["url"])
                    items = parse_feed(data, feed["kind"], final)
                    notifications = []
                    with self.connect() as db:
                        topics = list(db.execute("SELECT * FROM topics WHERE enabled=1"))
                        for item in items:
                            ident = hashlib.sha256(item["url"].encode()).hexdigest()[:32]
                            exists = db.execute("SELECT 1 FROM articles WHERE id=?", (ident,)).fetchone()
                            if exists:
                                db.execute("UPDATE articles SET score=? WHERE id=?", (item["score"], ident))
                                continue
                            db.execute("""INSERT OR IGNORE INTO articles(id,feed_id,source,title,url,summary,published,score,added)
                                          VALUES (?,?,?,?,?,?,?,?,?)""",
                                       (ident, feed["id"], feed["name"], item["title"][:500], item["url"],
                                        item["summary"][:30000], item["published"], item["score"], now))
                            matched = self.match_article(db, ident, item["title"] + " " + item["summary"], topics)
                            if feed["last_success"]:
                                for topic in matched:
                                    notifications.append(dict(id=ident, title=item["title"], source=feed["name"],
                                                              url=item["url"], category=topic["name"], kind=topic["name"],
                                                              alert=bool(topic["alert"])))
                        db.execute("UPDATE feeds SET last_fetch=?,last_success=?,error=NULL WHERE id=?", (now, now, feed["id"]))
                    if self.on_match:
                        for event in notifications:
                            try:
                                self.on_match(event)
                            except Exception:
                                log.exception("Could not deliver news match")
                except Exception as exc:
                    log.warning("News feed %s failed: %s", feed["name"], exc)
                    with self.connect() as db:
                        db.execute("UPDATE feeds SET last_fetch=?,error=? WHERE id=?", (now, str(exc)[:300], feed["id"]))
            self.prune()
            return True
        finally:
            self.lock.release()

    def prune(self):
        with self.connect() as db:
            row = db.execute("SELECT value FROM meta WHERE key='retention_days'").fetchone()
            days = int(row[0]) if row else 0
            if days:
                db.execute("""DELETE FROM articles WHERE added < ? AND saved=0 AND favorite=0 AND note=''
                           AND highlights='[]' AND body='' AND id NOT IN (SELECT article_id FROM collection_items)
                           AND id NOT IN (SELECT article_id FROM reading)""", (time.time() - days * 86400,))

    def digest(self):
        """Generate a local digest from the last seven days of indexed articles."""
        since = time.time() - 7 * 86400
        with self.connect() as db:
            rows = db.execute("""SELECT title,url,source,score,published FROM articles
                WHERE published>=? AND id IN (SELECT article_id FROM article_topics)
                ORDER BY coalesce(score,-1) DESC,published DESC LIMIT 50""", (since,)).fetchall()
        lines = ["# Weekly news digest", "", "Topic matches from the last seven days.", ""]
        for row in rows:
            title = re.sub(r"[\r\n\[\]\\]", " ", row["title"])
            source = re.sub(r"[\r\n]", " ", row["source"])
            url = row["url"].replace("(", "%28").replace(")", "%29")
            score = f" · {row['score']} votes" if row["score"] is not None else ""
            lines.append(f"- [{title}]({url}) — {source}{score}")
        if not rows:
            lines.append("No matching articles found.")
        return "\n".join(lines) + "\n"

    def start_worker(self):
        if os.environ.get("RKHS_NEWS_WORKER", "1") == "0":
            return
        with self.start_lock:
            if self.worker and self.worker.is_alive():
                return
            def loop():
                while True:
                    try:
                        self.refresh(due_only=True)
                    except Exception:
                        log.exception("News worker failed")
                    self.wake.wait(60)
                    self.wake.clear()
            self.worker = threading.Thread(target=loop, name="rkhs-news", daemon=True)
            self.worker.start()


def text_field(value, label, limit, required=True):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError(f"{label} must be {'nonempty ' if required else ''}text of at most {limit} characters.")
    return value.strip()


def terms(value):
    if not isinstance(value, list) or len(value) > 100:
        raise ValueError("Provide up to 100 keywords.")
    return list(dict.fromkeys(text_field(v, "Keyword", 100) for v in value))


def as_bool(value):
    if not isinstance(value, bool):
        raise ValueError("Expected a boolean.")
    return int(value)


def topic_json(row):
    d = dict(row)
    for k in ("keywords", "exclude"):
        d[k] = json.loads(d[k])
    for k in ("enabled", "alert"):
        d[k] = bool(d[k])
    return d


def article_json(db, row, detail=False):
    d = dict(row)
    d["read"] = bool(d.pop("is_read"))
    for k in ("saved", "favorite"):
        d[k] = bool(d[k])
    d["topic_ids"] = [r[0] for r in db.execute("SELECT topic_id FROM article_topics WHERE article_id=?", (d["id"],))]
    d["collection_ids"] = [r[0] for r in db.execute("SELECT collection_id FROM collection_items WHERE article_id=?", (d["id"],))]
    d["cached"] = bool(d["body"])
    d["highlights"] = json.loads(d["highlights"])
    if not detail:
        for key in ("body", "note", "highlights"):
            d.pop(key)
    return d


class ArticleText(PlainText):
    def __init__(self):
        super().__init__()
        self.depth = 0
        self.scoped = []
        self.fallback = []

    def handle_starttag(self, tag, attrs):
        if tag in ("article", "main"):
            self.depth += 1
        super().handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        super().handle_endtag(tag)
        if tag in ("article", "main") and self.depth:
            self.depth -= 1

    def handle_data(self, data):
        if not self.skip:
            (self.scoped if self.depth else self.fallback).append(data)

    def content(self):
        return plain(" ".join(self.scoped or self.fallback))


def make_blueprint(news):
    bp = Blueprint("news", __name__, url_prefix="/api/news")

    @bp.errorhandler(ValueError)
    def invalid(exc):
        return jsonify(error=str(exc)), 400

    def body():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            raise ValueError("Expected a JSON object.")
        return data

    def row_or_404(db, table, ident):
        row = db.execute(f"SELECT * FROM {table} WHERE id=?", (ident,)).fetchone()
        if row is None:
            from flask import abort
            abort(404)
        return row

    @bp.get("")
    def overview():
        with news.connect() as db:
            feeds = [dict(r, enabled=bool(r["enabled"])) for r in db.execute("SELECT * FROM feeds ORDER BY name")]
            topics = [topic_json(r) for r in db.execute("SELECT * FROM topics ORDER BY id")]
            collections = [dict(r) for r in db.execute("""SELECT c.*, count(i.article_id) AS count FROM collections c
                LEFT JOIN collection_items i ON i.collection_id=c.id GROUP BY c.id ORDER BY c.name""")]
            counts = dict(db.execute("""SELECT count(*) AS total, coalesce(sum(is_read=0),0) AS unread,
                coalesce(sum(saved),0) AS saved, coalesce(sum(favorite),0) AS favorites,
                coalesce(sum(body<>''),0) AS cached FROM articles""").fetchone())
            settings = db.execute("SELECT value FROM meta WHERE key='retention_days'").fetchone()
            return jsonify(feeds=feeds, topics=topics, collections=collections, counts=counts,
                           retention_days=int(settings[0]) if settings else 0)

    @bp.get("/articles")
    def articles():
        q = request.args.get("q", "")[:300].strip()
        view = request.args.get("view", "all")
        conditions, args = [], []
        if view == "unread":
            conditions.append("a.is_read=0")
        elif view == "saved":
            conditions.append("a.saved=1")
        elif view == "favorites":
            conditions.append("a.favorite=1")
        elif view == "offline":
            conditions.append("a.body<>''")
        elif view != "all":
            raise ValueError("Unknown article view.")
        if q:
            conditions.append("(instr(lower(a.title),lower(?)) OR instr(lower(a.summary),lower(?)) OR instr(lower(a.source),lower(?)))")
            args.extend([q] * 3)
        for key, clause in (("topic", "EXISTS(SELECT 1 FROM article_topics t WHERE t.article_id=a.id AND t.topic_id=?)"),
                            ("feed", "a.feed_id=?"),
                            ("collection", "EXISTS(SELECT 1 FROM collection_items c WHERE c.article_id=a.id AND c.collection_id=?)")):
            if request.args.get(key):
                try:
                    ident = int(request.args[key])
                except ValueError:
                    raise ValueError("Invalid filter.")
                conditions.append(clause)
                args.append(ident)
        try:
            offset = max(0, int(request.args.get("offset", 0)))
        except ValueError:
            raise ValueError("Invalid offset.")
        if request.args.get("days"):
            try:
                days = int(request.args["days"])
                if not 1 <= days <= 3650:
                    raise ValueError()
            except ValueError:
                raise ValueError("Invalid date range.")
            conditions.append("a.published>=?")
            args.append(time.time() - days * 86400)
        order = {"latest": "a.published DESC", "oldest": "a.published ASC",
                 "top": "coalesce(a.score,-1) DESC, a.published DESC"}.get(request.args.get("sort", "latest"))
        if not order:
            raise ValueError("Unknown sort.")
        if request.args.get("sort") == "top":
            conditions.append("a.score IS NOT NULL")
        where = " WHERE " + " AND ".join(conditions) if conditions else ""
        with news.connect() as db:
            total = db.execute("SELECT count(*) FROM articles a" + where, args).fetchone()[0]
            rows = db.execute("SELECT a.* FROM articles a" + where + " ORDER BY " + order + ",a.id LIMIT 40 OFFSET ?", [*args, offset])
            return jsonify(items=[article_json(db, r) for r in rows], total=total)

    @bp.get("/articles/<ident>")
    def get_article(ident):
        with news.connect() as db:
            return jsonify(article=article_json(db, row_or_404(db, "articles", ident), True))

    @bp.patch("/articles/<ident>")
    def update_article(ident):
        data = body()
        updates = {}
        for key in ("saved", "favorite", "read"):
            if key in data:
                updates["is_read" if key == "read" else key] = as_bool(data[key])
        if "note" in data:
            updates["note"] = text_field(data["note"], "Note", 30000, False)
        if "highlights" in data:
            value = data["highlights"]
            if not isinstance(value, list) or len(value) > 200:
                raise ValueError("Provide up to 200 highlights.")
            clean = []
            for h in value:
                if not isinstance(h, dict) or h.get("color") not in ("yellow", "green", "blue", "pink"):
                    raise ValueError("Invalid highlight.")
                start, end = h.get("start"), h.get("end")
                if type(start) is not int or type(end) is not int or not 0 <= start < end <= 100000:
                    raise ValueError("Invalid highlight range.")
                clean.append(dict(start=start, end=end, color=h["color"], comment=text_field(h.get("comment", ""), "Comment", 2000, False)))
            updates["highlights"] = json.dumps(clean)
        with news.connect() as db:
            row = row_or_404(db, "articles", ident)
            if "highlights" in updates:
                content = row["body"] or row["summary"]
                highlights = sorted(json.loads(updates["highlights"]), key=lambda h: h["start"])
                if any(h["end"] > len(content) for h in highlights):
                    raise ValueError("Highlight extends beyond the article.")
                if any(a["end"] > b["start"] for a, b in zip(highlights, highlights[1:])):
                    raise ValueError("Highlights cannot overlap.")
            if updates:
                db.execute("UPDATE articles SET " + ",".join(k + "=?" for k in updates) + " WHERE id=?", [*updates.values(), ident])
            return jsonify(article=article_json(db, row_or_404(db, "articles", ident), True))

    @bp.post("/articles/<ident>/cache")
    def cache_article(ident):
        with news.connect() as db:
            row = row_or_404(db, "articles", ident)
            url = row["url"]
            if row["body"]:
                return jsonify(article=article_json(db, row, True))
            if json.loads(row["highlights"]):
                raise ValueError("Remove summary highlights before caching the full article.")
        try:
            data, content_type, cache_control, _ = public_fetch(url)
            if "no-store" in cache_control.lower():
                raise ValueError("This publisher does not permit offline storage.")
            if "html" not in content_type.lower():
                raise ValueError("This link does not return an HTML article.")
            parser = ArticleText()
            parser.feed(data.decode("utf-8", errors="replace"))
            content = parser.content()
            if len(content) < 100:
                raise ValueError("No readable article text was found. Open the publisher's page instead.")
        except (OSError, ValueError, TimeoutError) as exc:
            raise ValueError("Could not cache article: " + str(exc)) from exc
        with news.connect() as db:
            current = row_or_404(db, "articles", ident)
            if json.loads(current["highlights"]):
                raise ValueError("Remove summary highlights before caching the full article.")
            db.execute("UPDATE articles SET body=? WHERE id=? AND body=''", (content, ident))
            return jsonify(article=article_json(db, row_or_404(db, "articles", ident), True))

    @bp.route("/feeds", methods=["POST"])
    @bp.route("/feeds/<int:ident>", methods=["PUT", "DELETE"])
    def feed(ident=None):
        with news.connect() as db:
            if ident is not None:
                row_or_404(db, "feeds", ident)
            if request.method == "DELETE":
                db.execute("DELETE FROM feeds WHERE id=?", (ident,))
                return jsonify(ok=True)
            data = body()
            name = text_field(data.get("name"), "Feed name", 150)
            url = canonical_url(data.get("url"))
            kind = data.get("kind", "rss")
            if kind not in ("rss", "hf_papers"):
                raise ValueError("Unsupported feed type.")
            if kind == "hf_papers" and url != "https://huggingface.co/api/daily_papers":
                raise ValueError("Daily Papers requires the Hugging Face API URL.")
            enabled = as_bool(data.get("enabled", True))
            interval = data.get("interval", 60)
            if type(interval) is not int or not 15 <= interval <= 10080:
                raise ValueError("Refresh interval must be 15 to 10080 minutes.")
            try:
                if ident is None:
                    ident = db.execute("INSERT INTO feeds(name,url,kind,enabled,interval) VALUES (?,?,?,?,?)",
                                       (name, url, kind, enabled, interval)).lastrowid
                else:
                    db.execute("""UPDATE feeds SET name=?,url=?,kind=?,enabled=?,interval=?,
                               last_fetch=CASE WHEN url<>? THEN NULL ELSE last_fetch END,
                               last_success=CASE WHEN url<>? THEN NULL ELSE last_success END,error=NULL WHERE id=?""",
                               (name, url, kind, enabled, interval, url, url, ident))
            except sqlite3.IntegrityError:
                raise ValueError("This feed URL is already subscribed.")
        news.wake.set()
        return jsonify(id=ident)

    @bp.post("/refresh")
    @bp.post("/feeds/<int:ident>/refresh")
    def refresh(ident=None):
        if ident is not None:
            with news.connect() as db:
                row_or_404(db, "feeds", ident)
        if news.lock.locked():
            return jsonify(queued=False, message="A refresh is already running."), 202
        threading.Thread(target=news.refresh, args=(ident,), daemon=True, name="rkhs-news-refresh").start()
        return jsonify(queued=True), 202

    @bp.route("/topics", methods=["POST"])
    @bp.route("/topics/<int:ident>", methods=["PUT", "DELETE"])
    def topic(ident=None):
        with news.connect() as db:
            if ident is not None:
                row_or_404(db, "topics", ident)
            if request.method == "DELETE":
                db.execute("DELETE FROM topics WHERE id=?", (ident,))
                return jsonify(ok=True)
            data = body()
            name = text_field(data.get("name"), "Topic name", 100)
            color = data.get("color", "#6366f1")
            if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                raise ValueError("Invalid color.")
            keywords, exclude = terms(data.get("keywords", [])), terms(data.get("exclude", []))
            if not keywords:
                raise ValueError("At least one keyword is required.")
            values = (name, color, json.dumps(keywords), json.dumps(exclude),
                      as_bool(data.get("enabled", True)), as_bool(data.get("alert", False)))
            if ident is None:
                ident = db.execute("INSERT INTO topics(name,color,keywords,exclude,enabled,alert) VALUES (?,?,?,?,?,?)", values).lastrowid
            else:
                db.execute("UPDATE topics SET name=?,color=?,keywords=?,exclude=?,enabled=?,alert=? WHERE id=?", (*values, ident))
            news.rebuild_topics(db)
        return jsonify(id=ident)

    @bp.route("/collections", methods=["POST"])
    @bp.route("/collections/<int:ident>", methods=["PUT", "DELETE"])
    def collection(ident=None):
        with news.connect() as db:
            if ident is not None:
                row_or_404(db, "collections", ident)
            if request.method == "DELETE":
                db.execute("DELETE FROM collections WHERE id=?", (ident,))
                return jsonify(ok=True)
            name = text_field(body().get("name"), "Collection name", 100)
            try:
                if ident is None:
                    ident = db.execute("INSERT INTO collections(name) VALUES (?)", (name,)).lastrowid
                else:
                    db.execute("UPDATE collections SET name=? WHERE id=?", (name, ident))
            except sqlite3.IntegrityError:
                raise ValueError("A collection with this name already exists.")
            return jsonify(id=ident)

    @bp.put("/collections/<int:ident>/articles/<article_id>")
    @bp.delete("/collections/<int:ident>/articles/<article_id>")
    def membership(ident, article_id):
        with news.connect() as db:
            row_or_404(db, "collections", ident)
            row_or_404(db, "articles", article_id)
            if request.method == "PUT":
                db.execute("INSERT OR IGNORE INTO collection_items VALUES (?,?)", (ident, article_id))
            else:
                db.execute("DELETE FROM collection_items WHERE collection_id=? AND article_id=?", (ident, article_id))
        return jsonify(ok=True)

    @bp.post("/reading")
    def reading():
        data = body()
        seconds = data.get("seconds")
        if type(seconds) is not int or not 1 <= seconds <= 300:
            raise ValueError("Reading duration must be 1 to 300 seconds.")
        with news.connect() as db:
            row_or_404(db, "articles", data.get("article_id"))
            db.execute("INSERT INTO reading(article_id,started,seconds) VALUES (?,?,?)",
                       (data["article_id"], time.time() - seconds, seconds))
        return jsonify(ok=True)

    @bp.get("/stats")
    def stats():
        try:
            zone = ZoneInfo(request.args.get("timezone", "UTC"))
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("Unknown timezone.")
        daily = {}
        with news.connect() as db:
            for row in db.execute("SELECT started,seconds FROM reading ORDER BY started"):
                day = datetime.fromtimestamp(row["started"], zone).date().isoformat()
                daily[day] = daily.get(day, 0) + row["seconds"]
            sources = [dict(r) for r in db.execute("SELECT source, count(*) AS count FROM articles WHERE is_read=1 GROUP BY source ORDER BY count DESC LIMIT 10")]
            return jsonify(daily=daily, sources=sources)

    @bp.put("/settings")
    def settings():
        days = body().get("retention_days")
        if type(days) is not int or not 0 <= days <= 3650:
            raise ValueError("Retention must be 0 to 3650 days.")
        with news.connect() as db:
            db.execute("INSERT OR REPLACE INTO meta VALUES ('retention_days',?)", (str(days),))
        return jsonify(ok=True)

    @bp.get("/subscriptions.opml")
    def export_opml():
        root = ET.Element("opml", version="2.0")
        ET.SubElement(ET.SubElement(root, "head"), "title").text = "RKHS News subscriptions"
        out = ET.SubElement(root, "body")
        with news.connect() as db:
            for row in db.execute("SELECT name,url FROM feeds WHERE kind='rss' ORDER BY name"):
                ET.SubElement(out, "outline", text=row["name"], title=row["name"], type="rss", xmlUrl=row["url"])
        return Response(ET.tostring(root, encoding="utf-8", xml_declaration=True), mimetype="text/x-opml",
                        headers={"Content-Disposition": 'attachment; filename="rkhs-news.opml"'})

    @bp.post("/subscriptions.opml")
    def import_opml():
        value = text_field(body().get("opml"), "OPML", 1000000)
        try:
            root = safe_xml(value.encode())
        except ET.ParseError:
            raise ValueError("Invalid OPML XML.")
        if local(root.tag) != "opml":
            raise ValueError("Expected an OPML document.")
        entries = []
        for node in root.iter():
            if node.get("xmlUrl"):
                url = canonical_url(node.get("xmlUrl"))
                name = text_field(node.get("title") or node.get("text") or url, "Feed name", 150)
                entries.append((name, url))
                if len(entries) > 500:
                    raise ValueError("OPML contains more than 500 feeds.")
        count = 0
        with news.connect() as db:
            for name, url in entries:
                count += db.execute("INSERT OR IGNORE INTO feeds(name,url,kind,enabled,interval) VALUES (?,?,'rss',1,60)",
                                    (name, url)).rowcount
        news.wake.set()
        return jsonify(imported=count)

    return bp
