"""Small transactional document store for RKHS workspace modules."""
import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path


class StudioStore:
    def __init__(self, module, path=None):
        self.path = Path(path or Path(__file__).resolve().parents[1] / ".local" / module / "data.sqlite3")

    @contextmanager
    def transaction(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=15)
        try:
            db.execute("CREATE TABLE IF NOT EXISTS documents (collection TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY(collection,id))")
            db.execute("BEGIN IMMEDIATE")
            yield Documents(db)
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()


class Documents:
    def __init__(self, db):
        self.db = db

    def all(self, collection):
        return [dict(json.loads(row[1]), id=row[0]) for row in
                self.db.execute("SELECT id,data FROM documents WHERE collection=? ORDER BY id", (collection,))]

    def get(self, collection, key):
        row = self.db.execute("SELECT data FROM documents WHERE collection=? AND id=?", (collection, key)).fetchone()
        return dict(json.loads(row[0]), id=key) if row else None

    def put(self, collection, key, data):
        data = {k: v for k, v in data.items() if k != "id"}
        self.db.execute("INSERT OR REPLACE INTO documents VALUES (?,?,?)", (collection, key, json.dumps(data)))
        return dict(data, id=key)

    def delete(self, collection, key):
        return self.db.execute("DELETE FROM documents WHERE collection=? AND id=?", (collection, key)).rowcount > 0
