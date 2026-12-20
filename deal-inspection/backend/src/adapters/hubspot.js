'use strict';

const { normalizeDeal } = require('./schema');

const BASE = 'https://api.hubapi.com';

/**
 * HubSpot adapter.
 *
 * Reads only. Uses native properties that exist in every portal from the day
 * it is created — no custom property has to be made before this runs, which is
 * the difference between a tool people try and a tool people mean to try.
 *
 * Needs a private app token with: crm.objects.deals.read,
 * crm.objects.contacts.read, crm.objects.owners.read, sales-email-read.
 */

const DEAL_PROPS = [
  'dealname', 'amount', 'amount_in_home_currency', 'deal_currency_code',
  'dealstage', 'pipeline', 'closedate', 'createdate', 'hubspot_owner_id',
  'hs_deal_stage_probability', 'hs_date_entered_current_stage',
  'hs_is_closed', 'hs_is_closed_won', 'hs_lastmodifieddate',
];

const CONTACT_PROPS = ['firstname', 'lastname', 'email', 'jobtitle'];

const ENGAGEMENT_TYPES = {
  meetings: { type: 'meeting', props: ['hs_meeting_title', 'hs_meeting_body', 'hs_meeting_start_time', 'hs_timestamp', 'hubspot_owner_id', 'hs_meeting_outcome'] },
  calls:    { type: 'call',    props: ['hs_call_title', 'hs_call_body', 'hs_timestamp', 'hubspot_owner_id', 'hs_call_direction'] },
  emails:   { type: 'email',   props: ['hs_email_subject', 'hs_email_text', 'hs_timestamp', 'hubspot_owner_id', 'hs_email_direction'] },
  notes:    { type: 'note',    props: ['hs_note_body', 'hs_timestamp', 'hubspot_owner_id'] },
  tasks:    { type: 'task',    props: ['hs_task_subject', 'hs_task_body', 'hs_timestamp', 'hs_task_status'] },
};

class HubSpotAdapter {
  constructor({ token = process.env.HUBSPOT_ACCESS_TOKEN, fetchImpl = globalThis.fetch, logger = console } = {}) {
    if (!token) throw new Error('HUBSPOT_ACCESS_TOKEN is not set. Create a private app token in HubSpot settings → Integrations → Private Apps.');
    this.token = token;
    this.fetch = fetchImpl;
    this.logger = logger;
    this._stages = null;
    this._owners = null;
  }

  async request(pathname, { method = 'GET', body, query } = {}) {
    const url = new URL(pathname, BASE);
    if (query) for (const [k, v] of Object.entries(query)) if (v != null) url.searchParams.set(k, v);
    const res = await this.fetch(url, {
      method,
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429) {
      await sleep(Number(res.headers.get('retry-after') || 1) * 1000);
      return this.request(pathname, { method, body, query });
    }
    if (!res.ok) throw new Error(`HubSpot ${method} ${url.pathname} → ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res.json();
  }

  /** Stage id → { label, order, probability, closed } for the whole portal. */
  async stages() {
    if (this._stages) return this._stages;
    const data = await this.request('/crm/v3/pipelines/deals');
    const map = new Map();
    for (const p of data.results) {
      for (const s of p.stages) {
        map.set(s.id, {
          label: s.label,
          order: s.displayOrder,
          probability: s.metadata?.probability != null ? Number(s.metadata.probability) : null,
          closed: s.metadata?.isClosed === 'true' || s.metadata?.isClosed === true,
          pipeline: p.id,
        });
      }
    }
    this._stages = map;
    return map;
  }

  async owners() {
    if (this._owners) return this._owners;
    try {
      const data = await this.request('/crm/v3/owners', { query: { limit: 500 } });
      this._owners = new Map(data.results.map((o) => [String(o.id), [o.firstName, o.lastName].filter(Boolean).join(' ') || o.email]));
    } catch {
      this._owners = new Map();
    }
    return this._owners;
  }

  /** @returns {Promise<import('./schema').Deal[]>} */
  async fetchDeals(materiality, now = new Date()) {
    const stages = await this.stages();
    const owners = await this.owners();
    const filters = buildFilters(materiality, now);

    const raw = [];
    let after;
    do {
      const page = await this.request('/crm/v3/objects/deals/search', {
        method: 'POST',
        body: { filterGroups: [{ filters }], properties: DEAL_PROPS, limit: 100, after,
                sorts: [{ propertyName: 'amount', direction: 'DESCENDING' }] },
      });
      raw.push(...page.results);
      after = page.paging?.next?.after;
    } while (after && raw.length < materiality.maxDeals);

    const trimmed = raw.slice(0, materiality.maxDeals);
    if (trimmed.length === 0) return [];

    const [history, contactsByDeal, activitiesByDeal] = await Promise.all([
      this.fetchHistory(trimmed.map((d) => d.id)),
      this.fetchContacts(trimmed.map((d) => d.id)),
      this.fetchActivities(trimmed.map((d) => d.id)),
    ]);

    return trimmed.map((d) => {
      const p = d.properties;
      const stage = stages.get(p.dealstage) || { label: p.dealstage, order: 0, probability: null, closed: false };
      const h = history.get(d.id) || { closedate: [], dealstage: [] };
      return normalizeDeal({
        id: d.id,
        name: p.dealname || `Deal ${d.id}`,
        amount: p.amount != null ? Number(p.amount) : null,
        currency: p.deal_currency_code || 'USD',
        stage: p.dealstage,
        stageLabel: stage.label,
        stageProbability: p.hs_deal_stage_probability != null ? Number(p.hs_deal_stage_probability) : stage.probability,
        stageOrder: stage.order,
        closeDate: p.closedate || null,
        createdAt: p.createdate,
        stageEnteredAt: p.hs_date_entered_current_stage || null,
        ownerId: p.hubspot_owner_id || null,
        ownerName: owners.get(String(p.hubspot_owner_id)) || null,
        pipeline: p.pipeline || 'default',
        isClosed: p.hs_is_closed === 'true' || stage.closed,
        isWon: p.hs_is_closed_won === 'true',
        closeDateHistory: h.closedate,
        stageHistory: h.dealstage,
        contacts: contactsByDeal.get(d.id) || [],
        activities: activitiesByDeal.get(d.id) || [],
        url: `https://app.hubspot.com/contacts/${process.env.HUBSPOT_PORTAL_ID || 'portal'}/record/0-3/${d.id}`,
      });
    });
  }

  /** Close-date and stage history — the only way to see a date being pushed. */
  async fetchHistory(dealIds) {
    const out = new Map();
    for (const chunk of batches(dealIds, 50)) {
      const data = await this.request('/crm/v3/objects/deals/batch/read', {
        method: 'POST',
        body: { inputs: chunk.map((id) => ({ id })), properties: ['closedate'], propertiesWithHistory: ['closedate', 'dealstage'] },
      });
      for (const r of data.results) {
        out.set(r.id, {
          closedate: mapHistory(r.propertiesWithHistory?.closedate),
          dealstage: mapHistory(r.propertiesWithHistory?.dealstage),
        });
      }
    }
    return out;
  }

  async fetchContacts(dealIds) {
    const links = await this.associations('deals', 'contacts', dealIds);
    const allIds = [...new Set([...links.values()].flat())];
    const byId = new Map();
    for (const chunk of batches(allIds, 100)) {
      const data = await this.request('/crm/v3/objects/contacts/batch/read', {
        method: 'POST',
        body: { inputs: chunk.map((id) => ({ id })), properties: CONTACT_PROPS },
      });
      for (const c of data.results) {
        byId.set(c.id, {
          id: c.id,
          name: [c.properties.firstname, c.properties.lastname].filter(Boolean).join(' ') || c.properties.email || c.id,
          email: c.properties.email || null,
          jobTitle: c.properties.jobtitle || null,
          isPrimary: false,
        });
      }
    }
    const out = new Map();
    for (const [dealId, ids] of links) {
      out.set(dealId, ids.map((id) => byId.get(id)).filter(Boolean).map((c, i) => ({ ...c, isPrimary: i === 0 })));
    }
    return out;
  }

  async fetchActivities(dealIds) {
    const out = new Map(dealIds.map((id) => [id, []]));
    for (const [objectPath, spec] of Object.entries(ENGAGEMENT_TYPES)) {
      let links;
      try {
        links = await this.associations('deals', objectPath, dealIds);
      } catch (err) {
        // A portal without Sales Hub has no calls or meetings API. Degrade,
        // do not fail: the signals that depend on them report `unknown`.
        this.logger.warn?.(`skipping ${objectPath}: ${err.message}`);
        continue;
      }
      const allIds = [...new Set([...links.values()].flat())];
      const byId = new Map();
      for (const chunk of batches(allIds, 100)) {
        const data = await this.request(`/crm/v3/objects/${objectPath}/batch/read`, {
          method: 'POST',
          body: { inputs: chunk.map((id) => ({ id })), properties: spec.props },
        });
        for (const e of data.results) byId.set(e.id, toActivity(e, spec.type));
      }
      const contactLinks = await this.associations(objectPath, 'contacts', allIds).catch(() => new Map());
      for (const [dealId, ids] of links) {
        for (const id of ids) {
          const a = byId.get(id);
          if (!a) continue;
          out.get(dealId).push({ ...a, contactIds: contactLinks.get(id) || [] });
        }
      }
    }
    return out;
  }

  async associations(fromType, toType, ids) {
    const out = new Map();
    for (const chunk of batches(ids, 100)) {
      const data = await this.request(`/crm/v4/associations/${fromType}/${toType}/batch/read`, {
        method: 'POST',
        body: { inputs: chunk.map((id) => ({ id })) },
      });
      for (const r of data.results || []) {
        out.set(r.from.id, (r.to || []).map((t) => t.toObjectId).map(String));
      }
    }
    for (const id of ids) if (!out.has(id)) out.set(id, []);
    return out;
  }
}

function toActivity(e, type) {
  const p = e.properties;
  const timestamp = p.hs_meeting_start_time || p.hs_timestamp || e.createdAt;
  const direction = p.hs_email_direction
    ? (p.hs_email_direction === 'INCOMING_EMAIL' ? 'inbound' : 'outbound')
    : p.hs_call_direction
      ? (p.hs_call_direction === 'INBOUND' ? 'inbound' : 'outbound')
      : type === 'note' || type === 'task' ? 'internal' : null;
  return {
    id: e.id,
    type,
    timestamp: new Date(timestamp).toISOString(),
    direction,
    subject: p.hs_meeting_title || p.hs_call_title || p.hs_email_subject || p.hs_task_subject || null,
    body: stripHtml(p.hs_meeting_body || p.hs_call_body || p.hs_email_text || p.hs_note_body || p.hs_task_body || ''),
    contactIds: [],
    ownerId: p.hubspot_owner_id || null,
    status: p.hs_task_status || null,
  };
}

function buildFilters(materiality, now) {
  // Named deals bypass every other filter: the CRM card must be able to
  // inspect the record the user is looking at, closed or out of scope.
  if (materiality.dealIds?.length) {
    return [{ propertyName: 'hs_object_id', operator: 'IN', values: materiality.dealIds.map(String) }];
  }
  const filters = [{ propertyName: 'hs_is_closed', operator: 'EQ', value: 'false' }];
  if (materiality.scope === 'open-this-quarter') {
    const q = quarterBounds(now);
    filters.push({ propertyName: 'closedate', operator: 'BETWEEN', value: String(q.start), highValue: String(q.end) });
  }
  if (materiality.minAmount > 0) {
    filters.push({ propertyName: 'amount', operator: 'GTE', value: String(materiality.minAmount) });
  }
  if (materiality.stages?.length) {
    filters.push({ propertyName: 'dealstage', operator: 'IN', values: materiality.stages });
  }
  return filters;
}

function quarterBounds(now) {
  const y = now.getUTCFullYear();
  const q = Math.floor(now.getUTCMonth() / 3);
  return { start: Date.UTC(y, q * 3, 1), end: Date.UTC(y, q * 3 + 3, 0, 23, 59, 59, 999) };
}

function mapHistory(entries) {
  if (!Array.isArray(entries)) return [];
  return entries
    .map((e) => ({ value: e.value, changedAt: e.timestamp }))
    .filter((e) => e.value)
    .sort((a, b) => new Date(a.changedAt) - new Date(b.changedAt));
}

const stripHtml = (s) => String(s).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const batches = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { HubSpotAdapter, buildFilters, quarterBounds, toActivity };
