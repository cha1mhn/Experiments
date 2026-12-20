'use strict';

const express = require('express');
const { loadConfig } = require('../config');
const { createAdapter } = require('../adapters');
const { inspectPipeline } = require('../engine/inspect');
const { renderMarkdown } = require('../report/markdown');
const { QUESTIONS } = require('../engine/questions');
const { logger } = require('../utils/logger');

const router = express.Router();

/** The whole inspected pipeline, as JSON or as the markdown review pack. */
router.get('/pipeline', async (req, res) => {
  try {
    const config = loadConfig();
    if (req.query.scope) config.materiality.scope = String(req.query.scope);
    if (req.query.minAmount) config.materiality.minAmount = Number(req.query.minAmount);
    if (req.query.ai === 'false') config.ai.enabled = false;

    const adapter = createAdapter(String(req.query.adapter || 'hubspot'), { path: process.env.DEALS_FILE });
    const now = new Date();
    const deals = await adapter.fetchDeals(config.materiality, now);
    const report = await inspectPipeline(deals, config, now, { logger });

    if (req.query.format === 'markdown') {
      res.type('text/markdown').send(renderMarkdown(report, config));
      return;
    }
    res.json(report);
  } catch (err) {
    logger.error('pipeline inspection failed', { error: err.message });
    res.status(502).json({ error: err.message });
  }
});

/** What the tool asks, and where each answer can honestly come from. */
router.get('/questions', (_req, res) => res.json({ questions: QUESTIONS }));

module.exports = router;
