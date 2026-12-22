from pathlib import Path

import pytest

from dealdesk import rules

POLICY = rules.load_policy(Path(__file__).parent.parent / "policy.yaml")


def quote(**changes):
    data = {
        "quote_id": "Q-4091", "deal_id": "123", "segment": "mid_market",
        "payment_terms": "net_60", "blended_discount_pct": 18.5,
        "non_standard_clauses": ["custom_indemnity"],
        "line_items": [{"sku": "CORE-SEAT", "qty": 120, "list_price": 1500, "net_price": 1222.5}],
    }
    return rules.QuotePayload(**(data | changes))


def test_stacked_exception_needs_both_roles():
    assert rules.required_roles(quote(), POLICY) == ["finance_controller", "legal_counsel"]


def test_discount_alone_auto_approves():
    assert rules.required_roles(quote(payment_terms="net_30", non_standard_clauses=[]), POLICY) == []


def test_understated_discount_is_caught():
    q = quote(blended_discount_pct=0, non_standard_clauses=[])
    assert rules.required_roles(q, POLICY) == ["finance_controller"]


def test_hash_ignores_order_but_not_quantity():
    a = {"sku": "A", "qty": 1, "list_price": 10, "net_price": 10}
    b = {"sku": "B", "qty": 2, "list_price": 10, "net_price": 10}
    assert rules.hash_quote(quote(line_items=[a, b])) == rules.hash_quote(quote(line_items=[b, a]))
    assert rules.hash_quote(quote(line_items=[a])) != rules.hash_quote(quote(line_items=[a | {"qty": 2}]))


def test_unknown_operator_fails_closed(tmp_path):
    bad = tmp_path / "p.yaml"
    bad.write_text("policy_version: x\nrules:\n- id: r\n  when:\n    all:\n    - {field: segment, eq: a}\n  require_approvers: [x]\n")
    with pytest.raises(ValueError):
        rules.load_policy(bad)
