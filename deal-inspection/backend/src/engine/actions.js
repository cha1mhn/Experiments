'use strict';

/**
 * Next best actions: rules over the same evidence the health score reads.
 *
 * Every action names the fault it answers (`why`), says what to do in one
 * line (`title`), and where it helps carries a draft the rep can send or a
 * talk track they can say. No model call: a rep opening a record should get
 * the same answer twice, instantly, and be able to see which rule fired.
 *
 * Capped at four. A list of nine "next steps" is a backlog, not a next step.
 */

const MAX_ACTIONS = 4;
const ORDER = { now: 0, 'this week': 1, soon: 2 };

function buildActions(ctx) {
  const { deal } = ctx;
  const actions = deal.isClosed ? closedActions(ctx) : openActions(ctx);
  return actions
    .sort((a, b) => ORDER[a.priority] - ORDER[b.priority])
    .slice(0, MAX_ACTIONS)
    .map((a, i) => ({ rank: i + 1, ...a }));
}

function openActions(ctx) {
  const { deal, pulse, dims, dm, next, config } = ctx;
  const out = [];
  const stale = config.thresholds.buyerActivityStaleDays;
  const late = deal.stageOrder >= config.thresholds.lateStageOrder;
  const who = pickContact(deal);
  const me = deal.ownerName || 'me';
  const company = companyOf(deal.name);

  // 1. A close date in the past is a forecast error in progress.
  if (pulse.daysToClose != null && pulse.daysToClose < 0) {
    out.push({
      id: 'reset-close-date', priority: 'now', kind: 'call',
      title: 'Reset the close date with the buyer',
      why: `Close date passed ${Math.abs(pulse.daysToClose)} days ago and the deal is still open.`,
      cta: 'Log a call',
      talkTrack: [
        'Ask what changed since the date was set.',
        'Ask what has to be true for them to sign, and who has to approve it.',
        'Agree a new date with a dated step before it, then update the record.',
      ],
    });
  }

  // 2. Silence. The loudest signal and the cheapest to fix.
  if (pulse.lastTouchDaysAgo == null) {
    out.push({
      id: 'first-touch', priority: 'now', kind: 'email',
      title: 'Make first contact',
      why: 'Nothing has been logged on this deal.',
      cta: 'Draft email',
      draft: draft(who, me, `Quick intro: ${company}`, [
        `I'm reaching out about ${company}.`,
        'Would a 20-minute call this week make sense to see if there is a fit?',
      ]),
    });
  } else if (pulse.lastTouchDaysAgo >= 28) {
    out.push({
      id: 'last-chance', priority: 'now', kind: 'email',
      title: 'Send a last-chance note, then change channel',
      why: `${pulse.lastTouchDaysAgo} days without a touch. A fourth follow-up in the same tone will not land.`,
      cta: 'Draft email',
      draft: draft(who, me, `Should I close the loop on ${company}?`, [
        `I haven't heard back since ${pulse.lastTouchDaysAgo} days ago, so I'll assume the timing has changed.`,
        'Should I close this out, or is there a better moment to pick it up? A one-line answer is plenty.',
      ]),
    });
  } else if (pulse.lastTouchDaysAgo >= stale) {
    out.push({
      id: 're-engage', priority: late ? 'now' : 'this week', kind: 'email',
      title: 'Re-engage with something new',
      why: `${pulse.lastTouchDaysAgo} days since the last touch, past the ${stale}-day bar.`,
      cta: 'Draft email',
      draft: draft(who, me, `One thing before the year ends: ${company}`, [
        'Since we last spoke, one thing came up that I think matters for you: [specific update, customer result or date].',
        'Can we find 15 minutes this week or next to decide the next step?',
      ]),
    });
  }

  // 3. No booked next step.
  if (next.verdict !== 'yes' && next.verdict !== 'unknown') {
    out.push({
      id: 'book-next-meeting', priority: late ? 'now' : 'this week', kind: 'meeting',
      title: 'Book the next meeting',
      why: next.evidence,
      cta: 'Schedule meeting',
      draft: draft(who, me, `Next step on ${company}`, [
        'To keep us on track, can we hold 30 minutes on [day, time] or [day, time]?',
        'I will bring [the one thing they need to decide] so we leave with a clear yes or no on the next step.',
      ]),
    });
  }

  // 4. Outreach is going out and nothing is coming back.
  if (dims.response.score != null && dims.response.score <= 10 && pulse.lastTouchDaysAgo != null && pulse.lastTouchDaysAgo < 28) {
    out.push({
      id: 'switch-channel', priority: 'this week', kind: 'call',
      title: 'Change channel: call, do not email',
      why: dims.response.evidence,
      cta: 'Log a call',
      talkTrack: [
        'Open with a reason they care about, not a check-in.',
        'If voicemail: one sentence, one ask, a specific time you will try again.',
        'Try a second contact in parallel, so the deal does not depend on one inbox.',
      ],
    });
  }

  // 5. Coverage: single-threaded, or no one who can sign.
  if (dm.verdict === 'no' && deal.contacts.length > 0) {
    out.push({
      id: 'exec-sponsor', priority: late ? 'now' : 'this week', kind: 'email',
      title: 'Get an executive sponsor in the room',
      why: dm.evidence,
      cta: 'Draft email',
      draft: draft(who, me, `Who else should join for ${company}?`, [
        'Before we go further, who on your side signs off on this, and what do they need to see?',
        'If it helps, I can prepare a one-page summary you can forward to them.',
      ]),
    });
  } else if (pulse.contactsEngaged < config.thresholds.minEngagedContacts && pulse.touchesTotal > 0) {
    out.push({
      id: 'multi-thread', priority: 'this week', kind: 'email',
      title: 'Add a second buyer contact',
      why: dims.threading.evidence,
      cta: 'Draft email',
      draft: draft(who, me, `Who else should be in the loop for ${company}?`, [
        'So that nothing stalls when schedules get busy, who else on your team should be copied on next steps?',
        'Happy to send them a short summary of where we are.',
      ]),
    });
  }

  // 6. A deal that has sat in a stage longer than deals usually do.
  if (pulse.daysInStage != null && pulse.daysInStage > pulse.stageNorm) {
    out.push({
      id: 'mutual-action-plan', priority: 'this week', kind: 'email',
      title: 'Propose a mutual action plan',
      why: `${pulse.daysInStage} days in "${deal.stageLabel}" against a ${pulse.stageNorm}-day norm.`,
      cta: 'Draft email',
      draft: draft(who, me, `Proposed plan to get ${company} live`, [
        'To keep this moving, here is a simple plan with owners and dates:',
        '1. [Step] - [owner] - [date]\n2. [Step] - [owner] - [date]\n3. Signature - [owner] - [date]',
        'Does this match how you see it? Edit anything that is off.',
      ]),
    });
  }

  // 7. Paper out, no movement.
  const contractStage = /contract|proposal|negotiat/i.test(deal.stageLabel || '');
  if (contractStage && pulse.daysInStage != null && pulse.daysInStage >= 7
      && (pulse.lastBuyerDaysAgo == null || pulse.lastBuyerDaysAgo > 7)) {
    out.push({
      id: 'chase-signature', priority: 'now', kind: 'call',
      title: 'Call to unblock the signature',
      why: `In "${deal.stageLabel}" for ${pulse.daysInStage} days with no buyer reply in the last week.`,
      cta: 'Log a call',
      talkTrack: [
        'Ask: "Is there anything in the paper that is holding you up?"',
        'Ask who has the pen, and by when they expect to sign.',
        'Offer a call with their legal or procurement contact to clear redlines.',
      ],
    });
  }

  // 8. Seller-side tasks that have been left to rot.
  if (pulse.overdueTasks > 0) {
    out.push({
      id: 'clear-overdue', priority: 'this week', kind: 'task',
      title: `Clear ${pulse.overdueTasks} overdue task${pulse.overdueTasks === 1 ? '' : 's'}`,
      why: pulse.overdueTaskSubjects.slice(0, 2).join('; ') || 'Open tasks past their due date.',
      cta: 'Open tasks',
    });
  }

  if (out.length === 0) {
    out.push({
      id: 'keep-rhythm', priority: 'soon', kind: 'meeting',
      title: 'Confirm the mutual close plan',
      why: 'Nothing is wrong. The risk now is drift, so put the dates in writing with the buyer.',
      cta: 'Schedule meeting',
    });
  }
  return out;
}

function closedActions(ctx) {
  const { deal } = ctx;
  const who = pickContact(deal);
  const me = deal.ownerName || 'me';
  const company = companyOf(deal.name);
  if (deal.isWon) {
    return [
      { id: 'handoff', priority: 'now', kind: 'email', title: 'Hand off to onboarding', why: 'The sale is only done when the customer is live.', cta: 'Draft email',
        draft: draft(who, me, `Welcome to the team: ${company}`, ['Introducing you to [CS owner], who will run onboarding.', 'They will reach out this week with a kickoff time.']) },
      { id: 'reference', priority: 'this week', kind: 'email', title: 'Ask for a reference once they are live', why: 'Closed-won deals are the cheapest source of the next deal.', cta: 'Set a task' },
      { id: 'expansion', priority: 'soon', kind: 'task', title: 'Map the expansion', why: 'Note who else in the company has the same problem.', cta: 'Open tasks' },
    ];
  }
  return [
    { id: 'loss-reason', priority: 'now', kind: 'task', title: 'Record why it was lost', why: 'A loss without a reason cannot teach the next forecast.', cta: 'Edit deal' },
    { id: 'reengage-date', priority: 'this week', kind: 'task', title: 'Set a re-engage date', why: 'Budgets reset. A dated follow-up beats a dead record.', cta: 'Open tasks' },
    { id: 'debrief', priority: 'soon', kind: 'note', title: 'Write a two-line debrief', why: 'What would have changed the outcome? Write it while you remember.', cta: 'Add note' },
  ];
}

// ── helpers ───────────────────────────────────────────────────────────────

function pickContact(deal) {
  return deal.contacts.find((c) => c.isPrimary) || deal.contacts[0] || null;
}

function companyOf(dealName) {
  return String(dealName).split(/\s[–—-]\s/)[0].trim();
}

function draft(contact, me, subject, paragraphs) {
  const first = contact?.name ? contact.name.split(' ')[0] : 'there';
  return {
    to: contact?.email || null,
    toName: contact?.name || null,
    subject,
    body: [`Hi ${first},`, '', ...paragraphs.flatMap((p) => [p, '']), `Thanks,\n${me}`].join('\n'),
  };
}

module.exports = { buildActions, MAX_ACTIONS };
