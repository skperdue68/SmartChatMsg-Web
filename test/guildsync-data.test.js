import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDatabaseLibraryStore,
  ACCOUNTS_TABLE,
  GUILDS_TABLE,
  COMMANDS_TABLE,
  MESSAGES_TABLE,
  GUILDSYNC_TABLES,
  LIBRARY_TABLE,
  SCHEMA_SQL_STATEMENTS,
} from '../src/database-library-store.js';
import { createServer } from '../src/server.js';
import { setLuaValue, writeSavedVariables } from '../src/lua-data.js';
import { createFakeMysql } from './helpers/fake-mysql.js';

const seq = items => {
  const table = {};
  items.forEach((item, index) => setLuaValue(table, index + 1, item));
  return table;
};

function savedVariables({ messageText = 'Hello Alpha', useCount = 3 } = {}) {
  const alphaSettings = {
    runAt: 'ON_DEMAND',
    reminderMinutes: 60,
    reminderRetryMinutes: 15,
    autoPopulateOnZone: false,
    autoPopulateCooldownMinutes: 90,
    openStatusPanelOnRun: true,
    populateSound: 'DUEL_START',
    shareGuildOfficerCooldowns: false,
    condensedDateTime: false,
    lastUsedAt: 1700000100,
    lastUsedGuildIndex: 1,
    lastUsedParamText: 'tours now',
    lastAutoPopulateSentAtByZone: { stonefalls: 1700000000 },
    observedChatCooldowns: { peer: { at: 1700000050 } },
    disabledMessageIds: { 'msg-two': true },
  };
  const schedule = {
    timelineVersion: 1,
    mode: 'EVENT',
    eventDate: '2026-12-20',
    eventTime: '08:00 PM',
    timeZone: 'ET',
    recurrence: 'WEEKLY',
    enabled: true,
    paused: false,
    reminders: seq([{
      id: 'period-one',
      label: 'Before',
      start: { kind: 'OFFSET', minutes: -60 },
      finish: { kind: 'OFFSET', minutes: 0 },
      once: false,
      timeSensitive: false,
      intervalMinutes: 15,
      lateMinutes: 5,
      messageIds: seq(['msg-three']),
    }]),
    messageVariants: { 'msg-three': 'REGULAR' },
    timelineUsage: { '1700000000:period-one': { lastSentAt: 1700000300 } },
    availabilityUsage: { 'period-one:2026-12-20': { count: 2, lastAt: 1700000300 } },
  };
  const fixture = {
    commands: seq([
      { id: 'cmd-tours', name: 'tours', displayName: 'Tuesday Tours' },
      { id: 'cmd-sched', name: 'sched', displayName: 'Scheduled Event' },
    ]),
    messages: seq([
      {
        id: 'msg-one', commandId: 'cmd-tours', guildName: 'Alpha', guildIndex: 1,
        text: messageText, name: 'Greeting', displayOrder: 2,
        useCount, lastUsedAt: 1700000100, lastUsedParamText: 'alpha params',
      },
      {
        id: 'msg-two', commandId: 'cmd-tours', guildName: 'Alpha', guildIndex: 1,
        text: 'Second Alpha', displayOrder: 1, locked: true, useCount: 1, lastUsedAt: 1700000050,
      },
      {
        id: 'msg-three', commandId: 'cmd-sched', guildName: 'Alpha', guildIndex: 1,
        text: 'Alpha reminder', useCount: 4, lastUsedAt: 1700000300,
      },
      { id: 'msg-beta', commandId: 'cmd-tours', guildName: 'Beta', guildIndex: 2, text: 'Hello Beta', useCount: 0 },
    ]),
    guildRoster: seq([{ guildName: 'Alpha', guildIndex: 1 }, { guildName: 'Beta', guildIndex: 2 }]),
    guildRosterUpdatedAt: 123,
    schedulingTimeZone: 'ET',
    defaultGuildIndex: 1,
    revertChatSeconds: 60,
    scheduledSendingEnabled: true,
    guildSchedulingTimeZones: { beta: 'PT' },
    commandGuildSettings: {
      'cmd-tours': {
        alpha: alphaSettings,
        beta: { runAt: 'STARTUP', openStatusPanelOnRun: false },
      },
      'cmd-sched': { alpha: { runAt: 'SCHEDULED', schedule } },
    },
    chatChannels: { 'cmd-tours': { alpha: 'Officer' } },
  };
  const second = {
    commands: seq([{ id: 'cmd-other', name: 'other', displayName: 'Other' }]),
    messages: seq([{ id: 'msg-other', commandId: 'cmd-other', guildName: 'Gamma', guildIndex: 3, text: 'Other gamma', useCount: 0 }]),
    guildRoster: seq([{ guildName: 'Gamma', guildIndex: 3 }]),
    guildRosterUpdatedAt: 123,
    schedulingTimeZone: 'ET',
    commandGuildSettings: { 'cmd-other': { gamma: { runAt: 'ON_DEMAND' } } },
  };
  return writeSavedVariables({ Default: { '@fixture': { $AccountWide: fixture }, '@second': { $AccountWide: second } } });
}

const makeStore = (mysql, options = {}) => createDatabaseLibraryStore({ user: 'smartchatmsg', password: 'db-secret', mysql, ...options });

test('database creates the GuildSync tables and normalizes each account and guild when a configuration is saved', async () => {
  const mysql = createFakeMysql();
  const store = makeStore(mysql);
  const saved = await store.save('Guild config', savedVariables());
  const database = mysql.state.databases.get('SmartChatMsg');
  for (const table of GUILDSYNC_TABLES) assert.ok(database.tables.has(table), `${table} was created`);
  assert.equal(SCHEMA_SQL_STATEMENTS.length, 5);
  assert.match(database.schemas.get(ACCOUNTS_TABLE), /`account_name` VARCHAR\(500\) NOT NULL/);
  assert.match(database.schemas.get(GUILDS_TABLE), /`guild_key` VARCHAR\(500\) NOT NULL/);
  assert.match(database.schemas.get(COMMANDS_TABLE), /`schedule_json` LONGTEXT NULL/);
  assert.match(database.schemas.get(MESSAGES_TABLE), /`use_count` BIGINT UNSIGNED NOT NULL/);
  assert.equal(database.tables.get(ACCOUNTS_TABLE).size, 2);
  assert.equal(database.tables.get(GUILDS_TABLE).size, 3);
  assert.equal(database.tables.get(COMMANDS_TABLE).size, 4);
  assert.equal(database.tables.get(MESSAGES_TABLE).size, 5);

  const result = await store.guildSyncData();
  assert.deepEqual(result.accounts.map(account => account.account), ['@fixture', '@second']);
  const fixture = result.accounts[0];
  assert.deepEqual(fixture.source, { libraryId: saved.id, name: 'Guild config', updatedAt: fixture.source.updatedAt });
  assert.deepEqual(fixture.settings, {
    defaultGuildIndex: 1,
    revertChatSeconds: 60,
    schedulingTimeZone: 'ET',
    scheduledSendingEnabled: true,
  });
  assert.deepEqual(fixture.guilds.map(guild => ({ key: guild.key, name: guild.name, guildIndex: guild.guildIndex, timeZone: guild.timeZone })), [
    { key: 'alpha', name: 'Alpha', guildIndex: 1, timeZone: 'ET' },
    { key: 'beta', name: 'Beta', guildIndex: 2, timeZone: 'PT' },
  ]);

  const alpha = fixture.guilds[0];
  assert.deepEqual(alpha.commands.map(command => command.id), ['cmd-sched', 'cmd-tours']);
  const tours = alpha.commands.find(command => command.id === 'cmd-tours');
  assert.equal(tours.name, 'tours');
  assert.equal(tours.displayName, 'Tuesday Tours');
  assert.equal(tours.outputChannel, 'Officer');
  assert.equal(tours.runAt, 'ON_DEMAND');
  assert.equal(tours.enabled, true);
  assert.equal(tours.paused, false);
  assert.equal(tours.schedule, null);
  assert.deepEqual(tours.settings, {
    reminderMinutes: 60,
    reminderRetryMinutes: 15,
    autoPopulateOnZone: false,
    autoPopulateCooldownMinutes: 90,
    openStatusPanelOnRun: true,
    populateSound: 'DUEL_START',
    shareGuildOfficerCooldowns: false,
    condensedDateTime: false,
  });
  assert.deepEqual(tours.usage, {
    lastUsedAt: 1700000100,
    lastUsedGuildIndex: 1,
    lastUsedParamText: 'tours now',
    lastAutoPopulateSentAtByZone: { stonefalls: 1700000000 },
    observedChatCooldowns: { peer: { at: 1700000050 } },
  });
  assert.deepEqual(tours.messages.map(message => ({
    id: message.id,
    displayName: message.displayName,
    displayOrder: message.displayOrder,
    locked: message.locked,
    enabled: message.enabled,
  })), [
    { id: 'msg-two', displayName: 'Message 1', displayOrder: 1, locked: true, enabled: false },
    { id: 'msg-one', displayName: 'Greeting', displayOrder: 2, locked: false, enabled: true },
  ]);
  assert.deepEqual(tours.messages[1].usage, {
    used: true,
    useCount: 3,
    lastUsedAt: 1700000100,
    lastUsedParamText: 'alpha params',
  });

  const sched = alpha.commands.find(command => command.id === 'cmd-sched');
  assert.equal(sched.runAt, 'SCHEDULED');
  assert.equal(sched.enabled, true);
  assert.equal(sched.paused, false);
  assert.equal(sched.scheduleMode, 'EVENT');
  assert.equal(sched.scheduleEventDate, '2026-12-20');
  assert.equal(sched.scheduleRecurrence, 'WEEKLY');
  assert.equal(sched.scheduleSpecialPattern, null);
  assert.equal(sched.schedule.reminders['1'].messageIds['1'], 'msg-three');
  assert.deepEqual(sched.schedule.timelineUsage, { '1700000000:period-one': { lastSentAt: 1700000300 } });
  assert.deepEqual(sched.schedule.availabilityUsage, { 'period-one:2026-12-20': { count: 2, lastAt: 1700000300 } });
  assert.equal(sched.messages[0].id, 'msg-three');
  assert.equal(sched.messages[0].variant, 'REGULAR');
  assert.equal(sched.messages[0].inSchedule, true);
  assert.equal(sched.messages[0].displayName, 'Message 1');

  const betaTours = fixture.guilds[1].commands.find(command => command.id === 'cmd-tours');
  assert.equal(betaTours.outputChannel, 'Guild');
  assert.equal(betaTours.runAt, 'STARTUP');
  assert.equal(betaTours.settings.autoPopulateOnZone, false);
  assert.equal(betaTours.settings.openStatusPanelOnRun, false);
  const other = result.accounts[1];
  assert.equal(other.guilds.length, 1);
  assert.equal(other.guilds[0].name, 'Gamma');
  assert.equal(other.guilds[0].commands[0].id, 'cmd-other');
  assert.deepEqual(other.guilds[0].commands[0].messages[0].usage, {
    used: false,
    useCount: 0,
    lastUsedAt: null,
    lastUsedParamText: null,
  });
  await store.close();
});

test('overwrites replace normalized rows, exports are ignored and deletion falls back to the remaining configuration', async () => {
  const mysql = createFakeMysql();
  let clock = Date.parse('2026-12-16T00:00:00Z');
  const store = makeStore(mysql, { now: () => clock += 1000 });
  const first = await store.save('First config', savedVariables({ messageText: 'First text', useCount: 1 }));
  const second = await store.save('Second config', savedVariables({ messageText: 'Second text', useCount: 9 }));
  let result = await store.guildSyncData();
  let fixture = result.accounts.find(account => account.account === '@fixture');
  assert.equal(fixture.source.libraryId, second.id);
  assert.equal(fixture.source.name, 'Second config');
  assert.equal(fixture.guilds[0].commands.find(command => command.id === 'cmd-tours').messages.find(message => message.id === 'msg-one').text, 'Second text');
  assert.equal(fixture.guilds[0].commands.find(command => command.id === 'cmd-tours').messages.find(message => message.id === 'msg-one').usage.useCount, 9);
  const database = mysql.state.databases.get('SmartChatMsg');
  const counts = Object.fromEntries(GUILDSYNC_TABLES.map(table => [table, database.tables.get(table).size]));
  assert.deepEqual(counts, { [ACCOUNTS_TABLE]: 4, [GUILDS_TABLE]: 6, [COMMANDS_TABLE]: 8, [MESSAGES_TABLE]: 10 });

  await store.save('Shared export', JSON.stringify({
    format: 'SmartChatMsgEvents',
    version: 1,
    items: [{
      eventName: 'tours', guild: 'Alpha', outputChannel: 'Guild', settings: { runAt: 'ON_DEMAND' },
      schedule: null, messages: [{ id: 'export-msg', text: 'Export only', variant: 'ALL' }],
    }],
  }), { kind: 'export' });
  result = await store.guildSyncData();
  fixture = result.accounts.find(account => account.account === '@fixture');
  assert.equal(fixture.source.libraryId, second.id, 'exports do not write GuildSync tables');
  assert.equal(fixture.guilds[0].commands.find(command => command.id === 'cmd-tours').messages.find(message => message.id === 'msg-one').text, 'Second text');

  await store.save('Second config', savedVariables({ messageText: 'Overwritten text', useCount: 12 }), { overwrite: true });
  result = await store.guildSyncData();
  fixture = result.accounts.find(account => account.account === '@fixture');
  assert.equal(fixture.source.name, 'Second config');
  assert.equal(fixture.guilds[0].commands.find(command => command.id === 'cmd-tours').messages.find(message => message.id === 'msg-one').text, 'Overwritten text');
  assert.deepEqual(
    Object.fromEntries(GUILDSYNC_TABLES.map(table => [table, database.tables.get(table).size])),
    counts,
    'overwrite replaces rows instead of adding duplicates',
  );
  await store.remove(second.id);
  result = await store.guildSyncData();
  fixture = result.accounts.find(account => account.account === '@fixture');
  assert.equal(fixture.source.libraryId, first.id);
  assert.equal(fixture.source.name, 'First config');
  assert.equal(fixture.guilds[0].commands.find(command => command.id === 'cmd-tours').messages.find(message => message.id === 'msg-one').text, 'First text');
  assert.deepEqual(
    Object.fromEntries(GUILDSYNC_TABLES.map(table => [table, database.tables.get(table).size])),
    { [ACCOUNTS_TABLE]: 2, [GUILDS_TABLE]: 3, [COMMANDS_TABLE]: 4, [MESSAGES_TABLE]: 5 },
  );
  await store.close();
});

test('the GuildSync HTTP API returns structured commands, messages and usage with filters and safe errors', async () => {
  const mysql = createFakeMysql();
  const server = createServer({
    databaseEnabled: true,
    database: { host: 'db.local', port: 3307, user: 'smartchatmsg', password: 'db-secret', database: 'SmartChatMsg', connectionLimit: 4 },
    mysql,
  });
  await server.ready;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = `http://127.0.0.1:${server.address().port}`;
  const post = body => fetch(root + '/api/library', {
    method: 'POST', headers: { origin: root, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    const created = await post({ name: 'HTTP config', lua: savedVariables() });
    assert.equal(created.status, 201);
    const response = await fetch(root + '/api/integration/commands');
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload.accounts.map(account => account.account), ['@fixture', '@second']);
    assert.equal(payload.accounts[0].guilds[0].commands.length, 2);

    const head = await fetch(root + '/api/integration/commands', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    const wrongMethod = await fetch(root + '/api/integration/commands', { method: 'POST' });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get('allow'), 'GET, HEAD');
    const wrongOrigin = await fetch(root + '/api/integration/commands', { headers: { origin: 'https://evil.example' } });
    assert.equal(wrongOrigin.status, 403);

    const filtered = await (await fetch(root + '/api/integration/commands?account=%40FIXTURE&guild=ALPHA')).json();
    assert.deepEqual(filtered.accounts.map(account => account.account), ['@fixture']);
    assert.deepEqual(filtered.accounts[0].guilds.map(guild => guild.name), ['Alpha']);
    assert.deepEqual(filtered.accounts[0].guilds[0].commands.map(command => command.id), ['cmd-sched', 'cmd-tours']);
    const beta = await (await fetch(root + '/api/integration/commands?guild=beta')).json();
    assert.deepEqual(beta.accounts.map(account => account.account), ['@fixture']);
    assert.deepEqual(beta.accounts[0].guilds.map(guild => guild.name), ['Beta']);
    const none = await (await fetch(root + '/api/integration/commands?account=nobody')).json();
    assert.deepEqual(none, { accounts: [] });

    const protectedResponse = await post({ name: 'Protected config', lua: savedVariables({ messageText: 'Secret' }), password: 'secret' });
    assert.equal(protectedResponse.status, 201);
    const protectedFile = (await protectedResponse.json()).file;
    assert.deepEqual(await (await fetch(root + '/api/integration/commands')).json(), { accounts: [] }, 'protected configurations are not exposed by the read API');
    const removeProtected = await fetch(root + '/api/library/' + protectedFile.id, {
      method: 'DELETE', headers: { origin: root, 'content-type': 'application/json' }, body: JSON.stringify({ password: 'secret' }),
    });
    assert.equal(removeProtected.status, 200);
    assert.equal((await (await fetch(root + '/api/integration/commands')).json()).accounts.length, 2, 'deleting the newer configuration restores the older unprotected snapshot');

    const database = mysql.state.databases.get('SmartChatMsg');
    database.tables.delete(MESSAGES_TABLE);
    const missing = await fetch(root + '/api/integration/commands');
    assert.equal(missing.status, 503);
    assert.deepEqual(await missing.json(), { error: 'GuildSync data is not available.' });
    assert.equal((await (await fetch(root + '/api/integration/status')).json()).database.ready, false);
    assert.ok(database.tables.has(LIBRARY_TABLE));
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('the GuildSync HTTP API is unavailable in file storage mode', async () => {
  const server = createServer();
  await server.ready;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const root = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(root + '/api/integration/commands');
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'The database backend is not enabled.' });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
