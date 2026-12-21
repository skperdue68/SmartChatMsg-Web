# Editor Guild Publication Implementation Plan

> **For agentic workers:** Use executing-plans to implement these tasks in this session.

**Goal:** Add explicit officer-authorized publication from the public editor without changing local/library workflows.
**Architecture:** Discord authorization-code sign-in with PKCE establishes a short-lived, server-only editor session. An explicit per-ESO-guild officer allowlist grants publishing; public access never grants it. A separate bounded preview/confirm service writes through the existing transactional revision/idempotency catalog store. Browser proposals resolve numeric ESO IDs only from the selected account’s saved guildRoster.
**Tech Stack:** Existing Node HTTP server, MariaDB, browser JavaScript, Discord OAuth2.
**Spec:** User request: Add publication from the web editor — SmartChatMsg-Web, afterward.

## Global constraints
- Publishing defaults off and requires database + protected integration configuration.
- No service credentials or Discord OAuth tokens in browser code, storage, responses or logs.
- Existing Save to server library, Lua download, import/export and anonymous editing remain separate.
- Publish only selected shared definitions from the selected guild; preserve stable IDs and exclude local flags/history/private locked definitions.
- Explicit preview and confirmation; stale database revisions require a new review. Retry uncertain outcomes using the same publication ID.
- Own branch/ready PR; stack on #79 while it is open, retarget main if merged.

## Review focus
- Public/forged sessions, wrong guild, CSRF, state replay and non-officer Discord users cannot publish.
- Missing/ambiguous/unsafe guildRoster IDs never fall back to guild slots, Discord IDs or inferred history.
- Locked/private and unrelated-guild definitions never leak into proposals; malformed schedules fail before publication.
- Selection/workspace changes and delayed replies cannot publish an obsolete preview.
- Logout, session expiry, stale revisions and ambiguous database outcomes fail closed with bounded review/session storage.

### Task 1: Shared proposal and authenticated officer session
- [x] Add failing tests for roster resolution, shared-only projection and stable selection.
- [x] Implement a dedicated browser proposal module, reusing GuildSync’s shared-definition projection contract.
- [x] Add failing auth tests (OAuth state/PKCE/cookies/officer guild authorization/CSRF).
- [x] Implement bounded server-side OAuth/session storage with exact-origin writes and safe failures.

### Task 2: Preview and confirm endpoints
- [x] Test anonymous/wrong-guild/disabled/database-failure requests, preview-only behavior, CAS conflicts and duplicate retries.
- [x] Implement frozen bounded review storage and explicit prepare/confirm/cancel through the existing guild catalog transaction API.
- [x] Wire dedicated routes/configuration without changing existing service/library API behavior.

### Task 3: Editor controls and delivery
- [x] Test explicit user actions, stale workspace replies, login/logout and uncertain-result retries.
- [x] Add separate Publish guild updates dialog with command selection, preview and confirm; no edit/save auto-trigger.
- [x] Update config/docs and browser checks; run full Node and browser suites.
- [x] Independent read-only review, resolve findings, commit/push and open ready PR.

## Design decisions
- The editor has no existing human login. Its officer session uses Discord identify plus an explicit server-maintained per-ESO-guild allowlist; it does not inherit public editor/library access or infer authority from imported data. GuildSync’s separate publisher list remains separately configured and should designate the same officers as appropriate.
- Public OAuth callback is fixed to PUBLIC_ORIGIN/api/editor-publication/callback. Register that exact redirect with Discord; no caller-supplied redirects.
- Authentication and publishing are independently disabled by default. Existing deployments keep all editor/library behavior without configuring Discord.


## Completion evidence and rulings

- The implementation is on `feature/editor-guild-publication`. Prerequisite #79 merged during this work, so the ready PR targets current main rather than a deleted feature base.
- All 293 Node tests passed. The complete existing Playwright browser suite passed with the new end-to-end officer-publication scenario included.
- Browser coverage uses a local server, fake MariaDB and simulated Discord responses: cookie/PKCE callback, empty selection, scoped preview, explicit confirmation, local/private preservation, library save/download isolation and sign-out. No real officer accounts or production catalog writes were used.
- Independent read-only review found one recovery issue: ordinary preview expiration blocked retries of uncertain commits. Fixed by retaining unresolved previews for the active officer session and permitting retries of the same frozen publication beyond ordinary preview expiry; service/client regressions prove receipt replay after ten minutes.
- Follow-up independent review found no remaining important or critical issues. OAuth/session/preview state is bounded; credentials never appear in browser/API responses or publication audit output.
- Startup configuration and Discord callback registration are documented in README and .env.example. Deployment remains disabled by default; no production environment was modified.
