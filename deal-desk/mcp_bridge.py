"""Local MCP server that lets an AI client call the deployed engine.

Needs: pip install mcp httpx
Env:   DEAL_DESK_URL, DEAL_DESK_API_KEY
"""

import os

import httpx
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("deal-desk-policy")


def _client() -> httpx.Client:
    return httpx.Client(
        base_url=os.environ["DEAL_DESK_URL"],
        headers={"X-API-Key": os.environ["DEAL_DESK_API_KEY"]},
        timeout=30.0,
    )


@mcp.tool()
def evaluate_quote_policy(
    quote_id: str,
    deal_id: str,
    segment: str,
    payment_terms: str,
    blended_discount_pct: float,
    line_items: list[dict],
    non_standard_clauses: list[str] | None = None,
) -> dict:
    """Evaluate a quote against company approval policy and request approvals."""
    with _client() as client:
        return client.post("/evaluate-quote", json={
            "quote_id": quote_id,
            "deal_id": deal_id,
            "segment": segment,
            "payment_terms": payment_terms,
            "blended_discount_pct": blended_discount_pct,
            "line_items": line_items,
            "non_standard_clauses": non_standard_clauses or [],
        }).json()


@mcp.tool()
def check_quote_send_gate(quote_id: str, payload_hash: str) -> dict:
    """Check whether a quote hash is approved to send."""
    with _client() as client:
        return client.get(f"/quotes/{quote_id}/status", params={"hash": payload_hash}).json()


if __name__ == "__main__":
    mcp.run()
