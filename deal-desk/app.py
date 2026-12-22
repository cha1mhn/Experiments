"""Headless deal-desk approval engine."""

import uuid
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Query
from psycopg.types.json import Jsonb
from pydantic import BaseModel

from dealdesk import auth, integrations, rules
from dealdesk.db import connect

app = FastAPI(title="Headless Deal-Desk Engine")
app.include_router(auth.router)
POLICY = rules.load_policy(Path(__file__).parent / "policy.yaml")


class DecisionPayload(BaseModel):
    request_id: uuid.UUID
    role: str
    approver_id: str
    decision: Literal["approved", "rejected"]
    note: str | None = None


@app.get("/")
def index():
    return {"service": "deal-desk", "policy_version": POLICY["policy_version"], "docs": "/docs"}


@app.get("/health")
def health():
    with connect() as conn:
        conn.execute("select 1 from deal_desk.approval_requests limit 1")
    return {"ok": True}


@app.post("/evaluate-quote", dependencies=[Depends(auth.require_api_key)])
def evaluate(quote: rules.QuotePayload):
    digest = rules.hash_quote(quote)
    version = POLICY["policy_version"]
    with connect() as conn:
        # Serialise evaluations of one quote so two calls cannot both insert.
        conn.execute("select pg_advisory_xact_lock(hashtext(%s))", (quote.quote_id,))
        row = conn.execute(
            "select id, status, roles from deal_desk.approval_requests "
            "where quote_id = %s and payload_hash = %s and policy_version = %s "
            "and status <> 'superseded' order by seq desc limit 1",
            (quote.quote_id, digest, version),
        ).fetchone()
        if row:
            return {
                "request_id": str(row["id"]),
                "status": row["status"],
                "payload_hash": digest,
                "required_approvers": row["roles"],
            }
        roles = rules.required_roles(quote, POLICY)
        status = "pending" if roles else "auto_approved"
        request_id = uuid.uuid4()
        # Any earlier version of this quote stops being sendable.
        conn.execute(
            "update deal_desk.approval_requests set status = 'superseded' "
            "where quote_id = %s and status <> 'superseded'",
            (quote.quote_id,),
        )
        conn.execute(
            "insert into deal_desk.approval_requests "
            "(id, quote_id, deal_id, payload_hash, policy_version, status, roles, snapshot) "
            "values (%s, %s, %s, %s, %s, %s, %s, %s)",
            (request_id, quote.quote_id, quote.deal_id, digest, version, status,
             Jsonb(roles), Jsonb(quote.model_dump())),
        )
        emails = auth.role_emails(conn, POLICY.get("role_emails", {})) if roles else {}

    hubspot = integrations.sync_hubspot_deal(quote.deal_id, status, digest, roles)
    teams = "not_needed"
    if roles:
        teams = integrations.dispatch_approval({
            "request_id": str(request_id),
            "quote_id": quote.quote_id,
            "deal_id": quote.deal_id,
            "blended_discount_pct": rules.effective_discount(quote),
            "payment_terms": quote.payment_terms,
            "required_approvers": roles,
            "approver_emails": {r: emails.get(r, "") for r in roles},
        })
    return {
        "request_id": str(request_id),
        "status": status,
        "payload_hash": digest,
        "required_approvers": roles,
        "notifications": {"teams": teams, "hubspot": hubspot},
    }


@app.post("/approve", dependencies=[Depends(auth.require_webhook_secret)])
def approve(d: DecisionPayload):
    with connect() as conn:
        # Row lock: parallel Finance and Legal clicks are applied one at a time.
        req = conn.execute(
            "select * from deal_desk.approval_requests where id = %s for update",
            (d.request_id,),
        ).fetchone()
        if not req or req["status"] != "pending":
            raise HTTPException(409, "Request is missing or no longer pending")
        if d.role not in req["roles"]:
            raise HTTPException(400, "Role not required for this request")
        expected = auth.role_emails(conn, POLICY.get("role_emails", {})).get(d.role, "")
        if d.approver_id.strip().lower() != expected.lower():
            raise HTTPException(403, "Approver is not assigned to this role")
        inserted = conn.execute(
            "insert into deal_desk.approval_decisions (request_id, role, approver_id, decision, note) "
            "values (%s, %s, %s, %s, %s) on conflict do nothing returning role",
            (d.request_id, d.role, d.approver_id, d.decision, d.note),
        ).fetchone()
        if not inserted:
            raise HTTPException(409, "This role has already decided")
        done = {
            r["role"]: r["decision"]
            for r in conn.execute(
                "select role, decision from deal_desk.approval_decisions where request_id = %s",
                (d.request_id,),
            ).fetchall()
        }
        if "rejected" in done.values():
            status = "rejected"
        elif set(req["roles"]) <= set(done):
            status = "approved"
        else:
            status = "pending"
        conn.execute(
            "update deal_desk.approval_requests set status = %s where id = %s",
            (status, d.request_id),
        )
    hubspot = integrations.sync_hubspot_deal(req["deal_id"], status, req["payload_hash"], req["roles"])
    return {"request_id": str(d.request_id), "status": status, "decisions": done,
            "notifications": {"hubspot": hubspot}}


@app.get("/quotes/{quote_id}/status", dependencies=[Depends(auth.require_api_key)])
def quote_status(quote_id: str, hash: str = Query(...)):
    with connect() as conn:
        row = conn.execute(
            "select id, status, policy_version from deal_desk.approval_requests "
            "where quote_id = %s and payload_hash = %s order by seq desc limit 1",
            (quote_id, hash),
        ).fetchone()
    if not row:
        return {"can_send": False, "status": "not_evaluated"}
    return {
        "can_send": row["status"] in ("approved", "auto_approved"),
        "request_id": str(row["id"]),
        "status": row["status"],
        "policy_version": row["policy_version"],
    }
