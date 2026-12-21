# Live SavedVariables Publication Fix

**Request:** Investigate an authenticated Alphabet Mafia preview failing with `Unsupported shared definition fields.`

**Evidence:** The editor builder passed the raw saved schedule to strict shared-schema validation. Reminder execution fields such as `completed` and `peerAt` are recognized as local/runtime by the existing model, but are not publication fields. A populated saved-state regression reproduced the generic error before the fix. The screenshot alone does not identify the exact offending field in the user's file.

**Fix:** Construct schedule/reminder definitions from their existing shared allowlists, matching the explicit projection pattern already used by the portable exporter. Keep source IDs/references, supported schedule options and availability configuration. Do not mutate the original local schedule, upload runtime/private metadata, or relax server validation. Report command and field location for unsupported submitted definitions, without values.

**Verification:** All 295 Node tests passed. The browser publication scenario additionally exercises completed/peer/private state, confirms those values stay out of the shared payload and remain in the downloaded local file. The complete Playwright browser regression suite passed. Independent read-only review found no important correctness or privacy issues.

**Delivery:** Own branch `fix/editor-publication-local-state`; ready PR against main. No OAuth, allowlist, service-token, database schema or GuildSync2 behavior changes.
