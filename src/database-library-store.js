import {EDITOR_SCHEMA_SQL,EDITOR_SESSIONS_TABLE,EDITOR_SELECTIONS_TABLE} from './editor-state-store.js';
import { createHash } from 'node:crypto';
import { publicationMetadata, exactFields, sharedJson, canonicalJson, catalogDefinition, mergePublication, MAX_REVISION } from './guild-publication.js';
import { normalizeEsoGuildId as normalizeGuildId } from './integration-access.js';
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

export const DEFAULT_DATABASE_NAME = 'SmartChatMsg';
export const LIBRARY_TABLE = 'smartchatmsg_library';
export const GUILDS_TABLE = 'smartchatmsg_guilds';
export const COMMANDS_TABLE = 'smartchatmsg_commands';
export const MESSAGES_TABLE = 'smartchatmsg_messages';
export const PUBLICATIONS_TABLE = 'smartchatmsg_publications';
export const GUILDSYNC_TABLES = [GUILDS_TABLE, COMMANDS_TABLE, MESSAGES_TABLE, PUBLICATIONS_TABLE];
export const ALL_TABLES = [LIBRARY_TABLE, ...GUILDSYNC_TABLES, EDITOR_SESSIONS_TABLE, EDITOR_SELECTIONS_TABLE];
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

export const GUILDS_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS \`${GUILDS_TABLE}\` (
  \`guild_id\` VARCHAR(191) NOT NULL,
  \`guild_name\` VARCHAR(500) NULL,
  \`revision\` BIGINT UNSIGNED NOT NULL DEFAULT 1,
  \`updated_at\` VARCHAR(32) NOT NULL,
  PRIMARY KEY (\`guild_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const COMMANDS_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS \`${COMMANDS_TABLE}\` (
  \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`command_key\` CHAR(64) NOT NULL,
  \`guild_id\` VARCHAR(191) NOT NULL,
  \`command_id\` VARCHAR(500) NOT NULL,
  \`command_name\` VARCHAR(500) NOT NULL,
  \`display_name\` VARCHAR(500) NULL,
  \`output_channel\` VARCHAR(64) NULL,
  \`run_at\` VARCHAR(32) NULL,
  \`settings_json\` LONGTEXT NULL,
  \`schedule_json\` LONGTEXT NULL,
  \`updated_at\` VARCHAR(32) NOT NULL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`${COMMANDS_TABLE}_key\` (\`command_key\`),
  KEY \`${COMMANDS_TABLE}_guild\` (\`guild_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const MESSAGES_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS \`${MESSAGES_TABLE}\` (
  \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`message_key\` CHAR(64) NOT NULL,
  \`guild_id\` VARCHAR(191) NOT NULL,
  \`command_id\` VARCHAR(500) NOT NULL,
  \`message_id\` VARCHAR(500) NOT NULL,
  \`name\` VARCHAR(500) NULL,
  \`display_order\` INT NULL,
  \`text\` LONGTEXT NOT NULL,
  \`variant\` VARCHAR(191) NULL,
  \`updated_at\` VARCHAR(32) NOT NULL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`${MESSAGES_TABLE}_key\` (\`message_key\`),
  KEY \`${MESSAGES_TABLE}_guild\` (\`guild_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

export const PUBLICATIONS_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS \`${PUBLICATIONS_TABLE}\` (
  \`guild_id\` VARCHAR(191) NOT NULL,
  \`publication_id\` VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  \`request_hash\` CHAR(64) NOT NULL,
  \`revision\` BIGINT UNSIGNED NOT NULL,
  \`changed\` TINYINT NOT NULL,
  \`created_at\` VARCHAR(32) NOT NULL,
  PRIMARY KEY (\`guild_id\`, \`publication_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;
export const GUILDSYNC_SCHEMA_SQL = [GUILDS_SCHEMA_SQL, COMMANDS_SCHEMA_SQL, MESSAGES_SCHEMA_SQL, PUBLICATIONS_SCHEMA_SQL];
export const SCHEMA_SQL_STATEMENTS = [LIBRARY_SCHEMA_SQL, ...GUILDSYNC_SCHEMA_SQL, ...EDITOR_SCHEMA_SQL];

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

const parseJson = value => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object') return value;
  try { return JSON.parse(String(value)); } catch { return null; }
};

const digest = (...parts) => createHash('sha256').update(parts.join('\u0000')).digest('hex');
const commandKey = (guildId, commandId) => digest(guildId, commandId);
const messageKey = (guildId, commandId, messageId) => digest(guildId, commandId, messageId);

const badInput = message => new LibraryError(400, message);
const checkText = (value, label, max, { allowEmpty = false, allowNewlines = false } = {}) => {
  if (typeof value !== 'string') throw badInput(`${label} must be text.`);
  const text = value.trim();
  if (!allowEmpty && !text) throw badInput(`${label} must not be empty.`);
  if (text.length > max) throw badInput(`${label} is too long.`);
  if ((!allowNewlines && /[\u0000-\u001f\u007f]/.test(text)) || /\u0000/.test(text)) throw badInput(`${label} is invalid.`);
  return text;
};
const optionalText = (value, label, max) => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const text = checkText(value, label, max, { allowEmpty: true });
  return text || null;
};
const normalizeDisplayOrder = value => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!Number.isInteger(value) || value < 1 || value > 1000000) throw badInput('Message displayOrder must be a whole number from 1 to 1000000.');
  return value;
};
const normalizeCommandPayload = payload => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw badInput('Provide a JSON object.');
  const metadata = publicationMetadata(payload);
  exactFields(payload, ['expectedRevision','publicationId','guildName','commands'], 'publication');
  const guildName = payload.guildName === undefined
    ? undefined
    : payload.guildName === null ? null : optionalText(payload.guildName, 'Guild name', 500) ?? null;
  if (!Array.isArray(payload.commands)) throw badInput('Provide a commands array.');
  if (payload.commands.length > 1000) throw badInput('Too many commands.');
  const commandIds = new Set();
  const commands = payload.commands.map(entry => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw badInput('Each command must be a JSON object.');
    exactFields(entry, ['id','name','displayName','outputChannel','runAt','settings','schedule','messages'], 'command');
    const id = checkText(entry.id, 'Command id', 500);
    if (commandIds.has(id)) throw badInput(`Duplicate command id: ${id}`);
    commandIds.add(id);
    let messages;
    if (entry.messages !== undefined) {
      if (!Array.isArray(entry.messages)) throw badInput('Command messages must be an array.');
      if (entry.messages.length > 10000) throw badInput('Too many messages in one command.');
      const messageIds = new Set();
      messages = entry.messages.map(message => {
        if (!message || typeof message !== 'object' || Array.isArray(message)) throw badInput('Each message must be a JSON object.');
        exactFields(message, ['id','name','text','displayOrder','variant'], 'message');
        const messageId = checkText(message.id, 'Message id', 500);
        if (messageIds.has(messageId)) throw badInput(`Duplicate message id in ${id}: ${messageId}`);
        messageIds.add(messageId);
        if (typeof message.text !== 'string' || !message.text.trim() || message.text.length > 100000) throw badInput('Message text must be nonempty text of at most 100000 characters.');
        return {
          id: messageId,
          name: optionalText(message.name, 'Message name', 500),
          text: message.text,
          displayOrder: normalizeDisplayOrder(message.displayOrder),
          variant: optionalText(message.variant, 'Message variant', 191),
        };
      });
    }
    return {
      id,
      name: checkText(entry.name, 'Command name', 500),
      displayName: optionalText(entry.displayName, 'Command display name', 500),
      outputChannel: optionalText(entry.outputChannel, 'Output channel', 64),
      runAt: optionalText(entry.runAt, 'Run mode', 32),
      settings: sharedJson(entry.settings, 'settings'),
      schedule: sharedJson(entry.schedule, 'schedule'),
      messages,
    };
  });
  return { ...metadata, guildName, commands };
};

// Validate the exact post-merge catalog without writing or reserving a revision.
export function previewGuildPublication(current,payload){
  return mergePublication(current,normalizeCommandPayload(payload));
}

async function withTransaction(pool, action) {
  if (typeof pool.getConnection !== 'function') throw Error('Guild publication requires database transactions.');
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

async function readGuildFromPool(pool, guildId, lock = false) {
  const [guildRows] = await pool.execute(`SELECT * FROM \`${GUILDS_TABLE}\` WHERE guild_id = ?${lock ? ' LOCK IN SHARE MODE' : ''}`, [guildId]);
  const guildRow = guildRows[0];
  if (!guildRow) return null;
  const [[commandRows], [messageRows]] = await Promise.all([
    pool.execute(`SELECT * FROM \`${COMMANDS_TABLE}\` WHERE guild_id = ?`, [guildId]),
    pool.execute(`SELECT * FROM \`${MESSAGES_TABLE}\` WHERE guild_id = ?`, [guildId]),
  ]);
  const messagesByCommand = new Map();
  for (const row of messageRows) {
    if (!messagesByCommand.has(row.command_id)) messagesByCommand.set(row.command_id, []);
    messagesByCommand.get(row.command_id).push(row);
  }
  const commands = [...commandRows]
    .sort((left, right) => Number(left.id) - Number(right.id) || String(left.command_id).localeCompare(String(right.command_id)))
    .map(row => ({
      id: row.command_id,
      name: row.command_name ?? null,
      displayName: row.display_name ?? null,
      outputChannel: row.output_channel ?? null,
      runAt: row.run_at ?? null,
      settings: parseJson(row.settings_json),
      schedule: parseJson(row.schedule_json),
      messages: [...(messagesByCommand.get(row.command_id) || [])]
        .sort((left, right) => {
          const leftOrder = left.display_order === null || left.display_order === undefined ? Infinity : Number(left.display_order);
          const rightOrder = right.display_order === null || right.display_order === undefined ? Infinity : Number(right.display_order);
          return leftOrder - rightOrder || Number(left.id) - Number(right.id) || String(left.message_id).localeCompare(String(right.message_id));
        })
        .map(message => ({
          id: message.message_id,
          name: message.name ?? null,
          text: message.text ?? '',
          displayOrder: numberOrNull(message.display_order),
          variant: message.variant ?? null,
        })),
    }));
  return {
    guildId: guildRow.guild_id,
    guildName: guildRow.guild_name ?? null,
    updatedAt: guildRow.updated_at,
    revision: String(guildRow.revision),
    commands,
  };
}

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
    const pool = driver.createPool({ host, port, user, password, database, waitForConnections: true, connectionLimit, charset: 'utf8mb4', supportBigNumbers:true, bigNumberStrings:true });
    try {
      for (const statement of SCHEMA_SQL_STATEMENTS) await pool.query(statement);
      // MariaDB additive upgrade: pre-revision catalogs become revision 1.
      await pool.query(`ALTER TABLE \`${GUILDS_TABLE}\` ADD COLUMN IF NOT EXISTS \`revision\` BIGINT UNSIGNED NOT NULL DEFAULT 1`);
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
        if (existing) {
          await pool.execute(
            `UPDATE \`${LIBRARY_TABLE}\` SET name = ?, kind = ?, content = ?, bytes = ?, updated_at = ?, password_hash = ?, password_salt = ? WHERE id = ?`,
            [prepared.name, prepared.kind, prepared.content, prepared.bytes, timestamp, passwordHash ?? null, passwordSalt ?? null, prepared.id],
          );
        } else {
          try {
            await pool.execute(
              `INSERT INTO \`${LIBRARY_TABLE}\` (id, name, kind, content, bytes, created_at, updated_at, password_hash, password_salt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [prepared.id, prepared.name, prepared.kind, prepared.content, prepared.bytes, record.createdAt, null, passwordHash ?? null, passwordSalt ?? null],
            );
          } catch (error) {
            if (error?.code === 'ER_DUP_ENTRY') throw new LibraryError(409, 'That name already exists; choose a unique name.');
            throw error;
          }
        }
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
        await pool.execute(`DELETE FROM \`${LIBRARY_TABLE}\` WHERE id = ?`, [id]);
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
    async guildRevision(guildId) {
      const id = normalizeGuildId(guildId);
      const pool = await ready();
      const [rows] = await pool.execute(`SELECT guild_id, revision FROM \`${GUILDS_TABLE}\` WHERE guild_id = ?`, [id]);
      return rows.length ? {guildId: String(rows[0].guild_id), revision: String(rows[0].revision)} : null;
    },
    async guildData(guildId) {
      const id = normalizeGuildId(guildId);
      const pool = await ready();
      return withTransaction(pool, connection => readGuildFromPool(connection, id, true));
    },
    async upsertGuildCommands(guildId, payload) {
      const id = normalizeGuildId(guildId);
      const parsed = normalizeCommandPayload(payload);
      const pool = await ready();
      const requestHash = createHash('sha256').update(canonicalJson(parsed)).digest('hex');
      return exclusive(`guild:${id}`, () => withTransaction(pool, async connection => {
        const timestamp = new Date(now()).toISOString();
        // The unique guild row serializes writers across processes, including creation.
        await connection.execute(`INSERT INTO \`${GUILDS_TABLE}\` (guild_id, guild_name, updated_at, revision) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE guild_id = VALUES(guild_id)`, [id, null, timestamp, '0']);
        const [guildRows] = await connection.execute(`SELECT * FROM \`${GUILDS_TABLE}\` WHERE guild_id = ? FOR UPDATE`, [id]);
        const existingGuild = guildRows[0];
        const revision = String(existingGuild.revision);
        const [receipts] = await connection.execute(`SELECT * FROM \`${PUBLICATIONS_TABLE}\` WHERE guild_id = ? AND publication_id = ?`, [id, parsed.publicationId]);
        const receipt = receipts[0];
        if (receipt) {
          if (receipt.request_hash !== requestHash) throw Object.assign(new LibraryError(409, 'publicationId was already used for different input.'), {code:'PUBLICATION_ID_REUSED', currentRevision:revision});
          return {guild:await readGuildFromPool(connection,id), publication:{id:parsed.publicationId, revision:String(receipt.revision), changed:Boolean(Number(receipt.changed)), replayed:true}};
        }
        if (parsed.expectedRevision !== revision) throw Object.assign(new LibraryError(409, 'The guild catalog changed. Read it again before publishing.'), {code:'REVISION_CONFLICT', currentRevision:revision});
        const current = await readGuildFromPool(connection,id);
        const mergedCatalog = mergePublication(current,parsed);
        const changed = revision === '0' || canonicalJson(catalogDefinition(current)) !== canonicalJson(mergedCatalog);
        let nextRevision = revision;
        if (changed) {
          if (BigInt(revision) === MAX_REVISION) throw new LibraryError(409, 'The guild revision limit has been reached.');
          nextRevision = String(BigInt(revision)+1n);
          const guildName = mergedCatalog.guildName;
          await connection.execute(`UPDATE \`${GUILDS_TABLE}\` SET guild_name = ?, updated_at = ?, revision = ? WHERE guild_id = ?`, [guildName, timestamp, nextRevision, id]);
          for (const command of parsed.commands) {
            const key = commandKey(id, command.id);
            const [commandRows] = await connection.execute(`SELECT * FROM \`${COMMANDS_TABLE}\` WHERE command_key = ?`, [key]);
            const existing = commandRows[0];
            const merged = {
              command_name: command.name,
              display_name: command.displayName === undefined ? existing?.display_name ?? null : command.displayName,
              output_channel: command.outputChannel === undefined ? existing?.output_channel ?? null : command.outputChannel,
              run_at: command.runAt === undefined ? existing?.run_at ?? null : command.runAt,
              settings_json: command.settings === undefined ? existing?.settings_json ?? null : command.settings,
              schedule_json: command.schedule === undefined ? existing?.schedule_json ?? null : command.schedule,
            };
            if (existing) {
              await connection.execute(
                `UPDATE \`${COMMANDS_TABLE}\` SET command_name = ?, display_name = ?, output_channel = ?, run_at = ?, settings_json = ?, schedule_json = ?, updated_at = ? WHERE command_key = ?`,
                [merged.command_name, merged.display_name, merged.output_channel, merged.run_at, merged.settings_json, merged.schedule_json, timestamp, key],
              );
            } else {
              await connection.execute(
                `INSERT INTO \`${COMMANDS_TABLE}\` (command_key, guild_id, command_id, command_name, display_name, output_channel, run_at, settings_json, schedule_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [key, id, command.id, merged.command_name, merged.display_name, merged.output_channel, merged.run_at, merged.settings_json, merged.schedule_json, timestamp],
              );
            }
            if (command.messages !== undefined) {
              await connection.execute(`DELETE FROM \`${MESSAGES_TABLE}\` WHERE guild_id = ? AND BINARY command_id = BINARY ?`, [id, command.id]);
              for (const message of command.messages) {
                await connection.execute(
                  `INSERT INTO \`${MESSAGES_TABLE}\` (message_key, guild_id, command_id, message_id, name, display_order, text, variant, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                  [messageKey(id, command.id, message.id), id, command.id, message.id, message.name ?? null, message.displayOrder ?? null, message.text, message.variant ?? null, timestamp],
                );
              }
            }
          }
        }
        await connection.execute(`INSERT INTO \`${PUBLICATIONS_TABLE}\` (guild_id, publication_id, request_hash, revision, changed, created_at) VALUES (?, ?, ?, ?, ?, ?)`, [id, parsed.publicationId, requestHash, nextRevision, changed ? 1 : 0, timestamp]);
        return {guild:await readGuildFromPool(connection,id), publication:{id:parsed.publicationId, revision:nextRevision, changed, replayed:false}};
      }));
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
