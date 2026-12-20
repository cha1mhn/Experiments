const express = require('express');
const { compareSnapshots } = require('../services/varianceEngine');
const { narrate, polish } = require('../services/narrator');
const { SnapshotStore } = require('../services/snapshotStore');
const log = require('../utils/logger');

const router = express.Router();
const store = new SnapshotStore();

/** POST /api/variance/snapshots — store this week's forecast. */
router.post('/snapshots', async (req, res) => {
  try {
    const { snapshot, period, takenOn } = req.body || {};
    if (!snapshot) return res.status(400).json({ error: 'body must include a snapshot' });
    const saved = await store.save(snapshot, { period, takenOn });
    log.info('snapshot saved', saved);
    res.status(201).json(saved);
  } catch (e) {
    log.error('snapshot save failed', { error: e.message });
    res.status(400).json({ error: e.message });
  }
});

/** GET /api/variance/snapshots?period= — capture dates held. */
router.get('/snapshots', async (req, res) => {
  try {
    res.json({ period: req.query.period || 'all', dates: await store.list(req.query.period) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * GET /api/variance?period=&from=&to=&explain=
 *
 * With no dates, compares the two most recent snapshots — this Monday against
 * last. explain=claude asks for the Claude rewrite, which silently falls back
 * to the deterministic text when no key is set.
 */
router.get('/', async (req, res) => {
  try {
    const { period, from, to, explain, currency, materialityPct } = req.query;

    let prior, current;
    if (from || to) {
      if (!from || !to) return res.status(400).json({ error: 'give both from and to, or neither' });
      prior = await store.load(period, from);
      current = await store.load(period, to);
      if (!prior) return res.status(404).json({ error: `no snapshot for ${from}` });
      if (!current) return res.status(404).json({ error: `no snapshot for ${to}` });
    } else {
      ({ prior, current } = await store.latestPair(period));
      if (!prior || !current) {
        return res.status(409).json({
          error: 'need at least two snapshots before a variance can be explained',
          dates: await store.list(period),
        });
      }
    }

    const report = compareSnapshots(prior.snapshot, current.snapshot, {
      period,
      materialityPct: materialityPct ? parseFloat(materialityPct) : undefined,
    });
    report.priorTakenOn = prior.takenOn;
    report.currentTakenOn = current.takenOn;

    let narrative = narrate(report, { currency });
    if (explain === 'claude') narrative = await polish(report, narrative);

    res.json({ report, narrative });
  } catch (e) {
    log.error('variance failed', { error: e.message });
    res.status(400).json({ error: e.message });
  }
});

/** POST /api/variance/compare — compare two payloads directly, nothing stored. */
router.post('/compare', async (req, res) => {
  try {
    const { prior, current, period, explain, currency, materialityPct } = req.body || {};
    if (!prior || !current) return res.status(400).json({ error: 'body must include prior and current' });

    const report = compareSnapshots(prior, current, { period, materialityPct });
    let narrative = narrate(report, { currency });
    if (explain === 'claude') narrative = await polish(report, narrative);

    res.json({ report, narrative });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

module.exports = router;
