import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from flask import Flask
from Backend.automation import Automation, make_blueprint
from Backend.planner import PlannerStore, reminder_history, validate_item


class NotificationCenterTests(unittest.TestCase):
    def test_inbox_pagination_and_read_state(self):
        with tempfile.TemporaryDirectory() as temp:
            service = Automation(lambda: Path(temp), Path(temp) / "automation.db")
            app = Flask(__name__)
            app.register_blueprint(make_blueprint(service))
            client = app.test_client()
            with patch("Backend.automation.reminder_history", return_value=[
                {"id": "task", "key": "today", "title": "Study", "at": 100}
            ]):
                for i in range(3):
                    service.notify("n" + str(i), "News " + str(i))
                page = client.get("/api/automation/notifications?limit=2").json
                self.assertEqual((len(page["notifications"]), page["total"], page["unread"]), (2, 4, 4))
                self.assertEqual(client.get("/api/automation/notifications?offset=2&limit=2").json["notifications"][-1]["source"], "Planner")
                client.post("/api/automation/notifications/n0/read")
                self.assertEqual(client.get("/api/automation/notifications?view=unread").json["total"], 3)
                client.post("/api/automation/notifications/n0/unread")
                client.post("/api/automation/notifications/read-all")
                self.assertEqual(client.get("/api/automation/notifications?view=unread").json["total"], 0)
                self.assertEqual(client.get("/api/automation/notifications?view=all").json["total"], 4)
                self.assertEqual(client.get("/api/automation/notifications?view=bad").status_code, 400)

    def test_reminder_history_includes_missed_and_skips_done(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "planner.db"
            now = datetime(2027, 1, 10, 12, tzinfo=timezone.utc)
            with PlannerStore(path).connect() as db:
                for ident, day, status in (("a", "2027-01-09T12:00", "todo"),
                                           ("b", "2027-01-09T12:00", "done"),
                                           ("c", "2027-01-01T12:00", "todo"),
                                           ("d", "2027-01-11T12:00", "todo")):
                    item = validate_item({"title": ident, "start": day, "status": status, "reminder": 10})
                    db.execute("INSERT INTO items VALUES (?,?)", (ident, json.dumps(item)))
            reminders = reminder_history(now, path=path)
            self.assertEqual([r["id"] for r in reminders], ["a"])
