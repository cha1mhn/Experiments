'use strict';

/**
 * The six deal-inspection questions, and — the important column — where the
 * answer can honestly come from.
 *
 * `evidenced` questions are computed from CRM records. `claimed` questions
 * cannot be: no CRM stores whether a business problem was confirmed. They are
 * answered by the AI layer reading what was actually said, or left to the AE
 * in the review. Either way they are labelled, so nobody mistakes a language
 * model's reading of an email for a fact in a system of record.
 */
const QUESTIONS = [
  {
    key: 'businessProblem',
    number: 1,
    question: 'Is there a confirmed business problem?',
    kind: 'claimed',
    ask: 'What is the problem in their words, and who said it?',
  },
  {
    key: 'decisionMaker',
    number: 2,
    question: 'Is the decision-maker involved?',
    kind: 'evidenced',
    ask: 'Who signs, and when did they last turn up?',
  },
  {
    key: 'solutionAgreed',
    number: 3,
    question: 'Has the buyer agreed to the proposed solution?',
    kind: 'claimed',
    ask: 'What did they say back after the proposal — in writing?',
  },
  {
    key: 'decisionProcess',
    number: 4,
    question: 'Is there a documented decision process?',
    kind: 'claimed',
    ask: 'What are the steps between here and signature, with dates?',
  },
  {
    key: 'nextMeeting',
    number: 5,
    question: 'Is there a confirmed next meeting?',
    kind: 'evidenced',
    ask: 'What is in the diary, with whom?',
  },
  {
    key: 'closeDateSupport',
    number: 6,
    question: 'Is the expected close date supported by buyer activity?',
    kind: 'evidenced',
    ask: 'What has the buyer done that makes that date real?',
  },
];

const EVIDENCED = QUESTIONS.filter((q) => q.kind === 'evidenced').map((q) => q.key);
const CLAIMED = QUESTIONS.filter((q) => q.kind === 'claimed').map((q) => q.key);
const BY_KEY = Object.fromEntries(QUESTIONS.map((q) => [q.key, q]));

module.exports = { QUESTIONS, EVIDENCED, CLAIMED, BY_KEY };
