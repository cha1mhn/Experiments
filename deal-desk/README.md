# Deal-Desk Approval Engine

A headless approval service that sits between a custom CPQ, Microsoft Teams and
HubSpot. Fixed rules in `policy.yaml` decide whether a quote needs approval; an
AI model never does. FastAPI on Vercel, Postgres on Supabase.

## Endpoints

| Endpoint | Auth header | Purpose |
|---|---|---|
| `POST /evaluate-quote` | `X-API-Key` | Hash the quote, apply rules, request approvals |
| `GET /quotes/{id}/status?hash=` | `X-API-Key` | Send gate: `can_send` |
| `POST /approve` | `X-Webhook-Secret` | One role's decision, from Teams or Zapier |
| `POST /admin/login` | none | Get an admin bearer token |
| `/admin/users`, `/admin/requests` | `Authorization: Bearer` | Manage approvers, view requests |
| `GET /health` | none | Database reachable |
| `GET /docs` | none | Interactive API docs |

## Deploy

1. **Database.** Run `schema.sql` in Supabase with your own password for
   `deal_desk_app`.
2. **Vercel.** Create a project with root directory `deal-desk`.
3. **Environment variables.** See `.env.example`. `DATABASE_URL` is the
   Supabase *Transaction pooler* string (port 6543), with the user changed to
   `deal_desk_app.<project-ref>`.
4. Deploy, then open `/health`. It returns `{"ok": true}`.

## Teams or Zapier

Set `APPROVAL_WEBHOOK_URL` to a Teams Workflows or Zapier Catch Hook URL. It
receives `request_id`, `quote_id`, `deal_id`, `blended_discount_pct`,
`payment_terms`, `required_approvers` and `approver_emails`.

The flow posts one card per role, then calls `POST /approve` with
`request_id`, `role`, `decision` (`approved` or `rejected`) and `approver_id`.
`approver_id` must be the email of the person who clicked, and it must match
the email assigned to that role.

## HubSpot (optional)

Add deal properties `deal_desk_status`, `deal_desk_payload_hash` and
`deal_desk_required_roles` (all single-line text). Set `HUBSPOT_ACCESS_TOKEN`
to a private app token with deal read and write scopes.

## MCP bridge

```bash
pip install mcp httpx
```

```bash
claude mcp add deal-desk -e DEAL_DESK_URL=https://YOUR-APP.vercel.app -e DEAL_DESK_API_KEY=YOUR_KEY -- python /abs/path/to/mcp_bridge.py
```

## Tests

```bash
pip install -r requirements.txt pytest
```

```bash
DATABASE_URL=postgresql://... python -m pytest
```

The API tests write rows, so point them at a throwaway database.
