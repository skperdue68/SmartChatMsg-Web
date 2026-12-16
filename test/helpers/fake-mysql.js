// Minimal in-memory mysql2/promise stand-in for database library tests.
export function createFakeMysql({ failDatabaseCreate = false, failTableCreate = false } = {}) {
  const state = {
    databases: new Map(),
    bootstrapQueries: [],
    poolQueries: [],
    poolConfigs: [],
    connectionConfigs: [],
    ended: 0,
    failDatabaseCreate,
    failTableCreate,
  };

  function execute(database, sql, params = []) {
    state.poolQueries.push({ database, sql, params });
    const db = state.databases.get(database);
    if (!db) throw Object.assign(Error(`Unknown database ${database}`), { code: 'ER_BAD_DB_ERROR' });
    const table = db.tables.get('smartchatmsg_library');
    const rows = table ? [...table.values()] : [];
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (/^SELECT COUNT\(\*\) AS count, COALESCE\(SUM\(bytes\), 0\) AS total FROM/i.test(normalized)) {
      const others = rows.filter(row => row.id !== params[0]);
      return [[{ count: String(others.length), total: String(others.reduce((total, row) => total + Number(row.bytes), 0)) }], []];
    }
    if (/^SELECT .* FROM `smartchatmsg_library` LIMIT 0$/i.test(normalized)) {
      if (!table) throw Object.assign(Error('Table does not exist'), { code: 'ER_NO_SUCH_TABLE' });
      return [[], []];
    }
    if (/^SELECT .* FROM `smartchatmsg_library` WHERE id = \?$/i.test(normalized)) {
      const row = table?.get(params[0]);
      return [row ? [{ ...row }] : [], []];
    }
    if (/^SELECT .* FROM `smartchatmsg_library`$/i.test(normalized)) {
      return [rows.map(row => ({ ...row })), []];
    }
    if (/^INSERT INTO `smartchatmsg_library`/i.test(normalized)) {
      const [id, name, kind, content, bytes, created_at, updated_at, password_hash, password_salt] = params;
      if (table.has(id)) throw Object.assign(Error('Duplicate entry for primary key'), { code: 'ER_DUP_ENTRY' });
      table.set(id, { id, name, kind, content, bytes: Number(bytes), created_at, updated_at, password_hash, password_salt });
      return [{ affectedRows: 1 }, []];
    }
    if (/^UPDATE `smartchatmsg_library` SET name = \?/i.test(normalized)) {
      const [name, kind, content, bytes, updated_at, password_hash, password_salt, id] = params;
      const row = table?.get(id);
      if (!row) return [{ affectedRows: 0 }, []];
      Object.assign(row, { name, kind, content, bytes: Number(bytes), updated_at, password_hash, password_salt });
      return [{ affectedRows: 1 }, []];
    }
    if (/^UPDATE `smartchatmsg_library` SET password_hash = \?/i.test(normalized)) {
      const [password_hash, password_salt, id] = params;
      const row = table?.get(id);
      if (!row) return [{ affectedRows: 0 }, []];
      Object.assign(row, { password_hash, password_salt });
      return [{ affectedRows: 1 }, []];
    }
    if (/^DELETE FROM `smartchatmsg_library` WHERE id = \?$/i.test(normalized)) {
      return [{ affectedRows: table?.delete(params[0]) ? 1 : 0 }, []];
    }
    throw Error('Fake mysql does not understand: ' + normalized);
  }

  return {
    state,
    async createConnection(config = {}) {
      state.connectionConfigs.push({ ...config });
      return {
        async query(sql) {
          state.bootstrapQueries.push(sql);
          if (state.failDatabaseCreate) throw Error('Database creation denied');
          const match = /^CREATE DATABASE IF NOT EXISTS `([A-Za-z0-9_]+)`/.exec(sql.trim());
          if (match && !state.databases.has(match[1])) state.databases.set(match[1], { tables: new Map() });
          return [{}, []];
        },
        async end() { state.ended++; },
      };
    },
    createPool(config = {}) {
      state.poolConfigs.push({ ...config });
      const database = state.databases.get(config.database);
      return {
        async query(sql, params) {
          state.poolQueries.push({ database: config.database, sql, params });
          if (/^CREATE TABLE IF NOT EXISTS `smartchatmsg_library`/.test(sql.trim())) {
            if (state.failTableCreate) throw Error('Table creation denied');
            if (!database) throw Error('Unknown database ' + config.database);
            if (!database.tables.has('smartchatmsg_library')) database.tables.set('smartchatmsg_library', new Map());
            database.schemaSql = sql;
            return [{}, []];
          }
          return execute(config.database, sql, params);
        },
        async execute(sql, params) { return execute(config.database, sql, params); },
        async end() { state.ended++; },
      };
    },
  };
}
