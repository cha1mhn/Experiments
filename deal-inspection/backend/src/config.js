'use strict';

const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');

/**
 * Every threshold in one place, with the reasoning next to it.
 *
 * These defaults are not tuned to your business. They are the starting point a
 * head of RevOps would argue for on day one, and they are all wrong by some
 * margin until someone compares them against closed-won history. Override them
 * in `deal-inspection.config.json` at the repo root or via --config.
 */
const DEFAULTS = {
  materiality: {
    // Which deals get inspected. 'open-this-quarter' matches how a forecast
    // call actually runs: everything you are being asked to commit.
    scope: 'open-this-quarter', // 'open-this-quarter' | 'open' | 'all'
    minAmount: 0,               // 0 = size is not a filter. Small deals are
                                // collectively the forecast too.
    stages: null,               // null = every open stage; or ['contractsent']
    maxDeals: 500,              // guard rail against a 10k-deal portal
  },

  thresholds: {
    // No buyer-initiated activity in this long and the close date is a guess.
    buyerActivityStaleDays: 14,
    // A decision-maker who last engaged before this is historical, not involved.
    seniorContactStaleDays: 30,
    // A "next meeting" further out than this is not a next step, it is a hope.
    nextMeetingMaxDaysOut: 45,
    // Pushing once is sales. Pushing repeatedly is a date with no basis.
    closeDatePushLimit: 1,
    // Days in the current stage before age counts against the close date.
    // Keyed by stage id; `default` applies to anything unlisted.
    stageAgeDays: { default: 45 },
    // Stages at or after this order are "late" — a close date inside
    // `lateStageCloseWindowDays` is only credible from here on.
    lateStageOrder: 3,
    lateStageCloseWindowDays: 30,
    // A deal counts as single-threaded below this many engaged buyer contacts.
    minEngagedContacts: 2,
  },

  decisionMaker: {
    // Matched case-insensitively against job title, most senior tier first.
    // Tiers exist so the evidence line names the most senior person who
    // actually turned up, not merely the most recent one — "the CFO was on
    // last week's call" and "a director replied yesterday" are different
    // facts about the same deal.
    titleTiers: {
      executive: ['chief', '\\bc[efotmir]o\\b', '\\bcxo\\b', 'president', 'founder',
                  'owner', '\\bpartner\\b', 'principal', 'managing director'],
      vp:        ['\\bvp\\b', 'vice president', '\\bsvp\\b', '\\bevp\\b'],
      leader:    ['head of', 'director', '\\bgm\\b', 'general manager'],
    },
    // The lowest tier that still counts as a decision-maker. Raise it to 'vp'
    // in an enterprise motion where a director cannot sign.
    minTier: 'leader',
    // Titles that match a tier but hold no budget.
    excludePatterns: [
      'assistant', 'coordinator', 'intern', 'associate director', 'deputy',
      'executive assistant', 'chief of staff',
    ],
  },

  ai: {
    enabled: true,
    model: 'claude-opus-5',
    // Call the model only where it changes the answer: a deal that already
    // passes all three evidence signals rarely needs a language read.
    triggerBelowEvidenceScore: 3,   // out of 3
    alwaysAboveAmount: null,        // e.g. 100000 to always read big deals
    maxEngagements: 25,
    maxCharsPerEngagement: 4000,
    // A verdict whose supporting quote is not found verbatim in the supplied
    // text is dropped, not shown. Turn this off and you are trusting a model's
    // memory of a call it never attended.
    requireVerbatimQuote: true,
  },

  review: {
    // A deal is flagged when it earns this fraction or less of the questions
    // that were actually assessable. A ratio, not a raw score, because the
    // denominator moves: with no API key only three questions are answerable,
    // and "4 out of 6" would then flag a perfect deal.
    flagAtOrBelowRatio: 0.67,
    maxDealsInPack: 25,
  },
};

function deepMerge(base, override) {
  if (!override || typeof override !== 'object' || Array.isArray(override)) return override ?? base;
  const out = { ...base };
  for (const [k, v] of Object.entries(override)) {
    out[k] = (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]))
      ? deepMerge(base[k], v)
      : v;
  }
  return out;
}

function loadConfig(explicitPath) {
  const candidates = explicitPath
    ? [explicitPath]
    : [
        process.env.DEAL_INSPECTION_CONFIG,
        path.resolve(process.cwd(), 'deal-inspection.config.json'),
        path.resolve(__dirname, '../../deal-inspection.config.json'),
      ].filter(Boolean);

  for (const file of candidates) {
    if (existsSync(file)) {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      return { ...deepMerge(DEFAULTS, raw), _source: file };
    }
  }
  if (explicitPath) throw new Error(`config file not found: ${explicitPath}`);
  return { ...DEFAULTS, _source: 'defaults' };
}

module.exports = { DEFAULTS, loadConfig, deepMerge };
