import {renderPublicationPreview} from './publication-preview.js';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const key=s=>JSON.stringify([s.accountName,s.guildName,s.editRevision]);
export function createEditorPublicationController({request,snapshot,resolve,commands,build,onChange=()=>{},now=Date.now}){
 let generation=0,state={open:false,phase:'closed',access:{},candidates:[],message:''},reviewKey='';
 const update=value=>{state={...state,...value};onChange();};
 const valid=(g,k)=>state.open&&generation===g&&key(snapshot())===k;
 const cancelReview=(r,access)=>r?.reviewId?Promise.resolve(request('cancel',{method:'POST',body:{reviewId:r.reviewId},csrf:access?.csrfToken})).catch(()=>{}):Promise.resolve();
 async function open(){
  const g=++generation,s=snapshot(),k=key(s);update({open:true,busy:true,phase:'loading',access:{},review:null,result:null,candidates:[],message:'Checking officer publishing access…'});
  try{
   const access=await request('status');if(!valid(g,k))return;
   const guild=resolve(s),candidates=commands(s);update({access,guild,candidates});
   if(access.review&&['publishing','uncertain'].includes(access.review.state)){
    if(access.review.guildId!==guild.guildId){update({phase:'blocked',message:'Resolve the previous publication for '+access.review.guildName+' first. Select that guild and reopen publishing.'});return;}
    reviewKey=k;update({phase:'uncertain',review:access.review,message:'A previous publication needs confirmation. The frozen preview below is the earlier reviewed update, not any newer editor changes. Retry the same publication to resolve its outcome.'});return;
   }
   if(access.review?.state==='review'||access.review?.state==='conflict')await cancelReview(access.review,access);
   if(!valid(g,k))return;
   update({phase:'choose',message:!access.enabled?'Guild publication is disabled on this server. Other editor workflows remain available.':!access.authenticated?'Sign in with a designated officer Discord account to publish.':!access.guildIds?.includes(guild.guildId)?'This officer is not authorized to publish for the selected ESO guild.':'Review your selected commands, then prepare a preview. Publishing always requires your confirmation.'});
  }catch(error){if(valid(g,k))update({phase:'error',message:error.message});}
  finally{if(generation===g&&state.open)update({busy:false});}
 }
 async function review(ids){
  if(!state.open||state.busy||!state.access.authenticated||!state.access.guildIds?.includes(state.guild?.guildId))return;
  const g=generation,s=snapshot(),k=key(s),access=state.access;let proposal;try{proposal=build(s,ids);}catch(error){update({message:error.message});return;}
  update({busy:true,phase:'preparing',review:null,result:null,message:'Preparing a read-only comparison with the published catalog…'});
  try{const reply=await request('prepare',{method:'POST',body:proposal,csrf:state.access.csrfToken});
   if(!valid(g,k)){await cancelReview(reply,access);if(g===generation&&state.open)update({phase:'choose',message:'The workspace changed. Select commands and review the current guild again.'});return;}
   if(!reply.reviewId||reply.guildId!==proposal.guildId||!Array.isArray(reply.changes))throw Error('The server did not return a valid guild publication preview.');
   reviewKey=k;update({phase:'review',review:reply,message:'Review the exact shared definitions below. Confirming publishes only this frozen update.'});
  }catch(error){if(g===generation&&state.open)update({phase:'error',message:error.message});}
  finally{if(g===generation&&state.open)update({busy:false});}
 }
 async function publishReviewed(){
  if(!state.open||state.busy||!state.review||!['review','uncertain'].includes(state.phase))return;
  const g=generation,k=key(snapshot()),r=state.review,access=state.access;
  if(k!==reviewKey){if(state.phase!=='uncertain'){await cancelReview(r,access);update({review:null,phase:'choose',message:'The workspace changed. Preview the current guild definitions again.'});}else update({message:'The workspace changed. Close and reopen publishing to review and resolve the frozen earlier publication.'});return;}
  if(state.phase!=='uncertain'&&(!Number.isFinite(Date.parse(r.expiresAt))||Date.parse(r.expiresAt)<=now())){update({phase:'conflict',message:'The preview expired. Cancel it and review the latest catalog.'});return;}
  update({busy:true,phase:'publishing',message:'Publishing the reviewed update…'});
  try{const result=await request('publish',{method:'POST',body:{reviewId:r.reviewId},csrf:access.csrfToken});if(g===generation&&state.open)update({phase:'published',result,message:'Published revision '+result.revision+'. Local files and server-library copies were not changed.'+(!valid(g,k)?' Newer workspace edits were not included.':'')});}
  catch(error){if(g===generation&&state.open){const phase=error.code==='REVISION_CONFLICT'||error.status===410?'conflict':error.status===401||error.status===403?'error':'uncertain';update({phase,message:error.message||'The result is uncertain. Retry this same publication.',...(error.status===401?{access:{enabled:true,authenticated:false}}:{})});}}
  finally{if(g===generation&&state.open)update({busy:false});}
 }
 async function back(){if(state.busy||state.phase==='uncertain')return;const g=generation;await cancelReview(state.review,state.access);if(g===generation&&state.open)update({review:null,result:null,phase:'choose',message:'Select the commands and prepare a new preview.'});}
 function close(){if(!state.open)return;const prior=state;generation++;if(prior.review&&prior.phase==='review'&&!prior.busy)void cancelReview(prior.review,prior.access);update({open:false,busy:false,phase:'closed',review:null,access:{},message:''});}
 async function logout(){if(state.busy)return;const g=generation;try{await request('logout',{method:'POST',body:{},csrf:state.access.csrfToken});if(g===generation)await open();}catch(error){if(g===generation)update({message:error.message});}}
 return {open,review,publishReviewed,back,close,logout,state:()=>state,note:message=>update({message})};
}
async function editorRequest(path,{method='GET',body,csrf}={}){
 const response=await fetch('/api/editor-publication/'+path,{method,credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000),headers:{...(body?{'Content-Type':'application/json'}:{}),...(csrf?{'X-CSRF-Token':csrf}:{})},...(body?{body:JSON.stringify(body)}:{})});
 let text='',size=0;const decoder=new TextDecoder();if(response.body){const reader=response.body.getReader();try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>4*1024*1024){await reader.cancel();throw Error('Publication response exceeds its safe limit.');}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}finally{reader.releaseLock();}}
 let result;try{result=JSON.parse(text);}catch{throw Error('Publication service returned an invalid response.');}
 if(!response.ok)throw Object.assign(Error(result.error||'Publication could not be completed.'),{status:response.status,code:result.code});return result;
}
export function mountEditorPublication({button,dialog,snapshot,resolve,commands,build,request=editorRequest}){
 let selection=new Set(),popup=null,selectionContext='',selectionGeneration=0,selectionLoading=false,saveRunning=false,pendingSave=null,savePromise=Promise.resolve();
 async function loadSelection(){
  const s=controller.state(),g=++selectionGeneration,context=JSON.stringify([s.access.user?.id,s.guild?.guildId]);
  selectionContext=context;selection=new Set();selectionLoading=true;render();
  if(!s.access.authenticated||!s.access.guildIds?.includes(s.guild?.guildId)){selectionLoading=false;return;}
  try{await savePromise;if(g!==selectionGeneration||!controller.state().open)return;const result=await request('selection?guildId='+encodeURIComponent(s.guild.guildId));if(g!==selectionGeneration||!controller.state().open)return;const available=new Set(s.candidates.filter(c=>!c.locked).map(c=>c.id));selection=new Set((result.commandIds||[]).filter(id=>available.has(id)));}catch(error){if(g===selectionGeneration)controller.note('Could not restore publishing selections: '+error.message);}finally{if(g===selectionGeneration){selectionLoading=false;render();}}
 }
 function saveSelection(){
  const s=controller.state();pendingSave={context:selectionContext,body:{guildId:s.guild.guildId,commandIds:[...selection]},csrf:s.access.csrfToken};
  if(saveRunning)return;saveRunning=true;
  savePromise=(async()=>{try{while(pendingSave){const item=pendingSave;pendingSave=null;try{await request('selection',{method:'POST',body:item.body,csrf:item.csrf});}catch(error){if(item.context===selectionContext)controller.note('Could not save publishing selections: '+error.message);}}}finally{saveRunning=false;}})();
 }
 async function open(){await controller.open();await loadSelection();}
 const controller=createEditorPublicationController({request,snapshot,resolve,commands,build,onChange:render});
 function render(){
  const s=controller.state();if(!s.open){selectionGeneration++;selectionContext='';if(dialog.open)dialog.close();return;}
  const authorized=s.access.authenticated&&s.access.guildIds?.includes(s.guild?.guildId),review=s.review;
  const content=dialog.querySelector('[data-publication-body]');
  content.innerHTML=`<div class="publication-heading"><div><p class="eyebrow">SHARED GUILD CATALOG</p><h2>Publish guild updates</h2></div><button type="button" data-publish-close aria-label="Close guild publishing">Close</button></div><p class="help">Save to server keeps a library copy. Download updated Lua creates a local file. Publishing updates the shared guild catalog used by GuildSync subscribers. Apply command/message edits in the editor before preparing a preview.</p><div class="publication-identity">${s.access.authenticated?`<span>Signed in as <strong>${escape(s.access.user?.name)}</strong></span><button type="button" data-publish-logout ${s.busy?'disabled':''}>Sign out of publishing</button>`:`<button type="button" data-publish-login ${s.busy||!s.access.enabled?'disabled':''}>Sign in with Discord</button><button type="button" data-publish-check ${s.busy?'disabled':''}>Check sign-in</button>`}</div>${s.guild?`<p><strong>${escape(s.guild.guildName)}</strong> · ESO guild ${escape(s.guild.guildId)} · ${escape(snapshot().accountName)}</p>`:''}<p class="publication-status ${['error','conflict','uncertain'].includes(s.phase)?'error':''}" role="status" aria-live="polite">${escape(s.message)}</p>${review?`<section class="publication-preview"><h3>${escape(review.guildName)} · revision ${escape(review.expectedRevision)}</h3><p>Original preview expiry: ${escape(new Date(review.expiresAt).toLocaleString())}.${s.phase==='uncertain'?' The frozen publication can still be retried while this officer session remains valid.':''} Unselected commands remain unchanged. A selected command replaces its shared definition and message list.</p>${review.currentGuildName&&review.currentGuildName!==review.guildName?`<p>Guild label changes from ${escape(review.currentGuildName)} to ${escape(review.guildName)}.</p>`:''}${renderPublicationPreview(review.changes)}</section>`:authorized?`<div class="publication-commands">${s.candidates.map(c=>`<label class="check"><input type="checkbox" data-publish-command value="${escape(c.id)}" ${selection.has(c.id)?'checked':''} ${s.busy||selectionLoading||c.locked?'disabled':''}>${escape(c.name)}${c.locked?' · private/locked or merged':''}</label>`).join('')||'<p>No publishable commands exist for this guild.</p>'}</div>`:''}<div class="actions publication-actions">${!review&&authorized?`<button type="button" class="gold" data-publish-review ${s.busy||selectionLoading||!selection.size?'disabled':''}>PREVIEW GUILD UPDATE</button>`:''}${review&&['review','uncertain'].includes(s.phase)?`<button type="button" class="gold" data-publish-confirm ${s.busy?'disabled':''}>${s.phase==='uncertain'?'RETRY SAME PUBLICATION':'PUBLISH REVIEWED UPDATE'}</button>`:''}${review&&['review','conflict','published'].includes(s.phase)?`<button type="button" data-publish-back ${s.busy?'disabled':''}>${s.phase==='published'?'Review another update':'Cancel preview'}</button>`:''}</div>`;
  content.querySelector('[data-publish-close]')?.addEventListener('click',()=>controller.close());
  content.querySelector('[data-publish-check]')?.addEventListener('click',()=>void open());
  content.querySelector('[data-publish-logout]')?.addEventListener('click',()=>{selectionGeneration++;selectionContext='';pendingSave=null;selection.clear();void controller.logout();});
  content.querySelector('[data-publish-login]')?.addEventListener('click',()=>void signIn());
  content.querySelector('[data-publish-review]')?.addEventListener('click',()=>void controller.review([...selection]));
  content.querySelector('[data-publish-confirm]')?.addEventListener('click',()=>void controller.publishReviewed());
  content.querySelector('[data-publish-back]')?.addEventListener('click',()=>void controller.back());
  content.querySelectorAll('[data-publish-command]').forEach(input=>input.addEventListener('change',()=>{if(input.checked)selection.add(input.value);else selection.delete(input.value);saveSelection();const reviewButton=content.querySelector('[data-publish-review]');if(reviewButton)reviewButton.disabled=!selection.size;}));
  if(!dialog.open)dialog.showModal();
 }
 async function signIn(){
  popup=window.open('about:blank','scm-officer-sign-in','popup,width=520,height=760');if(!popup){controller.note('Allow pop-ups for officer sign-in. Your workspace has not changed.');return;}
  try{const result=await request('login',{method:'POST',body:{},csrf:controller.state().access.csrfToken});const url=new URL(result.url);if(url.origin!=='https://discord.com'||url.pathname!=='/oauth2/authorize')throw Error('Invalid sign-in destination.');if(!popup.closed)popup.location.href=url.href;controller.note('Complete Discord sign-in in the new window, then return here. Use Check sign-in if needed.');}catch(error){popup?.close();controller.note(error.message);}
 }
 window.addEventListener('message',event=>{if(event.origin===window.location.origin&&event.source===popup&&event.data?.type==='scm-publisher-login'&&dialog.open)void open();});
 button.addEventListener('click',()=>void open());
 dialog.addEventListener('close',()=>controller.close());
 dialog.addEventListener('cancel',()=>controller.close());
 return controller;
}
