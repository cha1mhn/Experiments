'use strict';

const { readFileSync } = require('node:fs');
const { normalizeDeal } = require('./schema');

/**
 * Reads deals from a JSON file in the canonical shape.
 *
 * Two jobs: it makes the tool runnable with no CRM at all (try it on
 * examples/deals.json before you hand it a token), and it is the template
 * anyone writing a Salesforce or Pipedrive adapter works back from.
 */
class FileAdapter {
  constructor({ path }) {
    if (!path) throw new Error('FileAdapter needs a path');
    this.path = path;
  }

  async fetchDeals(materiality, now = new Date()) {
    const raw = JSON.parse(readFileSync(this.path, 'utf8'));
    const deals = (Array.isArray(raw) ? raw : raw.deals).map(normalizeDeal);
    return deals.filter((d) => matches(d, materiality, now)).slice(0, materiality.maxDeals);
  }
}

function matches(deal, m, now) {
  if (m.scope !== 'all' && deal.isClosed) return false;
  if (m.scope === 'open-this-quarter') {
    if (!deal.closeDate) return false;
    const d = new Date(deal.closeDate);
    const q = Math.floor(now.getUTCMonth() / 3);
    const start = new Date(Date.UTC(now.getUTCFullYear(), q * 3, 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), q * 3 + 3, 0, 23, 59, 59, 999));
    if (d < start || d > end) return false;
  }
  if (m.minAmount > 0 && (deal.amount ?? 0) < m.minAmount) return false;
  if (m.stages?.length && !m.stages.includes(deal.stage)) return false;
  return true;
}

module.exports = { FileAdapter };
