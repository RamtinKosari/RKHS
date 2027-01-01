import tempfile
import unittest
from pathlib import Path
from flask import Flask
from Backend.news import News, make_blueprint


class CollectionTests(unittest.TestCase):
    def test_collection_items(self):
        with tempfile.TemporaryDirectory() as temp:
            news = News(Path(temp) / "news.db")
            with news.connect() as db:
                db.execute("""INSERT INTO articles(id,source,title,url,summary,published,added)
                    VALUES ('p','Test','Paper','https://example.org/p','',1,1)""")
            app = Flask(__name__)
            app.register_blueprint(make_blueprint(news))
            client = app.test_client()
            base = "/api/news/research-collections"
            ident = client.post(base, json={"name": "Speech"}).json["item"]["id"]
            items = base + "/" + str(ident) + "/items"
            for kind, ref in (("article", "p"), ("model", "org/model")):
                self.assertEqual(client.post(items, json={"kind": kind, "ref": ref}).status_code, 200)
            self.assertEqual(client.post(items, json={"kind": "model", "ref": "../bad"}).status_code, 400)
            self.assertEqual(client.post(items, json={"kind": "link", "ref": "https://example.org/l", "title": "Link"}).status_code, 200)
            self.assertEqual(len(client.get(base).json["items"][0]["items"]), 3)
            client.delete(items, json={"kind": "article", "ref": "p"})
            self.assertEqual(len(client.get(base).json["items"][0]["items"]), 2)
            client.delete(base + "/" + str(ident))
            self.assertEqual(client.get(base).json["items"], [])
