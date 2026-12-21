# Versioned guild publication

Approved step 2 only, based on PR #76 (`e4671a7`), which depends on #75. Separate branch/PR; no automatic merge or deployment. Reuse step-1 authentication and guild scoping.

Contract: GET includes a decimal-string `guild.revision`. PUT requires decimal-string `expectedRevision` and a stable `publicationId`. Unknown guild starts at revision "0"; existing catalogs migrate additively to "1". A successful content change advances the revision once. An unchanged publication retains it. Store a durable, compact receipt scoped by guild/publication ID in the same transaction. Exact retries return the original publication revision/outcome plus the current catalog without reapplying; reusing the ID for different normalized input or submitting another stale publication returns 409. Receipts survive restart. No credential or full request/response snapshots are stored in receipts.

Concurrency: use a pinned database transaction and guild-row lock, including first creation; local process locks alone are insufficient. Return/read catalog and revision under the same transaction/row lock so readers never receive a revision from one state and messages from another. Never fall back to nontransactional publication. Use MariaDB BIGINT strings/BigInt, not Number.

Definitions: explicitly allow shared settings/schedule fields; reject local enabled/paused/disabled-message state, locks, usage and unknown fields in new requests. Preserve omitted commands/fields; replace messages only when explicitly supplied and entirely valid. Validate the merged schedule's message references before deleting anything. No command deletion operation. Preserve IDs and ordering; no-op comparison uses canonical object keys.

- [x] Write failing store and HTTP tests for required preconditions, stale/concurrent requests, retries/key reuse, no-op, rollback/uncertain commit and migration.
- [x] Implement pure validation/merge helpers, additive schema and pinned transactional publication/read paths.
- [x] Extend the existing SQL fake with transaction serialization, migrations and fault injection; clearly retain the live-MariaDB limitation.
- [x] Update prior API tests and documentation for the new contract; preserve library workflows and disabled integration.
- [ ] Run Node/browser checks and independent review; push a dependent ready PR.

Out of scope: file watchers, GuildSync client changes, SavedVariables writes, automatic sync, local preference installation, and live database configuration.

Verification ledger: all 258 tests passed before the last six test additions and final merged-catalog validation guards. Final targeted publication/access/legacy-API run: 26/26 passed. Syntax checks, README JSON examples and git diff --check passed. Independent final review found no blockers. No live MariaDB validation.

Blocked delivery: final full-suite and browser runs were rejected before execution because the automatic approval review service hit a usage limit, explicitly not a safety determination. Do not bypass this approval failure. Final full verification, push and dependent PR remain outstanding; changes are saved locally on feature/guild-publication-revisions.
