#!/usr/bin/env node
/**
 * variance — explain the change between two forecast snapshots from the shell.
 *
 *   variance explain prior.json current.json [--period 2026-Q1] [--json] [--claude]
 *   variance snapshot forecast.json --period 2026-Q1 [--on 2026-03-02]
 *   variance weekly --period 2026-Q1          compare the two most recent stored
 */

const { readFileSync } = require('node:fs');
const { compareSnapshots } = require('../src/services/varianceEngine');
const { narrate, polish } = require('../src/services/narrator');
const { SnapshotStore } = require('../src/services/snapshotStore');

const argv = process.argv.slice(2);
const cmd = argv[0];
const positional = argv.slice(1).filter((a) => !a.startsWith('--'));
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const next = argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
};

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

async function main() {
  const store = new SnapshotStore(flag('dir') === true ? undefined : flag('dir'));
  const period = flag('period') === true ? undefined : flag('period');

  if (cmd === 'explain') {
    const [priorPath, currentPath] = positional;
    if (!priorPath || !currentPath) return usage('explain needs two files');
    await output(readJson(priorPath), readJson(currentPath), period);
    return;
  }

  if (cmd === 'snapshot') {
    const [file] = positional;
    if (!file) return usage('snapshot needs a file');
    const on = flag('on');
    const saved = await store.save(readJson(file), { period, takenOn: on === true ? undefined : on });
    process.stdout.write(`saved ${saved.period} ${saved.takenOn} -> ${saved.file}\n`);
    return;
  }

  if (cmd === 'weekly') {
    const { prior, current, dates } = await store.latestPair(period);
    if (!prior || !current) {
      process.stderr.write(`need two snapshots, have ${dates.length}: ${dates.join(', ') || 'none'}\n`);
      process.exit(1);
    }
    process.stdout.write(`${prior.takenOn} -> ${current.takenOn}\n\n`);
    await output(prior.snapshot, current.snapshot, period);
    return;
  }

  usage();
}

async function output(prior, current, period) {
  const report = compareSnapshots(prior, current, { period });
  let narrative = narrate(report, { currency: flag('currency') === true ? undefined : flag('currency') });
  if (flag('claude')) narrative = await polish(report, narrative);

  if (flag('json')) {
    process.stdout.write(`${JSON.stringify({ report, narrative }, null, 2)}\n`);
    return;
  }

  process.stdout.write(`${narrative.text}\n`);
  if (!report.reconciles) process.exitCode = 2;
}

function usage(message) {
  if (message) process.stderr.write(`${message}\n\n`);
  process.stderr.write(`usage:
  variance explain PRIOR.json CURRENT.json [--period 2026-Q1] [--currency GBP] [--json] [--claude]
  variance snapshot FORECAST.json [--period 2026-Q1] [--on YYYY-MM-DD] [--dir ./data/snapshots]
  variance weekly [--period 2026-Q1] [--json] [--claude]
`);
  process.exit(message ? 1 : 0);
}

main().catch((e) => { process.stderr.write(`error: ${e.message}\n`); process.exit(1); });
