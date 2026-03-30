# AU-BizIntel MCP Server

**Australian Business Intelligence for AI Agents**

Built by [LJ Digital](https://ljdigital.io) — connecting AI agents to real Australian business data.

## What It Does

Gives any MCP-compatible AI agent (Claude, Cursor, Kilo Code, etc.) instant access to the Australian Business Register (ABR). Look up ABNs, search businesses by name, check GST status, and get full entity profiles — all in natural language.

## Tools

| Tool | Description |
|------|-------------|
| `abn_lookup` | Look up any ABN → entity name, type, GST status, location |
| `acn_lookup` | Look up a company by ACN (Australian Company Number) |
| `search_business` | Search entities by name (with optional state filter) |
| `check_gst_status` | Check if an ABN is currently GST registered |
| `get_entity_details` | Full entity profile as structured JSON |

## Quick Start

### Prerequisites
- Node.js 18+
- Free ABR API GUID — register at [abr.business.gov.au/Tools/WebServices](https://abr.business.gov.au/Tools/WebServices)

### Installation

```bash
git clone https://github.com/ljdigital/au-bizintel-mcp.git
cd au-bizintel-mcp
npm install
```

### Configuration

```bash
export ABR_GUID=your-guid-here
```

Or create a `.env` file:
```
ABR_GUID=your-guid-here
```

### Claude Desktop Config

Add to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "au-bizintel": {
      "command": "node",
      "args": ["/path/to/au-bizintel-mcp/src/server.js"],
      "env": {
        "ABR_GUID": "your-guid-here"
      }
    }
  }
}
```

## Example Usage

Once connected, ask your AI agent:

- *"Look up ABN 51 824 753 556"*
- *"Is Atlassian GST registered?"*
- *"Search for plumbing businesses in VIC"*
- *"Get full details for ABN 49 093 669 965"*

## Data Source

All data sourced from the [Australian Business Register (ABR)](https://abr.business.gov.au) — official Australian Government data. Updated in real time.

## Pricing

| Tier | Price | Calls/day |
|------|-------|-----------|
| Free | $0 | 50 |
| Pro | $9/month | 1,000 |
| Business | $29/month | Unlimited |

## Built With

- [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/sdk)
- [ABR Web Services API](https://abr.business.gov.au/Tools/WebServices)

## License

MIT — LJ Digital 2026
