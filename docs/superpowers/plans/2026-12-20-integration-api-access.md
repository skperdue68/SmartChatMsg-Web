# GuildSync integration API access

Scope: implement the user-approved access-boundary stage only. This branch is based on SmartChatMsg-Web PR #75 (`d394cf3`) and its PR targets that branch while #75 is unmerged. Do not merge/deploy either PR automatically.

Design: use a server-only opaque bearer credential and an explicit ESO-guild-ID allowlist. No reusable service authentication exists in this repository; library entry passwords remain separate. The integration is independently disabled by default. Treat ESO IDs as canonical positive decimal strings (1–32 digits, consistent with GuildSync), never as Discord IDs or player guild slots. Validate at HTTP and store boundaries without Number conversion. Host/Origin restrictions remain, but authenticated server PUTs need no Origin header. Missing/invalid credentials return 401; wrong guild returns 403; malformed IDs return 400; disabled/unavailable integration returns 503. Reject before database reads/writes or request-body buffering. Preserve the public library and protected-library-password workflows.

Implementation and verification:
- [x] Establish the unchanged PR #75 baseline.
- [x] Write HTTP/config/store regression tests and observe relevant failures.
- [x] Implement a small integration-access module; wire config and route guards.
- [x] Update existing guild API tests to authenticate explicitly; retain library tests.
- [x] Document server-only settings, ESO ID semantics, service deployment and response codes.
- [x] Run all Node tests and browser checks; request independent review.

No GuildSync changes, file watchers, SavedVariables access, distribution, revisioning, or user preference merge behavior belongs in this stage. No live MariaDB deployment is available; database behavior uses the existing fake.

Baseline: 243 tests pass outside Windows sandbox filesystem virtualization; sandbox hard-link failures are environmental.

Verification: 251 Node tests pass; full Playwright browser checks pass. Independent review found the database-disabled body-buffering ordering issue; reproduced and fixed it, with no remaining blockers on re-review. Delivery uses a separate dependent PR; no live configuration or database was changed.
