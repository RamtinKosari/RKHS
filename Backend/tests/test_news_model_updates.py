import json
import tempfile
import unittest
from pathlib import Path

from Backend.news import News
from Backend.news_model_updates import ensure_updates, refresh_model_watch


class ModelUpdatesTests(unittest.TestCase):
    def test_baseline_changes_and_family_discovery(self):
        with tempfile.TemporaryDirectory() as temp:
            notices = []
            news = News(Path(temp) / "news.db", on_notice=lambda *args: notices.append(args))
            with news.connect() as db:
                ensure_updates(db)
                watch = db.execute("INSERT INTO model_watches(kind,owner,term) VALUES ('family','org','Speech')").lastrowid
            rows = [{"id": "org/Speech", "sha": "a", "pipeline_tag": "automatic-speech-recognition",
                     "tags": ["license:mit"]}]
            def fetch(url):
                return json.dumps(rows).encode(), "application/json", "", url
            refresh_model_watch(news, fetch, watch)
            self.assertEqual(notices, [])
            rows[0]["sha"] = "b"
            rows.append({"id": "org/Speech2", "sha": "c"})
            refresh_model_watch(news, fetch, watch)
            self.assertEqual(len(notices), 2)
            refresh_model_watch(news, fetch, watch)
            self.assertEqual(len(notices), 2)
            with news.connect() as db:
                self.assertEqual(db.execute("SELECT count(*) FROM model_update_events").fetchone()[0], 2)
            def broken(url):
                raise ValueError("unavailable")
            with self.assertRaises(ValueError):
                refresh_model_watch(news, broken, watch)
            with news.connect() as db:
                self.assertIn("unavailable", db.execute("SELECT error FROM model_watches").fetchone()[0])
