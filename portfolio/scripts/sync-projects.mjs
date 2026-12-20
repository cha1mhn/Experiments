#!/usr/bin/env node
/**
 * sync-projects — keeps the portfolio's Projects section in step with the repo.
 *
 * The site's Projects list is the PROJECTS array in portfolio/index.html. A
 * "project" is a top-level directory of this repository. This script is the
 * deterministic half of the weekly job: it finds directories that have no card
 * yet, guesses a language, and writes a new entry. Choosing the display name
 * and the one-line description is left to whoever runs it.
 *
 *   node portfolio/scripts/sync-projects.mjs check
 *   node portfolio/scripts/sync-projects.mjs add --dir foo --name "Foo" --desc "..." [--cat sales]
 *
 * check exits 0 with {"new":[...]} on stdout, always. No network, no deps.
 */

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const INDEX = join(REPO, 'portfolio', 'index.html');

/* Directories that are never a project card. portfolio is the site itself. */
const SKIP = new Set(['portfolio', 'node_modules', 'scripts', 'docs', 'assets']);

/* The site stopped showing a language per project, so the Linguist colour
   table that fed the dot is gone with it. The language is still worked out
   below, for the weekly run's summary in the Actions tab. */
const EXT_LANG = {
  '.js': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.jsx': 'JavaScript',
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.py': 'Python', '.html': 'HTML',
  '.css': 'CSS', '.go': 'Go', '.rs': 'Rust', '.rb': 'Ruby', '.java': 'Java',
  '.cs': 'C#', '.php': 'PHP', '.sh': 'Shell', '.swift': 'Swift', '.kt': 'Kotlin',
  '.vue': 'Vue', '.svelte': 'Svelte', '.ipynb': 'Jupyter', '.sql': 'SQL',
  '.dart': 'Dart', '.ex': 'Elixir', '.cpp': 'C++', '.cc': 'C++',
};

/* ---- read the page ---- */

function readIndex() {
  return readFileSync(INDEX, 'utf8');
}

/** The dir values already carded, straight off the PROJECTS array text. */
function cardedDirs(html) {
  const block = projectsBlock(html);
  return [...block.text.matchAll(/\bdir\s*:\s*'([^']+)'/g)].map(m => m[1]);
}

/** Locates `const PROJECTS = [ ... ];` and returns its bounds and body. */
function projectsBlock(html) {
  const start = html.indexOf('const PROJECTS = [');
  if (start === -1) throw new Error('PROJECTS array not found in portfolio/index.html');
  const open = html.indexOf('[', start);
  let depth = 0, i = open;
  for (; i < html.length; i++) {
    if (html[i] === '[') depth++;
    else if (html[i] === ']') { depth--; if (depth === 0) break; }
  }
  if (depth !== 0) throw new Error('PROJECTS array is not closed');
  return { open, close: i, text: html.slice(open, i + 1) };
}

/* ---- look at the repo ---- */

function topLevelDirs() {
  return readdirSync(REPO, { withFileTypes: true })
    .filter(e => e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name))
    .map(e => e.name)
    .sort();
}

/** Walks a directory and returns the language with the most source files. */
function guessLang(dir) {
  const tally = {};
  const walk = (p, depth = 0) => {
    if (depth > 6) return;
    let entries;
    try { entries = readdirSync(p, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'dist') continue;
      const full = join(p, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else {
        const lang = EXT_LANG[extname(e.name).toLowerCase()];
        if (lang) tally[lang] = (tally[lang] || 0) + 1;
      }
    }
  };
  walk(join(REPO, dir));
  const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  return top ? top[0] : null;
}

/**
 * The README's opening paragraph, if there is one. A paragraph rather than a
 * line, because READMEs are hard-wrapped and the first line is usually half a
 * sentence.
 */
function readmeBlurb(dir) {
  for (const name of ['README.md', 'readme.md', 'Readme.md']) {
    const p = join(REPO, dir, name);
    let text;
    try {
      if (!statSync(p).isFile()) continue;
      text = readFileSync(p, 'utf8');
    } catch { continue; }

    const para = [];
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      const skippable = !line || line.startsWith('#') || line.startsWith('![')
        || line.startsWith('[!') || line.startsWith('>') || line.startsWith('|')
        || line.startsWith('```') || /^[-*+]\s/.test(line);

      if (skippable) {
        if (para.length) break;   /* the paragraph ended */
        continue;                 /* not started yet */
      }
      para.push(line);
    }
    if (para.length) return para.join(' ').replace(/[*_`]/g, '');
  }
  return null;
}

/* Words that a title-caser would otherwise mangle. */
const CASING = {
  revops: 'RevOps', api: 'API', cli: 'CLI', ui: 'UI', ai: 'AI', crm: 'CRM',
  sdk: 'SDK', etl: 'ETL', saas: 'SaaS', gtm: 'GTM', kpi: 'KPI', sql: 'SQL',
  hubspot: 'HubSpot', ios: 'iOS', mcp: 'MCP',
};

/** `forecast-variance-explainer` -> `Forecast Variance Explainer`. */
function titleise(dir) {
  return dir
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map(w => CASING[w.toLowerCase()] || w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** Trims a README line to one sentence that fits on a card. */
function toDescription(blurb, limit = 180) {
  if (!blurb) return null;
  let text = blurb.replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return stop > 60 ? cut.slice(0, stop + 1) : `${cut.replace(/[\s,;:-]+$/, '')}...`;
}

/* ---- categories ---- */

/*
 * The site groups projects by what the work is for. A wrong guess is visible
 * and a one-word edit to fix; no guess at all would drop a project into
 * "Other", which is worse. Keys must match CATEGORIES in portfolio/index.html.
 */
const CATEGORY_KEYS = ['sales', 'marketing', 'data', 'ops', 'other'];

const CATEGORY_HINTS = [
  ['sales',     /\b(deal|pipeline|forecast|quota|opportunit|sales|crm card|win[- ]rate|territor|sdr|ae\b|closing)/i],
  ['marketing', /\b(campaign|attribution|lead|mql|demand|funnel|ads?|email marketing|nurtur|seo|content)/i],
  ['data',      /\b(report|dashboard|snapshot|warehouse|etl|analytics|enrich|dataset|sql|bigquery|metric)/i],
  ['ops',       /\b(workflow|automation|routing|provision|admin|audit|governance|process|onboarding|sync)/i],
];

/**
 * Guesses a category from the directory name and the README blurb. Checked in
 * order, so a project matching both "pipeline" and "report" lands in sales —
 * the more specific intent wins over the more common vocabulary.
 */
function guessCat(dir, blurb) {
  const hay = `${dir} ${blurb || ''}`;
  for (const [key, re] of CATEGORY_HINTS) if (re.test(hay)) return key;
  return 'other';
}

/* ---- commands ---- */

function check() {
  const html = readIndex();
  const carded = new Set(cardedDirs(html));
  const fresh = topLevelDirs()
    .filter(d => !carded.has(d))
    .map(d => ({
      dir: d,
      lang: guessLang(d),
      cat: guessCat(d, readmeBlurb(d)),
      readme: readmeBlurb(d),
      hasReadme: readmeBlurb(d) !== null,
    }));
  process.stdout.write(JSON.stringify({ carded: [...carded], new: fresh }, null, 2) + '\n');
}

/**
 * Adds every uncarded directory without being asked what to call it: the name
 * comes from the directory, the description from the first prose line of its
 * README. Used by the weekly workflow, which has no one to ask.
 */
function autoadd(args) {
  const html = readIndex();
  const carded = new Set(cardedDirs(html));
  const fresh = topLevelDirs().filter(d => !carded.has(d));

  const added = [];
  for (const dir of fresh) {
    const desc = toDescription(readmeBlurb(dir))
      || 'No description yet. See the directory for what is there so far.';
    const entry = {
      dir,
      name: titleise(dir),
      desc,
      cat: guessCat(dir, readmeBlurb(dir)),
      lang: guessLang(dir),          // reported in the run summary, not carded
    };
    add({ ...entry, quiet: true });
    added.push({ ...entry, describedFromReadme: readmeBlurb(dir) !== null });
  }

  process.stdout.write(JSON.stringify({ added }, null, 2) + '\n');
  if (args.failIfNone && !added.length) process.exit(3);
}

function add(args) {
  const dir = args.dir;
  if (!dir) throw new Error('--dir is required');
  if (!args.name) throw new Error('--name is required');
  if (!args.desc) throw new Error('--desc is required');
  if (!topLevelDirs().includes(dir)) throw new Error(`no such top-level directory: ${dir}`);

  let html = readIndex();
  if (cardedDirs(html).includes(dir)) {
    process.stdout.write(`already carded: ${dir}\n`);
    return;
  }

  const cat = args.cat || guessCat(dir, readmeBlurb(dir));
  if (!CATEGORY_KEYS.includes(cat)) {
    throw new Error(`unknown category "${cat}". One of: ${CATEGORY_KEYS.join(', ')}`);
  }
  const q = s => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  const entry =
    `\n  { name:'${q(args.name)}', dir:'${q(dir)}', cat:'${q(cat)}',\n` +
    `    desc:'${q(args.desc)}' },`;

  const block = projectsBlock(html);
  const body = block.text.slice(1, -1).replace(/\s+$/, '');
  const joined = body.replace(/,?$/, ',') + entry.replace(/,$/, '');
  html = html.slice(0, block.open) + '[' + joined + '\n]' + html.slice(block.close + 1);

  writeFileSync(INDEX, html);
  if (!args.quiet) process.stdout.write(`added ${dir} (${cat})\n`);
}

/* ---- entry ---- */

const [cmd, ...rest] = process.argv.slice(2);
const args = {};
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) args[rest[i].slice(2)] = rest[++i];
}

try {
  if (cmd === 'check') check();
  else if (cmd === 'add') add(args);
  else if (cmd === 'autoadd') autoadd(args);
  else {
    process.stderr.write(`usage: sync-projects.mjs check | autoadd | add --dir D --name N --desc T [--cat ${CATEGORY_KEYS.join('|')}]\n`);
    process.exit(2);
  }
} catch (e) {
  process.stderr.write(`error: ${e.message}\n`);
  process.exit(1);
}
