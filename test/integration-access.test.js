import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, readConfig } from '../src/server.js';
import { createDatabaseLibraryStore, MESSAGES_TABLE } from '../src/database-library-store.js';
import { createFakeMysql } from './helpers/fake-mysql.js';

// Synthetic test credential, never a deployed secret.
const token = 'test-only-service-credential-0123456789';
const guildId = '900719925474099312345';
const auth = { authorization: `Bearer ${token}` };
const payload = { expectedRevision:'0', publicationId:'access-test', guildName: 'Alpha', commands: [{ id: 'c', name: 'hello', messages: [{ id: 'm', text: 'Hello guild' }] }] };

async function serve(t, options = {}) {
  const mysql = createFakeMysql();
  const server = createServer({ databaseEnabled: true, database: { user: 'test' }, mysql,
    integration: { enabled: true, token, guildIds: [guildId, '222'] }, ...options });
  await server.ready;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const root = `http://127.0.0.1:${server.address().port}`;
  const request = (id = guildId, options = {}) => fetch(`${root}/api/integration/commands?guildId=${encodeURIComponent(id)}`, options);
  const put = (id = guildId, headers = auth) => request(id, { method: 'PUT', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(payload) });
  return { mysql, root, request, put };
}

test('integration config is independently off by default and rejects incomplete enabled credentials without exposing them', () => {
  assert.equal(readConfig({}).integration.enabled, false);
  const base = { SMARTCHATMSG_INTEGRATION_ENABLED: 'true', SMARTCHATMSG_INTEGRATION_TOKEN: token, SMARTCHATMSG_INTEGRATION_GUILD_IDS: `${guildId},222` };
  const config = readConfig(base);
  assert.deepEqual(config.integration.guildIds, [guildId, '222']);
  for (const changes of [
    { SMARTCHATMSG_INTEGRATION_TOKEN: '' }, { SMARTCHATMSG_INTEGRATION_TOKEN: 'short' },
    { SMARTCHATMSG_INTEGRATION_TOKEN: token + '\n' },
    { SMARTCHATMSG_INTEGRATION_GUILD_IDS: '' }, { SMARTCHATMSG_INTEGRATION_GUILD_IDS: '*' },
    { SMARTCHATMSG_INTEGRATION_GUILD_IDS: 'Alpha' }, { SMARTCHATMSG_INTEGRATION_GUILD_IDS: '00123' },
  ]) assert.throws(() => readConfig({ ...base, ...changes }), error => !error.message.includes(token));
});

test('GET, HEAD and PUT require a bearer credential even with a matching browser Origin', async t => {
  const { mysql, root, request, put } = await serve(t);
  const before = mysql.state.poolQueries.length;
  for (const method of ['GET', 'HEAD', 'PUT']) {
    const response = await request(guildId, { method, headers: { origin: root } });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('x-smartchatmsg-publication-version'),null);
    assert.match(response.headers.get('www-authenticate'), /^Bearer/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal((await put(guildId, { authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await request(guildId, { headers: { authorization: token } })).status, 401);
  assert.equal((await request(guildId, { headers: { authorization: `Basic ${token}` } })).status, 401);
  assert.equal((await fetch(`${root}/api/integration/commands?guildId=${guildId}&token=${token}`)).status, 401);
  assert.equal(mysql.state.poolQueries.length, before, 'rejected requests never reach the database');
});

test('authorized service reads and writes without Origin and preserves large ESO IDs as strings', async t => {
  const { request, put } = await serve(t);
  const response = await put();
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(saved.guild.guildId, guildId);
  assert.equal(typeof saved.guild.guildId, 'string');
  assert.deepEqual(await (await request(guildId, { headers: auth })).json(), {guild:saved.guild});
  const head = await request(guildId, { method: 'HEAD', headers: auth });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('x-smartchatmsg-publication-version'),'1');
  assert.equal(await head.text(), '');
  const empty=await request('222', { headers: auth });
  assert.equal(empty.status,404);assert.equal(empty.headers.get('x-smartchatmsg-publication-version'),'1');
  const denied=await request('999',{headers:auth});assert.equal(denied.status,403);assert.equal(denied.headers.get('x-smartchatmsg-publication-version'),null);
  assert.equal((await request(guildId, { headers: { authorization: `bEaReR ${token}` } })).status, 200);
});

test('wrong-guild and malformed or repeated IDs are rejected before any database operation', async t => {
  const { mysql, root, request, put } = await serve(t);
  const before = mysql.state.poolQueries.length;
  for (const method of ['GET', 'HEAD']) assert.equal((await request('999', { method, headers: auth })).status, 403);
  assert.equal((await put('999')).status, 403);
  for (const id of ['', '0', '00123', '-123', '+123', '1e3', 'Alpha', '123.0', ' 123 ', '1'.repeat(33)]) {
    assert.equal((await request(id, { headers: auth })).status, 400, id);
  }
  assert.equal((await fetch(`${root}/api/integration/commands?guildId=${guildId}&guildId=222`, { headers: auth })).status, 400);
  assert.equal(mysql.state.poolQueries.length, before);
});

test('a configured credential grants nothing until the independent integration toggle is enabled', async t => {
  const { mysql, root, request, put } = await serve(t, { integration: { enabled: false, token, guildIds: [guildId] } });
  const before = mysql.state.poolQueries.length;
  assert.equal((await request(guildId, { headers: auth })).status, 503);
  assert.equal((await put()).status, 503);
  assert.equal(mysql.state.poolQueries.length, before);
  const status = await (await fetch(root + '/api/integration/status')).json();
  assert.equal(status.database.ready, true, 'the independent library database remains available');
});

test('authorized requests return safe unavailability errors when the database is off or loses its schema', async t => {
  const off = await serve(t, { databaseEnabled: false });
  assert.equal((await off.request(guildId, { headers: auth })).status, 503);
  assert.equal((await off.put()).status, 503);
  assert.equal((await off.request(guildId, { method: 'PUT', headers: auth, body: '{' })).status, 503,
    'database-disabled requests must be rejected before content-type/body processing');
  const on = await serve(t);
  assert.equal((await on.put()).status, 200);
  on.mysql.state.databases.get('SmartChatMsg').tables.delete(MESSAGES_TABLE);
  for (const response of [await on.request(guildId, { headers: auth }), await on.put()]) {
    assert.equal(response.status, 503);
    const body = await response.text();
    assert.ok(!body.includes(token));
    assert.ok(!body.includes('SELECT') && !body.includes('password'));
  }
});

test('integration settings and credentials do not appear in static assets or readiness responses', async t => {
  const { root } = await serve(t);
  for (const path of ['/', '/app.js', '/api/integration/status']) {
    const response = await fetch(root + path);
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.ok(!body.includes(token));
    assert.ok(!body.includes(guildId));
  }
  assert.equal((await fetch(root + '/.env')).status, 404);
});

test('the store validates numeric ESO IDs without coercing numbers or trimming an ambiguous identity', async () => {
  const mysql = createFakeMysql();
  const store = createDatabaseLibraryStore({ user: 'test', mysql });
  for (const id of [123, null, '', '0', '00123', ' 123', '1e3', '-1', 'Alpha', '1'.repeat(33)]) {
    await assert.rejects(() => store.guildData(id), error => error.status === 400);
    await assert.rejects(() => store.upsertGuildCommands(id, payload), error => error.status === 400);
  }
  assert.equal(mysql.state.databases.size, 0);
  await store.close();
});


test('authorized HEAD exposes only guild revision metadata without loading command or message rows', async t => {
  const {mysql, request, put} = await serve(t);
  await put();
  const before=mysql.state.poolQueries.length;
  const head=await request(guildId,{method:'HEAD',headers:auth});
  assert.equal(head.status,200);
  assert.equal(head.headers.get('x-smartchatmsg-guild-id'),guildId);
  assert.equal(head.headers.get('x-smartchatmsg-revision'),'1');
  assert.equal(await head.text(),'');
  const queries=mysql.state.poolQueries.slice(before);
  assert.equal(queries.length,1);
  assert.match(queries[0].sql,/SELECT guild_id, revision FROM/);
  const absent=await request('222',{method:'HEAD',headers:auth});
  assert.equal(absent.status,404);
  assert.equal(absent.headers.get('x-smartchatmsg-revision'),'0');
  for(const options of [{method:'HEAD'},{method:'HEAD',headers:{authorization:'Bearer wrong'}}]) {
    const denied=await request(guildId,options);
    assert.equal(denied.headers.get('x-smartchatmsg-revision'),null);
  }
});


test('revision HEAD withholds metadata on wrong guild, disabled integration and failed guild query',async t=>{
 const on=await serve(t);await on.put();
 let response=await on.request('999',{method:'HEAD',headers:auth});assert.equal(response.status,403);assert.equal(response.headers.get('x-smartchatmsg-revision'),null);
 const off=await serve(t,{integration:{enabled:false,token,guildIds:[guildId]}});
 response=await off.request(guildId,{method:'HEAD',headers:auth});assert.equal(response.status,503);assert.equal(response.headers.get('x-smartchatmsg-revision'),null);
 on.mysql.state.databases.get('SmartChatMsg').tables.delete('smartchatmsg_guilds');
 response=await on.request(guildId,{method:'HEAD',headers:auth});assert.equal(response.status,503);assert.equal(response.headers.get('x-smartchatmsg-revision'),null);
});
