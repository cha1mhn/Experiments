'use strict';

const { HubSpotAdapter } = require('./hubspot');
const { FileAdapter } = require('./file');

/**
 * Adding a CRM means adding one file here that returns deals in the canonical
 * shape from ./schema.js. Nothing in the engine changes.
 */
const ADAPTERS = {
  hubspot: (opts) => new HubSpotAdapter(opts),
  file: (opts) => new FileAdapter(opts),
};

function createAdapter(name, opts = {}) {
  const make = ADAPTERS[name];
  if (!make) throw new Error(`unknown adapter "${name}". Available: ${Object.keys(ADAPTERS).join(', ')}`);
  return make(opts);
}

module.exports = { createAdapter, ADAPTERS };
