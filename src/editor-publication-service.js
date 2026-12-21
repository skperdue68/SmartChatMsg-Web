import {randomUUID} from 'node:crypto';
import {LibraryError} from './library-core.js';
import {previewGuildPublication} from './database-library-store.js';
import {MAX_REVISION} from './guild-publication.js';
import {isReservedCommandName} from './model.js';
import {sharedSmartChatMsgProposal,canonicalSmartChatMsg} from './shared-definitions.js';
const fail=(status,code,message)=>Object.assign(new LibraryError(status,message),{code});
const validRevision=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(v)&&BigInt(v)<=MAX_REVISION;
export function createEditorPublication({auth,library,now=Date.now,audit=()=>{}}){
 const reviews=new Map();let preparing=0;
 const cleanup=()=>{for(const [id,r]of reviews)if(!r.inFlight&&(!r.uncertain&&r.expires<=now()||auth.active&&!auth.active(r.owner)))reviews.delete(id);};
 const view=r=>({...r.preview,state:r.result?'published':r.inFlight?'publishing':r.uncertain?'uncertain':r.conflict?'conflict':'review',...(r.result?{result:r.result}:{})});
 function check(req,guildId,owner){const session=auth.authorize(req,guildId);if(owner&&session!==owner)throw fail(403,'FORBIDDEN','The officer session changed. Sign in and review again.');return session;}
 async function prepare(req,input){
  const owner=check(req,input?.guildId);cleanup();if(preparing>=4)throw fail(503,'BUSY','Publication previews are busy. Try again shortly.');preparing++;
  try{
   let candidate;try{candidate=sharedSmartChatMsgProposal(input);for(const c of candidate.commands)if(!/^[a-z0-9]{1,25}$/i.test(c.name)||isReservedCommandName(c.name))throw Error('Invalid or reserved slash-command name.');}catch(error){throw fail(400,'INVALID_DEFINITION',error.message);}
   let current;try{current=await library.guildData(candidate.guildId);}catch{throw fail(503,'UNAVAILABLE','The published guild catalog is unavailable. No update was published.');}
   if(!current)current={guildId:candidate.guildId,guildName:'',revision:'0',commands:[]};
   if(current.guildId!==candidate.guildId||!validRevision(current.revision)||Buffer.byteLength(JSON.stringify(current))>2*1024*1024)throw fail(503,'UNAVAILABLE','The published catalog cannot be safely reviewed.');
   const publicationId=randomUUID(),body={expectedRevision:current.revision,publicationId,guildName:candidate.guildName,commands:candidate.commands};
   const merged=previewGuildPublication(current,body);
   check(req,candidate.guildId,owner);
   for(const [id,r]of reviews)if(r.owner===owner){if(r.inFlight||r.uncertain)throw fail(409,'OUTCOME_UNKNOWN','Resolve the previous publication using Retry same publication before preparing another.');reviews.delete(id);}
   const changes=candidate.commands.map(c=>{const before=current.commands.find(x=>x.id===c.id)||null,after=merged.commands.find(x=>x.id===c.id),old=new Map((before?.messages||[]).map(m=>[m.id,m])),next=new Map(after.messages.map(m=>[m.id,m]));return {id:c.id,name:c.displayName||c.name,kind:before?'update':'add',addedMessages:after.messages.filter(m=>!old.has(m.id)).length,updatedMessages:after.messages.filter(m=>old.has(m.id)&&canonicalSmartChatMsg(old.get(m.id))!==canonicalSmartChatMsg(m)).length,removedMessages:[...old.keys()].filter(id=>!next.has(id)).length,before,after};});
   const expires=now()+600000,reviewId=randomUUID(),preview={reviewId,publicationId,guildId:candidate.guildId,guildName:candidate.guildName,currentGuildName:current.guildName,expectedRevision:current.revision,expiresAt:new Date(expires).toISOString(),changes};
   const frozen=JSON.stringify(body),bytes=Buffer.byteLength(frozen)+Buffer.byteLength(JSON.stringify(preview));
   if(reviews.size>=20||[...reviews.values()].reduce((n,r)=>n+r.bytes,0)+bytes>8*1024*1024)throw fail(503,'BUSY','Publication preview storage is full. Try again shortly.');
   const r={owner,guildId:candidate.guildId,body:frozen,preview,expires,bytes};reviews.set(reviewId,r);return view(r);
  }finally{preparing--;}
 }
 function find(req,reviewId){cleanup();const r=reviews.get(reviewId);if(!r)throw fail(410,'REVIEW_EXPIRED','The preview expired. Review the latest catalog again.');check(req,r.guildId,r.owner);return r;}
 async function publish(req,reviewId){
  const r=find(req,reviewId);if(r.conflict)throw fail(409,'REVISION_CONFLICT','The catalog changed. Cancel and preview the latest revision.');if(r.result)return r.result;
  if(!r.inFlight){r.inFlight=(async()=>{
   try{
    check(req,r.guildId,r.owner);
    const result=await library.upsertGuildCommands(r.guildId,JSON.parse(r.body)),receipt=result.publication;
    if(result.guild?.guildId!==r.guildId||receipt?.id!==r.preview.publicationId||!validRevision(receipt.revision)||typeof receipt.changed!=='boolean'||typeof receipt.replayed!=='boolean'||BigInt(receipt.revision)!==BigInt(r.preview.expectedRevision)+(receipt.changed?1n:0n))throw Error('Invalid receipt');
    r.result={publicationId:receipt.id,revision:receipt.revision,changed:receipt.changed,replayed:receipt.replayed};r.uncertain=false;
    try{audit({officerId:r.owner.user.id,guildId:r.guildId,...r.result});}catch{}
    return r.result;
   }catch(error){
    if(error instanceof LibraryError&&[400,403,409,428].includes(error.status)){r.conflict=true;throw fail(error.status,error.code||'INVALID_DEFINITION',error.status===409?'The catalog changed. Cancel and preview the latest revision.':'This reviewed update can no longer be published. Review the definitions and access again.');}
    r.uncertain=true;throw fail(503,'OUTCOME_UNKNOWN','The publication outcome is uncertain. Retry this same publication; do not create a replacement.');
   }
  })();}
  const flight=r.inFlight;try{const result=await flight;check(req,r.guildId,r.owner);return result;}finally{if(r.inFlight===flight)r.inFlight=null;}
 }
 async function cancel(req,reviewId){const r=find(req,reviewId);if(r.inFlight||r.uncertain)throw fail(409,'OUTCOME_UNKNOWN','A publication may already have committed. Retry the same publication to confirm its outcome.');reviews.delete(reviewId);return {cancelled:true};}
 function current(req){cleanup();const owner=auth.requireSession(req);for(const r of reviews.values())if(r.owner===owner){if(auth.authorize(req,r.guildId,{write:false})!==owner)throw fail(403,'FORBIDDEN','The officer session changed.');return view(r);}return null;}
 return {prepare,publish,cancel,current,close:()=>reviews.clear()};
}
