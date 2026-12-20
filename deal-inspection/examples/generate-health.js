#!/usr/bin/env node
'use strict';

/**
 * Writes health-deals.json: six deals that mirror the seeded HubSpot
 * portfolio (same ids, names, owners, stages), dated relative to today.
 *
 * The seeded portal data logs activity against the deal only, with no buyer
 * contact on any activity and no inbound replies. This fixture adds both, so
 * the health card has buyer engagement to draw. Each deal is built to land in
 * a different band:
 *
 *   Agnotic    healthy   weekly cadence, two buyers engaged, next meeting booked
 *   Cloudnaut  watch     contract out, legal redline in flight, call tomorrow
 *   Quash      at-risk   one contact, proposal sent, no meeting, aged in stage
 *   OperForce  critical  silent for seven weeks, one-way outreach, overdue task
 *   Paiteq     won
 *   Baaz       lost
 *
 *   node examples/generate-health.js
 *   DEAL_HEALTH_FILE=examples/health-deals.json npm start   (from backend/)
 */

const { writeFileSync } = require('node:fs');
const path = require('node:path');

const DAY = 86400000;
const now = Date.now();
const iso = (days) => new Date(now + days * DAY).toISOString();
const date = (days) => iso(days).slice(0, 10);

let seq = 0;
const act = (type, daysAgo, direction, subject, contactIds = [], extra = {}) => ({
  id: `a${++seq}`, type, timestamp: iso(-daysAgo), direction, subject, body: null,
  contactIds, ownerId: '1', ...extra,
});
const out = (type, d, subject, c) => act(type, d, 'outbound', subject, c);
const inn = (type, d, subject, c) => act(type, d, 'inbound', subject, c);
const task = (daysFromNow, subject, status) => act('task', -daysFromNow, 'internal', subject, [], { status });
const meet = (daysFromNow, subject, c) => act('meeting', -daysFromNow, 'outbound', subject, c);

const person = (id, name, jobTitle, domain, isPrimary = false) => ({
  id, name, jobTitle, email: `${name.split(' ')[0].toLowerCase()}@${domain}`, isPrimary,
});

const base = {
  currency: 'USD', pipeline: 'default', closeDateHistory: [], stageHistory: [],
  url: null, isClosed: false, isWon: false,
};

const deals = [
  {
    ...base, id: '383328711378', name: 'Agnotic – Enterprise Rollout', amount: 42000,
    stage: 'decisionmakerboughtin', stageLabel: 'Decision Maker Bought In', stageOrder: 3, stageProbability: 0.8,
    closeDate: date(26), createdAt: iso(-68), stageEnteredAt: iso(-11),
    ownerId: '1', ownerName: 'Maya Chen',
    contacts: [person('c1', 'Bahubali Magadum', 'Founder | CTO', 'agnotic.com', true), person('c2', 'Sri Harsha', 'Head of IT', 'agnotic.com')],
    activities: [
      out('email', 66, 'Intro: Agnotic rollout scope', ['c1']), out('call', 65, 'Discovery call', ['c1']),
      inn('email', 58, 'Re: Intro', ['c1']), out('email', 50, 'Security questionnaire', ['c2']),
      inn('email', 44, 'Re: Security questionnaire', ['c2']), meet(-36, 'Security and architecture review', ['c1', 'c2']),
      out('email', 29, 'SOC 2 evidence', ['c2']), inn('email', 27, 'Re: SOC 2 evidence', ['c2']),
      meet(-19, 'Executive demo', ['c1', 'c2']), out('email', 12, 'Pricing recap', ['c1']),
      inn('email', 11, 'Budget confirmed', ['c1']), out('call', 6, 'Contract scoping', ['c1']),
      inn('email', 3, 'Re: Contract scoping', ['c2']), out('email', 2, 'Draft contract timeline', ['c1']),
      meet(4, 'Contract walkthrough', ['c1', 'c2']),
      task(2, 'Send contract draft', 'NOT_STARTED'),
    ],
  },
  {
    ...base, id: '383779206894', name: 'Cloudnaut – Platform License', amount: 36000,
    stage: 'contractsent', stageLabel: 'Contract Sent', stageOrder: 4, stageProbability: 0.9,
    closeDate: date(21), createdAt: iso(-48), stageEnteredAt: iso(-5),
    ownerId: '1', ownerName: 'Maya Chen',
    contacts: [person('c1', 'Dana Okoye', 'Chief Financial Officer', 'cloudnaut.com', true), person('c2', 'Ravi Nair', 'Legal Counsel', 'cloudnaut.com')],
    activities: [
      out('email', 40, 'Pricing options', ['c1']), inn('email', 38, 'Re: Pricing options', ['c1']),
      out('call', 33, 'Pricing call with CFO', ['c1']), out('email', 24, 'Proposal', ['c1']),
      inn('email', 22, 'Annual billing works', ['c1']), out('email', 8, 'Contract out for signature', ['c1', 'c2']),
      inn('email', 5, 'Liability redline', ['c2']), meet(6, 'Legal redline review', ['c1', 'c2']),
      out('call', 3, 'Chase signature', ['c1']),
      meet(-1, 'Signature call', ['c1', 'c2']),
    ],
  },
  {
    ...base, id: '383335907046', name: 'Quash – Team License', amount: 15000,
    stage: 'qualifiedtobuy', stageLabel: 'Qualified to Buy', stageOrder: 1, stageProbability: 0.4,
    closeDate: date(43), createdAt: iso(-55), stageEnteredAt: iso(-36),
    ownerId: '1', ownerName: 'Dev Patel',
    contacts: [person('c1', 'Anish Singh', 'Founder', 'quashbugs.com', true)],
    activities: [
      out('email', 45, 'Handoff from Sofia', ['c1']), out('call', 43, 'Discovery call', ['c1']),
      inn('email', 41, 'Re: Discovery', ['c1']), out('email', 30, 'Proposal and seat pricing', ['c1']),
      inn('email', 26, 'Looks good, checking with finance', ['c1']), out('email', 17, 'Proposal follow-up', ['c1']),
      out('email', 10, 'Checking in', ['c1']),
      task(-3, 'Send seat pricing', 'NOT_STARTED'),
    ],
  },
  {
    ...base, id: '383336028900', name: 'OperForce AI – Team Plan', amount: 14000,
    stage: 'presentationscheduled', stageLabel: 'Presentation Scheduled', stageOrder: 2, stageProbability: 0.6,
    closeDate: date(41), createdAt: iso(-62), stageEnteredAt: iso(-52),
    ownerId: '1', ownerName: 'Dev Patel',
    contacts: [person('c1', 'Pradeep Soundararajan', 'Operations Manager', 'operforce.com', true)],
    activities: [
      out('email', 58, 'Demo recap', ['c1']), out('call', 57, 'Trial kickoff', ['c1']),
      inn('email', 55, 'Trial workspace works', ['c1']), out('email', 49, 'Checking in after the trial', ['c1']),
      task(-13, 'Re-engage after silence', 'NOT_STARTED'),
    ].map((a, i) => (i === 4 ? { ...a, timestamp: iso(-13) } : a)),
  },
  {
    ...base, id: '383336637118', name: 'Paiteq – Implementation', amount: 18500,
    stage: 'closedwon', stageLabel: 'Closed Won', stageOrder: 5, stageProbability: 1,
    closeDate: date(-10), createdAt: iso(-80), stageEnteredAt: iso(-10), isClosed: true, isWon: true,
    ownerId: '1', ownerName: 'Maya Chen',
    contacts: [person('c1', 'Ujjwal Bhardwaj', 'Founder', 'paiteq.com', true)],
    activities: [
      out('email', 70, 'Intro', ['c1']), inn('email', 66, 'Re: Intro', ['c1']), out('call', 30, 'Contract negotiation', ['c1']),
      inn('email', 11, 'Signed', ['c1']), out('email', 3, 'Kickoff plan', ['c1']),
    ],
  },
  {
    ...base, id: '383753283259', name: 'Baaz – Expansion', amount: 9000,
    stage: 'closedlost', stageLabel: 'Closed Lost', stageOrder: 5, stageProbability: 0,
    closeDate: date(-22), createdAt: iso(-75), stageEnteredAt: iso(-15), isClosed: true, isWon: false,
    ownerId: '1', ownerName: 'Marcus Reed',
    contacts: [person('c1', 'Vikas Chadda', 'Founder & CEO', 'baaz.pro', true)],
    activities: [
      out('email', 60, 'Expansion proposal', ['c1']), inn('email', 57, 'Interesting, circling back', ['c1']),
      out('email', 47, 'Following up', ['c1']), out('call', 48, 'Check-in call', ['c1']),
    ],
  },
];

const file = path.join(__dirname, 'health-deals.json');
writeFileSync(file, `${JSON.stringify({ deals }, null, 2)}\n`);
console.log(`wrote ${deals.length} deals to ${path.relative(process.cwd(), file)}`);
