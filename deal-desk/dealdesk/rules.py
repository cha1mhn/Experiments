"""Deterministic quote hashing and rule evaluation. No I/O except loading policy."""

import hashlib
import json
from pathlib import Path

import yaml
from pydantic import BaseModel, Field

OPERATORS = {
    "gte": lambda value, target: value >= target,
    "in": lambda value, target: value in target,
    "intersects": lambda value, target: bool(set(value) & set(target)),
}


class LineItem(BaseModel):
    sku: str
    qty: int = Field(gt=0)
    list_price: float = Field(gt=0, allow_inf_nan=False)
    net_price: float = Field(ge=0, allow_inf_nan=False)


class QuotePayload(BaseModel):
    quote_id: str = Field(min_length=1, max_length=100)
    deal_id: str = Field(pattern=r"^\d{1,20}$")  # HubSpot record ID
    segment: str
    payment_terms: str
    blended_discount_pct: float = Field(ge=0, le=100)
    non_standard_clauses: list[str] = []
    line_items: list[LineItem] = Field(min_length=1)
    currency: str | None = None
    term_months: int | None = None
    billing_frequency: str | None = None


def load_policy(path: Path) -> dict:
    """Load and validate. A malformed rule must fail loudly, never auto-approve."""
    policy = yaml.safe_load(path.read_text())
    fields = set(QuotePayload.model_fields)
    for rule in policy["rules"]:
        when = rule["when"]
        if set(when) not in ({"all"}, {"any"}):
            raise ValueError(f"Rule {rule['id']}: use exactly one of all/any")
        conditions = next(iter(when.values()))
        if not conditions or not rule["require_approvers"]:
            raise ValueError(f"Rule {rule['id']}: empty conditions or approvers")
        for cond in conditions:
            ops = set(cond) - {"field"}
            if cond.get("field") not in fields or len(ops) != 1 or not ops <= set(OPERATORS):
                raise ValueError(f"Rule {rule['id']}: bad condition {cond}")
    return policy


def hash_quote(quote: QuotePayload) -> str:
    data = quote.model_dump()
    data["line_items"] = sorted(data["line_items"], key=lambda i: json.dumps(i, sort_keys=True))
    data["non_standard_clauses"] = sorted(data["non_standard_clauses"])
    canonical = json.dumps(data, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode()).hexdigest()


def effective_discount(quote: QuotePayload) -> float:
    """The larger of the stated discount and the one the line items imply."""
    list_total = sum(i.qty * i.list_price for i in quote.line_items)
    net_total = sum(i.qty * i.net_price for i in quote.line_items)
    implied = round((1 - net_total / list_total) * 100, 4)
    return max(quote.blended_discount_pct, implied)


def required_roles(quote: QuotePayload, policy: dict) -> list[str]:
    data = quote.model_dump()
    data["blended_discount_pct"] = effective_discount(quote)
    roles: set[str] = set()
    for rule in policy["rules"]:
        mode, conditions = next(iter(rule["when"].items()))
        results = []
        for cond in conditions:
            op = next(k for k in cond if k != "field")
            value = data[cond["field"]]
            results.append(value is not None and OPERATORS[op](value, cond[op]))
        if (all if mode == "all" else any)(results):
            roles.update(rule["require_approvers"])
    return sorted(roles)
