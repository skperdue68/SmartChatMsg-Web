# Event clocks, controls and next occurrence

The original date/time anchors recurrence. **Next occurrence** is a read-only projection of the current form, including unsaved date/time, recurrence and weekday changes. It never silently replaces the anchor. A paused or disabled event still has a calculable next date.

Clock fields use native time inputs and are interpreted in the displayed guild scheduling timezone, not your computer's timezone. Timezone conversion and DST validation happen before saving. Number fields use whole-minute/day values and bounded validation. Hover over a setting for its explanation; accessible descriptions are also supplied.

Events and individual reminder periods each have **Enabled**, **Paused** and **Disabled** states. Pausing or disabling retains messages, selections, usage and cooldown history. The event state controls the entire campaign; an individual period state affects only that period.

## Duration

Optional event duration is measured in minutes after the actual event starts. Repeating invitations and normal reminder windows are capped at that end time. A once-only notice beginning exactly on the end boundary retains its configured delivery grace, allowing an event-ended announcement. The advanced after-event exception permits a deliberately configured brief notice after the end. Leave duration blank to use only the existing reminder windows; 0 treats the start as the event's end.

## Substitutions

When Run at is Scheduled, Insert substitution offers event date/day/time/countdown tokens, offset examples, applicable faction tokens and named important times. They are not offered for On demand or Startup. Previews evaluate them at the selected reminder's simulated clock.

## Important times

Create a named time such as tickets before selecting it as an anchor. You can enter its offset directly or select a date and server clock in the configured guild timezone relative to the next actual occurrence. Date/time selections are saved as offsets, so recurring events carry that important time forward automatically. The interface explains this rather than pretending that an old absolute date repeats forever.

Hosting is configured separately in .env. Opening and editing files does not upload them. The explicit Save to server action shares the complete configuration publicly under a unique name. No controls write into ESO's live folders.


## Day timeline

In Schedule overview, select **Day timeline**, or click a date heading in Week/Month view. Each announcement window has its own horizontal row so overlapping periods remain visible. Frequency colors distinguish different repeat intervals; hover a block for its exact bounds and click to edit the event. One-time announcements use diamond markers. Actual events use bordered bars covering their configured event duration (or a marker if no duration is set). Existing channel/state/type filters apply.

The axis uses the guild scheduling timezone and normally covers 24 hours. Daylight-saving transition days show their actual 23 or 25 hours, including the repeated hour. Blocks indicate eligibility, not guaranteed delivery times; login, cooldowns, shared pauses and user confirmation still affect sending.


## Ordering, overlap checks and pool previews

Announcement periods are displayed earliest-first using resolved event-relative dates and clocks. Applying edits reorders the periods without changing their IDs, message pools or runtime history. Manual up/down controls are replaced by chronological ordering. Export keeps the chronological order after merging a newer runtime snapshot.

Within one event, overlapping announcement windows produce a visible warning naming both periods and the conflicting date/time. Apply and timeline imports reject conflicts, and edited conflicting configurations cannot be downloaded. Adjacent windows may share an end/start boundary. Once announcements are checked at their trigger time, not throughout their late allowance. Checks include recurring occurrences over a 400-day cycle, including DST changes; an overly long weekly window can conflict with its next occurrence. Separate events may overlap. Existing imported conflicts remain visible for correction; opening a file does not silently rewrite their times. Configure period timing first, then use Apply reminder to confirm and reorder it.

Clock controls display the timezone beside the input. Hover or keyboard-focus a message-pool checkbox to view the full substituted message using a sample time inside that period (the trigger time for a once notice). The tooltip also shows the original template. Guild Hall is used as the sample player zone; actual ESO-only natural-language parsing and player context may differ. Press Escape to dismiss. If the period cannot be resolved, the original full template is shown instead.

Reminder headings mirror label edits immediately. After Apply reminder reorders a period, the editor scrolls to that same reminder, focuses its label, and preserves expanded reminder/message sections so you can continue editing.


## Import / Export

Use the **Import / Export** tab for sharing. The export list initially shows the selected guild; **Include all guilds in this account** expands it. Select individual items, **Select all**, or **Clear selection**, then **Export selected events**. This creates one `SmartChatMsg-events.json` file. It includes timeline schedules, messages and their period assignments, recurrence/faction/month-final settings, event and period states, output channel, Run at, notification sound, status-panel preference, repeat/retry/cooldown and auto-populate settings. On-demand and startup commands can be shared too. Locked commands and locked messages are excluded, as are account identity, cooldown/usage history and account-wide defaults. Legacy scheduled events must be converted first; full Lua backup remains available regardless.

Choose an import JSON file to review its records before applying anything. The selected **Account** is the destination. Guilds match known SavedVariables guild names, not numbered slots; event commands match names without regard to capitalization. Each item shows **Update**, **Create**, or **Skip**. Choose which available records to import, then click **Import selected events** and confirm. Missing guilds, ambiguous names, locked commands, timezone mismatches and overlapping periods are skipped with an explanation. The browser cannot query live ESO membership: a guild must already be represented in the destination file (settings, named messages or a guild timezone entry).

Existing command IDs and matching message/period IDs are reused. Repeated imports of the same messages do not create duplicates. Local message usage, cooldown/runtime records and locked message content remain. Private message membership in matching announcement periods is retained. Unselected events and unrelated guilds/accounts are unchanged. Import adds/updates; it does not delete local messages omitted from the shared file. After importing, use **Download updated Lua** to create the file to install while ESO is closed.

Older single-event `SmartChatMsgTimeline` JSON files are accepted by the new import review too. The old manual single-event tools and legacy helper consolidation remain under **Advanced: legacy conversion and older single-event tools**, collapsed by default. Opening a full SavedVariables Lua file is separate from importing shared events and does not automatically combine it with another account.

Help uses custom shaded popups via question-mark icons (hover, focus, or click), with no duplicate browser tooltip over the popup. Message pool choices similarly use their full preview popup without a second native tooltip.


## Live effective reminder dates

A small line beneath each reminder heading shows its effective **Starts**, **Stops** and reference **Event** date/time for the next calculated event occurrence. Values use the guild scheduling timezone and its daylight-saving abbreviation. The line updates while editing event dates/clocks, recurrence, day/minute offsets, important-time definitions, one-time late allowance or event duration. It uses the same window calculation as the overview, including duration limits and one-time expiry. Invalid or empty windows show an explanation instead of misleading dates. Applying remains necessary to save edits.

Recurrence intervals must be positive whole numbers (1 or greater). Event duration is optional; when supplied it must be a whole number of zero or greater. These nonnegative controls reject negative typing/paste attempts; invalid zero recurrence values or fractions cannot be applied. Day/minute offsets remain signed so you can schedule before or after an event.


## Drag editing in Day timeline

Drag a block left/right to move it, or drag a visible edge to change its start/stop. Edits snap to five minutes and a floating label shows proposed guild dates/clocks before release. Click without dragging still opens the event editor. Arrow keys move a focused block five minutes; focus an edge and use Arrow keys to resize. Escape cancels an in-progress drag.

The view includes two shaded hours of the previous and next day, with Previous day / Today / Next day navigation. Arrows on clipped blocks indicate that the period continues outside this visible range. A clipped end has no resize handle; navigate to the day containing its real boundary to edit that end. The other visible end can still be resized. Instantaneous once markers move without resizing; once-within-window announcements display as resizable windows.

Actual event bars can move or resize too. Moving an event updates the original recurring anchor rather than replacing it with this week's occurrence. Minute-offset reminders and named important times follow the event; fixed day/clock reminders retain their configured clocks. Resizing the left event edge adjusts its start and duration to keep its stop fixed; resizing the right edge changes duration. A multi-week weekday pattern that cannot represent a cross-week move is rejected with an explanation rather than silently shifting an occurrence into another week.

Dragging a reminder edge bound to an important time makes that edge an independent event offset; it does not move the shared important time used elsewhere. The status message explains this change. Overlaps, reversed windows and event-duration violations are rejected without modifying the saved configuration. Once-within-window eligibility ranges are checked for overlaps throughout the window; a fixed once notice is checked at its trigger only, without treating its retry grace as a repeating window.

**Undo last timeline edit** restores the previous schedule, including its IDs and history. It will not overwrite later edits to the same event. Download the updated Lua when your review is complete.


## Overview defaults and scheduling help

Opening Schedule overview starts with **Day timeline** for today's date in the guild timezone. Switching away and returning restores that default. The day navigation buttons show the actual adjacent weekday/date; Today returns to the current guild date. Week and Month remain available in View.

Reminder badges use plain labels: **One-time notice** means this period sends once per occurrence of the event; **Repeating reminder** means it can prepare messages repeatedly at its configured interval while the period is active. Hover, focus or click a badge to read the explanation. ESO still requires Enter to send prepared text.

**Load latest snapshot** is optional. If ESO wrote a newer copy of the same SavedVariables file while you were editing, select it there before downloading. The editor merges your edits with newer cooldowns and usage; conflicting configuration changes stop the download for review. It does not read ESO automatically. Skip this step if your source file has not changed.

The Important times section now includes a How to use guide, shows each immutable message key and an example token, and gives its date/time controls a full-width row. For key `tickets`, a value of `-30` means 30 minutes before the event; use `-60` for one hour. Apply the definition, select Anchor → Important time for a reminder boundary, or use `%eventwhen:tickets%`, `%eventtime:tickets%`, `%eventdate:tickets%` and `%eventcountdown:tickets%` in messages. A label can change; the token uses the displayed key.


## Latest snapshot: read, merge, then download

Load latest snapshot has no separate help icon; hover or keyboard-focus the button for its explanation. Choosing a file reads a separate browser-memory copy. It does not replace your current editing screen, write to disk, upload the file to the Linux server or install changes into ESO.

The editor retains three versions: the starting file you opened, your working edits, and (optionally) the newest file ESO saved. At Download updated Lua it compares these versions, combines your configuration edits with the latest runtime history, and stops for review if both copies changed the same configuration field incompatibly. The result is a new downloaded file. You manually replace SavedVariables/SmartChatMsg.lua while ESO is closed; the source files remain untouched until you do that.

Use this if you played ESO and it saved newer cooldown/usage data after you began editing. Exit ESO to save its latest data, select that newest file through Load latest snapshot, then download the merged result. If you kept ESO closed and the source file has not changed, skip the snapshot step. The browser does not automatically monitor the SavedVariables folder.

Day navigation is centered independently of Undo. Five-minute snapping and drag instructions appear on a separate line below the date controls.


## Message names and library order

Messages can have an optional short name (up to 60 characters) in the web library. The summary and pool choices update while you type; names never appear in outgoing chat. Unnamed messages display Message 1, Message 2, etc. New messages use the next appropriate default number.

Drag the arrow handle on a message summary to place it before/after another message in the same event. Keyboard users can focus the handle and press Up/Down. Open sections and unsaved message-text drafts remain in place, and the moved message stays visible. The library and message-pool choices share the same display order. This does not change weighted/random message selection.

The optional `name` and `displayOrder` fields are saved with each message, preserved by full Lua download/latest-runtime merge, and included in portable event sharing. Locked messages remain excluded from shared exports, and their local names/order are not overwritten by import. The matching ESO addon changes in PR #34 preserve these fields on startup and through addon text import/export; editing names/order is currently provided by the web editor.

Compatibility audit: previews retain unsupported tokens literally, and monthly weekday projection follows the anchor's ordinal week as the addon does. A future reminder clock that falls into the spring DST gap is skipped on that occurrence without suppressing other valid reminders (addon PR #34 fix).

## Public saved configurations

Server library lists complete configurations saved by visitors. Loading one opens a browser editing copy; downloading includes that copy plus applied edits. Saving an edited revision to the server requires a new unique name. The original is never overwritten. Full files retain their stored account context, locked messages and cooldowns; use event import/export for selected cross-account transfers.

All scheduling clocks are labeled server time and use the configured guild/event timezone, not the computer or Node host timezone. Preview simulation follows that same timezone. Native time-picker buttons sit beside the clock text.

## Standalone recurring reminders without an event

Choose **Run at → Recurring (no event)** when an announcement should repeat on a weekday/hour schedule instead of around an event. There is no Event Date, event duration or Period Timeline for these entries, so nothing is drawn as an event in Day, Week or Month overview. Messages come from the command's ordinary **Message pool**, and event substitutions remain unavailable; `%timeofday%`, `%guild%` and `%zone%` still work.

The simple form controls announcement weekdays, **From** and **Until** in the guild scheduling timezone (the finish may be earlier than the start to cross midnight), **Repeat every** whole minutes (1–1440), an optional **Daily maximum**, and **Enabled**. It lists the next three announcement times for review. The sidebar shows the next announcement and a summary such as `Tue, Thu · 07:00 PM–10:00 PM ET · every 30 min`.

Saving writes a standalone Period Timeline: `timelineVersion = 1`, `mode = "REMINDER"`, a `startDate`/`startTime` anchor for the repeat, `DAILY` recurrence (all seven days) or `WEEKLY` with a `weekdays` map, and one `reminders` row with `DAY` anchors, `intervalMinutes`, `messageIds` and `enabled`. `eventDurationMinutes` is omitted and `specialPattern` stays `NONE`. `settings.runAt` is stored as `"SCHEDULED"` so the addon's scheduler engages the timeline. Reminder timelines travel through event JSON sharing, and import skips a record whose timezone differs from the destination guild.

A reminder the simple form cannot represent exactly (several windows, monthly recurrence, availability rules, one-time notices) falls back to the full Period Timeline editor with the **STANDALONE REMINDER** badge. Event-only controls such as event duration, special patterns and rotation are hidden, and period starts may follow the reminder anchor.

The companion addon must accept `mode = "REMINDER"`: earlier releases rejected every non-EVENT timeline and discarded the schedule while loading SavedVariables.

## Rotating event and cancellations

Choose **Scheduled**, a repeating cadence, and **Special pattern → Rotating event**. Open the automatically expanded Rotating event section, add activity names in order, and set **Occurrences per activity**. For example, a weekly trial with three names and a value of 1 cycles through those names every three scheduled events. A value of 2 uses each name twice before advancing. The original Event Date anchors the first selection; you do not need to run ESO every week to keep the rotation aligned.

Use `%eventactivity%` in a shared message, such as “Trial night tackles %eventactivity% %eventwhen% at %eventtime%.” Messages default to All activities; use Variant to restrict a message to one activity if needed. Names are 1–80 characters, with at most 50 entries. Move rows up/down to change their order; stable IDs keep message assignments attached when names/order change. The upcoming projection updates immediately as you edit the date, clock, recurrence, frequency, activity names or order. Apply event settings saves those changes. Removing an activity changes its assigned messages to All activities when applied.

**Upcoming rotation** shows the date, server time and selected activity/faction. For either Rotating event or Faction rotation, click **Cancel occurrence…** and choose:

- **Keep rotation moving:** suppress this occurrence and its reminders, but consume its normal place.
- **Postpone selection:** suppress it and hold progression for that scheduled slot. Event rotation advances by occurrences. Faction rotation retains weeks per faction; postponing holds the calendar span from the cancelled occurrence to the following nominal occurrence (one week for weekly events, two for biweekly events).

Cancellation and Undo apply to the working configuration immediately. While event settings have unapplied projection changes, Upcoming rotation is labeled as a preview and cancellation/Undo controls are disabled until you Apply event settings. Saved cancellation dates remain visible/undoable even if you change the special pattern. Cancelling does not send a cancellation announcement automatically. Undo recalculates subsequent selections; offline weeks do not change the result. Changes to the anchor, recurrence or ordered list also recalculate future selections. Cancelled dates that are no longer on the recurrence do not hold progression.

The schedule saves `rotationEvents`, `rotationEvery` and `occurrenceExceptions` in Lua. Full download/server saves and event import/export retain them; cooldowns and usage remain runtime history. Import matches activity IDs first, then unique identical names, preserving private locked message groups. If a locked activity is absent, import stops for review rather than assigning it to another activity. Install the matching addon update before using rotating-event files. The addon calculates from SavedVariables without database or network access.

Day-view reminder labels and their time/frequency detail lines omit redundant event-name prefixes; the separate event heading identifies the event and saved labels are unchanged.

Overlapping reminder windows highlight both affected cards with a coral border and a warning naming the other reminder. Highlights update while editing timing, event settings or important-time anchors and clear when the overlap is resolved. A reminder overlapping its own next occurrence is identified on that card. Highlighting preserves editing focus and open sections.

## Guild names before creating messages

The updated addon saves an account-specific `guildRoster` containing each current guild's name, guild ID and slot, plus `guildRosterUpdatedAt`. It refreshes on startup/player activation and self join/leave notifications. Startup responses that are incomplete do not overwrite an existing valid list. Log in with the updated addon, then log out, exit ESO or reload the UI to flush SavedVariables before opening that file in the web editor.

Guild choices include this saved roster even when the account has no messages or commands. Names retain their display capitalization; internal matching is case-insensitive. You can select a guild and create its first event, or import into that guild using the saved destination slot. When a timestamped roster is available, event import checks that current membership list and skips guilds no longer present; historical message/settings names remain available to view/edit. Older files retain name discovery from existing settings and messages. Full Lua/server saves preserve roster metadata; newer snapshot membership wins during merge. Portable event sharing never replaces another account's membership list.

## Monthly on a weekday

Recurrence now uses readable choices: Does not repeat, Daily, Weekly, Every other week, Monthly on the same date, and Monthly on weekday. Choose **Monthly on weekday** to reveal **Monthly on** (First, Second, Third, Fourth, Fifth or Last) and **Weekday** (Sunday–Saturday). For the last Sunday of every month, choose **Last**, **Sunday**, and recurrence interval **1**. An interval of 2 repeats every other month.

Last always means the final matching weekday, whether the month has four or five. Fifth only runs in months with a fifth matching weekday. Existing schedules without these explicit fields retain their anchored numbered weekday; a fourth weekday is never silently converted to Last. Monthly on the same date continues to mean a calendar date such as the 15th, not a weekday position.

Event Date anchors the starting month/date; the chosen monthly rule selects eligible occurrences from that point forward. Next occurrence and Upcoming rotation recalculate as you change the rule, using the configured server timezone and DST. Apply event settings saves the rule. An explicitly chosen monthly rule stays selected when you change the anchor date. Rules initially inferred from older files follow date edits until you choose one explicitly.

Monthly on weekday controls **when the event occurs**. Special pattern Last event of month controls **which message pool applies to the final scheduled event of a month**; it does not choose a calendar weekday. Monthly fields (`monthlyWeek`, `monthlyWeekday`) survive Lua, server saves and portable sharing, and require the matching addon update for explicit rules such as Last Sunday. Moving a monthly event off its selected rule in day view is rejected; change the rule in Event settings first.

A fixed Send once notice uses its Start and Late allowance; hidden Repeat every and Finish values do not block preview or Apply. Repeating reminders ignore hidden Late allowance. Unused numeric metadata receives a valid default when needed for file compatibility. Visible invalid inputs identify the field that needs correction.
