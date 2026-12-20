'use strict';

const { assessDecisionMaker } = require('./signals/decisionMaker');
const { assessNextMeeting } = require('./signals/nextMeeting');
const { assessCloseDateSupport } = require('./signals/closeDateSupport');
const { daysBetween, DAY } = require('./grade');
const { buildActions } = require('./actions');

/**
 * Deal health: a read of how the deal is behaving, not what its properties say.
 *
 * The six inspection questions ask "is there evidence this deal is real?".
 * Health asks the follow-on question a rep needs when they open the record:
 * "is it moving, who is moving it, and what do I do today?"
 *
 * Six dimensions, each 0-100, each with the evidence line behind it. A
 * dimension with nothing to measure is `unknown` and drops out of both the
 * numerator and the denominator, the same rule the inspection score follows.
 * "We cannot tell" is never silently scored as a fail.
 */

const WEIGHTS = { recency: 25, momentum: 15, response: 15, threading: 15, nextStep: 15, closeDate: 15 };
const TOUCH_TYPES = new Set(['email', 'call', 'meeting']);
const WINDOW_DAYS = 21; // momentum compares this window with the one before it
const RESPONSE_DAYS = 45;
const WEEKS = 10;

const BANDS = [
  { min: 75, key: 'healthy', label: 'Healthy' },
  { min: 55, key: 'watch', label: 'Watch' },
  { min: 35, key: 'at-risk', label: 'At risk' },
  { min: 0, key: 'critical', label: 'Critical' },
];

const status = (score) => (score == null ? 'unknown' : score >= 70 ? 'good' : score >= 40 ? 'warn' : 'bad');
const dim = (key, label, score, evidence, short) => ({
  key, label, weight: WEIGHTS[key], score, status: status(score), evidence, short: short || evidence,
});

function assessHealth(deal, config, now = new Date()) {
  const past = deal.activities.filter((a) => new Date(a.timestamp) <= now);
  const touches = past
    .filter((a) => TOUCH_TYPES.has(a.type))
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

  const dm = assessDecisionMaker(deal, config, now);
  const next = assessNextMeeting(deal, config, now);
  const close = assessCloseDateSupport(deal, config, now);

  const pulse = buildPulse(deal, config, now, touches, past, next, close);
  const dims = [
    recency(pulse),
    momentum(pulse, touches),
    response(touches, now),
    threading(deal, config, pulse, dm, past),
    nextStep(next),
    closeDate(close, deal),
  ];
  const byKey = Object.fromEntries(dims.map((d) => [d.key, d]));

  const open = !deal.isClosed;
  const score = open ? overall(dims) : null;
  const band = open ? bandFor(score) : { key: deal.isWon ? 'won' : 'lost', label: deal.isWon ? 'Won' : 'Lost' };

  const ctx = { deal, config, now, pulse, dims: byKey, dm, next, close, touches };
  return {
    dealId: deal.id,
    dealName: deal.name,
    generatedAt: now.toISOString(),
    stage: deal.stageLabel,
    owner: deal.ownerName,
    amount: deal.amount,
    currency: deal.currency,
    score,
    band: band.key,
    bandLabel: band.label,
    headline: headline(ctx, score, band),
    // Closed deals are not scored: "no next meeting" on a won deal is not a fault.
    dimensions: open ? dims : [],
    pulse,
    timeline: timeline(past, now),
    mix: mix(past),
    forecast: forecast(deal, score),
    actions: buildActions(ctx),
  };
}

// ── pulse ─────────────────────────────────────────────────────────────────

function buildPulse(deal, config, now, touches, past, next, close) {
  const lastTouch = touches[0];
  const lastBuyer = touches.find((a) => a.direction === 'inbound');
  const inWindow = (a, from, to) => {
    const t = new Date(a.timestamp).getTime();
    return t > now.getTime() - to * DAY && t <= now.getTime() - from * DAY;
  };
  const last = touches.filter((a) => inWindow(a, 0, WINDOW_DAYS)).length;
  const prev = touches.filter((a) => inWindow(a, WINDOW_DAYS, WINDOW_DAYS * 2)).length;

  const engaged = new Set();
  for (const a of past) {
    if (a.direction === 'internal') continue;
    for (const id of a.contactIds || []) engaged.add(String(id));
  }

  const tasks = deal.activities.filter((a) => a.type === 'task');
  const openTasks = tasks.filter((a) => a.status && a.status !== 'COMPLETED');
  const overdueTasks = openTasks.filter((a) => new Date(a.timestamp) < now);

  const futureMeeting = deal.activities
    .filter((a) => (a.type === 'meeting' || a.type === 'call') && new Date(a.timestamp) > now)
    .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))[0];

  const stageNorm = config.thresholds.stageAgeDays[deal.stage] ?? config.thresholds.stageAgeDays.default;

  return {
    lastTouchDaysAgo: lastTouch ? Math.max(0, daysBetween(lastTouch.timestamp, now)) : null,
    lastTouchType: lastTouch?.type || null,
    lastBuyerDaysAgo: lastBuyer ? Math.max(0, daysBetween(lastBuyer.timestamp, now)) : null,
    touchesLast: last,
    touchesPrev: prev,
    touchesTotal: touches.length,
    trend: touches.length === 0 ? 'none' : last === 0 && prev === 0 ? 'dormant' : last > prev ? 'rising' : last === prev ? 'steady' : 'falling',
    contactsEngaged: engaged.size,
    contactsKnown: deal.contacts.length,
    engagedNames: deal.contacts.filter((c) => engaged.has(String(c.id))).map((c) => c.name),
    daysInStage: deal.stageEnteredAt ? Math.max(0, daysBetween(deal.stageEnteredAt, now)) : null,
    stageNorm,
    daysToClose: deal.closeDate ? daysBetween(now, deal.closeDate) : null,
    nextMeeting: futureMeeting
      ? { date: futureMeeting.timestamp, subject: futureMeeting.subject, daysOut: daysBetween(now, futureMeeting.timestamp), type: futureMeeting.type }
      : null,
    openTasks: openTasks.length,
    overdueTasks: overdueTasks.length,
    overdueTaskSubjects: overdueTasks.map((t) => t.subject).filter(Boolean),
    closePushes: close.detail?.closeDatePushes ?? 0,
  };
}

// ── dimensions ────────────────────────────────────────────────────────────

function recency(p) {
  if (p.lastTouchDaysAgo == null) {
    return dim('recency', 'Recency', 0, 'No email, call or meeting has ever been logged on this deal.', 'Never contacted');
  }
  const d = p.lastTouchDaysAgo;
  const score = d <= 3 ? 100 : d <= 7 ? 85 : d <= 14 ? 60 : d <= 21 ? 40 : d <= 30 ? 22 : 5;
  const ago = d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
  return dim('recency', 'Recency', score, `Last ${p.lastTouchType} was ${ago}.`,
    d <= 7 ? 'Recently touched' : `Quiet for ${d} days`);
}

function momentum(p, touches) {
  if (touches.length === 0) return dim('momentum', 'Momentum', 0, 'Nothing to measure: no touches yet.', 'No activity');
  const { touchesLast: l, touchesPrev: v } = p;
  let score;
  let short;
  if (l === 0 && v === 0) { score = 5; short = `Dormant ${WINDOW_DAYS * 2}+ days`; }
  else if (l === 0) { score = 10; short = 'Activity stopped'; }
  else if (v === 0) { score = 80; short = 'Picking back up'; }
  else if (l / v >= 1) { score = 95; short = 'Gaining pace'; }
  else if (l / v >= 0.6) { score = 70; short = 'Holding pace'; }
  else { score = 45; short = 'Slowing'; }
  return dim('momentum', 'Momentum', score,
    `${l} touch${l === 1 ? '' : 'es'} in the last ${WINDOW_DAYS} days against ${v} in the ${WINDOW_DAYS} before.`, short);
}

function response(touches, now) {
  const recent = touches.filter((a) => new Date(a.timestamp).getTime() > now.getTime() - RESPONSE_DAYS * DAY
    && (a.type === 'email' || a.type === 'call'));
  const inbound = recent.filter((a) => a.direction === 'inbound').length;
  const outbound = recent.filter((a) => a.direction === 'outbound').length;
  if (inbound + outbound === 0) {
    return dim('response', 'Buyer response', null, `No emails or calls in the last ${RESPONSE_DAYS} days to judge.`, 'Not enough outreach to judge');
  }
  if (inbound === 0) {
    const score = outbound >= 2 ? 8 : 40;
    return dim('response', 'Buyer response', score,
      `${outbound} outbound email/call${outbound === 1 ? '' : 's'} in ${RESPONSE_DAYS} days and no reply logged.`,
      outbound >= 2 ? 'No buyer replies' : 'Too early to tell');
  }
  const ratio = inbound / (inbound + outbound);
  const score = ratio >= 0.4 ? 100 : ratio >= 0.2 ? 70 : 45;
  return dim('response', 'Buyer response', score,
    `${inbound} buyer repl${inbound === 1 ? 'y' : 'ies'} to ${outbound} outbound in ${RESPONSE_DAYS} days (${Math.round(ratio * 100)}% inbound).`,
    ratio >= 0.4 ? 'Buyer is engaging' : 'Replies are thin');
}

function threading(deal, config, p, dm, past) {
  const min = config.thresholds.minEngagedContacts;
  const e = p.contactsEngaged;
  const k = p.contactsKnown;
  let score;
  let evidence;
  let short;
  if (e >= min) {
    score = 100; evidence = `${e} buyer contacts have engaged${p.engagedNames.length ? `: ${p.engagedNames.slice(0, 3).join(', ')}` : ''}.`; short = 'Multi-threaded';
  } else if (e === 1) {
    score = 45; evidence = `Single-threaded: only ${p.engagedNames[0] || 'one contact'} has engaged.`; short = 'Single-threaded';
  } else if (k > 0) {
    score = 25; evidence = `${k} contact${k === 1 ? '' : 's'} on the deal, none has appeared in any logged activity.`; short = 'No buyer on any activity';
  } else {
    score = 10; evidence = 'No buyer contacts are associated with this deal.'; short = 'No buyer contacts';
  }
  if (dm.verdict === 'yes') { score = Math.max(score, 85); evidence += ' Decision-maker is involved.'; }
  else if (dm.verdict === 'no' && k > 0) { score = Math.min(score, 55); evidence += ' No decision-maker has engaged.'; }
  return dim('threading', 'Buyer coverage', score, evidence, short);
}

function nextStep(next) {
  const score = next.verdict === 'yes' ? 100 : next.verdict === 'partial' ? 55 : next.verdict === 'no' ? 5 : null;
  const short = next.verdict === 'yes' ? 'Next step booked' : next.verdict === 'partial' ? 'Next step is soft' : 'Nothing booked';
  return dim('nextStep', 'Next step', score, next.evidence, short);
}

function closeDate(close, deal) {
  const score = close.verdict === 'yes' ? 100 : close.verdict === 'partial' ? 50 : close.verdict === 'no' ? 10 : null;
  const short = close.verdict === 'yes' ? 'Close date holds up' : close.verdict === 'partial' ? 'Close date is shaky' : 'Close date unsupported';
  return dim('closeDate', 'Close-date confidence', score, close.evidence, short);
}

// ── roll-ups ──────────────────────────────────────────────────────────────

function overall(dims) {
  const scored = dims.filter((d) => d.score != null);
  if (scored.length === 0) return null;
  const w = scored.reduce((s, d) => s + d.weight, 0);
  return Math.round(scored.reduce((s, d) => s + d.score * d.weight, 0) / w);
}

function bandFor(score) {
  if (score == null) return { key: 'unknown', label: 'Not enough data' };
  return BANDS.find((b) => score >= b.min);
}

/** The single line a rep reads first. Names the biggest drag, not every fault. */
function headline(ctx, score, band) {
  const { deal, dims, pulse } = ctx;
  if (deal.isClosed) {
    return deal.isWon ? 'Closed won. Make it stick.' : 'Closed lost. Capture why, then set a re-engage date.';
  }
  if (score == null) return 'Not enough logged activity to judge this deal.';
  const drags = Object.values(dims)
    .filter((d) => d.score != null)
    .sort((a, b) => (100 - b.score) * b.weight - (100 - a.score) * a.weight);
  const worst = drags[0];
  if (band.key === 'healthy') return `On track. ${pulse.nextMeeting ? 'Next step is booked.' : 'Keep the rhythm.'}`;
  // Recency and momentum say the same thing in different words. Name one.
  const timeBased = new Set(['recency', 'momentum']);
  const second = drags.slice(1).find((d) => d.score < 70 && !(timeBased.has(worst.key) && timeBased.has(d.key)));
  return `${worst.short}. ${second ? `${second.short}.` : ''}`.trim();
}

/** What the CRM stage says versus what the behaviour says. */
function forecast(deal, score) {
  if (deal.isClosed || deal.stageProbability == null || score == null) return null;
  const adjusted = deal.stageProbability * (0.35 + 0.65 * (score / 100));
  const amount = deal.amount ?? 0;
  return {
    stageProbability: round2(deal.stageProbability),
    adjustedProbability: round2(adjusted),
    amount,
    expected: Math.round(amount * adjusted),
    atRisk: Math.round(amount * (deal.stageProbability - adjusted)),
  };
}

const round2 = (n) => Math.round(n * 100) / 100;

// ── chart data ────────────────────────────────────────────────────────────

/** Ten weekly buckets, oldest first. The chart draws in the order given. */
function timeline(past, now) {
  const buckets = [];
  for (let i = WEEKS - 1; i >= 0; i -= 1) {
    const end = now.getTime() - i * 7 * DAY;
    const start = end - 7 * DAY;
    const row = { weekStart: new Date(start).toISOString().slice(0, 10), label: shortDate(start), email: 0, call: 0, meeting: 0, note: 0, touches: 0, buyerReplies: 0 };
    for (const a of past) {
      const t = new Date(a.timestamp).getTime();
      if (t <= start || t > end) continue;
      if (a.type in row && a.type !== 'task') row[a.type] += 1;
      if (TOUCH_TYPES.has(a.type)) {
        row.touches += 1;
        if (a.direction === 'inbound') row.buyerReplies += 1;
      }
    }
    buckets.push(row);
  }
  return buckets;
}

function mix(past) {
  const counts = { email: 0, call: 0, meeting: 0, note: 0, task: 0 };
  for (const a of past) if (a.type in counts) counts[a.type] += 1;
  return Object.entries(counts).map(([type, count]) => ({ type, count }));
}

const shortDate = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

module.exports = { assessHealth, WEIGHTS, BANDS, bandFor };
