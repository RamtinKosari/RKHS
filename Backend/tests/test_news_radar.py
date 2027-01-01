import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from flask import Flask
from Backend.news import News, make_blueprint
from Backend.news_radar import refresh_watch, refresh_due_watches


class RadarTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.news = News(Path(self.temp.name) / "news.db")
        with self.news.connect() as db:
            db.execute("""INSERT INTO articles(id,source,title,url,summary,published,added,category)
                VALUES ('paper','Test','Tiny Speech','https://example.org/p','','1',1,'paper')""")
        app = Flask(__name__)
        app.register_blueprint(make_blueprint(self.news))
        self.client = app.test_client()
        self.client.post("/api/news/radar", json={"article_id": "paper"})
        self.citations = [{"id": "https://openalex.org/W2", "display_name": "Follow-up", "cited_by_count": 3}]

    def tearDown(self):
        self.temp.cleanup()

    def fetch(self, url):
        if "/works/W1" in url:
            data = {"id": "https://openalex.org/W1", "cited_by_count": len(self.citations)}
        elif "cites" in url:
            data = {"results": self.citations}
        else:
            data = {"results": [{"id": "https://openalex.org/W1", "display_name": "Tiny Speech"}]}
        return json.dumps(data).encode(), "application/json", "", url

    def test_watch_and_updates(self):
        refresh_watch(self.news, self.fetch, "paper")
        self.citations.append({"id": "https://openalex.org/W3", "display_name": "New"})
        refresh_watch(self.news, self.fetch, "paper")
        watch = self.client.get("/api/news/radar").json["items"][0]
        self.assertEqual(watch["unread"], 1)
        self.assertEqual(watch["citation_count"], 2)
        self.client.post("/api/news/radar/paper/read")
        self.assertEqual(self.client.get("/api/news/radar").json["items"][0]["unread"], 0)
        self.client.delete("/api/news/radar/paper")
        self.assertEqual(self.client.get("/api/news/radar").json["items"], [])

    def test_failure_and_pause(self):
        def fail(url):
            raise ValueError("Unavailable")
        refresh_due_watches(self.news, fail)
        self.assertIn("Unavailable", self.client.get("/api/news/radar").json["items"][0]["error"])
        self.assertEqual(self.client.post("/api/news/radar", json={"article_id": "missing"}).status_code, 400)
        self.client.put("/api/news/radar/paper", json={"enabled": False})
        refresh_due_watches(self.news, self.fetch)
        self.assertFalse(self.client.get("/api/news/radar").json["items"][0]["work_id"])
