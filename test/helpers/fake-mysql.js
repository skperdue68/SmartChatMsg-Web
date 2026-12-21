// Minimal in-memory mysql2/promise stand-in for database library tests.
const NORMALIZED_TABLES = new Set([
  'smartchatmsg_guilds',
  'smartchatmsg_commands',
  'smartchatmsg_messages',
  'smartchatmsg_publications',
  'smartchatmsg_editor_sessions',
  'smartchatmsg_editor_selections',
]);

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

  const cloneTables = database => new Map([...database.tables].map(([name, table]) => [
    name,
    new Map([...table].map(([key, row]) => [key, { ...row }])),
  ]));
  const restoreTables = (database, backup) => {
    database.tables = new Map([...backup].map(([name, table]) => [
      name,
      new Map([...table].map(([key, row]) => [key, { ...row }])),
    ]));
  };

  const transactionTails = new Map();
  async function acquireTransaction(database) {
    const previous = transactionTails.get(database) || Promise.resolve();
    let release;
    const next = new Promise(resolve => { release = resolve; });
    transactionTails.set(database, previous.then(() => next));
    await previous;
    return release;
  }

  function execute(database, sql, params = []) {
    state.poolQueries.push({ database, sql, params });
    const db = state.databases.get(database);
    if (!db) throw Object.assign(Error(`Unknown database ${database}`), { code: 'ER_BAD_DB_ERROR' });
    const normalized = sql.replace(/\s+/g, ' ').trim().replace(/ (FOR UPDATE|LOCK IN SHARE MODE)$/i, '');
    const tableFor = name => {
      const table = db.tables.get(name);
      if (!table) throw Object.assign(Error('Table does not exist'), { code: 'ER_NO_SUCH_TABLE' });
      return table;
    };
    const limitZero = /^SELECT \* FROM `([A-Za-z0-9_]+)` LIMIT 0$/i.exec(normalized);
    if (limitZero) {
      tableFor(limitZero[1]);
      return [[], []];
    }
    const table = db.tables.get('smartchatmsg_library');
    const rows = table ? [...table.values()] : [];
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
    if (/^INSERT INTO `smartchatmsg_guilds`.*ON DUPLICATE KEY/i.test(normalized)) {
      const store = tableFor('smartchatmsg_guilds');
      const found = [...store.values()].find(row => row.guild_id === params[0]);
      if (found) return [{affectedRows:0},[]];
      store.set(params[0], {guild_id:params[0], guild_name:params[1], updated_at:params[2], revision:params[3]});
      return [{affectedRows:1},[]];
    }
    if (/^SELECT \* FROM `smartchatmsg_publications` WHERE guild_id = \? AND publication_id = \?$/i.test(normalized)) {
      return [[...tableFor('smartchatmsg_publications').values()].filter(row => row.guild_id === params[0] && row.publication_id === params[1]).map(row=>({...row})),[]];
    }
    if (/^SELECT guild_id, revision FROM `smartchatmsg_guilds` WHERE guild_id = \?$/i.test(normalized)) {
      return [[...tableFor('smartchatmsg_guilds').values()].filter(row => row.guild_id === params[0]).map(row=>({guild_id:row.guild_id,revision:row.revision})),[]];
    }
    if (/^DELETE FROM `smartchatmsg_editor_sessions` WHERE expires_at <= \?$/i.test(normalized)) {
      const store=tableFor('smartchatmsg_editor_sessions');for(const [k,r]of store)if(r.expires_at<=params[0])store.delete(k);return [{affectedRows:1},[]];
    }
    if (/^DELETE FROM `smartchatmsg_editor_sessions` WHERE session_hash = \?$/i.test(normalized)) {
      const store=tableFor('smartchatmsg_editor_sessions');let count=0;for(const [k,r]of store)if(r.session_hash===params[0]){store.delete(k);count++;}return [{affectedRows:count},[]];
    }
    if (/^SELECT \* FROM `smartchatmsg_editor_selections` WHERE discord_user_id = \? AND guild_id = \?$/i.test(normalized)) {
      return [[...tableFor('smartchatmsg_editor_selections').values()].filter(r=>r.discord_user_id===params[0]&&r.guild_id===params[1]).map(r=>({...r})),[]];
    }
    if (/^INSERT INTO `smartchatmsg_editor_selections`.*ON DUPLICATE KEY/i.test(normalized)) {
      const store=tableFor('smartchatmsg_editor_selections');store.set(params[0]+':'+params[1],{discord_user_id:params[0],guild_id:params[1],selected_commands:params[2],updated_at:params[3]});return [{affectedRows:1},[]];
    }
    const selectAll = /^SELECT \* FROM `([A-Za-z0-9_]+)`$/i.exec(normalized);
    if (selectAll && NORMALIZED_TABLES.has(selectAll[1])) {
      return [[...tableFor(selectAll[1]).values()].map(row => ({ ...row })), []];
    }
    const selectWhere = /^SELECT \* FROM `([A-Za-z0-9_]+)` WHERE ([A-Za-z0-9_]+) = \?$/i.exec(normalized);
    if (selectWhere && NORMALIZED_TABLES.has(selectWhere[1])) {
      const matched = [...tableFor(selectWhere[1]).values()].filter(row => row[selectWhere[2]] === params[0]);
      return [matched.map(row => ({ ...row })), []];
    }
    const insert = /^INSERT INTO `([A-Za-z0-9_]+)` \(([^)]+)\) VALUES \(([^)]+)\)$/i.exec(normalized);
    if (insert && NORMALIZED_TABLES.has(insert[1])) {
      const tableName = insert[1];
      const store = tableFor(tableName);
      if (tableName === 'smartchatmsg_publications' && state.failNextPublicationWrite) {state.failNextPublicationWrite=false;throw Error('Simulated receipt insert failure');}
      const columns = insert[2].split(',').map(column => column.trim().replace(/`/g, ''));
      const nextId = Math.max(0, ...[...store.keys()].map(Number).filter(Number.isFinite)) + 1;
      const row = { id: nextId };
      columns.forEach((column, index) => { row[column] = params[index] === undefined ? null : params[index]; });
      if ([...store.values()].some(old => tableName === 'smartchatmsg_guilds' ? old.guild_id === row.guild_id
        : tableName === 'smartchatmsg_editor_sessions' ? old.session_hash === row.session_hash
        : tableName === 'smartchatmsg_publications' ? old.guild_id === row.guild_id && old.publication_id === row.publication_id
        : tableName === 'smartchatmsg_commands' ? old.command_key === row.command_key : old.message_key === row.message_key)) {
        throw Object.assign(Error('Duplicate entry'),{code:'ER_DUP_ENTRY'});
      }
      store.set(nextId, row);
      return [{ affectedRows: 1, insertId: nextId }, []];
    }
    const update = /^UPDATE `([A-Za-z0-9_]+)` SET (.*) WHERE ([A-Za-z0-9_]+) = \?$/i.exec(normalized);
    if (update && NORMALIZED_TABLES.has(update[1])) {
      const store = tableFor(update[1]);
      const columns = update[2].split(',').map(part => part.trim().split(/\s*=\s*/)[0].replace(/`/g, ''));
      const whereValue = params[columns.length];
      let affectedRows = 0;
      for (const row of store.values()) {
        if (row[update[3]] !== whereValue) continue;
        columns.forEach((column, index) => { row[column] = params[index] === undefined ? null : params[index]; });
        affectedRows++;
      }
      return [{ affectedRows }, []];
    }
    const deleteMessages = /^DELETE FROM `smartchatmsg_messages` WHERE guild_id = \? AND BINARY command_id = BINARY \?$/i.exec(normalized);
    if (deleteMessages) {
      const store = tableFor('smartchatmsg_messages');
      let affectedRows = 0;
      for (const [key, row] of store) {
        if (row.guild_id === params[0] && row.command_id === params[1]) { store.delete(key); affectedRows++; }
      }
      return [{ affectedRows }, []];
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
          if (/^ALTER TABLE `smartchatmsg_guilds` ADD COLUMN IF NOT EXISTS `revision`/.test(sql)) {
            for (const row of database.tables.get('smartchatmsg_guilds').values()) if (row.revision === undefined) row.revision='1';
            return [{},[]];
          }
          const create = /^CREATE TABLE IF NOT EXISTS `([A-Za-z0-9_]+)`/.exec(sql.trim());
          if (create) {
            if (state.failTableCreate) throw Error('Table creation denied');
            if (!database) throw Error('Unknown database ' + config.database);
            const tableName = create[1];
            if (!database.tables.has(tableName)) database.tables.set(tableName, new Map());
            database.schemas ??= new Map();
            database.schemas.set(tableName, sql);
            if (tableName === 'smartchatmsg_library') database.schemaSql = sql;
            return [{}, []];
          }
          return execute(config.database, sql, params);
        },
        async execute(sql, params) { return execute(config.database, sql, params); },
        async getConnection() {
          let backup = null, unlock = null;
          return {
            async execute(sql, params) { await state.beforeTransactionQuery?.(sql,params); return execute(config.database, sql, params); },
            async query(sql, params) { return execute(config.database, sql, params); },
            async beginTransaction() { unlock = await acquireTransaction(config.database); backup = cloneTables(state.databases.get(config.database)); },
            async commit() {
              const failure=state.failNextCommit;state.failNextCommit=null;
              if(failure==='before')throw Error('Commit failed');
              backup=null;
              if(failure==='after')throw Error('Commit outcome uncertain');
            },
            async rollback() {
              if (backup) restoreTables(state.databases.get(config.database), backup);
              backup = null;
            },
            release() { unlock?.();unlock=null; },
          };
        },
        async end() { state.ended++; },
      };
    },
  };
}
