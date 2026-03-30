/**
 * AU-BizIntel MCP Server v0.1.0
 * Australian Business Intelligence for AI Agents
 * Built by LJ Digital — ljdigital.io
 *
 * Tools:
 *   abn_lookup         — Look up entity by ABN
 *   acn_lookup         — Look up company by ACN
 *   search_business    — Search by business/entity name
 *   check_gst_status   — Check GST registration status
 *   get_entity_details — Full entity profile
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

// ── Config ────────────────────────────────────────────────────────────────────
// ABR GUID — register free at https://abr.business.gov.au/Tools/WebServices
// Set via environment variable: ABR_GUID=your-guid
const ABR_GUID = process.env.ABR_GUID || '';
const ABR_BASE = 'https://abr.business.gov.au/json/';

// ── ABR API helpers ───────────────────────────────────────────────────────────
async function abrFetch(endpoint, params) {
  const url = new URL(ABR_BASE + endpoint);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('guid', ABR_GUID);

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': 'AU-BizIntel-MCP/0.1 (ljdigital.io)' }
  });

  if (!res.ok) throw new Error(`ABR API error: ${res.status} ${res.statusText}`);
  const text = await res.text();

  // ABR returns JSONP-style: callback({ ... }) — strip the wrapper
  const match = text.match(/^[^(]+\((.+)\)\s*;?\s*$/s);
  if (!match) throw new Error('Unexpected ABR response format');
  return JSON.parse(match[1]);
}

function formatDate(d) {
  if (!d) return null;
  // ABR dates come as { identifierValue: "YYYY-MM-DD" } or plain string
  const val = typeof d === 'object' ? d.identifierValue || d : d;
  return val || null;
}

function formatEntity(data) {
  if (!data || data.exception) {
    const msg = data?.exception?.exceptionDescription || 'Entity not found';
    return { found: false, error: msg };
  }

  const e = data.ABRPayloadSearchResults?.response?.businessEntity202001
         || data.ABRPayloadSearchResults?.response?.businessEntity201408
         || null;

  if (!e) return { found: false, error: 'No entity data in response' };

  const abn = e.ABN?.[0]?.identifierValue || e.ABN?.identifierValue || null;
  const abnStatus = e.ABN?.[0]?.identifierStatus || e.ABN?.identifierStatus || null;

  const gstReg = e.goodsAndServicesTax;
  const gstStatus = gstReg?.effectiveTo === '0001-01-01'
    ? 'Registered'
    : gstReg
    ? `Cancelled (${gstReg.effectiveTo})`
    : 'Not registered';

  const tradingNames = [
    ...(Array.isArray(e.mainTradingName) ? e.mainTradingName : e.mainTradingName ? [e.mainTradingName] : []),
    ...(Array.isArray(e.otherTradingName) ? e.otherTradingName : e.otherTradingName ? [e.otherTradingName] : [])
  ].map(t => t.organisationName || t).filter(Boolean);

  const entityName =
    e.legalName?.organisationName ||
    `${e.legalName?.givenName || ''} ${e.legalName?.familyName || ''}`.trim() ||
    tradingNames[0] ||
    'Unknown';

  const address = e.mainBusinessPhysicalAddress?.[0] || e.mainBusinessPhysicalAddress || {};

  return {
    found: true,
    abn,
    abn_status: abnStatus,
    entity_name: entityName,
    entity_type: e.entityType?.entityTypeCode || null,
    entity_type_description: e.entityType?.entityDescription || null,
    trading_names: tradingNames,
    gst_status: gstStatus,
    state: address.stateCode || null,
    postcode: address.postcode || null,
    abn_registered: formatDate(e.ABN?.[0]?.replacedFrom || e.ABN?.replacedFrom),
    last_updated: data.ABRPayloadSearchResults?.response?.recordLastUpdatedDate || null,
  };
}

// ── MCP Server ────────────────────────────────────────────────────────────────
const mcp = new McpServer({
  name: 'au-bizintel-mcp',
  version: '0.1.0',
});

// ── Tool: abn_lookup ──────────────────────────────────────────────────────────
mcp.tool(
  'abn_lookup',
  'Look up an Australian business by ABN (Australian Business Number). Returns entity name, type, GST status, state, and registration details.',
  { abn: z.string().describe('ABN to look up — 11 digits, spaces optional. Example: "51 824 753 556" or "51824753556"') },
  async ({ abn }) => {
    try {
      const cleanAbn = abn.replace(/\s/g, '');
      if (!/^\d{11}$/.test(cleanAbn)) {
        return { content: [{ type: 'text', text: 'Invalid ABN — must be 11 digits.' }], isError: true };
      }
      const data = await abrFetch('SearchByABNv202001', { searchString: cleanAbn, includeHistoricalDetails: 'N' });
      const entity = formatEntity(data);

      if (!entity.found) {
        return { content: [{ type: 'text', text: `ABN ${cleanAbn}: ${entity.error}` }] };
      }

      const lines = [
        `ABN: ${entity.abn} (${entity.abn_status})`,
        `Entity name: ${entity.entity_name}`,
        `Entity type: ${entity.entity_type_description || entity.entity_type}`,
        entity.trading_names.length ? `Trading names: ${entity.trading_names.join(', ')}` : null,
        `GST status: ${entity.gst_status}`,
        entity.state ? `Location: ${entity.state} ${entity.postcode || ''}`.trim() : null,
        entity.last_updated ? `Last updated: ${entity.last_updated}` : null,
      ].filter(Boolean);

      return { content: [{ type: 'text', text: lines.join('\n') }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Lookup error: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: search_business ─────────────────────────────────────────────────────
mcp.tool(
  'search_business',
  'Search for Australian businesses by name. Returns a list of matching entities with their ABN, type, and state.',
  {
    name:  z.string().describe('Business or entity name to search for'),
    state: z.string().optional().describe('Optional: filter by state code (NSW, VIC, QLD, SA, WA, TAS, NT, ACT)'),
  },
  async ({ name, state }) => {
    try {
      const params = {
        name,
        postcode: '',
        legalName: 'Y',
        tradingName: 'Y',
        NSW: state ? (state.toUpperCase() === 'NSW' ? 'Y' : 'N') : 'Y',
        VIC: state ? (state.toUpperCase() === 'VIC' ? 'Y' : 'N') : 'Y',
        ACT: state ? (state.toUpperCase() === 'ACT' ? 'Y' : 'N') : 'Y',
        SA:  state ? (state.toUpperCase() === 'SA'  ? 'Y' : 'N') : 'Y',
        WA:  state ? (state.toUpperCase() === 'WA'  ? 'Y' : 'N') : 'Y',
        NT:  state ? (state.toUpperCase() === 'NT'  ? 'Y' : 'N') : 'Y',
        QLD: state ? (state.toUpperCase() === 'QLD' ? 'Y' : 'N') : 'Y',
        TAS: state ? (state.toUpperCase() === 'TAS' ? 'Y' : 'N') : 'Y',
        activeABNsOnly: 'Y',
        maxResults: '10',
      };

      const data = await abrFetch('SearchByNameAdvancedSimpleProtocol2017', params);
      const results = data?.ABRPayloadSearchResults?.response?.searchResultsList?.searchResultsRecord;

      if (!results) {
        return { content: [{ type: 'text', text: `No businesses found matching "${name}"` }] };
      }

      const list = Array.isArray(results) ? results : [results];
      const lines = list.map((r, i) => {
        const abn = r.ABN?.identifierValue || 'N/A';
        const ename = r.legalName?.organisationName
          || `${r.legalName?.givenName || ''} ${r.legalName?.familyName || ''}`.trim()
          || r.mainName?.organisationName
          || 'Unknown';
        const type = r.entityType?.entityDescription || r.entityType?.entityTypeCode || '';
        const addr = r.mainBusinessPhysicalAddress || {};
        const loc = [addr.stateCode, addr.postcode].filter(Boolean).join(' ');
        return `${i + 1}. ${ename}\n   ABN: ${abn} | ${type}${loc ? ` | ${loc}` : ''}`;
      });

      return { content: [{ type: 'text', text: `Found ${list.length} result(s) for "${name}":\n\n${lines.join('\n\n')}` }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Search error: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: check_gst_status ────────────────────────────────────────────────────
mcp.tool(
  'check_gst_status',
  'Check if an Australian business is currently registered for GST. Returns current status and registration date.',
  { abn: z.string().describe('ABN to check — 11 digits, spaces optional') },
  async ({ abn }) => {
    try {
      const cleanAbn = abn.replace(/\s/g, '');
      if (!/^\d{11}$/.test(cleanAbn)) {
        return { content: [{ type: 'text', text: 'Invalid ABN — must be 11 digits.' }], isError: true };
      }
      const data = await abrFetch('SearchByABNv202001', { searchString: cleanAbn, includeHistoricalDetails: 'N' });
      const entity = formatEntity(data);

      if (!entity.found) {
        return { content: [{ type: 'text', text: `ABN ${cleanAbn}: ${entity.error}` }] };
      }

      const lines = [
        `ABN: ${entity.abn} — ${entity.entity_name}`,
        `GST status: ${entity.gst_status}`,
        `ABN status: ${entity.abn_status}`,
      ];
      return { content: [{ type: 'text', text: lines.join('\n') }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `GST check error: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: get_entity_details ──────────────────────────────────────────────────
mcp.tool(
  'get_entity_details',
  'Get full entity profile for an Australian business by ABN — includes all trading names, entity type, GST status, location, and registration history.',
  { abn: z.string().describe('ABN to look up — 11 digits, spaces optional') },
  async ({ abn }) => {
    try {
      const cleanAbn = abn.replace(/\s/g, '');
      if (!/^\d{11}$/.test(cleanAbn)) {
        return { content: [{ type: 'text', text: 'Invalid ABN — must be 11 digits.' }], isError: true };
      }
      const data = await abrFetch('SearchByABNv202001', { searchString: cleanAbn, includeHistoricalDetails: 'Y' });
      const entity = formatEntity(data);

      if (!entity.found) {
        return { content: [{ type: 'text', text: `ABN ${cleanAbn}: ${entity.error}` }] };
      }

      const profile = {
        abn: entity.abn,
        abn_status: entity.abn_status,
        entity_name: entity.entity_name,
        entity_type: entity.entity_type,
        entity_type_description: entity.entity_type_description,
        trading_names: entity.trading_names,
        gst_status: entity.gst_status,
        state: entity.state,
        postcode: entity.postcode,
        last_updated: entity.last_updated,
      };

      return { content: [{ type: 'text', text: JSON.stringify(profile, null, 2) }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Details error: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: acn_lookup ──────────────────────────────────────────────────────────
mcp.tool(
  'acn_lookup',
  'Look up an Australian company by ACN (Australian Company Number) via the ABR. Returns the registered entity details.',
  { acn: z.string().describe('ACN to look up — 9 digits, spaces optional. Example: "004 085 616"') },
  async ({ acn }) => {
    try {
      const cleanAcn = acn.replace(/\s/g, '');
      if (!/^\d{9}$/.test(cleanAcn)) {
        return { content: [{ type: 'text', text: 'Invalid ACN — must be 9 digits.' }], isError: true };
      }
      const data = await abrFetch('SearchByASICv201408', { searchString: cleanAcn, includeHistoricalDetails: 'N' });
      const entity = formatEntity(data);

      if (!entity.found) {
        return { content: [{ type: 'text', text: `ACN ${cleanAcn}: ${entity.error}` }] };
      }

      const lines = [
        `ACN: ${cleanAcn}`,
        `ABN: ${entity.abn} (${entity.abn_status})`,
        `Company name: ${entity.entity_name}`,
        `Entity type: ${entity.entity_type_description || entity.entity_type}`,
        `GST status: ${entity.gst_status}`,
        entity.state ? `Location: ${entity.state} ${entity.postcode || ''}`.trim() : null,
      ].filter(Boolean);

      return { content: [{ type: 'text', text: lines.join('\n') }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `ACN lookup error: ${err.message}` }], isError: true };
    }
  }
);

// ── Start server ──────────────────────────────────────────────────────────────
const transport = new StdioServerTransport();
await mcp.connect(transport);
console.error('AU-BizIntel MCP Server v0.1.0 running (stdio)');
