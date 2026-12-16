import {
  createExclusiveLock,
  createPasswordGuard,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_FILES,
  libraryId,
  LibraryError,
  prepareLibrarySave,
  publicMetadata,
  validId,
  validatePassword,
} from './library-core.js';
import { extractGuildSyncSnapshots } from './guildsync-data.js';

export const DEFAULT_DATABASE_NAME = 'SmartChatMsg';
export const LIBRARY_TABLE = 'smartchatmsg_library';
export const ACCOUNTS_TABLE = 'smartchatmsg_accounts';
export const GUILDS_TABLE = 'smartchatmsg_guilds';
export const COMMANDS_TABLE = 'smartchatmsg_commands';
export const MESSAGES_TABLE = 'smartchatmsg_messages';
export const GUILDSYNC_TABLES = [ACCOUNTS_TABLE, GUILDS_TABLE, COMMANDS_TABLE, MESSAGES_TABLE];
export const ALL_TABLES = [LIBRARY_TABLE, ...GUILDSYNC_TABLES];
const DATABASE_NAME_PATTERN = /^[A-Za-z0-9_]+$/;
const METADATA_COLUMNS = 'id, name, kind, bytes, created_at, updated_at, password_hash, password_salt';
const SELECT_METADATA = `SELECT ${METADATA_COLUMNS} FROM \`${LIBRARY_TABLE}\` WHERE id = ?`;
const SELECT_CONTENT = `SELECT ${METADATA_COLUMNS}, content FROM \`${LIBRARY_TABLE}\` WHERE id = ?`;

export const LIBRARY_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS \`${LIBRARY_TABLE}\` (
  \`id\` CHAR(64) NOT NULL,
  \`name\` VARCHAR(120) NOT NULL,
  \`kind\` VARCHAR(16) NOT NULL DEFAULT 'configuration',
  \`content\` LONGTEXT NOT NULL,
  \`bytes\` BIGINT UNSIGNED NOT NULL,
  \`created_at\` VARCHAR(32) NOT NULL,
  \`updated_at\` VARCHAR(32) NULL,
  \`password_hash\` VARCHAR(128) NULL,
  \`password_salt\` VARCHAR(64) NULL,
  PRIMARY KEY (\`id\`),
  KEY \`${LIBRARY_TABLE}_name\` (\`name\`),
  KEY \`${LIBRARY_TABLE}_kind\` (\`kind\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const ACCOUNTS_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS \`${ACCOUNTS_TABLE}\` (
  \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`library_id\` CHAR(64) NOT NULL,
  \`account_name\` VARCHAR(500) NOT NULL,
  \`default_guild_index\` INT NULL,
  \`revert_chat_seconds\` INT NULL,
  \`scheduling_time_zone\` VARCHAR(16) NULL,
  \`scheduled_sending_enabled\` TINYINT(1) NULL,
  \`updated_at\` VARCHAR(32) NOT NULL,
  PRIMARY KEY (\`id\`),
  KEY \`${ACCOUNTS_TABLE}_library\` (\`library_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const GUILDS_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS \`${GUILDS_TABLE}\` (
  \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`library_id\` CHAR(64) NOT NULL,
  \`account_name\` VARCHAR(500) NOT NULL,
  \`guild_key\` VARCHAR(500) NOT NULL,
  \`guild_name\` VARCHAR(500) NOT NULL,
  \`guild_index\` INT NULL,
  \`time_zone\` VARCHAR(16) NULL,
  \`updated_at\` VARCHAR(32) NOT NULL,
  PRIMARY KEY (\`id\`),
  KEY \`${GUILDS_TABLE}_library\` (\`library_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const COMMANDS_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS \`${COMMANDS_TABLE}\` (
  \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`library_id\` CHAR(64) NOT NULL,
  \`account_name\` VARCHAR(500) NOT NULL,
  \`guild_key\` VARCHAR(500) NOT NULL,
  \`command_id\` VARCHAR(500) NOT NULL,
  \`command_name\` VARCHAR(500) NOT NULL,
  \`display_name\` VARCHAR(500) NOT NULL,
  \`output_channel\` VARCHAR(32) NOT NULL,
  \`run_at\` VARCHAR(32) NOT NULL,
  \`schedule_mode\` VARCHAR(32) NULL,
  \`schedule_event_date\` VARCHAR(16) NULL,
  \`schedule_recurrence\` VARCHAR(32) NULL,
  \`schedule_special_pattern\` VARCHAR(32) NULL,
  \`enabled\` TINYINT(1) NOT NULL,
  \`paused\` TINYINT(1) NOT NULL,
  \`reminder_minutes\` INT NULL,
  \`reminder_retry_minutes\` INT NULL,
  \`auto_populate_on_zone\` TINYINT(1) NULL,
  \`auto_populate_cooldown_minutes\` INT NULL,
  \`open_status_panel_on_run\` TINYINT(1) NULL,
  \`populate_sound\` VARCHAR(500) NULL,
  \`share_guild_officer_cooldowns\` TINYINT(1) NULL,
  \`condensed_date_time\` TINYINT(1) NULL,
  \`last_used_at\` BIGINT NULL,
  \`last_used_guild_index\` INT NULL,
  \`last_used_param_text\` LONGTEXT NULL,
  \`auto_populate_sent_by_zone\` LONGTEXT NULL,
  \`observed_chat_cooldowns\` LONGTEXT NULL,
  \`schedule_json\` LONGTEXT NULL,
  \`updated_at\` VARCHAR(32) NOT NULL,
  PRIMARY KEY (\`id\`),
  KEY \`${COMMANDS_TABLE}_library\` (\`library_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const MESSAGES_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS \`${MESSAGES_TABLE}\` (
  \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`library_id\` CHAR(64) NOT NULL,
  \`account_name\` VARCHAR(500) NOT NULL,
  \`guild_key\` VARCHAR(500) NOT NULL,
  \`command_id\` VARCHAR(500) NOT NULL,
  \`message_id\` VARCHAR(500) NOT NULL,
  \`name\` VARCHAR(500) NULL,
  \`display_order\` INT NULL,
  \`text\` LONGTEXT NOT NULL,
  \`variant\` VARCHAR(500) NULL,
  \`locked\` TINYINT(1) NOT NULL,
  \`enabled\` TINYINT(1) NOT NULL,
  \`used_in_schedule\` TINYINT(1) NOT NULL,
  \`use_count\` BIGINT UNSIGNED NOT NULL,
  \`last_used_at\` BIGINT NULL,
  \`last_used_param_text\` LONGTEXT NULL,
  \`updated_at\` VARCHAR(32) NOT NULL,
  PRIMARY KEY (\`id\`),
  KEY \`${MESSAGES_TABLE}_library\` (\`library_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const GUILDSYNC_SCHEMA_SQL = [ACCOUNTS_SCHEMA_SQL, GUILDS_SCHEMA_SQL, COMMANDS_SCHEMA_SQL, MESSAGES_SCHEMA_SQL];
export const SCHEMA_SQL_STATEMENTS = [LIBRARY_SCHEMA_SQL, ...GUILDSYNC_SCHEMA_SQL];

export function validateDatabaseName(name) {
  if (typeof name !== 'string' || !DATABASE_NAME_PATTERN.test(name) || name.length > 64) {
    throw Error('The database name must contain only letters, numbers and underscores, with at most 64 characters.');
  }
  return name;
}

async function loadMysql() {
  try { return await import('mysql2/promise'); }
  catch { throw Error('The database backend requires the mysql2 package. Run npm install and restart.'); }
}

const toRecord = row => ({
  id: row.id,
  name: row.name,
  kind: row.kind || 'configuration',
  bytes: Number(row.bytes),
  createdAt: row.created_at,
  ...(row.updated_at ? { updatedAt: row.updated_at } : {}),
  ...(row.password_hash ? { passwordHash: row.password_hash, passwordSalt: row.password_salt } : {}),
});

const numberOrNull = value => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const booleanValue = value => Number(value) === 1;
const parseJson = value => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object') return value;
  try { return JSON.parse(String(value)); } catch { return null; }
};

async function withTransaction(pool, action) {
  if (typeof pool.getConnection !== 'function') return action(pool);
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await action(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release?.();
  }
}

async function deleteGuildSyncRows(connection, id) {
  for (const table of [MESSAGES_TABLE, COMMANDS_TABLE, GUILDS_TABLE, ACCOUNTS_TABLE]) {
    await connection.execute(`DELETE FROM \`${table}\` WHERE library_id = ?`, [id]);
  }
}

async function insertGuildSyncSnapshots(connection, id, snapshots, timestamp) {
  for (const account of snapshots) {
    await connection.execute(
      `INSERT INTO \`${ACCOUNTS_TABLE}\` (library_id, account_name, default_guild_index, revert_chat_seconds, scheduling_time_zone, scheduled_sending_enabled, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, account.account_name, account.default_guild_index, account.revert_chat_seconds, account.scheduling_time_zone, account.scheduled_sending_enabled, timestamp],
    );
    for (const guild of account.guilds) {
      await connection.execute(
        `INSERT INTO \`${GUILDS_TABLE}\` (library_id, account_name, guild_key, guild_name, guild_index, time_zone, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, account.account_name, guild.key, guild.name, guild.guild_index, guild.time_zone, timestamp],
      );
      for (const command of guild.commands) {
        await connection.execute(
          `INSERT INTO \`${COMMANDS_TABLE}\` (library_id, account_name, guild_key, command_id, command_name, display_name, output_channel, run_at, schedule_mode, schedule_event_date, schedule_recurrence, schedule_special_pattern, enabled, paused, reminder_minutes, reminder_retry_minutes, auto_populate_on_zone, auto_populate_cooldown_minutes, open_status_panel_on_run, populate_sound, share_guild_officer_cooldowns, condensed_date_time, last_used_at, last_used_guild_index, last_used_param_text, auto_populate_sent_by_zone, observed_chat_cooldowns, schedule_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id, account.account_name, guild.key, command.command_id, command.command_name, command.display_name,
            command.output_channel, command.run_at, command.schedule_mode, command.schedule_event_date,
            command.schedule_recurrence, command.schedule_special_pattern, command.enabled, command.paused,
            command.reminder_minutes, command.reminder_retry_minutes, command.auto_populate_on_zone,
            command.auto_populate_cooldown_minutes, command.open_status_panel_on_run, command.populate_sound,
            command.share_guild_officer_cooldowns, command.condensed_date_time, command.last_used_at,
            command.last_used_guild_index, command.last_used_param_text, command.auto_populate_sent_by_zone,
            command.observed_chat_cooldowns, command.schedule_json, timestamp,
          ],
        );
        for (const message of command.messages) {
          await connection.execute(
            `INSERT INTO \`${MESSAGES_TABLE}\` (library_id, account_name, guild_key, command_id, message_id, name, display_order, text, variant, locked, enabled, used_in_schedule, use_count, last_used_at, last_used_param_text, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              id, account.account_name, guild.key, command.command_id, message.message_id,
              message.name, message.display_order, message.text, message.variant, message.locked,
              message.enabled, message.used_in_schedule, message.use_count, message.last_used_at,
              message.last_used_param_text, timestamp,
            ],
          );
        }
      }
    }
  }
}

const snapshotKey = (library, account) => `${library}\u0000${account}`;
const guildSnapshotKey = (library, account, guild) => `${library}\u0000${account}\u0000${guild}`;
const commandSnapshotKey = (library, account, guild, command) => `${library}\u0000${account}\u0000${guild}\u0000${command}`;

export function createDatabaseLibraryStore({
  host = '127.0.0.1',
  port = 3306,
  user = '',
  password = '',
  database = DEFAULT_DATABASE_NAME,
  connectionLimit = 10,
  maxFiles = DEFAULT_MAX_FILES,
  maxBytes = DEFAULT_MAX_BYTES,
  now = Date.now,
  mysql,
} = {}) {
  database = validateDatabaseName(database);
  if (!user) throw Error('MARIADB_USER is required when the database backend is enabled.');
  const exclusive = createExclusiveLock();
  const passwords = createPasswordGuard({ now });
  let poolPromise;

  async function initialize() {
    const driver = mysql || await loadMysql();
    const bootstrap = await driver.createConnection({ host, port, user, password, charset: 'utf8mb4' });
    try {
      await bootstrap.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    } finally {
      await bootstrap.end().catch(() => {});
    }
    const pool = driver.createPool({ host, port, user, password, database, waitForConnections: true, connectionLimit, charset: 'utf8mb4' });
    try {
      for (const statement of SCHEMA_SQL_STATEMENTS) await pool.query(statement);
    } catch (error) {
      await pool.end().catch(() => {});
      throw error;
    }
    return pool;
  }

  function ready() {
    if (!poolPromise) poolPromise = initialize().catch(error => { poolPromise = undefined; throw error; });
    return poolPromise;
  }

  async function selectRecord(pool, id, includeContent = false) {
    const [rows] = await pool.execute(includeContent ? SELECT_CONTENT : SELECT_METADATA, [id]);
    return rows[0] ? { row: rows[0], record: toRecord(rows[0]) } : null;
  }

  return {
    ready,
    async close() {
      const pending = poolPromise;
      poolPromise = undefined;
      if (!pending) return;
      const pool = await pending.catch(() => null);
      await pool?.end?.().catch(() => {});
    },
    async check() {
      const pool = await ready();
      for (const table of ALL_TABLES) await pool.execute(`SELECT * FROM \`${table}\` LIMIT 0`);
      return true;
    },
    async list() {
      const pool = await ready();
      const [rows] = await pool.execute(`SELECT id, name, kind, bytes, created_at, updated_at, password_hash FROM \`${LIBRARY_TABLE}\``);
      return rows.map(row => publicMetadata(toRecord(row)))
        .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }) || a.id.localeCompare(b.id));
    },
    async save(name, content, { overwrite = false, password = '', kind = 'configuration' } = {}) {
      const prepared = prepareLibrarySave({ name, content, overwrite, password, kind });
      let snapshots = [];
      if (prepared.kind === 'configuration') {
        try { snapshots = extractGuildSyncSnapshots(prepared.content); }
        catch (error) { throw new LibraryError(400, error.message || 'Invalid SmartChatMsg SavedVariables.'); }
      }
      const pool = await ready();
      return exclusive(prepared.id, async () => {
        const existing = (await selectRecord(pool, prepared.id))?.record;
        if (existing && !prepared.overwrite) throw new LibraryError(409, 'That name already exists; choose a unique name or confirm overwrite.');
        if (existing && existing.kind !== prepared.kind) throw new LibraryError(400, 'That name belongs to a different file type. Choose another name.');
        await passwords.verify(prepared.id, existing, prepared.password, 'overwrite');
        const [usageRows] = await pool.execute(`SELECT COUNT(*) AS count, COALESCE(SUM(bytes), 0) AS total FROM \`${LIBRARY_TABLE}\` WHERE id <> ?`, [prepared.id]);
        const usage = usageRows[0] || {};
        if (Number(usage.count || 0) >= maxFiles) throw new LibraryError(507, 'The shared library has reached its maximum number of files.');
        if (Number(usage.total || 0) + prepared.bytes > maxBytes) throw new LibraryError(507, 'The shared library does not have room for this file.');
        const timestamp = new Date(now()).toISOString();
        let passwordSalt, passwordHash;
        if (existing?.passwordHash) {
          passwordHash = existing.passwordHash;
          passwordSalt = existing.passwordSalt;
        } else if (prepared.password) {
          ({ passwordSalt, passwordHash } = await passwords.hash(prepared.password));
        }
        const record = {
          id: prepared.id,
          name: prepared.name,
          kind: prepared.kind,
          createdAt: existing?.createdAt || timestamp,
          bytes: prepared.bytes,
          ...(existing ? { updatedAt: timestamp } : {}),
          ...(passwordHash ? { passwordHash, passwordSalt } : {}),
        };
        await withTransaction(pool, async connection => {
          if (existing) {
            await connection.execute(
              `UPDATE \`${LIBRARY_TABLE}\` SET name = ?, kind = ?, content = ?, bytes = ?, updated_at = ?, password_hash = ?, password_salt = ? WHERE id = ?`,
              [prepared.name, prepared.kind, prepared.content, prepared.bytes, timestamp, passwordHash ?? null, passwordSalt ?? null, prepared.id],
            );
          } else {
            try {
              await connection.execute(
                `INSERT INTO \`${LIBRARY_TABLE}\` (id, name, kind, content, bytes, created_at, updated_at, password_hash, password_salt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [prepared.id, prepared.name, prepared.kind, prepared.content, prepared.bytes, record.createdAt, null, passwordHash ?? null, passwordSalt ?? null],
              );
            } catch (error) {
              if (error?.code === 'ER_DUP_ENTRY') throw new LibraryError(409, 'That name already exists; choose a unique name.');
              throw error;
            }
          }
          await deleteGuildSyncRows(connection, prepared.id);
          if (snapshots.length) await insertGuildSyncSnapshots(connection, prepared.id, snapshots, timestamp);
        });
        return publicMetadata(record);
      });
    },
    async remove(id, password = '') {
      if (!validId(id)) throw new LibraryError(404, 'Shared file not found.');
      validatePassword(password);
      const pool = await ready();
      return exclusive(id, async () => {
        const existing = (await selectRecord(pool, id))?.record;
        if (!existing) throw new LibraryError(404, 'Shared file not found.');
        await passwords.verify(id, existing, password, 'delete');
        await withTransaction(pool, async connection => {
          await deleteGuildSyncRows(connection, id);
          await connection.execute(`DELETE FROM \`${LIBRARY_TABLE}\` WHERE id = ?`, [id]);
        });
        passwords.clear(id);
        return publicMetadata(existing);
      });
    },
    async describe(id) {
      if (!validId(id)) throw new LibraryError(404, 'Shared file not found.');
      const pool = await ready();
      const existing = (await selectRecord(pool, id))?.record;
      if (!existing) throw new LibraryError(404, 'Shared file not found.');
      return publicMetadata(existing);
    },
    async load(id, { password = '' } = {}) {
      if (!validId(id)) throw new LibraryError(404, 'Shared file not found.');
      validatePassword(password);
      const pool = await ready();
      return exclusive(id, async () => {
        const found = await selectRecord(pool, id, true);
        if (!found) throw new LibraryError(404, 'Shared file not found.');
        const { row, record } = found;
        if (record.kind === 'configuration' && record.passwordHash) {
          if (!password) throw new LibraryError(403, 'Password required to load this configuration.');
          await passwords.verify(id, record, password, 'load');
        }
        return Buffer.isBuffer(row.content) ? row.content : Buffer.from(String(row.content), 'utf8');
      });
    },
    async guildSyncData({ account, guild, includeProtected = false } = {}) {
      const pool = await ready();
      const accountFilter = typeof account === 'string' && account.trim() ? account.trim().toLowerCase() : null;
      const guildFilter = typeof guild === 'string' && guild.trim() ? guild.trim().toLowerCase() : null;
      const [[accountRows], [libraryRows]] = await Promise.all([
        pool.execute(`SELECT * FROM \`${ACCOUNTS_TABLE}\``),
        pool.execute(`SELECT id, name, kind, created_at, updated_at, password_hash FROM \`${LIBRARY_TABLE}\``),
      ]);
      const libraryById = new Map(libraryRows
        .filter(row => (row.kind || 'configuration') === 'configuration')
        .map(row => [row.id, { ...row, protected: Boolean(row.password_hash) }]));
      const sortedAccounts = [...accountRows].sort((left, right) =>
        String(right.updated_at || '').localeCompare(String(left.updated_at || ''))
        || String(right.library_id || '').localeCompare(String(left.library_id || '')));
      const selectedAccounts = new Map();
      const seenAccounts = new Set();
      for (const row of sortedAccounts) {
        const accountName = String(row.account_name ?? '');
        if (!accountName || seenAccounts.has(accountName)) continue;
        if (accountFilter && accountName.toLowerCase() !== accountFilter) continue;
        seenAccounts.add(accountName);
        const source = libraryById.get(row.library_id);
        if (!source) continue;
        // Protected configurations are readable only through the library load flow with their password.
        if (source.protected && !includeProtected) continue;
        selectedAccounts.set(accountName, { row, source });
      }
      if (!selectedAccounts.size) return { accounts: [] };
      const selectedKeys = new Set([...selectedAccounts.values()].map(({ row }) => snapshotKey(row.library_id, row.account_name)));
      const [[guildRows], [commandRows], [messageRows]] = await Promise.all([
        pool.execute(`SELECT * FROM \`${GUILDS_TABLE}\``),
        pool.execute(`SELECT * FROM \`${COMMANDS_TABLE}\``),
        pool.execute(`SELECT * FROM \`${MESSAGES_TABLE}\``),
      ]);
      const guildsBySnapshot = new Map();
      for (const row of guildRows) {
        const key = snapshotKey(row.library_id, row.account_name);
        if (!selectedKeys.has(key)) continue;
        if (!guildsBySnapshot.has(key)) guildsBySnapshot.set(key, []);
        guildsBySnapshot.get(key).push(row);
      }
      const commandsByGuild = new Map();
      for (const row of commandRows) {
        const key = snapshotKey(row.library_id, row.account_name);
        if (!selectedKeys.has(key)) continue;
        const guildKey = guildSnapshotKey(row.library_id, row.account_name, row.guild_key);
        if (!commandsByGuild.has(guildKey)) commandsByGuild.set(guildKey, []);
        commandsByGuild.get(guildKey).push(row);
      }
      const messagesByCommand = new Map();
      for (const row of messageRows) {
        const key = snapshotKey(row.library_id, row.account_name);
        if (!selectedKeys.has(key)) continue;
        const commandKey = commandSnapshotKey(row.library_id, row.account_name, row.guild_key, row.command_id);
        if (!messagesByCommand.has(commandKey)) messagesByCommand.set(commandKey, []);
        messagesByCommand.get(commandKey).push(row);
      }

      const accounts = [...selectedAccounts.entries()]
        .sort(([left], [right]) => left.localeCompare(right, 'en', { sensitivity: 'base' }) || left.localeCompare(right))
        .map(([accountName, { row, source }]) => {
          const key = snapshotKey(row.library_id, row.account_name);
          const guilds = (guildsBySnapshot.get(key) || [])
            .filter(guildRow => !guildFilter
              || String(guildRow.guild_key).toLowerCase() === guildFilter
              || String(guildRow.guild_name).toLowerCase() === guildFilter)
            .sort((left, right) =>
              String(left.guild_name).localeCompare(String(right.guild_name), 'en', { sensitivity: 'base' })
              || String(left.guild_key).localeCompare(String(right.guild_key)))
            .map(guildRow => {
              const guildKey = guildSnapshotKey(row.library_id, row.account_name, guildRow.guild_key);
              const commands = (commandsByGuild.get(guildKey) || [])
                .sort((left, right) =>
                  String(left.display_name).localeCompare(String(right.display_name), 'en', { sensitivity: 'base' })
                  || String(left.command_name).localeCompare(String(right.command_name), 'en', { sensitivity: 'base' })
                  || String(left.command_id).localeCompare(String(right.command_id)))
                .map(commandRow => {
                  const commandKey = commandSnapshotKey(row.library_id, row.account_name, guildRow.guild_key, commandRow.command_id);
                  const messages = (messagesByCommand.get(commandKey) || [])
                    .sort((left, right) => {
                      const leftOrder = left.display_order === null || left.display_order === undefined ? Infinity : Number(left.display_order);
                      const rightOrder = right.display_order === null || right.display_order === undefined ? Infinity : Number(right.display_order);
                      return leftOrder - rightOrder || String(left.message_id).localeCompare(String(right.message_id));
                    })
                    .map((messageRow, index) => ({
                      id: messageRow.message_id,
                      name: messageRow.name ?? null,
                      displayName: messageRow.name || `Message ${index + 1}`,
                      text: messageRow.text ?? '',
                      displayOrder: numberOrNull(messageRow.display_order),
                      variant: messageRow.variant || 'ALL',
                      locked: booleanValue(messageRow.locked),
                      enabled: booleanValue(messageRow.enabled),
                      inSchedule: booleanValue(messageRow.used_in_schedule),
                      usage: {
                        used: Number(messageRow.use_count || 0) > 0 || (messageRow.last_used_at !== null && messageRow.last_used_at !== undefined),
                        useCount: numberOrNull(messageRow.use_count) ?? 0,
                        lastUsedAt: numberOrNull(messageRow.last_used_at),
                        lastUsedParamText: messageRow.last_used_param_text ?? null,
                      },
                    }));
                  return {
                    id: commandRow.command_id,
                    name: commandRow.command_name,
                    displayName: commandRow.display_name,
                    outputChannel: commandRow.output_channel || 'Guild',
                    runAt: commandRow.run_at || 'ON_DEMAND',
                    enabled: booleanValue(commandRow.enabled),
                    paused: booleanValue(commandRow.paused),
                    scheduleMode: commandRow.schedule_mode ?? null,
                    scheduleEventDate: commandRow.schedule_event_date ?? null,
                    scheduleRecurrence: commandRow.schedule_recurrence ?? null,
                    scheduleSpecialPattern: commandRow.schedule_special_pattern ?? null,
                    schedule: parseJson(commandRow.schedule_json),
                    settings: {
                      reminderMinutes: numberOrNull(commandRow.reminder_minutes),
                      reminderRetryMinutes: numberOrNull(commandRow.reminder_retry_minutes),
                      autoPopulateOnZone: booleanValue(commandRow.auto_populate_on_zone),
                      autoPopulateCooldownMinutes: numberOrNull(commandRow.auto_populate_cooldown_minutes),
                      openStatusPanelOnRun: booleanValue(commandRow.open_status_panel_on_run),
                      populateSound: commandRow.populate_sound ?? null,
                      shareGuildOfficerCooldowns: booleanValue(commandRow.share_guild_officer_cooldowns),
                      condensedDateTime: booleanValue(commandRow.condensed_date_time),
                    },
                    usage: {
                      lastUsedAt: numberOrNull(commandRow.last_used_at),
                      lastUsedGuildIndex: numberOrNull(commandRow.last_used_guild_index),
                      lastUsedParamText: commandRow.last_used_param_text ?? null,
                      lastAutoPopulateSentAtByZone: parseJson(commandRow.auto_populate_sent_by_zone) ?? {},
                      observedChatCooldowns: parseJson(commandRow.observed_chat_cooldowns) ?? {},
                    },
                    messages,
                  };
                });
              return {
                key: guildRow.guild_key,
                name: guildRow.guild_name,
                guildIndex: numberOrNull(guildRow.guild_index),
                timeZone: guildRow.time_zone ?? null,
                commands,
              };
            });
          if (guildFilter && !guilds.length) return null;
          return {
            account: accountName,
            source: {
              libraryId: row.library_id,
              name: source.name,
              updatedAt: row.updated_at,
            },
            settings: {
              defaultGuildIndex: numberOrNull(row.default_guild_index),
              revertChatSeconds: numberOrNull(row.revert_chat_seconds),
              schedulingTimeZone: row.scheduling_time_zone ?? null,
              scheduledSendingEnabled: row.scheduled_sending_enabled === null || row.scheduled_sending_enabled === undefined
                ? null
                : booleanValue(row.scheduled_sending_enabled),
            },
            guilds,
          };
        })
        .filter(Boolean);
      return { accounts };
    },
  };
}

export async function resetDatabaseLibraryPassword(config, name, password) {
  if (typeof name !== 'string' || !name.trim()) throw Error('Provide the saved file name.');
  if (typeof password !== 'string' || !password || Buffer.byteLength(password) > 1024) throw Error('Use a nonempty password of at most 1024 bytes.');
  const id = libraryId(name.trim().normalize('NFC'));
  const store = createDatabaseLibraryStore(config);
  try {
    const pool = await store.ready();
    const [rows] = await pool.execute(SELECT_METADATA, [id]);
    if (!rows.length) {
      const error = Error('Saved record not found in the SmartChatMsg database.');
      error.code = 'ENOENT';
      throw error;
    }
    const { passwordSalt, passwordHash } = await createPasswordGuard().hash(password);
    await pool.execute(`UPDATE \`${LIBRARY_TABLE}\` SET password_hash = ?, password_salt = ? WHERE id = ?`, [passwordHash, passwordSalt, id]);
    return rows[0].name;
  } finally {
    await store.close();
  }
}
