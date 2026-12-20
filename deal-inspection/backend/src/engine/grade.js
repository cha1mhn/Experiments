'use strict';

/**
 * A verdict on one of the six questions.
 *
 * `unknown` is a first-class answer and is never silently treated as a fail.
 * "We cannot tell" and "the evidence says no" are different facts, and a tool
 * that conflates them teaches people to distrust it.
 */
const YES = 'yes';
const PARTIAL = 'partial';
const NO = 'no';
const UNKNOWN = 'unknown';

const WEIGHT = { [YES]: 1, [PARTIAL]: 0.5, [NO]: 0, [UNKNOWN]: null };

/**
 * @param {string} verdict
 * @param {string} evidence  What was found, in the words you would say out loud
 *                           in the review. Never a restatement of the verdict.
 * @param {object} [extra]   { source: 'crm'|'ai', citations: [...], detail: {} }
 */
function grade(verdict, evidence, extra = {}) {
  if (!Object.prototype.hasOwnProperty.call(WEIGHT, verdict)) {
    throw new Error(`unknown verdict: ${verdict}`);
  }
  if (!evidence) throw new Error(`verdict ${verdict} supplied with no evidence`);
  return { verdict, evidence, source: 'crm', citations: [], ...extra };
}

const DAY = 86400000;

function daysBetween(a, b) {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / DAY);
}

/** Positive = in the future. */
function daysFromNow(date, now) {
  return daysBetween(now, date);
}

function fmtDays(n) {
  const abs = Math.abs(n);
  if (abs === 0) return 'today';
  if (abs === 1) return n > 0 ? 'tomorrow' : 'yesterday';
  return n > 0 ? `in ${abs} days` : `${abs} days ago`;
}

function fmtDate(d) {
  return new Date(d).toISOString().slice(0, 10);
}

module.exports = { YES, PARTIAL, NO, UNKNOWN, WEIGHT, grade, daysBetween, daysFromNow, fmtDays, fmtDate, DAY };
