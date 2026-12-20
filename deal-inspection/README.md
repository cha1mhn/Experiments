# Deal Inspection

Establishes whether a sales pipeline represents genuine buying intent, deal by
deal, from evidence already in the CRM.

It asks the six questions a head of revenue operations asks in a pipeline
review — and, where the CRM cannot honestly answer one, says so instead of
scoring it anyway.

```
Deal inspection — 5 deals, $592,000 of pipeline

DEAL                              OWNER          AMOUNT  CLOSE       SCORE  1 2 3 4 5 6
───────────────────────────────────────────────────────────────────────────────────────
Cobalt Industries — renewal upl…  Tom Reyes    $260,000  2026-12-28  0/3    · ○ · · ○ ○
Vessel Co — new business          Dana Okafor   $15,000  2027-01-13  0/3    · ○ · · ○ ○
Halcyon Data — expansion          Tom Reyes     $95,000  2027-01-09  0.5/3  · ◐ · · ○ ○
Pallas Group — pilot              Dana Okafor   $42,000  2026-12-31  1.5/3  · ○ · · ● ◐
Northwind — platform rollout      Dana Okafor  $180,000  2027-01-06  3/3    · ● · · ● ●

  $412,000 across 4 deals needs a conversation.
  $180,000 of pipeline survived inspection.
```

## Try it in thirty seconds

No CRM, no token, no API key:

```bash
cd deal-inspection/backend && npm install && npm run demo
```

That runs the engine over five fictional deals in `examples/`. When you want
the real thing, point it at HubSpot — see [Connecting a CRM](#connecting-a-crm).

## The six questions, and where the answer honestly comes from

This is the whole design, so it is worth being blunt about it.

| # | Question | Answerable from the CRM? |
|---|---|---|
| 1 | Is there a confirmed business problem? | **No.** Lives in call notes and emails. |
| 2 | Is the decision-maker involved? | **Yes** — associated contacts, titles, who actually attended. |
| 3 | Has the buyer agreed to the proposed solution? | **No.** A proposal sent is not a proposal accepted. |
| 4 | Is there a documented decision process? | **No.** No CRM stores this natively. |
| 5 | Is there a confirmed next meeting? | **Yes** — a future-dated meeting with a buyer on it. |
| 6 | Is the expected close date supported by buyer activity? | **Yes**, and it is the strongest signal of the six. |

Three questions are hard evidence. Three are assertions. A tool that scores all
six the same way is a checklist wearing a score, and people stop trusting it
the first time it marks a dead deal as healthy.

So this one splits them:

- **Questions 2, 5 and 6** are computed from native CRM records. They work on
  the day you clone this, with no custom properties and no setup.
- **Questions 1, 3 and 4** are answered by reading what was actually said in
  the logged conversation, if you supply an `ANTHROPIC_API_KEY`. Every verdict
  carries the quote it came from and the id of the engagement it was taken
  from, and **the quote is checked against the source text verbatim** — if it
  is not found, the verdict is discarded rather than shown. Without a key,
  these three are marked *ask the AE* and left out of the score.

### Unknown is not a fail

A question that could not be answered is excluded from both halves of the
score, and the denominator is printed: `3 of 3 assessed`, not `3 of 6`.
"We cannot tell" and "the evidence says no" are different facts about a deal,
and conflating them is how a tool teaches people to ignore it.

## What you get out

**A ranked table** — worst first, largest first within a tie, because that is
the order a VP wants to spend fifteen minutes in.

**The per-deal detail** — the evidence line is the product; the score is just
the packaging:

```
$ inspect deal 1002

Halcyon Data — expansion  $95,000 · Decision Maker Bought-In · closes 2027-01-09 · Tom Reyes
  score 0.5 of 3 assessed · 3 not assessed

  ◐ 2. Is the decision-maker involved?
     Elena Brandt (VP Engineering) on the 2026-11-23 call, 26 days ago. Single-threaded:
     1 buyer contact engaged.
  ○ 5. Is there a confirmed next meeting?
     Nothing scheduled with the buyer.
  ○ 6. Is the expected close date supported by buyer activity?
     Last buyer-involved activity was the 2026-11-23 call, 26 days ago — past the 14-day
     bar. Close date has been pushed out 2 times, 61 days in total. 52 days in "Decision
     Maker Bought-In" against a 45-day norm.
```

**A markdown review pack** (`--markdown review.md`) — only the flagged deals,
each with its evidence and the question to put to the AE. Deliberately not a
full pipeline dump: a list everyone scrolls past is the same as no list.

**JSON** (`--json out.json`) — the whole thing, for whatever you pipe it into.

## Connecting a CRM

### HubSpot

1. In HubSpot: **Settings → Integrations → Private Apps → Create**.
2. Grant **read** scopes only — `crm.objects.deals.read`,
   `crm.objects.contacts.read`, `crm.objects.owners.read`,
   `crm.pipelines.read`, `sales-email-read`.
3. Copy `backend/.env.example` to `backend/.env` and paste the token in.

```bash
cd backend
cp .env.example .env     # add HUBSPOT_ACCESS_TOKEN
npm run inspect -- run
```

It reads native properties only. No property has to be created before this
runs — which is the difference between a tool people try and a tool people
mean to try.

**This tool never writes to your CRM.** There is no write path in the code.
You can point it at a production portal on the first run and the worst case is
a wrong opinion in your terminal.

A portal without Sales Hub has no calls or meetings API. The adapter notices,
skips what it cannot read, and the signals that depended on it report
`unknown` — it does not fail, and it does not guess.

### Another CRM

Write one file. The engine never sees a HubSpot field name: adapters convert
whatever the CRM has into the canonical shape in
[`backend/src/adapters/schema.js`](backend/src/adapters/schema.js), and the
engine reads only that.

An adapter needs one method:

```js
class MyCrmAdapter {
  async fetchDeals(materiality, now) {
    return [/* canonical deals */];
  }
}
```

[`backend/src/adapters/file.js`](backend/src/adapters/file.js) is the smallest
possible example to work back from. Register it in
[`backend/src/adapters/index.js`](backend/src/adapters/index.js) and it is
available as `--adapter mycrm`. Deals, stages, amounts, close dates, owners,
contacts and activities exist in every CRM, so the three evidenced questions
port without change.

## Configuration

Every threshold is in
[`backend/src/config.js`](backend/src/config.js) with the reasoning written
next to it. Override any of them by copying
`deal-inspection.config.example.json` to `deal-inspection.config.json`.

**The shipped defaults are not tuned to your business.** They are what a head
of RevOps would argue for on day one, and they are all wrong by some margin
until someone compares them against closed-won history. The ones most worth
changing first:

| Setting | Default | Change it when |
|---|---|---|
| `thresholds.buyerActivityStaleDays` | 14 | Your cycle is much longer or shorter than a quarter. |
| `thresholds.stageAgeDays` | 45 everywhere | You know your real per-stage norms — this is the single biggest accuracy win available. |
| `thresholds.minEngagedContacts` | 2 | You sell single-threaded by design (SMB, PLG). |
| `decisionMaker.minTier` | `leader` | A director cannot sign in your motion — raise it to `vp`. |
| `review.flagAtOrBelowRatio` | 0.67 | Too much or too little is being flagged to act on. |

## Commands

```bash
inspect run                                  # this quarter's open deals
inspect run --min-amount 50000 --no-ai       # only big deals, evidenced signals only
inspect run --markdown review.md --quiet     # just write the review pack
inspect run --json out.json                  # full result as JSON
inspect deal 12345                           # one deal, in full
inspect questions                            # what the six questions are
inspect run --file ../examples/deals.json --scope open   # no CRM needed
```

| Flag | |
|---|---|
| `--adapter hubspot\|file` | source of deals (default `hubspot`) |
| `--file PATH` | deals in the canonical shape |
| `--config PATH` | config file |
| `--scope` | `open-this-quarter` (default), `open`, `all` |
| `--min-amount N` | only deals at or above `N` |
| `--no-ai` | evidenced signals only, no model calls |
| `--json [PATH]` | full result as JSON (stdout with no path) |
| `--markdown PATH` | write the review pack |
| `--quiet` | suppress the table |

## Running costs

The language read is called **only where it changes the answer**: a deal that
already passes all three evidenced questions is not sent to the model. On a
200-deal pipeline where a third look shaky, that is a few cents a run rather
than a few dollars. Set `ai.alwaysAboveAmount` to always read your largest
deals regardless, or `--no-ai` to spend nothing.

## The CRM card

Optional, and it needs somewhere to host the backend. The CLI is the product;
the card is the same engine on the deal record for the AE who has to answer
the questions.

```bash
cd backend && npm start          # serves /api/card/deal
```

Point `hubspot/crm-card.json` at your deployed URL and install the app from
`hubspot/app-manifest.json`. The card is read-only — it shows the six
questions and their evidence, and writes nothing back, so nobody is quietly
graded into a field their manager filters on.

| Endpoint | |
|---|---|
| `GET /api/card/deal?associatedObjectId=123` | one deal, as a HubSpot card payload |
| `GET /api/inspection/pipeline` | the whole inspected pipeline as JSON |
| `GET /api/inspection/pipeline?format=markdown` | the review pack |
| `GET /api/inspection/questions` | the six questions and their sources |
| `GET /api/card/health?dealId=123` | deal health, chart data and next best actions (see below) |

## The deal health card

The inspection card above can only show property rows. The health card
([`hubspot-card/`](./hubspot-card/)) is a React UI extension that charts how
the deal is *behaving* and tells the rep what to do next.

For one deal it returns, and draws:

- **A 0-100 health score** from six dimensions: recency, momentum, buyer
  response, buyer coverage, next step, close-date confidence. Each carries the
  evidence line behind it. A dimension with nothing to measure is `unknown` and
  leaves the score rather than counting as a fail.
- **CRM says vs behaviour says**: the stage probability next to a
  health-adjusted one, with expected value and value at risk.
- **Up to four next best actions**, ranked now / this week / soon, each with the
  fault it answers and, where useful, an email draft or call talk track. Plain
  rules, no model call, so the same deal gives the same answer twice. Rules
  live in `backend/src/engine/actions.js`.
- **Ten weeks of momentum**: stacked activity by type with buyer replies
  overlaid.

```bash
node examples/generate-health.js                                   # six sample deals
cd backend && DEAL_HEALTH_FILE=../examples/health-deals.json npm start
node ../hubspot-card/preview/build.js                               # static layout preview
```

Open `hubspot-card/preview/preview.html` to see all six. The card itself is
written but has **not yet been uploaded to a HubSpot portal**: see
[`hubspot-card/README.md`](./hubspot-card/README.md) for what to verify first.

## Using it

Deal inspection is a meeting, not a report. What the tool is for is making the
fifteen minutes spent on it land on the right deals.

1. Run it before the pipeline review, not during.
2. Take the flagged list, not the full table. Deals failing two or more
   questions are the agenda.
3. Read the evidence line out loud. "No decision-maker-level contact on the
   deal; titles present: Procurement Manager" is a conversation. "Scored 2 of
   6" is an argument.
4. The AE's answer goes in the CRM, not in this tool. If a question is
   genuinely answered and the system cannot see it, that is a data problem
   worth fixing — it is the thing that makes next month's run better.
5. After a quarter, compare win rates by score. You will find one or two
   questions carry most of the predictive weight for your business, and the
   thresholds in the config are what you tune with it.

## Tests

```bash
cd backend && npm test
```

50 tests, no network. The ones worth reading first are in
`tests/judge.test.js`: they are what stops a language model's confident
invention from reaching a forecast review.

## What this does not do

- **It does not write to your CRM.** No score field, no tasks, no stage
  changes.
- **It does not replace the conversation.** It decides which deals get one.
- **It does not know your business.** Every threshold is a guess until you
  calibrate it against your own closed-won history.
- **It cannot read what was never logged.** A deal whose discovery call lives
  only in the AE's head will score badly and may be fine. That is a reporting
  gap, not a scoring error, and the output says `unknown` rather than
  pretending otherwise.
