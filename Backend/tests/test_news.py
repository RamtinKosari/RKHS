import gzip
import json
import socket
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from flask import Flask
from Backend.news import MAX_RESPONSE, TECH_FEEDS, GENERAL_TECH_FEEDS, SPEECH_NEWS_FEEDS, MODEL_NEWS_FEEDS, HF_MODEL_AUTHORS, VISION_NEWS_FEEDS, VISION_PAPERS, DISCOVERY_AUTHORS, DISCOVERY_QUERIES, VISION_TOPICS, discovery_url, valid_model_feed, model_feed_url, News, canonical_url, make_blueprint, matches, parse_feed, public_fetch, safe_xml
from Backend.automation import Automation, make_blueprint as automation_blueprint


def rss(*titles):
    items = "".join(f"<item><title>{title}</title><link>https://example.org/{i}</link>"
                    f"<description>Speech recognition research and news for {title}.</description></item>"
                    for i, title in enumerate(titles))
    return ("<rss><channel>" + items + "</channel></rss>").encode()


class NewsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.events = []
        self.news = News(self.root / "news.db", self.events.append)
        app = Flask(__name__)
        app.register_blueprint(make_blueprint(self.news))
        self.automation = Automation(lambda: self.root / "storage", self.root / "automation.db")
        self.automation.news_digest = self.news.digest
        app.register_blueprint(automation_blueprint(self.automation))
        self.client = app.test_client()
        self.base = "/api/news"

    def tearDown(self):
        self.temp.cleanup()

    def feed(self):
        r = self.client.post(self.base + "/feeds", json=dict(name="Test", url="https://example.org/feed",
                                                              kind="rss", enabled=True, interval=60))
        self.assertEqual(r.status_code, 200, r.json)
        return r.json["id"]

    def ingest(self):
        fid = self.feed()
        with patch("Backend.news.public_fetch", return_value=(rss("TinyASR speech"), "application/rss+xml", "", "https://example.org/feed")):
            self.assertTrue(self.news.refresh(fid))
        return fid, self.client.get(self.base + "/articles").json["items"][0]

    def test_formats_and_security(self):
        xml = '<rss><channel><item><title>Minecraft</title><link>https://example.org/a</link><description>Hi</description></item></channel></rss>'
        self.assertEqual(parse_feed(xml.encode("utf-16"), "rss", "https://example.org")[0]["title"], "Minecraft")
        atom = b'<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Test</title><link href="/a"/><summary>Text</summary></entry></feed>'
        self.assertEqual(parse_feed(atom, "rss", "https://example.org")[0]["url"], "https://example.org/a")
        hf = json.dumps([{"paper": {"id": "2612.49350", "upvotes": 42}, "title": "Small models", "summary": "<b>Text</b>"}]).encode()
        self.assertEqual(parse_feed(hf, "hf_papers", "")[0]["score"], 42)
        for data in (b'<!DOCTYPE x [<!ENTITY x "bad">]><x>&x;</x>', '<!DOCTYPE x><x/>'.encode("utf-16")):
            with self.assertRaises(ValueError):
                safe_xml(data)
        for url in ("file:///etc/passwd", "https://user@example.org", "http://example.org:8080"):
            with self.assertRaises(ValueError):
                canonical_url(url)
        with patch("Backend.news.socket.getaddrinfo", return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 443))]):
            with self.assertRaisesRegex(ValueError, "public"):
                public_fetch("https://example.org/feed")
        self.assertTrue(matches("TinyASR speech recognition", ["ASR", "TinyASR"], []))
        self.assertFalse(matches("TinyASR speech recognition", ["ASR"], []))
        self.assertFalse(matches("SpaceX launch", ["SpaceX"], ["launch"]))

    def test_technology_sources_migrate_once_and_show_counts(self):
        with self.news.connect() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM feeds WHERE category='technology'").fetchone()[0], 3 + len(TECH_FEEDS) + len(GENERAL_TECH_FEEDS) + len(SPEECH_NEWS_FEEDS) + len(MODEL_NEWS_FEEDS) + len(HF_MODEL_AUTHORS) + len(VISION_NEWS_FEEDS) + len(DISCOVERY_AUTHORS) + len(DISCOVERY_QUERIES))
            db.execute("DELETE FROM feeds WHERE url=?", (TECH_FEEDS[0][1],))
            db.execute("DELETE FROM meta WHERE key='technology_sources_v1'")
        with self.news.connect() as db:
            row = db.execute("SELECT id FROM feeds WHERE url=?", (TECH_FEEDS[0][1],)).fetchone()
            self.assertIsNotNone(row)
            db.execute("DELETE FROM feeds WHERE id=?", (row[0],))
        with self.news.connect() as db:
            self.assertIsNone(db.execute("SELECT id FROM feeds WHERE url=?", (TECH_FEEDS[0][1],)).fetchone())
        with self.news.connect() as db:
            db.execute("DELETE FROM feeds WHERE url=?", (GENERAL_TECH_FEEDS[0][1],))
            db.execute("DELETE FROM meta WHERE key='general_technology_sources_v1'")
        with self.news.connect() as db:
            self.assertIsNotNone(db.execute("SELECT id FROM feeds WHERE url=?", (GENERAL_TECH_FEEDS[0][1],)).fetchone())
            db.execute("DELETE FROM feeds WHERE url=?", (GENERAL_TECH_FEEDS[0][1],))
        with self.news.connect() as db:
            self.assertIsNone(db.execute("SELECT id FROM feeds WHERE url=?", (GENERAL_TECH_FEEDS[0][1],)).fetchone())
        fid, _ = self.ingest()
        feed = next(f for f in self.client.get(self.base).json["feeds"] if f["id"] == fid)
        self.assertEqual(feed["total_count"], 1)
        self.assertEqual(feed["recent_count"], 1)

    def test_bounded_compressed_responses(self):
        address = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("8.8.8.8", 443))]
        with patch("Backend.news.socket.getaddrinfo", return_value=address), patch("Backend.news.NewsConnection") as connection:
            response = connection.return_value.getresponse.return_value
            response.status = 200
            response.getheader.side_effect = lambda name, default=None: "gzip" if name == "Content-Encoding" else default
            response.read.return_value = gzip.compress(b"feed content")
            self.assertEqual(public_fetch("https://example.org/feed")[0], b"feed content")
            response.read.return_value = gzip.compress(b"x" * (MAX_RESPONSE + 1))
            with self.assertRaisesRegex(ValueError, "limit"):
                public_fetch("https://example.org/feed")
            response.read.return_value = b"invalid gzip"
            with self.assertRaisesRegex(ValueError, "Invalid compressed"):
                public_fetch("https://example.org/feed")

    def test_indexed_search_literal_updates_and_deletes(self):
        _, article = self.ingest()
        self.assertEqual(self.client.get(self.base + "/articles?q=inyAS").json["total"], 1)
        self.assertEqual(self.client.get(self.base + "/articles?q=AS").json["total"], 1)
        with self.news.connect() as db:
            db.execute("UPDATE articles SET title=?,summary=? WHERE id=?", ('C++ "speech"', "", article["id"]))
        from urllib.parse import quote
        self.assertEqual(self.client.get(self.base + "/articles?q=" + quote('C++ "speech"')).json["total"], 1)
        with self.news.connect() as db:
            db.execute("DELETE FROM articles WHERE id=?", (article["id"],))
        self.assertEqual(self.client.get(self.base + "/articles?q=inyAS").json["total"], 0)

    def test_hugging_face_model_feed(self):
        data = json.dumps([{"id": "TelegramMessenger/TinyASR", "createdAt": "2026-12-29T12:00:00Z",
                            "pipeline_tag": "automatic-speech-recognition", "tags": ["license:apache-2.0"]},
                           {"id": "../invalid"}]).encode()
        items = parse_feed(data, "hf_models", "")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["url"], "https://huggingface.co/TelegramMessenger/TinyASR")
        self.assertIn("automatic-speech-recognition", items[0]["summary"])
        self.assertFalse(items[0]["date_inferred"])
        bad = self.client.post(self.base + "/feeds", json={"name": "Bad", "kind": "hf_models", "url": "https://example.org/api/models?author=Qwen"})
        self.assertEqual(bad.status_code, 400)
        good = self.client.post(self.base + "/feeds", json={"name": "Model test", "kind": "hf_models", "url": model_feed_url("Example")})
        self.assertEqual(good.status_code, 200)
        with patch("Backend.news.public_fetch", return_value=(data, "application/json", "", model_feed_url("Example"))):
            self.news.refresh(good.json["id"])
        self.assertEqual(self.client.get(self.base + "/articles?q=TinyASR").json["total"], 1)

    def test_vision_discovery_migration_and_backfill(self):
        _, article = self.ingest()
        with self.news.connect() as db:
            db.execute("UPDATE articles SET title='New object detection model',summary='' WHERE id=?", (article["id"],))
            db.execute("DELETE FROM topics WHERE name='Vision · Detection'")
            db.execute("DELETE FROM meta WHERE key='vision_model_discovery_v1'")
            db.execute("DELETE FROM feeds WHERE url=?", (VISION_NEWS_FEEDS[0][1],))
        with self.news.connect() as db:
            topic = db.execute("SELECT id FROM topics WHERE name='Vision · Detection'").fetchone()[0]
            self.assertIsNotNone(db.execute("SELECT 1 FROM article_topics WHERE article_id=? AND topic_id=?", (article["id"], topic)).fetchone())
            self.assertIsNotNone(db.execute("SELECT 1 FROM feeds WHERE url=?", (VISION_NEWS_FEEDS[0][1],)).fetchone())
            for _, url, _ in VISION_PAPERS:
                self.assertEqual(db.execute("SELECT category FROM feeds WHERE url=?", (url,)).fetchone()[0], "paper")
            db.execute("DELETE FROM feeds WHERE url=?", (VISION_NEWS_FEEDS[0][1],))
            db.execute("UPDATE topics SET alert=1 WHERE id=?", (topic,))
        with self.news.connect() as db:
            self.assertIsNone(db.execute("SELECT 1 FROM feeds WHERE url=?", (VISION_NEWS_FEEDS[0][1],)).fetchone())
            self.assertEqual(db.execute("SELECT alert FROM topics WHERE id=?", (topic,)).fetchone()[0], 1)
            self.assertEqual(db.execute("SELECT count(*) FROM topics WHERE name LIKE 'Vision · %'").fetchone()[0], 5)

    def test_model_discovery_queries_and_metadata(self):
        for _, key, value in DISCOVERY_QUERIES:
            url = discovery_url(key, value)
            self.assertTrue(valid_model_feed(url))
            with self.news.connect() as db:
                self.assertIsNotNone(db.execute("SELECT 1 FROM feeds WHERE url=?", (url,)).fetchone())
            response = self.client.post(self.base + "/feeds", json={"name": "Custom", "kind": "hf_models", "url": url.replace("limit=30", "limit=10")})
            self.assertEqual(response.status_code, 200, response.json)
        for url in ("https://huggingface.co/api/models", "https://huggingface.co/api/models?search=bad%2Fvalue",
                    "https://huggingface.co/api/models?author=a&author=b", "https://huggingface.co.evil.org/api/models?search=ocr"):
            self.assertFalse(valid_model_feed(url))
        data = json.dumps([
            {"id": "PaddlePaddle/PP-OCRv6", "pipeline_tag": "image-to-text",
             "tags": ["license:apache-2.0", "ocr", "document-understanding"]},
            {"id": "Other/Private", "private": True},
            {"id": "Other/Gated", "gated": "auto"},
            {"id": "Other/Disabled", "disabled": True}
        ]).encode()
        items = parse_feed(data, "hf_models", "")
        self.assertEqual(len(items), 2)
        self.assertIn("gated", items[1]["summary"])
        self.assertIn("apache-2.0", items[0]["summary"])
        self.assertIn("OCR", items[0]["summary"])

    def test_linkedin_manual_links(self):
        payload = {"url": "https://www.linkedin.com/posts/example-123", "title": "New OCR paper",
                   "summary": "Object detection and OCR research", "author": "Researcher", "category": "paper"}
        with patch("Backend.news.public_fetch") as fetch:
            response = self.client.post(self.base + "/links", json=payload)
            self.assertEqual(response.status_code, 201, response.json)
            article = response.json["article"]
            self.assertTrue(article["saved"])
            self.assertTrue(article["manual"])
            self.assertTrue(article["topic_ids"])
            self.assertEqual(self.client.get(self.base + "/articles?q=New%20OCR").json["total"], 1)
            self.assertTrue(self.client.get(self.base + "/articles").json["items"][0]["manual"])
            self.assertEqual(self.client.post(self.base + "/links", json=payload).status_code, 400)
            self.assertEqual(self.client.post(self.base + "/articles/" + article["id"] + "/cache").status_code, 400)
            self.assertEqual(self.client.get(self.base + "/articles/" + article["id"] + "/image").status_code, 404)
            fetch.assert_not_called()
        for url in ("http://linkedin.com/posts/test", "https://linkedin.com.evil.org/posts/test", "file:///tmp/test"):
            self.assertEqual(self.client.post(self.base + "/links", json=dict(payload, url=url)).status_code, 400)
        self.assertEqual(self.client.delete(self.base + "/links/" + article["id"]).status_code, 200)
        self.assertEqual(self.client.get(self.base + "/articles?q=New%20OCR").json["total"], 0)

    def test_ingestion_search_events_and_errors(self):
        fid, article = self.ingest()
        self.assertTrue(article["topic_ids"])
        self.assertEqual(self.events, [])
        self.assertEqual(self.client.get(self.base + "/articles?q=TinyASR").json["total"], 1)
        self.assertEqual(self.client.get(self.base + "/articles?topic=" + str(article["topic_ids"][0])).json["total"], 1)
        with patch("Backend.news.public_fetch", return_value=(rss("TinyASR speech", "Speech recognition advances"), "text/xml", "", "https://example.org/feed")):
            self.news.refresh(fid)
            self.news.refresh(fid)
        self.assertEqual(len(self.events), 1)
        self.assertEqual(self.events[0]["category"], "Speech · STT & TTS")
        with patch("Backend.news.public_fetch", side_effect=ValueError("Unavailable")):
            self.news.refresh(fid)
        feed = next(f for f in self.client.get(self.base).json["feeds"] if f["id"] == fid)
        self.assertEqual(feed["error"], "Unavailable")
        self.assertEqual(self.client.get(self.base + "/articles?sort=bad").status_code, 400)

    def test_notes_collections_cache_and_statistics(self):
        _, article = self.ingest()
        ident = article["id"]
        path = self.base + "/articles/" + ident
        highlight = dict(start=0, end=7, color="yellow", comment="Important")
        result = self.client.patch(path, json=dict(saved=True, favorite=True, read=True, note="Review", highlights=[highlight]))
        self.assertEqual(result.status_code, 200, result.json)
        self.assertTrue(result.json["article"]["saved"])
        self.assertEqual(self.client.patch(path, json={"highlights": [dict(highlight, end=10000)]}).status_code, 400)
        self.assertEqual(self.client.post(path + "/cache").status_code, 400)
        self.client.patch(path, json={"highlights": []})
        html = b"<html><nav>Navigation</nav><article><p>" + b"Useful article text. " * 20 + b"</p></article></html>"
        with patch("Backend.news.public_fetch", return_value=(html, "text/html", "", "https://example.org/0")):
            cached = self.client.post(path + "/cache")
        self.assertTrue(cached.json["article"]["cached"])
        self.assertNotIn("Navigation", cached.json["article"]["body"])
        self.assertEqual(self.client.get(self.base + "/articles?view=offline").json["total"], 1)
        coll = self.client.post(self.base + "/collections", json={"name": "Research"}).json["id"]
        membership = f"{self.base}/collections/{coll}/articles/{ident}"
        self.assertEqual(self.client.put(membership).status_code, 200)
        self.assertEqual(self.client.get(self.base + f"/articles?collection={coll}").json["total"], 1)
        self.assertEqual(self.client.post(self.base + "/reading", json={"article_id": ident, "seconds": 65}).status_code, 200)
        self.assertEqual(sum(self.client.get(self.base + "/stats?timezone=UTC").json["daily"].values()), 65)
        self.assertEqual(self.client.post(self.base + "/reading", json={"article_id": ident, "seconds": -1}).status_code, 400)
        self.assertEqual(self.client.get(self.base + "/stats?timezone=Bad/Zone").status_code, 400)
        self.assertEqual(self.client.delete(self.base + f"/collections/{coll}").status_code, 200)
        self.assertEqual(self.client.get(path).json["article"]["note"], "Review")
        self.client.put(self.base + "/settings", json={"retention_days": 1})
        with self.news.connect() as db:
            db.execute("UPDATE articles SET added=?", (time.time() - 3 * 86400,))
        self.news.prune()
        self.assertEqual(self.client.get(path).status_code, 200)

    def test_categories_dates_venues_and_interest_matching(self):
        feed = self.client.post(self.base + "/feeds", json=dict(name="Journal", url="https://example.org/journal",
            kind="rss", category="paper", default_venue="Nature Astronomy", enabled=True, interval=60)).json["id"]
        with patch("Backend.news.public_fetch", return_value=(rss("Exoplanet atmosphere research"), "text/xml", "", "https://example.org/journal")):
            self.news.refresh(feed)
        paper = self.client.get(self.base + "/articles?category=paper").json["items"][0]
        self.assertEqual(paper["venue"], "Nature Astronomy")
        self.assertTrue(paper["date_inferred"])
        self.assertEqual(self.client.get(self.base + "/articles?category=technology").json["total"], 0)
        self.assertEqual(self.client.get(self.base + "/articles?venue=Nature%20Astronomy").json["total"], 1)
        self.assertEqual(self.client.get(self.base + "/articles?since=invalid").status_code, 400)
        topic = dict(name="Exoplanets", scope="paper", description="Exoplanet atmosphere", keywords=[],
                     venues=["Nature Astronomy"], exclude=[], match_mode="any", enabled=True, alert=False)
        ident = self.client.post(self.base + "/topics", json=topic).json["id"]
        article_path = self.base + "/articles/" + paper["id"]
        self.assertIn(ident, self.client.get(article_path).json["article"]["topic_ids"])
        self.client.patch(article_path, json={"venue": "Other Journal"})
        self.assertNotIn(ident, self.client.get(article_path).json["article"]["topic_ids"])
        self.client.patch(article_path, json={"venue": "Nature Astronomy"})
        self.assertIn(ident, self.client.get(article_path).json["article"]["topic_ids"])
        self.client.put(self.base + f"/topics/{ident}", json=dict(topic, scope="technology"))
        self.assertNotIn(ident, self.client.get(article_path).json["article"]["topic_ids"])
        self.assertIn("Nature Astronomy", self.client.get(self.base).json["venues"])

    def test_images_and_privacy_setting(self):
        _, article = self.ingest()
        path = self.base + "/articles/" + article["id"] + "/image"
        page = b'<html><meta property="og:image" content="https://example.org/photo.png"></html>'
        png = b'\x89PNG\r\n\x1a\n' + b'example'
        with patch("Backend.news.public_fetch", side_effect=[(page, "text/html", "", "https://example.org/0"),
                                                               (png, "image/png", "", "https://example.org/photo.png")]):
            response = self.client.get(path)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, "image/png")
        with patch("Backend.news.public_fetch", side_effect=AssertionError("Should use cache")):
            self.assertEqual(self.client.get(path).data, png)
        self.client.put(self.base + "/settings", json={"show_images": False})
        self.assertFalse(self.client.get(self.base).json["show_images"])
        self.assertEqual(self.client.get(path).status_code, 404)
        xml = b'<rss xmlns:media="http://search.yahoo.com/mrss/"><channel><item><title>X</title><link>https://example.org/x</link><media:thumbnail url="/image.jpg"/></item></channel></rss>'
        self.assertEqual(parse_feed(xml, "rss", "https://example.org/feed")[0]["image_url"], "https://example.org/image.jpg")

    def test_upgrade_v90_library(self):
        import sqlite3
        path = self.root / "old.db"
        with sqlite3.connect(path) as db:
            db.executescript("""
                CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
                INSERT INTO meta VALUES ('seeded','1');
                CREATE TABLE feeds(id INTEGER PRIMARY KEY,name TEXT,url TEXT,kind TEXT,enabled INTEGER,interval INTEGER,
                    last_fetch REAL,last_success REAL,error TEXT);
                INSERT INTO feeds VALUES (1,'arXiv','https://rss.arxiv.org/rss/astro-ph','rss',1,60,NULL,NULL,NULL);
                CREATE TABLE articles(id TEXT PRIMARY KEY,feed_id INTEGER,source TEXT,title TEXT,url TEXT,summary TEXT,
                    published REAL,score INTEGER,added REAL,body TEXT DEFAULT '',saved INTEGER DEFAULT 0,
                    favorite INTEGER DEFAULT 0,is_read INTEGER DEFAULT 0,note TEXT DEFAULT '',highlights TEXT DEFAULT '[]');
                INSERT INTO articles(id,feed_id,source,title,url,summary,published,added,note)
                    VALUES ('old',1,'arXiv','Galaxy','https://example.org/old','Text',1,1,'My note');
                CREATE TABLE topics(id INTEGER PRIMARY KEY,name TEXT,color TEXT,keywords TEXT,exclude TEXT,enabled INTEGER,alert INTEGER);
            """)
        upgraded = News(path)
        with upgraded.connect() as db:
            row = db.execute("SELECT category,venue,note FROM articles WHERE id='old'").fetchone()
            self.assertEqual(tuple(row), ("paper", "arXiv", "My note"))
        with upgraded.connect() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM articles").fetchone()[0], 1)

    def test_topic_sound_and_news_notification_excerpt(self):
        fid, _ = self.ingest()
        topic = dict(name="Models", color="#123456", keywords=["NewModel"], exclude=[], enabled=True, alert=True, sound="bell")
        self.assertEqual(self.client.post(self.base + "/topics", json=topic).status_code, 200)
        self.assertEqual(self.client.post(self.base + "/topics", json=dict(topic, sound="invalid")).status_code, 400)
        with patch("Backend.news.public_fetch", return_value=(rss("TinyASR speech", "NewModel release"), "text/xml", "", "https://example.org/feed")):
            self.news.refresh(fid)
        event = next(e for e in self.events if e["category"] == "Models")
        self.assertEqual(event["sound"], "bell")
        self.assertTrue(event["alert"])
        self.assertIn("NewModel", event["summary"])
        self.automation.notify_news("news-test", event)
        note = self.client.get("/api/automation/notifications").json["notifications"][0]
        self.assertTrue(note["message"].startswith("[RKHS] (Checkout) : NewModel release"))
        self.assertIn("Speech recognition research", note["message"])
        self.assertEqual(note["sound"], "bell")
        self.assertEqual(note["url"], event["url"])
        self.assertEqual(note["topic"], "Models")
        self.automation.action({"type": "notification.inbox", "message": "{category}: {title}"},
                               {"trigger": "news.article.matched", "payload": event}, "workflow-test")
        notes = self.client.get("/api/automation/notifications").json["notifications"]
        self.assertEqual(len(notes), 2)
        self.assertTrue(all(n["sound"] == "bell" for n in notes))

    def test_workflow_notification_template_and_sound_override(self):
        workflow = dict(name="News", trigger="news.article.matched", enabled=True,
                        actions=[dict(type="notification.inbox", sound="digital",
                                      message="[RKHS] (Checkout) : {title}\n{summary}\nSource: {source}")])
        result = self.client.post("/api/automation/workflows", json=workflow)
        self.assertEqual(result.status_code, 201, result.json)
        self.assertEqual(result.json["workflow"]["actions"][0]["sound"], "digital")
        bad = dict(workflow, actions=[dict(type="notification.inbox", message="{title}", sound="bad")])
        self.assertEqual(self.client.post("/api/automation/workflows", json=bad).status_code, 400)
        payload = dict(title="TinyASR", summary="Runs locally. Supports streaming.", source="Publisher",
                       category="Speech", sound="bell", url="https://example.org/news")
        self.automation.action(result.json["workflow"]["actions"][0],
                               {"trigger": "news.article.matched", "payload": payload}, "override")
        note = self.client.get("/api/automation/notifications").json["notifications"][0]
        self.assertEqual(note["sound"], "digital")
        self.assertEqual(note["message"], "[RKHS] (Checkout) : TinyASR\nRuns locally.\nSupports streaming.\nSource: Publisher")
        self.assertEqual(note["url"], payload["url"])
        self.automation.action({"type": "notification.inbox", "message": "{title}", "sound": "topic"},
                               {"trigger": "news.article.matched", "payload": payload}, "inherit")
        notes = self.client.get("/api/automation/notifications").json["notifications"]
        self.assertTrue(any(n["sound"] == "bell" for n in notes))

    def test_topics_opml_and_automation(self):
        _, article = self.ingest()
        topic = dict(name="Research", color="#123456", keywords=["TinyASR"], exclude=[], enabled=True, alert=True)
        tid = self.client.post(self.base + "/topics", json=topic).json["id"]
        self.assertIn(tid, self.client.get(self.base + "/articles/" + article["id"]).json["article"]["topic_ids"])
        self.assertEqual(self.client.put(self.base + f"/topics/{tid}", json=dict(topic, exclude=["TinyASR"])).status_code, 200)
        self.assertNotIn(tid, self.client.get(self.base + "/articles/" + article["id"]).json["article"]["topic_ids"])
        opml = '<opml><body><outline text="Example" xmlUrl="https://example.net/rss"/></body></opml>'
        self.assertEqual(self.client.post(self.base + "/subscriptions.opml", json={"opml": opml}).json["imported"], 1)
        self.assertIn(b"https://example.net/rss", self.client.get(self.base + "/subscriptions.opml").data)
        workflow = dict(name="News digest", trigger="schedule.weekly", actions=[{"type": "news.digest"}], enabled=True)
        self.assertEqual(self.client.post("/api/automation/workflows", json=workflow).status_code, 201)
        result = self.automation.action({"type": "news.digest"}, {"payload": {}, "trigger": "schedule.weekly"}, "test")
        self.assertTrue((self.root / "storage" / result.removeprefix("Created ")).is_file())
        workflow["trigger"] = "news.article.matched"
        self.assertEqual(self.client.post("/api/automation/workflows", json=workflow).status_code, 400)
        workflow["actions"] = [{"type": "notification.inbox", "message": "{category}: {title}"}]
        self.assertEqual(self.client.post("/api/automation/workflows", json=workflow).status_code, 201)
        self.automation.emit("news.article.matched", {"title": "Test", "category": "Speech"})
        with self.automation.store.transaction() as db:
            self.assertTrue(any(e["trigger"] == "news.article.matched" for e in db.all("events")))


if __name__ == "__main__":
    unittest.main()
