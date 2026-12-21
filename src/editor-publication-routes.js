import {createEditorStateStore} from './editor-state-store.js';
import {randomBytes} from 'node:crypto';
import {LibraryError} from './library-core.js';
import {createEditorPublisherAuth} from './editor-publisher-auth.js';
import {createEditorPublication} from './editor-publication-service.js';
const prefix='/api/editor-publication/';
export function createEditorPublicationRoutes({config,library,fetchImpl,audit}){
 const store=createEditorStateStore({getPool:()=>library.ready()}),auth=createEditorPublisherAuth({config,store,fetchImpl}),publication=createEditorPublication({auth,library,audit});let receiving=0;
 const json=(req,res,status,data,headers={})=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',...headers});res.end(req.method==='HEAD'?undefined:JSON.stringify(data));};
 function callback(res,ok,message,status=200,cookies=[]){
  const nonce=randomBytes(18).toString('base64url'),payload=JSON.stringify({type:'scm-publisher-login',ok}).replace(/</g,'\\u003c'),origin=JSON.stringify(config.origin||'').replace(/</g,'\\u003c');
  res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`,...(cookies.length?{'Set-Cookie':cookies}:{})});
  const safe=String(message).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Officer sign-in</title><p>${safe}</p><p>You may close this window and return to the editor. Use Check sign-in if the window stays open.</p><script nonce="${nonce}">history.replaceState(null,'','${prefix}callback');if(window.opener){window.opener.postMessage(${payload},${origin});window.close();}</script></html>`);
 }
 async function body(req,max){
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw new LibraryError(415,'Use application/json.');
  if(Number(req.headers['content-length'])>max)throw new LibraryError(413,'Publication request exceeds its size limit.');
  if(receiving>=4)throw new LibraryError(503,'Publication requests are busy. Try again shortly.');receiving++;
  try{let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>max)throw new LibraryError(413,'Publication request exceeds its size limit.');chunks.push(chunk);}let value;try{value=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new LibraryError(400,'Provide valid JSON.');}if(!value||typeof value!=='object'||Array.isArray(value))throw new LibraryError(400,'Provide a JSON object.');return value;}finally{receiving--;}
 }
 async function handle(req,res,path,query){
  const action=path.slice(prefix.length);
  if(action==='callback'){
   if(req.method!=='GET'){json(req,res,405,{error:'Method not allowed.'},{Allow:'GET'});return;}
   try{const result=await auth.finish(req,query);callback(res,true,'Officer sign-in completed.',200,result.cookies);}catch(error){callback(res,false,error instanceof LibraryError?error.message:'Officer sign-in could not be completed.',error instanceof LibraryError?error.status:503);}return;
  }
  try{
   const restored=await auth.hydrate(req);if(restored.cookies.length)res.setHeader('Set-Cookie',restored.cookies);
   if(action==='selection'){
    if(!['GET','POST'].includes(req.method)){json(req,res,405,{error:'Method not allowed.'},{Allow:'GET, POST'});return;}
    const input=req.method==='GET'?{guildId:query.get('guildId')}:await body(req,16384);
    const officer=auth.authorize(req,input.guildId,{write:req.method==='POST'});
    if(req.method==='POST'){if(Object.keys(input).some(k=>!['guildId','commandIds'].includes(k)))throw new LibraryError(400,'Provide only the guild and selected commands.');await store.saveSelection(officer.user.id,input.guildId,input.commandIds);}
    json(req,res,200,{commandIds:await store.loadSelection(officer.user.id,input.guildId)});return;
   }
   if(action==='status'&&['GET','HEAD'].includes(req.method)){const status=auth.status(req);json(req,res,200,{...status,...(status.authenticated?{review:publication.current(req)}:{})});return;}
   if(!['login','logout','prepare','publish','cancel'].includes(action)){json(req,res,404,{error:'Not found.'});return;}
   if(req.method!=='POST'){json(req,res,405,{error:'Method not allowed.'},{Allow:'POST'});return;}
   if(action!=='login')auth.requireSession(req);
   const input=await body(req,action==='prepare'?1024*1024:8192);
   if(action==='login'){const result=auth.begin(req);json(req,res,200,{url:result.url},{'Set-Cookie':result.cookies});return;}
   if(action==='logout'){const result=await auth.logout(req);json(req,res,200,{ok:true},{'Set-Cookie':result.cookies});return;}
   if(action!=='prepare'&&(typeof input.reviewId!=='string'||Object.keys(input).some(k=>k!=='reviewId')))throw new LibraryError(400,'Provide only the reviewed publication identifier.');
   const result=await publication[action](req,action==='prepare'?input:input.reviewId);json(req,res,200,{ok:true,...result});
  }catch(error){json(req,res,error instanceof LibraryError?error.status:503,{ok:false,code:error instanceof LibraryError?error.code||'UNAVAILABLE':'UNAVAILABLE',error:error instanceof LibraryError?error.message:'Publication could not be completed safely.'});}
 }
 return {handle,close:()=>{auth.close();publication.close();}};
}
