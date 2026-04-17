# Changelog

## [0.3.0] — 2026-04-14
### Added
- `research_prospect` tool — AI-powered prospect intelligence profile
  - Takes a business name or ABN
  - Returns full entity profile + AI opportunity assessment
  - AI score (High/Medium/Low), data-driven signals, specific AI proposition
  - Postcode → region mapping for 50+ major Australian postcodes
- `@anthropic-ai/sdk` dependency for AI assessment generation
- Graceful fallback if AI assessment unavailable

## [0.2.0] — 2026-04-01
### Fixed
- Switched to ABR JSON API (correct endpoints confirmed working)
- All 5 tools live-tested: Woolworths, Atlassian, BHP confirmed
- JSONP response parsing fixed

## [0.1.0] — 2026-03-31
### Added
- Initial scaffold with 5 tools: `abn_lookup`, `acn_lookup`,
  `search_business`, `check_gst_status`, `get_entity_details`
- stdio transport for Claude Desktop compatibility
- ABR JSON API integration
