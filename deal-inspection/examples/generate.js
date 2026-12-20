#!/usr/bin/env node
'use strict';

/**
 * Writes deals.json: five fictional deals in the canonical shape, dated
 * relative to today so the demo stays meaningful whenever it is run.
 *
 * They are built to cover the cases that matter: a clean deal, a deal that
 * looks fine and is single-threaded, a deal whose date has been pushed twice,
 * a deal with no decision-maker, and a deal with no contacts at all.
 *
 *   node examples/generate.js
 */

const { writeFileSync } = require('node:fs');
const path = require('node:path');

const DAY = 86400000;
const now = Date.now();
const at = (days) => new Date(now + days * DAY).toISOString();
const day = (days) => at(days).slice(0, 10);

// Close dates are spread naturally from today rather than squeezed into the
// current quarter, so the fixtures read the same whatever month you run them.
// Inspect them with `--scope open`; the default `open-this-quarter` scope would
// drop whichever of them fall past the quarter boundary.
const inQuarter = (preferredDays) => day(preferredDays);

const deals = [
  {
    id: '1001',
    name: 'Northwind — platform rollout',
    amount: 180000, currency: 'USD',
    stage: 'contractsent', stageLabel: 'Contract Sent', stageOrder: 4, stageProbability: 0.9,
    closeDate: inQuarter(18), createdAt: at(-96), stageEnteredAt: at(-9),
    ownerId: '1', ownerName: 'Dana Okafor', pipeline: 'default',
    closeDateHistory: [{ value: day(18), changedAt: at(-40) }],
    contacts: [
      { id: 'c1', name: 'Marcus Vale', email: 'marcus@northwind.test', jobTitle: 'Chief Financial Officer', isPrimary: true },
      { id: 'c2', name: 'Priya Raman', email: 'priya@northwind.test', jobTitle: 'Head of Operations', isPrimary: false },
    ],
    activities: [
      { id: 'a1', type: 'meeting', timestamp: at(-6), direction: 'inbound', subject: 'Commercial review',
        body: 'Marcus walked through the numbers. He said: "We are paying for three systems that do one job, and it is costing us about 40,000 a quarter in licences alone." Agreed the proposed single-platform approach is the right shape. Priya confirmed procurement needs legal sign-off then CFO approval, in that order, and that she can have legal done by the end of next week.',
        contactIds: ['c1', 'c2'], ownerId: '1' },
      { id: 'a2', type: 'email', timestamp: at(-2), direction: 'inbound', subject: 'Re: contract',
        body: 'Thanks — legal have it now. Expect comments Thursday.', contactIds: ['c2'], ownerId: '1' },
      { id: 'a3', type: 'meeting', timestamp: at(5), direction: null, subject: 'Legal redlines',
        body: '', contactIds: ['c1', 'c2'], ownerId: '1' },
    ],
  },
  {
    id: '1002',
    name: 'Halcyon Data — expansion',
    amount: 95000, currency: 'USD',
    stage: 'decisionmakerboughtin', stageLabel: 'Decision Maker Bought-In', stageOrder: 3, stageProbability: 0.8,
    closeDate: inQuarter(21), createdAt: at(-120), stageEnteredAt: at(-52),
    ownerId: '2', ownerName: 'Tom Reyes', pipeline: 'default',
    closeDateHistory: [
      { value: day(-40), changedAt: at(-110) },
      { value: day(-12), changedAt: at(-45) },
      { value: day(21), changedAt: at(-8) },
    ],
    contacts: [
      { id: 'c3', name: 'Elena Brandt', email: 'elena@halcyon.test', jobTitle: 'VP Engineering', isPrimary: true },
    ],
    activities: [
      { id: 'a4', type: 'call', timestamp: at(-26), direction: 'outbound', subject: 'Check-in',
        body: 'Left voicemail. Elena still keen in principle, waiting on budget cycle.', contactIds: ['c3'], ownerId: '2' },
      { id: 'a5', type: 'note', timestamp: at(-7), direction: 'internal', subject: 'Forecast note',
        body: 'Confident this lands this quarter.', contactIds: [], ownerId: '2' },
    ],
  },
  {
    id: '1003',
    name: 'Pallas Group — pilot',
    amount: 42000, currency: 'USD',
    stage: 'qualifiedtobuy', stageLabel: 'Qualified To Buy', stageOrder: 1, stageProbability: 0.4,
    closeDate: inQuarter(12), createdAt: at(-33), stageEnteredAt: at(-20),
    ownerId: '1', ownerName: 'Dana Okafor', pipeline: 'default',
    closeDateHistory: [{ value: day(12), changedAt: at(-30) }],
    contacts: [
      { id: 'c4', name: 'Jo Kim', email: 'jo@pallas.test', jobTitle: 'Operations Analyst', isPrimary: true },
      { id: 'c5', name: 'Sam Doyle', email: 'sam@pallas.test', jobTitle: 'Project Coordinator', isPrimary: false },
    ],
    activities: [
      { id: 'a6', type: 'meeting', timestamp: at(-4), direction: 'inbound', subject: 'Demo',
        body: 'Jo ran through the current workflow. Lots of interest in the reporting. No budget conversation yet — Jo said she would "need to see what the team thinks before taking it anywhere".',
        contactIds: ['c4', 'c5'], ownerId: '1' },
      { id: 'a7', type: 'meeting', timestamp: at(9), direction: null, subject: 'Team walkthrough',
        body: '', contactIds: ['c4'], ownerId: '1' },
    ],
  },
  {
    id: '1004',
    name: 'Cobalt Industries — renewal uplift',
    amount: 260000, currency: 'USD',
    stage: 'presentationscheduled', stageLabel: 'Presentation Scheduled', stageOrder: 2, stageProbability: 0.6,
    closeDate: inQuarter(9), createdAt: at(-150), stageEnteredAt: at(-71),
    ownerId: '2', ownerName: 'Tom Reyes', pipeline: 'default',
    closeDateHistory: [
      { value: day(-20), changedAt: at(-140) },
      { value: day(9), changedAt: at(-30) },
    ],
    contacts: [
      { id: 'c6', name: 'Ray Oduya', email: 'ray@cobalt.test', jobTitle: 'Procurement Manager', isPrimary: true },
    ],
    activities: [
      { id: 'a8', type: 'email', timestamp: at(-38), direction: 'outbound', subject: 'Proposal attached',
        body: 'Sending the uplift proposal as discussed.', contactIds: ['c6'], ownerId: '2' },
    ],
  },
  {
    id: '1005',
    name: 'Vessel Co — new business',
    amount: 15000, currency: 'USD',
    stage: 'appointmentscheduled', stageLabel: 'Appointment Scheduled', stageOrder: 0, stageProbability: 0.2,
    closeDate: inQuarter(25), createdAt: at(-11), stageEnteredAt: at(-11),
    ownerId: '1', ownerName: 'Dana Okafor', pipeline: 'default',
    closeDateHistory: [],
    contacts: [],
    activities: [],
  },
];

const out = path.join(__dirname, 'deals.json');
writeFileSync(out, `${JSON.stringify({ deals }, null, 2)}\n`);
console.log(`wrote ${deals.length} example deals to ${out}`);
