# Versioned guild publication

Approved step 2 only, based on PR #76 (`e4671a7`), which depends on #75. Separate branch/PR; no automatic merge or deployment. Reuse step-1 authentication and guild scoping.

Contract: GET includes a decimal-string `guild.revision`. PUT requires decimal-string `expectedRevision` and a stable `publicationId`. Unknown guild starts at revision "0"; existing catalogs migrate additively to "1". A successful content change advances the revision once. An unchanged publication retains it. Store a durable, compact receipt scoped by guild/publication ID in the same transaction. Exact retries return the original publication revision/outcome plus the current catalog without reapplying; reusing the ID for different normalized input or submitting another stale publication returns 409. Receipts survive restart. No credential or full request/response snapshots are stored in receipts.

Concurrency: use a pinned database transaction and guild-row lock, including first creation; local process locks alone are insufficient. Return/read catalog and revision under the same transaction/row lock so readers never receive a revision from one state and messages from another. Never fall back to nontransactional publication. Use MariaDB BIGINT strings/BigInt, not Number.

Definitions: explicitly allow shared settings/schedule fields; reject local enabled/paused/disabled-message state, locks, usage and unknown fields in new requests. Preserve omitted commands/fields; replace messages only when explicitly supplied and entirely valid. Validate the merged schedule's message references before deleting anything. No command deletion operation. Preserve IDs and ordering; no-op comparison uses canonical object keys.

- [x] Write failing store and HTTP tests for required preconditions, stale/concurrent requests, retries/key reuse, no-op, rollback/uncertain commit and migration.
- [x] Implement pure validation/merge helpers, additive schema and pinned transactional publication/read paths.
- [x] Extend the existing SQL fake with transaction serialization, migrations and fault injection; clearly retain the live-MariaDB limitation.
- [x] Update prior API tests and documentation for the new contract; preserve library workflows and disabled integration.
- [x] Run final Node/browser checks and independent review.

Out of scope: file watchers, GuildSync client changes, SavedVariables writes, automatic sync, local preference installation, and live database configuration.

Final verification: all 264 Node tests passed; the full Playwright browser suite passed. Syntax checks, README JSON examples and git diff --check passed. Independent final review found no blockers. The earlier approval-service usage block was resolved on the authorized retry. Database behavior is verified with the repository fake and static SQL review; no live MariaDB migration was run.

Delivery: feature/guild-publication-revisions is a separate branch based on PR #76 and targets security/guildsync-integration-access while that dependency remains open. Merge #75, then #76, then this stage; retarget dependent PRs as needed. No merge or deployment is authorized automatically.
