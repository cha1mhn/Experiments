'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const { DEFAULTS } = require('../src/config');
const { normalizeDeal } = require('../src/adapters/schema');
const { assessHealth, bandFor } = require('../src/engine/health');
const { buildActions, MAX_ACTIONS } = require('../src/engine/actions');

const NOW = new Date('2026-12-20T12:00:00Z');
const DAY = 86400000;
const at = (d) => new Date(NOW.getTime() + d * DAY).toISOString();
const cfg = () => JSON.parse(JSON.stringify(DEFAULTS));

const deal = (over = {}) => normalizeDeal({
  id: 'd1', name: 'Acme – Plan', stage: 'presentationscheduled', stageLabel: 'Presentation Scheduled',
  stageOrder: 2, stageProbability: 0.6, createdAt: at(-60), closeDate: at(30), stageEnteredAt: at(-5),
  ownerName: 'Dev Patel', ...over,
});
const contact = (id, jobTitle = 'Manager') => ({ id, name: `Person ${id}`, email: `${id}@acme.test`, jobTitle, isPrimary: id === 'c1' });
const act = (type, daysAgo, direction, over = {}) => ({
  id: `a${Math.random()}`, type, timestamp: at(-daysAgo), direction, subject: type, body: null, contactIds: [], ownerId: null, ...over,
});
const dim = (h, key) => h.dimensions.find((d) => d.key === key);

test('a deal with no activity scores recency 0 and is critical, not unknown', () => {
  const h = assessHealth(deal(), cfg(), NOW);
  assert.equal(dim(h, 'recency').score, 0);
  assert.equal(h.band, 'critical');
});

test('recency steps down with age', () => {
  const score = (d) => dim(assessHealth(deal({ activities: [act('email', d, 'outbound')] }), cfg(), NOW), 'recency').score;
  assert.ok(score(1) > score(6));
  assert.ok(score(6) > score(12));
  assert.ok(score(12) > score(25));
  assert.ok(score(25) > score(60));
});

test('response: outreach with no reply is bad; no outreach at all is unknown, not a fail', () => {
  const silent = assessHealth(deal({ activities: [act('email', 3, 'outbound'), act('email', 9, 'outbound'), act('call', 15, 'outbound')] }), cfg(), NOW);
  assert.equal(dim(silent, 'response').status, 'bad');
  const none = assessHealth(deal({ activities: [act('note', 3, 'internal')] }), cfg(), NOW);
  assert.equal(dim(none, 'response').score, null);
  assert.equal(dim(none, 'response').status, 'unknown');
});

test('an unknown dimension leaves both numerator and denominator', () => {
  const h = assessHealth(deal({ activities: [act('meeting', 1, 'outbound')] }), cfg(), NOW);
  assert.equal(dim(h, 'response').score, null);
  const scored = h.dimensions.filter((d) => d.score != null);
  const w = scored.reduce((s, d) => s + d.weight, 0);
  const expect = Math.round(scored.reduce((s, d) => s + d.score * d.weight, 0) / w);
  assert.equal(h.score, expect);
});

test('threading: one engaged contact is single-threaded; two engaged is full marks', () => {
  const one = assessHealth(deal({ contacts: [contact('c1'), contact('c2')], activities: [act('email', 2, 'inbound', { contactIds: ['c1'] })] }), cfg(), NOW);
  assert.equal(dim(one, 'threading').score, 45);
  assert.match(dim(one, 'threading').evidence, /Single-threaded/);
  const two = assessHealth(deal({ contacts: [contact('c1'), contact('c2', 'Chief Executive Officer')], activities: [
    act('email', 2, 'inbound', { contactIds: ['c1'] }), act('meeting', 4, 'outbound', { contactIds: ['c2'] })] }), cfg(), NOW);
  assert.equal(dim(two, 'threading').score, 100);
});

test('threading: two engaged contacts with no decision-maker among them is capped', () => {
  const h = assessHealth(deal({ contacts: [contact('c1'), contact('c2')], activities: [
    act('email', 2, 'inbound', { contactIds: ['c1'] }), act('meeting', 4, 'outbound', { contactIds: ['c2'] })] }), cfg(), NOW);
  assert.equal(dim(h, 'threading').score, 55);
  assert.match(dim(h, 'threading').evidence, /No decision-maker/);
  assert.ok(h.actions.some((a) => a.id === 'exec-sponsor') || h.actions.length === 4);
});

test('threading: contacts on the deal who never appear are not counted as engaged', () => {
  const h = assessHealth(deal({ contacts: [contact('c1'), contact('c2')], activities: [act('email', 2, 'outbound')] }), cfg(), NOW);
  assert.equal(h.pulse.contactsEngaged, 0);
  assert.equal(dim(h, 'threading').score, 25);
});

test('momentum: stopped, slowing and picking up are distinct', () => {
  const m = (acts) => dim(assessHealth(deal({ activities: acts }), cfg(), NOW), 'momentum');
  assert.match(m([act('email', 30, 'outbound')]).short, /stopped|Dormant/i);
  assert.equal(m([act('email', 5, 'outbound'), act('email', 30, 'outbound'), act('email', 33, 'outbound'), act('email', 36, 'outbound')]).short, 'Slowing');
  assert.equal(m([act('email', 5, 'outbound')]).short, 'Picking back up');
});

test('closed deals are not scored and carry no dimensions', () => {
  const won = assessHealth(deal({ isClosed: true, isWon: true, stageLabel: 'Closed Won' }), cfg(), NOW);
  assert.equal(won.score, null);
  assert.equal(won.band, 'won');
  assert.deepEqual(won.dimensions, []);
  assert.equal(won.forecast, null);
  assert.ok(won.actions.some((a) => a.id === 'handoff'));
  const lost = assessHealth(deal({ isClosed: true, isWon: false }), cfg(), NOW);
  assert.equal(lost.band, 'lost');
  assert.ok(lost.actions.some((a) => a.id === 'loss-reason'));
});

test('timeline is ten weekly buckets, oldest first, and ignores the future', () => {
  const h = assessHealth(deal({ activities: [
    act('email', 2, 'outbound'), act('email', 3, 'inbound'), act('call', 9, 'outbound'),
    act('meeting', -4, 'outbound'), // scheduled: must not be counted
  ] }), cfg(), NOW);
  assert.equal(h.timeline.length, 10);
  assert.ok(h.timeline[0].weekStart < h.timeline[9].weekStart);
  assert.equal(h.timeline[9].touches, 2);
  assert.equal(h.timeline[9].buyerReplies, 1);
  assert.equal(h.timeline.reduce((s, w) => s + w.touches, 0), 3);
});

test('forecast: health-adjusted probability never exceeds the stage probability', () => {
  const h = assessHealth(deal({ activities: [act('email', 1, 'inbound', { contactIds: ['c1'] })], contacts: [contact('c1')] }), cfg(), NOW);
  assert.ok(h.forecast.adjustedProbability <= h.forecast.stageProbability);
  assert.ok(h.forecast.atRisk >= 0);
});

test('bands: boundaries', () => {
  assert.equal(bandFor(75).key, 'healthy');
  assert.equal(bandFor(74).key, 'watch');
  assert.equal(bandFor(55).key, 'watch');
  assert.equal(bandFor(54).key, 'at-risk');
  assert.equal(bandFor(35).key, 'at-risk');
  assert.equal(bandFor(34).key, 'critical');
  assert.equal(bandFor(null).key, 'unknown');
});

// ── actions ───────────────────────────────────────────────────────────────

test('actions: an overdue close date is the first thing to fix', () => {
  const h = assessHealth(deal({ closeDate: at(-6), activities: [act('email', 2, 'inbound', { contactIds: ['c1'] })], contacts: [contact('c1')] }), cfg(), NOW);
  assert.equal(h.actions[0].id, 'reset-close-date');
  assert.equal(h.actions[0].priority, 'now');
});

test('actions: long silence gets a last-chance note with a draft addressed to the primary contact', () => {
  const h = assessHealth(deal({ contacts: [contact('c1')], activities: [act('email', 40, 'outbound', { contactIds: ['c1'] })] }), cfg(), NOW);
  const a = h.actions.find((x) => x.id === 'last-chance');
  assert.ok(a, 'expected a last-chance action');
  assert.equal(a.draft.to, 'c1@acme.test');
  assert.match(a.draft.body, /^Hi Person,/);
  assert.match(a.draft.body, /Dev Patel/);
});

test('actions: capped, ranked, and every action says why', () => {
  const h = assessHealth(deal({ contacts: [contact('c1')], stageEnteredAt: at(-80), activities: [act('email', 45, 'outbound', { contactIds: ['c1'] }),
    act('task', 5, 'internal', { status: 'NOT_STARTED' })] }), cfg(), NOW);
  assert.ok(h.actions.length <= MAX_ACTIONS);
  assert.deepEqual(h.actions.map((a) => a.rank), h.actions.map((_, i) => i + 1));
  const order = { now: 0, 'this week': 1, soon: 2 };
  for (let i = 1; i < h.actions.length; i += 1) assert.ok(order[h.actions[i - 1].priority] <= order[h.actions[i].priority]);
  for (const a of h.actions) assert.ok(a.why && a.title && a.cta);
});

test('actions: a healthy deal is told to keep the rhythm, not handed busywork', () => {
  const h = assessHealth(deal({
    contacts: [contact('c1', 'Chief Executive Officer'), contact('c2')], closeDate: at(25),
    activities: [act('email', 1, 'inbound', { contactIds: ['c1'] }), act('meeting', 3, 'outbound', { contactIds: ['c2'] }),
      act('email', 8, 'outbound', { contactIds: ['c1'] }), act('meeting', -3, 'outbound', { contactIds: ['c1', 'c2'] })],
  }), cfg(), NOW);
  assert.equal(h.band, 'healthy');
  assert.equal(h.actions[0].id, 'keep-rhythm');
});

test('actions: overdue open tasks are surfaced; completed ones are not', () => {
  const open = assessHealth(deal({ activities: [act('task', 3, 'internal', { status: 'NOT_STARTED', subject: 'Call them' })] }), cfg(), NOW);
  assert.equal(open.pulse.overdueTasks, 1);
  const done = assessHealth(deal({ activities: [act('task', 3, 'internal', { status: 'COMPLETED' })] }), cfg(), NOW);
  assert.equal(done.pulse.overdueTasks, 0);
});

test('actions: contract stage with no recent buyer reply gets a call to unblock', () => {
  const h = assessHealth(deal({ stageLabel: 'Contract Sent', stageOrder: 4, stageEnteredAt: at(-9), contacts: [contact('c1')],
    activities: [act('email', 9, 'outbound', { contactIds: ['c1'] })] }), cfg(), NOW);
  assert.ok(h.actions.some((a) => a.id === 'chase-signature'));
});

// ── route ─────────────────────────────────────────────────────────────────

test('GET /api/card/health serves chart-ready JSON from a file, and 404s an unknown deal', async () => {
  process.env.DEAL_HEALTH_FILE = path.join(__dirname, 'fixtures', 'health-deals.json');
  process.env.DEAL_HEALTH_NOW = '2026-12-20T12:00:00Z';
  const app = require('../src/index');
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const ok = await fetch(`${base}/api/card/health?dealId=d1`);
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.dealId, 'd1');
    assert.equal(body.timeline.length, 10);
    assert.ok(Array.isArray(body.actions));
    assert.equal((await fetch(`${base}/api/card/health?dealId=nope`)).status, 404);
    assert.equal((await fetch(`${base}/api/card/health`)).status, 400);
  } finally {
    server.close();
    delete process.env.DEAL_HEALTH_FILE;
    delete process.env.DEAL_HEALTH_NOW;
  }
});
