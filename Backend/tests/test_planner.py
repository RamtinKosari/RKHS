import json
import sqlite3
import tempfile
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from flask import Flask
from Backend.planner import make_blueprint, occurrences, validate_item


class PlannerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "planner.sqlite3"
        self.app = Flask(__name__)
        self.app.register_blueprint(make_blueprint(self.path))
        self.client = self.app.test_client()
        self.base = "/api/planner"
        self.item = dict(title="Read", kind="task", start="2026-01-31T09:00",
                         due="2026-01-31T10:00", timezone="UTC", recurrence="monthly")

    def tearDown(self):
        self.temp.cleanup()

    def create(self, **patch):
        r = self.client.post(self.base + "/items", json={**self.item, **patch})
        self.assertEqual(r.status_code, 201, r.json)
        return r.json["item"]

    def calendar(self, start, end):
        r = self.client.get(self.base + "/calendar", query_string=dict(start=start, end=end, timezone="UTC"))
        self.assertEqual(r.status_code, 200, r.json)
        return r.json

    def test_monthly_status_and_persistence(self):
        item = self.create()
        entries = self.calendar("2026-01-01", "2026-03-31")["entries"]
        self.assertEqual([e["key"][:10] for e in entries], ["2026-01-31", "2026-02-28", "2026-03-31"])
        self.assertEqual(self.client.post(self.base + f"/items/{item['id']}/status",
                         json=dict(key=entries[1]["key"], status="done")).status_code, 200)
        self.assertEqual(self.calendar("2026-02-01", "2026-02-28")["entries"][0]["status"], "done")
        app = Flask("second")
        app.register_blueprint(make_blueprint(self.path))
        self.assertEqual(len(app.test_client().get(self.base + "/calendar?start=2026-01-01&end=2026-01-31").json["items"]), 1)
        self.client.put(self.base + f"/items/{item['id']}", json={**self.item, "start": "2026-01-30T09:00"})
        self.assertEqual(self.calendar("2026-02-01", "2026-02-28")["entries"][0]["status"], "todo")

    def test_single_task_board_and_delete(self):
        item = self.create(recurrence="none")
        path = self.base + "/items/" + item["id"]
        self.assertEqual(self.client.post(path + "/status", json=dict(key=item["start"], status="doing")).status_code, 200)
        self.assertEqual(self.calendar("2026-02-01", "2026-02-28")["items"][0]["status"], "doing")
        self.assertEqual(self.client.post(path + "/status", json=dict(key="2026-02-01T09:00", status="done")).status_code, 400)
        self.assertEqual(self.client.delete(path).status_code, 200)
        self.assertEqual(self.calendar("2026-01-01", "2026-01-31")["items"], [])

    def test_dst_wall_time_and_leap_year(self):
        item = validate_item({**self.item, "start": "2026-03-07T09:00", "due": None,
                              "timezone": "America/Chicago", "recurrence": "daily"})
        entries = list(occurrences(item, datetime(2026, 3, 7, tzinfo=timezone.utc),
                                   datetime(2026, 3, 10, tzinfo=timezone.utc)))
        self.assertIn("09:00:00-06:00", entries[0]["start"])
        self.assertIn("09:00:00-05:00", entries[1]["start"])
        item = validate_item({**self.item, "start": "2024-02-29T09:00", "due": None, "recurrence": "yearly"})
        entries = list(occurrences(item, datetime(2025, 1, 1, tzinfo=timezone.utc),
                                   datetime(2026, 1, 1, tzinfo=timezone.utc)))
        self.assertEqual(entries[0]["key"], "2025-02-28T09:00")

    def test_reminder_uses_deadline_and_completed_is_skipped(self):
        now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
        start = (now.replace(tzinfo=None)).strftime("%Y-%m-%dT%H:%M")
        item = self.create(start=start, due=start, recurrence="none", reminder=0)
        self.assertEqual(len(self.client.get(self.base + "/reminders").json["reminders"]), 1)
        self.client.post(self.base + f"/items/{item['id']}/status", json=dict(key=start, status="done"))
        self.assertEqual(self.client.get(self.base + "/reminders").json["reminders"], [])

    def test_timers_and_manual_logs(self):
        item = self.create()
        r = self.client.post(self.base + "/sessions/start", json=dict(label="Study", kind="study", item_id=item["id"]))
        self.assertEqual(r.status_code, 201)
        sid = r.json["session"]["id"]
        self.assertEqual(self.client.post(self.base + "/sessions/start", json=dict(label="Other")).status_code, 409)
        self.assertEqual(self.client.delete(self.base + "/sessions/" + sid).status_code, 404)
        self.assertEqual(self.client.post(self.base + f"/sessions/{sid}/stop").status_code, 200)
        now = time.time()
        self.assertEqual(self.client.post(self.base + "/sessions/manual", json=dict(
            label="Reading", kind="study", started=now-1800, stopped=now-60)).status_code, 201)
        self.assertEqual(len(self.client.get(self.base + "/sessions").json["sessions"]), 2)
        self.assertEqual(self.client.delete(self.base + "/sessions/" + sid).status_code, 200)

    def test_validation(self):
        for patch in (dict(title=""), dict(timezone="Invalid/Zone"), dict(start="bad"),
                      dict(reminder=-1), dict(end="2025-01-01T00:00"), dict(until="2025-01-01"),
                      dict(links=[dict(type="note", id="../secret.md", label="bad")])):
            self.assertEqual(self.client.post(self.base + "/items", json={**self.item, **patch}).status_code, 400)
        self.assertEqual(self.client.post(self.base + "/items", json=[]).status_code, 400)
        self.assertEqual(self.client.get(self.base + "/calendar?start=2020-01-01&end=2026-01-01").status_code, 400)
        self.assertEqual(self.client.post(self.base + "/sessions/start", json=[]).status_code, 400)

    def test_projects_colors_and_legacy_items(self):
        project = self.client.post(self.base + "/projects", json={
            "name": "Research", "color": "#16a34a", "description": "Reading"}).json["project"]
        self.assertEqual(self.client.post(self.base + "/projects", json={
            "name": "research", "color": "#16a34a"}).status_code, 409)
        legacy = self.create(recurrence="none")
        self.assertEqual(legacy["priority"], "normal")
        item = self.create(recurrence="none", project_id=project["id"], color="#E11D48", priority="high")
        self.assertEqual(item["color"], "#e11d48")
        self.assertEqual(self.client.post(self.base + "/items", json={
            **self.item, "project_id": "a" * 32}).status_code, 400)
        self.assertEqual(self.client.post(self.base + "/items", json={
            **self.item, "color": "red"}).status_code, 400)
        self.assertEqual(self.client.put(self.base + "/projects/" + project["id"], json={
            "name": "Study", "color": "#3b82f6"}).status_code, 200)
        self.assertEqual(self.client.delete(self.base + "/projects/" + project["id"]).status_code, 200)
        result = self.calendar("2026-01-01", "2026-01-31")
        self.assertEqual(result["projects"], [])
        self.assertIsNone(next(i for i in result["items"] if i["id"] == item["id"])["project_id"])

    def test_priority_reordering_and_validation(self):
        a = self.create(recurrence="none")
        b = self.create(recurrence="none")
        c = self.create(recurrence="none", priority="high")
        path = self.base + "/tasks/reorder"
        self.assertEqual(self.client.post(path, json={"priority": "normal", "ids": [b["id"], a["id"]]}).status_code, 200)
        self.assertEqual(self.client.post(path, json={"priority": "normal", "ids": [b["id"]]}).status_code, 409)
        self.assertEqual(self.client.post(path, json={"priority": "high", "ids": [a["id"], c["id"]],
                                                       "moved": a["id"]}).status_code, 200)
        items = {i["id"]: i for i in self.calendar("2026-01-01", "2026-01-31")["items"]}
        self.assertEqual((items[a["id"]]["priority"], items[a["id"]]["rank"]), ("high", 0))
        self.assertEqual(items[c["id"]]["rank"], 1)
        self.assertEqual(self.client.post(path, json={"priority": "high", "ids": [a["id"], a["id"]]}).status_code, 400)
        self.assertEqual(self.client.post(self.base + "/items", json={**self.item, "priority": "critical"}).status_code, 400)

    def test_existing_database_gets_organization_defaults(self):
        item = self.create(recurrence="none")
        with sqlite3.connect(self.path) as db:
            data = json.loads(db.execute("SELECT data FROM items WHERE id=?", (item["id"],)).fetchone()[0])
            for key in ("priority", "color", "project_id", "rank"):
                data.pop(key)
            db.execute("UPDATE items SET data=? WHERE id=?", (json.dumps(data), item["id"]))
        result = self.calendar("2026-01-01", "2026-01-31")
        self.assertEqual(result["items"][0]["priority"], "normal")
        self.assertEqual(result["entries"][0]["item"]["rank"], 0)
        self.assertIsNone(result["items"][0]["project_id"])


if __name__ == "__main__":
    unittest.main()
