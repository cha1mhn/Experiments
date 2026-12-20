/**
 * The canonical deal shape.
 *
 * Every adapter converts its CRM into this. The engine never sees a HubSpot,
 * Salesforce or Pipedrive field name — that is the whole point of the layer.
 * If a CRM cannot supply a field, the adapter sets it to null and the engine
 * reports the signal as `unknown` rather than inventing a verdict.
 *
 * @typedef {Object} Contact
 * @property {string}  id
 * @property {string}  name
 * @property {string|null} email
 * @property {string|null} jobTitle
 * @property {boolean} isPrimary
 *
 * @typedef {Object} Activity
 * @property {string}  id
 * @property {'meeting'|'call'|'email'|'note'|'task'} type
 * @property {string}  timestamp        ISO 8601. Future timestamps are allowed
 *                                      and are how a scheduled meeting is seen.
 * @property {'inbound'|'outbound'|'internal'|null} direction
 *                                      inbound = the buyer initiated or replied.
 * @property {string|null} subject
 * @property {string|null} body         Plain text. Used only by the AI layer.
 * @property {string[]}    contactIds   Buyer-side participants.
 * @property {string|null} ownerId      Seller-side owner who logged it.
 * @property {string|null} status       Tasks only: 'COMPLETED' or an open state.
 *
 * @typedef {Object} FieldChange
 * @property {string} value
 * @property {string} changedAt         ISO 8601
 *
 * @typedef {Object} Deal
 * @property {string}  id
 * @property {string}  name
 * @property {number|null} amount       In `currency`. Never mix currencies.
 * @property {string}  currency         ISO 4217
 * @property {string}  stage            Stable id, not the label
 * @property {string}  stageLabel
 * @property {number|null} stageProbability  0..1
 * @property {number}  stageOrder       Position in the pipeline, 0-indexed
 * @property {string|null} closeDate    ISO 8601 date
 * @property {string}  createdAt        ISO 8601
 * @property {string|null} stageEnteredAt ISO 8601 — when it entered its current stage
 * @property {string|null} ownerId
 * @property {string|null} ownerName
 * @property {string}  pipeline
 * @property {boolean} isClosed
 * @property {boolean} isWon
 * @property {FieldChange[]} closeDateHistory  Oldest first. [] when unavailable.
 * @property {FieldChange[]} stageHistory      Oldest first. [] when unavailable.
 * @property {Contact[]}  contacts
 * @property {Activity[]} activities
 * @property {string|null} url          Link back to the record in the CRM
 */

const REQUIRED = ['id', 'name', 'stage', 'stageOrder', 'createdAt'];

/**
 * Throws on a deal an adapter built wrong. Cheap insurance: a silently missing
 * field reads downstream as "no evidence", which looks like a failing deal
 * rather than a broken adapter.
 */
function assertDeal(deal) {
  for (const key of REQUIRED) {
    if (deal[key] === undefined || deal[key] === null) {
      throw new Error(`adapter produced a deal with no ${key}: ${JSON.stringify(deal).slice(0, 200)}`);
    }
  }
  for (const key of ['contacts', 'activities', 'closeDateHistory', 'stageHistory']) {
    if (!Array.isArray(deal[key])) {
      throw new Error(`deal ${deal.id}: ${key} must be an array (use [] when the CRM cannot supply it)`);
    }
  }
  return deal;
}

/** Fills the optional half of the shape so signals can read fields freely. */
function normalizeDeal(partial) {
  return assertDeal({
    amount: null,
    currency: 'USD',
    stageLabel: partial.stage,
    stageProbability: null,
    closeDate: null,
    stageEnteredAt: null,
    ownerId: null,
    ownerName: null,
    pipeline: 'default',
    isClosed: false,
    isWon: false,
    closeDateHistory: [],
    stageHistory: [],
    contacts: [],
    activities: [],
    url: null,
    ...partial,
  });
}

module.exports = { assertDeal, normalizeDeal, REQUIRED };
