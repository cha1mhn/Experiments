# Forecast Variance Explainer

Your forecast moved £90k this week. A number on its own does not tell a VP
whether that is three deals advancing or one deal slipping and two being
invented. This takes two forecast snapshots — last Monday's and this
Monday's — and explains the difference deal by deal, in English.

Pairs with the [RevOps Forecasting Tool](../revops-forecasting-tool/): point it
at that tool's `/api/forecast` output and it works with no mapping.

```
Forecast for 2026-Q1 is up £90,600 (+15.49%), from £585,000 to £675,600.

Adding to it: new business added £119,600 across 2 deals, advanced a stage
£72,000 across 1 deal and closed won £19,000 across 1 deal. Taking off it:
slipped out of the period £72,000 across 1 deal, shrank in value £36,000
across 1 deal and lost £12,000 across 1 deal.

• Massive Dynamic (Priya Raman): +£110,000, new business added
• Northwind Traders (Priya Raman): +£72,000, advanced a stage — Proposal to
  Contract Sent, probability 60% to 90%
• Initech (Tom Byrne): −£72,000, slipped out of the period — close date
  pushed from 2026-03-05 to 2026-04-18
• Globex (Priya Raman): −£36,000, shrank in value — amount 420,000 to 300,000
• Soylent Corp (Dana Okafor): +£19,000, closed won
• 3 other moves: −£2,400 between them
```

## The one thing that matters

The breakdown reconciles. Weighted forecast is

```
W = Σ amount × probability
```

over the deals closing in the period, and for a deal in both snapshots the
change splits exactly:

```
a₁p₁ − a₀p₀ = (a₁−a₀)·p₀  +  a₀·(p₁−p₀)  +  (a₁−a₀)(p₁−p₀)
               amount          probability        mix
```

Deals that arrived contribute `+a₁p₁`, deals that left `−a₀p₀`. Every
contribution summed is the headline change, with no residual. The report
carries `reconciles`, the test suite holds it across randomised pipelines, and
the bullet list is built so that a reader who adds the bullets up lands on the
headline — anything not listed is named in a roll-up line.

A waterfall that does not tie out is worse than no waterfall, because someone
will act on it.

## Why a deal moved

| Reason | Meaning |
|---|---|
| `added` | New in the pipeline for this period |
| `won` / `lost` | Closed, either way |
| `slipped_out` | Close date pushed beyond the period |
| `slipped_within` | Pushed later, still in the period |
| `pulled_in` | Close date brought into the period |
| `advanced` / `regressed` | Stage probability up or down |
| `grew` / `shrank` | Amount up or down |

A deal often does several at once. All of them are recorded in `reasons`; the
one a reader cares about most becomes `reason`.

## Use it

### Command line

```bash
node backend/bin/variance.js explain examples/week-1.json examples/week-2.json --period 2026-Q1
```

```bash
node backend/bin/variance.js snapshot forecast.json --period 2026-Q1
```

```bash
node backend/bin/variance.js weekly --period 2026-Q1
```

`--json` gives the full report, `--claude` asks for the Claude rewrite,
`--currency` sets the currency.

### API

```bash
cd backend && npm install && npm start      # port 3002
cd frontend && npm install && npm run dev   # port 3003
```

| Endpoint | Does |
|---|---|
| `POST /api/variance/snapshots` | Store this week's forecast |
| `GET /api/variance/snapshots?period=` | Capture dates held |
| `GET /api/variance?period=&from=&to=` | Explain a change. No dates: the two most recent |
| `POST /api/variance/compare` | Compare two payloads, store nothing |
| `GET /health` | Health check |

Feed it straight from the forecasting tool:

```bash
curl -s localhost:3001/api/forecast?period=quarterly \
  | jq '{snapshot: ., period: "2026-Q1"}' \
  | curl -s -X POST localhost:3002/api/variance/snapshots \
      -H 'content-type: application/json' --data-binary @-
```

Run that on a cron each Monday morning and the variance is waiting by the time
anyone asks.

## The Claude layer

The narrative is deterministic by default: same report in, same words out, no
API key, no network, no chance of a model inventing a deal that does not exist.

Set `ANTHROPIC_API_KEY` and pass `explain=claude` and Claude rewrites that text
in a warmer register. It is given the figures and told to introduce none of its
own, and if the call fails for any reason the deterministic text stands. The
numbers in front of a VP always come from the engine.

## Snapshots

One JSON file per period per capture date, under `SNAPSHOT_DIR`:

```
data/snapshots/2026-Q1/2026-02-02.json
data/snapshots/2026-Q1/2026-02-09.json
```

Written to a temp file and renamed, so a crash mid-write cannot leave half a
snapshot. No database: a quarter of weekly forecasts is a few hundred
kilobytes, and a Monday morning note should not depend on a running Postgres.

## Input

Either the forecasting tool's `/api/forecast` payload, or a bare array of
deals, or raw HubSpot deal objects with `properties`. The normaliser takes all
three. A deal needs an `id`; a missing amount or probability is treated as
zero, never `NaN`. Duplicate ids are rejected rather than silently collapsed.

## Tests

```bash
cd backend && npm test
```

18 tests, no dependencies beyond Node's own runner. They cover the
reconciliation identity across randomised pipelines, the three-way
decomposition, every reason, period boundaries, malformed input, materiality
roll-up, and the bullets tying out to the headline.

## Layout

```
forecast-variance-explainer/
├── backend/
│   ├── bin/variance.js            CLI
│   ├── src/
│   │   ├── services/
│   │   │   ├── varianceEngine.js  the diff and the decomposition
│   │   │   ├── narrator.js        plain English, optional Claude rewrite
│   │   │   └── snapshotStore.js   weekly snapshots on disk
│   │   ├── routes/variance.js
│   │   └── index.js
│   └── tests/
├── frontend/                      Vite + React + Recharts
│   └── src/components/            Waterfall · Narrative · DealTable
└── examples/                      two weeks of sample forecast
```

## Licence

MIT
