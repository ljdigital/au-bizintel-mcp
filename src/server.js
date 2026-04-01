/**
 * AU-BizIntel MCP Server v0.2.0
 * Australian Business Intelligence for AI Agents
 * Built by LJ Digital — ljdigital.io
 *
 * Uses ABR JSON API (correct endpoints confirmed working)
 * Tools: abn_lookup, acn_lookup, search_business, check_gst_status, get_entity_details
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

// ── Load .env if present ──────────────────────────────────────────────────────
const __dir = dirname(fileURLToPath(import.meta.url));
const envPath = join(__dir, '..', '.env');
if (existsSync(envPath)) {
  readFileSync(envPath, 'utf8').split('\n').forEach(line => {
    const [k, v] = line.split('=');
    if (k && v && !process.env[k]) process.env[k] = v.trim();
  });
}

const ABR_GUID = process.env.ABR_GUID || '';
const ABR_JSON = 'https://abr.business.gov.au/json';

if (!ABR_GUID) {
  console.error('WARNING: ABR_GUID not set — ABN lookups will fail. Set ABR_GUID env var.');
}

// ── ABR JSON API helpers ──────────────────────────────────────────────────────
async function abrGet(endpoint, params) {
  const url = new URL(`${ABR_JSON}/${endpoint}`);
  url.searchParams.set('guid', ABR_GUID);
  url.searchParams.set('callback', 'callback');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': 'AU-BizIntel-MCP/0.2 (ljdigital.io)' }
  });
  if (!res.ok) throw new Error(`ABR API HTTP ${res.status}`);

  const text = await res.text();
  // Strip JSONP wrapper: callback({...})
  const json = text.replace(/^callback\(/, '').replace(/\)\s*$/, '');
  return JSON.parse(json);
}

function formatGst(gstDate) {
  if (!gstDate) return 'Not registered for GST';
  return `GST registered from ${gstDate}`;
}

function formatEntity(d) {
  if (!d || d.Message) {
    return { found: false, error: d?.Message || 'Entity not found' };
  }
  if (!d.Abn) return { found: false, error: 'No ABN in response' };

  return {
    found: true,
    abn: d.Abn,
    abn_status: d.AbnStatus,
    abn_status_from: d.AbnStatusEffectiveFrom,
    acn: d.Acn || null,
    entity_name: d.EntityName || null,
    entity_type_code: d.EntityTypeCode || null,
    entity_type: d.EntityTypeName || null,
    business_names: d.BusinessName || [],
    gst_registered: d.Gst || null,
    gst_status: formatGst(d.Gst),
    state: d.AddressState || null,
    postcode: d.AddressPostcode || null,
    address_date: d.AddressDate || null,
  };
}

// ── MCP Server ────────────────────────────────────────────────────────────────
const mcp = new McpServer({ name: 'au-bizintel-mcp', version: '0.2.0' });

// ── Tool: abn_lookup ──────────────────────────────────────────────────────────
mcp.tool('abn_lookup',
  'Look up an Australian business by ABN (Australian Business Number). Returns entity name, type, GST status, trading names, and location.',
  { abn: z.string().describe('ABN — 11 digits, spaces optional. Example: "88 000 014 675"') },
  async ({ abn }) => {
    const clean = abn.replace(/\s/g, '');
    if (!/^\d{11}$/.test(clean))
      return { content: [{ type: 'text', text: 'Invalid ABN — must be 11 digits.' }], isError: true };
    try {
      const d = await abrGet('AbnDetails.aspx', { abn: clean });
      const e = formatEntity(d);
      if (!e.found) return { content: [{ type: 'text', text: `ABN ${clean}: ${e.error}` }] };

      const lines = [
        `ABN: ${e.abn} (${e.abn_status} from ${e.abn_status_from})`,
        `Entity: ${e.entity_name}`,
        `Type: ${e.entity_type}`,
        e.acn ? `ACN: ${e.acn}` : null,
        e.business_names.length ? `Trading/Business names: ${e.business_names.slice(0, 5).join(', ')}${e.business_names.length > 5 ? ` (+${e.business_names.length - 5} more)` : ''}` : null,
        `GST: ${e.gst_status}`,
        e.state ? `Location: ${e.state} ${e.postcode || ''}`.trim() : null,
      ].filter(Boolean);

      return { content: [{ type: 'text', text: lines.join('\n') }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Lookup error: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: acn_lookup ──────────────────────────────────────────────────────────
mcp.tool('acn_lookup',
  'Look up an Australian company by ACN (Australian Company Number).',
  { acn: z.string().describe('ACN — 9 digits, spaces optional. Example: "000 014 675"') },
  async ({ acn }) => {
    const clean = acn.replace(/\s/g, '');
    if (!/^\d{9}$/.test(clean))
      return { content: [{ type: 'text', text: 'Invalid ACN — must be 9 digits.' }], isError: true };
    try {
      const d = await abrGet('AcnDetails.aspx', { acn: clean });
      const e = formatEntity(d);
      if (!e.found) return { content: [{ type: 'text', text: `ACN ${clean}: ${e.error}` }] };

      const lines = [
        `ACN: ${clean}`,
        `ABN: ${e.abn} (${e.abn_status})`,
        `Company: ${e.entity_name}`,
        `Type: ${e.entity_type}`,
        `GST: ${e.gst_status}`,
        e.state ? `Location: ${e.state} ${e.postcode || ''}`.trim() : null,
      ].filter(Boolean);

      return { content: [{ type: 'text', text: lines.join('\n') }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `ACN lookup error: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: search_business ─────────────────────────────────────────────────────
mcp.tool('search_business',
  'Search for Australian businesses by name. Returns matching entities with ABN, type, and location.',
  {
    name:  z.string().describe('Business or entity name to search'),
    state: z.string().optional().describe('Optional state filter: NSW, VIC, QLD, SA, WA, TAS, NT, ACT'),
  },
  async ({ name, state }) => {
    try {
      const d = await abrGet('MatchingNames.aspx', { name });
      if (!d || d.Message) return { content: [{ type: 'text', text: `No results for "${name}": ${d?.Message || 'No matches'}` }] };

      let results = d.Names || [];
      if (state) results = results.filter(r => r.State?.toUpperCase() === state.toUpperCase());
      if (!results.length) return { content: [{ type: 'text', text: `No businesses found matching "${name}"${state ? ` in ${state}` : ''}` }] };

      const lines = results.slice(0, 10).map((r, i) =>
        `${i + 1}. ${r.Name}\n   ABN: ${r.Abn} | ${r.EntityTypeCode || ''}${r.State ? ` | ${r.State} ${r.Postcode || ''}` : ''}`
      );

      return { content: [{ type: 'text', text: `Found ${results.length} result(s) for "${name}":\n\n${lines.join('\n\n')}` }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Search error: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: check_gst_status ────────────────────────────────────────────────────
mcp.tool('check_gst_status',
  'Check if an Australian business is registered for GST.',
  { abn: z.string().describe('ABN — 11 digits, spaces optional') },
  async ({ abn }) => {
    const clean = abn.replace(/\s/g, '');
    if (!/^\d{11}$/.test(clean))
      return { content: [{ type: 'text', text: 'Invalid ABN — must be 11 digits.' }], isError: true };
    try {
      const d = await abrGet('AbnDetails.aspx', { abn: clean });
      const e = formatEntity(d);
      if (!e.found) return { content: [{ type: 'text', text: `ABN ${clean}: ${e.error}` }] };

      return { content: [{ type: 'text', text: `${e.entity_name} (ABN ${e.abn})\n${e.gst_status}\nABN status: ${e.abn_status}` }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `GST check error: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: get_entity_details ──────────────────────────────────────────────────
mcp.tool('get_entity_details',
  'Get full entity profile for an Australian business — all business names, GST, location, entity type as structured JSON.',
  { abn: z.string().describe('ABN — 11 digits, spaces optional') },
  async ({ abn }) => {
    const clean = abn.replace(/\s/g, '');
    if (!/^\d{11}$/.test(clean))
      return { content: [{ type: 'text', text: 'Invalid ABN — must be 11 digits.' }], isError: true };
    try {
      const d = await abrGet('AbnDetails.aspx', { abn: clean });
      const e = formatEntity(d);
      if (!e.found) return { content: [{ type: 'text', text: `ABN ${clean}: ${e.error}` }] };

      return { content: [{ type: 'text', text: JSON.stringify(e, null, 2) }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `Details error: ${err.message}` }], isError: true };
    }
  }
);

// ── Start ─────────────────────────────────────────────────────────────────────
const transport = new StdioServerTransport();
await mcp.connect(transport);
console.error('AU-BizIntel MCP Server v0.2.0 running');
