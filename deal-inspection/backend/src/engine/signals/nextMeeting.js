'use strict';

const { YES, PARTIAL, NO, grade, daysBetween, fmtDays, fmtDate } = require('../grade');

/** Question 5: is there a confirmed next meeting? */

/**
 * The cheapest honest signal in the whole set, and the one most often absent
 * on deals that are about to slip. A booked meeting is a buyer spending time;
 * a task reminding the rep to chase is not.
 */
function assessNextMeeting(deal, config, now) {
  const maxOut = config.thresholds.nextMeetingMaxDaysOut;

  const future = deal.activities
    .filter((a) => new Date(a.timestamp) > now)
    .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

  const meetings = future.filter((a) => a.type === 'meeting' || a.type === 'call');
  const next = meetings[0];

  if (!next) {
    const tasks = future.filter((a) => a.type === 'task');
    if (tasks.length) {
      return grade(NO,
        `No meeting or call on the calendar. ${tasks.length} open seller-side task${tasks.length === 1 ? '' : 's'} — a reminder to chase is not a next step.`,
        { detail: { futureMeetings: 0, futureTasks: tasks.length } });
    }
    return grade(NO, 'Nothing scheduled with the buyer.', { detail: { futureMeetings: 0 } });
  }

  const out = daysBetween(now, next.timestamp);
  const label = `${next.type === 'call' ? 'Call' : 'Meeting'} "${next.subject || 'untitled'}" on ${fmtDate(next.timestamp)} (${fmtDays(out)})`;

  if (out > maxOut) {
    return grade(PARTIAL,
      `${label} — further out than the ${maxOut}-day bar, so it is a placeholder rather than a next step.`,
      { citations: [next.id], detail: { daysOut: out } });
  }

  if (next.contactIds.length === 0) {
    return grade(PARTIAL,
      `${label}, but no buyer contact is on the invite.`,
      { citations: [next.id], detail: { daysOut: out, attendees: 0 } });
  }

  // A next meeting after the close date is a contradiction worth naming.
  if (deal.closeDate && new Date(next.timestamp) > new Date(deal.closeDate)) {
    return grade(PARTIAL,
      `${label} — after the ${fmtDate(deal.closeDate)} close date, so the date and the plan disagree.`,
      { citations: [next.id], detail: { daysOut: out, afterCloseDate: true } });
  }

  return grade(YES, `${label}, ${next.contactIds.length} buyer attendee${next.contactIds.length === 1 ? '' : 's'}.`,
    { citations: [next.id], detail: { daysOut: out, attendees: next.contactIds.length } });
}

module.exports = { assessNextMeeting };
