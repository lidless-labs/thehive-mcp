# Changelog

## [Unreleased]

### Added
- Optional loopback Streamable HTTP with bearer authentication.

### Changed
- MCP tool calls share a 55-second deadline across upstream requests and reply preparation.
- Tool results use a 90,000 UTF-8 byte budget after JSON serialization.
- Cortex waits retain known job IDs and the last observed status so polling can resume.

## [2.0.0] - 2026-12-02

### Changed
- Every MCP mutation requires operator opt-in. Calls preview by default and execute only with `dryRun: false` and `confirm: true`.
- Bulk case tools issue at most 5 concurrent upstream requests.
- JSON tool output uses a 90,000 UTF-8 byte budget and stays parseable when truncated. Oversized arrays are truncated without formatting the full array. The upstream response body limit remains 10 MB.
- Cortex wait tools use a 50-second deadline and return the job ID when available so polling can resume.
- Cortex analyzer submissions advertise `destructiveHint: true` for client approval, and all Cortex connector tools advertise `openWorldHint: true`.

### Fixed
- The MCP handshake reports the installed package version. CI checks the installed executable and all 57 tool names on Node 20 and Node 22.
- Case, alert, and observable tools accept TLP 2.0 Red (`4`).
- Case tag additions and removals send tag deltas to TheHive so overlapping edits to different tags preserve both changes.

### Added
- Restored the `thehivectrl` and `thehivectl` aliases for read-only CLI commands and the dedicated `thehive-mcp` stdio executable.
- Every tool declares MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`).
- **`thehive_update_observable`** - Patch an existing observable (IOC, sighted, TLP/PAP, tags, message, similarity) and return the refreshed record
- **`thehive_list_alert_observables`**, **`thehive_list_alert_comments`**, **`thehive_create_alert_observable`**, and **`thehive_create_alert_comment`** - Read and extend an alert's observables and comments without promoting it to a case
- **`thehive_get_similar_cases`** and **`thehive_get_similar_alerts`** - Read-only similarity lookups for an alert or case using TheHive's `similarCasesLight` and `similarAlertsLight` queries
- **`thehive_list_responders`**, **`thehive_run_responder`**, and **`thehive_list_actions`** - Cortex responder support. `thehive_run_responder` is gated behind `THEHIVE_ALLOW_DESTRUCTIVE_TOOLS`

### Documentation
- Updated the README with MCP client configuration examples and a list of all 57 tools.
- Added `CONTRIBUTING.md`, `SECURITY.md`, and `CODE_OF_CONDUCT.md`.
- Added GitHub issue templates (bug, feature) with a `config.yml` that routes security reports privately, and a pull request template.

## [1.2.0] - 2026-05-31

### Added
- **`thehive_assign_case`** - Assign a case to a TheHive user by username or login
- **`thehive_update_case_custom_fields`** - Update case custom fields
- **`thehive_add_case_tags`** and **`thehive_remove_case_tags`** - Safely modify case tags without replacing the full tag set manually
- **`thehive_set_case_flag`** - Set or clear a case flag
- **`thehive_bulk_assign_cases`** and **`thehive_bulk_close_cases`** - Apply common case lifecycle updates to up to 50 cases
- **`thehive_case_timeline_summary`** - Summarize a case with related tasks, observables, and comments
- **`thehive_get_observable_enrichment_options`** - List Cortex analyzers that can enrich an observable
- **`thehive_run_analyzer_and_wait`** and **`thehive_wait_for_job`** - Poll Cortex jobs until terminal status
- **`thehive_summarize_job_report`** - Return compact Cortex report summaries
- **`thehive_merge_cases`** and **`thehive_promote_alert`** gated behind `THEHIVE_ALLOW_DESTRUCTIVE_TOOLS`
- `THEHIVE_ALLOW_DESTRUCTIVE_TOOLS` to keep MCP delete tools disabled by default
- `THEHIVE_ENABLE_RAW_QUERY` to keep the raw Query DSL MCP tool disabled by default
- Live test flags for read-only, write, destructive, and custom-field compatibility passes

### Security
- Updated vulnerable transitive `qs` dependency to 6.15.2
- Hardened environment parsing for TheHive URL, timeout, SSL verification, and destructive-tool flags
- Redacted sensitive values from TheHive API error details
- Added guardrails for raw TheHive query shape, range, sort, and name inputs
- Gated raw Query DSL MCP execution behind an explicit opt-in flag
- Fixed Proxmox installer repository naming and safer `.env` generation

### Fixed
- CI now fails when tests fail
- MCP server version now follows `package.json`
- The unauthenticated status call no longer sends API headers

### Changed
- Version bumped to 1.2.0
- Total tools: 35 -> 47
- Total unit tests: 68 -> 95
- Live integration script now skips cleanly when credentials are missing and gates write/destructive checks

## [1.1.0] - 2026-03-21

### Added
- **`thehive_close_case`** - Dedicated tool for closing cases with proper resolution status
- **`thehive_delete_case`** - Delete cases (with optional force flag)
- **`thehive_delete_alert`** - Delete alerts
- **`thehive_create_observable_bulk`** - Add multiple observables of the same type in one request
- **`thehive_query`** - Raw TheHive Query DSL for complex searches, date ranges, counting
- **`thehive_list_case_templates`** - List available case templates
- GitHub Actions CI workflow (Node 20 + 22, typecheck + test + build)
- `files` field in package.json for clean npm publishing
- CHANGELOG.md

### Fixed
- Case status values updated for TheHive 5 (TruePositive/FalsePositive/etc. instead of Resolved)
- Tool descriptions now reference correct TheHive 5 status enums

### Changed
- Version bumped to 1.1.0
- Total tools: 29 -> 35
- Total unit tests: 66 -> 68
- Total live integration tests: 29 -> 36

## [1.0.0] - 2026-03-19

### Added
- Initial release with 29 tools
- Case management (create, list, get, update, search, merge)
- Alert management (create, list, get, update, promote)
- Task management (create, list, get, update)
- Observable management (create, list, get, search)
- Task logs and comments
- User management
- Cortex integration (list analyzers, run jobs, get results)
- Server status/health check
- 3 prompt templates (case-summary, alert-triage, incident-response)
- 3 resources (open-cases, new-alerts, current-user)
- TheHive 5 compatibility fixes (204 PATCH, array observables, connector paths)
- Live integration test script
- 66 unit tests
