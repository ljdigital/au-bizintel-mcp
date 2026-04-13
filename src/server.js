/**
 * AU-BizIntel MCP Server v0.3.0
 * Australian Business Intelligence for AI Agents
 * Built by LJ Digital — ljdigital.io
 *
 * Tools: abn_lookup, acn_lookup, search_business, check_gst_status,
 *        get_entity_details, research_prospect
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

// ── Load .env ─────────────────────────────────────────────────────────────────
const __dir = dirname(fileURLToPath(import.meta.url));
const envPath = join(__dir, '..', '.env');
if (existsSync(envPath)) {
  readFileSync(envPath, 'utf8').split('\n').forEach(line => {
    const [k, ...rest] = line.split('=');
    const v = rest.join('=');
    if (k && v && !process.env[k]) process.env[k] = v.trim();
  });
}

const ABR_GUID = process.env.ABR_GUID || '';
const ABR_JSON = 'https://abr.business.gov.au/json';

if (!ABR_GUID) {
  console.error('WARNING: ABR_GUID not set — ABN lookups will fail.');
}

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// ── Postcode → region helper (major AU postcodes) ─────────────────────────────
const POSTCODE_REGIONS = {
  // NSW
  '2000': 'Sydney CBD', '2010': 'Surry Hills', '2060': 'North Sydney',
  '2100': 'Manly', '2150': 'Parramatta', '2153': 'Baulkham Hills',
  '2170': 'Liverpool', '2200': 'Bankstown', '2250': 'Gosford',
  '2500': 'Wollongong', '2300': 'Newcastle',
  // VIC
  '3000': 'Melbourne CBD', '3004': 'South Yarra', '3121': 'Richmond',
  '3122': 'Hawthorn', '3067': 'Fitzroy', '3175': 'Dandenong',
  '3030': 'Werribee', '3150': 'Glen Waverley', '3550': 'Bendigo',
  '3220': 'Geelong',
  // QLD
  '4000': 'Brisbane CBD', '4101': 'West End', '4102': 'Woolloongabba',
  '4211': 'Gold Coast', '4350': 'Toowoomba', '4870': 'Cairns',
  '4810': 'Townsville',
  // SA
  '5000': 'Adelaide CBD', '5031': 'Mile End', '5041': 'Mitcham',
  '5162': 'Morphett Vale',
  // WA
  '6000': 'Perth CBD', '6005': 'West Perth', '6100': 'Belmont',
  '6163': 'Fremantle', '6430': 'Kalgoorlie',
  // TAS
  '7000': 'Hobart CBD', '7250': 'Launceston',
  // NT
  '0800': 'Darwin CBD', '0870': 'Alice Springs',
  // ACT
  '2600': 'Canberra CBD', '2601': 'Civic', '2602': 'Ainslie',
  '2615': 'Belconnen',
};

function postcodeToRegion(postcode) {
  return POSTCODE_REGIONS[postcode] || null;
}

function yearFromDate(dateStr) {
  if (!dateStr) return null;
  return dateStr.substring(0, 4);
}

function yearsActive(fromYear) {
  if (!fromYear) return null;
  return new Date().getFullYear() - parseInt(fromYear);
}

// ── ABR JSON API helpers ──────────────────────────────────────────────────────
async function abrGet(endpoint, params) {
  const url = new URL(`${ABR_JSON}/${endpoint}`);
  url.searchParams.set('guid', ABR_GUID);
  url.searchParams.set('callback', 'callback');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': 'AU-BizIntel-MCP/0.3 (ljdigital.io)' }
  });
  if (!res.ok) throw new Error(`ABR API HTTP ${res.status}`);

  const text = await res.text();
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

// ── AI opportunity assessment ─────────────────────────────────────────────────
async function generateOpportunityAssessment(entityData) {
  const activeSince = yearFromDate(entityData.abn_status_from);
  const years = yearsActive(activeSince);
  const region = postcodeToRegion(entityData.postcode);

  const prompt = `You are an AI business analyst specialising in Australian SMBs. Based on the following Australian Business Register data, generate a concise business intelligence profile.

Entity data:
- Name: ${entityData.entity_name}
- Entity type: ${entityData.entity_type}
- ABN status: ${entityData.abn_status} (since ${activeSince || 'unknown'}, ${years ? years + ' years in business' : ''})
- GST registered: ${entityData.gst_registered ? 'Yes, since ' + yearFromDate(entityData.gst_registered) : 'No'}
- Trading/business names: ${entityData.business_names.length ? entityData.business_names.slice(0,5).join(', ') : 'none listed'}
- Location: ${region ? region + ', ' : ''}${entityData.state || ''} ${entityData.postcode || ''}
- ACN: ${entityData.acn || 'none (not a registered company)'}

Respond ONLY with a JSON object in this exact format (no markdown, no explanation):
{
  "business_summary": "1-2 sentence plain English description of what this business likely does and its profile",
  "ai_opportunity": {
    "score": "High|Medium|Low",
    "signals": ["signal 1", "signal 2", "signal 3"],
    "proposition": "1 short paragraph describing 2-3 specific AI use cases most relevant to this business type and size"
  }
}`;

  const response = await anthropic.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 500,
    messages: [{ role: 'user', content: prompt }]
  });

  const text = response.content[0].text.trim();
  // Strip any accidental markdown fences
  const clean = text.replace(/^```json\n?/, '').replace(/\n?```$/, '').trim();
  return JSON.parse(clean);
}

// ── MCP Server ────────────────────────────────────────────────────────────────
const mcp = new McpServer({ name: 'au-bizintel-mcp', version: '0.3.0' });

// ── Tool: abn_lookup ──────────────────────────────────────────────────────────
mcp.tool('abn_lookup',
  'Look up an Australian business by ABN. Returns entity name, type, GST status, trading names, and location.',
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
        e.business_names.length ? `Trading/Business names: ${e.business_names.slice(0,5).join(', ')}${e.business_names.length > 5 ? ` (+${e.business_names.length-5} more)` : ''}` : null,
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
  { acn: z.string().describe('ACN — 9 digits, spaces optional.') },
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
        `${i+1}. ${r.Name}\n   ABN: ${r.Abn} | ${r.EntityTypeCode || ''}${r.State ? ` | ${r.State} ${r.Postcode || ''}` : ''}`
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
  'Get full entity profile for an Australian business as structured JSON.',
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

// ── Tool: research_prospect ───────────────────────────────────────────────────
mcp.tool('research_prospect',
  'AI-powered prospect intelligence. Given a business name or ABN, returns a full profile including business history, location, GST status, and an AI-generated opportunity assessment with specific AI use cases for that business type. Use this when you need to understand a business before a meeting, pitch, or outreach.',
  {
    query: z.string().describe('Business name (e.g. "Bunnings Warehouse") or 11-digit ABN'),
  },
  async ({ query }) => {
    try {
      let entity;

      // Detect if query looks like an ABN (11 digits, spaces allowed)
      const abnClean = query.replace(/\s/g, '');
      if (/^\d{11}$/.test(abnClean)) {
        const d = await abrGet('AbnDetails.aspx', { abn: abnClean });
        entity = formatEntity(d);
        if (!entity.found) return { content: [{ type: 'text', text: `ABN ${abnClean}: ${entity.error}` }] };
      } else {
        // Search by name, take first active result
        const d = await abrGet('MatchingNames.aspx', { name: query });
        if (!d || d.Message || !d.Names?.length)
          return { content: [{ type: 'text', text: `No businesses found matching "${query}". Try a more specific name or use the ABN directly.` }] };

        // Prefer active entities
        const names = d.Names || [];
        const active = names.find(r => r.Status === 'Active') || names[0];

        const d2 = await abrGet('AbnDetails.aspx', { abn: active.Abn });
        entity = formatEntity(d2);
        if (!entity.found) return { content: [{ type: 'text', text: `Could not retrieve details for "${query}".` }] };
      }

      // Build enriched profile
      const activeSince = yearFromDate(entity.abn_status_from);
      const years = yearsActive(activeSince);
      const region = postcodeToRegion(entity.postcode);

      // Generate AI assessment
      let aiInsights;
      try {
        aiInsights = await generateOpportunityAssessment(entity);
      } catch (aiErr) {
        aiInsights = {
          business_summary: 'AI assessment unavailable.',
          ai_opportunity: {
            score: 'Unknown',
            signals: ['AI assessment could not be generated'],
            proposition: 'Please try again or use get_entity_details for raw data.'
          }
        };
      }

      const profile = {
        // Identity
        entity_name: entity.entity_name,
        abn: entity.abn,
        acn: entity.acn,
        entity_type: entity.entity_type,
        business_names: entity.business_names.slice(0, 5),

        // History
        abn_status: entity.abn_status,
        active_since: activeSince,
        years_in_business: years,

        // Financial registration
        gst_registered: !!entity.gst_registered,
        gst_since: yearFromDate(entity.gst_registered),

        // Location
        state: entity.state,
        postcode: entity.postcode,
        region: region,

        // AI-generated
        business_summary: aiInsights.business_summary,
        ai_opportunity: aiInsights.ai_opportunity,
      };

      return { content: [{ type: 'text', text: JSON.stringify(profile, null, 2) }] };

    } catch (err) {
      return { content: [{ type: 'text', text: `research_prospect error: ${err.message}` }], isError: true };
    }
  }
);

// ── Start ─────────────────────────────────────────────────────────────────────
const transport = new StdioServerTransport();
await mcp.connect(transport);
console.error('AU-BizIntel MCP Server v0.3.0 running');
