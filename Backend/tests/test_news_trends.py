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

    def test_details_and_custom_window(self):
        from flask import Flask
        from Backend.news import make_blueprint
        from Backend.news_trends import trend_details, date_window
        with tempfile.TemporaryDirectory() as temp:
            news = News(Path(temp) / "news.db")
            with news.connect() as db:
                topic = db.execute("SELECT id FROM topics LIMIT 1").fetchone()[0]
                for ident, date, source in (("a", "2024-05-01", "One"), ("b", "2024-05-02", "Two"),
                                             ("c", "2024-05-03", "Three")):
                    stamp = datetime.fromisoformat(date).replace(tzinfo=timezone.utc).timestamp()
                    db.execute("""INSERT INTO articles(id,source,title,url,summary,published,added)
                        VALUES (?,?,?,?,?,?,?)""", (ident, source, ident, "https://example.org/" + ident, "", stamp, stamp))
                    db.execute("INSERT INTO article_topics VALUES (?,?)", (ident, topic))
                detail = trend_details(db, topic, "2024-05-01", "2024-05-02")
                self.assertEqual(detail["total"], 2)
                self.assertEqual({s["source"] for s in detail["sources"]}, {"One", "Two"})
                self.assertEqual({a["id"] for a in detail["items"]}, {"a", "b"})
                self.assertEqual(trend_details(db, topic, "2024-05-04", "2024-05-04")["total"], 0)
            app = Flask(__name__)
            app.register_blueprint(make_blueprint(news))
            client = app.test_client()
            response = client.get("/api/news/trends?start=2024-05-01&end=2024-05-02")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json["dates"], ["2024-05-01", "2024-05-02"])
            self.assertEqual(client.get("/api/news/trends?start=bad&end=2024-05-02").status_code, 400)
            self.assertEqual(client.get("/api/news/trends/details?topic=0&start=2024-05-01&end=2024-05-02").status_code, 400)
            with self.assertRaises(ValueError):
                date_window("2020-01-01", "2024-01-01")
