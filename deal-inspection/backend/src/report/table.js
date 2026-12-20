'use strict';

const { QUESTIONS } = require('../engine/questions');

const MARK = { yes: '●', partial: '◐', no: '○', unknown: '·' };
const COLOR = { yes: '\x1b[32m', partial: '\x1b[33m', no: '\x1b[31m', unknown: '\x1b[90m' };
const RESET = '\x1b[0m';

/** Ranked table, worst first. The legend explains `·` because it matters. */
function renderTable(report, { color = process.stdout.isTTY } = {}) {
  const c = (verdict, s) => (color ? `${COLOR[verdict]}${s}${RESET}` : s);
  const dim = (s) => (color ? `\x1b[90m${s}${RESET}` : s);
  const bold = (s) => (color ? `\x1b[1m${s}${RESET}` : s);

  const rows = report.results.map((r) => ({
    name: truncate(r.deal.name, 32),
    owner: truncate(r.deal.ownerName || '—', 14),
    amount: r.deal.amount != null ? money(r.deal.amount, r.deal.currency) : '—',
    close: r.deal.closeDate ? r.deal.closeDate.slice(0, 10) : '—',
    score: `${r.score.score}/${r.score.assessed}`,
    marks: QUESTIONS.map((q) => c(r.answers[q.key].verdict, MARK[r.answers[q.key].verdict])).join(' '),
    rawMarks: QUESTIONS.map((q) => MARK[r.answers[q.key].verdict]).join(' '),
  }));

  const w = {
    name: Math.max(4, ...rows.map((r) => r.name.length)),
    owner: Math.max(5, ...rows.map((r) => r.owner.length)),
    amount: Math.max(6, ...rows.map((r) => r.amount.length)),
    score: Math.max(5, ...rows.map((r) => r.score.length)),
  };

  const out = [];
  out.push('');
  out.push(bold(`Deal inspection — ${report.summary.dealsInspected} deals, ${money(report.summary.totalValue, report.summary.currency)} of pipeline`));
  out.push(dim(`${report.generatedAt.slice(0, 16).replace('T', ' ')} UTC · config: ${report.config.source} · AI reads: ${report.config.aiEnabled ? report.summary.aiReads : 'off'}`));
  out.push('');
  out.push([
    pad('DEAL', w.name), pad('OWNER', w.owner), padLeft('AMOUNT', w.amount),
    pad('CLOSE', 10), pad('SCORE', w.score), '1 2 3 4 5 6',
  ].join('  '));
  out.push(dim('─'.repeat(w.name + w.owner + w.amount + w.score + 10 + 10 + 11)));

  for (const r of rows) {
    out.push([
      pad(r.name, w.name), pad(r.owner, w.owner), padLeft(r.amount, w.amount),
      pad(r.close, 10), pad(r.score, w.score), r.marks,
    ].join('  '));
  }

  out.push('');
  out.push(dim(`  ${MARK.yes} evidenced yes   ${MARK.partial} partial   ${MARK.no} no   ${MARK.unknown} not assessed (excluded from the score, not counted as a fail)`));
  out.push(dim(`  Questions: ${QUESTIONS.map((q) => `${q.number}. ${shortQ(q)}`).join('   ')}`));
  out.push('');
  out.push(`  ${bold(money(report.summary.flaggedValue, report.summary.currency))} across ${report.summary.flaggedCount} deal${report.summary.flaggedCount === 1 ? '' : 's'} needs a conversation.`);
  out.push(`  ${bold(money(report.summary.inspectedValue, report.summary.currency))} of pipeline survived inspection.`);
  out.push('');
  return out.join('\n');
}

/** The per-deal detail: the evidence line is the product, not the score. */
function renderDeal(result, { color = process.stdout.isTTY } = {}) {
  const c = (verdict, s) => (color ? `${COLOR[verdict]}${s}${RESET}` : s);
  const bold = (s) => (color ? `\x1b[1m${s}${RESET}` : s);
  const dim = (s) => (color ? `\x1b[90m${s}${RESET}` : s);
  const d = result.deal;

  const out = [''];
  out.push(bold(d.name) + dim(`  ${d.amount != null ? money(d.amount, d.currency) : '—'} · ${d.stageLabel} · closes ${d.closeDate?.slice(0, 10) || '—'} · ${d.ownerName || 'unowned'}`));
  out.push(dim(`  score ${result.score.score} of ${result.score.assessed} assessed${result.score.unknown.length ? ` · ${result.score.unknown.length} not assessed` : ''}`));
  out.push('');
  for (const q of QUESTIONS) {
    const a = result.answers[q.key];
    const tag = a.source === 'ai' ? dim(' [read from conversation]') : a.source === 'unasked' ? dim(' [ask the AE]') : '';
    out.push(`  ${c(a.verdict, MARK[a.verdict])} ${bold(`${q.number}. ${q.question}`)}${tag}`);
    out.push(`     ${wrap(a.evidence, 92, '     ')}`);
  }
  if (d.url) out.push(`\n  ${dim(d.url)}`);
  return out.join('\n');
}

const shortQ = (q) => ({
  businessProblem: 'problem', decisionMaker: 'decision-maker', solutionAgreed: 'solution agreed',
  decisionProcess: 'process', nextMeeting: 'next meeting', closeDateSupport: 'date supported',
}[q.key]);

function money(n, currency = 'USD') {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
  } catch { return `${currency} ${Math.round(n).toLocaleString()}`; }
}

const pad = (s, n) => String(s).padEnd(n).slice(0, n);
const padLeft = (s, n) => String(s).padStart(n).slice(-n);
const truncate = (s, n) => (String(s).length <= n ? String(s) : `${String(s).slice(0, n - 1)}…`);

function wrap(text, width, indent) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    if ((line + word).length > width) { lines.push(line.trimEnd()); line = ''; }
    line += `${word} `;
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines.join(`\n${indent}`);
}

module.exports = { renderTable, renderDeal, money };
