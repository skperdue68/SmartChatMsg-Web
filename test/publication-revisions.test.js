import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabaseLibraryStore, GUILDS_TABLE, MESSAGES_TABLE } from '../src/database-library-store.js';
import { createFakeMysql } from './helpers/fake-mysql.js';
import { createServer } from '../src/server.js';

const defs = text => ({ commands: [{ id: 'c', name: 'hello', messages: [{ id: 'm', text }] }] });
const request = (publicationId, expectedRevision, text = 'Hello') => ({ ...defs(text), publicationId, expectedRevision });
const storeFor = (mysql, options = {}) => createDatabaseLibraryStore({ user: 'test', mysql, ...options });
const conflict = error => error.status === 409;

test('publications require a precise revision and stable request ID before touching the database', async () => {
  const mysql = createFakeMysql(), store = storeFor(mysql);
  await assert.rejects(() => store.upsertGuildCommands('123', defs('Hello')), error => error.status === 428);
  for (const revision of [0, -1, '', '01', '1e3', '1.0', '18446744073709551616']) {
    await assert.rejects(() => store.upsertGuildCommands('123', request('first', revision)), error => error.status === 400);
  }
  await assert.rejects(() => store.upsertGuildCommands('123', { ...defs('Hello'), expectedRevision: '0' }), error => error.status === 400);
  assert.equal(mysql.state.databases.size, 0);
  await store.close();
});

test('revisions advance for changes, exact retries are durable, stale writes and ID reuse do not mutate', async () => {
  const mysql = createFakeMysql(); let store = storeFor(mysql);
  const first = await store.upsertGuildCommands('123', request('first', '0'));
  assert.equal(first.guild.revision, '1'); assert.equal(first.publication.changed, true);
  const again = await store.upsertGuildCommands('123', request('first', '0'));
  assert.equal(again.publication.replayed, true); assert.equal(again.guild.revision, '1');
  await assert.rejects(() => store.upsertGuildCommands('123', request('stale', '0', 'Old')), error => conflict(error) && error.currentRevision === '1');
  await assert.rejects(() => store.upsertGuildCommands('123', request('first', '1', 'Different')), conflict);
  const second = await store.upsertGuildCommands('123', request('second', '1', 'Updated'));
  assert.equal(second.guild.revision, '2');
  await store.close(); store = storeFor(mysql);
  const replay = await store.upsertGuildCommands('123', request('first', '0'));
  assert.equal(replay.publication.revision, '1'); assert.equal(replay.publication.replayed, true);
  assert.equal(replay.guild.revision, '2'); assert.equal(replay.guild.commands[0].messages[0].text, 'Updated');
  const database = mysql.state.databases.get('SmartChatMsg');
  assert.equal(database.tables.get(MESSAGES_TABLE).size, 1);
  await store.close();
});

test('identical content is a no-op despite object-key order; omitted content stays intact', async () => {
  const mysql = createFakeMysql(), store = storeFor(mysql);
  const first = await store.upsertGuildCommands('123', { ...request('first', '0'), commands: [{ ...defs('Hello').commands[0], settings: { reminderMinutes: 60, condensedDateTime: true } }] });
  const next = await store.upsertGuildCommands('123', { publicationId: 'same', expectedRevision: '1', commands: [{ id: 'c', name: 'hello', settings: { condensedDateTime: true, reminderMinutes: 60 } }] });
  assert.equal(next.guild.revision, '1'); assert.equal(next.publication.changed, false);
  assert.equal(next.guild.updatedAt, first.guild.updatedAt);
  assert.deepEqual(next.guild.commands[0].messages, first.guild.commands[0].messages);
  await store.close();
});

test('separate store instances serialize simultaneous first publications and stale updates', async () => {
  const mysql = createFakeMysql(), one = storeFor(mysql), two = storeFor(mysql);
  await Promise.all([one.ready(), two.ready()]);
  const first = await Promise.allSettled([one.upsertGuildCommands('123', request('one', '0')), two.upsertGuildCommands('123', request('two', '0', 'Other'))]);
  assert.equal(first.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(first.find(r => r.status === 'rejected').reason.status, 409);
  const next = await Promise.allSettled([one.upsertGuildCommands('123', request('three', '1', 'Third')), two.upsertGuildCommands('123', request('four', '1', 'Fourth'))]);
  assert.equal(next.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal((await one.guildData('123')).revision, '2');
  await one.close(); await two.close();
});

test('failed writes roll back catalog/revision/receipt; uncertain successful commits safely replay', async () => {
  const mysql = createFakeMysql(), store = storeFor(mysql);
  await store.upsertGuildCommands('123', request('first', '0'));
  mysql.state.failNextPublicationWrite = true;
  await assert.rejects(() => store.upsertGuildCommands('123', request('update', '1', 'New')));
  assert.equal((await store.guildData('123')).revision, '1');
  assert.equal((await store.guildData('123')).commands[0].messages[0].text, 'Hello');
  mysql.state.failNextCommit = 'after';
  await assert.rejects(() => store.upsertGuildCommands('123', request('update', '1', 'New')));
  const retry = await store.upsertGuildCommands('123', request('update', '1', 'New'));
  assert.equal(retry.publication.replayed, true); assert.equal(retry.guild.revision, '2');
  await store.close();
});

test('a new catalog cannot be created with a stale revision, and publication IDs are guild-scoped', async () => {
  const mysql = createFakeMysql(), store = storeFor(mysql);
  await assert.rejects(() => store.upsertGuildCommands('123', request('first', '8')), conflict);
  assert.equal(await store.guildData('123'), null);
  await store.upsertGuildCommands('123', request('first', '0'));
  const other = await store.upsertGuildCommands('456', request('first', '0', 'Other'));
  assert.equal(other.guild.revision, '1');
  assert.equal((await store.guildData('123')).commands[0].messages[0].text, 'Hello');
  await store.close();
});

test('local preferences and unknown definition fields are rejected without changes', async () => {
  const mysql = createFakeMysql(), store = storeFor(mysql);
  for (const changes of [
    { settings: { disabledMessageIds: { m: true } } }, { settings: { lastUsedAt: 123 } },
    { schedule: { enabled: false } }, { schedule: { paused: true } },
    { messages: [{ id: 'm', text: 'Hello', locked: true }] }, { unexpected: true },
    { runAt:'invalid' }, { outputChannel:'invalid' }, { runAt:'SCHEDULED', schedule:null },
  ]) {
    await assert.rejects(() => store.upsertGuildCommands('123', { ...request('first', '0'), commands: [{ ...defs('Hello').commands[0], ...changes }] }), error => error.status === 400);
  }
  assert.equal(await store.guildData('123'), null);
  await store.close();
});

test('concurrent copies of one publication commit once and replay once', async () => {
  const mysql=createFakeMysql(), one=storeFor(mysql), two=storeFor(mysql);
  await Promise.all([one.ready(),two.ready()]);
  const results=await Promise.all([one.upsertGuildCommands('123',request('same','0')),two.upsertGuildCommands('123',request('same','0'))]);
  assert.equal(results.filter(result=>result.publication.replayed).length,1);
  assert.equal((await one.guildData('123')).revision,'1');
  await one.close();await two.close();
});

test('a reader holds a coherent catalog/revision while another publisher waits', async () => {
  const mysql=createFakeMysql(), reader=storeFor(mysql), writer=storeFor(mysql);
  await reader.upsertGuildCommands('123',request('first','0'));
  await writer.ready();let publishing;
  mysql.state.beforeTransactionQuery=sql=>{
    if(!publishing && /SELECT \* FROM `smartchatmsg_commands` WHERE guild_id/.test(sql)) {
      publishing=writer.upsertGuildCommands('123',request('second','1','New'));
    }
  };
  const snapshot=await reader.guildData('123');
  assert.ok(publishing);
  assert.equal(snapshot.revision,'1');assert.equal(snapshot.commands[0].messages[0].text,'Hello');
  await publishing;mysql.state.beforeTransactionQuery=null;
  assert.equal((await reader.guildData('123')).revision,'2');
  assert.ok(mysql.state.poolQueries.some(query=>/LOCK IN SHARE MODE/.test(query.sql)));
  await reader.close();await writer.close();
});

test('additive migration preserves pre-revision catalogs and independent library records', async () => {
  const mysql=createFakeMysql();let store=storeFor(mysql);
  const lua='SmartChatMsgSavedVars = { Default = { ["@example"] = { ["$AccountWide"] = {} } } }';
  const saved=await store.save('Unrelated library',lua);
  await store.upsertGuildCommands('123',request('seed','0'));
  const legacy=mysql.state.databases.get('SmartChatMsg').tables.get(GUILDS_TABLE).values().next().value;
  delete legacy.revision;await store.close();
  store=storeFor(mysql);await store.ready();
  assert.equal((await store.guildData('123')).revision,'1');
  assert.equal((await store.guildData('123')).commands[0].messages[0].text,'Hello');
  assert.deepEqual(await store.load(saved.id),Buffer.from(lua));
  await store.close();store=storeFor(mysql);await store.ready();
  assert.equal((await store.guildData('123')).revision,'1','repeated migration does not advance revisions');
  await store.close();
});

test('revision arithmetic and driver configuration preserve integers beyond Number precision', async () => {
  const mysql=createFakeMysql(), store=storeFor(mysql);
  await store.upsertGuildCommands('123',request('seed','0'));
  const row=mysql.state.databases.get('SmartChatMsg').tables.get(GUILDS_TABLE).values().next().value;
  row.revision='9007199254740993';
  const result=await store.upsertGuildCommands('123',request('next','9007199254740993','New'));
  assert.equal(result.guild.revision,'9007199254740994');
  assert.equal(mysql.state.poolConfigs[0].bigNumberStrings,true);
  assert.equal(mysql.state.poolConfigs[0].supportBigNumbers,true);
  await store.close();
});

test('partial or malformed message replacements cannot clear a referenced schedule', async () => {
  const mysql=createFakeMysql(), store=storeFor(mysql);
  const schedule={timelineVersion:1,mode:'EVENT',eventDate:'2026-12-20',eventTime:'08:00 PM',timeZone:'ET',recurrence:'WEEKLY',
    reminders:{1:{id:'r',label:'Announcement',start:{kind:'OFFSET',minutes:-60},finish:{kind:'OFFSET',minutes:0},once:false,
      lateMinutes:5,intervalMinutes:60,timeSensitive:false,messageIds:{1:'m'}}}};
  await store.upsertGuildCommands('123',{...request('seed','0'),commands:[{...defs('Hello').commands[0],runAt:'SCHEDULED',schedule}]});
  for(const messages of [[],null,[{id:'m',text:''}],[{id:'m',text:'One'},{id:'m',text:'Two'}]]) {
    await assert.rejects(()=>store.upsertGuildCommands('123',{...request('bad','1'),commands:[{id:'c',name:'hello',messages}]}),error=>error.status===400);
  }
  assert.equal((await store.guildData('123')).revision,'1');
  assert.equal((await store.guildData('123')).commands[0].messages[0].text,'Hello');
  await store.close();
});

test('HTTP publication reports preconditions, revisions, stale conflicts and safe retries', async t => {
  const mysql=createFakeMysql(),token='test-only-service-credential-0123456789';
  const server=createServer({databaseEnabled:true,database:{user:'test'},mysql,integration:{enabled:true,token,guildIds:['123']}});
  await server.ready;await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url=`http://127.0.0.1:${server.address().port}/api/integration/commands?guildId=123`;
  const headers={authorization:`Bearer ${token}`,'content-type':'application/json'};
  const put=body=>fetch(url,{method:'PUT',headers,body:JSON.stringify(body)});
  assert.equal((await put(defs('Hello'))).status,428);
  const first=await (await put(request('first','0'))).json();assert.equal(first.guild.revision,'1');
  assert.equal((await (await fetch(url,{headers})).json()).guild.revision,'1');
  const stale=await put(request('stale','0','Old'));assert.equal(stale.status,409);
  assert.equal((await stale.json()).currentRevision,'1');
  const duplicate=await put(request('first','0'));assert.equal(duplicate.status,200);
  assert.equal((await duplicate.json()).publication.replayed,true);
  const badBody=await fetch(url,{method:'PUT',headers,body:'{"commands":['});assert.equal(badBody.status,400);
  assert.equal((await (await fetch(url,{headers})).json()).guild.revision,'1');
});
