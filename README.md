# SmartChatMsg Web

A local Node application for editing SmartChatMsg event reminders and viewing promotion schedules. Full scheduling remains available inside the ESO addon; this is an optional larger editor for the same SavedVariables data.

## Development preview

This branch implements the event timeline redesign and requires the matching SmartChatMsg 2.1.0 addon changes. It is under review. Back up your current SavedVariables and use a copy for testing. No code is merged into the addon automatically.

## Run

Requires Node 22 or newer. File storage mode has no runtime package dependencies. The optional database backend uses `mysql2`, installed by `npm install`.

```sh
npm start
```

Open http://127.0.0.1:4173. Set `PORT` to choose another port. The server binds to loopback. Opening and editing SavedVariables stays in your browser. Only the explicit Save to server action uploads a complete configuration to the public shared library. Exit ESO before replacing a downloaded file; the editor does not write directly into game directories.

See [event controls and next occurrence](docs/event-controls.md) for clocks, tooltips, period states, duration and named deadlines.

## Workflow

1. Open the latest `SmartChatMsg.lua` and select the intended account and guild.
2. Set the real event date/time once. Add repeating reminder windows or time-sensitive one-time announcements, each with selected message variants.
3. Define optional important times, such as ticket sales closing one hour before the event. Message previews simulate the selected period.
4. Review the week/month overview. Windows and intervals illustrate eligibility, not guaranteed sends.
5. Existing schedules can be converted explicitly. Combine selected helper commands only after verifying the parent event time; source settings are backed up and paused.
6. If ESO has saved newer data, load the latest snapshot before export. Configuration conflicts block download. Cooldowns, usage, locked messages, unrelated accounts and unknown fields are preserved.
7. Download the updated Lua, back up the current file, and replace it while ESO is closed. Keep the filename `SmartChatMsg.lua`.

Named important time key `tickets` supports `%eventwhen:tickets%`, `%eventdate:tickets%`, `%eventtime:tickets%`, and `%eventcountdown:tickets%` with the matching addon. ET/CT/MT/PT guild timezone overrides retain wall-clock event settings.

## Tests

```sh
npm install
npm test
npm run test:browser
```

Browser checks use Playwright and synthetic in-memory SavedVariables. Set `BROWSER_PATH` to an installed Chromium-compatible browser, or install Playwright Chromium using `npx playwright install chromium`. No real account data is checked in.

Lua is parsed as restricted data and is never executed. Portable timeline JSON excludes locked messages and runtime history; full-file export preserves your account context and runtime state.

## Hosting at scm.perdues.me

Copy `.env.example` to `.env` in the project folder, then run `npm start`. Existing environment variables take precedence over `.env`. Defaults remain local if no configuration is supplied.

```dotenv
HOST=127.0.0.1
PORT=4173
PUBLIC_ORIGIN=https://scm.perdues.me
```

On the same server as your reverse proxy, forward HTTPS requests for `scm.perdues.me` to `http://127.0.0.1:4173` and preserve the incoming Host header. Point DNS to that server and configure its HTTPS certificate. Example Nginx location inside your existing HTTPS server block:

```nginx
location / {
    proxy_pass http://127.0.0.1:4173;
    proxy_set_header Host $host;
}
```

If Node runs in a container or the proxy is on another machine, set `HOST=0.0.0.0` and use the reachable service address/port in your proxy. For a direct LAN test, set `PUBLIC_ORIGIN=http://YOUR-SERVER-IP:4173` and open that exact address. Do not use `0.0.0.0` as the browser URL.

The public deployment includes an optional shared configuration library without logins. Save to server explicitly uploads the complete Lua configuration, including account names, locked content and runtime history. Unprotected configurations and event exports are publicly readable. Protected full configurations require their password to load. Hostnames and Origin headers must match the configured public origin or the local workspace. `.env` is ignored by Git.

## Optional MariaDB database backend

Shared library storage uses local files under `LIBRARY_DIR` by default. To store library records in MariaDB instead, set `SMARTCHATMSG_DB_ENABLED=true` in `.env` and provide the connection settings. The toggle defaults off, so existing installations and the library API behave the same until you enable it.

```dotenv
SMARTCHATMSG_DB_ENABLED=true
MARIADB_HOST=127.0.0.1
MARIADB_PORT=3306
MARIADB_USER=smartchatmsg
MARIADB_PASSWORD=YOUR_DATABASE_PASSWORD
# MARIADB_CONNECTION_LIMIT=10
```

`MARIADB_HOST`, `MARIADB_PORT`, `MARIADB_USER`, `MARIADB_PASSWORD` and `MARIADB_CONNECTION_LIMIT` use the same names as GuildSync. The database name is always `SmartChatMsg`, so GuildSync can connect to the same database without an extra name setting. On startup with the toggle enabled, the server connects without selecting a database, runs a `CREATE DATABASE IF NOT EXISTS` statement for `SmartChatMsg` and creates the library and GuildSync tables if missing. The MariaDB account needs permission to create the database/tables and ALTER the guild table for additive upgrades. Stop older integration writers before upgrading; the versioned API requires every publisher to use the new preconditions. Back up the database before a production upgrade. Existing library records are not rewritten by this migration. If startup cannot initialize the database, the server logs the error and exits.

The table `smartchatmsg_library` stores `id` (SHA-256 of the lower-case NFC name), `name`, `kind` (`configuration` or `export`), `content` (validated Lua or normalized event-export JSON), `bytes`, `created_at`, `updated_at`, `password_hash` and `password_salt`. Listing, loading, overwriting, deleting, passwords, quotas, throttling and validation work the same as file storage. Existing files in `LIBRARY_DIR` are not imported automatically; save entries again after enabling the database if you need them there. `npm run library:reset-password` uses the same `.env` and updates the database record when the toggle is enabled.

The server also creates four guild-level tables for GuildSync:

- `smartchatmsg_guilds`: `guild_id` (numeric ESO guild ID as a decimal string), optional `guild_name`, `revision` (unsigned BIGINT), `updated_at`.
- `smartchatmsg_commands`: `guild_id`, `command_id`, `command_name`, optional `display_name`, `output_channel`, `run_at`, `settings_json`, `schedule_json`, `updated_at`.
- `smartchatmsg_messages`: `guild_id`, `command_id`, `message_id`, optional `name`, `display_order`, `text`, `variant`, `updated_at`.
- `smartchatmsg_publications`: `(guild_id, publication_id)` primary key, canonical request fingerprint, committed `revision`, whether content changed, and `created_at`. These durable compact receipts contain no credentials or full request/response snapshots. They are retained so an old retry can never republish over newer content; do not delete them while a publisher may retry those IDs.

Commands and messages are stored per **ESO guild ID**, not per account, Discord server ID or the player's local guild slot. Use the actual `GetGuildId` value recorded in SmartChatMsg's `guildRoster[].guildId` and GuildSync's ESO guild binding. A numeric format cannot establish which system an ID came from: the administrator must configure the correct ESO IDs. The tables hold only command and message definitions; message usage, cooldowns and other per-user status stay on the GuildSync side. Saving a library configuration does not change these tables. GuildSync fills and updates them through the upsert API below. Keep `password_hash` and `password_salt` private. GuildSync-side file writing is separate and is not changed by this repository.

GuildSync can check readiness with `GET /api/integration/status` on the SmartChatMsg server before using the database:

```json
{
  "database": {
    "enabled": true,
    "ready": true,
    "name": "SmartChatMsg",
    "table": "smartchatmsg_library"
  }
}
```

`enabled` shows whether `SMARTCHATMSG_DB_ENABLED` is on. `ready` is true only when the database is enabled and a live check finds the `SmartChatMsg` database and all seven library/GuildSync/editor-state tables usable. With file storage, both values are false. This existing endpoint reports **database readiness only**, not whether the independent command integration is enabled or the caller is authorized. The endpoint always returns JSON with status 200 when the check runs, allows only GET and HEAD, and uses the same Host and Origin rules as the library API. It exposes no service credentials or authorized-guild list.

### GuildSync guild commands API

The command API is **disabled by default**, independently of library/database storage. To enable it on the hosting server, configure:

```dotenv
SMARTCHATMSG_INTEGRATION_ENABLED=true
# Set a newly generated server-only secret here; do not use a library password.
SMARTCHATMSG_INTEGRATION_TOKEN=
# Replace with the actual authorized ESO guild IDs, comma-separated.
SMARTCHATMSG_INTEGRATION_GUILD_IDS=1234567890
```

Generate the token with an established secure generator, for example `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`, and store it securely on the SmartChatMsg-Web host and the authorized calling backend. Enabling the integration without a valid token (32–512 bearer-token characters, no whitespace) or explicit guild-ID list fails startup with a configuration error that does not include the values. A configured token alone does not enable the API. Changes require a server restart. The existing library still works when integration is disabled.

Every command API request, including GET and HEAD, requires `Authorization: Bearer <server-only token>`. The credential grants reads/writes only for the configured ESO guild IDs; there is no wildcard. Call from a trusted backend over HTTPS, or loopback HTTP on the same host. Forward the Authorization header through the reverse proxy. Never send credentials in a URL, log them, embed them in browser code, or put them into SavedVariables/exported configurations. There is no browser service-login flow. The calling backend must separately authorize its own users before exercising these service privileges; GuildSync-side user/publication controls are a later stage.

`GET /api/integration/commands?guildId=GUILD_ID` returns the stored commands and messages for one guild as JSON. `PUT /api/integration/commands?guildId=GUILD_ID` upserts commands and messages for that guild. `HEAD` follows GET authorization/status without a response body. Only GET, HEAD and PUT are supported. PUT requires `Content-Type: application/json`. Authenticated server requests need no Origin header; if one is sent, it must match the existing Host/Origin policy. Matching Host/Origin without a credential grants nothing. The separate library API retains its existing Origin and entry-password rules.

Provide exactly one `guildId` query parameter. The value and returned/stored identity are canonical **decimal strings** of 1–32 digits, positive and without leading zeros, whitespace, signs, fractions or exponent notation. Never convert an ESO guild ID to a JavaScript Number; doing so can lose precision. A player guild slot can change between accounts and must not be used as the shared identity.

Command API responses use `Cache-Control: no-store`:

| Status | Meaning |
| --- | --- |
| `401` | Missing/invalid service credential; includes a Bearer challenge. |
| `403` | Credential does not authorize this ESO guild, or existing Host/Origin rules reject the request. |
| `400` | Missing, repeated or invalid guild ID, or invalid payload. |
| `404` | Authorized guild has no published catalog. |
| `405` | Unsupported method after authentication/authorization. |
| `428` | Missing `expectedRevision`; read the catalog before publishing. |
| `409` | Stale revision or publication ID reused with different input; no changes applied. |
| `503` | Integration disabled, database backend off, or database data unavailable. |

Integration enablement, credentials and guild authorization are checked before command data access or request-body buffering. Numeric IDs are also validated at the database-store boundary. This API adds no GuildSync file access, watchers, automatic distribution, or changes to local user preferences.

The `PUT` body requires `expectedRevision` and `publicationId`, optional `guildName`, and a `commands` array. Each command requires `id` and `name`, with optional `displayName`, `outputChannel`, `runAt`, `settings`, `schedule` and `messages`. Each message requires `id` and nonempty `text` (at most 100,000 characters), with optional `name`, `displayOrder` and `variant`. Unknown or local-only fields are rejected instead of silently ignored.

A command is updated only with the fields supplied; omitted fields and commands remain unchanged. Supplying `messages` explicitly replaces that command's list; an empty list clears it only if no retained schedule references those messages. All definitions and the resulting schedule/message references are validated before any deletion, and the whole publication commits or rolls back together. There is no command-delete operation. Keep command/message IDs stable when renaming or updating content.

Shared command settings are `reminderMinutes`, `reminderRetryMinutes`, `autoPopulateCooldownMinutes`, `autoPopulateOnZone`, `openStatusPanelOnRun`, `populateSound`, `shareGuildOfficerCooldowns` and `condensedDateTime`. Schedule definitions use the current EVENT/REMINDER timeline structure: dates/times/timezone, recurrence and rotation configuration, named important times, reminder windows/intervals/availability, message references and variants. Availability's `enabled` flag controls the allowed-time-window policy; it is distinct from a user's command/message on/off choice.

Do not publish `schedule.enabled`, `schedule.paused`, reminder-row `enabled`/`paused`, `disabledMessageIds`, global sending preferences, locks, usage counts, cooldowns or delivery history. Those remain local. Existing pre-revision catalog rows are preserved during migration; any non-shared fields in an old catalog must be explicitly corrected before a new publication validates. The integration does not rewrite SavedVariables or re-enable anything locally.

#### Revisions and duplicate prevention

1. Read the authorized guild catalog. Its `guild.revision` is a decimal string. A missing catalog returns 404; publish its first version with `expectedRevision: "0"`.
2. Generate a new stable `publicationId` for that intended publication (for example a UUID). Read the current revision into `expectedRevision`; do not convert revisions to Number. They range from "0" through "18446744073709551615".
3. PUT the definitions and those preconditions. A content change increments the revision once; unchanged content retains both the revision and catalog update time. Creating a catalog, including an explicitly empty one, creates revision "1".
4. If the response is lost, resend the same publication ID and the same normalized input, including its original expected revision. Do not generate a new ID or change the expected revision for a retry. The receipt returns `publication.replayed: true` without applying anything again, even after restart or a later publication.
5. A different publication with an outdated revision gets 409 with `code: "REVISION_CONFLICT"` and `currentRevision`. Reload, review/merge your intended changes, then use the fresh revision and a new publication ID. Reusing an existing ID for different input gets 409 with `code: "PUBLICATION_ID_REUSED"`.

On replay, `publication.revision` and `publication.changed` describe the original committed operation; `guild` is the **current** catalog and may have a later revision. This deliberately avoids retaining entire old configurations in retry receipts. Receipt IDs are case-sensitive and scoped by ESO guild; use 1–128 letters/digits/dots/underscores/colons/hyphens. Revision checks and receipt insertion are protected by a pinned MariaDB transaction and guild-row lock, not just a process-local lock. GET also reads revision and definitions under one transaction. Existing pre-revision catalogs receive revision "1" through an idempotent additive migration; unrelated library data, catalog content and IDs are preserved.

Example first-publication `PUT` body:

```json
{
  "expectedRevision": "0",
  "publicationId": "4be3ac12-25ae-4a80-a7a5-726fc9ac0900",
  "guildName": "Alpha",
  "commands": [
    {
      "id": "cmd-tours",
      "name": "tours",
      "displayName": "Tuesday Tours",
      "outputChannel": "Officer",
      "runAt": "ON_DEMAND",
      "settings": { "reminderMinutes": 60, "shareGuildOfficerCooldowns": false },
      "schedule": null,
      "messages": [
        { "id": "msg-one", "name": "Greeting", "text": "Hello Alpha", "displayOrder": 2, "variant": "ALL" }
      ]
    }
  ]
}
```

GET returns `{ "guild": ... }`. A first successful PUT additionally returns publication metadata:

```json
{
  "guild": {
    "guildId": "1234567890",
    "revision": "1",
    "guildName": "Alpha",
    "updatedAt": "2026-12-16T06:00:00.000Z",
    "commands": [
      {
        "id": "cmd-tours",
        "name": "tours",
        "displayName": "Tuesday Tours",
        "outputChannel": "Officer",
        "runAt": "ON_DEMAND",
        "settings": { "reminderMinutes": 60, "shareGuildOfficerCooldowns": false },
        "schedule": null,
        "messages": [
          { "id": "msg-one", "name": "Greeting", "text": "Hello Alpha", "displayOrder": 2, "variant": "ALL" }
        ]
      }
    ]
  },
  "publication": {
    "id": "4be3ac12-25ae-4a80-a7a5-726fc9ac0900",
    "revision": "1",
    "changed": true,
    "replayed": false
  }
}
```

## Migrating a legacy schedule

Open the file and select the account, guild and event. Enter the actual activity date and time at the top of the event editor, review its recurrence and weekday override, and click **Apply event settings**. The highlighted legacy panel offers **Review and convert this event**. Review its periods and selected messages, then confirm. If the old event used several helper commands, select the actual parent event in **Combine & transfer**, select only its related helpers, and review the combined result. Source schedules are archived and backed up, not silently deleted. Load a latest snapshot before export if ESO has updated usage since opening the file. Download the Lua, close ESO, back up the current file and replace it.

## Event weekdays are not advertising weekdays

The optional advanced weekday override chooses which dates count as event occurrences. It never filters the weekdays on which reminders may run. For weekly Tuesday Tours, leave the override off and use a Tuesday event date, or select Tuesday only. A reminder window beginning Monday still runs on Monday. Selecting Tuesday and Thursday schedules two separate event occurrences each eligible week, each with its own reminder windows. Imported selections are preserved; disable the override and Apply event settings if you want to return to the anchor date's weekday.

Only relevant controls are shown: faction settings for faction rotation; repeat intervals for recurring schedules; weekday overrides for supported recurrence types; and frequency, lateness or finish windows according to a reminder's repeat/once configuration.

## Shared server library

Use **Server library** to list saved configurations and click a name to load one, even before opening a local file. **Save to server** saves your applied editor changes under a friendly name. Names are case-insensitive. Saving an existing name opens an in-page confirmation: choose **Overwrite saved file** to replace it, or **Cancel** to keep the existing server copy. Replacement retains the library ID and original creation date, records its update time, and publishes the validated file atomically. Loading a file alone never overwrites it. Each entry has a Delete button. Deleting requires confirmation and its password when protected; your loaded workspace and local ESO files remain unchanged.

Loading copies the configuration into the editor. **Download updated Lua** includes that configuration plus your applied changes; it never modifies the server copy or ESO files. Full-file loading retains the stored accounts and guilds. To transfer selected events between accounts, use the separate event import/export controls instead.

Save and download use the same validation and latest-snapshot merge, preserving cooldowns and usage. Apply form changes before saving. If ESO has written newer runtime data, load that latest snapshot first; conflicting configuration edits block saving until resolved.

The server stores records in `data/shared-library` by default, excluded from Git. Set `LIBRARY_DIR` in `.env` to change it; relative paths resolve from the server working directory. Keep this directory across deployments and back it up. The systemd service user must be able to write it. Internal `.scm` records contain metadata plus Lua or validated event-export JSON; use the app's download button to obtain the installable `SmartChatMsg.lua`.

Because the library has no logins, it is limited to protect the server: at most `LIBRARY_MAX_FILES` entries (default 500) and `LIBRARY_MAX_BYTES` in total (default 1 GiB), at most `MAX_CONCURRENT_UPLOADS` uploads being received at once (default 4, extra uploads get `503`), and an entry's overwrite password is locked against further guesses after 5 consecutive failures (30 seconds, doubling up to 15 minutes; held in memory, so a restart clears it). Raise the limits in `.env` if your guild needs more. Consider also adding request rate limiting at your reverse proxy.

Uploads accept Lua files up to 20 MiB. If Nginx Proxy Manager rejects larger uploads, set `client_max_body_size 40m;` in the proxy host's Advanced configuration. After pulling the update, restart your service with `sudo systemctl restart scm-web`. If you enable the optional database backend, run `npm install` once so the `mysql2` driver is available.

## Rotating activities

Special pattern **Rotating event** cycles an ordered list of activity names by scheduled occurrence. `%eventactivity%` inserts the selected name. Both activity and faction rotations support cancelling individual dates with Keep rotation moving or Postpone selection, plus Undo. All settings and exceptions are retained in SavedVariables and sharing. See [rotation and cancellation controls](docs/event-controls.md#rotating-event-and-cancellations). This feature requires the matching SmartChatMsg addon update; earlier addon releases do not understand EVENT_ROTATION.

Guild choices also read the addon’s saved guild roster, so an empty account can create or import its first event without an existing message. Run the matching addon update and let ESO save the file first. Guild names/IDs/slots are account-specific runtime metadata and are not replaced by portable event imports.

Monthly weekday recurrence now uses explicit First–Fifth or Last and Sunday–Saturday selectors. For the last Sunday of every month, select Monthly on weekday, Last, Sunday, interval 1. Older numbered-weekday schedules keep their prior behavior. Install the matching addon update before using explicit Last rules.


## Reminder availability and daily limits

Inside a reminder, open **Availability** and enable **Limit when this reminder may run** to choose announcement weekdays, allowed server-clock hours, and an optional maximum announcements per server calendar day. Leave it off to keep existing behavior. This does not change the event recurrence: a Tuesday event can have announcements allowed on Sunday and Monday. The overall promotion start/finish still apply.

For one announcement per day between 7 AM and 10 PM, use a repeating reminder, choose those hours, and set the daily maximum to 1. **Send once** instead means once per whole event occurrence. Counts advance only when you send or the addon recognizes a matching announcement from another player; preparing or timing out a message does not consume an announcement. Counts persist across reloads, and reset at midnight in the schedule's server timezone. Time-sensitive reminders still respect availability and daily limits.

In day view, hatched bands show the overall promotion range and bright bands show allowed hours. Drag or resize a bright band, then choose **Only this date**, **Every weekday**, or **All eligible days**. Date overrides take priority over weekday overrides, which take priority over usual hours. Dashed borders and badges identify overrides; **Reset date** or **Reset weekday** removes that override and inherits the next applicable hours. Undo also restores the previous timeline edit. Changes cannot expand the overall promotion range or enable an excluded weekday.

Hours finishing earlier than they start cross midnight. Overrides belong to the date the window opens, even when editing its continuation after midnight. Daily counts use the actual send date. Daylight saving time follows the configured server timezone. The web overview shows eligibility, not guaranteed sends or a live connection to ESO.

Availability and overrides travel with event exports; recipient daily usage is kept separately. Use the matching addon update before installing files containing availability settings. The addon continues to offer scheduling controls directly; https://scm.perdues.me provides the larger editor.


The server library can also preserve an empty reminder timeline as an unfinished draft. A successful save names those drafts in a warning, and loading restores their messages, settings and usage unchanged. Complete their reminder periods before using **Download updated Lua** for ESO. Other invalid schedule values and latest-snapshot conflicts still block saves.


New entries default to **On demand**. **On demand** and **Startup** hide scheduling-only fields and do not require event dates, durations or reminder timelines. Switching to **Scheduled** reveals those controls. Switching away preserves the stored schedule for later reuse; inactive scheduling data does not block a full-file save or download.


### Standalone recurring reminders (no event)

Set **Run at** to **Recurring (no event)** to announce from the ordinary **Message pool** on chosen weekdays and guild-timezone hours, without creating an event date, event bar or event substitutions. Choose the days, **From** and **Until** (the finish may be earlier than the start to cross midnight), **Repeat every** in whole minutes from 1 to 1440, an optional **Daily maximum**, and **Enabled**. The editor previews the next three announcements and the sidebar shows the next one plus an `Every 30 min`-style summary. These entries are not drawn in the Day/Week/Month overview because they have no actual event.

A simple weekday/hour reminder is saved as a standalone Period Timeline: `timelineVersion = 1`, `mode = "REMINDER"`, a `startDate`/`startTime` repeat anchor, `DAILY` recurrence (all seven days) or `WEEKLY` with a `weekdays` map, and one `reminders` row whose `start`/`finish` use `DAY` anchors with `intervalMinutes`, `messageIds` and `enabled`. `eventDurationMinutes` is omitted and `specialPattern` stays `NONE`. The stored `settings.runAt` remains `"SCHEDULED"` so the addon's scheduler processes the timeline. Reminder timelines travel with event JSON sharing; the guild scheduling timezone must match on import. Switching Run at away keeps the stored timeline for later reuse.

A reminder that the simple form cannot represent exactly (several windows, monthly recurrence, availability rules, one-time notices) opens the full Period Timeline editor instead, keeping the reminder mode; event-only controls such as event duration, special patterns and rotation are hidden, and period starts may follow the reminder anchor.

The companion addon must accept `mode = "REMINDER"`; earlier releases rejected every non-EVENT timeline and discarded the schedule while loading SavedVariables.

### Ordinary command message pools and delivery settings

On demand and Startup have a message pool for the selected command and guild. Only checked messages are eligible for selection. Reminder periods, scheduled variants and event tokens do not apply. The separate **Message pool** section lists those templates with enable checkboxes and a preview eye icon at the end of each item; the **Message library** below edits their contents. Scheduling controls are hidden for these modes. Its insertion menu offers `%timeofday%`, `%guild%` and `%zone%`. The legacy `%time%`, `%greeting%` and `%morning%` aliases still work in existing templates, but are omitted from the menu to avoid duplicate choices. Switching Run at updates these controls immediately and preserves any stored schedule for later reuse.

**Preview announcement** shows the current template (including unapplied text) alongside the expanded result, with a simulated server clock, sample player zone and resulting character count. It does not save, send or consume cooldowns. Ordinary previews use literal date/time countdown detection rather than an event schedule; explicit timezone text is needed for an automatic literal countdown, matching the addon. Common weekday/tomorrow/numeric-date/time formats are tested against native Lua output. Unusual or malformed date/link spellings may differ from ESO's full parser. Unknown or schedule-only tokens remain visible without a schedule.

**Command delivery** restores Repeat Frequency (blank disables), Retry Delay (0 disables; capped at the smaller of Repeat Frequency and Cooldown), Auto Populate Chat on Zone and its Cooldown for On demand/Startup. Timed repetition and zone population are alternatives. Notification sound and Open Status Panel on Run also apply to scheduled entries; status-panel opening requires an active automation behavior. Sounds are ESO keys, with `DUEL_START` the default and `NONE` silent. The web editor can select keys; sound playback is in ESO.

The toolbar's **Account settings** edits the default slash-command guild, unsent-chat timeout/revert delay (at least 30 seconds) and default scheduling timezone. Default-timezone changes retain entered event dates/clocks for guilds following that default, leaving explicit guild overrides and runtime history unchanged. Full Lua saves include account defaults; portable command/event sharing transfers command delivery choices, while recipient account defaults and runtime history stay local.

New numeric command/account inputs accept whole, nonnegative input only, including pasted data. Repeat Frequency accepts 0 or blank as off. Native minimums still apply on save: zone cooldown is positive, and chat timeout is at least 30 seconds. Relative scheduled offsets retain their intentional negative values.

New guild entries and important-time keys use in-page forms instead of browser text prompts. Missing guild names are collected alongside the entry name, validation is inline, Enter submits, and Cancel/Escape leave the file unchanged.


### Delivery sliders and notification sounds

On demand/Startup delivery now provides linked sliders and editable exact-minute fields. Repeat Frequency runs from Off to 24 hours; Retry Delay from Off to 60 minutes; Cooldown from 15 minutes to 480 minutes (8 hours). Sliders move in one-minute steps, including keyboard arrows. Focus a time slider with Tab: Arrow keys adjust one minute, Shift+Arrow adjusts 15 minutes, Page Up/Down adjusts one hour, and Home/End jumps to its limits. Count sliders use one per arrow or five with Shift/Page keys; the account chat-timeout slider uses one second per arrow, ten with Shift, and thirty with Page keys. The label help lists the available keys. Typing updates the slider and readable duration, such as 125 minutes → 2 hours 5 minutes. Typing a positive value outside the slider's range preserves that exact value and shows a note; loading an older value does not truncate it. Retry remains unavailable without timed repetition and is capped by the smaller of Repeat Frequency and Cooldown on save. Scheduled entries keep their separate reminder intervals.

Notify Sound is a real dropdown with all 22 keys in the addon's useful-sound catalog, including NONE and DUEL_START. A custom key already present in the file remains selectable and is preserved. Unlike the former suggestion field, the dropdown does not filter its choices to the currently selected name. Actual availability/playback is determined by ESO; no browser sound playback is claimed.

Delivery explanations are shown through label help popups. Retry Delay is capped live in both controls to the smaller of Repeat Frequency and Cooldown, and shrinks when either is reduced. Auto Populate Chat on Zone, Open Status Panel on Run and Notify Sound share a row. The sound label sits beside its dropdown, vertically centered with the checkboxes. New messages expand immediately with text-box focus; their name appears in the editable name field and collapsible heading without a duplicate bold line.


### Selecting ordinary messages and enabling events

For On demand/Startup, check or uncheck templates in **Message pool** to control random selection. Unchecked messages remain visible, saved and editable so you can re-enable them. They remain recognizable when other players send them, preserving shared cooldown protection. If no templates are enabled, the command does not prepare a message. Hover or focus a pool entry to see its expanded announcement and original template using the current server clock and a sample player zone. The pool only includes the selected command/guild; Scheduled reminder pools remain independent.

Pool selection updates the working configuration immediately. Apply message commits edited template text; save to server or download Lua persists the working configuration. Disabled flags travel through sharing, with IDs remapped for the recipient, while private locked-message selections and runtime history remain local. Use the matching addon update for execution-time filtering and native Enabled checkboxes.

The event settings use an **Enabled** checkbox instead of the old Enabled/Paused/Disabled dropdown. New events start enabled. Existing paused events display unchecked; checking and applying enables the event and clears its paused flag. Unchecking retains the event's timing/messages and stops scheduling. Native runtime pause/resume commands remain supported. The redundant guidance paragraph below Apply event settings has been removed; field-level help still explains dates and anchors.

Retry Delay for ordinary On Demand/Startup repetition is bounded by the smaller of Repeat Frequency and Cooldown. Reducing either value reduces a larger retry delay; raising one does not bypass the other. Install the matching addon retry-cap update so native execution and the web editor use the same rule.

Message Library cards have a highlighted border while their template or applicable variant contains unapplied changes; Apply message removes it. Reverting to the applied value removes it too. Applied edits still need a server save or Lua download to persist outside the editor. For On demand/Startup, disabled messages show `(disabled)` after their library name; pool entries use their checkboxes without that suffix. Names and outgoing text are not modified by this display label.

### Calendar-based Period Timeline

Each scheduled period uses **Period Label**, **Period Status**, and side-by-side **Period Starts** / **Period Stops** calendars with server-time pickers. Dates show the next event occurrence in the guild/event scheduling timezone. Future recurring periods follow the same relative day and server clock; they are not fixed one-off dates. Existing elapsed-minute and important-time references retain their meaning when unchanged. Editing a boundary converts it to a server-day/time anchor supported by the ESO addon.

Normal periods must start on or before the event. Check **Allow promotion after event starts** for underway periods; event duration still caps delivery unless the existing event-end exception is enabled. Stops cannot precede starts. Use **Send once** for a notice at a single instant; repeating periods need a nonzero duration. Invalid dates, nonexistent daylight-saving clocks, and overlapping periods are reported before Apply.

Create named moments with **+ Add important time** in **Important times**. Pick its date and server time and Apply; it is saved relative to the event and follows repeating occurrences. Reference it in templates with `%eventtime:key%`, `%eventwhen:key%`, `%eventdate:key%`, or `%eventcountdown:key%`. Anchor dropdowns and minute arithmetic are no longer needed in the period editor.

### Current Period Timeline format only

Scheduling uses only the Period Timeline format (`timelineVersion = 1` with `mode = EVENT`, or a standalone reminder with `mode = REMINDER`). Opening a file, loading a server configuration, reading a latest snapshot or importing a scheduled event rejects older schedule formats; no automatic conversion is performed. Other accounts or events are not partially installed when a file is rejected. Old phase conversion, helper-command combination and older single-event transfer controls have been removed. Use the current Import / Export selection tools for one or many events. On Demand and Startup configurations do not require a schedule.


### Delivery-control availability

On Demand and Startup match the ESO addon: enabling Auto Populate Chat on Zone disables both Repeat Frequency and Retry Delay (slider and exact-minute input); Cooldown remains editable. Turning zone population off restores Repeat Frequency. Retry Delay also requires a positive repeat frequency and is capped by the smaller repeat/cooldown value. Scheduled hides and disables these ordinary controls because its periods provide the timing.


### Native operational switch and reserved names

The ESO addon's `/scm off` and `/scm on` switch only scheduled sending. The saved operational flag is retained in Lua files; loading the latest ESO snapshot preserves that snapshot's current switch during download merging. Event transfers do not change another account's operational switch. The web editor rejects built-in command names (`on`, `off`, `schedule`, `status`, `retry`, `resetcooldowns`, `send`, `scm`, `scmdebug`) when creating, applying, transferring or saving configurations.

Message-pool previews open only from the eye icon (hover, keyboard focus, or click), leaving the message checkbox and text clear for selection. The popup prefers the right side of the item, flips left near the screen edge, and uses space above or below on narrow screens. Escape dismisses the preview. Scheduled previews still simulate a time inside the announcement period and show both the substituted announcement and its template.

Explicit event countdowns (`%eventcountdown%`, offsets such as `%eventcountdown-60m%`, and named deadlines) retain day/hour/minute precision even far ahead of the event. For example, `10d 6h 17m` versus `10d 5h 17m` for ticket sales closing one hour earlier. Positive countdowns round up to the next minute; a reached/past deadline shows `now`/`passed`. Automatic event-time countdown insertion keeps its approximate display.


### Server-saved event exports and overwrite passwords (3.03)

In Import / export, select events (or all events) and choose **Save selected export to server**. These entries are labeled **Event export — review and merge** in Server library. Click one to review available events for the currently loaded account, then **Import selected events → Merge events**. This updates selected matching command/guild settings while retaining unrelated events, account defaults, runtime history and private locked content. Guilds map by name and unknown guilds are skipped. Loading an export never replaces the full workspace. Download event JSON from **Export selected events** in Import / export; Server Library no longer has a separate download-export button.

Full configuration entries remain a separate type: opening one loads a copy of all its stored accounts into the editor. Download updated Lua includes applied changes. Names are shared across both entry types; an existing name cannot be changed to the other type.

When saving either type, an optional **Password** protects later replacement. Enter that password in the overwrite confirmation. Passwords are salted and hashed with scrypt, kept only in server metadata, and never included in public lists, exported JSON or Lua downloads. Protected full configurations require this password to load; event exports remain readable for review and merging. Existing unprotected entries can acquire a password on overwrite; protected entries keep their password. There is no password reset or removal UI. Cancel preserves the server copy; use another name to publish a separate version.

### Condensed substitutions

**Use condensed dates and times** in Event settings is stored per command + guild and defaults on when no preference has been saved; an explicit unchecked preference is preserved. Dates become `11/07`, clocks become `8PM ET` or `645PM ET`, and weekday references become `Sat 11/07`; today/tomorrow wording stays relative. Signed offsets and named important times follow the same format. Previews reflect the checkbox immediately; Apply event settings saves it. Literal template text is not rewritten. The setting travels through JSON and Lua transfers. Use SmartChatMsg **3.03** for matching in-game output and duplicate recognition of either format.

In **Save to server**, click an existing file in the list to copy its exact name into the save field. This selects a name only; it does not load or overwrite the file. Only compatible file types are shown (full configuration or event export). Click Save to server afterward to confirm replacement and supply its password if protected. In the regular Server library browser, clicking an entry still opens the configuration or export review.


### Library organization and overview navigation

Server Library separates **Configurations** from **Exports** and sorts names alphabetically within each category. Save dialogs retain compatible-type filtering and clicking a filename still selects its exact save name. Delete requires confirmation; protected entries use their existing password. Password attempts are throttled jointly across overwrite and delete, and deleting a file frees its library quota. Protected configurations require the password to load, including direct file requests. Export read access remains public.

In Import / export, **Import from Saved Server Export** and **Choose import file** are separate, spaced actions. Week and Month overview views now have previous/next controls and a visible period label; filters remain selected and month navigation advances from the first day of the month to avoid 29th–31st rollover. Day drilldown remains available. The footer reads **SmartChatMsg 3.03+** and the calculated field is labeled **Next Event Occurrence**.

### Sharing Guild and Officer cooldowns

**Share cooldowns between Guild and Officer chat** is optional per command + guild. In the web editor it defaults on when no preference is saved; an explicitly unchecked preference remains off. It is saved with ordinary/Startup and scheduled settings. With a Guild or Officer output, matching incoming announcements in either of those channels for the same guild reset that command/guild’s cooldown and normal observed usage. Other guilds, Zone and Group chat remain separate. It does not change outgoing routing, and the client must receive the incoming channel; read permission is sufficient even if the player cannot send there. The native addon implements detection, and both Lua and JSON transfers retain the setting. Latest-snapshot merging treats this checkbox as configuration, not runtime history.

### Protected loading and message locks

Protected configurations open through a styled password prompt. Passwords are sent in the request body, never in the URL, and failed guesses share the overwrite/delete throttle.

In Message library, **Lock** makes the name, text and variant read-only and prevents deletion. **Unlock** restores editing. Pool checkboxes remain available, so a locked message can still be disabled. Apply pending edits before locking. Full Lua configurations retain locked content; portable event exports exclude it as before.

### Command fields and message usage

The Output channel dropdown and its Guild/Officer cooldown-sharing and condensed-format checkboxes align on the same control row. Both options default checked for new/unset preferences, while explicit unchecked settings are preserved. The left command list identifies **On Demand** and **On Startup** entries instead of labeling them Unscheduled, including when an inactive schedule is retained.

Use the information icon at the right of a Message library heading to inspect its saved last-used date/time (in the guild scheduling timezone), use count, and selection weight. The popup stays outside its originating row and also opens on keyboard focus. These values describe the loaded SavedVariables snapshot, not a live connection to ESO. Unused and older messages rank ahead of recently used messages; use count breaks equal-time ties, then stable ID. Weights descend from pool size to one. Ordinary entries use the currently enabled pool; disabled messages have zero weight. Scheduled messages show a library reference weight because each period and variant can select a different pool. Previews and viewing usage never consume a cooldown or update usage history.

### Month-final occurrence labels and sidebar dates

For a repeating **Last event of month** pattern, expand **Last event of month labels** and enter optional regular and month-final names (up to 80 characters). Blank names use Regular event / Last event of month. The Upcoming events panel identifies each occurrence with its matching label. Labels describe existing regular/final pools; they do not change recurrence or message selection. JSON event exports, full Lua configurations and native imports/exports retain the labels.

The left event list shows the next actual scheduled date in the event scheduling timezone, plus the faction, rotating activity or regular/month-final label when applicable. This replaces the original anchor date in that list; the editable Event Date remains the recurrence anchor. Past one-off events show No upcoming event. On Demand and On Startup entries keep their run-mode labels. Upcoming dates and descriptions refresh after applying event settings.

Scheduled sidebar entries keep their recurrence frequency on a separate line below the next date/type, for example Every week, Every 2 weeks or Every 3 months. One-off schedules show One-time event.

### Friendly display names and slash identities

The **Display name** allows 1–80 characters, including spaces and punctuation. The separate **Slash-command name** accepts 1–25 letters/numbers, is generated from the display name until customized, and is cleaned in the field on blur and before applying. For example, Sunday Fishing can use fftg. Changing the title after customizing fftg keeps that identity. Reserved and duplicate slash names are rejected after cleaning.

The sidebar, headings, calendar and transfer lists show display names; imports continue matching slash identities. Both fields apply account-wide to that command, across its guild configurations. Existing IDs, schedules, messages and runtime history remain unchanged. Full Lua and portable event JSON retain displayName; older records fall back to name. Scheduled entries retain an identity for sharing but do not register a slash command. The companion native update is required to edit and retain the friendly names in ESO.

Sidebar headings show the display name first. A muted Command: alias line appears below it only when the alias differs, ignoring capitalization. Next-occurrence and recurrence details stay below the names.

### Styled confirmations

Removing rotation activities, undoing occurrence cancellations, deleting messages, and discarding edits to open local/shared files use styled in-page confirmation dialogs. Cancel and Escape leave the data unchanged; focus starts on Cancel and returns to the previous control. Confirmations opened from Server Library keep that library dialog intact underneath. The browser-controlled close/refresh warning for unsaved work remains because browsers cannot replace it with a custom modal.

## Reset a forgotten server-library password (administrator)

From the SmartChatMsg-Web repository directory on the hosting machine, run as the
service user (or another administrator with write access to `LIBRARY_DIR`):

```sh
sudo systemctl stop scm-web
npm run library:reset-password -- "Saved configuration name"
sudo systemctl start scm-web
```

The command reads `.env` and uses the same `LIBRARY_DIR` as the server, or the
`SmartChatMsg` database when `SMARTCHATMSG_DB_ENABLED` is enabled. Enter and
confirm a new password at the hidden terminal prompts. The old password is not
required. Use the exact library name (case does not matter), not a downloaded Lua
filename. This also works for saved event exports. Only password protection is
changed; saved contents, name, IDs, timestamps and cooldown history remain intact.
The command requires terminal/filesystem access and is not exposed on the website.
Keep the service stopped during the reset to prevent concurrent writes. If the
command reports an error, correct it before starting the service again.

Authenticated guild commands responses (including HEAD and an empty-catalog 404) include `X-SmartChatMsg-Publication-Version: 1`. GuildSync requires this marker before publication so an older endpoint cannot silently bypass revision checks. Unauthenticated, wrong-guild and disabled-integration requests do not receive the marker.


### GuildSync revision checks

The existing service-authenticated `HEAD /api/integration/commands?guildId=<numeric ESO guild ID>` now returns `X-SmartChatMsg-Guild-Id` and `X-SmartChatMsg-Revision` without loading command/message rows. IDs and revisions remain decimal strings. Status 200 means an existing catalog; authorized 404 means no catalog and revision `0`. Unauthorized, wrong-guild, disabled and unavailable-database responses do not expose revision metadata. `X-SmartChatMsg-Publication-Version: 1` remains required.

GuildSync uses this metadata to download a full catalog only when a newer published revision needs applying. This endpoint does not change definitions, local choices, server-library behavior, or the disabled-by-default integration setting. Existing authenticated GET/PUT requests retain their behavior. Deploy this API update before enabling automatic distribution in the updated GuildSync desktop/backend.


### Publish guild updates from the editor

**Save to server library**, **Download updated Lua**, and **Publish guild updates** are independent actions. Library saves keep a copy; Lua downloads create a file for manual installation; publication changes the versioned shared guild catalog consumed by GuildSync. Editing, importing, saving a library copy and downloading never trigger publication.

Publication is off by default. To enable it:

1. Configure the existing MariaDB storage and protected GuildSync integration. Keep `SMARTCHATMSG_DB_ENABLED=true`, `SMARTCHATMSG_INTEGRATION_ENABLED=true`, and the intended numeric ESO guild IDs in `SMARTCHATMSG_INTEGRATION_GUILD_IDS`.
2. Set `PUBLIC_ORIGIN` to the actual HTTPS editor origin. Register **`PUBLIC_ORIGIN/api/editor-publication/callback`** in your Discord application's OAuth2 redirect list. For example: `https://scm.perdues.me/api/editor-publication/callback`. Loopback HTTP is accepted only for local development. The server uses Discord's [authorization-code flow with PKCE and the identify scope](https://docs.discord.com/developers/topics/oauth2); no Discord OAuth token or client secret is passed to browser code.
3. Set `SMARTCHATMSG_EDITOR_DISCORD_CLIENT_ID` and server-only `SMARTCHATMSG_EDITOR_DISCORD_CLIENT_SECRET`. Set `SMARTCHATMSG_EDITOR_PUBLISHER_GUILDS` to a JSON map of numeric **ESO guild ID strings** to explicitly designated **Discord account ID strings**. Example: `{"761817":["123456789012345678"]}`. Every listed guild must also be authorized by the protected integration configuration. No public visitor, imported roster, Discord nickname or library password grants publishing authority.
4. Set `SMARTCHATMSG_EDITOR_PUBLISHING_ENABLED=true` and restart. Existing deployments can leave it false and continue all local/library workflows without Discord configuration. This editor allowlist is separate from GuildSync's own designated-officer configuration; administer the lists consistently for the people who should publish from each application.

To publish:

1. Open the intended SavedVariables account and guild. The selected guild must have unambiguous `guildRoster` metadata with `guildId`, `guildName` and `guildIndex`. Missing IDs, unsafe numeric IDs and conflicting roster identities block publication. Guild IDs cross API/database boundaries as decimal strings; a guild slot or Discord server ID is never substituted.
2. Apply command/message edits in the editor first. Choose **Publish guild updates**, then **Sign in with Discord**. Sign-in opens a separate window so your unsaved workspace stays in place. If the sign-in window cannot notify the editor, return and use **Check sign-in**. Officer sessions use persistent HttpOnly cookies with a configurable 30-day inactivity period; signing out affects publishing only.
3. Select the commands to publish; none are selected by default. Locked/private or merged commands are unavailable. Only the selected guild's selected shared definitions and message lists are proposed. Local on/off/paused choices, disabled message pools, usage/cooldown history, private locked messages and unrelated accounts/guilds are excluded. Ambiguous legacy message identity and invalid schedules require correction before publication. Live SavedVariables may also contain reminder completion/peer state and private extension metadata; the editor explicitly projects only supported shared schedule/reminder fields, leaving those local fields untouched. Validation errors identify the command and field location without including field values.
4. Choose **PREVIEW GUILD UPDATE**. Review the current and proposed definitions, message additions/changes/removals, guild identity and current database revision. A selected command replaces its shared definition/message list; commands not selected stay unchanged. Preview alone does not publish.
5. Choose **PUBLISH REVIEWED UPDATE** only when correct. The server uses the frozen preview, freshly checks the officer session/guild authorization, and commits through the same catalog transaction/revision/idempotency mechanism used by GuildSync. A concurrent revision change blocks confirmation and requires cancelling/reviewing again. Workspace/account/guild changes also invalidate an ordinary client preview. The resulting shared catalog is available to configured GuildSync subscribers; your local file and saved library copies are unchanged.

Ordinary previews expire after ten minutes. If a database/network reply is uncertain, use **RETRY SAME PUBLICATION** to resolve the frozen publication ID rather than creating another update. Uncertain previews remain recoverable after ordinary preview expiry while the same officer session remains valid. Reopening the dialog restores unresolved publications and clearly shows their earlier frozen definitions. Cancellation cannot undo a commit that already happened, and an in-flight/uncertain publication cannot be discarded in favor of a different body.

Sessions, OAuth state and previews are bounded in server memory; restarting the server ends them. The authoritative catalog and duplicate-prevention receipts remain in MariaDB. After a restart or session expiry, sign in again and read the latest catalog through a new preview before deciding on another publication. Logs record only officer ID, guild ID, publication ID and receipt/revision metadata, never credentials or message text. Reverse-proxy access logs should omit the OAuth callback query string. No file watcher, local SavedVariables writer or automatic publication is added.

Limits: 1 MiB/100 commands/2,000 messages per proposal, 20 retained previews/8 MiB combined preview storage, four concurrent preview preparations, 100 officer sessions, and 100 pending OAuth requests. Discord HTTP calls are bounded and timed out. A server restart is required after changing officer policy or startup configuration.

### Remembered publishing access and selections

Officer sign-in is stored in MariaDB and survives browser and server restarts. `SMARTCHATMSG_EDITOR_SESSION_DAYS` sets the inactivity lifetime (default 30 days, range 1–365). Active sessions renew at most every ten minutes. Only a hash of the opaque HttpOnly session cookie is stored; Discord access tokens are not retained. Sign out revokes that browser session. Every request still checks the configured guild officer allowlist, and database outages fail closed. The two editor-state tables are created through the existing additive schema initialization.

Selected publishing commands are remembered per Discord account and numeric ESO guild ID, including across browsers after sign-in. Missing or private commands are not selected. Restoring choices never publishes. Preview groups messages as Added, Changed, then Removed, with before/after text highlighting; publication still requires explicit confirmation. Review bodies remain temporary: after a server restart, prepare a new preview against the current catalog.

Run the focused officer-publication browser checks with `node scripts/browser-check.mjs --publication-only`; `npm run test:browser` continues to run the complete suite.
