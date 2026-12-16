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
const DATABASE_NAME_PATTERN = /^[A-Za-z0-9_]+$/;
const METADATA_COLUMNS = 'id, name, kind, bytes, created_at, updated_at, password_hash, password_salt';
const SELECT_METADATA = `SELECT ${METADATA_COLUMNS} FROM \`${LIBRARY_TABLE}\` WHERE id = ?`;
const SELECT_CONTENT = `SELECT ${METADATA_COLUMNS}, content FROM \`${LIBRARY_TABLE}\` WHERE id = ?`;
const SELECT_PROBE = `SELECT ${METADATA_COLUMNS}, content FROM \`${LIBRARY_TABLE}\` LIMIT 0`;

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
      await pool.query(LIBRARY_SCHEMA_SQL);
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
      await pool.execute(SELECT_PROBE);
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
