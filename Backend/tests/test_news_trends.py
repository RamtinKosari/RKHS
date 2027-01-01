import tempfile
import unittest
from datetime import datetime, timezone, timedelta
from pathlib import Path
from Backend.news import News
from Backend.news_trends import trend_report


class TrendTests(unittest.TestCase):
    def test_periods(self):
        with tempfile.TemporaryDirectory() as temp:
            news = News(Path(temp) / "news.db")
            now = datetime(2027, 1, 15, 12, tzinfo=timezone.utc)
            with news.connect() as db:
                topic = db.execute("SELECT id FROM topics LIMIT 1").fetchone()[0]
                for i, age in enumerate((0, 3, 8, 15)):
                    db.execute("""INSERT INTO articles(id,source,title,url,summary,published,added)
                        VALUES (?,?,?,?,?,?,?)""", (str(i), "Source", "Title", "https://example.org/" + str(i), "",
                                                    (now - timedelta(days=age)).timestamp(), now.timestamp()))
                    db.execute("INSERT INTO article_topics VALUES (?,?)", (str(i), topic))
                report = trend_report(db, 7, now)
            item = next(t for t in report["topics"] if t["id"] == topic)
            self.assertEqual((item["current"], item["previous"], item["sources"]), (2, 1, 1))
            self.assertEqual(len(item["series"]), 7)
