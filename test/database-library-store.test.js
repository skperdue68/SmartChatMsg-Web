import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabaseLibraryStore, resetDatabaseLibraryPassword, DEFAULT_DATABASE_NAME, LIBRARY_TABLE } from '../src/database-library-store.js';
import { createServer, readConfig } from '../src/server.js';
import { createFakeMysql } from './helpers/fake-mysql.js';

const lua = 'SmartChatMsgSavedVars = { Default = { ["@example"] = { ["$AccountWide"] = {} } } }';
const bundle = { format: 'SmartChatMsgEvents', version: 1, items: [{ eventName: 'Ad', guild: 'Alpha', settings: { runAt: 'ON_DEMAND' }, outputChannel: 'Guild', schedule: null, messages: [{ id: 'm', text: 'Hello Alpha', variant: 'ALL' }] }] };
const makeStore = (mysql, options = {}) => createDatabaseLibraryStore({ user: 'smartchatmsg', password: 'db-secret', mysql, ...options });
const status = async promise => { try { await promise; return 201; } catch (error) { return error.status; } };

test('enabled database store creates the SmartChatMsg database and schema, then runs the library lifecycle', async () => {
  const mysql = createFakeMysql();
  const store = makeStore(mysql);
  await store.ready();
  assert.equal(await store.check(), true);
  assert.match(mysql.state.bootstrapQueries[0], /^CREATE DATABASE IF NOT EXISTS `SmartChatMsg`/);
  assert.ok(mysql.state.databases.has(DEFAULT_DATABASE_NAME));
  const database = mysql.state.databases.get(DEFAULT_DATABASE_NAME);
  assert.ok(database.tables.has(LIBRARY_TABLE));
  for (const column of ['id', 'name', 'kind', 'content', 'bytes', 'created_at', 'updated_at', 'password_hash', 'password_salt']) {
    assert.match(database.schemaSql, new RegExp(`\`${column}\``));
  }
  assert.match(database.schemaSql, /\`name\` VARCHAR\(120\) NOT NULL/);
  assert.match(database.schemaSql, /PRIMARY KEY \(\`id\`\)/);
  assert.equal(mysql.state.connectionConfigs[0].database, undefined, 'bootstrap connection has no database selected');
  assert.equal(mysql.state.poolConfigs[0].database, 'SmartChatMsg');
  assert.equal(mysql.state.poolConfigs[0].connectionLimit, 10);

  const saved = await store.save('  Café / schedule  ', lua);
  assert.equal(saved.name, 'Café / schedule');
  assert.equal(saved.bytes, Buffer.byteLength(lua));
  assert.match(saved.id, /^[a-f0-9]{64}$/);
  assert.equal(saved.kind, 'configuration');
  assert.equal(saved.protected, false);
  assert.equal(saved.passwordHash, undefined);
  assert.equal(saved.passwordSalt, undefined);
  assert.deepEqual((await store.list()).map(file => file.name), ['Café / schedule']);
  assert.equal((await store.describe(saved.id)).name, 'Café / schedule');
  assert.deepEqual(await store.load(saved.id), Buffer.from(lua));
  await assert.rejects(() => store.save('CAFE\u0301 / SCHEDULE', lua), error => error.status === 409 && /choose a unique name/.test(error.message));

  const replacement = lua.replace('@example', '@updated');
  const updated = await store.save('CAFE\u0301 / SCHEDULE', replacement, { overwrite: true });
  assert.equal(updated.id, saved.id);
  assert.equal(updated.createdAt, saved.createdAt);
  assert.ok(updated.updatedAt);
  assert.deepEqual(await store.load(saved.id), Buffer.from(replacement));
  assert.equal((await store.list()).length, 1);
  await store.close();
});

test('database library persists rows across restarts and handles concurrent duplicate saves', async () => {
  const mysql = createFakeMysql();
  const first = makeStore(mysql);
  const saved = await first.save('My events', lua);
  await first.close();
  const second = makeStore(mysql);
  const listed = await second.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, saved.id);
  assert.deepEqual(await second.load(saved.id), Buffer.from(lua));
  await second.ready();
  const race = await Promise.allSettled([second.save('race', lua), second.save('RACE', lua)]);
  assert.deepEqual(race.map(result => result.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(race.find(result => result.status === 'rejected').reason.status, 409);
  assert.equal((await second.list()).length, 2);
  await second.close();
});

test('database library keeps password protection, exports readable, throttling and deletion rules', async () => {
  const mysql = createFakeMysql();
  let clock = 1_000_000;
  const store = makeStore(mysql, { now: () => clock });
  const secret = 'rainbow test password';
  const config = await store.save('Private config', lua, { password: secret });
  assert.equal(config.protected, true);
  const exported = await store.save('Shared export', JSON.stringify(bundle), { kind: 'export', password: 'export-secret' });
  assert.equal(exported.kind, 'export');
  assert.equal(exported.protected, true);
  const publicList = JSON.stringify(await store.list());
  assert.ok(!publicList.includes(secret));
  assert.ok(!publicList.includes('passwordHash'));
  assert.ok(!publicList.includes('passwordSalt'));

  await assert.rejects(() => store.load(config.id), error => error.status === 403 && /Password required/.test(error.message));
  await assert.rejects(() => store.load(config.id, { password: 'wrong' }), error => error.status === 403);
  assert.deepEqual(await store.load(config.id, { password: secret }), Buffer.from(lua));
  assert.deepEqual(await store.load(exported.id), Buffer.from(JSON.stringify(bundle)));
  for (let i = 0; i < 5; i++) assert.equal(await status(store.save('Private config', lua, { overwrite: true, password: 'wrong' + i })), 403);
  assert.equal(await status(store.save('Private config', lua, { overwrite: true, password: secret })), 429);
  clock += 31_000;
  assert.equal(await status(store.save('Private config', lua, { overwrite: true, password: secret })), 201);
  assert.equal(await status(store.remove(config.id, 'wrong')), 403);
  assert.equal((await store.remove(config.id, secret)).id, config.id);
  assert.equal(await status(store.remove(config.id, secret)), 404);
  assert.equal((await store.remove(exported.id, 'export-secret')).id, exported.id);
  assert.deepEqual(await store.list(), []);
  await store.close();
});

test('database library enforces quotas and validation before using the database', async () => {
  const mysql = createFakeMysql();
  const limited = makeStore(mysql, { maxFiles: 2, maxBytes: lua.length * 2 + 10 });
  const { id: one } = await limited.save('one', lua);
  await limited.save('two', lua);
  assert.equal(await status(limited.save('three', lua)), 507);
  assert.equal(await status(limited.save('two', lua, { overwrite: true })), 201);
  await limited.remove(one);
  assert.equal(await status(limited.save('three', lua)), 201, 'removing an entry frees its quota');
  assert.equal(await status(limited.save('four', lua)), 507);

  const mysql2 = createFakeMysql();
  const store = makeStore(mysql2);
  for (const value of ['oops', 'SmartChatMsgSavedVars = {}', 'SmartChatMsgSavedVars = os.execute("oops")', lua + '; print("oops")']) {
    assert.equal(await status(store.save('bad', value)), 400);
  }
  for (const name of ['', 'x\nname', 'a'.repeat(121)]) assert.equal(await status(store.save(name, lua)), 400);
  assert.equal(await status(store.save('too large', 'é'.repeat(10 * 1024 * 1024 + 1))), 413);
  assert.equal(await status(store.save('bad', lua, { overwrite: 'true' })), 400);
  assert.equal(await status(store.save('bad', lua, { kind: 'other' })), 400);
  assert.equal(await status(store.save('bad', lua, { password: 'x'.repeat(1025) })), 400);
  assert.equal(await status(store.save('invalid export', '{}', { kind: 'export' })), 400);
  assert.equal(mysql2.state.bootstrapQueries.length, 0, 'validation rejects before opening a connection');
});

test('database initialization failures surface and can be retried', async () => {
  const mysql = createFakeMysql({ failDatabaseCreate: true });
  const store = makeStore(mysql);
  await assert.rejects(() => store.ready(), /Database creation denied/);
  assert.equal(mysql.state.ended, 1, 'bootstrap connection was closed after failure');
  mysql.state.failDatabaseCreate = false;
  await store.ready();
  assert.ok(mysql.state.databases.has(DEFAULT_DATABASE_NAME));

  const tableFailure = createFakeMysql({ failTableCreate: true });
  const second = makeStore(tableFailure);
  await assert.rejects(() => second.ready(), /Table creation denied/);
  assert.equal(tableFailure.state.poolConfigs.length, 1);
  assert.equal(tableFailure.state.ended, 2, 'pool was closed after schema failure');
});

test('administrator database password reset replaces the hash without changing the payload', async () => {
  const mysql = createFakeMysql();
  const config = { host: 'db.example', port: 3307, user: 'smartchatmsg', password: 'db-secret', database: 'SmartChatMsg', connectionLimit: 3, mysql };
  const store = createDatabaseLibraryStore(config);
  const saved = await store.save('Example', lua, { password: 'old secret' });
  await store.close();
  const name = await resetDatabaseLibraryPassword(config, ' EXAMPLE ', 'new secret');
  assert.equal(name, 'Example');
  const reopened = createDatabaseLibraryStore(config);
  await assert.rejects(() => reopened.load(saved.id, { password: 'old secret' }), /Incorrect load password/);
  assert.deepEqual(await reopened.load(saved.id, { password: 'new secret' }), Buffer.from(lua));
  assert.equal((await reopened.describe(saved.id)).createdAt, saved.createdAt);
  await reopened.close();
  await assert.rejects(() => resetDatabaseLibraryPassword(config, 'missing', 'new secret'), error => error.code === 'ENOENT' && /not found/.test(error.message));
});

test('configuration toggle defaults off and validates database settings when enabled', () => {
  assert.equal(readConfig({}).databaseEnabled, false);
  assert.equal(readConfig({}).database.database, 'SmartChatMsg');
  assert.equal(readConfig({ MARIADB_DATABASE: 'guildsync' }).database.database, 'SmartChatMsg', 'the database name is fixed for GuildSync integration');
  assert.equal(readConfig({}).database.host, '127.0.0.1');
  assert.equal(readConfig({}).database.port, 3306);
  assert.equal(readConfig({}).database.connectionLimit, 10);
  for (const value of ['true', 'TRUE', '1', 'yes', 'on']) {
    const config = readConfig({ SMARTCHATMSG_DB_ENABLED: value, MARIADB_USER: 'smartchatmsg' });
    assert.equal(config.databaseEnabled, true);
  }
  for (const value of ['false', '0', 'no', 'off', '']) assert.equal(readConfig({ SMARTCHATMSG_DB_ENABLED: value }).databaseEnabled, false);
  assert.throws(() => readConfig({ SMARTCHATMSG_DB_ENABLED: 'maybe' }), /SMARTCHATMSG_DB_ENABLED/);
  assert.throws(() => readConfig({ SMARTCHATMSG_DB_ENABLED: 'true' }), /MARIADB_USER/);
  assert.throws(() => readConfig({ MARIADB_PORT: '70000' }), /MARIADB_PORT/);
  assert.throws(() => readConfig({ MARIADB_CONNECTION_LIMIT: '0' }), /MARIADB_CONNECTION_LIMIT/);
  const config = readConfig({ SMARTCHATMSG_DB_ENABLED: 'true', MARIADB_HOST: 'db.local', MARIADB_PORT: '3307', MARIADB_USER: 'scm', MARIADB_PASSWORD: 'pw', MARIADB_CONNECTION_LIMIT: '4' });
  assert.deepEqual(config.database, { host: 'db.local', port: 3307, user: 'scm', password: 'pw', database: 'SmartChatMsg', connectionLimit: 4 });
});

test('the library HTTP API uses the database backend when the toggle is enabled', async () => {
  const mysql = createFakeMysql();
  const server = createServer({
    databaseEnabled: true,
    database: { host: 'db.local', port: 3307, user: 'smartchatmsg', password: 'db-secret', database: 'SmartChatMsg', connectionLimit: 4 },
    mysql,
  });
  await server.ready;
  assert.match(mysql.state.bootstrapQueries[0], /^CREATE DATABASE IF NOT EXISTS `SmartChatMsg`/);
  assert.equal(mysql.state.poolConfigs.length, 1);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = `http://127.0.0.1:${server.address().port}`;
  const post = (body) => fetch(root + '/api/library', { method: 'POST', headers: { origin: root, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    assert.ok(mysql.state.databases.has('SmartChatMsg'));
    const created = await post({ name: 'Saved to database', lua });
    assert.equal(created.status, 201);
    const { file } = await created.json();
    assert.equal(file.name, 'Saved to database');
    assert.equal(file.protected, false);
    const files = (await (await fetch(root + '/api/library')).json()).files;
    assert.deepEqual(files.map(entry => entry.name), ['Saved to database']);
    assert.equal(await (await fetch(root + '/api/library/' + file.id)).text(), lua);
    const statusResponse = await fetch(root + '/api/integration/status');
    assert.equal(statusResponse.status, 200);
    assert.deepEqual(await statusResponse.json(), { database: { enabled: true, ready: true, name: 'SmartChatMsg', table: LIBRARY_TABLE } });
    const wrongMethod = await fetch(root + '/api/integration/status', { method: 'POST' });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get('allow'), 'GET, HEAD');
    const removed = await fetch(root + '/api/library/' + file.id, { method: 'DELETE', headers: { origin: root, 'content-type': 'application/json' }, body: JSON.stringify({ password: '' }) });
    assert.equal(removed.status, 200);
    assert.deepEqual(await (await fetch(root + '/api/library')).json(), { files: [] });
    mysql.state.databases.get('SmartChatMsg').tables.delete(LIBRARY_TABLE);
    const missingTable = await fetch(root + '/api/integration/status');
    assert.equal(missingTable.status, 200);
    assert.deepEqual(await missingTable.json(), { database: { enabled: true, ready: false, name: 'SmartChatMsg', table: LIBRARY_TABLE } });
    for (const config of mysql.state.connectionConfigs) assert.equal(config.host, 'db.local');
    for (const config of mysql.state.poolConfigs) {
      assert.equal(config.host, 'db.local');
      assert.equal(config.port, 3307);
      assert.equal(config.database, 'SmartChatMsg');
      assert.equal(config.connectionLimit, 4);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('the integration status endpoint reports file storage when the database toggle is off', async () => {
  const server = createServer();
  await server.ready;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(root + '/api/integration/status');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { database: { enabled: false, ready: false, name: 'SmartChatMsg', table: LIBRARY_TABLE } });
    const head = await fetch(root + '/api/integration/status', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
