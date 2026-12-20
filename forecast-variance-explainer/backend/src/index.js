require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('node:path');

const variance = require('./routes/variance');
const log = require('./utils/logger');

const app = express();
const PORT = process.env.PORT || 3002;

app.use(helmet());
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : true,
}));
app.use(express.json({ limit: '12mb' }));   /* a quarter of deals is not small */
app.use(rateLimit({ windowMs: 60_000, max: 120 }));

app.get('/health', (req, res) => res.json({ ok: true, service: 'forecast-variance-explainer' }));
app.use('/api/variance', variance);

/* Serve the built dashboard when it is there. */
const dist = path.join(__dirname, '..', '..', 'frontend', 'dist');
app.use(express.static(dist, { fallthrough: true }));

app.use((err, req, res, _next) => {
  log.error('unhandled', { error: err.message });
  res.status(500).json({ error: 'internal error' });
});

if (require.main === module) {
  app.listen(PORT, () => log.info('listening', { port: PORT }));
}

module.exports = app;
