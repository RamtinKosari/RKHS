import io
import os
import tempfile
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from pathlib import Path

from flask import Flask
from Backend.finance import make_blueprint as finance
from Backend.creative import make_blueprint as creative
from Backend.automation import Automation, make_blueprint as automation
from Backend.planner import make_blueprint as planner


class StudioTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.env = patch.dict(os.environ, {"RKHS_PLANNER_DB": str(self.root / "planner.db"),
            "RKHS_FINANCE_DB": str(self.root / "finance.db"), "RKHS_CREATIVE_DB": str(self.root / "creative.db"),
            "RKHS_DRAWIO_SITE": str(self.root / "drawio")})
        self.env.start()
        self.service = Automation(lambda: self.root / "uploads", self.root / "automation.db")
        (self.root / "uploads").mkdir()
        self.app = Flask(__name__)
        self.app.register_blueprint(finance(self.root / "finance.db", lambda t: self.service.emit("finance.transaction.created", t)))
        self.app.register_blueprint(creative(self.root / "creative.db", self.root / "assets",
            lambda: self.root / "uploads", lambda d: self.service.emit("creative.document.saved", d)))
        self.app.register_blueprint(automation(self.service))
        self.app.register_blueprint(planner(self.root / "planner.db", lambda s: self.service.emit(
            "planner.session.stopped", {"session_id": s["id"]}),
            lambda i: self.service.emit("planner.item.completed", i)))
        self.client = self.app.test_client()

    def tearDown(self):
        self.env.stop()
        self.temp.cleanup()

    def test_finance_currency_budgets_and_recurring(self):
        self.assertEqual(self.client.put("/api/finance/currency", json={"currency": "EUR"}).status_code, 200)
        payment = dict(title="Rent", kind="expense", category="Housing", amount="123.45",
                       date="2026-01-31", repeat="monthly", enabled=True)
        r = self.client.post("/api/finance/recurring", json=payment)
        self.assertEqual(r.status_code, 201, r.json)
        key = r.json["record"]["id"]
        upcoming = self.client.get("/api/finance/upcoming?start=2026-02-01&end=2026-03-31").json["upcoming"]
        self.assertEqual([u["date"] for u in upcoming], ["2026-02-28", "2026-03-31"])
        self.assertEqual(self.client.post(f"/api/finance/recurring/{key}/pay", json={"date": "2026-02-28"}).status_code, 201)
        self.assertEqual(self.client.post(f"/api/finance/recurring/{key}/pay", json={"date": "2026-02-28"}).status_code, 409)
        self.assertEqual(self.client.put("/api/finance/currency", json={"currency": "USD"}).status_code, 409)
        budget = dict(month="2026-02", category="Housing", amount="150.00")
        self.assertEqual(self.client.post("/api/finance/budgets", json=budget).status_code, 201)
        self.assertEqual(self.client.post("/api/finance/budgets", json={**budget, "category": "housing"}).status_code, 409)
        self.assertEqual(self.client.get("/api/finance").json["transactions"][0]["cents"], 12345)
        self.assertEqual(self.client.post("/api/finance/transactions", json={**payment, "amount": "1.001"}).status_code, 400)

    def test_creative_documents_and_assets(self):
        doc = dict(title="Sketch", kind="drawing", content={"shapes": [
            dict(id="one", type="rect", x=1, y=2, w=30, h=40, color="#2563eb")]})
        r = self.client.post("/api/creative/documents", json=doc)
        self.assertEqual(r.status_code, 201, r.json)
        key = r.json["document"]["id"]
        self.assertEqual(len(self.client.get("/api/creative/documents").json["documents"]), 1)
        self.assertEqual(self.client.post("/api/creative/documents", json={**doc, "content": {"shapes": [
            dict(id="x", type="rect", x="bad", y=1)]}}).status_code, 400)
        r = self.client.post("/api/creative/assets", data={"file": (io.BytesIO(b"\x89PNG\r\n\x1a\nexample"), "a.png")})
        self.assertEqual(r.status_code, 201)
        with self.client.get("/api/creative/assets/" + r.json["id"]) as image:
            self.assertEqual(image.status_code, 200)
        self.assertEqual(len(self.client.get("/api/creative/assets").json["assets"]), 1)
        self.assertEqual(self.client.get("/api/creative/assets/invalid").status_code, 404)
        self.assertEqual(self.client.delete("/api/creative/documents/" + key).status_code, 200)

    def workflow(self, **patch):
        data = dict(name="Import", trigger="storage.file.uploaded", extension=".pdf", weekday=6,
                    time="09:00", timezone="UTC", enabled=True, actions=[{"type": "bookshelf.import_pdf"}])
        r = self.client.post("/api/automation/workflows", json={**data, **patch})
        self.assertEqual(r.status_code, 201, r.json)
        return r.json["workflow"]

    def test_upload_automation_and_idempotent_copies(self):
        w = self.workflow()
        source = self.root / "uploads/paper.pdf"
        source.write_bytes(b"PDF example")
        self.service.emit("storage.file.uploaded", {"path": "paper.pdf"})
        self.service.tick()
        self.service.tick()
        runs = self.client.get("/api/automation").json["runs"]
        self.assertEqual(len(runs), 1)
        self.assertEqual(runs[0]["state"], "done")
        self.assertEqual(len(list((self.root / "uploads/Documents/Bookshelf/Inbox").glob("*.pdf"))), 1)
        self.assertEqual(self.client.post(f"/api/automation/workflows/{w['id']}/run", json={"path": "../bad.pdf"}).status_code, 400)

    def test_failed_run_retry_and_timer_hook(self):
        w = self.workflow(trigger="planner.session.stopped", extension="", actions=[{"type": "report.weekly"}])
        sid = self.client.post("/api/planner/sessions/start", json={"label": "Study"}).json["session"]["id"]
        self.client.post(f"/api/planner/sessions/{sid}/stop")
        self.service.tick()
        runs = self.client.get("/api/automation").json["runs"]
        self.assertEqual(runs[0]["state"], "done")
        self.assertTrue(list((self.root / "uploads/Reports/Automation").glob("*.md")))
        self.assertEqual(self.client.post(f"/api/automation/workflows/{w['id']}/run", json={}).status_code, 202)

    def test_weekly_schedule_runs_once_and_filters_uploads(self):
        self.workflow(trigger="schedule.weekly", weekday=6, time="09:00", timezone="UTC",
                      extension="", actions=[{"type": "report.weekly"}])

        class Sunday(datetime):
            @classmethod
            def now(cls, tz=None):
                return cls(2026, 12, 27, 10, 0, tzinfo=timezone.utc)

        with patch("Backend.automation.datetime", Sunday):
            self.service.tick()
            self.service.tick()
        runs = self.client.get("/api/automation").json["runs"]
        self.assertEqual(len(runs), 1)
        self.assertEqual(runs[0]["state"], "done")
        self.workflow(name="PDF only")
        (self.root / "uploads/text.txt").write_text("text")
        self.service.emit("storage.file.uploaded", {"path": "text.txt"})
        self.service.tick()
        self.assertIn("skipped", [r["state"] for r in self.client.get("/api/automation").json["runs"]])

    def test_finance_budget_alert_and_task_creation(self):
        self.workflow(trigger="finance.transaction.created", extension="", kind_filter="expense", actions=[
            {"type": "finance.budget_alert"}, {"type": "planner.create_task", "title": "Review {category}", "days": 1},
            {"type": "notification.inbox", "message": "Recorded {title}"}])
        self.client.post("/api/finance/budgets", json=dict(month="2026-02", category="Food", amount="10"))
        self.client.post("/api/finance/transactions", json=dict(title="Lunch", kind="expense", category="Food",
                                                              amount="12", date="2026-02-02"))
        self.service.tick()
        notes = self.client.get("/api/automation/notifications").json["notifications"]
        self.assertEqual(len(notes), 2)
        self.assertTrue(any("budget reached" in n["message"] for n in notes))
        self.assertEqual(self.client.post("/api/automation/notifications/" + notes[0]["id"] + "/read").status_code, 200)
        items = self.client.get("/api/planner/calendar?start=2026-01-01&end=2027-01-01").json["items"]
        self.assertEqual(items[0]["title"], "Review Food")

    def test_creative_snapshot_and_diagram_open(self):
        self.workflow(trigger="creative.document.saved", extension="", actions=[{"type": "creative.snapshot"}])
        doc = self.client.post("/api/creative/documents", json=dict(title="Map", kind="diagram", content={})).json["document"]
        self.service.tick()
        self.assertTrue(list((self.root / "uploads/Reports/Automation/Creative snapshots").glob("*.json")))
        path = self.root / "uploads/example.drawio"
        path.write_text("<mxfile><diagram/></mxfile>")
        self.assertEqual(self.client.get("/api/creative/diagram-file?path=example.drawio").json["title"], "example")
        self.assertEqual(self.client.get("/api/creative/diagram-file?path=../example.drawio").status_code, 400)
        site = self.root / "drawio"
        site.mkdir()
        (site / "index.html").write_text("<html>editor</html>")
        self.assertEqual(self.client.get("/api/creative/config").json["drawio_url"], "/api/creative/drawio/index.html")
        with self.client.get("/api/creative/drawio/index.html") as response:
            self.assertEqual(response.status_code, 200)
            self.assertIn("Content-Security-Policy", response.headers)

    def test_monthly_schedule_clamps_and_event_filters(self):
        self.workflow(trigger="schedule.monthly", monthday=31, time="09:00", timezone="UTC",
                      extension="", actions=[{"type": "notification.inbox", "message": "Month end"}])
        class February(datetime):
            @classmethod
            def now(cls, tz=None):
                return cls(2026, 2, 28, 10, 0, tzinfo=timezone.utc)
        with patch("Backend.automation.datetime", February):
            self.service.tick()
            self.service.tick()
        self.assertEqual(len(self.client.get("/api/automation/notifications").json["notifications"]), 1)

    def test_failed_copy_can_retry(self):
        w = self.workflow(actions=[{"type": "storage.copy", "folder": "Sorted"}])
        self.service.emit("storage.file.uploaded", {"path": "missing.pdf"})
        self.service.tick()
        run = self.client.get("/api/automation").json["runs"][0]
        self.assertEqual(run["state"], "failed")
        (self.root / "uploads/missing.pdf").write_bytes(b"PDF")
        self.assertEqual(self.client.post("/api/automation/runs/retry", json={"id": run["id"]}).status_code, 202)
        self.service.tick()
        self.assertEqual(self.client.get("/api/automation").json["runs"][0]["state"], "done")
        self.assertTrue(list((self.root / "uploads/Sorted").glob("*.pdf")))
        self.assertEqual(self.client.put(f"/api/automation/workflows/{w['id']}", json={
            **w, "actions": [{"type": "storage.copy", "folder": "../outside"}]}).status_code, 400)


if __name__ == "__main__":
    unittest.main()
