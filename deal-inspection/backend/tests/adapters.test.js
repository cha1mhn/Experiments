'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const { buildFilters, quarterBounds, toActivity } = require('../src/adapters/hubspot');
const { FileAdapter } = require('../src/adapters/file');
const { createAdapter } = require('../src/adapters');
const { normalizeDeal, assertDeal } = require('../src/adapters/schema');
const { DEFAULTS } = require('../src/config');
const { inspectPipeline } = require('../src/engine/inspect');

const EXAMPLES = path.join(__dirname, '../../examples/deals.json');

test('schema: a deal missing a required field is rejected, not silently empty', () => {
  assert.throws(() => assertDeal({ id: '1', name: 'x', contacts: [], activities: [], closeDateHistory: [], stageHistory: [] }), /stage/);
});

test('schema: arrays must be arrays, so a broken adapter is not read as no evidence', () => {
  assert.throws(() => normalizeDeal({ id: '1', name: 'x', stage: 's', stageOrder: 0, createdAt: 'now', contacts: null }), /contacts must be an array/);
});

test('schema: optional fields default rather than being undefined', () => {
  const d = normalizeDeal({ id: '1', name: 'x', stage: 's', stageOrder: 0, createdAt: '2026-01-01' });
  assert.deepEqual(d.activities, []);
  assert.equal(d.currency, 'USD');
  assert.equal(d.isClosed, false);
});

test('hubspot: the default scope filters to open deals in the current quarter', () => {
  const filters = buildFilters({ ...DEFAULTS.materiality }, new Date('2026-05-10T00:00:00Z'));
  assert.deepEqual(filters[0], { propertyName: 'hs_is_closed', operator: 'EQ', value: 'false' });
  const range = filters.find((f) => f.propertyName === 'closedate');
  assert.equal(range.operator, 'BETWEEN');
  assert.equal(new Date(Number(range.value)).toISOString().slice(0, 10), '2026-04-01');
  assert.equal(new Date(Number(range.highValue)).toISOString().slice(0, 10), '2026-06-30');
});

test('hubspot: naming a deal id bypasses the other filters so the card always works', () => {
  const filters = buildFilters({ ...DEFAULTS.materiality, dealIds: ['42'], minAmount: 999999 }, new Date());
  assert.equal(filters.length, 1);
  assert.deepEqual(filters[0], { propertyName: 'hs_object_id', operator: 'IN', values: ['42'] });
});

test('hubspot: a minimum amount and explicit stages become filters', () => {
  const filters = buildFilters({ ...DEFAULTS.materiality, scope: 'open', minAmount: 50000, stages: ['contractsent'] }, new Date());
  assert.ok(filters.some((f) => f.propertyName === 'amount' && f.operator === 'GTE' && f.value === '50000'));
  assert.ok(filters.some((f) => f.propertyName === 'dealstage' && f.operator === 'IN'));
  assert.ok(!filters.some((f) => f.propertyName === 'closedate'), 'scope "open" must not add a date window');
});

test('hubspot: quarter bounds are UTC and inclusive of the last day', () => {
  const q = quarterBounds(new Date('2026-12-31T23:00:00Z'));
  assert.equal(new Date(q.start).toISOString().slice(0, 10), '2026-10-01');
  assert.equal(new Date(q.end).toISOString().slice(0, 10), '2026-12-31');
});

test('hubspot: an incoming email is mapped as inbound, a note as internal', () => {
  const email = toActivity({ id: 'e', properties: { hs_email_direction: 'INCOMING_EMAIL', hs_timestamp: '2026-01-01T00:00:00Z', hs_email_subject: 'Hi', hs_email_text: '<p>body</p>' } }, 'email');
  assert.equal(email.direction, 'inbound');
  assert.equal(email.body, 'body', 'HTML must be stripped before it reaches the model');

  const note = toActivity({ id: 'n', properties: { hs_timestamp: '2026-01-01T00:00:00Z', hs_note_body: 'internal thought' } }, 'note');
  assert.equal(note.direction, 'internal', 'a rep note is not buyer activity');
});

test('hubspot: a meeting uses its start time, not when it was logged', () => {
  const m = toActivity({ id: 'm', createdAt: '2026-01-01T00:00:00Z', properties: { hs_meeting_start_time: '2026-03-04T09:00:00Z', hs_timestamp: '2026-01-02T00:00:00Z' } }, 'meeting');
  assert.equal(m.timestamp, '2026-03-04T09:00:00.000Z');
});

test('file adapter: reads the examples and honours the scope', async () => {
  const deals = await new FileAdapter({ path: EXAMPLES }).fetchDeals({ ...DEFAULTS.materiality, scope: 'open' }, new Date());
  assert.equal(deals.length, 5);
  for (const d of deals) assert.ok(d.id && d.stage);
});

test('file adapter: a minimum amount filters the set', async () => {
  const deals = await new FileAdapter({ path: EXAMPLES }).fetchDeals({ ...DEFAULTS.materiality, scope: 'open', minAmount: 100000 }, new Date());
  assert.deepEqual(deals.map((d) => d.id).sort(), ['1001', '1004']);
});

test('adapter registry: an unknown adapter names the ones that exist', () => {
  assert.throws(() => createAdapter('salesforce'), /Available: hubspot, file/);
});

test('end to end: the examples produce a sorted, scored report', async () => {
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  config.ai.enabled = false;
  const deals = await new FileAdapter({ path: EXAMPLES }).fetchDeals({ ...config.materiality, scope: 'open' }, new Date());
  const report = await inspectPipeline(deals, config, new Date());

  assert.equal(report.summary.dealsInspected, 5);
  assert.equal(report.summary.totalValue, 592000);
  assert.equal(report.results[0].deal.id, '1004', 'worst deal, largest first');
  assert.equal(report.results.at(-1).deal.id, '1001', 'the clean deal ranks last in risk order');
  assert.equal(report.results.at(-1).flagged, false);
  assert.ok(report.summary.flaggedValue < report.summary.totalValue);
  for (const r of report.results) {
    assert.equal(Object.keys(r.answers).length, 6, 'every question gets an answer, even if unknown');
  }
});

test('end to end: the AI layer runs only on weak deals and its verdicts are labelled', async () => {
  const { FileAdapter: FA } = require('../src/adapters/file');
  const config = JSON.parse(JSON.stringify(DEFAULTS));
  const key = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test';

  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({ content: [{ type: 'text', text: JSON.stringify({
        businessProblem: { verdict: 'yes', quote: 'need budget', engagementId: 'nope' },
        solutionAgreed: { verdict: 'unknown' },
        decisionProcess: { verdict: 'unknown' },
      }) }] }),
    };
  };

  try {
    const deals = await new FA({ path: EXAMPLES }).fetchDeals({ ...config.materiality, scope: 'open' }, new Date());
    const report = await inspectPipeline(deals, config, new Date(), { fetchImpl, logger: { warn() {} } });

    const clean = report.results.find((r) => r.deal.id === '1001');
    assert.equal(clean.aiUsed, false, 'a deal passing all three evidenced questions is not sent to the model');

    const weak = report.results.find((r) => r.deal.id === '1004');
    assert.equal(weak.aiUsed, true);
    assert.equal(weak.answers.businessProblem.verdict, 'unknown', 'a bad citation is dropped, not scored');
    assert.ok(calls > 0 && calls < report.results.length, 'the model is called selectively');
  } finally {
    if (key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = key;
  }
});
