import fs from 'node:fs';import test from 'node:test';import assert from 'node:assert/strict';
import * as model from '../src/model.js';import {setLuaValue} from '../src/lua-data.js';
const seconds=s=>Date.parse(s)/1000;
const seq=items=>{const out={};items.forEach((item,i)=>setLuaValue(out,i+1,item));return out;};
const weekdays=(...days)=>{const out={};days.forEach(day=>setLuaValue(out,day,true));return out;};
const reminder=(extra={})=>model.compactReminderSchedule({timeZone:'ET',days:[2,3,4,5,6],startMinute:19*60,endMinute:22*60,intervalMinutes:30,messageIds:['m1'],id:'evening',label:'Evening',startDate:'2026-12-02',nowUtc:seconds('2026-12-01T00:00Z'),...extra});
const portable=async()=>{
 const source=fs.readFileSync(new URL('../public/portable.js',import.meta.url),'utf8').replaceAll('"./model.js"',JSON.stringify(new URL('../src/model.js',import.meta.url).href)).replaceAll('"./lua-data.js"',JSON.stringify(new URL('../src/lua-data.js',import.meta.url).href));
 return import('data:text/javascript;base64,'+Buffer.from(source+'\n//# sourceURL=reminder-portable-test.js').toString('base64'));
};

test('standalone reminders emit the addon shape with no event fields',()=>{
 const s=reminder(),row=s.reminders['1'];
 assert.equal(s.timelineVersion,1);assert.equal(s.mode,'REMINDER');
 assert.equal(s.startDate,'2026-12-02');assert.equal(s.startTime,'07:00 PM');
 assert.equal(s.recurrence,'WEEKLY');assert.deepEqual(Object.keys(s.weekdays).sort(),['2','3','4','5','6']);
 assert.equal(s.eventDate,undefined);assert.equal(s.eventTime,undefined);assert.equal(s.eventDurationMinutes,undefined);
 assert.deepEqual(row.start,{kind:'DAY',days:0,time:'07:00 PM'});
 assert.deepEqual(row.finish,{kind:'DAY',days:0,time:'10:00 PM'});
 assert.equal(row.intervalMinutes,30);assert.deepEqual(Object.values(row.messageIds),['m1']);
 assert.deepEqual(model.validateTimelineForAddon(s),[]);
 const daily=model.compactReminderSchedule({days:[1,2,3,4,5,6,7],startMinute:18*60,endMinute:21*60,startDate:'2026-12-02',nowUtc:seconds('2026-12-01T00:00Z')});
 assert.equal(daily.recurrence,'DAILY');assert.deepEqual(daily.weekdays,{});
 assert.deepEqual(model.validateTimelineForAddon(daily),[]);
});

test('compact state reads back the simple weekday and hour form',()=>{
 const s=reminder(),state=model.compactReminderState(s);
 assert.deepEqual(state.days,[2,3,4,5,6]);assert.equal(state.startMinute,1140);assert.equal(state.endMinute,1320);
 assert.equal(state.intervalMinutes,30);assert.equal(state.id,'evening');assert.deepEqual(state.messageIds,['m1']);
 const rebuilt=model.compactReminderSchedule({...state,timeZone:'ET',startDate:'2026-12-02'});
 assert.deepEqual(model.compactReminderState(rebuilt),{...state,messageIds:state.messageIds});
 assert.equal(model.compactReminderState({...s,reminders:{1:{...s.reminders['1'],availability:{enabled:true}}}}),null);
 assert.equal(model.compactReminderState(model.compactReminderSchedule({days:[2],startMinute:60,endMinute:120,startDate:'2026-12-02',maxPerDay:2})).maxPerDay,2);
});

test('reminder occurrences anchor on their own date and cross midnight',()=>{
 const s=reminder(),occ=model.projectedOccurrences(s,seconds('2026-12-01T00:00Z'),seconds('2026-12-06T00:00Z'));
 assert.deepEqual(occ,[seconds('2026-12-03T00:00Z'),seconds('2026-12-04T00:00Z'),seconds('2026-12-05T00:00Z')]);
 assert.deepEqual(model.reminderWindows(s,occ[0]).map(w=>[w.start,w.end]),[[seconds('2026-12-03T00:00Z'),seconds('2026-12-03T03:00Z')]]);
 assert.equal(model.nextScheduleOccurrence(s,seconds('2026-12-02T00:00Z')),seconds('2026-12-03T00:00Z'));
 const night=reminder({days:[6],startMinute:22*60,endMinute:2*60,intervalMinutes:120,startDate:'2026-12-02'}),row=night.reminders['1'];
 assert.deepEqual(row.finish,{kind:'DAY',days:1,time:'02:00 AM'});
 assert.deepEqual(Object.keys(night.weekdays),['6']);
 assert.equal(model.compactReminderState(night).startMinute,1320);
 assert.equal(model.compactReminderState(night).endMinute,120);
 assert.deepEqual(model.validateTimelineForAddon(night),[]);
 const nocc=model.projectedOccurrences(night,seconds('2026-12-04T00:00Z'),seconds('2026-12-08T00:00Z'));
 assert.deepEqual(nocc,[seconds('2026-12-05T03:00Z')]);
 assert.deepEqual(model.reminderWindows(night,nocc[0]).map(w=>[w.start,w.end]),[[seconds('2026-12-05T03:00Z'),seconds('2026-12-05T07:00Z')]]);
});

test('standalone reminders follow daylight saving in their timezone',()=>{
 const s=reminder({days:[1,2,3,4,5,6,7],startMinute:60,endMinute:240,intervalMinutes:60,startDate:'2026-03-07'});
 const spring=model.projectedOccurrences(s,seconds('2026-03-08T00:00Z'),seconds('2026-03-10T00:00Z'));
 assert.deepEqual(spring,[seconds('2026-03-08T06:00Z'),seconds('2026-03-09T05:00Z')]);
 assert.deepEqual(model.reminderWindows(s,spring[0]).map(w=>[w.start,w.end]),[[seconds('2026-03-08T06:00Z'),seconds('2026-03-08T08:00Z')]]);
 const fall=model.projectedOccurrences(s,seconds('2026-11-01T00:00Z'),seconds('2026-11-02T00:00Z'))[0];
 const fallWindow=model.reminderWindows(s,fall)[0];
 assert.equal(fall,seconds('2026-11-01T05:00Z'));
 assert.equal(fallWindow.end-fallWindow.start,4*3600);
});

test('compact reminder validation rejects unusable days, clocks and intervals',()=>{
 for(const extra of[{days:[]},{days:[8]},{days:[1],startMinute:1440},{days:[1],endMinute:0},{days:[1],startMinute:600,endMinute:600},{days:[1],intervalMinutes:0},{days:[1],intervalMinutes:1441},{days:[1],intervalMinutes:1.5},{days:[1],maxPerDay:0},{days:[1],timeZone:'GMT'}])
  assert.throws(()=>reminder(extra),undefined,JSON.stringify(extra));
 const s=reminder();
 const withPattern={...s,specialPattern:'MONTH_FINAL'};
 assert.match(model.validateTimelineForAddon(withPattern).join(' '),/cannot use a special pattern/i);
 const noAnchor={...s};delete noAnchor.startDate;delete noAnchor.startTime;
 assert.match(model.validateTimelineForAddon(noAnchor).join(' '),/reminder start date/i);
 assert.match(model.validateTimelineForAddon({...s,mode:'EVENT'}).join(' '),/actual event date/i);
 assert.deepEqual(model.validateTimelineForAddon(s),[]);
});

test('reminder schedules survive a SavedVariables roundtrip with string keys',()=>{
 const s=reminder(),data={Default:{'@a':{$AccountWide:{commandGuildSettings:{c:{guild:{runAt:'SCHEDULED',schedule:s}}}}}}};
 const copy=model.cloneSavedData(data),loaded=copy.Default['@a'].$AccountWide.commandGuildSettings.c.guild.schedule;
 assert.equal(loaded.mode,'REMINDER');assert.deepEqual(model.validateTimelineForAddon(loaded),[]);
 const state=model.compactReminderState(loaded);
 assert.deepEqual(state.days,[2,3,4,5,6]);assert.equal(state.intervalMinutes,30);
 assert.equal(loaded.reminders['1'].messageIds['1'],'m1');
 assert.equal(model.nextScheduleOccurrence(loaded,seconds('2026-12-02T00:00Z')),seconds('2026-12-03T00:00Z'));
});

test('editing a compact reminder preserves fields the simple form does not show',()=>{
 const s=reminder();
 s.occurrenceExceptions={'2026-12-10':{action:'KEEP'}};
 s.messageVariants={'m1':'ALL'};
 s.importantTimes={tickets:{label:'Tickets close',offsetMinutes:-60}};
 s.reminders[1].lateMinutes=12;
 s.reminders[1].label='Evening crew';
 s.reminders[1].availability={enabled:false,maxPerDay:4};
 const updated=model.compactReminderSchedule({base:s,timeZone:'ET',days:[3,5],startMinute:18*60,endMinute:21*60,intervalMinutes:45,maxPerDay:4,messageIds:['m2'],enabled:true,startDate:s.startDate});
 assert.equal(updated.mode,'REMINDER');assert.equal(updated.startDate,'2026-12-02');
 assert.deepEqual(Object.keys(updated.weekdays).sort(),['3','5']);
 assert.equal(updated.recurrence,'WEEKLY');
 assert.deepEqual(updated.reminders[1].start,{kind:'DAY',days:0,time:'06:00 PM'});
 assert.deepEqual(updated.reminders[1].finish,{kind:'DAY',days:0,time:'09:00 PM'});
 assert.equal(updated.reminders[1].intervalMinutes,45);
 assert.equal(updated.reminders[1].lateMinutes,12);
 assert.equal(updated.reminders[1].label,'Evening crew');
 assert.equal(updated.reminders[1].id,'evening');
 assert.equal(updated.reminders[1].availability.maxPerDay,4);
 assert.deepEqual(Object.values(updated.reminders[1].messageIds),['m2']);
 assert.equal(updated.occurrenceExceptions['2026-12-10'].action,'KEEP');
 assert.equal(updated.messageVariants['m1'],'ALL');
 assert.equal(updated.importantTimes.tickets.label,'Tickets close');
 assert.notEqual(updated.reminders,s.reminders,'the loaded schedule is not mutated');
 assert.deepEqual(model.validateTimelineForAddon(updated),[]);
});

test('reminder timelines travel through portable sharing and keep the pool',async()=>{
 const {exportEventBundle,readEventBundle,importEventBundle}=await portable();
 const s=reminder(),account={commands:seq([{id:'c',name:'Recruit'}]),messages:seq([{id:'m1',commandId:'c',guildName:'guild',guildIndex:1,text:'Recruit with us'}]),schedulingTimeZone:'ET',commandGuildSettings:{c:{guild:{runAt:'SCHEDULED',schedule:s}}},chatChannels:{}};
 const bundle=exportEventBundle(account,'guild',['c']),item=bundle.items[0];
 assert.equal(item.settings.runAt,'SCHEDULED');assert.equal(item.schedule.mode,'REMINDER');
 assert.equal(item.schedule.startDate,'2026-12-02');assert.equal(item.schedule.startTime,'07:00 PM');
 assert.equal(item.schedule.eventDate,undefined);assert.deepEqual(Object.values(item.schedule.reminders['1'].messageIds),['m1']);
 const reviewed=readEventBundle(JSON.parse(JSON.stringify(bundle)));
 assert.equal(reviewed.items[0].schedule.mode,'REMINDER');assert.equal(reviewed.items[0].schedule.recurrence,'WEEKLY');
 assert.deepEqual(reviewed.items[0].schedule.weekdays,weekdays(2,3,4,5,6));
 const result=importEventBundle(account,bundle,[0]),imported=result.account.commandGuildSettings.c.guild.schedule;
 assert.equal(result.applied[0],'Recruit / guild');
 assert.equal(imported.mode,'REMINDER');assert.equal(imported.startTime,'07:00 PM');
 assert.deepEqual(model.validateTimelineForAddon(imported),[]);
 assert.equal(imported.reminders['1'].messageIds['1'],'m1');
 assert.equal(imported.reminders['1'].intervalMinutes,30);
 assert.throws(()=>readEventBundle({format:'SmartChatMsgEvents',version:1,items:[{eventName:'Recruit',guild:'guild',settings:{runAt:'SCHEDULED'},outputChannel:'Guild',schedule:{...s,specialPattern:'MONTH_FINAL'},messages:[{id:'m1',text:'x',variant:'ALL'}]}]}),/special pattern/i);
 assert.throws(()=>readEventBundle({format:'SmartChatMsgEvents',version:1,items:[{eventName:'Recruit',guild:'guild',settings:{runAt:'SCHEDULED'},outputChannel:'Guild',schedule:{...s,startDate:undefined},messages:[{id:'m1',text:'x',variant:'ALL'}]}]}),/reminder start date/i);
});
