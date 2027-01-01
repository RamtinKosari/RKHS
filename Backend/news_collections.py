"""Research collections spanning papers, models, experiments and links."""
import time

from flask import jsonify, request

if __package__:
    from .news_models import MODEL_ID, ensure_models
    from .news_experiments import ensure_experiments
else:
    from news_models import MODEL_ID, ensure_models
    from news_experiments import ensure_experiments


def ensure_research_collections(db):
    db.execute("""CREATE TABLE IF NOT EXISTS research_collections(
        id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '')""")
    db.execute("""CREATE TABLE IF NOT EXISTS research_collection_items(
        collection_id INTEGER REFERENCES research_collections(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, ref TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL DEFAULT '',
        added REAL NOT NULL, PRIMARY KEY(collection_id,kind,ref))""")


def register_collections(bp, news, canonical_url, text_field):
    def collection(db, ident):
        row = db.execute("SELECT * FROM research_collections WHERE id=?", (ident,)).fetchone()
        if not row:
            raise ValueError("Research collection not found.")
        return row

    def name_fields(data):
        return (text_field(data.get("name"), "Collection name", 150),
                text_field(data.get("description", ""), "Description", 3000, False))

    @bp.get("/research-collections")
    def collection_list():
        with news.connect() as db:
            ensure_research_collections(db)
            rows = db.execute("SELECT * FROM research_collections ORDER BY name").fetchall()
            return jsonify(items=[dict(r, items=[dict(i) for i in db.execute(
                "SELECT * FROM research_collection_items WHERE collection_id=? ORDER BY added DESC", (r["id"],))]) for r in rows])

    @bp.post("/research-collections")
    def collection_add():
        name, description = name_fields(request.get_json(silent=True) or {})
        with news.connect() as db:
            ensure_research_collections(db)
            if db.execute("SELECT 1 FROM research_collections WHERE name=?", (name,)).fetchone():
                raise ValueError("A collection with that name already exists.")
            ident = db.execute("INSERT INTO research_collections(name,description) VALUES (?,?)", (name, description)).lastrowid
            return jsonify(item=dict(collection(db, ident))), 201

    @bp.put("/research-collections/<int:ident>")
    def collection_update(ident):
        name, description = name_fields(request.get_json(silent=True) or {})
        with news.connect() as db:
            ensure_research_collections(db)
            collection(db, ident)
            if db.execute("SELECT 1 FROM research_collections WHERE name=? AND id<>?", (name, ident)).fetchone():
                raise ValueError("A collection with that name already exists.")
            db.execute("UPDATE research_collections SET name=?,description=? WHERE id=?", (name, description, ident))
            return jsonify(item=dict(collection(db, ident)))

    @bp.delete("/research-collections/<int:ident>")
    def collection_delete(ident):
        with news.connect() as db:
            ensure_research_collections(db)
            db.execute("DELETE FROM research_collections WHERE id=?", (ident,))
        return jsonify(ok=True)

    @bp.post("/research-collections/<int:ident>/items")
    def collection_item_add(ident):
        data = request.get_json(silent=True) or {}
        kind, ref = data.get("kind"), data.get("ref")
        if not isinstance(ref, str) or len(ref) > 2048:
            raise ValueError("Invalid collection item.")
        with news.connect() as db:
            ensure_research_collections(db)
            collection(db, ident)
            if kind == "article":
                row = db.execute("SELECT title,url FROM articles WHERE id=?", (ref,)).fetchone()
                if not row:
                    raise ValueError("Article not found.")
                title, url = row["title"], row["url"]
            elif kind == "model":
                if not MODEL_ID.fullmatch(ref) or len(ref) > 200:
                    raise ValueError("Invalid model ID.")
                title, url = ref, "https://huggingface.co/" + ref
            elif kind == "experiment":
                ensure_experiments(db)
                row = db.execute("SELECT name,url FROM research_experiments WHERE id=?", (ref,)).fetchone()
                if not row:
                    raise ValueError("Experiment not found.")
                title, url = row["name"], row["url"]
            elif kind == "link":
                url = canonical_url(ref)
                title = text_field(data.get("title"), "Link title", 500)
                ref = url
            else:
                raise ValueError("Invalid collection item type.")
            db.execute("INSERT OR IGNORE INTO research_collection_items VALUES (?,?,?,?,?,?)",
                       (ident, kind, ref, title, url, time.time()))
        return jsonify(ok=True)

    @bp.delete("/research-collections/<int:ident>/items")
    def collection_item_delete(ident):
        data = request.get_json(silent=True) or {}
        with news.connect() as db:
            ensure_research_collections(db)
            db.execute("DELETE FROM research_collection_items WHERE collection_id=? AND kind=? AND ref=?",
                       (ident, data.get("kind"), data.get("ref")))
        return jsonify(ok=True)
