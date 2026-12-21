import { LibraryError } from './library-core.js';
import { validatePortable } from '../public/portable.js';

export const MAX_REVISION = 18446744073709551615n;
const bad = message => new LibraryError(400, message);
export function publicationMetadata(payload) {
  if (payload.expectedRevision === undefined) throw new LibraryError(428, 'expectedRevision is required; read the guild catalog before publishing.');
  const revision = payload.expectedRevision;
  if (typeof revision !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(revision) || BigInt(revision) > MAX_REVISION) {
    throw bad('expectedRevision must be an unsigned decimal revision string.');
  }
  if (typeof payload.publicationId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(payload.publicationId)) {
    throw bad('publicationId must be a stable request ID of 1–128 letters, digits, dots, underscores, colons or hyphens.');
  }
  return { expectedRevision: revision, publicationId: payload.publicationId };
}

export function exactFields(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw bad(`${label} must be a JSON object.`);
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw bad(`Unknown or local-only ${label} field: ${key}`);
}

const settingKeys = ['reminderMinutes','reminderRetryMinutes','autoPopulateCooldownMinutes','autoPopulateOnZone',
  'openStatusPanelOnRun','populateSound','shareGuildOfficerCooldowns','condensedDateTime'];
const scheduleKeys = ['timelineVersion','mode','eventDate','eventTime','startDate','startTime','startFold','timeZone',
  'recurrence','recurrenceInterval','monthlyWeek','monthlyWeekday','specialPattern','regularEventLabel','monthFinalEventLabel',
  'rotationWeeks','rotationEvents','rotationEvery','occurrenceExceptions','rotationFactions','eventFold','eventDurationMinutes',
  'dailyLimitShared','sharedDailyLimit','importantTimes','reminders','messageVariants','weekdays'];
const reminderKeys = ['id','label','start','finish','once','onceUntilFinish','lateMinutes','intervalMinutes',
  'timeSensitive','allowAfterEventEnd','messageIds','availability'];

export function sharedJson(value, type) {
  if (value === undefined || value === null) return value;
  exactFields(value, type === 'settings' ? settingKeys : scheduleKeys, type);
  if (type === 'settings') {
    for (const [key, item] of Object.entries(value)) {
      if (['autoPopulateOnZone','openStatusPanelOnRun','shareGuildOfficerCooldowns','condensedDateTime'].includes(key)) {
        if (typeof item !== 'boolean') throw bad(`${key} must be boolean.`);
      } else if (key === 'populateSound') {
        if (typeof item !== 'string' || item.length > 100) throw bad('populateSound must be a sound name.');
      } else if (item !== null && (!Number.isFinite(item) || item < 0)) throw bad(`${key} must be a nonnegative number or null.`);
    }
  } else if (value.reminders !== undefined) {
    if (!value.reminders || typeof value.reminders !== 'object' || Array.isArray(value.reminders)) throw bad('reminders must be a Lua-style JSON object.');
    for (const row of Object.values(value.reminders)) exactFields(row, reminderKeys, 'reminder');
  }
  return canonicalJson(value);
}

export function canonicalJson(value) {
  return JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

export function catalogDefinition(guild) {
  return { guildId: guild.guildId, guildName: guild.guildName, commands: guild.commands };
}

export function mergePublication(current, parsed) {
  const result = structuredClone(catalogDefinition(current));
  if (parsed.guildName !== undefined) result.guildName = parsed.guildName;
  for (const command of parsed.commands) {
    let target = result.commands.find(item => item.id === command.id);
    if (!target) {
      target = { id:command.id, name:command.name, displayName:null, outputChannel:null, runAt:null, settings:null, schedule:null, messages:[] };
      result.commands.push(target);
    }
    target.name = command.name;
    for (const key of ['displayName','outputChannel','runAt']) if (command[key] !== undefined) target[key] = command[key];
    for (const key of ['settings','schedule']) if (command[key] !== undefined) target[key] = command[key] === null ? null : JSON.parse(command[key]);
    if (command.messages !== undefined) {
      target.messages = command.messages.map(message => ({id:message.id, name:message.name ?? null, text:message.text,
        displayOrder:message.displayOrder ?? null, variant:message.variant ?? null}));
      // Preserve supplied order as the tie breaker, just like the stored rows.
      target.messages.sort((a,b) => (a.displayOrder ?? Infinity) - (b.displayOrder ?? Infinity) || 0);
    }
  }
  for (const command of result.commands) {
    sharedJson(command.settings, 'settings');
    if (command.runAt !== null && !['ON_DEMAND','STARTUP','SCHEDULED'].includes(command.runAt)) throw bad('Invalid command runAt.');
    if (command.outputChannel !== null && !['Guild','Officer','Zone','Group'].includes(command.outputChannel)) throw bad('Invalid command outputChannel.');
    if (command.runAt === 'SCHEDULED' && !command.schedule) throw bad('A scheduled command requires a complete shared schedule.');
    if (!command.schedule) continue;
    // Validate references against the complete post-merge message list before any
    // deletion. The portable validator is used for validation, never ID remapping.
    sharedJson(command.schedule, 'schedule');
    const ids = new Set(command.messages.map(message => message.id));
    if (Object.keys(command.schedule.messageVariants || {}).some(id => !ids.has(id))) throw bad('A schedule variant references a missing message.');
    try {
      validatePortable({format:'SmartChatMsgTimeline', version:1, eventName:command.name,
        ...(command.displayName ? {displayName:command.displayName} : {}), guild:'integration',
        schedule:structuredClone(command.schedule), messages:command.messages.map(message => ({id:message.id,
          text:message.text, variant:message.variant ?? 'ALL', ...(message.name ? {name:message.name} : {}),
          ...(message.displayOrder === null ? {} : {displayOrder:message.displayOrder})}))});
    } catch (error) { throw bad(`Invalid shared schedule: ${error.message}`); }
  }
  return result;
}
