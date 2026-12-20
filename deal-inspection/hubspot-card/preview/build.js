#!/usr/bin/env node
'use strict';

/**
 * Renders the deal-health payload for every deal in examples/health-deals.json
 * into one static HTML page, so the card's information design can be judged
 * without a HubSpot portal.
 *
 * It is a LAYOUT PREVIEW. It uses the engine's real output, but HubSpot draws
 * the real card with its own components and cannot take custom CSS, so the
 * production card will look plainer than this.
 *
 *   node hubspot-card/preview/build.js   ->   hubspot-card/preview/preview.html
 */

const { writeFileSync } = require('node:fs');
const path = require('node:path');
const backend = path.resolve(__dirname, '../../backend/src');
const { assessHealth } = require(`${backend}/engine/health`);
const { loadConfig } = require(`${backend}/config`);
const { FileAdapter } = require(`${backend}/adapters/file`);

const COLORS = { healthy: '#0f9d6a', watch: '#d99a06', 'at-risk': '#e8730c', critical: '#d6293e', won: '#0f9d6a', lost: '#6b7785', unknown: '#6b7785' };
const TYPE_COLORS = { email: '#3b6fd4', call: '#7b57d6', meeting: '#0f9d6a', note: '#c6a23a' };
const STATUS_COLORS = { good: '#0f9d6a', warn: '#d99a06', bad: '#d6293e', unknown: '#9aa5b1' };
const PRI = { now: ['#d6293e', '#fdecee'], 'this week': ['#b9770e', '#fdf3dc'], soon: ['#51606f', '#eef1f4'] };
const ICON = { email: '✉', call: '☎', meeting: '▦', task: '☑', note: '✎', edit: '✎' };

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const pct = (n) => `${Math.round(n * 100)}%`;

function ring(score, color) {
  const r = 46; const c = 2 * Math.PI * r; const off = c * (1 - score / 100);
  return `<svg width="124" height="124" viewBox="0 0 124 124" role="img" aria-label="Health score ${score} out of 100">
    <circle cx="62" cy="62" r="${r}" fill="none" stroke="#e8ecf0" stroke-width="12"/>
    <circle cx="62" cy="62" r="${r}" fill="none" stroke="${color}" stroke-width="12" stroke-linecap="round"
      stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}" transform="rotate(-90 62 62)"/>
    <text x="62" y="62" text-anchor="middle" font-size="34" font-weight="700" fill="#1f2d3d">${score}</text>
    <text x="62" y="84" text-anchor="middle" font-size="11" fill="#6b7785">of 100</text></svg>`;
}

function chart(h) {
  const W = 700; const H = 170; const L = 28; const B = 26; const T = 10;
  const weeks = h.timeline; const n = weeks.length;
  const max = Math.max(3, ...weeks.map((w) => w.email + w.call + w.meeting + w.note));
  const bw = (W - L) / n; const y = (v) => T + (H - T - B) * (1 - v / max);
  let bars = ''; let labels = '';
  weeks.forEach((w, i) => {
    let acc = 0;
    for (const t of ['email', 'call', 'meeting', 'note']) {
      if (!w[t]) continue;
      const y0 = y(acc); const y1 = y(acc + w[t]); acc += w[t];
      bars += `<rect x="${(L + i * bw + bw * 0.18).toFixed(1)}" y="${y1.toFixed(1)}" width="${(bw * 0.64).toFixed(1)}" height="${(y0 - y1 - 1).toFixed(1)}" rx="3" fill="${TYPE_COLORS[t]}"><title>${w.label}: ${w[t]} ${t}</title></rect>`;
    }
    labels += `<text x="${(L + i * bw + bw / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#6b7785">${w.label}</text>`;
  });
  const pts = weeks.map((w, i) => `${(L + i * bw + bw / 2).toFixed(1)},${y(w.buyerReplies).toFixed(1)}`).join(' ');
  const dots = weeks.map((w, i) => (w.buyerReplies ? `<circle cx="${(L + i * bw + bw / 2).toFixed(1)}" cy="${y(w.buyerReplies).toFixed(1)}" r="4.5" fill="#fff" stroke="#1f2d3d" stroke-width="2"><title>${w.label}: ${w.buyerReplies} buyer repl${w.buyerReplies === 1 ? 'y' : 'ies'}</title></circle>` : '')).join('');
  const grid = [0, 0.5, 1].map((f) => `<line x1="${L}" x2="${W}" y1="${y(max * f).toFixed(1)}" y2="${y(max * f).toFixed(1)}" stroke="#eef1f4"/><text x="${L - 6}" y="${(y(max * f) + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="#9aa5b1">${Math.round(max * f)}</text>`).join('');
  const legend = Object.entries(TYPE_COLORS).map(([t, c]) => `<span><i style="background:${c}"></i>${t}s</span>`).join('') + '<span><i class="ln"></i>buyer replies</span>';
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Weekly activity, stacked by type, with buyer replies overlaid">${grid}${bars}<polyline points="${pts}" fill="none" stroke="#1f2d3d" stroke-width="2" stroke-linejoin="round"/>${dots}${labels}</svg><div class="legend">${legend}</div>`;
}

function card(h, i) {
  const open = h.score != null; const color = COLORS[h.band];
  const f = h.forecast;
  const forecast = f ? `<section class="tile"><div class="fc">
      <div><span class="k">CRM says</span><b>${pct(f.stageProbability)}</b><div class="bar"><i style="width:${f.stageProbability * 100}%;background:#9aa5b1"></i></div></div>
      <div><span class="k">Behaviour says</span><b style="color:${color}">${pct(f.adjustedProbability)}</b><div class="bar"><i style="width:${f.adjustedProbability * 100}%;background:${color}"></i></div></div>
      <div><span class="k">Expected value</span><b>${money(f.expected)}</b><small>of ${money(f.amount)}</small></div>
      <div><span class="k">Value at risk</span><b style="color:${f.atRisk > 2500 ? '#d6293e' : '#1f2d3d'}">${money(f.atRisk)}</b><small>vs. CRM stage</small></div></div></section>` : '';
  const actions = h.actions.map((a) => {
    const [fg, bg] = PRI[a.priority];
    const extra = a.draft
      ? `<details><summary>Draft: ${esc(a.draft.subject)}</summary><pre>${esc(a.draft.body)}</pre></details>`
      : a.talkTrack ? `<details><summary>Talk track</summary><ul>${a.talkTrack.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></details>` : '';
    return `<div class="act"><div class="n">${a.rank}</div><div class="body">
      <div class="top"><b>${ICON[a.kind] || ''} ${esc(a.title)}</b><span class="pill" style="color:${fg};background:${bg}">${esc(a.priority)}</span></div>
      <p>${esc(a.why)}</p>${extra}</div></div>`;
  }).join('');
  const dims = h.dimensions.map((d) => `<div class="dim"><div class="row"><b>${esc(d.label)}</b><span style="color:${STATUS_COLORS[d.status]}">${d.score == null ? 'not enough data' : esc(d.short)}</span></div>
      <div class="bar tall"><i style="width:${d.score ?? 0}%;background:${STATUS_COLORS[d.status]}"></i></div><p>${esc(d.evidence)}</p></div>`).join('');
  const p = h.pulse;
  return `<article class="card" id="c${i}" ${i ? 'hidden' : ''}>
    <section class="hero tile" style="border-top:4px solid ${color}">
      ${open ? ring(h.score, color) : `<div class="closed" style="background:${color}">${esc(h.bandLabel)}</div>`}
      <div><div class="band" style="color:${color}">${esc(h.bandLabel)}</div><h2>${esc(h.headline)}</h2>
      <div class="meta">${esc(h.dealName)} · ${esc(h.stage)} · ${esc(h.owner || 'unassigned')}${h.amount ? ` · ${money(h.amount)}` : ''}</div></div></section>
    ${forecast}
    <h3>Next best actions</h3>${actions}
    ${open ? `<h3>What is driving the score</h3><section class="tile">${dims}</section>` : ''}
    <h3>Momentum, last ten weeks</h3><section class="tile">${chart(h)}
      <p class="foot">Last touch ${p.lastTouchDaysAgo == null ? 'never' : `${p.lastTouchDaysAgo} days ago`} · last buyer reply ${p.lastBuyerDaysAgo == null ? 'none logged' : `${p.lastBuyerDaysAgo} days ago`} · ${p.contactsEngaged} of ${p.contactsKnown} contacts engaged</p></section>
  </article>`;
}

(async () => {
  const now = new Date();
  const deals = await new FileAdapter({ path: path.resolve(__dirname, '../../examples/health-deals.json') })
    .fetchDeals({ scope: 'all', maxDeals: 50, minAmount: 0 }, now);
  const cfg = loadConfig();
  const results = deals.map((d) => assessHealth(d, cfg, now));
  const tabs = results.map((h, i) => `<button class="tab${i ? '' : ' on'}" data-i="${i}" style="--c:${COLORS[h.band]}"><i></i>${esc(h.dealName.split(' – ')[0])}<small>${h.score ?? h.bandLabel}</small></button>`).join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Deal health card: layout preview</title><style>
*{box-sizing:border-box}body{margin:0;background:#f2f4f7;font:14px/1.45 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif;color:#1f2d3d}
main{max-width:780px;margin:0 auto;padding:20px 16px 48px}.note{font-size:12px;color:#6b7785;margin:0 0 12px}
.tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}.tab{border:1px solid #d5dbe1;background:#fff;border-radius:999px;padding:7px 14px;font:inherit;font-weight:600;cursor:pointer;display:flex;align-items:center;gap:8px;color:#33475b}
.tab i{width:9px;height:9px;border-radius:50%;background:var(--c)}.tab small{font-weight:700;color:var(--c)}.tab.on{background:#1f2d3d;color:#fff;border-color:#1f2d3d}.tab.on small{color:#fff}
.tile{background:#fff;border:1px solid #e1e6eb;border-radius:12px;padding:16px 18px;margin-bottom:12px}h3{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#6b7785;margin:22px 2px 8px}
.hero{display:flex;gap:20px;align-items:center}.hero h2{font-size:22px;line-height:1.2;margin:2px 0 6px}.band{font-weight:700;font-size:12px;letter-spacing:.08em;text-transform:uppercase}.meta{color:#6b7785;font-size:12.5px}
.closed{min-width:124px;height:124px;border-radius:50%;display:grid;place-items:center;color:#fff;font-weight:700;font-size:18px}
.fc{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}.fc .k{display:block;font-size:11.5px;color:#6b7785}.fc b{font-size:24px;display:block;line-height:1.2}.fc small{color:#6b7785;font-size:11.5px}
.bar{height:6px;background:#e8ecf0;border-radius:6px;overflow:hidden;margin-top:6px}.bar.tall{height:8px}.bar i{display:block;height:100%;border-radius:6px}
.act{display:flex;gap:12px;background:#fff;border:1px solid #e1e6eb;border-radius:12px;padding:12px 14px;margin-bottom:8px}.act .n{width:26px;height:26px;border-radius:50%;background:#1f2d3d;color:#fff;display:grid;place-items:center;font-weight:700;font-size:12px;flex:none}
.act .body{flex:1;min-width:0}.top{display:flex;justify-content:space-between;gap:10px;align-items:center}.pill{font-size:11px;font-weight:700;padding:2px 9px;border-radius:999px;white-space:nowrap}
.act p,.dim p{margin:3px 0 0;color:#516173;font-size:13px}details{margin-top:8px;border:1px solid #e1e6eb;border-radius:8px;background:#fafbfc}summary{cursor:pointer;padding:7px 10px;font-weight:600;font-size:12.5px;color:#2e5cb8}
details pre{margin:0;padding:4px 12px 12px;white-space:pre-wrap;font:12.5px/1.5 ui-monospace,Menlo,monospace;color:#33475b}details ul{margin:0;padding:2px 12px 10px 28px;font-size:13px}
.dim{padding:9px 0;border-bottom:1px solid #eef1f4}.dim:last-child{border:0}.dim .row{display:flex;justify-content:space-between;font-size:13px}.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:#516173;margin-top:6px}
.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px}.legend .ln{height:2px;width:14px;background:#1f2d3d;border-radius:0;vertical-align:middle}.foot{margin:8px 0 0;font-size:12px;color:#6b7785}
@media(max-width:640px){.fc{grid-template-columns:repeat(2,1fr)}.hero{flex-direction:column;align-items:flex-start}}
</style></head><body><main>
<p class="note">Layout preview rendered from the real health engine output on ${now.toISOString().slice(0, 10)} (sample data). HubSpot draws the production card with its own components, so expect it to look plainer.</p>
<div class="tabs">${tabs}</div>${results.map(card).join('')}</main>
<script>document.querySelectorAll('.tab').forEach(t=>t.onclick=()=>{document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('on',x===t));document.querySelectorAll('.card').forEach((c,i)=>c.hidden=i!=t.dataset.i)})</script></body></html>`;
  writeFileSync(path.join(__dirname, 'preview.html'), html);
  console.log(`wrote preview.html (${results.length} deals)`);
})();
