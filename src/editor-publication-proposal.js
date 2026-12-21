import {events,guildKey,orderedMessageEntries,validateCommandIdentity} from './model.js';
import {sharedSmartChatMsgProposal,projectEditorSchedule} from './shared-definitions.js';
const values=value=>Object.values(value||{});
const normalized=value=>String(value??'').trim().toLowerCase();
const canonicalId=value=>typeof value==='string'&&/^[1-9][0-9]{0,31}$/.test(value)?value:typeof value==='number'&&Number.isSafeInteger(value)&&value>0?String(value):null;

export function resolvePublicationGuild(account,name){
 const matches=values(account?.guildRoster).filter(row=>row&&normalized(row.guildName)===normalized(name));
 if(!normalized(name)||!matches.length)throw Error('The selected guild needs guildRoster metadata with its numeric ESO guild ID. Reload a current SavedVariables file; guild slots and message history are not identities.');
 if(matches.some(row=>!canonicalId(row.guildId)||!Number.isInteger(row.guildIndex)||row.guildIndex<1||row.guildIndex>5)||new Set(matches.map(row=>canonicalId(row.guildId)+':'+row.guildIndex)).size!==1)throw Error('The saved guild identity is missing, ambiguous or unsafe. Refresh the add-on roster before publishing.');
 return {guildId:canonicalId(matches[0].guildId),guildName:matches[0].guildName.trim(),guildIndex:matches[0].guildIndex};
}
export function publicationCommands(account,name){
 return events(account).filter(e=>normalized(e.guild)===normalized(name)).map(e=>({id:e.commandId,name:e.command.displayName||e.command.name,locked:Boolean(e.command.locked||e.schedule.mergedInto)}));
}
export function buildEditorPublication(account,name,selectedIds){
 const guild=resolvePublicationGuild(account,name),selection=new Set(selectedIds);
 if(!selection.size||selection.size!==selectedIds.length)throw Error('Select one or more distinct commands to publish.');
 const eligible=events(account).filter(e=>normalized(e.guild)===normalized(name));
 const commands=[...selection].map(id=>{
  const matches=eligible.filter(e=>e.commandId===id);if(matches.length!==1)throw Error('A selected command is missing or has ambiguous guild settings.');
  const event=matches[0];if(event.command.locked||event.schedule.mergedInto)throw Error('Locked/private or merged commands cannot be published.');
  const identity=validateCommandIdentity({name:event.command.name,displayName:event.command.displayName||event.command.name},values(account.commands),id);
  const all=values(account.messages).filter(m=>m.commandId===id);
  if(all.some(m=>!m.guildName&&(!Number.isInteger(m.guildIndex)||!values(account.guildRoster).some(r=>r.guildIndex===m.guildIndex))))throw Error('Resolve unscoped legacy messages before publishing this command.');
  if(event.ambiguousGuildIndex&&all.some(m=>!m.guildName))throw Error('Legacy message guild identity is ambiguous.');
  const messages=orderedMessageEntries(all.filter(m=>!m.locked&&(m.guildName?normalized(m.guildName)===normalized(name):m.guildIndex===guild.guildIndex)));
  const settings={...event.settings};delete settings.disabledMessageIds;delete settings.guildIndex;
  const {runAt='ON_DEMAND',schedule,...options}=settings;
  // Explicit shared fields prevent private/custom values from leaving the browser.
  const allowed='reminderMinutes reminderRetryMinutes autoPopulateCooldownMinutes autoPopulateOnZone openStatusPanelOnRun populateSound shareGuildOfficerCooldowns condensedDateTime'.split(' ');
  const sharedSettings=Object.fromEntries(allowed.filter(k=>options[k]!==undefined).map(k=>[k,options[k]]));
  return {id,name:identity.name,displayName:identity.displayName,runAt,settings:sharedSettings,schedule:projectEditorSchedule(schedule,'command '+JSON.stringify(identity.displayName)+'.schedule'),outputChannel:account.chatChannels?.[id]?.[guildKey(account.chatChannels?.[id],name)]||'Guild',messages:messages.map((m,i)=>({id:m.id,name:m.name??null,text:m.text,displayOrder:m.displayOrder??i+1,variant:schedule?.messageVariants?.[m.id]||'ALL'}))};
 });
 return sharedSmartChatMsgProposal({guildId:guild.guildId,guildName:guild.guildName,commands});
}
