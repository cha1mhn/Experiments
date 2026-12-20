# Deal health card

A HubSpot UI-extension card (React) that renders `GET /api/card/health` from
the deal-inspection backend: a health score, a CRM-vs-behaviour forecast gap,
the six drivers behind the score, ten weeks of momentum charts, and up to four
auto-populated next best actions with email drafts and talk tracks.

All scoring and every action rule lives in `../backend/src/engine/health.js`
and `actions.js`, with tests. This folder only lays the result out.

## Status: written, not yet run inside HubSpot

The backend is tested. This card has **not** been uploaded to a portal, and
the component props were written from HubSpot's public docs summaries, not
checked against the installed SDK. Before trusting it, verify on first upload:

| Assumption | Where | If wrong |
|---|---|---|
| `objectTypes: ["deals"]` and `location: "crm.record.tab"` | `deal-health-hsmeta.json` | `hs project upload` will say so. |
| `platformVersion: "2025.2"` | `hsproject.json` | Use the version `hs project create` writes. |
| Chart `axes.y.options.groupFieldByColor` / `stacking` | `Momentum()` | Chart props are the likeliest to differ; check the BarChart and LineChart pages. |
| `Tile compact`, `StatisticsTrend`, `ErrorState`, `ProgressBar variant` values | throughout | Swap for the nearest component the SDK exports. |
| `hubspot.fetch` returns a `Response`-like object | `DealHealth()` | Adjust the `.json()` handling. |

## Run it

```bash
# 1. Backend, no HubSpot token needed (serves the same shape from a file):
cd deal-inspection && node examples/generate-health.js
cd backend && DEAL_HEALTH_FILE=../examples/health-deals.json npm start
curl 'localhost:3002/api/card/health?dealId=383328711378'

# 2. Card (needs the HubSpot CLI, signed in to your portal):
npm install -g @hubspot/cli && hs account auth
cd deal-inspection/hubspot-card
hs project dev      # local dev against your portal
hs project upload   # then add the card via Customize on the deal record
```

For the real portal, drop `DEAL_HEALTH_FILE`, set `HUBSPOT_ACCESS_TOKEN`,
deploy the backend somewhere HTTPS, and put that URL in `DealHealth.jsx` and
`app-hsmeta.json`.
