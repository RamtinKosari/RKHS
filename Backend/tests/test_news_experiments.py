import tempfile
import unittest
from pathlib import Path
from flask import Flask
from Backend.news import News, make_blueprint


class ExperimentTests(unittest.TestCase):
    def test_queue_lifecycle(self):
        with tempfile.TemporaryDirectory() as temp:
            app = Flask(__name__)
            app.register_blueprint(make_blueprint(News(Path(temp) / "news.db")))
            client = app.test_client()
            base = "/api/news/experiments"
            payload = {"name": "Test model", "url": "https://huggingface.co/org/model"}
            response = client.post(base, json=payload)
            self.assertEqual(response.status_code, 201)
            ident = response.json["item"]["id"]
            self.assertTrue(client.post(base, json=payload).json["existing"])
            response = client.put(base + "/" + str(ident), json={"status": "completed", "results": "RTF 0.4"})
            self.assertEqual(response.json["item"]["results"], "RTF 0.4")
            self.assertEqual(client.put(base + "/" + str(ident), json={"status": "invalid"}).status_code, 400)
            client.delete(base + "/" + str(ident))
            self.assertEqual(client.get(base).json["items"], [])
