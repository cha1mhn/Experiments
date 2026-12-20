'use strict';

const { assessDecisionMaker } = require('./signals/decisionMaker');
const { assessNextMeeting } = require('./signals/nextMeeting');
const { assessCloseDateSupport } = require('./signals/closeDateSupport');
const { scoreDeal, byRisk } = require('./score');
const { QUESTIONS, CLAIMED } = require('./questions');
const { UNKNOWN, grade } = require('./grade');
const { judgeDeal, shouldJudge } = require('../ai/judge');

const NOT_ASKED = 'Not assessed from the CRM. Ask the AE in the review.';

/** Runs the three evidenced signals. No network, no cost, always available. */
function inspectEvidence(deal, config, now = new Date()) {
  return {
    decisionMaker: assessDecisionMaker(deal, config, now),
    nextMeeting: assessNextMeeting(deal, config, now),
    closeDateSupport: assessCloseDateSupport(deal, config, now),
  };
}

/**
 * Inspects one deal. The AI layer is called only where it changes the answer,
 * and never blocks the evidenced result — if it fails, the three hard signals
 * still stand.
 */
async function inspectDeal(deal, config, now = new Date(), opts = {}) {
  const answers = inspectEvidence(deal, config, now);
  const interim = scoreDeal(answers);

  let aiUsed = false;
  if (shouldJudge(deal, interim.evidenceScore, config)) {
    Object.assign(answers, await judgeDeal(deal, config, now, opts));
    aiUsed = true;
  } else {
    for (const key of CLAIMED) {
      answers[key] = grade(UNKNOWN, NOT_ASKED, { source: 'unasked' });
    }
  }

  const score = scoreDeal(answers);
  return {
    deal: summarize(deal),
    answers,
    score,
    aiUsed,
    failed: QUESTIONS.filter((q) => answers[q.key]?.verdict === 'no').map((q) => q.key),
    asks: QUESTIONS
      .filter((q) => ['no', 'partial', UNKNOWN].includes(answers[q.key]?.verdict))
      .map((q) => ({ number: q.number, question: q.question, ask: q.ask })),
  };
}

async function inspectPipeline(deals, config, now = new Date(), opts = {}) {
  const results = [];
  for (const deal of deals) {
    results.push(await inspectDeal(deal, config, now, opts));
  }
  results.sort(byRisk);

  const totalValue = sum(results.map((r) => r.deal.amount ?? 0));
  const flagged = results.filter((r) => isFlagged(r, config));

  return {
    generatedAt: now.toISOString(),
    config: { source: config._source, aiEnabled: config.ai.enabled && Boolean(process.env.ANTHROPIC_API_KEY) },
    summary: {
      dealsInspected: results.length,
      totalValue,
      currency: results[0]?.deal.currency ?? 'USD',
      flaggedCount: flagged.length,
      flaggedValue: sum(flagged.map((r) => r.deal.amount ?? 0)),
      // The number worth putting on a slide: pipeline that survived inspection.
      inspectedValue: totalValue - sum(flagged.map((r) => r.deal.amount ?? 0)),
      aiReads: results.filter((r) => r.aiUsed).length,
      medianScore: median(results.map((r) => r.score.score)),
      // The denominator moves with how many questions could be answered, so
      // the median is meaningless without it.
      medianAssessed: median(results.map((r) => r.score.assessed)),
    },
    results: results.map((r) => ({ ...r, flagged: isFlagged(r, config) })),
  };
}

function summarize(deal) {
  const { contacts, activities, closeDateHistory, stageHistory, ...rest } = deal;
  return { ...rest, contactCount: contacts.length, activityCount: activities.length };
}

const sum = (xs) => xs.reduce((a, b) => a + b, 0);

function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round(((s[mid - 1] + s[mid]) / 2) * 10) / 10;
}

/** A deal with nothing assessable is flagged: no evidence is not a pass. */
function isFlagged(result, config) {
  if (result.score.ratio == null) return true;
  return result.score.ratio <= config.review.flagAtOrBelowRatio;
}

module.exports = { inspectDeal, inspectPipeline, inspectEvidence, isFlagged };
