'use strict';

require('dotenv').config({ quiet: true });

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const { logger } = require('./utils/logger');
const cardRoutes = require('./routes/card');
const inspectionRoutes = require('./routes/inspection');

const app = express();
const PORT = process.env.PORT || 3002;

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      frameAncestors: ["'self'", 'https://app.hubspot.com', 'https://*.hubspot.com'],
    },
  },
}));

const allowed = (process.env.ALLOWED_ORIGIN || 'https://app.hubspot.com,http://localhost:3000').split(',');
app.use(cors({
  origin: (origin, cb) => (!origin || allowed.includes(origin) ? cb(null, true) : cb(new Error('origin not allowed'))),
}));

app.use(express.json({ limit: '1mb' }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 200, standardHeaders: true, legacyHeaders: false }));

app.get('/health', (_req, res) => res.json({ ok: true, service: 'deal-inspection' }));
app.use('/api/card', cardRoutes);
app.use('/api/inspection', inspectionRoutes);

app.use((err, _req, res, _next) => {
  logger.error('unhandled error', { error: err.message });
  res.status(500).json({ error: 'internal error' });
});

if (require.main === module) {
  app.listen(PORT, () => logger.info(`deal-inspection listening on ${PORT}`));
}

module.exports = app;
