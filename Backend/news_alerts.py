"""Deterministic, local News alert rules and match history."""
import hashlib
import json
import math
import re
import time

from flask import jsonify, request

SOUNDS = ("chime", "bell", "pulse", "digital", "silent")
CATEGORIES = ("all", "technology", "paper", "model")
DEFAULTS = [
    dict(name="Offline speech", keywords=["TinyASR", "speech recognition", "speech synthesis", "STT", "TTS", "ASR", "text-to-speech"],
         required=["offline", "local", "CPU", "Persian", "Farsi", "German", "multilingual", "on-device", "TinyASR"], sound="bell"),
    dict(name="Computer vision", keywords=["OCR", "object detection", "pose estimation", "pose detection", "segmentation", "keypoint detection", "YOLO", "PaddleOCR"], sound="chime"),
    dict(name="Local tool calling", keywords=["tool calling", "function calling", "tool-calling", "function-calling", "FunctionGemma", "xLAM"],
         required=["local", "small", "open", "open-weight", "on-device", "quantized", "FunctionGemma", "xLAM"], sound="digital"),
    dict(name="Small models · EN / FA / DE", category="model", max_billions=3, languages=["en", "fa", "de"], ungated=True, sound="pulse"),
    dict(name="Astrophysics discoveries", keywords=["astrophysics", "exoplanet", "black hole", "gravitational waves", "neutron star", "cosmology", "JWST"], sound="chime"),
    dict(name="SpaceX and launches", keywords=["SpaceX", "Starship", "Falcon 9", "Falcon Heavy"], sound="chime"),
    dict(name="Minecraft", keywords=["Minecraft", "Fabric mod", "NeoForge"], sound="chime"),
]


def ensure_alerts(db):
    db.execute("""CREATE TABLE IF NOT EXISTS advanced_alert_rules(
        id INTEGER PRIMARY KEY, config TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS news_model_facts(
        article_id TEXT PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE, facts TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS advanced_alert_hits(
        rule_id INTEGER REFERENCES advanced_alert_rules(id) ON DELETE CASCADE,
        article_id TEXT REFERENCES articles(id) ON DELETE CASCADE, created REAL NOT NULL,
        PRIMARY KEY(rule_id,article_id))""")
    if not db.execute("SELECT 1 FROM meta WHERE key='advanced_alerts_seeded'").fetchone():
        for rule in DEFAULTS:
            db.execute("INSERT INTO advanced_alert_rules(config) VALUES (?)", (json.dumps(validate_rule(rule)),))
        db.execute("INSERT OR IGNORE INTO meta VALUES ('advanced_alerts_seeded','1')")


def string_list(value, field):
    if not isinstance(value, list) or len(value) > 40 or any(not isinstance(x, str) or len(x) > 100 for x in value):
        raise ValueError("Invalid " + field + ".")
    return list(dict.fromkeys(x.strip().casefold() for x in value if x.strip()))


def validate_rule(data):
    if not isinstance(data, dict):
        raise ValueError("Invalid alert rule.")
    name = data.get("name", "")
    if not isinstance(name, str) or not name.strip() or len(name) > 100:
        raise ValueError("Enter an alert name.")
    category = data.get("category", "all")
    sound = data.get("sound", "chime")
    if category not in CATEGORIES or sound not in SOUNDS:
        raise ValueError("Invalid category or sound.")
    out = dict(name=name.strip(), category=category, sound=sound)
    for field in ("keywords", "required", "exclude", "sources", "languages", "licenses"):
        out[field] = string_list(data.get(field, []), field)
    for field in ("enabled", "ungated"):
        value = data.get(field, field == "enabled")
        if type(value) is not bool:
            raise ValueError("Invalid " + field + ".")
        out[field] = value
    maximum = data.get("max_billions")
    if maximum is not None and (type(maximum) not in (int, float) or not math.isfinite(maximum) or not 0 < maximum <= 10000):
        raise ValueError("Maximum parameters must be between 0 and 10000 billion.")
    out["max_billions"] = maximum
    if category != "model" and (maximum is not None or out["languages"] or out["licenses"] or out["ungated"]):
        raise ValueError("Model filters require the model category.")
    if not out["keywords"] and not out["required"] and not out["sources"] and category == "all":
        raise ValueError("Add a keyword, source or category to narrow the alert.")
    return out


def has_term(text, terms):
    return any(re.search(r"(?<!\w)" + re.escape(term.casefold()) + r"(?!\w)", text) for term in terms)


def values(value):
    if isinstance(value, str):
        value = [value]
    return {str(x).strip().casefold() for x in value if isinstance(x, str)} if isinstance(value, list) else set()


def languages(facts):
    aliases = {"english": "en", "persian": "fa", "farsi": "fa", "german": "de", "deutsch": "de"}
    raw = values(facts.get("languages"))
    raw.update(t[9:] for t in values(facts.get("tags")) if t.startswith("language:"))
    return {aliases.get(x, x) for x in raw}


def rule_matches(rule, article, facts=None):
    if not rule["enabled"]:
        return False
    category = "model" if facts is not None else article["category"]
    if rule["category"] != "all" and rule["category"] != category:
        return False
    text = (str(article["title"]) + " " + str(article["summary"]) + " " +
            " ".join(values((facts or {}).get("tags"))) + " " + str((facts or {}).get("task") or "")).casefold()
    if rule["keywords"] and not has_term(text, rule["keywords"]):
        return False
    if rule["required"] and not has_term(text, rule["required"]):
        return False
    if rule["exclude"] and has_term(text, rule["exclude"]):
        return False
    if rule["sources"] and str(article["source"]).casefold() not in rule["sources"]:
        return False
    if rule["max_billions"] is not None:
        count = (facts or {}).get("parameters")
        if type(count) is not int or count <= 0 or count > rule["max_billions"] * 1_000_000_000:
            return False
    if rule["languages"] and not (set(rule["languages"]) & languages(facts or {})):
        return False
    if rule["licenses"] and not (set(rule["licenses"]) & values((facts or {}).get("license"))):
        return False
    if rule["ungated"] and (facts is None or facts.get("gated") is not False):
        return False
    return True


def store_model_facts(db, ident, facts):
    db.execute("INSERT OR REPLACE INTO news_model_facts VALUES (?,?)", (ident, json.dumps(facts)))


def record_alerts(db, ident, article, facts=None):
    notices = []
    for row in db.execute("SELECT id,config FROM advanced_alert_rules"):
        rule = json.loads(row["config"])
        if rule_matches(rule, article, facts):
            inserted = db.execute("INSERT OR IGNORE INTO advanced_alert_hits VALUES (?,?,?)",
                                  (row["id"], ident, time.time())).rowcount
            if inserted:
                key = hashlib.sha256(f"{row['id']}:{ident}".encode()).hexdigest()
                excerpt = " ".join(str(article["summary"]).split())[:220]
                notices.append(("alert-" + key, f"[RKHS] (Checkout) : {article['title']} · {rule['name']} · {article['source']}" + (" · " + excerpt if excerpt else ""),
                                rule["sound"], article["url"], rule["name"]))
    return notices


def register_alerts(bp, news):
    @bp.get("/advanced-alerts")
    def list_alerts():
        with news.connect() as db:
            ensure_alerts(db)
            rules = [dict(id=r["id"], **json.loads(r["config"])) for r in db.execute("SELECT * FROM advanced_alert_rules ORDER BY id")]
            hits = [dict(r) for r in db.execute("""SELECT h.rule_id,h.created,a.id,a.title,a.url,a.source
                FROM advanced_alert_hits h JOIN articles a ON a.id=h.article_id ORDER BY h.created DESC LIMIT 100""")]
        return jsonify(rules=rules, hits=hits)

    @bp.post("/advanced-alerts")
    def create_alert():
        rule = validate_rule(request.get_json(silent=True))
        with news.connect() as db:
            ensure_alerts(db)
            ident = db.execute("INSERT INTO advanced_alert_rules(config) VALUES (?)", (json.dumps(rule),)).lastrowid
        return jsonify(id=ident), 201

    @bp.put("/advanced-alerts/<int:ident>")
    def edit_alert(ident):
        rule = validate_rule(request.get_json(silent=True))
        with news.connect() as db:
            ensure_alerts(db)
            if not db.execute("UPDATE advanced_alert_rules SET config=? WHERE id=?", (json.dumps(rule), ident)).rowcount:
                raise ValueError("Alert not found.")
        return jsonify(ok=True)

    @bp.delete("/advanced-alerts/<int:ident>")
    def delete_alert(ident):
        with news.connect() as db:
            ensure_alerts(db)
            db.execute("DELETE FROM advanced_alert_rules WHERE id=?", (ident,))
        return jsonify(ok=True)

    @bp.post("/advanced-alerts/preview")
    def preview_alert():
        rule = validate_rule(request.get_json(silent=True))
        rule["enabled"] = True
        with news.connect() as db:
            ensure_alerts(db)
            rows = db.execute("""SELECT a.id,a.title,a.summary,a.source,a.url,a.category,f.facts FROM articles a
                LEFT JOIN news_model_facts f ON f.article_id=a.id ORDER BY a.published DESC LIMIT 3000""")
            matches = []
            for row in rows:
                if rule_matches(rule, row, json.loads(row["facts"]) if row["facts"] else None):
                    matches.append(dict(id=row["id"], title=row["title"], url=row["url"], source=row["source"]))
                    if len(matches) == 30:
                        break
        return jsonify(items=matches)
