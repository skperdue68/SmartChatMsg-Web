import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDatabaseLibraryStore,
  GUILDS_TABLE,
  COMMANDS_TABLE,
  MESSAGES_TABLE,
  GUILDSYNC_TABLES,
  SCHEMA_SQL_STATEMENTS,
} from '../src/database-library-store.js';
import { createServer } from '../src/server.js';
import { createFakeMysql } from './helpers/fake-mysql.js';

const lua = 'SmartChatMsgSavedVars = { Default = { ["@example"] = { ["$AccountWide"] = {} } } }';
const makeStore = (mysql, options = {}) => {
  const store = createDatabaseLibraryStore({ user:'smartchatmsg', password:'db-secret', mysql, ...options });
  const publish = store.upsertGuildCommands.bind(store), revisions = new Map(); let sequence = 0;
  store.upsertGuildCommands = async (guildId, payload) => {
    const result = await publish(guildId, {expectedRevision:revisions.get(guildId) || '0', publicationId:`fixture-${++sequence}`, ...payload});
    revisions.set(guildId,result.guild.revision);
    return result.guild;
  };
  return store;
};

function payload() {
  return {
    guildName: 'Alpha',
    commands: [
      {
        id: 'cmd-tours',
        name: 'tours',
        displayName: 'Tuesday Tours',
        outputChannel: 'Officer',
        runAt: 'ON_DEMAND',
        settings: { reminderMinutes: 60, shareGuildOfficerCooldowns: false },
        messages: [
          { id: 'msg-two', name: 'Second', text: 'Second Alpha', displayOrder: 1, variant: 'ALL' },
          { id: 'msg-one', name: 'Greeting', text: 'Hello Alpha', displayOrder: 2 },
        ],
      },
      {
        id: 'cmd-sched',
        name: 'sched',
        displayName: 'Scheduled Event',
        runAt: 'SCHEDULED',
        schedule: {
          timelineVersion: 1,
          mode: 'EVENT',
          eventDate: '2026-12-20',
          eventTime: '08:00 PM',
          timeZone: 'ET',
          recurrence: 'WEEKLY',
          reminders: { 1: { id:'period-one', label:'Announcement', start:{kind:'OFFSET',minutes:-60}, finish:{kind:'OFFSET',minutes:0}, once:false, lateMinutes:5, intervalMinutes:60, timeSensitive:false, messageIds:{1:'msg-three'} } },
        },
        messages: [{ id: 'msg-three', name: 'Reminder', text: 'Alpha reminder', displayOrder: 1, variant: 'REGULAR' }],
      },
    ],
  };
}

test('database creates guild command tables without extracting per-account data from saved configurations', async () => {
  const mysql = createFakeMysql();
  const store = makeStore(mysql);
  const saved = await store.save('Guild config', lua);
  const database = mysql.state.databases.get('SmartChatMsg');
  for (const table of GUILDSYNC_TABLES) assert.ok(database.tables.has(table), `${table} was created`);
  assert.equal(SCHEMA_SQL_STATEMENTS.length, 7);
  assert.match(database.schemas.get(GUILDS_TABLE), /`guild_id` VARCHAR\(191\) NOT NULL/);
  assert.match(database.schemas.get(COMMANDS_TABLE), /`command_name` VARCHAR\(500\) NOT NULL/);
  assert.match(database.schemas.get(COMMANDS_TABLE), /UNIQUE KEY `smartchatmsg_commands_key` \(`command_key`\)/);
  assert.match(database.schemas.get(MESSAGES_TABLE), /`text` LONGTEXT NOT NULL/);
  assert.equal(await store.check(), true);
  assert.equal(database.tables.get(GUILDS_TABLE).size, 0);
  assert.equal(database.tables.get(COMMANDS_TABLE).size, 0);
  assert.equal(database.tables.get(MESSAGES_TABLE).size, 0);
  assert.equal((await store.list()).length, 1);
  assert.equal((await store.list())[0].id, saved.id);
  assert.equal(await store.guildData('123'), null);
  await store.close();
});

test('guild commands upsert updates records, replaces only sent message lists and keeps guilds separate', async () => {
  const mysql = createFakeMysql();
  let clock = Date.parse('2026-12-16T00:00:00Z');
  const store = makeStore(mysql, { now: () => clock += 1000 });
  const created = await store.upsertGuildCommands('1234567890', payload());
  assert.equal(created.guildId, '1234567890');
  assert.equal(created.guildName, 'Alpha');
  assert.match(created.updatedAt, /^2026-12-16T00:00:01/);
  assert.deepEqual(created.commands.map(command => command.id), ['cmd-tours', 'cmd-sched']);
  const tours = created.commands[0];
  assert.deepEqual({
    id: tours.id,
    name: tours.name,
    displayName: tours.displayName,
    outputChannel: tours.outputChannel,
    runAt: tours.runAt,
    settings: tours.settings,
    schedule: tours.schedule,
  }, {
    id: 'cmd-tours',
    name: 'tours',
    displayName: 'Tuesday Tours',
    outputChannel: 'Officer',
    runAt: 'ON_DEMAND',
    settings: { reminderMinutes: 60, shareGuildOfficerCooldowns: false },
    schedule: null,
  });
  assert.deepEqual(tours.messages, [
    { id: 'msg-two', name: 'Second', text: 'Second Alpha', displayOrder: 1, variant: 'ALL' },
    { id: 'msg-one', name: 'Greeting', text: 'Hello Alpha', displayOrder: 2, variant: null },
  ]);
  assert.equal(Object.hasOwn(tours, 'usage'), false);
  assert.equal(Object.hasOwn(tours.messages[0], 'usage'), false);
  const sched = created.commands[1];
  assert.equal(sched.schedule.reminders['1'].id, 'period-one');
  assert.equal(sched.messages[0].variant, 'REGULAR');
  assert.deepEqual(await store.guildData('1234567890'), created);

  const updated = await store.upsertGuildCommands('1234567890', {
    commands: [
      { id: 'cmd-tours', name: 'tours', displayName: 'Tours Updated' },
      { id: 'cmd-new', name: 'new', messages: [{ id: 'm-new', text: 'New message' }] },
    ],
  });
  assert.equal(updated.guildName, 'Alpha', 'omitted guild name is preserved');
  assert.deepEqual(updated.commands.map(command => command.id), ['cmd-tours', 'cmd-sched', 'cmd-new']);
  const updatedTours = updated.commands[0];
  assert.equal(updatedTours.displayName, 'Tours Updated');
  assert.equal(updatedTours.name, 'tours');
  assert.equal(updatedTours.messages.length, 2, 'omitted messages preserve the existing list');
  const added = updated.commands[2];
  assert.equal(added.name, 'new');
  assert.deepEqual(added.messages, [{ id: 'm-new', name: null, text: 'New message', displayOrder: null, variant: null }]);

  const cleared = await store.upsertGuildCommands('1234567890', {
    commands: [{ id: 'cmd-new', name: 'new', messages: [] }],
  });
  assert.deepEqual(cleared.commands.find(command => command.id === 'cmd-new').messages, []);
  assert.equal(cleared.commands.find(command => command.id === 'cmd-tours').messages.length, 2);

  const other = await store.upsertGuildCommands('999', {
    commands: [{ id: 'cmd-tours', name: 'other', messages: [{ id: 'msg-one', text: 'Other guild' }] }],
  });
  assert.equal(other.guildName, null);
  assert.equal(other.commands.length, 1);
  assert.equal(other.commands[0].messages[0].text, 'Other guild');
  assert.equal((await store.guildData('1234567890')).commands.length, 3, 'other guild upserts do not touch this guild');
  await store.close();
});

test('guild upsert validates guild ids and command/message payloads before writing', async () => {
  const mysql = createFakeMysql();
  const store = makeStore(mysql);
  await assert.rejects(() => store.upsertGuildCommands('', { commands: [] }), error => error.status === 400 && /guildId/.test(error.message));
  await assert.rejects(() => store.upsertGuildCommands('x'.repeat(192), { commands: [] }), error => error.status === 400);
  await assert.rejects(() => store.upsertGuildCommands('1', { commands: 'bad' }), error => error.status === 400 && /commands array/.test(error.message));
  await assert.rejects(() => store.upsertGuildCommands('1', { commands: [{ id: 'no-name' }] }), error => error.status === 400 && /Command name/.test(error.message));
  await assert.rejects(() => store.upsertGuildCommands('1', { commands: [{ id: 'a', name: 'a' }, { id: 'a', name: 'b' }] }), error => error.status === 400 && /Duplicate command/.test(error.message));
  await assert.rejects(() => store.upsertGuildCommands('1', { commands: [{ id: 'a', name: 'a', messages: [{ id: 'm', text: 'x' }, { id: 'm', text: 'y' }] }] }), error => error.status === 400 && /Duplicate message/.test(error.message));
  await assert.rejects(() => store.upsertGuildCommands('1', { commands: [{ id: 'a', name: 'a', settings: [] }] }), error => error.status === 400 && /settings/.test(error.message));
  await assert.rejects(() => store.upsertGuildCommands('1', { commands: [{ id: 'a', name: 'a', messages: [{ id: 'm', text: 'x', displayOrder: 0 }] }] }), error => error.status === 400 && /displayOrder/.test(error.message));
  assert.equal(mysql.state.databases.has('SmartChatMsg'), false, 'validation rejects before opening a connection');
});

test('the guild command HTTP API reads and upserts by guildId with filters and safe errors', async () => {
  const mysql = createFakeMysql();
  const token = 'test-only-service-credential-0123456789';
  const auth = {authorization: `Bearer ${token}`};
  const request = (url, options = {}) => fetch(url, {...options, headers: {...auth, ...options.headers}});
  const server = createServer({
    databaseEnabled: true,
    integration: {enabled:true, token, guildIds:['111','222']},
    database: { host: 'db.local', port: 3307, user: 'smartchatmsg', password: 'db-secret', database: 'SmartChatMsg', connectionLimit: 4 },
    mysql,
  });
  await server.ready;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = `http://127.0.0.1:${server.address().port}`;
  const revisions = new Map(); let sequence = 0;
  const put = async (guildId, body, headers = {}) => {
    const response = await request(`${root}/api/integration/commands${guildId === undefined ? '' : '?guildId=' + encodeURIComponent(guildId)}`, {
    method: 'PUT',
    headers: { origin: root, 'content-type': 'application/json', ...headers },
    body: JSON.stringify({expectedRevision:revisions.get(guildId) || '0', publicationId:`http-${++sequence}`, ...body}),
  });
    if(response.ok)revisions.set(guildId,(await response.clone().json()).guild.revision);
    return response;
  };
  try {
    const created = await put('111', payload());
    assert.equal(created.status, 200);
    const createdBody = await created.json();
    assert.equal(createdBody.guild.guildId, '111');
    assert.equal(createdBody.guild.commands.length, 2);
    const read = await request(root + '/api/integration/commands?guildId=111');
    assert.equal(read.status, 200);
    assert.equal(read.headers.get('x-smartchatmsg-publication-version'),'1');
    assert.deepEqual(await read.json(), {guild:createdBody.guild});
    const head = await request(root + '/api/integration/commands?guildId=111', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('x-smartchatmsg-publication-version'),'1');
    assert.equal(await head.text(), '');

    assert.equal((await request(root + '/api/integration/commands?guildId=222')).status, 404);
    assert.equal((await request(root + '/api/integration/commands')).status, 400);
    assert.equal((await put(undefined, { commands: [] })).status, 400);
    const wrongMethod = await request(root + '/api/integration/commands?guildId=111', { method: 'POST' });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get('allow'), 'GET, HEAD, PUT');
    assert.equal((await put('111', { commands: [] }, { authorization: '' })).status, 401);
    assert.equal((await put('111', { commands: [] }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await put('111', { commands: [] }, { 'content-type': 'text/plain' })).status, 415);
    const invalidJson = await request(root + '/api/integration/commands?guildId=111', {
      method: 'PUT', headers: { origin: root, 'content-type': 'application/json' }, body: '{',
    });
    assert.equal(invalidJson.status, 400);
    assert.equal((await put('111', { commands: [{ id: 'cmd-tours', name: 'tours', settings: [] }] })).status, 400);
    assert.equal((await put('111', { commands: [{ id: 'cmd-tours' }] })).status, 400);

    const upserted = await put('111', { commands: [{ id: 'cmd-tours', name: 'tours', displayName: 'Updated again', messages: [] }] });
    assert.equal(upserted.status, 200);
    const updatedBody = await upserted.json();
    assert.equal(updatedBody.guild.guildName, 'Alpha');
    assert.equal(updatedBody.guild.commands.find(command => command.id === 'cmd-tours').displayName, 'Updated again');
    assert.deepEqual(updatedBody.guild.commands.find(command => command.id === 'cmd-tours').messages, []);
    assert.equal(updatedBody.guild.commands.find(command => command.id === 'cmd-sched').messages.length, 1);

    const database = mysql.state.databases.get('SmartChatMsg');
    database.tables.delete(MESSAGES_TABLE);
    const missing = await request(root + '/api/integration/commands?guildId=111');
    assert.equal(missing.status, 503);
    assert.deepEqual(await missing.json(), { error: 'GuildSync data is not available.' });
    assert.equal((await put('111', { commands: [] })).status, 503);
    assert.equal((await (await request(root + '/api/integration/status')).json()).database.ready, false);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('the guild command HTTP API is unavailable in file storage mode', async () => {
  const token = 'test-only-service-credential-0123456789';
  const auth = {authorization: `Bearer ${token}`};
  const request = (url, options = {}) => fetch(url, {...options, headers: {...auth, ...options.headers}});
  const server = createServer({integration:{enabled:true,token,guildIds:['111']}});
  await server.ready;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = `http://127.0.0.1:${server.address().port}`;
  try {
    const read = await request(root + '/api/integration/commands?guildId=111');
    assert.equal(read.status, 503);
    assert.deepEqual(await read.json(), { error: 'The database backend is not enabled.' });
    const write = await request(root + '/api/integration/commands?guildId=111', {
      method: 'PUT', headers: { origin: root, 'content-type': 'application/json' }, body: JSON.stringify({ commands: [] }),
    });
    assert.equal(write.status, 503);
    assert.deepEqual(await write.json(), { error: 'The database backend is not enabled.' });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
