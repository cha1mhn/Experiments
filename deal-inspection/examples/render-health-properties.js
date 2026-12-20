#!/usr/bin/env node
'use strict';
/**
 * Renders engine output as text visuals for HubSpot deal properties
 * (gauge, driver bars, sparkline, ranked actions). Prints
 * { dealId: { property: value } } as JSON.
 *   node examples/render-health-properties.js [deals.json] [ISO now]
 */
const { assessHealth } = require('../backend/src/engine/health');
const { loadConfig } = require('../backend/src/config');
const file = process.argv[2] || path_('live-deals.json');
function path_(f) { return require('node:path').join(__dirname, f); }
const now = new Date(process.argv[3] || Date.now());
const deals = require(require('node:path').resolve(file)).deals;
const cfg = loadConfig();

const bar = (v, n = 10) => { const k = Math.round((v / 100) * n); return '▰'.repeat(k) + '▱'.repeat(n - k); };
const dot = { good: '🟢', warn: '🟡', bad: '🔴', unknown: '⚪' };
const band = { healthy: '🟢', watch: '🟡', 'at-risk': '🟠', critical: '🔴' };
const SPARK = '▁▂▃▄▅▆▇█';
const money = (n) => (n == null ? '–' : '$' + Math.round(n).toLocaleString('en-US'));
const prio = { now: '🔥 NOW      ', 'this week': '📅 THIS WEEK', soon: '🕐 SOON     ' };

function render(r, deal) {
  const o = { health_last_scored: now.toISOString().slice(0, 10) };
  if (r.score == null) {
    const won = r.band === 'won';
    o.health_band = r.band;
    o.health_gauge = `${won ? '🏆 WON' : '⚫ LOST'}  ${r.headline}`;
    o.health_forecast = '';
    o.health_drivers = '';
    o.health_momentum = '';
  } else {
    o.health_score = r.score;
    o.health_band = r.band.replace('-', '_');
    o.health_gauge = `${band[r.band]} ${r.score}/100  ${bar(r.score, 20)}  ${r.bandLabel.toUpperCase()}\n${r.headline}`;
    const f = r.forecast;
    const gap = Math.round((f.stageProbability - f.adjustedProbability) * 100);
    o.health_forecast = [
      `CRM says        ${bar(f.stageProbability * 100)}  ${Math.round(f.stageProbability * 100)}%`,
      `Behaviour says  ${bar(f.adjustedProbability * 100)}  ${Math.round(f.adjustedProbability * 100)}%${gap > 0 ? `   ▼ ${gap} pts` : ''}`,
      `Deal ${money(f.amount)}  ·  Expected ${money(f.expected)}  ·  At risk ${money(f.atRisk)}`,
    ].join('\n');
    o.health_drivers = r.dimensions.map((d) =>
      `${dot[d.status]} ${d.label.padEnd(22, ' ')} ${d.score == null ? '▱▱▱▱▱▱▱▱▱▱  n/a' : bar(d.score) + '  ' + String(d.score).padStart(3)}\n     ${d.evidence}`).join('\n');
    const t = r.timeline, max = Math.max(1, ...t.map((w) => w.touches));
    const spark = t.map((w) => (w.touches ? SPARK[Math.min(7, Math.round((w.touches / max) * 7))] : '▁')).join('');
    const reps = t.map((w) => (w.buyerReplies ? '●' : '·')).join('');
    const p = r.pulse;
    o.health_momentum = [
      `Touches  ${spark}   (10 wks, ${t[0].label} → ${t[t.length - 1].label})`,
      `Replies  ${reps}   ● = buyer replied`,
      `Trend ${p.trend === 'falling' ? '↘ falling' : p.trend === 'rising' ? '↗ rising' : '→ steady'}  ·  ${p.touchesLast} touches last 21d vs ${p.touchesPrev} before  ·  ${p.contactsEngaged}/${p.contactsKnown} buyers engaged`,
    ].join('\n');
  }
  o.health_next_actions = r.actions.map((a) =>
    `${prio[a.priority] || '•'}  ${a.title}\n     ${a.why}${a.draft ? `\n     ✉ ${a.draft.subject}` : ''}`).join('\n\n');
  o.health_headline = r.headline;
  return o;
}
const out = {};
for (const d of deals) { out[d.id] = { name: d.name, ...render(assessHealth(d, cfg, now), d) }; }
console.log(JSON.stringify(out, null, 1));
