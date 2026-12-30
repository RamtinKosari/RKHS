import tempfile
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from flask import Flask
from Backend.bookshelf import make_blueprint
from Backend import bookshelf_translation as translation
from Backend.install_translation_model import install_archive


class ResearchApiTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        (root / "Books" / "Archive").mkdir(parents=True)
        (root / "Books" / "Paper.pdf").write_bytes(b"%PDF-1.4\n")
        app = Flask(__name__)
        app.register_blueprint(make_blueprint(lambda: str(root), lambda: ["Books"]))
        self.app = app
        self.client = app.test_client()
        self.book = self.client.get("/api/bookshelf/library").json["items"][0]["id"]
        self.path = f"/api/bookshelf/research/{self.book}"

    def test_annotations_and_review_persist(self):
        rect = {"x": .1, "y": .2, "width": .3, "height": .04}
        payload = {"page": 2, "quote": "A finding", "rects": [rect], "color": "green"}
        response = self.client.post(self.path + "/annotations", json=payload)
        self.assertEqual(response.status_code, 201)
        annotation = response.json["annotation"]
        url = self.path + "/annotations/" + annotation["id"]
        self.assertEqual(self.client.patch(url, json={"comment": "Check evidence", "color": "blue"}).status_code, 200)
        self.assertEqual(self.client.put(self.path, json={"summary": "Main argument"}).status_code, 200)
        # Ordinary reading progress updates must preserve research data.
        progress = self.client.post(f"/api/bookshelf/state/{self.book}", json={"currentPage": 2})
        self.assertEqual(progress.status_code, 200)
        state = self.client.get(self.path).json
        self.assertEqual(state["research"]["summary"], "Main argument")
        self.assertEqual(state["annotations"][0]["comment"], "Check evidence")
        self.assertEqual(state["annotations"][0]["color"], "blue")
        self.assertNotIn("annotations", self.client.get("/api/bookshelf/library").json["items"][0]["state"])
        self.assertEqual(self.client.delete(url).json["annotations"], [])
        self.assertEqual(self.client.delete(url).status_code, 404)

    def test_validation(self):
        for payload in [
            {"page": 0, "comment": "note"},
            {"page": 1, "quote": "bad", "rects": [{"x": .9, "y": 0, "width": .5, "height": .1}]},
            {"page": 1, "comment": "note", "color": "invalid"},
            {"page": 1},
        ]:
            self.assertEqual(self.client.post(self.path + "/annotations", json=payload).status_code, 400)
        self.assertEqual(self.client.put(self.path, json={"summary": 42}).status_code, 400)
        self.assertEqual(self.client.get("/api/bookshelf/research/missing").status_code, 404)
        self.assertEqual(self.client.post("/api/bookshelf/translate", json={"text": ""}).status_code, 400)

    def test_move_preserves_research(self):
        self.client.put(self.path, json={"questions": "Why?"})
        self.client.post(self.path + "/annotations", json={"page": 1, "comment": "Page note"})
        moved = self.client.post("/api/bookshelf/books/move", json={"id": self.book, "target": "Archive"})
        self.assertEqual(moved.status_code, 200, moved.get_data(as_text=True))
        state = self.client.get("/api/bookshelf/research/" + moved.json["newId"]).json
        self.assertEqual(state["research"]["questions"], "Why?")
        self.assertEqual(state["annotations"][0]["comment"], "Page note")

    def test_parallel_annotation_writes(self):
        def add(i):
            with self.app.test_client() as client:
                return client.post(self.path + "/annotations", json={"page": 1, "comment": str(i)}).status_code
        with ThreadPoolExecutor(max_workers=8) as executor:
            self.assertEqual(list(executor.map(add, range(24))), [201] * 24)
        self.assertEqual(len(self.client.get(self.path).json["annotations"]), 24)


class TranslationTests(unittest.TestCase):
    def test_install_archive_and_reject_traversal(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            archive = root / "model.argosmodel"
            with zipfile.ZipFile(archive, "w") as out:
                out.writestr("en_es/metadata.json", '{"type":"translate"}')
                out.writestr("en_es/model/model.bin", b"model")
                out.writestr("en_es/sentencepiece.model", b"tokens")
            installed = install_archive(archive, root / "models")
            self.assertTrue((installed / "model" / "model.bin").exists())
            with self.assertRaises(FileExistsError):
                install_archive(archive, root / "models")
            with zipfile.ZipFile(archive, "w") as out:
                out.writestr("../escape", "bad")
            with self.assertRaises(ValueError):
                install_archive(archive, root / "models")

    def test_routes_and_pivot(self):
        def package(source, target):
            return SimpleNamespace(from_code=source, to_code=target, from_name=source, to_name=target)
        packages = [package("es", "en"), package("en", "fr")]
        with patch.object(translation, "_packages", return_value=packages), \
             patch.object(translation, "_translate_chunk", side_effect=lambda p, t: t + ":" + p.to_code):
            info = translation.translation_languages()
            self.assertIn({"source": "es", "target": "fr"}, info["pairs"])
            self.assertNotIn({"source": "fr", "target": "es"}, info["pairs"])
            self.assertEqual(translation.translate_selection("Hola.", "es", "fr"), "Hola.:en:fr")
            with self.assertRaises(ValueError):
                translation.translate_selection("Bonjour", "fr", "es")

    def test_missing_installation(self):
        with patch.object(translation, "_packages", side_effect=RuntimeError("Install models")):
            self.assertFalse(translation.translation_languages()["available"])
            with self.assertRaises(RuntimeError):
                translation.translate_selection("Hello", "en", "es")


if __name__ == "__main__":
    unittest.main()
