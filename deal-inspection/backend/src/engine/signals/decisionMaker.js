'use strict';

const { YES, PARTIAL, NO, UNKNOWN, grade, daysBetween, fmtDays, fmtDate } = require('../grade');

/** Question 2: is the decision-maker involved? */

const TIER_ORDER = ['leader', 'vp', 'executive'];

/** @returns {(title: string) => number} tier rank, or -1 for not senior */
function compileTitleMatchers(cfg) {
  const exclude = cfg.excludePatterns.map((p) => new RegExp(p, 'i'));
  const tiers = TIER_ORDER.map((name) => ({
    name,
    rank: TIER_ORDER.indexOf(name),
    patterns: (cfg.titleTiers[name] || []).map((p) => new RegExp(p, 'i')),
  }));
  const floor = TIER_ORDER.indexOf(cfg.minTier ?? 'leader');

  return (title) => {
    if (!title) return { rank: -1, tier: null };
    if (exclude.some((r) => r.test(title))) return { rank: -1, tier: null };
    // Highest tier wins: "VP & Chief Revenue Officer" is an executive.
    for (const t of [...tiers].reverse()) {
      if (t.patterns.some((r) => r.test(title))) {
        return t.rank >= floor ? { rank: t.rank, tier: t.name } : { rank: -1, tier: t.name };
      }
    }
    return { rank: -1, tier: null };
  };
}

/**
 * "Involved" means they turned up, not that they exist as a record. A CFO sat
 * in the contacts list having never replied to anything is the most common way
 * a deal looks multi-threaded and is not.
 *
 * Where several senior contacts have engaged, the evidence names the most
 * senior, and says so separately if their last appearance is older than the
 * most recent one.
 */
function assessDecisionMaker(deal, config, now) {
  const seniority = compileTitleMatchers(config.decisionMaker);
  const staleDays = config.thresholds.seniorContactStaleDays;

  if (deal.contacts.length === 0) {
    return grade(NO, 'No contacts are associated with this deal at all.');
  }
  const withTitles = deal.contacts.filter((c) => c.jobTitle);
  if (withTitles.length === 0) {
    return grade(UNKNOWN,
      `${deal.contacts.length} contact(s) associated, none with a job title recorded — seniority cannot be judged.`,
      { detail: { contacts: deal.contacts.length, titled: 0 } });
  }

  // Last time each contact appeared in an activity that has actually happened.
  const lastSeen = new Map();
  for (const a of deal.activities) {
    if (a.direction === 'internal') continue;
    if (new Date(a.timestamp) > now) continue; // scheduled, not yet evidence
    for (const id of a.contactIds) {
      const prev = lastSeen.get(id);
      if (!prev || new Date(a.timestamp) > new Date(prev.timestamp)) lastSeen.set(id, a);
    }
  }

  const seniors = deal.contacts
    .map((c) => ({ contact: c, ...seniority(c.jobTitle) }))
    .filter((x) => x.rank >= 0);

  const engagedCount = lastSeen.size;
  const threading = engagedCount < config.thresholds.minEngagedContacts
    ? ` Single-threaded: ${engagedCount} buyer contact${engagedCount === 1 ? '' : 's'} engaged.`
    : '';

  if (seniors.length === 0) {
    const titles = withTitles.slice(0, 3).map((c) => c.jobTitle).join(', ');
    return grade(NO,
      `No decision-maker-level contact on the deal. Titles present: ${titles}${withTitles.length > 3 ? ', …' : ''}.${threading}`,
      { detail: { seniors: 0, engagedContacts: engagedCount } });
  }

  const engaged = seniors
    .map((s) => ({ ...s, activity: lastSeen.get(s.contact.id) }))
    .filter((s) => s.activity);

  if (engaged.length === 0) {
    const names = seniors.slice(0, 2).map((s) => `${s.contact.name} (${s.contact.jobTitle})`).join(', ');
    return grade(NO,
      `${names} ${seniors.length === 1 ? 'is' : 'are'} on the record but ${seniors.length === 1 ? 'has' : 'have'} never appeared in a logged meeting, call or email.${threading}`,
      { detail: { seniors: seniors.length, engagedSeniors: 0, engagedContacts: engagedCount } });
  }

  // Most senior first; among equals, most recent.
  const bySeniority = [...engaged].sort((a, b) =>
    b.rank - a.rank || new Date(b.activity.timestamp) - new Date(a.activity.timestamp));
  const byRecency = [...engaged].sort((a, b) =>
    new Date(b.activity.timestamp) - new Date(a.activity.timestamp));

  const top = bySeniority[0];
  const age = daysBetween(top.activity.timestamp, now);
  const describe = (s) => `${s.contact.name} (${s.contact.jobTitle})`;
  let evidence = `${describe(top)} on the ${fmtDate(top.activity.timestamp)} ${top.activity.type}, ${fmtDays(-age)}.`;

  if (byRecency[0].contact.id !== top.contact.id) {
    const recent = byRecency[0];
    evidence += ` Most recent contact since then: ${describe(recent)}, ${fmtDays(-daysBetween(recent.activity.timestamp, now))}.`;
  }
  evidence += threading;

  const detail = {
    seniors: seniors.length,
    engagedSeniors: engaged.length,
    engagedContacts: engagedCount,
    topTier: top.tier,
    lastSeenDaysAgo: age,
  };
  const citations = [...new Set([top.activity.id, byRecency[0].activity.id])];

  if (age > staleDays) {
    // Credit a junior-but-recent decision-maker rather than calling it dead.
    const freshest = byRecency[0];
    const freshAge = daysBetween(freshest.activity.timestamp, now);
    if (freshAge <= staleDays) {
      return grade(PARTIAL,
        `${evidence} The most senior contact is past the ${staleDays}-day bar.`,
        { citations, detail });
    }
    return grade(NO,
      `${evidence} No decision-maker has engaged inside the ${staleDays}-day bar.`,
      { citations, detail });
  }

  return grade(engagedCount < config.thresholds.minEngagedContacts ? PARTIAL : YES, evidence, { citations, detail });
}

module.exports = { assessDecisionMaker, compileTitleMatchers, TIER_ORDER };
