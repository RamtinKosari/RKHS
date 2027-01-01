import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from Backend.news import News, parse_feed


class TimestampTests(unittest.TestCase):
    def test_feed_precision_and_storage(self):
        data = b"""<rss><channel>
          <item><title>Day</title><link>https://example.org/day</link><date>2027-01-01</date></item>
          <item><title>Time</title><link>https://example.org/time</link><pubDate>Fri, 01 Jan 2027 12:34:56 GMT</pubDate></item>
          <item><title>Unknown</title><link>https://example.org/unknown</link></item>
        </channel></rss>"""
        items = parse_feed(data, "rss", "https://example.org/feed")
        self.assertTrue(items[0]["date_only"])
        self.assertFalse(items[1]["date_only"])
        self.assertTrue(items[2]["date_inferred"])
        with tempfile.TemporaryDirectory() as temp:
            news = News(Path(temp) / "news.db")
            with news.connect() as db:
                fid = db.execute("INSERT INTO feeds(name,url,kind,enabled,interval) VALUES ('Test','https://example.org/feed','rss',1,60)").lastrowid
            with patch("Backend.news.public_fetch", return_value=(data, "text/xml", "", "https://example.org/feed")):
                news.refresh(fid)
            with news.connect() as db:
                rows = {r["title"]: r for r in db.execute("SELECT title,date_only,date_inferred FROM articles")}
            self.assertEqual(rows["Day"]["date_only"], 1)
            self.assertEqual(rows["Time"]["date_only"], 0)
            self.assertEqual(rows["Unknown"]["date_inferred"], 1)
