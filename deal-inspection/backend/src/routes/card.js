'use strict';

const express = require('express');
const { loadConfig } = require('../config');
const { createAdapter } = require('../adapters');
const { inspectDeal, isFlagged } = require('../engine/inspect');
const { QUESTIONS } = require('../engine/questions');
const { assessHealth } = require('../engine/health');
const { logger } = require('../utils/logger');

const router = express.Router();

/**
 * The CRM card endpoint HubSpot calls when a deal record is opened.
 *
 * Returns the inspection for that one deal. Read-only: nothing is written back
 * to the record, so a rep sees the questions without the system quietly
 * grading them into a field their manager filters on.
 */
router.get('/deal', async (req, res) => {
  const dealId = String(req.query.associatedObjectId || req.query.dealId || '');
  if (!dealId) return res.status(400).json({ error: 'associatedObjectId is required' });

  try {
    const config = loadConfig();
    const adapter = createAdapter('hubspot');
    // scope 'all' so a record is inspectable whatever its close date.
    const deals = await adapter.fetchDeals(
      { ...config.materiality, scope: 'all', minAmount: 0, stages: null, maxDeals: 1, dealIds: [dealId] },
      new Date(),
    );
    const deal = deals.find((d) => d.id === dealId);
    if (!deal) return res.json(emptyCard(dealId));

    const result = await inspectDeal(deal, config, new Date());
    res.json(toCard(result, config));
  } catch (err) {
    logger.error('card inspection failed', { dealId, error: err.message });
    // A card that 500s renders as a broken panel on the record. Degrade visibly.
    res.status(200).json({
      results: [{
        objectId: Number(dealId) || 0,
        title: 'Deal inspection unavailable',
        properties: [{ label: 'Error', dataType: 'STRING', value: err.message.slice(0, 200) }],
      }],
    });
  }
});

/**
 * Deal health for the UI-extension card: JSON built for charts, not the legacy
 * property-row payload. Read-only.
 *
 * DEAL_HEALTH_FILE=path/to/deals.json serves the same endpoint from a file, so
 * the card can be built and demoed with no HubSpot token.
 */
router.get('/health', async (req, res) => {
  const dealId = String(req.query.dealId || req.query.associatedObjectId || '');
  if (!dealId) return res.status(400).json({ error: 'dealId is required' });

  try {
    const config = loadConfig();
    const file = process.env.DEAL_HEALTH_FILE;
    const adapter = file ? createAdapter('file', { path: file }) : createAdapter('hubspot');
    const now = process.env.DEAL_HEALTH_NOW ? new Date(process.env.DEAL_HEALTH_NOW) : new Date();
    const deals = await adapter.fetchDeals(
      { ...config.materiality, scope: 'all', minAmount: 0, stages: null, maxDeals: file ? 500 : 1, dealIds: [dealId] },
      now,
    );
    const deal = deals.find((d) => d.id === dealId);
    if (!deal) return res.status(404).json({ error: `deal ${dealId} not found or not readable` });
    res.json(assessHealth(deal, config, now));
  } catch (err) {
    logger.error('health failed', { dealId, error: err.message });
    res.status(502).json({ error: 'deal health unavailable', detail: err.message.slice(0, 200) });
  }
});

const MARK = { yes: '✅', partial: '🟡', no: '❌', unknown: '·' };

function toCard(result, config) {
  const flagged = isFlagged(result, config);
  return {
    results: [{
      objectId: Number(result.deal.id) || 0,
      title: `Inspection score ${result.score.score} of ${result.score.assessed} assessed`,
      properties: [
        {
          label: 'Verdict',
          dataType: 'STRING',
          value: flagged
            ? `Needs a conversation — ${result.failed.length} question(s) failed`
            : 'Survived inspection',
        },
        ...QUESTIONS.map((q) => {
          const a = result.answers[q.key];
          return {
            label: `${MARK[a.verdict]} ${q.number}. ${q.question}`,
            dataType: 'STRING',
            value: a.evidence,
          };
        }),
      ],
    }],
  };
}

function emptyCard(dealId) {
  return {
    results: [{
      objectId: Number(dealId) || 0,
      title: 'Not inspected',
      properties: [{
        label: 'Reason',
        dataType: 'STRING',
        value: 'This deal could not be read with the configured token.',
      }],
    }],
  };
}

module.exports = router;
