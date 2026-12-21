// Publication contract shared with GuildSync2 smartchatmsg-definition.js.
// Shared-definition projection only. Local choices are never publication fields.
const localKeys=new Set(['enabled','paused','scheduledSendingEnabled','lastUsedAt','useCount','lastUsedParamText','lastUsedGuildIndex','lastAutoPopulateSentAtByZone','observedChatCooldowns','completedOccurrences','timelineDeliveries','timelineHistory','timelineUsage','availabilityUsage','localChoices']);
const settingsKeys='reminderMinutes reminderRetryMinutes autoPopulateCooldownMinutes autoPopulateOnZone openStatusPanelOnRun populateSound shareGuildOfficerCooldowns condensedDateTime'.split(' ');
const scheduleKeys='timelineVersion mode eventDate eventTime startDate startTime startFold timeZone recurrence recurrenceInterval monthlyWeek monthlyWeekday specialPattern regularEventLabel monthFinalEventLabel rotationWeeks rotationEvents rotationEvery occurrenceExceptions rotationFactions eventFold eventDurationMinutes dailyLimitShared sharedDailyLimit importantTimes reminders messageVariants weekdays'.split(' ');
function object(value){return value&&typeof value==='object'&&!Array.isArray(value);}
const label=value=>String(value??'').replace(/[\x00-\x1f\x7f]/g,'').slice(0,80);
const reminderKeys='id label start finish once onceUntilFinish lateMinutes intervalMinutes timeSensitive allowAfterEventEnd messageIds availability'.split(' ');
function exact(value,keys,where='publication'){
 if(!object(value))throw Error(`Invalid shared definition at ${where}: expected an object.`);
 const extra=Object.keys(value).filter(k=>!keys.includes(k));if(extra.length)throw Error(`Unsupported shared definition fields at ${where}: ${extra.slice(0,3).map(label).join(', ')}.`);
}
// Saved schedules contain local execution state and extension metadata. Construct
// the publication shape explicitly, as the existing portable exporter does;
// never submit the entire saved schedule and weaken server-side validation.
export function projectEditorSchedule(source,where='schedule'){
 if(source==null)return null;if(!object(source))throw Error(`Invalid ${where}: expected an object.`);
 const pick=(value,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]]));
 const result=pick(source,scheduleKeys);
 if(Object.hasOwn(result,'reminders')){
  if(!object(result.reminders))throw Error(`Invalid ${where}.reminders: expected an object.`);
  result.reminders=Object.fromEntries(Object.entries(result.reminders).map(([key,row])=>{
   if(!object(row))throw Error(`Invalid ${where}.reminders[${label(key)}]: expected an object.`);
   return [key,pick(row,reminderKeys)];
  }));
 }
 return result;
}
function strip(value,path=[],depth=0){
 if(depth>40)throw Error('Publication nesting is too deep.');
 if(Array.isArray(value))return value.map((v,i)=>strip(v,[...path,String(i)],depth+1));
 if(object(value)){const result={};for(const [key,item] of Object.entries(value)){const dictionary=['messageVariants','messageIds','reminders','occurrenceExceptions','weekdays','rotationEvents','rotationFactions','importantTimes'].includes(path.at(-1));if(!dictionary&&key!=='shareGuildOfficerCooldowns'&&(localKeys.has(key)||/^nextDue|^last.*At$|Cooldowns$/.test(key))&&!(key==='enabled'&&path.at(-1)==='availability'))continue;if(['__proto__','constructor','prototype'].includes(key))throw Error('Unsupported definition key.');result[key]=strip(item,[...path,key],depth+1);}return result;}
 if(value!==null&&!['string','number','boolean','undefined'].includes(typeof value)||typeof value==='number'&&!Number.isFinite(value))throw Error('Unsupported shared value.');return value;
}
export function canonicalSmartChatMsg(value){return JSON.stringify(value,(_k,v)=>object(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);}
const id=value=>typeof value==='string'&&/^[A-Za-z0-9._:-]{1,128}$/.test(value);
export function sharedSmartChatMsgProposal(input,{catalog=false}={}){
 if(new TextEncoder().encode(JSON.stringify(input)).length>(catalog?2:1)*1024*1024)throw Error('Publication is limited to 1 MiB.');
 const result=strip(input);exact(result,['guildId','guildName','commands']);
 if(typeof result.guildId!=='string'||!/^[1-9][0-9]{0,31}$/.test(result.guildId)||typeof result.guildName!=='string'||!result.guildName.trim()||result.guildName.length>200)throw Error('A bound numeric ESO guild and guild name are required.');
 if(!Array.isArray(result.commands)||!catalog&&!result.commands.length||result.commands.length>(catalog?500:100))throw Error('Select 1–100 commands for publication.');
 const commandIds=new Set(),messageIds=new Set();let count=0;
 result.commands=result.commands.map(c=>{
  const where=`command ${JSON.stringify(label(c?.displayName||c?.name||c?.id))}`;exact(c,['id','name','displayName','outputChannel','runAt','settings','schedule','messages'],where);
  if(!id(c.id)||commandIds.has(c.id)||typeof c.name!=='string'||!c.name||c.name.length>100)throw Error('Commands require unique stable IDs and names.');commandIds.add(c.id);
  const out={id:c.id,name:c.name,displayName:c.displayName||null,outputChannel:c.outputChannel||null,runAt:c.runAt||null,settings:c.settings??null,schedule:c.schedule??null,messages:[]};
  if(out.settings)exact(out.settings,settingsKeys,where+'.settings');
  if(out.schedule){exact(out.schedule,scheduleKeys,where+'.schedule');if(out.schedule.reminders){if(!object(out.schedule.reminders))throw Error('Invalid schedule reminders.');for(const [rowKey,row] of Object.entries(out.schedule.reminders))exact(row,reminderKeys,where+'.schedule.reminders['+label(rowKey)+']');}}
  if(out.runAt!==null&&!['ON_DEMAND','STARTUP','SCHEDULED'].includes(out.runAt)||out.outputChannel!==null&&!['Guild','Officer','Zone','Group'].includes(out.outputChannel))throw Error('Invalid command delivery settings.');
  if(out.runAt==='SCHEDULED'&&!out.schedule)throw Error('Scheduled commands need a complete schedule.');
  if(!Array.isArray(c.messages))throw Error('A reviewed message list is required for each command.');
  out.messages=c.messages.map(m=>{exact(m,['id','name','text','displayOrder','variant'],where+'.messages');if(!id(m.id)||messageIds.has(m.id)||typeof m.text!=='string'||!m.text||m.text.length>20000)throw Error('Messages require unique stable IDs and text.');messageIds.add(m.id);if(++count>(catalog?10000:2000))throw Error('Publication is limited to 2,000 messages.');if(m.displayOrder!=null&&(!Number.isInteger(m.displayOrder)||m.displayOrder<1||m.displayOrder>1000000))throw Error('Invalid message order.');return {id:m.id,name:m.name||null,text:m.text,displayOrder:m.displayOrder??null,variant:m.variant||null};});return out;
 });return result;
}
