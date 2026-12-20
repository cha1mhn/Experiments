/** Minimal structured logger. One line of JSON per event, stdout only. */
const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const threshold = LEVELS[process.env.LOG_LEVEL] ?? LEVELS.info;

function log(level, message, meta = {}) {
  if (LEVELS[level] > threshold) return;
  const line = { ts: new Date().toISOString(), level, message, ...meta };
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

module.exports = {
  error: (m, x) => log('error', m, x),
  warn: (m, x) => log('warn', m, x),
  info: (m, x) => log('info', m, x),
  debug: (m, x) => log('debug', m, x),
};
