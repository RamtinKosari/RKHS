"""Local workflow automation with a durable queue and constrained actions."""
import logging
import hashlib
import calendar
import json
import sqlite3
import os
import re
import shutil
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from flask import Blueprint, jsonify, request

if __package__:
    from .studio_store import StudioStore
    from .planner import reminder_history
else:
    from studio_store import StudioStore
    from planner import reminder_history

SCHEDULES = ("schedule.daily", "schedule.weekly", "schedule.monthly")
TRIGGERS = ("storage.file.uploaded", "planner.session.stopped", "planner.item.completed",
            "finance.transaction.created", "creative.document.saved", "news.article.matched", *SCHEDULES)
ACTIONS = ("bookshelf.import_pdf", "storage.copy", "report.weekly", "activity.log",
           "planner.create_task", "notification.inbox", "creative.snapshot", "finance.budget_alert", "news.digest")
FILTERS = {
    "planner.session.stopped": ("task", "study", "other"),
    "planner.item.completed": ("task", "event", "study"),
    "finance.transaction.created": ("income", "expense"),
    "creative.document.saved": ("drawing", "diagram", "moodboard", "storyboard"),
}
log = logging.getLogger(__name__)


def news_excerpt(value):
    """Select a short extract from the publisher's plain-text feed summary."""
    text = " ".join(str(value or "").split())
    sentences = re.split(r"(?<=[.!?…])\s+", text)
    excerpt = "\n".join(sentences[:3])
    if len(excerpt) > 380:
        excerpt = excerpt[:377].rsplit(" ", 1)[0].rstrip(" ,;:") + "…"
    return excerpt


def public_notice_url(value):
    try:
        p = urlsplit(str(value or ""))
        if p.scheme in ("http", "https") and p.hostname and not p.username and not p.password:
            return p.geturl()
    except ValueError:
        pass
    return ""


def safe_relative(value):
    if (not isinstance(value, str) or not value or len(value) > 500 or
            value.startswith(("/", "\\")) or "\\" in value or chr(0) in value or
            any(not p or p.startswith(".") for p in value.split("/"))):
        raise ValueError("Use a relative Storage path without hidden or parent segments")
    return value


class Automation:
    def __init__(self, upload_root, path=None):
        self.root = upload_root
        self.store = StudioStore("automation", path or os.environ.get("RKHS_AUTOMATION_DB"))
        self.lock = threading.Lock()
        self.start_lock = threading.Lock()
        self.worker = None
        self.reminder_lock = threading.Lock()
        self.last_reminder_scan = 0

    def resolve(self, relative):
        relative = safe_relative(relative)
        root = Path(self.root()).resolve()
        target = (root / relative).resolve()
        if not target.is_relative_to(root):
            raise ValueError("Path leaves Storage")
        return target

    def emit(self, trigger, payload):
        if trigger not in TRIGGERS:
            return
        try:
            with self.store.transaction() as db:
                enabled = [w for w in db.all("workflows") if w["enabled"]]
                if not any(w["trigger"] == trigger for w in enabled) and not (
                    trigger == "storage.file.uploaded" and any(w["trigger"] in SCHEDULES and
                    any(a["type"] == "report.weekly" for a in w["actions"]) for w in enabled)):
                    return
                key = uuid.uuid4().hex
                db.put("events", key, dict(trigger=trigger, payload=payload, state="pending", created=time.time()))
        except Exception:
            log.exception("Could not queue automation event")

    def start_worker(self):
        if os.environ.get("RKHS_AUTOMATION_WORKER", "1") == "0":
            return
        with self.start_lock:
            if self.worker and self.worker.is_alive():
                return
            def loop():
                while True:
                    try:
                        self.tick()
                    except Exception:
                        log.exception("Automation worker failed")
                    time.sleep(5)
            self.worker = threading.Thread(target=loop, name="rkhs-automation", daemon=True)
            self.worker.start()

    def schedule(self):
        now = datetime.now(timezone.utc)
        with self.store.transaction() as db:
            for w in db.all("workflows"):
                if not w["enabled"] or w["trigger"] not in SCHEDULES:
                    continue
                zone = ZoneInfo(w["timezone"])
                local = now.astimezone(zone)
                hour, minute = map(int, w["time"].split(":"))
                scheduled = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
                if local < scheduled:
                    continue
                if w["trigger"] == "schedule.weekly" and local.weekday() != w["weekday"]:
                    continue
                if w["trigger"] == "schedule.monthly" and local.day != min(
                    w.get("monthday", 1), calendar.monthrange(local.year, local.month)[1]):
                    continue
                key = "schedule-" + w["id"] + "-" + local.date().isoformat()
                if not db.get("events", key):
                    db.put("events", key, dict(trigger=w["trigger"], payload={}, target=w["id"],
                                               state="pending", created=time.time()))

    def collect_planner_reminders(self):
        now = time.time()
        if now - self.last_reminder_scan < 30 or not self.reminder_lock.acquire(blocking=False):
            return
        try:
            if now - self.last_reminder_scan < 30:
                return
            reminders = reminder_history()
            with self.store.transaction() as db:
                for r in reminders:
                    identity = f"{r['id']}:{r['key']}:{r['at']}"
                    key = "planner-" + hashlib.sha256(identity.encode()).hexdigest()[:32]
                    if not db.get("notifications", key):
                        db.put("notifications", key, dict(message="[RKHS] Planner · " + r["title"],
                            created=r["at"], read=False, sound="chime", source="Planner", target="planner"))
            self.last_reminder_scan = now
        except Exception:
            self.last_reminder_scan = now
            log.exception("Could not collect planner reminders")
        finally:
            self.reminder_lock.release()

    def tick(self):
        if not self.lock.acquire(blocking=False):
            return
        try:
            self.schedule()
            self.collect_planner_reminders()
            with self.store.transaction() as db:
                events = db.all("events")
                pending = sorted((e for e in events if e["state"] == "pending" or
                                  (e["state"] == "processing" and time.time() - e.get("claimed", 0) > 120)),
                                 key=lambda e: e["created"])[:20]
            for event in pending:
                with self.store.transaction() as db:
                    e = db.get("events", event["id"])
                    if not e or not (e["state"] == "pending" or
                                     (e["state"] == "processing" and time.time() - e.get("claimed", 0) > 120)):
                        continue
                    e.update(state="processing", claimed=time.time())
                    db.put("events", e["id"], e)
                    workflows = [w for w in db.all("workflows") if
                                 (w["id"] == e["target"] if e.get("target") else
                                  w["enabled"] and w["trigger"] == e["trigger"])]
                for w in workflows:
                    self.run(w, e)
                with self.store.transaction() as db:
                    e.update(state="done")
                    db.put("events", e["id"], e)
        finally:
            self.lock.release()

    def run(self, workflow, event):
        key = event["id"] + ":" + workflow["id"]
        with self.store.transaction() as db:
            run = db.get("runs", key)
            if run and run["state"] in ("done", "skipped"):
                return
            run = run or dict(workflow_id=workflow["id"], name=workflow["name"], event_id=event["id"],
                              created=time.time(), results=[], next=0)
            run.update(state="running", error="")
            db.put("runs", key, run)
        try:
            suffix = workflow.get("extension", "")
            kind_filter = workflow.get("kind_filter", "")
            minimum = workflow.get("min_cents", 0)
            if ((suffix and not str(event["payload"].get("path", "")).lower().endswith(suffix.lower())) or
                (kind_filter and event["payload"].get("kind") != kind_filter) or
                (minimum and event["payload"].get("cents", 0) < minimum)):
                run.update(state="skipped")
            else:
                for i in range(run["next"], len(workflow["actions"])):
                    action = workflow["actions"][i]
                    result = self.action(action, event, key + ":" + str(i))
                    run["results"].append(result)
                    run["next"] = i + 1
                    with self.store.transaction() as db:
                        db.put("runs", key, run)
                run.update(state="done")
        except Exception as exc:
            run.update(state="failed", error=str(exc))
        with self.store.transaction() as db:
            db.put("runs", key, run)

    def notify(self, key, message, *, sound="chime", topic="", url=""):
        if not message.startswith("[RKHS]"):
            message = "[RKHS] (Checkout) : " + message
        if sound not in ("chime", "bell", "pulse", "digital", "silent"):
            sound = "chime"
        with self.store.transaction() as db:
            if not db.get("notifications", key):
                db.put("notifications", key, dict(message=message, created=time.time(), read=False,
                                                   sound=sound, topic=topic, url=public_notice_url(url),
                                                   source="News" if topic else "Automation", target="automation"))

    def notify_news(self, key, payload, heading=None, includes_excerpt=False, sound=None):
        title = str(payload.get("title") or "News update")
        topic = str(payload.get("category") or "")
        source = str(payload.get("source") or "")
        parts = [heading or title]
        excerpt = news_excerpt(payload.get("summary"))
        if excerpt and not includes_excerpt and excerpt != parts[0]:
            parts.append(excerpt)
        if topic:
            parts.append("Topic: " + topic)
        if source:
            parts.append("Source: " + source)
        self.notify(key, "\n".join(parts), sound=sound or payload.get("sound", "chime"), topic=topic, url=payload.get("url"))

    def action(self, action, event, run_key):
        kind = action["type"]
        payload = event["payload"]
        token = hashlib.sha256(run_key.encode("utf-8")).hexdigest()[:16]
        if kind in ("bookshelf.import_pdf", "storage.copy"):
            source = self.resolve(payload.get("path"))
            if not source.is_file():
                raise ValueError("Source file not found")
            if kind == "bookshelf.import_pdf" and source.suffix.lower() != ".pdf":
                raise ValueError("Bookshelf import requires a PDF")
            folder = "Documents/Bookshelf/Inbox" if kind == "bookshelf.import_pdf" else action["folder"]
            dest_dir = self.resolve(folder)
            dest_dir.mkdir(parents=True, exist_ok=True)
            dest = dest_dir / (source.stem + " [" + token + "]" + source.suffix)
            if source.resolve() == dest.resolve():
                raise ValueError("Source and destination are the same")
            if not dest.exists():
                tmp = dest.with_name("." + uuid.uuid4().hex + ".tmp")
                try:
                    shutil.copy2(source, tmp)
                    os.replace(tmp, dest)
                finally:
                    tmp.unlink(missing_ok=True)
            return "Copied to " + dest.relative_to(Path(self.root()).resolve()).as_posix()
        if kind == "news.digest":
            if not getattr(self, "news_digest", None):
                raise ValueError("News service is unavailable")
            folder = self.resolve("Reports/News")
            folder.mkdir(parents=True, exist_ok=True)
            dest = folder / ("Digest " + token + ".md")
            tmp = folder / ("." + uuid.uuid4().hex + ".tmp")
            try:
                tmp.write_text(self.news_digest(), encoding="utf-8")
                os.replace(tmp, dest)
            finally:
                tmp.unlink(missing_ok=True)
            return "Created " + dest.relative_to(Path(self.root()).resolve()).as_posix()
        if kind == "report.weekly":
            now = datetime.now(timezone.utc)
            since = now.timestamp() - 7 * 86400
            planner_path = Path(os.environ.get("RKHS_PLANNER_DB") or
                                Path(__file__).resolve().parents[1] / ".local/planner/planner.sqlite3")
            seconds = 0
            sessions = 0
            if planner_path.exists():
                with sqlite3.connect("file:" + str(planner_path.resolve()) + "?mode=ro", uri=True) as db:
                    for start, stop in db.execute("SELECT started,stopped FROM sessions WHERE stopped IS NOT NULL AND stopped > ?", (since,)):
                        seconds += max(0, min(stop, now.timestamp()) - max(start, since))
                        sessions += 1
            with self.store.transaction() as db:
                uploads = sum(1 for e in db.all("events") if e["trigger"] == "storage.file.uploaded" and e["created"] >= since and not e.get("target"))
            folder = self.resolve("Reports/Automation")
            folder.mkdir(parents=True, exist_ok=True)
            dest = folder / ("Weekly " + now.date().isoformat() + " " + token + ".md")
            tmp = folder / ("." + uuid.uuid4().hex + ".tmp")
            try:
                tmp.write_text(f"# Weekly activity — {now.date().isoformat()}\n\n"
                               f"- Completed timer sessions: {sessions}\n- Tracked time: {int(seconds // 60)} minutes\n"
                               f"- Upload events recorded: {uploads}\n", encoding="utf-8")
                os.replace(tmp, dest)
            finally:
                tmp.unlink(missing_ok=True)
            return "Created " + dest.relative_to(Path(self.root()).resolve()).as_posix()
        if kind == "planner.create_task":
            if __package__:
                from .planner import PlannerStore, validate_item
            else:
                from planner import PlannerStore, validate_item
            zone = ZoneInfo(action["timezone"])
            now = datetime.now(zone).replace(second=0, microsecond=0)
            title = action["title"].replace("{title}", str(payload.get("title") or event["trigger"])).replace(
                "{category}", str(payload.get("category") or "")).replace("{kind}", str(payload.get("kind") or ""))[:200].strip()
            item = validate_item(dict(title=title, kind="task", start=now.strftime("%Y-%m-%dT%H:%M"),
                                      due=(now + timedelta(days=action["days"])).strftime("%Y-%m-%dT%H:%M"),
                                      timezone=action["timezone"]))
            path = os.environ.get("RKHS_PLANNER_DB") or Path(__file__).resolve().parents[1] / ".local/planner/planner.sqlite3"
            task_id = uuid.uuid5(uuid.NAMESPACE_URL, run_key).hex
            with PlannerStore(path).connect() as db:
                db.execute("INSERT OR IGNORE INTO items VALUES (?, ?)", (task_id, json.dumps(item)))
            return "Created Planner task: " + title
        if kind == "notification.inbox":
            template = action["message"]
            values = dict(title=payload.get("title") or event["trigger"], category=payload.get("category") or "",
                          kind=payload.get("kind") or "", summary=news_excerpt(payload.get("summary")),
                          source=payload.get("source") or "", url=public_notice_url(payload.get("url")))
            message = re.sub(r"\{(title|category|kind|summary|source|url)\}", lambda m: str(values[m.group(1)]), template)
            sound = action.get("sound", "topic")
            override = None if sound == "topic" else sound
            if event["trigger"] == "news.article.matched":
                if "{summary}" in template:
                    self.notify(token, message[:2500], sound=override or payload.get("sound", "chime"),
                                topic=str(payload.get("category") or ""), url=payload.get("url"))
                else:
                    self.notify_news(token, payload, message[:500], sound=override)
            else:
                self.notify(token, message[:500], sound=override or "chime")
            return "Added inbox notification"
        if kind == "finance.budget_alert":
            if payload.get("kind") != "expense":
                return "Skipped budget check for income"
            path = Path(os.environ.get("RKHS_FINANCE_DB") or Path(__file__).resolve().parents[1] / ".local/finance/data.sqlite3")
            if not path.exists():
                return "No finance ledger found"
            with sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True) as db:
                rows = [(c, json.loads(d)) for c, d in db.execute(
                    "SELECT collection,data FROM documents WHERE collection IN ('transactions','budgets','settings')")]
            month, category = payload["date"][:7], payload["category"].casefold()
            budget = next((d["cents"] for c, d in rows if c == "budgets" and d["month"] == month and d["category"].casefold() == category), None)
            spent = sum(d["cents"] for c, d in rows if c == "transactions" and d["kind"] == "expense" and
                        d["date"].startswith(month) and d["category"].casefold() == category)
            if budget and spent >= budget:
                currency = next((d["currency"] for c, d in rows if c == "settings"), "USD")
                self.notify(token, f"{payload['category']} budget reached for {month}: {spent / 100:.2f} {currency} of {budget / 100:.2f}")
                return "Budget alert sent"
            return "Budget threshold not reached"
        if kind == "creative.snapshot":
            path = Path(os.environ.get("RKHS_CREATIVE_DB") or Path(__file__).resolve().parents[1] / ".local/creative/data.sqlite3")
            if not path.exists():
                raise ValueError("Creative database not found")
            with sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True) as db:
                row = db.execute("SELECT data FROM documents WHERE collection='documents' AND id=?", (payload.get("id"),)).fetchone()
            if not row:
                raise ValueError("Creative document not found")
            folder = self.resolve("Reports/Automation/Creative snapshots")
            folder.mkdir(parents=True, exist_ok=True)
            dest = folder / ("Document " + token + ".json")
            tmp = folder / ("." + uuid.uuid4().hex + ".tmp")
            try:
                tmp.write_text(row[0], encoding="utf-8")
                os.replace(tmp, dest)
            finally:
                tmp.unlink(missing_ok=True)
            return "Saved creative snapshot: " + dest.relative_to(Path(self.root()).resolve()).as_posix()
        if kind == "activity.log":
            return "Recorded " + event["trigger"]
        raise ValueError("Unknown action")


def make_blueprint(service):
    bp = Blueprint("automation", __name__, url_prefix="/api/automation")

    def validate(data):
        if not isinstance(data, dict):
            raise ValueError("Expected a workflow")
        name, trigger = data.get("name"), data.get("trigger")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 200 or trigger not in TRIGGERS:
            raise ValueError("Invalid name or trigger")
        extension = data.get("extension", "")
        if not isinstance(extension, str) or not re.fullmatch(r"(\.[a-zA-Z0-9]{1,12})?", extension):
            raise ValueError("Invalid file extension")
        weekday, at, zone = data.get("weekday", 6), data.get("time", "09:00"), data.get("timezone", "UTC")
        monthday = data.get("monthday", 1)
        if type(monthday) is not int or not 1 <= monthday <= 31:
            raise ValueError("Invalid day of month")
        kind_filter, minimum = data.get("kind_filter", ""), data.get("min_cents", 0)
        if trigger == "news.article.matched":
            if not isinstance(kind_filter, str) or len(kind_filter) > 100:
                raise ValueError("Invalid news topic filter")
        elif kind_filter and kind_filter not in FILTERS.get(trigger, ()):
            raise ValueError("Invalid event type filter")
        if type(minimum) is not int or not 0 <= minimum <= 100000000000:
            raise ValueError("Invalid minimum amount")
        if type(weekday) is not int or not 0 <= weekday <= 6 or not isinstance(at, str) or not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", at):
            raise ValueError("Invalid schedule")
        try:
            ZoneInfo(zone)
        except (ValueError, TypeError, ZoneInfoNotFoundError) as exc:
            raise ValueError("Invalid time zone") from exc
        actions = data.get("actions")
        if not isinstance(actions, list) or not 1 <= len(actions) <= 10:
            raise ValueError("Add between 1 and 10 actions")
        clean = []
        for a in actions:
            if not isinstance(a, dict) or a.get("type") not in ACTIONS:
                raise ValueError("Invalid action")
            item = {"type": a["type"]}
            if a["type"] == "storage.copy":
                item["folder"] = safe_relative(a.get("folder"))
            if a["type"] == "bookshelf.import_pdf" and trigger != "storage.file.uploaded":
                raise ValueError("PDF import requires an upload trigger")
            if a["type"] == "storage.copy" and trigger != "storage.file.uploaded":
                raise ValueError("File copy requires an upload trigger")
            if a["type"] == "planner.create_task":
                title, days = a.get("title", "Follow up: {title}"), a.get("days", 1)
                if not isinstance(title, str) or not 1 <= len(title.strip()) <= 200 or type(days) is not int or not 0 <= days <= 365:
                    raise ValueError("Invalid task template or due offset")
                item.update(title=title.strip(), days=days, timezone=zone)
            if a["type"] == "notification.inbox":
                message = a.get("message", "{title}")
                if not isinstance(message, str) or not 1 <= len(message.strip()) <= 500:
                    raise ValueError("Invalid notification message")
                item["message"] = message.strip()
                sound = a.get("sound", "topic")
                if sound not in ("topic", "chime", "bell", "pulse", "digital", "silent"):
                    raise ValueError("Invalid notification sound")
                item["sound"] = sound
            if a["type"] == "news.digest" and trigger not in SCHEDULES:
                raise ValueError("News digests require a scheduled trigger")
            if a["type"] == "creative.snapshot" and trigger != "creative.document.saved":
                raise ValueError("Creative snapshots require a creative save trigger")
            if a["type"] == "finance.budget_alert" and trigger != "finance.transaction.created":
                raise ValueError("Budget alerts require a finance transaction trigger")
            clean.append(item)
        return dict(name=name.strip(), trigger=trigger, extension=extension if trigger == "storage.file.uploaded" else "",
                    weekday=weekday, monthday=monthday, time=at, timezone=zone, actions=clean,
                    kind_filter=kind_filter, min_cents=minimum if trigger == "finance.transaction.created" else 0,
                    enabled=bool(data.get("enabled", False)))

    @bp.get("")
    def snapshot():
        with service.store.transaction() as db:
            runs = sorted(db.all("runs"), key=lambda r: r["created"], reverse=True)[:100]
            notifications = sorted(db.all("notifications"), key=lambda n: n["created"], reverse=True)[:100]
            return jsonify(workflows=db.all("workflows"), runs=runs, notifications=notifications)

    @bp.get("/notifications")
    def list_notifications():
        service.collect_planner_reminders()
        view = request.args.get("view", "all")
        try:
            limit = max(1, min(100, int(request.args.get("limit", 100))))
            offset = max(0, int(request.args.get("offset", 0)))
        except ValueError:
            return jsonify(error="Invalid notification page"), 400
        if view not in ("all", "unread"):
            return jsonify(error="Invalid notification view"), 400
        with service.store.transaction() as db:
            notes = sorted(db.all("notifications"), key=lambda n: (n["created"], n["id"]), reverse=True)
            unread = sum(not n.get("read", False) for n in notes)
            selected = [n for n in notes if not n.get("read", False)] if view == "unread" else notes
            return jsonify(notifications=selected[offset:offset + limit], total=len(selected), unread=unread)

    @bp.post("/notifications/read-all")
    def read_all_notifications():
        with service.store.transaction() as db:
            for note in db.all("notifications"):
                if not note.get("read", False):
                    note["read"] = True
                    db.put("notifications", note["id"], note)
        return jsonify(ok=True)

    @bp.post("/notifications/<key>/unread")
    def unread_notification(key):
        with service.store.transaction() as db:
            note = db.get("notifications", key)
            if not note:
                return jsonify(error="Notification not found"), 404
            note["read"] = False
            db.put("notifications", key, note)
        return jsonify(ok=True)

    @bp.post("/notifications/<key>/read")
    def read_notification(key):
        with service.store.transaction() as db:
            note = db.get("notifications", key)
            if not note:
                return jsonify(error="Notification not found"), 404
            note["read"] = True
            db.put("notifications", key, note)
        return jsonify(ok=True)

    @bp.route("/workflows", methods=["POST"])
    @bp.route("/workflows/<key>", methods=["PUT", "DELETE"])
    def workflow(key=None):
        try:
            with service.store.transaction() as db:
                if key and not db.get("workflows", key):
                    return jsonify(error="Workflow not found"), 404
                if request.method == "DELETE":
                    db.delete("workflows", key)
                    return jsonify(ok=True)
                w = validate(request.get_json(silent=True))
                result = db.put("workflows", key or uuid.uuid4().hex, w)
            return jsonify(workflow=result), 200 if key else 201
        except (ValueError, TypeError) as exc:
            return jsonify(error=str(exc)), 400

    @bp.post("/workflows/<key>/run")
    def manual(key):
        data = request.get_json(silent=True) or {}
        try:
            with service.store.transaction() as db:
                w = db.get("workflows", key)
                if not w:
                    return jsonify(error="Workflow not found"), 404
                payload = {}
                if isinstance(data, dict) and isinstance(data.get("payload"), dict):
                    payload = {k: v for k, v in data["payload"].items() if k in ("title", "kind", "category", "cents", "date", "id")}
                if w["trigger"] == "storage.file.uploaded":
                    path = safe_relative(data.get("path"))
                    if not service.resolve(path).is_file():
                        raise ValueError("Choose an existing Storage file")
                    payload["path"] = path
                event_id = uuid.uuid4().hex
                db.put("events", event_id, dict(trigger=w["trigger"], payload=payload, target=key,
                                               state="pending", created=time.time()))
            return jsonify(event_id=event_id), 202
        except (ValueError, TypeError, AttributeError) as exc:
            return jsonify(error=str(exc)), 400

    @bp.post("/runs/retry")
    def retry():
        data = request.get_json(silent=True) or {}
        if not isinstance(data, dict) or not isinstance(data.get("id"), str):
            return jsonify(error="Run ID required"), 400
        with service.store.transaction() as db:
            run = db.get("runs", data["id"])
            if not run or run["state"] != "failed":
                return jsonify(error="Failed run not found"), 404
            event = db.get("events", run["event_id"])
            if not event or not db.get("workflows", run["workflow_id"]):
                return jsonify(error="Original workflow or event is missing"), 404
            event["state"] = "pending"
            event["target"] = run["workflow_id"]
            run["state"] = "retrying"
            db.put("events", event["id"], event)
            db.put("runs", run["id"], run)
        return jsonify(ok=True), 202

    return bp
