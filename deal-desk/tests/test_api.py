"""End-to-end against a real Postgres. Set DATABASE_URL to run."""
import os
import uuid

import pytest

pytestmark = pytest.mark.skipif(not os.environ.get("DATABASE_URL"), reason="no DATABASE_URL")

os.environ.update(API_KEY="k", WEBHOOK_SECRET="w", JWT_SECRET="j" * 40,
                  BOOTSTRAP_ADMIN_EMAIL="admin@dealdesk.local", BOOTSTRAP_ADMIN_PASSWORD="correct-horse-battery",
                  APPROVAL_WEBHOOK_URL="", HUBSPOT_ACCESS_TOKEN="")

from fastapi.testclient import TestClient  # noqa: E402

from app import app  # noqa: E402

client = TestClient(app)
KEY, HOOK = {"X-API-Key": "k"}, {"X-Webhook-Secret": "w"}


def body(quote_id, qty=120):
    return {"quote_id": quote_id, "deal_id": "123", "segment": "mid_market", "payment_terms": "net_60",
            "blended_discount_pct": 18.5, "non_standard_clauses": ["custom_indemnity"],
            "line_items": [{"sku": "CORE-SEAT", "qty": qty, "list_price": 1500, "net_price": 1222.5}]}


def test_full_loop():
    qid = f"T-{uuid.uuid4()}"
    assert client.post("/evaluate-quote", json=body(qid), headers={"X-API-Key": "no"}).status_code == 401
    first = client.post("/evaluate-quote", json=body(qid), headers=KEY).json()
    assert first["status"] == "pending"

    def decide(role, email):
        return client.post("/approve", headers=HOOK, json={
            "request_id": first["request_id"], "role": role, "approver_id": email, "decision": "approved"})

    def gate(digest):
        return client.get(f"/quotes/{qid}/status", params={"hash": digest}, headers=KEY).json()

    assert decide("finance_controller", "stranger@company.com").status_code == 403
    assert decide("finance_controller", "finance-lead@company.com").json()["status"] == "pending"
    assert gate(first["payload_hash"])["can_send"] is False
    assert decide("legal_counsel", "legal@company.com").json()["status"] == "approved"
    assert gate(first["payload_hash"])["can_send"] is True

    edited = client.post("/evaluate-quote", json=body(qid, qty=60), headers=KEY).json()
    assert edited["payload_hash"] != first["payload_hash"]
    assert gate(first["payload_hash"]) | {"request_id": 0, "policy_version": 0} == {
        "can_send": False, "status": "superseded", "request_id": 0, "policy_version": 0}


def test_admin_login_and_user_override():
    token = client.post("/admin/login", json={"email": "admin@dealdesk.local", "password": "correct-horse-battery"})
    assert token.status_code == 200
    auth = {"Authorization": f"Bearer {token.json()['access_token']}"}
    assert client.get("/admin/users", headers=auth).status_code == 200
    assert client.get("/admin/requests", headers=auth).status_code == 200
