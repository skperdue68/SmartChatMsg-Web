# Persistent Editor Publication and Readable Preview Plan

> **For agentic workers:** Use executing-plans to implement in this session.

**Goal:** Keep officers signed in, remember selected publishing commands across browsers, and show a message-focused preview.
**Architecture:** Add database-backed opaque publisher sessions and per-Discord-user/per-ESO-guild selection preferences using the existing MariaDB schema initializer. Retain HttpOnly cookies, exact Origin/CSRF checks and current guild authorization. Replace raw JSON preview with grouped message changes and bounded, escaped inline text diffs. Publishing still requires explicit preview and confirmation.
**Spec:** Latest user request: persistent Discord authentication, database-backed publishing selections, Added/Changed/Removed message preview with changed text highlighted.

## Constraints and decisions
- Server integration/publishing remain disabled by default; existing public editor/library/download/import/export paths remain available.
- Persistent sign-in defaults to 30 days of inactivity, configurable 1–365 days. Explicit logout revokes the stored session; officer policy is checked on every publishing request. Browser/server restarts do not log an officer out.
- Store only a digest of the opaque session cookie; never persist Discord access/refresh tokens. Database outages deny publishing rather than trusting a stale cache.
- Selection preferences are scoped by Discord account and numeric ESO guild ID. They contain stable command IDs, not definitions or local enable/disable flags. Restoring a selection never publishes.
- Preview groups all Added messages first, Changed next, Removed last. Render literal escaped message text and highlight inserted/deleted portions. Display readable setting-change notices so non-message changes are not hidden.
- Bound diff computation and state sizes. Preserve CAS/publication-ID retry safety, including uncertain results.
- Own branch feature/editor-publication-persistence and ready PR. Desktop preview fix has already shipped separately as GuildSync2 PR275.

## Tasks
- [x] Add tests for session/selection SQL storage, restart recovery, hashed cookie identifiers, isolation and failures; add additive schema/store.
- [x] Test persistent/sliding authentication, expiry, logout/revocation and database outage; integrate hydration into authenticated routes without weakening CSRF/OAuth.
- [x] Test remembered selections and authorization; add explicit preference endpoints and guarded client restoration/save.
- [x] Test grouped/escaped message diffs and bounds; replace technical preview with message changes and readable settings notices.
- [x] Extend real-browser flow for browser/server restart sign-in recovery, cross-browser preferences and message preview.
- [x] Update configuration/docs; run full tests and browser suite; independent review, fixes, commit/push ready PR.

Validation: 307 Node tests passed; browser flow covers sign-in, remembered selections in a separately authenticated browser, restored browser storage, explicit publication, and preservation of local files. Independent review required concrete nontext before/after settings; addressed with escaped setting comparisons.
