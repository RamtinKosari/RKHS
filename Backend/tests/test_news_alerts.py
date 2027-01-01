import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from flask import Flask

from Backend.news import News, make_blueprint
from Backend.news_alerts import rule_matches, validate_rule


class AdvancedAlertTests(unittest.TestCase):
    def test_structured_conditions_and_missing_facts(self):
        rule = validate_rule(dict(name="Small", category="model", max_billions=3,
                                  languages=["fa"], licenses=["mit"], ungated=True))
        article = dict(title="Speech", summary="", source="HF", category="technology")
        facts = dict(parameters=1_000_000_000, languages=["Persian"], license="mit", gated=False)
        self.assertTrue(rule_matches(rule, article, facts))
        self.assertFalse(rule_matches(rule, article, dict(facts, parameters=None)))
        self.assertFalse(rule_matches(rule, article, dict(facts, gated="auto")))
        self.assertFalse(rule_matches(rule, article, dict(facts, languages=["en"])))
        self.assertFalse(rule_matches(rule, article))
        rule = validate_rule(dict(name="Vision", keywords=["OCR"], required=["local"], exclude=["advertisement"]))
        self.assertTrue(rule_matches(rule, dict(article, title="Local OCR")))
        self.assertFalse(rule_matches(rule, dict(article, title="Local OCR advertisement")))
        self.assertFalse(rule_matches(rule, dict(article, title="OCR")))
        with self.assertRaises(ValueError):
            validate_rule(dict(name="Invalid", max_billions=3))

    def test_feed_baseline_delivery_dedup_and_api(self):
        with tempfile.TemporaryDirectory() as temp:
            notices = []
            news = News(Path(temp) / "news.db", on_notice=lambda *a: notices.append(a))
            with news.connect() as db:
                fid = db.execute("INSERT INTO feeds(name,url,kind,enabled,interval) VALUES ('Test','https://example.org','rss',1,60)").lastrowid
            def rss(title, path):
                return (f"<rss><channel><item><title>{title}</title><link>https://example.org/{path}</link>"
                        "</item></channel></rss>").encode()
            with patch("Backend.news.public_fetch", return_value=(rss("Minecraft old", "old"), "text/xml", "", "https://example.org")):
                news.refresh(fid)
            self.assertEqual(notices, [])
            with patch("Backend.news.public_fetch", return_value=(rss("Minecraft new", "new"), "text/xml", "", "https://example.org")):
                news.refresh(fid)
                news.refresh(fid)
            self.assertEqual(len(notices), 1)
            app = Flask(__name__)
            app.register_blueprint(make_blueprint(news))
            client = app.test_client()
            data = client.get("/api/news/advanced-alerts").get_json()
            self.assertEqual(len(data["rules"]), 7)
            self.assertEqual(len(data["hits"]), 1)
            rule = dict(name="Test", keywords=["Minecraft"])
            self.assertEqual(client.post("/api/news/advanced-alerts/preview", json=rule).status_code, 200)
            created = client.post("/api/news/advanced-alerts", json=rule)
            self.assertEqual(created.status_code, 201)
            ident = created.get_json()["id"]
            self.assertEqual(client.put(f"/api/news/advanced-alerts/{ident}", json=dict(rule, enabled=False)).status_code, 200)
            self.assertEqual(client.delete(f"/api/news/advanced-alerts/{ident}").status_code, 200)

    def test_model_feed_uses_structured_metadata(self):
        with tempfile.TemporaryDirectory() as temp:
            notices = []
            news = News(Path(temp) / "news.db", on_notice=lambda *a: notices.append(a))
            with news.connect() as db:
                fid = db.execute("INSERT INTO feeds(name,url,kind,enabled,interval) VALUES ('Models','https://huggingface.co/api/models','hf_models',1,60)").lastrowid
            def payload(rows):
                return json.dumps(rows).encode(), "application/json", "", "https://huggingface.co/api/models"
            with patch("Backend.news.public_fetch", return_value=payload([])):
                news.refresh(fid)
            rows = [
                {"id": "org/small", "gated": False, "safetensors": {"total": 2_000_000_000},
                 "tags": ["language:fa", "license:mit"]},
                {"id": "org/unknown", "safetensors": {"total": 2_000_000_000}, "tags": ["language:fa"]},
            ]
            with patch("Backend.news.public_fetch", return_value=payload(rows)):
                news.refresh(fid)
            self.assertEqual(len(notices), 1)
            self.assertIn("org/small", notices[0][1])
