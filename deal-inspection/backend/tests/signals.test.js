'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { DEFAULTS, deepMerge, loadConfig } = require('../src/config');
const { normalizeDeal } = require('../src/adapters/schema');
const { assessDecisionMaker } = require('../src/engine/signals/decisionMaker');
const { assessNextMeeting } = require('../src/engine/signals/nextMeeting');
const { assessCloseDateSupport, countForwardPushes } = require('../src/engine/signals/closeDateSupport');
const { scoreDeal } = require('../src/engine/score');
const { inspectEvidence, isFlagged } = require('../src/engine/inspect');

const NOW = new Date('2026-06-15T12:00:00Z');
const DAY = 86400000;
const at = (d) => new Date(NOW.getTime() + d * DAY).toISOString();
const cfg = () => JSON.parse(JSON.stringify(DEFAULTS));

const deal = (over = {}) => normalizeDeal({
  id: 'd1', name: 'Test deal', stage: 'contractsent', stageLabel: 'Contract Sent',
  stageOrder: 4, createdAt: at(-60), closeDate: at(20), stageEnteredAt: at(-5), ...over,
});

const contact = (id, jobTitle, name = id) => ({ id, name, email: null, jobTitle, isPrimary: false });
const activity = (over) => ({ id: 'a', type: 'meeting', timestamp: at(-1), direction: 'inbound', subject: null, body: null, contactIds: [], ownerId: null, ...over });

test('decision-maker: no contacts fails outright', () => {
  const r = assessDecisionMaker(deal(), cfg(), NOW);
  assert.equal(r.verdict, 'no');
  assert.match(r.evidence, /No contacts/);
});

test('decision-maker: contacts with no titles is unknown, not a fail', () => {
  const r = assessDecisionMaker(deal({ contacts: [contact('c1', null)] }), cfg(), NOW);
  assert.equal(r.verdict, 'unknown', 'missing titles must not be scored as absent seniority');
});

test('decision-maker: a senior contact who never engaged is not involved', () => {
  const r = assessDecisionMaker(deal({ contacts: [contact('c1', 'CFO'), contact('c2', 'Analyst')] }), cfg(), NOW);
  assert.equal(r.verdict, 'no');
  assert.match(r.evidence, /never appeared/);
});

test('decision-maker: names the most senior engaged contact, not the most recent', () => {
  const r = assessDecisionMaker(deal({
    contacts: [contact('c1', 'Chief Financial Officer', 'Marcus'), contact('c2', 'Head of Ops', 'Priya')],
    activities: [
      activity({ id: 'm1', timestamp: at(-6), contactIds: ['c1'] }),
      activity({ id: 'm2', timestamp: at(-1), contactIds: ['c2'] }),
    ],
  }), cfg(), NOW);
  assert.equal(r.verdict, 'yes');
  assert.match(r.evidence, /^Marcus \(Chief Financial Officer\)/);
  assert.match(r.evidence, /Most recent contact since then: Priya/);
});

test('decision-maker: single-threaded downgrades a pass to partial', () => {
  const r = assessDecisionMaker(deal({
    contacts: [contact('c1', 'CEO')],
    activities: [activity({ contactIds: ['c1'] })],
  }), cfg(), NOW);
  assert.equal(r.verdict, 'partial');
  assert.match(r.evidence, /Single-threaded/);
});

test('decision-maker: excluded titles do not count as seniority', () => {
  const r = assessDecisionMaker(deal({
    contacts: [contact('c1', 'Executive Assistant to the CEO')],
    activities: [activity({ contactIds: ['c1'] })],
  }), cfg(), NOW);
  assert.equal(r.verdict, 'no');
});

test('decision-maker: a future meeting is not yet evidence of involvement', () => {
  const r = assessDecisionMaker(deal({
    contacts: [contact('c1', 'CFO')],
    activities: [activity({ timestamp: at(5), contactIds: ['c1'] })],
  }), cfg(), NOW);
  assert.equal(r.verdict, 'no', 'a booked meeting is not an attended one');
});

test('next meeting: an open task is not a next step', () => {
  const r = assessNextMeeting(deal({ activities: [activity({ type: 'task', timestamp: at(3), direction: 'internal' })] }), cfg(), NOW);
  assert.equal(r.verdict, 'no');
  assert.match(r.evidence, /reminder to chase/);
});

test('next meeting: booked with a buyer passes', () => {
  const r = assessNextMeeting(deal({ activities: [activity({ id: 'm', timestamp: at(4), subject: 'Redlines', contactIds: ['c1'] })] }), cfg(), NOW);
  assert.equal(r.verdict, 'yes');
  assert.deepEqual(r.citations, ['m']);
});

test('next meeting: scheduled after the close date is a contradiction', () => {
  const r = assessNextMeeting(deal({ closeDate: at(3), activities: [activity({ timestamp: at(10), contactIds: ['c1'] })] }), cfg(), NOW);
  assert.equal(r.verdict, 'partial');
  assert.match(r.evidence, /date and the plan disagree/);
});

test('next meeting: a meeting with no buyer on it is only partial', () => {
  const r = assessNextMeeting(deal({ activities: [activity({ timestamp: at(4), contactIds: [] })] }), cfg(), NOW);
  assert.equal(r.verdict, 'partial');
});

test('close date: no date fails', () => {
  assert.equal(assessCloseDateSupport(deal({ closeDate: null }), cfg(), NOW).verdict, 'no');
});

test('close date: recent buyer activity and no pushes passes', () => {
  const r = assessCloseDateSupport(deal({
    activities: [activity({ timestamp: at(-2), direction: 'inbound', contactIds: ['c1'] })],
    closeDateHistory: [{ value: at(20), changedAt: at(-30) }],
  }), cfg(), NOW);
  assert.equal(r.verdict, 'yes');
});

test('close date: stale buyer activity plus repeated pushes fails', () => {
  const r = assessCloseDateSupport(deal({
    activities: [activity({ timestamp: at(-40), direction: 'inbound', contactIds: ['c1'] })],
    closeDateHistory: [
      { value: at(-50), changedAt: at(-80) },
      { value: at(-10), changedAt: at(-40) },
      { value: at(20), changedAt: at(-5) },
    ],
  }), cfg(), NOW);
  assert.equal(r.verdict, 'no');
  assert.match(r.evidence, /pushed out 2 times/);
  assert.match(r.evidence, /past the 14-day bar/);
});

test('close date: an overdue open deal is reported as overdue', () => {
  const r = assessCloseDateSupport(deal({
    closeDate: at(-7),
    activities: [activity({ timestamp: at(-1), direction: 'inbound', contactIds: ['c1'] })],
  }), cfg(), NOW);
  assert.equal(r.verdict, 'no');
  assert.match(r.evidence, /still open/);
});

test('close date: an early-stage deal closing next week is flagged', () => {
  const r = assessCloseDateSupport(deal({
    stage: 'qualifiedtobuy', stageLabel: 'Qualified To Buy', stageOrder: 1, closeDate: at(6),
    activities: [activity({ timestamp: at(-1), direction: 'inbound', contactIds: ['c1'] })],
  }), cfg(), NOW);
  assert.equal(r.verdict, 'partial');
  assert.match(r.evidence, /ahead of the deal/);
});

test('close date: pulling a date in is not counted as a push', () => {
  assert.equal(countForwardPushes([
    { value: at(40), changedAt: at(-30) },
    { value: at(20), changedAt: at(-10) },
  ]), 0);
});

test('score: unknown answers leave the denominator, they do not fail', () => {
  const s = scoreDeal({
    decisionMaker: { verdict: 'yes' }, nextMeeting: { verdict: 'yes' }, closeDateSupport: { verdict: 'yes' },
    businessProblem: { verdict: 'unknown' }, solutionAgreed: { verdict: 'unknown' }, decisionProcess: { verdict: 'unknown' },
  });
  assert.equal(s.score, 3);
  assert.equal(s.assessed, 3);
  assert.equal(s.ratio, 1, 'a deal judged on three questions and passing all three is not a 50% deal');
  assert.equal(s.evidenceScore, 3);
});

test('score: partial counts as a half', () => {
  const s = scoreDeal({ decisionMaker: { verdict: 'partial' }, nextMeeting: { verdict: 'no' }, closeDateSupport: { verdict: 'yes' } });
  assert.equal(s.score, 1.5);
  assert.equal(s.assessed, 3);
});

test('flagging uses the ratio, so a clean evidence-only deal is not flagged', () => {
  const clean = { score: scoreDeal({ decisionMaker: { verdict: 'yes' }, nextMeeting: { verdict: 'yes' }, closeDateSupport: { verdict: 'yes' } }) };
  assert.equal(isFlagged(clean, cfg()), false);
});

test('a deal with nothing assessable is flagged, not passed', () => {
  assert.equal(isFlagged({ score: { ratio: null } }, cfg()), true);
});

test('inspectEvidence never throws on an empty deal', () => {
  const answers = inspectEvidence(deal({ closeDate: null }), cfg(), NOW);
  assert.equal(Object.keys(answers).length, 3);
  for (const a of Object.values(answers)) assert.ok(a.evidence.length > 0, 'every verdict carries evidence');
});

test('config: deepMerge keeps untouched defaults', () => {
  const merged = deepMerge(DEFAULTS, { thresholds: { buyerActivityStaleDays: 7 } });
  assert.equal(merged.thresholds.buyerActivityStaleDays, 7);
  assert.equal(merged.thresholds.nextMeetingMaxDaysOut, DEFAULTS.thresholds.nextMeetingMaxDaysOut);
});

test('config: a missing explicit config file is an error, not a silent default', () => {
  assert.throws(() => loadConfig('/nonexistent/deal-inspection.config.json'), /not found/);
});
