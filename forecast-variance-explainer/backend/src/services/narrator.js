/**
 * Narrator
 *
 * Turns a variance report into the paragraph a VP reads on Monday morning.
 *
 * Deterministic by default: same report in, same words out, no API key, no
 * network, no chance of a model inventing a deal. If ANTHROPIC_API_KEY is set
 * the prose can be rewritten by Claude, but only from the numbers the engine
 * already computed, and if that call fails the deterministic text stands. The
 * figures in the narrative always come from the engine, never from a model.
 */

const REASON_PHRASE = {
  won: 'closed won',
  lost: 'lost',
  added: 'new business added',
  slipped_out: 'slipped out of the period',
  slipped_within: 'pushed later in the period',
  pulled_in: 'pulled into the period',
  advanced: 'advanced a stage',
  regressed: 'moved backwards',
  grew: 'grew in value',
  shrank: 'shrank in value',
  unchanged: 'unchanged',
};

/* Reasons grouped the way a sales leader thinks about them. */
const GOOD = new Set(['won', 'added', 'pulled_in', 'advanced', 'grew']);
const BAD = new Set(['lost', 'slipped_out', 'slipped_within', 'regressed', 'shrank']);

/**
 * @param {object} report  output of compareSnapshots
 * @param {object} [options] { currency = 'GBP', locale = 'en-GB', topDeals = 5 }
 * @returns {{ headline: string, summary: string, bullets: string[], drivers: object[], text: string }}
 */
function narrate(report, options = {}) {
  const { currency = 'GBP', locale = 'en-GB', topDeals = 5 } = options;
  const money = (n) => formatMoney(n, currency, locale);
  const signed = (n) => `${n >= 0 ? '+' : '−'}${money(Math.abs(n))}`;

  const { totals, material, byReason } = report;
  const periodLabel = report.period?.key ? ` for ${report.period.key}` : '';

  /* ---- headline ---- */
  const direction = totals.delta > 0 ? 'up' : totals.delta < 0 ? 'down' : 'flat';
  const pctText = totals.deltaPct === null ? '' : ` (${totals.deltaPct > 0 ? '+' : ''}${totals.deltaPct}%)`;
  const headline = direction === 'flat'
    ? `Forecast${periodLabel} is flat at ${money(totals.current)}.`
    : `Forecast${periodLabel} is ${direction} ${money(Math.abs(totals.delta))}${pctText}, `
      + `from ${money(totals.prior)} to ${money(totals.current)}.`;

  /* ---- what drove it ---- */
  const drivers = byReason
    .filter((r) => Math.abs(r.impact) > 0.005)
    .map((r) => ({
      reason: r.key,
      phrase: REASON_PHRASE[r.key] || r.key,
      impact: r.impact,
      count: r.count,
      direction: r.impact >= 0 ? 'up' : 'down',
    }));

  const ups = drivers.filter((d) => d.impact > 0);
  const downs = drivers.filter((d) => d.impact < 0);

  const summaryParts = [];
  if (ups.length) {
    summaryParts.push(`Adding to it: ${listPhrases(ups, money)}.`);
  }
  if (downs.length) {
    summaryParts.push(`Taking off it: ${listPhrases(downs, money)}.`);
  }
  if (!ups.length && !downs.length) {
    summaryParts.push('No deal moved enough to shift the number.');
  }

  /* ---- the deals behind it ---- */
  const shown = material.slice(0, topDeals);
  const bullets = shown.map((m) => {
    const who = m.ownerKey && m.ownerKey !== 'unassigned' ? ` (${m.ownerKey})` : '';
    const why = m.detail ? ` — ${m.detail}` : '';
    return `${m.name}${who}: ${signed(m.impact)}, ${REASON_PHRASE[m.reason] || m.reason}${why}`;
  });

  /* Everything not listed above, so the bullets and the headline tie out. A
     reader who adds the bullets up should land on the total, and anything left
     out has to be named — including material deals pushed past the cut-off. */
  const shownIds = new Set(shown.map((m) => m.id));
  const rest = report.movements.filter((m) => !shownIds.has(m.id));
  const restImpact = rest.reduce((s, m) => s + m.impact, 0);

  if (rest.length) {
    bullets.push(
      `${rest.length} other ${rest.length === 1 ? 'move' : 'moves'}: `
      + `${signed(restImpact)} between them`,
    );
  }

  /* ---- the honest caveat ---- */
  const caveat = report.reconciles
    ? null
    : `Heads up: the deal-level moves account for ${money(totals.delta - report.residual)} of the `
      + `${money(totals.delta)} change, leaving ${money(report.residual)} unexplained. Treat the breakdown as partial.`;

  const text = [
    headline,
    summaryParts.join(' '),
    bullets.length ? bullets.map((b) => `• ${b}`).join('\n') : null,
    caveat,
  ].filter(Boolean).join('\n\n');

  return { headline, summary: summaryParts.join(' '), bullets, drivers, caveat, text };
}

function listPhrases(drivers, money) {
  const parts = drivers
    .slice(0, 4)
    .map((d) => `${d.phrase} ${money(Math.abs(d.impact))} across ${d.count} ${d.count === 1 ? 'deal' : 'deals'}`);
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function formatMoney(n, currency, locale) {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency', currency, maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return `${Math.round(n).toLocaleString('en-GB')}`;
  }
}

/* ---- optional Claude polish ---- */

/**
 * Rewrites the deterministic narrative in a warmer register. Every figure is
 * supplied; the model is told not to introduce any. Returns the deterministic
 * text unchanged if no key is configured or the call fails for any reason.
 */
async function polish(report, narrative, options = {}) {
  const apiKey = options.apiKey || process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { ...narrative, polished: false };

  const model = options.model || process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
  const prompt = [
    'You rewrite a weekly sales forecast variance note for a VP of Sales.',
    '',
    'Rules:',
    '- Use only the figures and deal names given below. Introduce no new numbers, names or causes.',
    '- Lead with the headline change. Then why it moved. Then the deals behind it.',
    '- Plain English, no jargon, no filler, no greeting and no sign-off.',
    '- Under 180 words. Keep the bullet list as bullets.',
    '',
    'The note to rewrite:',
    narrative.text,
  ].join('\n');

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: 700,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(options.timeoutMs || 20000),
    });

    if (!res.ok) return { ...narrative, polished: false, polishError: `HTTP ${res.status}` };

    const body = await res.json();
    const out = (body.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim();
    if (!out) return { ...narrative, polished: false, polishError: 'empty response' };

    return { ...narrative, text: out, deterministicText: narrative.text, polished: true, model };
  } catch (e) {
    return { ...narrative, polished: false, polishError: e.message };
  }
}

module.exports = { narrate, polish, REASON_PHRASE };
