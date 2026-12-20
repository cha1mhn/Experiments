'use strict';

const { YES, PARTIAL, NO, UNKNOWN, grade } = require('../engine/grade');
const { CLAIMED, BY_KEY } = require('../engine/questions');
const { buildPrompt } = require('./prompt');

const API_URL = 'https://api.anthropic.com/v1/messages';

/**
 * Answers questions 1, 3 and 4 by reading what was actually said.
 *
 * Two rules make this safe enough to put in front of a VP:
 *   1. Every verdict must carry a quote and the id of the engagement it came
 *      from. No citation, no verdict.
 *   2. The quote is checked against the supplied text verbatim. A model that
 *      paraphrases, embellishes or invents loses that verdict, which becomes
 *      `unknown` — not a fail, because the deal was not judged.
 *
 * The result is a tool that under-claims. That is the correct bias: the cost
 * of a missed signal is a question asked in the review, the cost of a
 * fabricated one is a rep told their deal is fine when it is not.
 */

function shouldJudge(deal, evidenceScore, config) {
  if (!config.ai.enabled) return false;
  if (!process.env.ANTHROPIC_API_KEY) return false;
  if (config.ai.alwaysAboveAmount != null && (deal.amount ?? 0) >= config.ai.alwaysAboveAmount) return true;
  return evidenceScore < config.ai.triggerBelowEvidenceScore;
}

/** Picks the engagements worth paying to read: the most recent that have text. */
function selectEngagements(deal, config, now) {
  return deal.activities
    .filter((a) => new Date(a.timestamp) <= now)
    .filter((a) => (a.body && a.body.trim()) || (a.subject && a.subject.trim()))
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, config.ai.maxEngagements)
    .map((a) => ({
      id: a.id,
      type: a.type,
      timestamp: a.timestamp,
      direction: a.direction,
      subject: a.subject || '',
      body: (a.body || '').slice(0, config.ai.maxCharsPerEngagement),
    }));
}

function unanswered(reason) {
  return Object.fromEntries(CLAIMED.map((key) => [key, grade(UNKNOWN, reason, { source: 'ai' })]));
}

async function judgeDeal(deal, config, now, { fetchImpl = globalThis.fetch, logger = console } = {}) {
  const engagements = selectEngagements(deal, config, now);
  if (engagements.length === 0) {
    return unanswered('No meeting notes, call notes or email bodies are logged on this deal, so there is nothing to read.');
  }

  let parsed;
  try {
    parsed = await callModel(buildPrompt(deal, engagements), config, fetchImpl);
  } catch (err) {
    logger.warn?.(`AI read failed for deal ${deal.id}: ${err.message}`);
    return unanswered(`Could not be read: ${err.message}`);
  }

  const haystack = engagements.map((e) => `${e.subject}\n${e.body}`).join('\n').toLowerCase();
  const validIds = new Set(engagements.map((e) => e.id));
  const out = {};

  for (const key of CLAIMED) {
    const raw = parsed?.[key];
    if (!raw || typeof raw !== 'object') {
      out[key] = grade(UNKNOWN, 'The model returned no answer for this question.', { source: 'ai' });
      continue;
    }
    const verdict = normalizeVerdict(raw.verdict);
    if (verdict === UNKNOWN) {
      out[key] = grade(UNKNOWN, raw.reasoning || 'Nothing in the logged conversation settles this.', { source: 'ai' });
      continue;
    }

    const quote = typeof raw.quote === 'string' ? raw.quote.trim() : '';
    const cited = typeof raw.engagementId === 'string' ? raw.engagementId : '';

    if (!quote || !cited || !validIds.has(cited)) {
      out[key] = grade(UNKNOWN,
        `Dropped: the model answered "${verdict}" without citing a real engagement. Unverified judgements are not shown.`,
        { source: 'ai' });
      continue;
    }
    if (config.ai.requireVerbatimQuote && !haystack.includes(normalizeQuote(quote))) {
      out[key] = grade(UNKNOWN,
        `Dropped: the supporting quote was not found in the logged text, so the answer could not be verified.`,
        { source: 'ai', detail: { rejectedQuote: quote.slice(0, 200) } });
      continue;
    }

    out[key] = grade(verdict, `"${truncate(quote, 240)}" — ${describe(cited, engagements)}`, {
      source: 'ai',
      citations: [cited],
      detail: { reasoning: raw.reasoning ?? null },
    });
  }
  return out;
}

function describe(id, engagements) {
  const e = engagements.find((x) => x.id === id);
  if (!e) return id;
  return `${e.type}, ${e.timestamp.slice(0, 10)}`;
}

function normalizeQuote(q) {
  return q.toLowerCase().replace(/\s+/g, ' ').replace(/[“”‘’]/g, "'").trim();
}

function normalizeVerdict(v) {
  const s = String(v || '').toLowerCase();
  if (s === 'yes') return YES;
  if (s === 'partial') return PARTIAL;
  if (s === 'no') return NO;
  return UNKNOWN;
}

function truncate(s, n) {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

async function callModel(prompt, config, fetchImpl) {
  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: config.ai.model,
      max_tokens: 2000,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('no JSON object in the model response');
  return JSON.parse(match[0]);
}

module.exports = { judgeDeal, shouldJudge, selectEngagements, normalizeQuote, normalizeVerdict };
