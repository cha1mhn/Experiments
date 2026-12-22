"""Outbound calls. Each returns a short status string and never raises,
so a Teams or HubSpot outage cannot lose an approval decision."""

import logging
import os

import httpx

log = logging.getLogger("dealdesk")


def dispatch_approval(payload: dict) -> str:
    url = os.environ.get("APPROVAL_WEBHOOK_URL", "").strip()
    if not url:
        return "not_configured"
    try:
        httpx.post(url, json=payload, timeout=8.0).raise_for_status()
        return "sent"
    except httpx.HTTPError as exc:
        # The URL carries its own credential, so log only the error type.
        log.error("Approval webhook failed: %s", type(exc).__name__)
        return "failed"


def sync_hubspot_deal(deal_id: str, status: str, payload_hash: str, roles: list[str]) -> str:
    token = os.environ.get("HUBSPOT_ACCESS_TOKEN", "").strip()
    if not token:
        return "not_configured"
    try:
        httpx.patch(
            f"https://api.hubapi.com/crm/v3/objects/deals/{deal_id}",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "properties": {
                    "deal_desk_status": status,
                    "deal_desk_payload_hash": payload_hash,
                    "deal_desk_required_roles": ",".join(roles),
                }
            },
            timeout=8.0,
        ).raise_for_status()
        return "synced"
    except httpx.HTTPError as exc:
        log.error("HubSpot sync failed for deal %s: %s", deal_id, exc)
        return "failed"
