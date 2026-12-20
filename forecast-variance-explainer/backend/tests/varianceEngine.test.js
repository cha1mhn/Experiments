const test = require('node:test');
const assert = require('node:assert/strict');
const { compareSnapshots, normaliseSnapshot, resolvePeriod } = require('../src/services/varianceEngine');
const { narrate } = require('../src/services/narrator');

const deal = (id, over = {}) => ({
  id, name: `Deal ${id}`, amount: 100000, stageProbability: 0.5,
  closeDate: '2026-02-15', stageName: 'Proposal', ownerName: 'Sam', ...over,
});

const P = { period: '2026-Q1' };

/* ---- the identity the whole tool rests on ---- */

test('every movement summed equals the headline change', () => {
  const prior = [
    deal('1'),
    deal('2', { amount: 50000, stageProbability: 0.2 }),
    deal('3', { amount: 80000, stageProbability: 0.9 }),
    deal('4', { amount: 30000, stageProbability: 0.6 }),
  ];
  const current = [
    deal('1', { amount: 120000, stageProbability: 0.7 }),       // grew and advanced
    deal('2', { amount: 50000, stageProbability: 0.2, closeDate: '2026-05-01' }), // slipped out
    deal('3', { amount: 80000, stageProbability: 1, stageName: 'Closed Won' }),   // won, in period
    deal('5', { amount: 65000, stageProbability: 0.4 }),         // added
    // deal 4 gone entirely
  ];

  const r = compareSnapshots(prior, current, P);
  const contributed = r.movements.reduce((s, m) => s + m.impact, 0);

  assert.ok(r.reconciles, `should reconcile, residual ${r.residual}`);
  assert.ok(Math.abs(contributed - r.totals.delta) < 0.005);
});

test('reconciles across a thousand random moves', () => {
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

  for (let trial = 0; trial < 50; trial++) {
    const prior = [], current = [];
    for (let i = 0; i < 20; i++) {
      const id = String(i);
      const base = deal(id, { amount: Math.round(rnd() * 200000), stageProbability: rnd() });
      if (rnd() > 0.15) prior.push(base);
      if (rnd() > 0.15) {
        current.push(deal(id, {
          amount: Math.round(rnd() * 200000),
          stageProbability: rnd(),
          closeDate: rnd() > 0.2 ? '2026-02-15' : '2026-07-01',
        }));
      }
    }
    const r = compareSnapshots(prior, current, P);
    assert.ok(r.reconciles, `trial ${trial} left residual ${r.residual}`);
  }
});

/* ---- the decomposition ---- */

test('splits a change into amount, probability and mix', () => {
  const prior = [deal('1', { amount: 100000, stageProbability: 0.5 })];     // 50,000
  const current = [deal('1', { amount: 120000, stageProbability: 0.75 })];  // 90,000

  const r = compareSnapshots(prior, current, P);
  const m = r.movements[0];

  assert.equal(r.totals.delta, 40000);
  assert.equal(m.components.amount, 10000);       // 20,000 × 0.5
  assert.equal(m.components.probability, 25000);  // 100,000 × 0.25
  assert.equal(m.components.mix, 5000);           // 20,000 × 0.25
  assert.equal(m.impact, 40000);
});

test('a new deal contributes its whole weighted value', () => {
  const r = compareSnapshots([], [deal('1', { amount: 40000, stageProbability: 0.25 })], P);
  assert.equal(r.totals.delta, 10000);
  assert.equal(r.movements[0].reason, 'added');
  assert.equal(r.movements[0].components.entry, 10000);
});

/* ---- classification ---- */

test('names the reason a deal moved', () => {
  const cases = [
    [[deal('1')], [deal('1', { closeDate: '2026-08-01' })], 'slipped_out'],
    [[deal('1', { closeDate: '2026-08-01' })], [deal('1')], 'pulled_in'],
    [[deal('1')], [deal('1', { stageProbability: 1, stageName: 'Closed Won' })], 'won'],
    [[deal('1')], [], 'lost'],
    [[], [deal('1')], 'added'],
    [[deal('1')], [deal('1', { stageProbability: 0.8 })], 'advanced'],
    [[deal('1')], [deal('1', { stageProbability: 0.3 })], 'regressed'],
    [[deal('1')], [deal('1', { amount: 150000 })], 'grew'],
    [[deal('1')], [deal('1', { amount: 60000 })], 'shrank'],
    [[deal('1')], [deal('1', { closeDate: '2026-03-20' })], 'slipped_within'],
  ];
  for (const [prior, current, expected] of cases) {
    const r = compareSnapshots(prior, current, P);
    assert.equal(r.movements[0].reason, expected, `expected ${expected}`);
  }
});

test('a deal outside the period at both ends is ignored', () => {
  const out = deal('9', { closeDate: '2026-11-01' });
  const r = compareSnapshots([out], [deal('9', { closeDate: '2026-12-01', amount: 999999 })], P);
  assert.equal(r.movements.length, 0);
  assert.equal(r.totals.delta, 0);
});

test('a closed-won deal still inside the period counts as won, not as a departure', () => {
  const r = compareSnapshots(
    [deal('1', { amount: 100000, stageProbability: 0.5 })],
    [deal('1', { amount: 100000, stageProbability: 1, stageName: 'Closed Won' })],
    P,
  );
  assert.equal(r.movements[0].reason, 'won');
  assert.equal(r.movements[0].impact, 50000);
});

/* ---- period handling ---- */

test('resolves quarter and month keys', () => {
  const q = resolvePeriod('2026-Q1');
  assert.equal(q.start.toISOString().slice(0, 10), '2026-01-01');
  assert.equal(q.end.toISOString().slice(0, 10), '2026-03-31');

  const m = resolvePeriod('2026-02');
  assert.equal(m.start.toISOString().slice(0, 10), '2026-02-01');
  assert.equal(m.end.toISOString().slice(0, 10), '2026-02-28');

  assert.throws(() => resolvePeriod('last quarter'), /unrecognised period/);
});

test('with no period, every deal counts', () => {
  const r = compareSnapshots([], [deal('1', { closeDate: '2031-01-01' })], {});
  assert.equal(r.movements.length, 1);
});

/* ---- input handling ---- */

test('reads the forecasting tool payload and raw HubSpot alike', () => {
  const fromTool = normaliseSnapshot({ deals: [deal('1')], generatedAt: '2026-02-01T00:00:00Z' });
  assert.equal(fromTool.deals[0].weighted, 50000);
  assert.equal(fromTool.takenAt, '2026-02-01T00:00:00Z');

  const fromHubspot = normaliseSnapshot([{
    id: '7',
    properties: { dealname: 'Acme', amount: '25000', hs_deal_stage_probability: '0.4', closedate: '2026-02-01' },
  }]);
  assert.equal(fromHubspot.deals[0].name, 'Acme');
  assert.equal(fromHubspot.deals[0].weighted, 10000);
});

test('refuses snapshots it cannot trust', () => {
  assert.throws(() => normaliseSnapshot(null), /required/);
  assert.throws(() => normaliseSnapshot({ nope: 1 }), /deals array/);
  assert.throws(() => normaliseSnapshot([deal('1'), deal('1')]), /duplicate deal id/);
  assert.throws(() => normaliseSnapshot([{ name: 'no id' }]), /needs an id/);
});

test('a missing amount or probability is zero, not NaN', () => {
  const r = compareSnapshots([], [{ id: '1', name: 'Blank', closeDate: '2026-02-01' }], P);
  assert.equal(r.totals.current, 0);
  assert.ok(r.reconciles);
});

/* ---- materiality ---- */

test('small moves are rolled up rather than listed', () => {
  const prior = [deal('big', { amount: 1000000, stageProbability: 0.5 })];
  const current = [
    deal('big', { amount: 1000000, stageProbability: 0.9 }),
    ...Array.from({ length: 6 }, (_, i) => deal(`small${i}`, { amount: 1000, stageProbability: 0.1 })),
  ];
  const r = compareSnapshots(prior, current, P);
  assert.equal(r.material.length, 1);
  assert.equal(r.immaterialCount, 6);
  assert.ok(r.reconciles);
});

/* ---- the narrative ---- */

test('narrates the direction, the drivers and the deals', () => {
  const prior = [deal('1', { name: 'Northwind', amount: 200000, stageProbability: 0.5 })];
  const current = [
    deal('1', { name: 'Northwind', amount: 200000, stageProbability: 0.9 }),
    deal('2', { name: 'Initech', amount: 100000, stageProbability: 0.3 }),
  ];
  const n = narrate(compareSnapshots(prior, current, P));

  assert.match(n.headline, /up/);
  assert.match(n.headline, /2026-Q1/);
  assert.ok(n.bullets.some((b) => b.includes('Northwind')));
  assert.ok(n.bullets.some((b) => b.includes('Initech')));
  assert.ok(n.drivers.length > 0);
  assert.equal(n.caveat, null);
});

test('narrates a fall without pretending it is good news', () => {
  const n = narrate(compareSnapshots([deal('1')], [], P));
  assert.match(n.headline, /down/);
  assert.match(n.text, /Taking off it/);
});

test('says so plainly when nothing moved', () => {
  const n = narrate(compareSnapshots([deal('1')], [deal('1')], P));
  assert.match(n.headline, /flat/);
  assert.match(n.text, /No deal moved/);
});

test('the bullets a reader adds up land on the headline', () => {
  /* More material deals than the bullet list shows, so the roll-up line has to
     absorb the remainder. A VP who totals the bullets must get the headline. */
  const prior = Array.from({ length: 12 }, (_, i) =>
    deal(`d${i}`, { amount: 100000 + i * 10000, stageProbability: 0.5 }));
  const current = Array.from({ length: 12 }, (_, i) =>
    deal(`d${i}`, { amount: 100000 + i * 10000, stageProbability: i % 2 ? 0.8 : 0.2 }));

  const report = compareSnapshots(prior, current, P);
  const n = narrate(report);

  const money = (s) => {
    const m = s.match(/([+−])£([\d,]+)/);
    return m ? (m[1] === '−' ? -1 : 1) * Number(m[2].replace(/,/g, '')) : 0;
  };
  const bulletTotal = n.bullets.reduce((s, b) => s + money(b), 0);

  assert.ok(n.bullets.length <= 6, 'five deals plus a roll-up line');
  assert.equal(bulletTotal, report.totals.delta);
});

test('rounding drift is reported, not hidden in the residual', () => {
  const prior = Array.from({ length: 30 }, (_, i) =>
    deal(`d${i}`, { amount: 33333.33 + i, stageProbability: 1 / 3 }));
  const current = Array.from({ length: 30 }, (_, i) =>
    deal(`d${i}`, { amount: 44444.44 + i, stageProbability: 2 / 3 }));

  const r = compareSnapshots(prior, current, P);
  assert.ok(r.reconciles, `residual ${r.residual}`);
  assert.ok(Math.abs(r.residual) < 1e-6, 'the exact maths leaves no residual');
  assert.ok(Math.abs(r.roundingDrift) < 0.5, 'display rounding drifts only by pence');
});
