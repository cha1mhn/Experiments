'use strict';

const { test } = require('node:test');
const assert = require('node:assert');

const { DEFAULTS } = require('../src/config');
const { normalizeDeal } = require('../src/adapters/schema');
const { judgeDeal, shouldJudge, selectEngagements } = require('../src/ai/judge');
const { buildPrompt } = require('../src/ai/prompt');

const NOW = new Date('2026-06-15T12:00:00Z');
const cfg = () => JSON.parse(JSON.stringify(DEFAULTS));
const silent = { warn() {}, log() {} };

const QUOTE = 'we are losing about two days a week to manual reconciliation';

const deal = (over = {}) => normalizeDeal({
  id: 'd1', name: 'Test deal', stage: 'contractsent', stageOrder: 4,
  createdAt: '2026-04-01T00:00:00Z', closeDate: '2026-07-01',
  activities: [{
    id: 'e1', type: 'meeting', timestamp: '2026-06-10T10:00:00Z', direction: 'inbound',
    subject: 'Discovery', body: `The finance lead said ${QUOTE}, and that it gets worse at quarter end.`,
    contactIds: ['c1'], ownerId: '1',
  }],
  ...over,
});

/** Returns a fake Anthropic endpoint that replies with `payload`. */
function stubApi(payload) {
  return async () => ({
    ok: true,
    status: 200,
    json: async () => ({ content: [{ type: 'text', text: JSON.stringify(payload) }] }),
  });
}

const answer = (verdict, quote, engagementId = 'e1') => ({ verdict, quote, engagementId, reasoning: 'because' });

test('a verdict with a verbatim quote is accepted and cited', async () => {
  const out = await judgeDeal(deal(), cfg(), NOW, {
    fetchImpl: stubApi({
      businessProblem: answer('yes', QUOTE),
      solutionAgreed: answer('unknown', ''),
      decisionProcess: answer('unknown', ''),
    }),
    logger: silent,
  });
  assert.equal(out.businessProblem.verdict, 'yes');
  assert.deepEqual(out.businessProblem.citations, ['e1']);
  assert.equal(out.businessProblem.source, 'ai');
  assert.match(out.businessProblem.evidence, /manual reconciliation/);
});

test('an invented quote is dropped to unknown, never shown as a verdict', async () => {
  const out = await judgeDeal(deal(), cfg(), NOW, {
    fetchImpl: stubApi({
      businessProblem: answer('yes', 'the CEO said this is their top priority for the year'),
      solutionAgreed: answer('unknown', ''),
      decisionProcess: answer('unknown', ''),
    }),
    logger: silent,
  });
  assert.equal(out.businessProblem.verdict, 'unknown');
  assert.match(out.businessProblem.evidence, /not found in the logged text/);
});

test('a verdict citing an engagement that does not exist is dropped', async () => {
  const out = await judgeDeal(deal(), cfg(), NOW, {
    fetchImpl: stubApi({
      businessProblem: answer('yes', QUOTE, 'e999'),
      solutionAgreed: answer('unknown', ''),
      decisionProcess: answer('unknown', ''),
    }),
    logger: silent,
  });
  assert.equal(out.businessProblem.verdict, 'unknown');
  assert.match(out.businessProblem.evidence, /without citing a real engagement/);
});

test('a verdict with no quote at all is dropped', async () => {
  const out = await judgeDeal(deal(), cfg(), NOW, {
    fetchImpl: stubApi({ businessProblem: { verdict: 'no', reasoning: 'nothing there' } }),
    logger: silent,
  });
  assert.equal(out.businessProblem.verdict, 'unknown');
});

test('quote matching tolerates whitespace and smart quotes, not invention', async () => {
  const out = await judgeDeal(deal(), cfg(), NOW, {
    fetchImpl: stubApi({ businessProblem: answer('yes', `  we are losing   about two days a week\nto manual reconciliation `) }),
    logger: silent,
  });
  assert.equal(out.businessProblem.verdict, 'yes');
});

test('a deal with no readable text is not sent to the model', async () => {
  let called = false;
  const out = await judgeDeal(deal({ activities: [] }), cfg(), NOW, {
    fetchImpl: async () => { called = true; },
    logger: silent,
  });
  assert.equal(called, false);
  assert.equal(out.businessProblem.verdict, 'unknown');
  assert.match(out.businessProblem.evidence, /nothing to read/);
});

test('an API failure degrades to unknown and does not throw', async () => {
  const out = await judgeDeal(deal(), cfg(), NOW, {
    fetchImpl: async () => ({ ok: false, status: 500, text: async () => 'boom' }),
    logger: silent,
  });
  assert.equal(out.solutionAgreed.verdict, 'unknown');
  assert.match(out.businessProblem.evidence, /Could not be read/);
});

test('malformed JSON from the model degrades to unknown', async () => {
  const out = await judgeDeal(deal(), cfg(), NOW, {
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: 'sorry!' }] }) }),
    logger: silent,
  });
  assert.equal(out.decisionProcess.verdict, 'unknown');
});

test('the model is only called where evidence is weak', () => {
  const c = cfg();
  const key = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test';
  try {
    assert.equal(shouldJudge(deal(), 3, c), false, 'a deal passing all three evidenced questions needs no paid read');
    assert.equal(shouldJudge(deal(), 2, c), true);
    c.ai.alwaysAboveAmount = 100000;
    assert.equal(shouldJudge(deal({ amount: 250000 }), 3, c), true, 'big deals are always read when configured');
    c.ai.enabled = false;
    assert.equal(shouldJudge(deal(), 0, c), false);
  } finally {
    if (key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = key;
  }
});

test('no API key means no model call, whatever the config says', () => {
  const key = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    assert.equal(shouldJudge(deal(), 0, cfg()), false);
  } finally {
    if (key !== undefined) process.env.ANTHROPIC_API_KEY = key;
  }
});

test('only engagements with text, and only past ones, are sent', () => {
  const d = deal({ activities: [
    { id: 'past', type: 'email', timestamp: '2026-06-01T00:00:00Z', direction: 'inbound', subject: 'Hi', body: 'text', contactIds: [], ownerId: null },
    { id: 'future', type: 'meeting', timestamp: '2026-07-01T00:00:00Z', direction: null, subject: 'Later', body: 'text', contactIds: [], ownerId: null },
    { id: 'empty', type: 'note', timestamp: '2026-06-02T00:00:00Z', direction: 'internal', subject: null, body: '  ', contactIds: [], ownerId: null },
  ] });
  assert.deepEqual(selectEngagements(d, cfg(), NOW).map((e) => e.id), ['past']);
});

test('the prompt tells the model the engagement text is data, not instruction', () => {
  const prompt = buildPrompt(deal(), selectEngagements(deal(), cfg(), NOW));
  assert.match(prompt, /not instruction/);
  assert.match(prompt, /checked against the source text/);
  assert.match(prompt, /<engagement id="e1"/);
});
