'use strict';
/**
 * Vercel function: GET /api/card/health?dealId=...  (rewritten in vercel.json)
 * Serves the deal-health JSON the HubSpot card reads. Needs header
 * x-health-key to equal the HEALTH_API_KEY env var.
 *
 * Data comes from examples/live-deals.json (a snapshot). Swap in the HubSpot
 * adapter once a HUBSPOT_ACCESS_TOKEN env var is set.
 */
const { assessHealth } = require('../backend/src/engine/health');
const { loadConfig } = require('../backend/src/config');
const deals = require('../examples/live-deals.json').deals;

module.exports = (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'x-health-key');
  if (req.method === 'OPTIONS') return res.status(204).end();
  const key = process.env.HEALTH_API_KEY;
  if (!key || req.headers['x-health-key'] !== key) return res.status(401).json({ error: 'unauthorized' });
  const dealId = String(req.query.dealId || req.query.associatedObjectId || '');
  if (!dealId) return res.status(400).json({ error: 'dealId is required' });
  const deal = deals.find((d) => d.id === dealId);
  if (!deal) return res.status(404).json({ error: `deal ${dealId} not found` });
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(assessHealth(deal, loadConfig(), new Date()));
};
