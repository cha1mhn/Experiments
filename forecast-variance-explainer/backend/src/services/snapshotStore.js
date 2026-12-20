/**
 * Snapshot store
 *
 * Variance needs a yesterday. This keeps one forecast snapshot per period per
 * capture date on disk as JSON — no database, because a weekly file per
 * forecast is kilobytes and a VP's Monday note should not depend on a running
 * Postgres.
 *
 * Layout:  <dir>/<period>/<YYYY-MM-DD>.json
 */

const { promises: fs } = require('node:fs');
const path = require('node:path');

const DATE = /^\d{4}-\d{2}-\d{2}$/;

class SnapshotStore {
  constructor(dir = process.env.SNAPSHOT_DIR || path.join(process.cwd(), 'data', 'snapshots')) {
    this.dir = dir;
  }

  periodDir(period) {
    /* Period keys go in a path, so allow only what we generate. */
    const safe = String(period || 'all').replace(/[^A-Za-z0-9_-]/g, '_');
    return path.join(this.dir, safe);
  }

  /**
   * @param {object} snapshot a forecast payload (the forecasting tool's /api/forecast works as-is)
   * @param {object} [opts] { period, takenOn: 'YYYY-MM-DD' }
   */
  async save(snapshot, opts = {}) {
    const period = opts.period || snapshot.period || 'all';
    const takenOn = opts.takenOn || today();
    if (!DATE.test(takenOn)) throw new Error(`takenOn must be YYYY-MM-DD, got ${takenOn}`);

    const dir = this.periodDir(period);
    await fs.mkdir(dir, { recursive: true });

    const record = {
      period,
      takenOn,
      takenAt: new Date().toISOString(),
      dealCount: Array.isArray(snapshot.deals) ? snapshot.deals.length : null,
      snapshot,
    };

    const file = path.join(dir, `${takenOn}.json`);
    /* Write then rename, so a crash mid-write cannot leave half a snapshot. */
    const tmp = `${file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(record, null, 2));
    await fs.rename(tmp, file);

    return { period, takenOn, file };
  }

  /** Capture dates held for a period, oldest first. */
  async list(period) {
    try {
      const names = await fs.readdir(this.periodDir(period));
      return names
        .filter((n) => n.endsWith('.json') && DATE.test(n.slice(0, -5)))
        .map((n) => n.slice(0, -5))
        .sort();
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
  }

  async load(period, takenOn) {
    if (!DATE.test(takenOn)) throw new Error(`takenOn must be YYYY-MM-DD, got ${takenOn}`);
    const file = path.join(this.periodDir(period), `${takenOn}.json`);
    try {
      return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }

  /** The newest snapshot, and the newest one before it. */
  async latestPair(period) {
    const dates = await this.list(period);
    if (dates.length < 2) return { current: null, prior: null, dates };
    const [priorDate, currentDate] = dates.slice(-2);
    return {
      prior: await this.load(period, priorDate),
      current: await this.load(period, currentDate),
      dates,
    };
  }

  /** The newest snapshot on or before a date. Lets you ask for "a week ago". */
  async asOf(period, onOrBefore) {
    const dates = (await this.list(period)).filter((d) => d <= onOrBefore);
    if (!dates.length) return null;
    return this.load(period, dates[dates.length - 1]);
  }
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

module.exports = { SnapshotStore, today };
