"""Local finance ledger, monthly budgets and recurring payment templates."""
import calendar
import os
import re
import uuid
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from flask import Blueprint, jsonify, request

if __package__:
    from .studio_store import StudioStore
else:
    from studio_store import StudioStore


def text(value, name, limit=200, empty=False):
    if not isinstance(value, str) or len(value.strip()) > limit or (not empty and not value.strip()):
        raise ValueError(f"Invalid {name}")
    return value.strip()


def iso_day(value):
    d = date.fromisoformat(value)
    if d.isoformat() != value or not 1900 <= d.year <= 2100:
        raise ValueError("Invalid date")
    return d


def cents(value):
    try:
        n = Decimal(str(value))
        if not n.is_finite() or n <= 0 or n > 1000000000 or n != n.quantize(Decimal(".01")):
            raise ValueError("Amount must be positive with at most two decimal places")
        return int(n * 100)
    except (InvalidOperation, TypeError) as exc:
        raise ValueError("Invalid amount") from exc


def matches(day, anchor, repeat):
    if day < anchor:
        return False
    if repeat == "weekly":
        return (day - anchor).days % 7 == 0
    if repeat == "monthly":
        return day.day == min(anchor.day, calendar.monthrange(day.year, day.month)[1])
    if repeat == "yearly":
        return day.month == anchor.month and day.day == min(anchor.day, calendar.monthrange(day.year, day.month)[1])
    return day == anchor


def make_blueprint(path=None, on_transaction_created=None):
    bp = Blueprint("finance", __name__, url_prefix="/api/finance")
    store = StudioStore("finance", path or os.environ.get("RKHS_FINANCE_DB"))

    def payload():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            raise ValueError("Expected an object")
        return data

    def failure(exc, status=400):
        return jsonify(error=str(exc)), status

    def validate(collection, data):
        if collection == "transactions" or collection == "recurring":
            kind = data.get("kind")
            if kind not in ("income", "expense"):
                raise ValueError("Choose income or expense")
            result = dict(kind=kind, title=text(data.get("title"), "title"),
                          category=text(data.get("category"), "category"),
                          cents=cents(data.get("amount")), date=iso_day(data.get("date")).isoformat(),
                          note=text(data.get("note", ""), "note", 2000, True))
            if collection == "recurring":
                repeat = data.get("repeat")
                if repeat not in ("weekly", "monthly", "yearly"):
                    raise ValueError("Invalid recurrence")
                until = data.get("until") or None
                if until and iso_day(until) < iso_day(result["date"]):
                    raise ValueError("End date is before the first payment")
                result.update(repeat=repeat, until=until, enabled=bool(data.get("enabled", True)))
            return result
        if collection == "budgets":
            month = text(data.get("month"), "month", 7)
            iso_day(month + "-01")
            return dict(month=month, category=text(data.get("category"), "category"), cents=cents(data.get("amount")))
        raise ValueError("Unknown collection")

    @bp.get("")
    def snapshot():
        with store.transaction() as db:
            settings = db.get("settings", "workspace") or {"currency": "USD"}
            return jsonify(currency=settings["currency"], transactions=db.all("transactions"),
                           budgets=db.all("budgets"), recurring=db.all("recurring"))

    @bp.put("/currency")
    def currency():
        try:
            value = payload().get("currency")
            if not isinstance(value, str) or not re.fullmatch(r"[A-Z]{3}", value):
                raise ValueError("Use a three-letter currency code")
            with store.transaction() as db:
                current = db.get("settings", "workspace")
                if current and current["currency"] != value and any(db.all(c) for c in ("transactions", "budgets", "recurring")):
                    return failure("Currency cannot change while financial records exist", 409)
                if not current and any(db.all(c) for c in ("transactions", "budgets", "recurring")) and value != "USD":
                    return failure("Currency cannot change while financial records exist", 409)
                db.put("settings", "workspace", {"currency": value})
            return jsonify(ok=True)
        except (ValueError, TypeError) as exc:
            return failure(exc)

    @bp.route("/<collection>", methods=["POST"])
    @bp.route("/<collection>/<key>", methods=["PUT", "DELETE"])
    def records(collection, key=None):
        if collection not in ("transactions", "budgets", "recurring"):
            return failure("Unknown collection", 404)
        try:
            with store.transaction() as db:
                existing = db.get(collection, key) if key else None
                if key and not existing:
                    return failure("Record not found", 404)
                if request.method == "DELETE":
                    db.delete(collection, key)
                    return jsonify(ok=True)
                data = validate(collection, payload())
                if existing and collection == "transactions":
                    for field in ("recurring_id", "occurrence"):
                        if field in existing:
                            data[field] = existing[field]
                if collection == "budgets" and any(b["id"] != key and b["month"] == data["month"] and b["category"].casefold() == data["category"].casefold() for b in db.all("budgets")):
                    return failure("A budget already exists for this category and month", 409)
                result = db.put(collection, key or uuid.uuid4().hex, data)
            if collection == "transactions" and not key and on_transaction_created:
                on_transaction_created(result)
            return jsonify(record=result), 200 if key else 201
        except (ValueError, TypeError) as exc:
            return failure(exc)

    @bp.get("/upcoming")
    def upcoming():
        try:
            first = iso_day(request.args.get("start"))
            last = iso_day(request.args.get("end"))
            if not 0 <= (last - first).days <= 369:
                raise ValueError("Invalid date range")
            with store.transaction() as db:
                templates, transactions = db.all("recurring"), db.all("transactions")
            paid = {(t.get("recurring_id"), t.get("occurrence")) for t in transactions}
            result = []
            day = first
            while day <= last:
                for r in templates:
                    if r["enabled"] and (not r["until"] or day.isoformat() <= r["until"]) and matches(day, iso_day(r["date"]), r["repeat"]):
                        result.append(dict(template=r, date=day.isoformat(), paid=(r["id"], day.isoformat()) in paid))
                day += timedelta(days=1)
            return jsonify(upcoming=result)
        except (ValueError, TypeError) as exc:
            return failure(exc)

    @bp.post("/recurring/<key>/pay")
    def pay(key):
        try:
            day = iso_day(payload().get("date"))
            with store.transaction() as db:
                r = db.get("recurring", key)
                if not r:
                    return failure("Recurring payment not found", 404)
                if not r["enabled"] or (r["until"] and day.isoformat() > r["until"]) or not matches(day, iso_day(r["date"]), r["repeat"]):
                    raise ValueError("Invalid occurrence")
                if any(t.get("recurring_id") == key and t.get("occurrence") == day.isoformat() for t in db.all("transactions")):
                    return failure("This payment is already recorded", 409)
                transaction = {k: r[k] for k in ("kind", "title", "category", "cents", "note")}
                transaction.update(date=day.isoformat(), recurring_id=key, occurrence=day.isoformat())
                result = db.put("transactions", uuid.uuid4().hex, transaction)
            if on_transaction_created:
                on_transaction_created(result)
            return jsonify(record=result), 201
        except (ValueError, TypeError) as exc:
            return failure(exc)

    return bp
