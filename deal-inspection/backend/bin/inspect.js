#!/usr/bin/env node
'use strict';

/**
 * inspect — run deal inspection over a pipeline from the shell.
 *
 *   inspect run                               inspect this quarter's open deals
 *   inspect run --adapter file --file deals.json
 *   inspect run --json out.json --markdown review.md
 *   inspect deal 12345                        one deal, in full
 *   inspect questions                         what the six questions are
 *
 * Flags
 *   --adapter hubspot|file   default hubspot, or file when --file is given
 *   --file PATH              deals in the canonical shape (see src/adapters/schema.js)
 *   --config PATH            override the config file
 *   --min-amount N           only deals at or above N
 *   --scope open-this-quarter|open|all
 *   --no-ai                  skip the language read, evidenced signals only
 *   --json [PATH]            write the full result as JSON (stdout if no path)
 *   --markdown PATH          write the review pack
 *   --quiet                  no table
 */

require('dotenv').config({ quiet: true });

const { writeFileSync } = require('node:fs');
const { loadConfig } = require('../src/config');
const { createAdapter } = require('../src/adapters');
const { inspectPipeline, inspectDeal } = require('../src/engine/inspect');
const { renderTable, renderDeal } = require('../src/report/table');
const { renderMarkdown } = require('../src/report/markdown');
const { QUESTIONS } = require('../src/engine/questions');

const argv = process.argv.slice(2);
const cmd = argv[0] || 'run';
const positional = argv.slice(1).filter((a) => !a.startsWith('--'));

function flag(name) {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const next = argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}
const has = (name) => argv.includes(`--${name}`);

async function main() {
  if (cmd === 'questions') return showQuestions();
  if (cmd === 'help' || has('help')) return usage();

  const config = loadConfig(typeof flag('config') === 'string' ? flag('config') : undefined);

  if (has('no-ai')) config.ai.enabled = false;
  if (flag('min-amount')) config.materiality.minAmount = Number(flag('min-amount'));
  if (typeof flag('scope') === 'string') config.materiality.scope = flag('scope');

  const file = typeof flag('file') === 'string' ? flag('file') : undefined;
  const adapterName = typeof flag('adapter') === 'string' ? flag('adapter') : (file ? 'file' : 'hubspot');
  const adapter = createAdapter(adapterName, { path: file });

  const now = new Date();
  const deals = await adapter.fetchDeals(config.materiality, now);

  if (cmd === 'deal') {
    const id = positional[0];
    if (!id) return usage('deal needs a deal id');
    const deal = deals.find((d) => d.id === String(id));
    if (!deal) return fail(`deal ${id} is not in the inspected set. Widen --scope or raise --min-amount.`);
    const result = await inspectDeal(deal, config, now);
    console.log(renderDeal(result));
    if (has('json')) emitJson(result);
    return;
  }

  if (cmd !== 'run') return usage(`unknown command "${cmd}"`);

  if (deals.length === 0) {
    console.error(`No deals matched (scope: ${config.materiality.scope}, min amount: ${config.materiality.minAmount}).`);
    console.error('An empty result is not the same as a clean pipeline — check the filters before you report it as one.');
    process.exit(0);
  }

  const report = await inspectPipeline(deals, config, now);

  if (!has('quiet')) console.log(renderTable(report));
  if (has('json')) emitJson(report);
  if (typeof flag('markdown') === 'string') {
    writeFileSync(flag('markdown'), renderMarkdown(report, config));
    console.error(`Review pack written to ${flag('markdown')}`);
  }
}

function emitJson(payload) {
  const target = flag('json');
  const text = JSON.stringify(payload, null, 2);
  if (typeof target === 'string') {
    writeFileSync(target, text);
    console.error(`JSON written to ${target}`);
  } else {
    console.log(text);
  }
}

function showQuestions() {
  console.log('\nThe six deal-inspection questions\n');
  for (const q of QUESTIONS) {
    const where = q.kind === 'evidenced' ? 'computed from CRM records' : 'read from the logged conversation, or ask the AE';
    console.log(`  ${q.number}. ${q.question}`);
    console.log(`     ${where}`);
    console.log(`     ask: ${q.ask}\n`);
  }
  console.log('  Questions 2, 5 and 6 can be evidenced. 1, 3 and 4 cannot be stored by any CRM —');
  console.log('  a tool that scores them the same way is a checklist wearing a score.\n');
}

function usage(message) {
  if (message) console.error(`\n${message}`);
  console.error(`
inspect — deal inspection over a sales pipeline

  inspect run [options]            inspect the material pipeline
  inspect deal <id> [options]      one deal, in full
  inspect questions                what the six questions are

Options
  --adapter hubspot|file   source of deals (default: hubspot)
  --file PATH              JSON deals in the canonical shape
  --config PATH            config file (default: deal-inspection.config.json)
  --scope SCOPE            open-this-quarter | open | all
  --min-amount N           only deals at or above N
  --no-ai                  evidenced signals only, no model calls
  --json [PATH]            full result as JSON
  --markdown PATH          write the review pack
  --quiet                  suppress the table

Environment
  HUBSPOT_ACCESS_TOKEN     private app token, read scopes only
  HUBSPOT_PORTAL_ID        used to build record links
  ANTHROPIC_API_KEY        enables questions 1, 3 and 4
`);
  process.exit(message ? 1 : 0);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

main().catch((err) => {
  console.error(`\n${err.message}\n`);
  process.exit(1);
});
