'use strict';

/**
 * Exercises the HTTP layer with HubSpot mocked out.
 *
 * The router is mounted on a bare express app rather than importing
 * src/index.js, because that module calls app.listen() at require time and
 * would leave a listening socket open for the whole test run.
 */

jest.mock('../src/services/hubspotClient', () => ({
  fetchDeals: jest.fn(),
  fetchPipelineStages: jest.fn(),
  fetchPipelines: jest.fn(),
  fetchOwners: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const { fetchDeals, fetchPipelineStages } = require('../src/services/hubspotClient');
const { cache } = require('../src/utils/cache');
const forecastRoutes = require('../src/routes/forecast');

const DAY = 86400000;
const future = (d) => new Date(Date.now() + d * DAY).toISOString();

const STAGES = [
  { id: 'qualifiedtobuy', label: 'Qualified To Buy', probability: 0.4 },
  { id: 'contractsent', label: 'Contract Sent', probability: 0.9 },
];

const DEALS = [
  { id: '1', properties: { dealname: 'A', amount: '10000', dealstage: 'qualifiedtobuy', closedate: future(20), hubspot_owner_id: 'rep-a', hs_forecast_category: 'commit' } },
  { id: '2', properties: { dealname: 'B', amount: '20000', dealstage: 'contractsent', closedate: future(40), hubspot_owner_id: 'rep-b' } },
];

function app() {
  const a = express();
  a.use('/api/forecast', forecastRoutes);
  // Mirrors the error handler in src/index.js, so failure responses are tested
  // in the shape the deployed server actually returns.
  a.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  return a;
}

beforeEach(() => {
  cache.flushAll();
  jest.clearAllMocks();
  fetchDeals.mockResolvedValue(DEALS);
  fetchPipelineStages.mockResolvedValue(STAGES);
});
afterAll(() => cache.close());

describe('GET /api/forecast', () => {
  test('returns a weighted forecast by default', async () => {
    const res = await request(app()).get('/api/forecast').expect(200);
    expect(res.body.method).toBe('weighted');
    expect(res.body.period).toBe('quarterly');
    expect(res.body.summary.forecastedRevenue).toBe(22000);   // 4000 + 18000
    expect(res.body.summary.openDealCount).toBe(2);
  });

  test('honours the method and period query params', async () => {
    const res = await request(app()).get('/api/forecast?method=category&period=monthly').expect(200);
    expect(res.body.method).toBe('category');
    expect(res.body.period).toBe('monthly');
    // commit 0.9 × 10000, plus an uncategorised deal falling back to 0.2.
    expect(res.body.summary.forecastedRevenue).toBe(13000);
  });

  test('passes the filters through to HubSpot rather than filtering after the fact', async () => {
    await request(app())
      .get('/api/forecast?ownerId=rep-a&pipelineId=default&startDate=2026-01-01&endDate=2026-03-31')
      .expect(200);

    expect(fetchDeals).toHaveBeenCalledWith(expect.objectContaining({
      ownerId: 'rep-a', pipelineId: 'default', startDate: '2026-01-01', endDate: '2026-03-31',
    }));
    expect(fetchPipelineStages).toHaveBeenCalledWith('default');
  });

  test('only the historical methods pay for a second HubSpot query', async () => {
    await request(app()).get('/api/forecast?method=weighted').expect(200);
    expect(fetchDeals).toHaveBeenCalledTimes(1);

    cache.flushAll();
    jest.clearAllMocks();
    fetchDeals.mockResolvedValue(DEALS);
    fetchPipelineStages.mockResolvedValue(STAGES);

    await request(app()).get('/api/forecast?method=trend').expect(200);
    expect(fetchDeals).toHaveBeenCalledTimes(2);
  });

  test('a repeat request is served from cache without hitting HubSpot again', async () => {
    const a = app();
    await request(a).get('/api/forecast').expect(200);
    await request(a).get('/api/forecast').expect(200);
    expect(fetchDeals).toHaveBeenCalledTimes(1);
  });

  test('a different query is a different cache entry', async () => {
    const a = app();
    await request(a).get('/api/forecast?method=weighted').expect(200);
    await request(a).get('/api/forecast?method=category').expect(200);
    expect(fetchDeals).toHaveBeenCalledTimes(2);
  });

  test('a HubSpot failure surfaces as a 500 and is not cached', async () => {
    fetchDeals.mockRejectedValueOnce(new Error('401 Unauthorized'));
    const a = app();

    const bad = await request(a).get('/api/forecast').expect(500);
    expect(bad.body.error).toMatch(/401/);

    // The next request must retry rather than serve the failure.
    const good = await request(a).get('/api/forecast').expect(200);
    expect(good.body.summary.openDealCount).toBe(2);
  });

  test('an empty portal returns an empty forecast, not an error', async () => {
    fetchDeals.mockResolvedValue([]);
    const res = await request(app()).get('/api/forecast').expect(200);
    expect(res.body.summary.forecastedRevenue).toBe(0);
    expect(res.body.summary.openDealCount).toBe(0);
  });
});

describe('GET /api/forecast/summary', () => {
  test('returns both methodologies for the CRM card', async () => {
    const res = await request(app()).get('/api/forecast/summary').expect(200);
    expect(res.body.weighted.forecastedRevenue).toBe(22000);
    expect(res.body.category.forecastedRevenue).toBe(13000);
    expect(res.body.period).toBe('quarterly');
    expect(Array.isArray(res.body.stageBreakdown)).toBe(true);
  });

  test('builds both forecasts from one pair of HubSpot calls', async () => {
    await request(app()).get('/api/forecast/summary').expect(200);
    expect(fetchDeals).toHaveBeenCalledTimes(1);
    expect(fetchPipelineStages).toHaveBeenCalledTimes(1);
  });

  test('the summary and the full forecast cache separately', async () => {
    const a = app();
    await request(a).get('/api/forecast').expect(200);
    await request(a).get('/api/forecast/summary').expect(200);
    expect(fetchDeals).toHaveBeenCalledTimes(2);
  });

  test('a HubSpot failure surfaces as a 500', async () => {
    fetchPipelineStages.mockRejectedValueOnce(new Error('pipelines unavailable'));
    const res = await request(app()).get('/api/forecast/summary').expect(500);
    expect(res.body.error).toMatch(/pipelines unavailable/);
  });
});
