import tempfile
import unittest
from pathlib import Path
from flask import Flask
from Backend.finance import make_blueprint


class FinanceTests(unittest.TestCase):
    def test_budget_and_recurring_payment(self):
        with tempfile.TemporaryDirectory() as directory:
            app = Flask(__name__)
            app.register_blueprint(make_blueprint(Path(directory) / "finance.db"))
            client = app.test_client()
            payment = dict(title="Rent", kind="expense", category="Housing", amount="123.45",
                           date="2026-01-31", repeat="monthly", enabled=True)
            response = client.post("/api/finance/recurring", json=payment)
            self.assertEqual(response.status_code, 201)
            key = response.json["record"]["id"]
            upcoming = client.get("/api/finance/upcoming?start=2026-02-01&end=2026-03-31").json["upcoming"]
            self.assertEqual([item["date"] for item in upcoming], ["2026-02-28", "2026-03-31"])
            self.assertEqual(client.post(f"/api/finance/recurring/{key}/pay", json={"date": "2026-02-28"}).status_code, 201)
            self.assertEqual(client.post(f"/api/finance/recurring/{key}/pay", json={"date": "2026-02-28"}).status_code, 409)
            self.assertEqual(client.post("/api/finance/budgets", json=dict(month="2026-02", category="Housing", amount="150")).status_code, 201)
            self.assertEqual(client.get("/api/finance").json["transactions"][0]["cents"], 12345)


if __name__ == "__main__":
    unittest.main()
