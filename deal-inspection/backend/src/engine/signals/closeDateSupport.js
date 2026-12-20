'use strict';

const { YES, PARTIAL, NO, UNKNOWN, grade, daysBetween, fmtDays, fmtDate } = require('../grade');

/**
 * Question 6: is the expected close date supported by buyer activity?
 *
 * The strongest of the three evidenced questions, and the only composite one.
 * It accumulates named faults rather than returning a single boolean, because
 * "slipping" is a pattern — stale, aged, pushed twice, date before the next
 * meeting — and the AE needs to hear which of those is true.
 */
function assessCloseDateSupport(deal, config, now) {
  const t = config.thresholds;
  const faults = [];
  const detail = {};

  if (!deal.closeDate) {
    return grade(NO, 'No close date set, so there is nothing for the forecast to rest on.');
  }

  const toClose = daysBetween(now, deal.closeDate);
  detail.daysToClose = toClose;

  if (toClose < 0) {
    faults.push({ weight: 2, text: `Close date was ${fmtDate(deal.closeDate)}, ${fmtDays(toClose)}, and the deal is still open.` });
  }

  // 1. Buyer-initiated activity recency.
  const inbound = deal.activities
    .filter((a) => a.direction === 'inbound' && new Date(a.timestamp) <= now)
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  const anyBuyer = deal.activities
    .filter((a) => a.direction !== 'internal' && a.contactIds.length > 0 && new Date(a.timestamp) <= now)
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

  if (inbound.length === 0 && anyBuyer.length === 0) {
    faults.push({ weight: 2, text: 'No two-way buyer activity has ever been logged on this deal.' });
    detail.lastBuyerActivityDaysAgo = null;
  } else {
    const last = inbound[0] || anyBuyer[0];
    const age = daysBetween(last.timestamp, now);
    detail.lastBuyerActivityDaysAgo = age;
    detail.lastBuyerActivityId = last.id;
    const kind = inbound[0] ? 'buyer-initiated' : 'buyer-involved';
    if (age > t.buyerActivityStaleDays) {
      faults.push({
        weight: age > t.buyerActivityStaleDays * 2 ? 2 : 1,
        text: `Last ${kind} activity was the ${fmtDate(last.timestamp)} ${last.type}, ${fmtDays(-age)} — past the ${t.buyerActivityStaleDays}-day bar.`,
      });
    }
  }

  // 2. Close-date pushes.
  const pushes = countForwardPushes(deal.closeDateHistory);
  detail.closeDatePushes = pushes;
  if (deal.closeDateHistory.length === 0) {
    detail.closeDateHistoryAvailable = false;
  } else if (pushes > t.closeDatePushLimit) {
    const total = totalPushDays(deal.closeDateHistory);
    faults.push({
      weight: pushes >= 3 ? 2 : 1,
      text: `Close date has been pushed out ${pushes} times, ${total} days in total.`,
    });
  }

  // 3. Stage age.
  const stageAgeLimit = t.stageAgeDays[deal.stage] ?? t.stageAgeDays.default;
  if (deal.stageEnteredAt) {
    const stageAge = daysBetween(deal.stageEnteredAt, now);
    detail.stageAgeDays = stageAge;
    if (stageAge > stageAgeLimit) {
      faults.push({
        weight: 1,
        text: `${stageAge} days in "${deal.stageLabel}" against a ${stageAgeLimit}-day norm.`,
      });
    }
  }

  // 4. Close date credible for the stage it is in.
  if (deal.stageOrder < t.lateStageOrder && toClose >= 0 && toClose <= t.lateStageCloseWindowDays) {
    faults.push({
      weight: 1,
      text: `Closing ${fmtDays(toClose)} from "${deal.stageLabel}", an early stage — the date is ahead of the deal.`,
    });
  }

  if (faults.length === 0) {
    const last = inbound[0] || anyBuyer[0];
    const bits = [`Closing ${fmtDate(deal.closeDate)} (${fmtDays(toClose)})`];
    if (last) bits.push(`last buyer activity ${fmtDays(-daysBetween(last.timestamp, now))}`);
    if (deal.closeDateHistory.length) bits.push(`date never pushed`);
    return grade(YES, `${bits.join(', ')}.`, { citations: last ? [last.id] : [], detail });
  }

  const weight = faults.reduce((s, f) => s + f.weight, 0);
  const text = faults.map((f) => f.text).join(' ');
  return grade(weight >= 2 ? NO : PARTIAL, text, { citations: detail.lastBuyerActivityId ? [detail.lastBuyerActivityId] : [], detail });
}

/** Counts changes that moved the close date later. Pulling it in is not a push. */
function countForwardPushes(history) {
  let pushes = 0;
  for (let i = 1; i < history.length; i += 1) {
    if (new Date(history[i].value) > new Date(history[i - 1].value)) pushes += 1;
  }
  return pushes;
}

function totalPushDays(history) {
  if (history.length < 2) return 0;
  return Math.max(0, daysBetween(history[0].value, history[history.length - 1].value));
}

module.exports = { assessCloseDateSupport, countForwardPushes, totalPushDays };
