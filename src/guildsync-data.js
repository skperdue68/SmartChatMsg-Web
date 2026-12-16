import { parseSavedVariables } from './lua-data.js';
import {
  accounts,
  commandDisplayName,
  events,
  guildIndexFromRoster,
  guildNames,
  orderedMessageEntries,
  sanitizeCommandName,
} from './model.js';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
const values = value => object(value) ? Object.values(value) : [];
const norm = value => String(value ?? '').trim().toLowerCase();
const finiteInteger = value => Number.isFinite(value) ? Math.trunc(value) : null;
const timestampValue = value => Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
const textValue = value => typeof value === 'string' && value.trim() ? value.trim() : null;
const jsonText = value => {
  const entry = object(value);
  return entry && Object.keys(entry).length ? JSON.stringify(entry) : null;
};
const flag = value => value ? 1 : 0;

function lookup(table, key) {
  const entry = object(table);
  if (!entry) return undefined;
  const name = String(key ?? '');
  if (Object.hasOwn(entry, name)) return entry[name];
  const found = Object.keys(entry).find(candidate => norm(candidate) === norm(name));
  return found === undefined ? undefined : entry[found];
}

function guildDisplayName(account, event) {
  const known = guildNames(account);
  const fromKnown = known.get(norm(event.guild));
  if (fromKnown) return fromKnown;
  const fromMessage = event.messages.map(message => textValue(message.guildName)).find(Boolean);
  if (fromMessage) return fromMessage;
  if (Number.isInteger(event.guildIndex)) return `Guild slot ${event.guildIndex}`;
  return textValue(event.guild) || 'Unknown guild';
}

function accountSnapshots(luaText) {
  const parsed = parseSavedVariables(luaText);
  return accounts(parsed).map(({ name, value }) => {
    const account = value;
    const defaultTimeZone = textValue(account.schedulingTimeZone) || 'ET';
    const guildMap = new Map();
    const ensureGuild = (displayName, { guildIndex, timeZone } = {}) => {
      const display = textValue(displayName) || 'Unknown guild';
      const key = norm(display);
      let guild = guildMap.get(key);
      if (!guild) {
        guild = {
          key,
          name: display,
          guild_index: guildIndex ?? guildIndexFromRoster(account, display) ?? null,
          time_zone: timeZone || defaultTimeZone,
          commands: [],
        };
        guildMap.set(key, guild);
      } else {
        if (guild.guild_index === null && guildIndex !== undefined && guildIndex !== null) guild.guild_index = guildIndex;
        if (timeZone) guild.time_zone = timeZone;
      }
      return guild;
    };

    for (const [key, display] of guildNames(account)) {
      if (/^\d+$/.test(key) && display === key) continue;
      ensureGuild(display);
    }

    for (const event of events(account)) {
      const display = guildDisplayName(account, event);
      const configuredZone = lookup(account.guildSchedulingTimeZones, display)
        ?? lookup(account.guildSchedulingTimeZones, event.guild);
      const timeZone = textValue(configuredZone) || defaultTimeZone;
      const guild = ensureGuild(display, { guildIndex: event.guildIndex, timeZone });
      const command = event.command || {};
      const settings = object(event.settings) || {};
      const schedule = object(settings.schedule);
      const runAt = textValue(settings.runAt) || 'ON_DEMAND';
      const scheduled = runAt === 'SCHEDULED' && Boolean(schedule);
      const commandId = String(event.commandId ?? command.id ?? '');
      if (!commandId) continue;

      const channels = lookup(account.chatChannels, commandId);
      const channel = lookup(channels, event.guild) ?? lookup(channels, display);
      const scheduleMessageIds = new Set();
      if (schedule) {
        for (const row of values(schedule.reminders)) {
          for (const id of values(row?.messageIds)) scheduleMessageIds.add(String(id));
        }
      }
      const variants = object(schedule?.messageVariants) || {};
      const disabled = object(settings.disabledMessageIds) || {};
      const messages = orderedMessageEntries(event.messages)
        .filter(message => message?.id !== undefined && message?.id !== null && String(message.id) !== '')
        .map((message, index) => ({
          message_id: String(message.id),
          name: textValue(message.name),
          display_order: Number.isInteger(message.displayOrder) && message.displayOrder > 0 ? message.displayOrder : index + 1,
          text: typeof message.text === 'string' ? message.text : '',
          variant: textValue(variants[message.id]) || 'ALL',
          locked: flag(message.locked === true),
          enabled: flag(disabled[message.id] !== true),
          used_in_schedule: flag(Boolean(schedule) && scheduleMessageIds.has(String(message.id))),
          use_count: timestampValue(message.useCount) ?? 0,
          last_used_at: timestampValue(message.lastUsedAt),
          last_used_param_text: typeof message.lastUsedParamText === 'string' ? message.lastUsedParamText : null,
        }));

      guild.commands.push({
        command_id: commandId,
        command_name: sanitizeCommandName(command.name) || textValue(command.name) || '',
        display_name: commandDisplayName(command) || textValue(command.name) || '',
        output_channel: typeof channel === 'string' && channel.trim() ? channel.trim() : 'Guild',
        run_at: runAt,
        schedule_mode: schedule?.mode === undefined ? null : textValue(schedule.mode),
        schedule_event_date: schedule ? textValue(schedule.eventDate ?? schedule.startDate) : null,
        schedule_recurrence: schedule?.recurrence === undefined ? null : textValue(schedule.recurrence),
        schedule_special_pattern: schedule?.specialPattern === undefined ? null : textValue(schedule.specialPattern),
        enabled: flag(scheduled ? schedule.enabled !== false && schedule.paused !== true : true),
        paused: flag(scheduled && schedule.paused === true),
        reminder_minutes: finiteInteger(settings.reminderMinutes),
        reminder_retry_minutes: finiteInteger(settings.reminderRetryMinutes),
        auto_populate_on_zone: flag(settings.autoPopulateOnZone === true),
        auto_populate_cooldown_minutes: finiteInteger(settings.autoPopulateCooldownMinutes),
        open_status_panel_on_run: flag(settings.openStatusPanelOnRun === true),
        populate_sound: typeof settings.populateSound === 'string' ? settings.populateSound : null,
        share_guild_officer_cooldowns: flag(settings.shareGuildOfficerCooldowns !== false),
        condensed_date_time: flag(settings.condensedDateTime !== false),
        last_used_at: timestampValue(settings.lastUsedAt),
        last_used_guild_index: finiteInteger(settings.lastUsedGuildIndex),
        last_used_param_text: typeof settings.lastUsedParamText === 'string' ? settings.lastUsedParamText : null,
        auto_populate_sent_by_zone: jsonText(settings.lastAutoPopulateSentAtByZone),
        observed_chat_cooldowns: jsonText(settings.observedChatCooldowns),
        schedule_json: schedule ? JSON.stringify(schedule) : null,
        messages,
      });
    }

    return {
      account_name: name,
      default_guild_index: finiteInteger(account.defaultGuildIndex),
      revert_chat_seconds: finiteInteger(account.revertChatSeconds),
      scheduling_time_zone: textValue(account.schedulingTimeZone),
      scheduled_sending_enabled: typeof account.scheduledSendingEnabled === 'boolean'
        ? flag(account.scheduledSendingEnabled)
        : null,
      guilds: [...guildMap.values()]
        .sort((left, right) => left.name.localeCompare(right.name, 'en', { sensitivity: 'base' }) || left.key.localeCompare(right.key))
        .map(guild => ({
          ...guild,
          commands: guild.commands.sort((left, right) =>
            left.display_name.localeCompare(right.display_name, 'en', { sensitivity: 'base' })
            || left.command_name.localeCompare(right.command_name, 'en', { sensitivity: 'base' })
            || left.command_id.localeCompare(right.command_id)),
        })),
    };
  });
}

export function extractGuildSyncSnapshots(luaText) {
  return accountSnapshots(luaText);
}
