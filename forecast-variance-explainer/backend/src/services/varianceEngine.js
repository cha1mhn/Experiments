/**
 * Forecast Variance Engine
 *
 * Takes two forecast snapshots — typically last Monday's and this Monday's —
 * and explains the move in the weighted forecast deal by deal.
 *
 * The whole thing rests on one identity. Weighted forecast for a period is
 *
 *   W = Σ amount × probability
 *
 * over the deals whose close date falls in that period. For a deal present in
 * both snapshots the change decomposes exactly:
 *
 *   a₁p₁ − a₀p₀ = (a₁−a₀)·p₀  +  a₀·(p₁−p₀)  +  (a₁−a₀)(p₁−p₀)
 *                  amount        probability      mix
 *
 * Deals that arrived contribute +a₁p₁, deals that left contribute −a₀p₀. Sum
 * every contribution and you get ΔW exactly, with no residual. `reconciles` on
 * the result asserts that, and the test suite holds it to a tenth of a penny.
 * A waterfall that does not tie out is worse than no waterfall, because a VP
 * will act on it.
 */

const CENT = 0.005;

/* Reasons, ordered by how much a reader cares when a deal has several. */
const REASON_RANK = [
  'won', 'lost', 'added', 'slipped_out', 'pulled_in', 'slipped_within',
  'advanced', 'regressed', 'grew', 'shrank', 'unchanged',
];

/* ---- normalising ---- */

/**
 * Accepts either the RevOps Forecasting Tool's /api/forecast payload or a bare
 * array of deals, and returns a flat, comparable shape.
 */
function normaliseSnapshot(input, { label } = {}) {
  if (!input) throw new Error('snapshot is required');

  const rawDeals = Array.isArray(input) ? input : input.deals;
  if (!Array.isArray(rawDeals)) {
    throw new Error('snapshot must be an array of deals or an object with a deals array');
  }

  const deals = rawDeals.map((d) => {
    /* Tolerate the forecasting tool's normalised shape and raw HubSpot alike. */
    const p = d.properties || {};
    const id = String(d.id ?? p.hs_object_id ?? '');
    if (!id) throw new Error('every deal needs an id');

    const amount = num(d.amount ?? p.amount);
    const probability = clamp01(num(
      d.stageProbability ?? d.probability ?? p.hs_deal_stage_probability,
    ));
    const closeDate = toDate(d.closeDate ?? p.closedate);

    return {
      id,
      name: d.name ?? p.dealname ?? `Deal ${id}`,
      amount,
      probability,
      weighted: amount * probability,
      stageName: d.stageName ?? d.stage ?? p.dealstage ?? null,
      closeDate,
      ownerId: d.ownerId ?? p.hubspot_owner_id ?? null,
      ownerName: d.ownerName ?? null,
      forecastCategory: (d.forecastCategory ?? p.hs_forecast_category ?? '').toLowerCase() || null,
      isWon: Boolean(d.isWon ?? (probability >= 1)),
      isLost: Boolean(d.isLost ?? (d.stageName || '').toLowerCase().includes('lost')),
    };
  });

  const seen = new Set();
  for (const d of deals) {
    if (seen.has(d.id)) throw new Error(`duplicate deal id in snapshot: ${d.id}`);
    seen.add(d.id);
  }

  return {
    label: label ?? input.label ?? null,
    takenAt: input.generatedAt ?? input.takenAt ?? null,
    period: input.period ?? null,
    deals,
  };
}

/* ---- period scoping ---- */

/**
 * Which period a variance is about. Pass explicit bounds, or a key like
 * "2026-Q1" or "2026-03", or nothing to compare every deal in either snapshot.
 */
function resolvePeriod(period) {
  if (!period) return null;
  if (period.start || period.end) {
    return { key: period.key ?? null, start: toDate(period.start), end: toDate(period.end) };
  }

  const key = String(period);
  const q = key.match(/^(\d{4})-Q([1-4])$/);
  if (q) {
    const year = +q[1], quarter = +q[2];
    return {
      key,
      start: new Date(Date.UTC(year, (quarter - 1) * 3, 1)),
      end: new Date(Date.UTC(year, quarter * 3, 1) - 1),
    };
  }

  const m = key.match(/^(\d{4})-(\d{2})$/);
  if (m) {
    const year = +m[1], month = +m[2];
    return {
      key,
      start: new Date(Date.UTC(year, month - 1, 1)),
      end: new Date(Date.UTC(year, month, 1) - 1),
    };
  }

  throw new Error(`unrecognised period: ${key}. Use YYYY-Qn, YYYY-MM, or {start, end}.`);
}

function inPeriod(deal, period) {
  if (!period) return true;
  if (!deal.closeDate) return false;
  if (period.start && deal.closeDate < period.start) return false;
  if (period.end && deal.closeDate > period.end) return false;
  return true;
}

/* ---- the comparison ---- */

/**
 * @param {object|Array} priorInput  last week's snapshot
 * @param {object|Array} currentInput this week's snapshot
 * @param {object} [options]
 * @param {string|object} [options.period] period the forecast is for
 * @param {number} [options.materialityPct] a deal below this share of the move
 *        is rolled into "other movement" in the narrative. Default 0.02.
 * @returns {object} the variance report
 */
function compareSnapshots(priorInput, currentInput, options = {}) {
  const { materialityPct = 0.02 } = options;
  const period = resolvePeriod(options.period);

  const prior = normaliseSnapshot(priorInput, { label: 'prior' });
  const current = normaliseSnapshot(currentInput, { label: 'current' });

  const priorById = new Map(prior.deals.map((d) => [d.id, d]));
  const currentById = new Map(current.deals.map((d) => [d.id, d]));

  const priorIn = prior.deals.filter((d) => inPeriod(d, period));
  const currentIn = current.deals.filter((d) => inPeriod(d, period));

  const priorTotal = sum(priorIn.map((d) => d.weighted));
  const currentTotal = sum(currentIn.map((d) => d.weighted));
  const delta = currentTotal - priorTotal;

  const movements = [];
  const ids = new Set([...priorById.keys(), ...currentById.keys()]);

  for (const id of ids) {
    const before = priorById.get(id) || null;
    const after = currentById.get(id) || null;
    const wasIn = before ? inPeriod(before, period) : false;
    const isIn = after ? inPeriod(after, period) : false;

    /* Outside the period at both ends: not part of this period's move. */
    if (!wasIn && !isIn) continue;

    movements.push(describeMovement({ before, after, wasIn, isIn, period }));
  }

  /* The identity holds on the exact values. Per-deal figures are rounded for
     display, and across many deals that rounding drifts by a few pence, so
     reconciliation is checked before rounding and the drift reported
     separately rather than quietly folded into the residual. */
  const contributed = sum(movements.map((m) => m.impactRaw));
  const residual = delta - contributed;
  const roundingDrift = contributed - sum(movements.map((m) => m.impact));
  for (const m of movements) delete m.impactRaw;

  /* Floating-point error grows with the size of the numbers involved. */
  const tolerance = Math.max(CENT, Math.abs(priorTotal) + Math.abs(currentTotal)) * 1e-9;

  movements.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));

  const threshold = Math.abs(delta) * materialityPct;
  const material = movements.filter((m) => Math.abs(m.impact) >= threshold && Math.abs(m.impact) > CENT);
  const immaterial = movements.filter((m) => !material.includes(m));

  return {
    period: period ? { key: period.key, start: iso(period.start), end: iso(period.end) } : null,
    priorTakenAt: prior.takenAt,
    currentTakenAt: current.takenAt,
    totals: {
      prior: round(priorTotal),
      current: round(currentTotal),
      delta: round(delta),
      deltaPct: priorTotal !== 0 ? round((delta / priorTotal) * 100, 2) : null,
      priorDealCount: priorIn.length,
      currentDealCount: currentIn.length,
    },
    byReason: rollUp(movements, 'reason'),
    byOwner: rollUp(movements, 'ownerKey'),
    movements,
    material,
    immaterialCount: immaterial.length,
    immaterialImpact: round(sum(immaterial.map((m) => m.impact))),
    reconciles: Math.abs(residual) <= tolerance,
    residual: round(residual, 6),
    roundingDrift: round(roundingDrift, 6),
  };
}

/**
 * One deal's contribution, and why. The amount/probability/mix split only
 * applies to a deal in the period at both ends; arrivals and departures move
 * their whole weighted value.
 */
function describeMovement({ before, after, wasIn, isIn, period }) {
  const deal = after || before;
  const base = {
    id: deal.id,
    name: deal.name,
    ownerId: deal.ownerId,
    ownerKey: deal.ownerName || deal.ownerId || 'unassigned',
    stageName: after?.stageName ?? before?.stageName ?? null,
  };

  /* Arrived in the period. */
  if (!wasIn && isIn) {
    const reason = !before ? 'added' : 'pulled_in';
    return {
      ...base,
      reason,
      reasons: [reason],
      impact: round(after.weighted),
      impactRaw: after.weighted,
      enteredPeriod: true,
      components: { amount: 0, probability: 0, mix: 0, entry: round(after.weighted), exit: 0 },
      before: before ? snap(before) : null,
      after: snap(after),
      detail: reason === 'added'
        ? 'new in the pipeline for this period'
        : `close date pulled in from ${iso(before.closeDate)} to ${iso(after.closeDate)}`,
    };
  }

  /* Left the period. */
  if (wasIn && !isIn) {
    let reason = 'slipped_out';
    let detail;
    if (!after) {
      reason = 'lost';
      detail = 'gone from the pipeline';
    } else if (after.isWon) {
      reason = 'won';
      detail = 'closed won';
    } else if (after.isLost) {
      reason = 'lost';
      detail = 'closed lost';
    } else {
      detail = `close date pushed from ${iso(before.closeDate)} to ${iso(after.closeDate)}`;
    }
    return {
      ...base,
      reason,
      reasons: [reason],
      impact: round(-before.weighted),
      impactRaw: -before.weighted,
      leftPeriod: true,
      components: { amount: 0, probability: 0, mix: 0, entry: 0, exit: round(-before.weighted) },
      before: snap(before),
      after: after ? snap(after) : null,
      detail,
    };
  }

  /* In the period at both ends — decompose. */
  const dA = after.amount - before.amount;
  const dP = after.probability - before.probability;
  const amountEffect = dA * before.probability;
  const probEffect = before.amount * dP;
  const mixEffect = dA * dP;
  const impact = amountEffect + probEffect + mixEffect;

  const reasons = [];
  if (after.isWon && !before.isWon) reasons.push('won');
  if (after.isLost && !before.isLost) reasons.push('lost');
  if (dP > 0 && !after.isWon) reasons.push('advanced');
  if (dP < 0 && !after.isLost) reasons.push('regressed');
  if (dA > 0) reasons.push('grew');
  if (dA < 0) reasons.push('shrank');
  if (datesDiffer(before.closeDate, after.closeDate)) {
    reasons.push(after.closeDate > before.closeDate ? 'slipped_within' : 'pulled_in');
  }
  if (!reasons.length) reasons.push('unchanged');

  reasons.sort((a, b) => REASON_RANK.indexOf(a) - REASON_RANK.indexOf(b));

  return {
    ...base,
    reason: reasons[0],
    reasons,
    impact: round(impact),
    impactRaw: impact,
    components: {
      amount: round(amountEffect),
      probability: round(probEffect),
      mix: round(mixEffect),
      entry: 0,
      exit: 0,
    },
    before: snap(before),
    after: snap(after),
    detail: changeDetail(before, after, reasons),
  };
}

function changeDetail(before, after, reasons) {
  const bits = [];
  if (before.stageName !== after.stageName && after.stageName) {
    bits.push(`${before.stageName || 'unknown'} to ${after.stageName}`);
  }
  if (before.probability !== after.probability) {
    bits.push(`probability ${pct(before.probability)} to ${pct(after.probability)}`);
  }
  if (before.amount !== after.amount) {
    bits.push(`amount ${Math.round(before.amount).toLocaleString('en-GB')} to ${Math.round(after.amount).toLocaleString('en-GB')}`);
  }
  if (datesDiffer(before.closeDate, after.closeDate)) {
    bits.push(`close date ${iso(before.closeDate)} to ${iso(after.closeDate)}`);
  }
  return bits.length ? bits.join(', ') : (reasons[0] === 'unchanged' ? 'no change' : '');
}

function rollUp(movements, key) {
  const out = {};
  for (const m of movements) {
    const k = m[key];
    if (!out[k]) out[k] = { key: k, impact: 0, count: 0, dealIds: [] };
    out[k].impact += m.impact;
    out[k].count += 1;
    out[k].dealIds.push(m.id);
  }
  return Object.values(out)
    .map((r) => ({ ...r, impact: round(r.impact) }))
    .sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
}

/* ---- small helpers ---- */

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const clamp01 = (n) => Math.min(1, Math.max(0, n));
const sum = (xs) => xs.reduce((s, x) => s + x, 0);
const round = (n, dp = 2) => { const f = 10 ** dp; return Math.round((n + Number.EPSILON) * f) / f; };
const pct = (p) => `${Math.round(p * 100)}%`;
const snap = (d) => ({
  amount: round(d.amount), probability: d.probability, weighted: round(d.weighted),
  stageName: d.stageName, closeDate: iso(d.closeDate), forecastCategory: d.forecastCategory,
});

function toDate(v) {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
function iso(d) { return d ? toDate(d).toISOString().slice(0, 10) : null; }
function datesDiffer(a, b) { return iso(a) !== iso(b); }

module.exports = { compareSnapshots, normaliseSnapshot, resolvePeriod, REASON_RANK };
