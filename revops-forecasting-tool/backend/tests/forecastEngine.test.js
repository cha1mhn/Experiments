'use strict';

const { buildForecast } = require('../src/services/forecastEngine');

/**
 * The suite runs with TZ=UTC (set in the npm script). The engine buckets deals
 * by local-time month and quarter, so without a pinned zone these assertions
 * would pass in London and fail in New York.
 */

const DAY = 86400000;
const NOW = Date.now();
const future = (days) => new Date(NOW + days * DAY).toISOString();
const past = (days) => new Date(NOW - days * DAY).toISOString();

const STAGES = [
  { id: 'appointmentscheduled', label: 'Appointment Scheduled', probability: 0.2 },
  { id: 'qualifiedtobuy', label: 'Qualified To Buy', probability: 0.4 },
  { id: 'contractsent', label: 'Contract Sent', probability: 0.9 },
  { id: 'closedwon', label: 'Closed Won', probability: 1 },
  { id: 'closedlost', label: 'Closed Lost', probability: 0 },
];

/** A HubSpot-shaped deal. Amounts arrive as strings from the API, as here. */
const deal = (id, props = {}) => ({
  id,
  properties: {
    dealname: `Deal ${id}`,
    amount: '10000',
    dealstage: 'qualifiedtobuy',
    closedate: future(30),
    hubspot_owner_id: '1',
    ...props,
  },
});

describe('normalisation', () => {
  test('parses string amounts and multiplies by stage probability', () => {
    const f = buildForecast([deal('1', { amount: '25000', dealstage: 'contractsent' })], STAGES);
    expect(f.deals[0].amount).toBe(25000);
    expect(f.deals[0].weightedAmount).toBe(22500);
  });

  test('a missing or unparseable amount becomes zero rather than NaN', () => {
    const f = buildForecast([
      deal('1', { amount: undefined }),
      deal('2', { amount: 'not a number' }),
    ], STAGES);
    expect(f.deals.map((d) => d.amount)).toEqual([0, 0]);
    expect(f.summary.totalPipelineValue).toBe(0);
    expect(Number.isNaN(f.summary.forecastedRevenue)).toBe(false);
  });

  test("the deal's own probability wins over the stage default", () => {
    const f = buildForecast(
      [deal('1', { dealstage: 'qualifiedtobuy', hs_deal_stage_probability: '0.75' })],
      STAGES,
    );
    expect(f.deals[0].stageProbability).toBe(0.75);
    expect(f.deals[0].weightedAmount).toBe(7500);
  });

  test('a stage the pipeline does not define falls back to the raw stage id', () => {
    const f = buildForecast([deal('1', { dealstage: 'custom_stage' })], STAGES);
    expect(f.deals[0].stageName).toBe('custom_stage');
    expect(f.deals[0].stageProbability).toBe(0);
  });

  test('an unnamed deal still gets a label', () => {
    const f = buildForecast([deal('1', { dealname: undefined })], STAGES);
    expect(f.deals[0].name).toBe('Unnamed Deal');
  });

  test('forecast category is lower-cased and defaults to pipeline', () => {
    const f = buildForecast([
      deal('1', { hs_forecast_category: 'COMMIT' }),
      deal('2', {}),
    ], STAGES);
    expect(f.deals[0].forecastCategory).toBe('commit');
    expect(f.deals[1].forecastCategory).toBe('pipeline');
  });
});

describe('which deals count as open', () => {
  test('deals that already closed by date are excluded', () => {
    const f = buildForecast([deal('1', { closedate: past(1) }), deal('2')], STAGES);
    expect(f.deals.map((d) => d.id)).toEqual(['2']);
    expect(f.summary.openDealCount).toBe(1);
  });

  test('a deal with no close date is excluded rather than guessed at', () => {
    const f = buildForecast([deal('1', { closedate: undefined })], STAGES);
    expect(f.summary.openDealCount).toBe(0);
    expect(f.summary.forecastedRevenue).toBe(0);
  });

  test('closed-lost deals are excluded', () => {
    const f = buildForecast([
      deal('1', { dealstage: 'closedlost', hs_deal_stage_probability: '0' }),
      deal('2'),
    ], STAGES);
    expect(f.deals.map((d) => d.id)).toEqual(['2']);
  });

  test('DEFECT: a closed-won deal dated in the future is counted as open pipeline', () => {
    // Documented, not endorsed. isClosed is computed but never used to filter,
    // so won revenue with a forward close date is forecast a second time at
    // 100% weight. See the note in the PR that added this suite.
    const f = buildForecast([
      deal('1', { dealstage: 'closedwon', hs_deal_stage_probability: '1', amount: '50000' }),
    ], STAGES);
    expect(f.summary.openDealCount).toBe(1);
    expect(f.summary.weightedPipeline).toBe(50000);
  });
});

describe('weighted pipeline', () => {
  test('sums amount times probability across open deals', () => {
    const f = buildForecast([
      deal('1', { amount: '10000', dealstage: 'qualifiedtobuy' }),   // 0.4 → 4000
      deal('2', { amount: '20000', dealstage: 'contractsent' }),     // 0.9 → 18000
    ], STAGES, 'weighted');
    expect(f.summary.forecastedRevenue).toBe(22000);
    expect(f.summary.totalPipelineValue).toBe(30000);
  });

  test('is the default when no method is named', () => {
    const deals = [deal('1', { amount: '10000' })];
    expect(buildForecast(deals, STAGES).summary.forecastedRevenue)
      .toBe(buildForecast(deals, STAGES, 'weighted').summary.forecastedRevenue);
  });

  test('an unrecognised method falls back to weighted rather than returning nothing', () => {
    const deals = [deal('1', { amount: '10000' })];
    expect(buildForecast(deals, STAGES, 'nonsense').summary.forecastedRevenue).toBe(4000);
  });
});

describe('category forecast', () => {
  test('applies the category weights, not the stage probability', () => {
    const f = buildForecast([
      deal('1', { amount: '10000', hs_forecast_category: 'commit' }),     // 0.9 → 9000
      deal('2', { amount: '10000', hs_forecast_category: 'best_case' }),  // 0.5 → 5000
      deal('3', { amount: '10000', hs_forecast_category: 'pipeline' }),   // 0.2 → 2000
      deal('4', { amount: '10000', hs_forecast_category: 'omit' }),       // 0   → 0
    ], STAGES, 'category');
    expect(f.summary.forecastedRevenue).toBe(16000);
  });

  test('omit contributes nothing but still counts as open pipeline', () => {
    const f = buildForecast([deal('1', { amount: '10000', hs_forecast_category: 'omit' })], STAGES, 'category');
    expect(f.summary.forecastedRevenue).toBe(0);
    expect(f.summary.totalPipelineValue).toBe(10000);
  });

  test('an unknown category falls back to the stage probability', () => {
    const f = buildForecast(
      [deal('1', { amount: '10000', dealstage: 'contractsent', hs_forecast_category: 'maybe_someday' })],
      STAGES, 'category',
    );
    expect(f.summary.forecastedRevenue).toBe(9000);
  });
});

describe('historical win-rate forecast', () => {
  const closed = (stage, won) => ({
    properties: { dealstage: stage, hs_deal_stage_probability: won ? '1' : '0', amount: '1000' },
  });

  test('uses the observed win rate for the stage', () => {
    // 3 of 4 qualified deals were won → 0.75, not the stage's nominal 0.4.
    const historicalDeals = [
      closed('qualifiedtobuy', true), closed('qualifiedtobuy', true),
      closed('qualifiedtobuy', true), closed('qualifiedtobuy', false),
    ];
    const f = buildForecast(
      [deal('1', { amount: '10000', dealstage: 'qualifiedtobuy' })],
      STAGES, 'historical', { historicalDeals },
    );
    expect(f.summary.forecastedRevenue).toBe(7500);
  });

  test('a stage with no history keeps its nominal probability', () => {
    const f = buildForecast(
      [deal('1', { amount: '10000', dealstage: 'contractsent' })],
      STAGES, 'historical', { historicalDeals: [closed('qualifiedtobuy', true)] },
    );
    expect(f.summary.forecastedRevenue).toBe(9000);
  });

  test('no history at all degrades to the weighted result', () => {
    const deals = [deal('1', { amount: '10000', dealstage: 'contractsent' })];
    expect(buildForecast(deals, STAGES, 'historical', { historicalDeals: [] }).summary.forecastedRevenue)
      .toBe(buildForecast(deals, STAGES, 'weighted').summary.forecastedRevenue);
  });

  test('a stage that never closed won forecasts zero from it', () => {
    const f = buildForecast(
      [deal('1', { amount: '10000', dealstage: 'qualifiedtobuy' })],
      STAGES, 'historical',
      { historicalDeals: [closed('qualifiedtobuy', false), closed('qualifiedtobuy', false)] },
    );
    expect(f.summary.forecastedRevenue).toBe(0);
  });

  test('historical rows with no stage are ignored, not counted as a stage of their own', () => {
    const f = buildForecast(
      [deal('1', { amount: '10000', dealstage: 'qualifiedtobuy' })],
      STAGES, 'historical',
      { historicalDeals: [{ properties: { hs_deal_stage_probability: '1' } }, closed('qualifiedtobuy', true)] },
    );
    expect(f.summary.forecastedRevenue).toBe(10000);
  });
});

describe('trend forecast', () => {
  const won = (closedate, amount) => ({
    properties: { hs_deal_stage_probability: '1', closedate, amount: String(amount) },
  });

  test('projects the next period from a rising line', () => {
    // 100, 200, 300 across three months → next month 400.
    const historicalDeals = [
      won('2026-01-15', 100), won('2026-02-15', 200), won('2026-03-15', 300),
    ];
    const f = buildForecast([], STAGES, 'trend', { period: 'monthly', historicalDeals });
    expect(f.summary.forecastedRevenue).toBeCloseTo(400, 6);
  });

  test('sums several wins landing in the same period', () => {
    const historicalDeals = [
      won('2026-01-10', 50), won('2026-01-20', 50), won('2026-02-15', 200),
    ];
    const f = buildForecast([], STAGES, 'trend', { period: 'monthly', historicalDeals });
    expect(f.summary.forecastedRevenue).toBeCloseTo(300, 6);
  });

  test('never projects negative revenue from a collapsing trend', () => {
    const historicalDeals = [won('2026-01-15', 500), won('2026-02-15', 100)];
    const f = buildForecast([], STAGES, 'trend', { period: 'monthly', historicalDeals });
    expect(f.summary.forecastedRevenue).toBe(0);
  });

  test('fewer than two periods of history yields zero, not a line through one point', () => {
    const f = buildForecast([], STAGES, 'trend', {
      period: 'monthly', historicalDeals: [won('2026-01-15', 100)],
    });
    expect(f.summary.forecastedRevenue).toBe(0);
  });

  test('open deals are not mistaken for revenue', () => {
    const historicalDeals = [
      won('2026-01-15', 100), won('2026-02-15', 200),
      { properties: { hs_deal_stage_probability: '0.9', closedate: '2026-03-15', amount: '999999' } },
    ];
    const f = buildForecast([], STAGES, 'trend', { period: 'monthly', historicalDeals });
    expect(f.summary.forecastedRevenue).toBeCloseTo(300, 6);
  });

  test('a win with no close date cannot be placed and is skipped', () => {
    const historicalDeals = [
      won('2026-01-15', 100), won('2026-02-15', 200),
      { properties: { hs_deal_stage_probability: '1', amount: '5000' } },
    ];
    const f = buildForecast([], STAGES, 'trend', { period: 'monthly', historicalDeals });
    expect(f.summary.forecastedRevenue).toBeCloseTo(300, 6);
  });
});

describe('period buckets', () => {
  test('quarterly keys are year-quarter and sorted oldest first', () => {
    const f = buildForecast([
      { id: 'a', properties: { amount: '100', dealstage: 'qualifiedtobuy', closedate: future(400) } },
      { id: 'b', properties: { amount: '200', dealstage: 'qualifiedtobuy', closedate: future(5) } },
    ], STAGES, 'weighted', { period: 'quarterly' });

    expect(f.periodBuckets.length).toBe(2);
    expect(f.periodBuckets[0].period < f.periodBuckets[1].period).toBe(true);
    expect(f.periodBuckets[0].period).toMatch(/^\d{4}-Q[1-4]$/);
  });

  test('monthly keys are zero-padded so string sorting is date sorting', () => {
    const f = buildForecast([
      { id: 'a', properties: { amount: '100', dealstage: 'qualifiedtobuy', closedate: '2026-09-15' } },
      { id: 'b', properties: { amount: '100', dealstage: 'qualifiedtobuy', closedate: '2026-10-15' } },
    ], STAGES, 'weighted', { period: 'monthly' });

    // Both are in the past relative to a 2026-12 run, so nothing is bucketed —
    // the point is the key format, checked on a future date below.
    const g = buildForecast([
      { id: 'c', properties: { amount: '100', dealstage: 'qualifiedtobuy', closedate: future(10) } },
    ], STAGES, 'weighted', { period: 'monthly' });
    expect(g.periodBuckets[0].period).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/);
    expect(f.periodBuckets).toEqual([]);
  });

  test('a bucket carries its totals and the ids behind them', () => {
    const f = buildForecast([
      deal('1', { amount: '10000', dealstage: 'qualifiedtobuy', closedate: future(3) }),
      deal('2', { amount: '20000', dealstage: 'qualifiedtobuy', closedate: future(4) }),
    ], STAGES, 'weighted', { period: 'quarterly' });

    const bucket = f.periodBuckets.find((b) => b.count === 2);
    expect(bucket.totalAmount).toBe(30000);
    expect(bucket.weightedAmount).toBe(12000);
    expect(bucket.deals).toEqual(['1', '2']);
  });
});

describe('breakdowns', () => {
  test('stages roll up and sort by total value, largest first', () => {
    const f = buildForecast([
      deal('1', { amount: '5000', dealstage: 'qualifiedtobuy' }),
      deal('2', { amount: '50000', dealstage: 'contractsent' }),
      deal('3', { amount: '5000', dealstage: 'qualifiedtobuy' }),
    ], STAGES);

    expect(f.stageBreakdown[0].stageId).toBe('contractsent');
    expect(f.stageBreakdown[1]).toMatchObject({
      stageId: 'qualifiedtobuy', stageName: 'Qualified To Buy', count: 2, totalAmount: 10000, weightedAmount: 4000,
    });
  });

  test('reps roll up and sort by weighted value', () => {
    const f = buildForecast([
      deal('1', { amount: '10000', hubspot_owner_id: 'rep-a', dealstage: 'qualifiedtobuy' }),
      deal('2', { amount: '10000', hubspot_owner_id: 'rep-b', dealstage: 'contractsent' }),
    ], STAGES);
    expect(f.repBreakdown.map((r) => r.ownerId)).toEqual(['rep-b', 'rep-a']);
  });

  test('an unowned deal is attributed to unassigned, not dropped', () => {
    const f = buildForecast([deal('1', { hubspot_owner_id: undefined })], STAGES);
    expect(f.repBreakdown).toHaveLength(1);
    expect(f.repBreakdown[0].ownerId).toBe('unassigned');
  });
});

describe('summary figures', () => {
  test('average deal size is over open deals only', () => {
    const f = buildForecast([
      deal('1', { amount: '10000' }),
      deal('2', { amount: '30000' }),
      deal('3', { amount: '99999', closedate: past(10) }),
    ], STAGES);
    expect(f.summary.averageDealSize).toBe(20000);
  });

  test('an empty pipeline returns zeroes, not NaN or undefined', () => {
    const f = buildForecast([], STAGES);
    expect(f.summary).toMatchObject({
      forecastedRevenue: 0, totalPipelineValue: 0, weightedPipeline: 0,
      openDealCount: 0, averageDealSize: 0, coverage: null,
    });
    expect(f.periodBuckets).toEqual([]);
    expect(f.stageBreakdown).toEqual([]);
  });

  test('coverage is null when nothing has been won, rather than infinity', () => {
    const f = buildForecast([deal('1', { amount: '10000' })], STAGES);
    expect(f.summary.coverage).toBeNull();
  });

  test('coverage is open pipeline over closed-won', () => {
    const f = buildForecast([
      deal('1', { amount: '30000', dealstage: 'qualifiedtobuy' }),
      deal('2', { amount: '10000', dealstage: 'closedwon', hs_deal_stage_probability: '1', closedate: past(5) }),
    ], STAGES);
    expect(f.summary.coverage).toBe(3);
  });

  test('STUB: deal velocity is always null — createdate is never read', () => {
    // The function is a placeholder in the engine. Asserted so that the day it
    // starts returning a number, somebody notices on purpose.
    const f = buildForecast([
      deal('1', { dealstage: 'closedwon', hs_deal_stage_probability: '1', closedate: past(5) }),
    ], STAGES);
    expect(f.summary.avgDealVelocityDays).toBeNull();
  });

  test('the envelope reports back the method and period it used', () => {
    const f = buildForecast([], STAGES, 'category', { period: 'monthly' });
    expect(f.method).toBe('category');
    expect(f.period).toBe('monthly');
    expect(new Date(f.generatedAt).toString()).not.toBe('Invalid Date');
  });
});

describe('robustness', () => {
  test('an empty stage list does not throw', () => {
    expect(() => buildForecast([deal('1')], [])).not.toThrow();
  });

  test('a deal with no properties object at all does not throw', () => {
    const f = buildForecast([{ id: 'bare' }], STAGES);
    expect(f.summary.openDealCount).toBe(0);
  });
});
