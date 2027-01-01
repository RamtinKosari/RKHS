"""Planner storage, calendar recurrence, reminders and study sessions."""
import calendar
import json
import os
import sqlite3
import time
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from flask import Blueprint, jsonify, request


class Invalid(ValueError):
    pass


PRIORITIES = ("urgent", "high", "normal", "low")
DEFAULT_COLOR = "#6366f1"


def _color(value):
    import re
    if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
        raise Invalid("Choose a valid six-digit color")
    return value.lower()


def _local(value, field):
    if not isinstance(value, str):
        raise Invalid(f"{field} must be a local date and time")
    try:
        result = datetime.strptime(value, "%Y-%m-%dT%H:%M")
    except ValueError as exc:
        raise Invalid(f"{field} must use YYYY-MM-DDTHH:MM") from exc
    if result.strftime("%Y-%m-%dT%H:%M") != value or not 1900 <= result.year <= 2100:
        raise Invalid(f"{field} must be a date between 1900 and 2100")
    return result


def _zone(value):
    try:
        if not isinstance(value, str) or len(value) > 100:
            raise ValueError()
        return ZoneInfo(value)
    except (ValueError, ZoneInfoNotFoundError) as exc:
        raise Invalid("Choose a valid IANA time zone") from exc


def _day(value):
    try:
        result = date.fromisoformat(value)
        if result.isoformat() != value or not 1900 <= result.year <= 2100:
            raise ValueError()
        return result
    except (ValueError, TypeError) as exc:
        raise Invalid("Dates must use YYYY-MM-DD") from exc


def validate_item(data):
    if not isinstance(data, dict):
        raise Invalid("Expected an item")
    title = data.get("title", "")
    if not isinstance(title, str) or not title.strip() or len(title.strip()) > 200:
        raise Invalid("Title must contain 1–200 characters")
    kind = data.get("kind", "task")
    if kind not in ("task", "event", "study"):
        raise Invalid("Invalid item type")
    priority = data.get("priority", "normal")
    if priority not in PRIORITIES:
        raise Invalid("Invalid priority")
    color = _color(data["color"]) if data.get("color") else None
    project_id = data.get("project_id") or None
    if project_id is not None and (not isinstance(project_id, str) or len(project_id) != 32):
        raise Invalid("Invalid project")
    rank = data.get("rank", 0)
    if type(rank) is not int or not 0 <= rank <= 1000000000:
        raise Invalid("Invalid task order")
    start = _local(data.get("start"), "Start")
    zone = data.get("timezone", "UTC")
    _zone(zone)
    end = _local(data["end"], "End") if data.get("end") else None
    due = _local(data["due"], "Deadline") if data.get("due") else None
    if end and end < start:
        raise Invalid("End must be after start")
    if end and end - start > timedelta(days=366):
        raise Invalid("An item cannot span more than one year")
    if due and abs(due - start) > timedelta(days=366):
        raise Invalid("Deadline must be within one year of start")
    recurrence = data.get("recurrence", "none")
    if recurrence not in ("none", "daily", "weekly", "monthly", "yearly"):
        raise Invalid("Invalid recurrence")
    until = data.get("until") or None
    if until and _day(until) < start.date():
        raise Invalid("Repeat end must be on or after start")
    reminder = data.get("reminder")
    if reminder is not None and (type(reminder) is not int or not 0 <= reminder <= 10080):
        raise Invalid("Reminder must be between 0 and 10080 minutes")
    status = data.get("status", "todo")
    if status not in ("todo", "doing", "done"):
        raise Invalid("Invalid status")
    description = data.get("description", "")
    if not isinstance(description, str) or len(description) > 12000:
        raise Invalid("Description is limited to 12000 characters")
    links = data.get("links", [])
    if not isinstance(links, list) or len(links) > 20:
        raise Invalid("At most 20 links are allowed")
    clean_links = []
    for link in links:
        if (not isinstance(link, dict) or link.get("type") not in ("book", "note")
                or not isinstance(link.get("id"), str) or not 0 < len(link["id"]) <= 500
                or not isinstance(link.get("label"), str) or len(link["label"]) > 200):
            raise Invalid("Invalid book or note link")
        if link["type"] == "note" and (not link["id"].lower().endswith(".md")
                or link["id"].startswith(("/", chr(92))) or ".." in link["id"] or chr(0) in link["id"]):
            raise Invalid("Note links must be relative Markdown paths")
        clean_links.append({k: link[k] for k in ("type", "id", "label")})
    return dict(title=title.strip(), kind=kind, start=data["start"], end=data.get("end") or None,
                due=data.get("due") or None, timezone=zone, recurrence=recurrence,
                until=until if recurrence != "none" else None, reminder=reminder,
                status=status, description=description, links=clean_links, priority=priority,
                color=color, project_id=project_id, rank=rank)


def _matches(day, anchor, recurrence):
    if day < anchor:
        return False
    if recurrence == "none":
        return day == anchor
    if recurrence == "daily":
        return True
    if recurrence == "weekly":
        return (day - anchor).days % 7 == 0
    if recurrence == "monthly":
        return day.day == min(anchor.day, calendar.monthrange(day.year, day.month)[1])
    return (day.month == anchor.month and
            day.day == min(anchor.day, calendar.monthrange(day.year, day.month)[1]))


def occurrences(item, lower, upper):
    """Expand within an aware time range, including overlapping events and deadlines."""
    zone = _zone(item["timezone"])
    start = _local(item["start"], "Start")
    end = _local(item["end"], "End") if item.get("end") else None
    due = _local(item["due"], "Deadline") if item.get("due") else None
    offsets = [timedelta(0)] + ([end - start] if end else []) + ([due - start] if due else [])
    first = max(start.date(), (lower.astimezone(zone).replace(tzinfo=None) - max(offsets)).date() - timedelta(days=1))
    last = (upper.astimezone(zone).replace(tzinfo=None) - min(offsets)).date() + timedelta(days=1)
    if item.get("until"):
        last = min(last, _day(item["until"]))
    day = first
    while day <= last:
        if _matches(day, start.date(), item["recurrence"]):
            local = datetime.combine(day, start.time())
            instant = local.replace(tzinfo=zone)
            finish = (local + (end - start)).replace(tzinfo=zone) if end else None
            deadline = (local + (due - start)).replace(tzinfo=zone) if due else None
            points = [instant] + ([finish] if finish else []) + ([deadline] if deadline else [])
            if min(points) < upper and max(points) >= lower:
                yield {"key": local.strftime("%Y-%m-%dT%H:%M"), "start": instant.isoformat(),
                       "end": finish.isoformat() if finish else None,
                       "due": deadline.isoformat() if deadline else None}
        day += timedelta(days=1)


class PlannerStore:
    def __init__(self, path):
        self.path = Path(path)

    @contextmanager
    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        db.executescript("""
            CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS projects (
              id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, description TEXT NOT NULL DEFAULT '');
            CREATE UNIQUE INDEX IF NOT EXISTS project_name ON projects(name COLLATE NOCASE);
            CREATE TABLE IF NOT EXISTS statuses (
              item_id TEXT REFERENCES items(id) ON DELETE CASCADE, occurrence TEXT, status TEXT NOT NULL,
              PRIMARY KEY(item_id, occurrence));
            CREATE TABLE IF NOT EXISTS sessions (
              id TEXT PRIMARY KEY, item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
              label TEXT NOT NULL, kind TEXT NOT NULL, started REAL NOT NULL, stopped REAL);
            CREATE UNIQUE INDEX IF NOT EXISTS one_active_session ON sessions((1)) WHERE stopped IS NULL;
        """)
        try:
            with db:
                yield db
        finally:
            db.close()


def reminder_history(now=None, days=7, path=None):
    """Return due reminders in a bounded window for the shared notification inbox."""
    now = now or datetime.now(timezone.utc)
    store = PlannerStore(path or os.environ.get("RKHS_PLANNER_DB") or
                         Path(__file__).resolve().parents[1] / ".local/planner/planner.sqlite3")
    with store.connect() as db:
        items = [dict(json.loads(r["data"]), id=r["id"]) for r in db.execute("SELECT * FROM items")]
        statuses = {(r["item_id"], r["occurrence"]): r["status"] for r in db.execute("SELECT * FROM statuses")}
    lower = now - timedelta(days=days)
    result = []
    for item in items:
        if item.get("reminder") is None:
            continue
        lead = timedelta(minutes=item["reminder"])
        for occurrence in occurrences(item, lower + lead, now + lead + timedelta(seconds=1)):
            when = datetime.fromisoformat(occurrence["due"] or occurrence["start"]) - lead
            status = statuses.get((item["id"], occurrence["key"]), item["status"])
            if lower <= when <= now and status != "done":
                result.append(dict(id=item["id"], key=occurrence["key"], title=item["title"], at=when.timestamp()))
    return result


def make_blueprint(path=None, on_session_stopped=None, on_item_completed=None):
    bp = Blueprint("planner", __name__, url_prefix="/api/planner")
    store = PlannerStore(path or os.environ.get("RKHS_PLANNER_DB") or
                         Path(__file__).resolve().parents[1] / ".local/planner/planner.sqlite3")

    def read_items(db):
        return [dict({"priority": "normal", "color": None, "project_id": None, "rank": 0},
                     **dict(json.loads(row["data"]), id=row["id"])) for row in db.execute("SELECT * FROM items")]

    def check_project(db, item):
        if item["project_id"] and not db.execute("SELECT 1 FROM projects WHERE id=?", (item["project_id"],)).fetchone():
            raise Invalid("Project not found")

    def project_data(data):
        if not isinstance(data, dict):
            raise Invalid("Expected a project")
        name, description = data.get("name", ""), data.get("description", "")
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 100:
            raise Invalid("Project name must contain 1–100 characters")
        if not isinstance(description, str) or len(description) > 2000:
            raise Invalid("Project description is limited to 2000 characters")
        return name.strip(), _color(data.get("color", DEFAULT_COLOR)), description.strip()

    def error(exc, code=400):
        return jsonify(error=str(exc)), code

    @bp.get("/calendar")
    def get_calendar():
        try:
            zone = _zone(request.args.get("timezone", "UTC"))
            first = _day(request.args.get("start"))
            last = _day(request.args.get("end"))
            if not 0 <= (last - first).days <= 369:
                raise Invalid("Calendar range must be between 1 and 370 days")
            lower = datetime.combine(first, datetime.min.time(), zone)
            upper = datetime.combine(last + timedelta(days=1), datetime.min.time(), zone)
            with store.connect() as db:
                items = read_items(db)
                statuses = {(r["item_id"], r["occurrence"]): r["status"] for r in db.execute("SELECT * FROM statuses")}
            entries = []
            for item in items:
                for occurrence in occurrences(item, lower, upper):
                    entries.append(dict(occurrence, item=item,
                                        status=statuses.get((item["id"], occurrence["key"]), item["status"])))
            entries.sort(key=lambda e: datetime.fromisoformat(e["start"]).timestamp())
            with store.connect() as db:
                projects = [dict(row) for row in db.execute("SELECT * FROM projects ORDER BY name COLLATE NOCASE")]
            return jsonify(items=items, entries=entries, projects=projects)
        except Invalid as exc:
            return error(exc)

    @bp.route("/projects", methods=["POST"])
    @bp.route("/projects/<project_id>", methods=["PUT", "DELETE"])
    def project(project_id=None):
        try:
            with store.connect() as db:
                if project_id and not db.execute("SELECT 1 FROM projects WHERE id=?", (project_id,)).fetchone():
                    return error("Project not found", 404)
                if request.method == "DELETE":
                    for row in db.execute("SELECT * FROM items").fetchall():
                        item = json.loads(row["data"])
                        if item.get("project_id") == project_id:
                            item["project_id"] = None
                            db.execute("UPDATE items SET data=? WHERE id=?", (json.dumps(item), row["id"]))
                    db.execute("DELETE FROM projects WHERE id=?", (project_id,))
                    return jsonify(ok=True)
                name, color, description = project_data(request.get_json(silent=True))
                if project_id:
                    db.execute("UPDATE projects SET name=?, color=?, description=? WHERE id=?",
                               (name, color, description, project_id))
                else:
                    project_id = uuid.uuid4().hex
                    db.execute("INSERT INTO projects VALUES (?, ?, ?, ?)", (project_id, name, color, description))
                return jsonify(project=dict(id=project_id, name=name, color=color, description=description)), 200
        except Invalid as exc:
            return error(exc)
        except sqlite3.IntegrityError:
            return error("A project with that name already exists", 409)

    @bp.post("/tasks/reorder")
    def reorder_tasks():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return error("Expected a task order")
        priority, ids = data.get("priority"), data.get("ids")
        if (priority not in PRIORITIES or not isinstance(ids, list) or not ids
                or any(not isinstance(i, str) for i in ids) or len(set(ids)) != len(ids)):
            return error("Invalid task order")
        with store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            tasks = {i["id"]: i for i in read_items(db) if i["kind"] == "task"}
            moved = data.get("moved")
            if moved is not None and (not isinstance(moved, str) or moved not in tasks):
                return error("Task not found", 404)
            expected = {key for key, task in tasks.items() if task["priority"] == priority}
            if moved:
                expected.add(moved)
            if set(ids) != expected:
                return error("Tasks changed. Refresh and try again.", 409)
            for rank, key in enumerate(ids):
                item = tasks[key]
                item.pop("id")
                item.update(priority=priority, rank=rank)
                db.execute("UPDATE items SET data=? WHERE id=?", (json.dumps(item), key))
        return jsonify(ok=True)

    @bp.post("/items")
    def create_item():
        try:
            item = validate_item(request.get_json(silent=True))
            item_id = uuid.uuid4().hex
            with store.connect() as db:
                check_project(db, item)
                if item["kind"] == "task":
                    item["rank"] = max((i["rank"] for i in read_items(db) if i["kind"] == "task"
                                        and i["priority"] == item["priority"]), default=-1) + 1
                db.execute("INSERT INTO items VALUES (?, ?)", (item_id, json.dumps(item)))
            return jsonify(item=dict(item, id=item_id)), 201
        except Invalid as exc:
            return error(exc)

    @bp.put("/items/<item_id>")
    def update_item(item_id):
        try:
            item = validate_item(request.get_json(silent=True))
            with store.connect() as db:
                check_project(db, item)
                row = db.execute("SELECT data FROM items WHERE id=?", (item_id,)).fetchone()
                if not row:
                    return error("Item not found", 404)
                previous = json.loads(row["data"])
                if item["kind"] == "task":
                    if previous.get("kind") == "task" and previous.get("priority", "normal") == item["priority"]:
                        item["rank"] = previous.get("rank", 0)
                    else:
                        item["rank"] = max((i["rank"] for i in read_items(db) if i["kind"] == "task"
                                            and i["priority"] == item["priority"]), default=-1) + 1
                db.execute("UPDATE items SET data=? WHERE id=?", (json.dumps(item), item_id))
                if any(previous.get(k) != item.get(k) for k in ("start", "timezone", "recurrence", "until")):
                    db.execute("DELETE FROM statuses WHERE item_id=?", (item_id,))
            return jsonify(item=dict(item, id=item_id))
        except Invalid as exc:
            return error(exc)

    @bp.delete("/items/<item_id>")
    def delete_item(item_id):
        with store.connect() as db:
            if not db.execute("DELETE FROM items WHERE id=?", (item_id,)).rowcount:
                return error("Item not found", 404)
        return jsonify(ok=True)

    @bp.post("/items/<item_id>/status")
    def set_status(item_id):
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return error("Expected a status update")
        try:
            key = data.get("key")
            local = _local(key, "Occurrence")
            status = data.get("status")
            if status not in ("todo", "doing", "done"):
                raise Invalid("Invalid status")
            with store.connect() as db:
                row = db.execute("SELECT data FROM items WHERE id=?", (item_id,)).fetchone()
                if not row:
                    return error("Item not found", 404)
                item = json.loads(row["data"])
                start = _local(item["start"], "Start")
                if (local.time() != start.time() or not _matches(local.date(), start.date(), item["recurrence"])
                        or (item["until"] and local.date() > _day(item["until"]))):
                    raise Invalid("Invalid occurrence")
                previous_status = item["status"]
                if item["recurrence"] != "none":
                    old = db.execute("SELECT status FROM statuses WHERE item_id=? AND occurrence=?", (item_id, key)).fetchone()
                    if old:
                        previous_status = old["status"]
                if item["recurrence"] == "none":
                    item["status"] = status
                    db.execute("UPDATE items SET data=? WHERE id=?", (json.dumps(item), item_id))
                else:
                    db.execute("INSERT OR REPLACE INTO statuses VALUES (?, ?, ?)", (item_id, key, status))
            if status == "done" and previous_status != "done" and on_item_completed:
                on_item_completed(dict(item, id=item_id, occurrence=key))
            return jsonify(ok=True)
        except Invalid as exc:
            return error(exc)

    @bp.get("/reminders")
    def reminders():
        now = datetime.now(timezone.utc)
        with store.connect() as db:
            items = read_items(db)
            statuses = {(r["item_id"], r["occurrence"]): r["status"] for r in db.execute("SELECT * FROM statuses")}
        result = []
        for item in items:
            if item["reminder"] is None:
                continue
            lead = timedelta(minutes=item["reminder"])
            # Include deadlines before or after the scheduled start.
            for occurrence in occurrences(item, now + lead - timedelta(seconds=90), now + lead):
                when = datetime.fromisoformat(occurrence["due"] or occurrence["start"])
                status = statuses.get((item["id"], occurrence["key"]), item["status"])
                if now - timedelta(seconds=90) <= when - lead <= now and status != "done":
                    result.append(dict(id=item["id"], key=occurrence["key"], title=item["title"],
                                       at=(when - lead).isoformat()))
        return jsonify(reminders=result)

    @bp.get("/sessions")
    def sessions():
        with store.connect() as db:
            rows = db.execute("SELECT * FROM sessions ORDER BY started DESC").fetchall()
        return jsonify(sessions=[dict(row) for row in rows])

    @bp.post("/sessions/manual")
    def manual_session():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return error("Expected a session")
        label, kind = data.get("label", ""), data.get("kind", "study")
        started, stopped = data.get("started"), data.get("stopped")
        if (not isinstance(label, str) or not label.strip() or len(label.strip()) > 200
                or kind not in ("task", "study", "other") or type(started) not in (int, float)
                or type(stopped) not in (int, float) or not 0 < started < stopped <= time.time()
                or stopped - started > 86400 * 7):
            return error("Provide a label and a valid past interval of up to seven days")
        session_id = uuid.uuid4().hex
        with store.connect() as db:
            db.execute("INSERT INTO sessions VALUES (?, NULL, ?, ?, ?, ?)",
                       (session_id, label.strip(), kind, started, stopped))
        return jsonify(ok=True), 201

    @bp.post("/sessions/start")
    def start_session():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return error("Expected a session")
        label = data.get("label", "")
        kind = data.get("kind", "study")
        item_id = data.get("item_id") or None
        if (not isinstance(label, str) or not label.strip() or len(label.strip()) > 200
                or kind not in ("task", "study", "other") or (item_id is not None and not isinstance(item_id, str))):
            return error("Provide a session label and valid type")
        try:
            with store.connect() as db:
                if item_id and not db.execute("SELECT 1 FROM items WHERE id=?", (item_id,)).fetchone():
                    return error("Item not found", 404)
                session_id = uuid.uuid4().hex
                db.execute("INSERT INTO sessions VALUES (?, ?, ?, ?, ?, NULL)",
                           (session_id, item_id, label.strip(), kind, time.time()))
                row = db.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone()
            return jsonify(session=dict(row)), 201
        except sqlite3.IntegrityError:
            return error("A timer is already running", 409)

    @bp.post("/sessions/<session_id>/stop")
    def stop_session(session_id):
        with store.connect() as db:
            if not db.execute("UPDATE sessions SET stopped=? WHERE id=? AND stopped IS NULL",
                              (time.time(), session_id)).rowcount:
                return error("Active timer not found", 404)
            row = db.execute("SELECT * FROM sessions WHERE id=?", (session_id,)).fetchone()
        if on_session_stopped:
            on_session_stopped(dict(row))
        return jsonify(session=dict(row))

    @bp.delete("/sessions/<session_id>")
    def delete_session(session_id):
        with store.connect() as db:
            if not db.execute("DELETE FROM sessions WHERE id=? AND stopped IS NOT NULL", (session_id,)).rowcount:
                return error("Finished session not found", 404)
        return jsonify(ok=True)

    return bp
