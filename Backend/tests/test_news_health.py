import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from Backend.news import News
from Backend.news_health import health_report, timed_fetch


class HealthTests(unittest.TestCase):
    def test_success_and_failure(self):
        with tempfile.TemporaryDirectory() as temp:
            news = News(Path(temp) / "news.db")
            with news.connect() as db:
                fid = db.execute("INSERT INTO feeds(name,url,kind,enabled,interval) VALUES ('Test','https://example.org','rss',1,60)").lastrowid
            data = b"<rss><channel><item><title>A</title><link>https://example.org/a</link></item></channel></rss>"
            with patch("Backend.news.public_fetch", return_value=(data, "text/xml", "", "https://example.org")):
                news.refresh(fid)
            with patch("Backend.news.public_fetch", side_effect=ValueError("Unavailable")):
                news.refresh(fid)
            with news.connect() as db:
                row = next(r for r in health_report(db) if r["id"] == fid)
                self.assertEqual((row["status"], row["checks"], row["failures"], row["recent_articles"]), ("failing", 2, 1, 1))
                self.assertGreaterEqual(row["average_ms"], 0)
                db.execute("UPDATE feeds SET error=NULL,last_success=? WHERE id=?", (time.time() - 86400, fid))
                self.assertEqual(next(r for r in health_report(db) if r["id"] == fid)["status"], "stale")
