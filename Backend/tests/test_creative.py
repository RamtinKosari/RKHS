import tempfile
import unittest
from pathlib import Path
from flask import Flask
from Backend.creative import make_blueprint


class CreativeTests(unittest.TestCase):
    def test_document_and_storage_import(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "map.drawio").write_text("<mxfile><diagram/></mxfile>")
            app = Flask(__name__)
            app.register_blueprint(make_blueprint(root / "creative.db", root / "assets", lambda: root))
            client = app.test_client()
            imported = client.get("/api/creative/diagram-file?path=map.drawio")
            self.assertEqual(imported.status_code, 200)
            response = client.post("/api/creative/documents", json=dict(title="Map", kind="diagram", content={"xml": imported.json["xml"]}))
            self.assertEqual(response.status_code, 201)
            self.assertEqual(len(client.get("/api/creative/documents").json["documents"]), 1)
            self.assertEqual(client.get("/api/creative/diagram-file?path=../map.drawio").status_code, 400)


if __name__ == "__main__":
    unittest.main()
