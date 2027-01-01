import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from flask import Flask
from Backend.news import News, make_blueprint
from Backend.news_models import model_metadata


class ModelExplorerTests(unittest.TestCase):
    def test_metadata_and_refresh(self):
        row = {"pipeline_tag": "automatic-speech-recognition", "gated": "auto",
               "tags": ["license:apache-2.0"], "safetensors": {"total": 1234},
               "siblings": [{"rfilename": "model.safetensors", "size": 20},
                            {"rfilename": "model.gguf"}]}
        meta = model_metadata(row)
        self.assertEqual(meta["parameters"], 1234)
        self.assertEqual(meta["license"], "apache-2.0")
        self.assertFalse(meta["formats"]["gguf"]["complete"])
        with tempfile.TemporaryDirectory() as temp:
            app = Flask(__name__)
            with patch("Backend.news.public_fetch", return_value=(json.dumps(row).encode(), "application/json", "", "")):
                app.register_blueprint(make_blueprint(News(Path(temp) / "news.db")))
                client = app.test_client()
                self.assertEqual(client.post("/api/news/models/refresh", json={"id": "../bad"}).status_code, 400)
                self.assertEqual(client.post("/api/news/models/refresh", json={"id": "org/model"}).status_code, 200)
            self.assertEqual(client.get("/api/news/models?q=org").json["items"][0]["metadata"]["parameters"], 1234)
