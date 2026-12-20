'use strict';

const { WEIGHT, UNKNOWN } = require('./grade');
const { QUESTIONS, EVIDENCED } = require('./questions');

/**
 * Scoring rule: `unknown` answers are excluded from both the numerator and the
 * denominator, and the denominator is reported. "4.0 / 5 assessed" is an
 * honest sentence; "4 / 6" when one question was never answerable is not.
 */
function scoreDeal(answers) {
  let earned = 0;
  let assessed = 0;
  const unknown = [];

  for (const q of QUESTIONS) {
    const a = answers[q.key];
    if (!a || a.verdict === UNKNOWN) {
      unknown.push(q.key);
      continue;
    }
    earned += WEIGHT[a.verdict];
    assessed += 1;
  }

  const evidenced = EVIDENCED.reduce((sum, key) => {
    const a = answers[key];
    return sum + (a && a.verdict !== UNKNOWN ? WEIGHT[a.verdict] : 0);
  }, 0);

  return {
    score: round(earned),
    assessed,
    outOf: QUESTIONS.length,
    unknown,
    // Out of 3. Drives whether the AI layer is worth calling.
    evidenceScore: round(evidenced),
    // Normalised 0-1 over what was actually assessable, for sorting only.
    ratio: assessed === 0 ? null : round(earned / assessed, 3),
  };
}

/**
 * Risk ordering for the review pack: worst first, and within equal scores the
 * larger deal first, because that is the order a VP wants to spend time in.
 */
function byRisk(a, b) {
  const ra = a.score.ratio ?? 1;
  const rb = b.score.ratio ?? 1;
  if (ra !== rb) return ra - rb;
  return (b.deal.amount ?? 0) - (a.deal.amount ?? 0);
}

function round(n, dp = 1) {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

module.exports = { scoreDeal, byRisk, round };
