import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {LibraryError} from './library-core.js';
const id=value=>typeof value==='string'&&/^[1-9][0-9]{0,31}$/.test(value);
const failure=(status,message)=>new LibraryError(status,message);
const random=()=>randomBytes(32).toString('base64url');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function editorPublisherConfiguration({enabled=false,publicOrigin='',clientId='',clientSecret='',guilds={},sessionDays=30}={}){
 if(!enabled)return {enabled:false};
 let origin;try{const u=new URL(publicOrigin);if(u.origin!==publicOrigin||u.username||u.password||!(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname)))throw Error();origin=u.origin;}catch{throw Error('Editor publishing requires PUBLIC_ORIGIN with HTTPS (or loopback development).');}
 if(!id(clientId))throw Error('SMARTCHATMSG_EDITOR_DISCORD_CLIENT_ID is required for officer sign-in.');
 if(typeof clientSecret!=='string'||!/^[\x21-\x7e]{32,512}$/.test(clientSecret))throw Error('SMARTCHATMSG_EDITOR_DISCORD_CLIENT_SECRET is required for officer sign-in.');
 try{if(typeof guilds==='string'){if(guilds.length>32768)throw Error();guilds=JSON.parse(guilds);}if(!guilds||Array.isArray(guilds)||typeof guilds!=='object'||!Object.keys(guilds).length||Object.keys(guilds).length>100)throw Error();for(const [guild,officers]of Object.entries(guilds))if(!id(guild)||!Array.isArray(officers)||!officers.length||officers.length>100||!officers.every(id))throw Error();}catch{throw Error('SMARTCHATMSG_EDITOR_PUBLISHER_GUILDS must map numeric ESO guild IDs to explicit Discord account ID arrays.');}
 sessionDays=Number(sessionDays);if(!Number.isInteger(sessionDays)||sessionDays<1||sessionDays>365)throw Error('SMARTCHATMSG_EDITOR_SESSION_DAYS must be between 1 and 365.');
 return {sessionDays,enabled:true,origin,clientId,clientSecret,guilds:structuredClone(guilds),redirectURI:origin+'/api/editor-publication/callback'};
}
export function createEditorPublisherAuth({config,store,fetchImpl=fetch,now=Date.now}={}){
 const digest=value=>createHash('sha256').update(value).digest('hex');
 const lifetime=(config.sessionDays||30)*86400000;
 const sessions=new Map(),pending=new Map();let exchanging=0;
 const secure=config.origin?.startsWith('https:');
 const cookieName=secure?'__Host-scm-publisher':'scm-publisher',stateName=cookieName+'-login';
 const cookie=(name,value,seconds)=>`${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure?'; Secure':''}`;
 const cleanup=()=>{for(const [k,v]of sessions)if(v.expires<=now())sessions.delete(k);for(const [k,v]of pending)if(v.expires<=now())pending.delete(k);};
 function cookies(req){const values=new Map();for(const part of String(req.headers.cookie||'').split(';')){const i=part.indexOf('=');if(i<0)continue;const k=part.slice(0,i).trim(),v=part.slice(i+1).trim();if(values.has(k))values.set(k,'');else values.set(k,v);}return values;}
 const enabled=()=>{if(!config.enabled)throw failure(503,'Editor publishing is disabled. Local editing, downloads and the server library are unchanged.');};
 const origin=req=>{if(req.headers.origin!==config.origin||req.headersDistinct?.origin?.length>1)throw failure(403,'A matching editor Origin is required.');};
 const guildsFor=user=>Object.keys(config.guilds||{}).filter(g=>(config.guilds[g]||[]).includes(user));
 function session(req){cleanup();const value=cookies(req).get(cookieName);return value?sessions.get(digest(value)):undefined;}
 function requireSession(req){enabled();const value=session(req);if(!value)throw failure(401,'Sign in as an authorized guild officer.');return value;}
 function csrf(req,s){origin(req);if(req.headersDistinct?.['x-csrf-token']?.length>1||!same(req.headers['x-csrf-token'],s.csrf))throw failure(403,'The editor session changed. Refresh publishing access and try again.');}
 function authorize(req,guildId,{write=true}={}){const s=requireSession(req);if(write)csrf(req,s);if(!id(guildId)||!guildsFor(s.user.id).includes(guildId))throw failure(403,'This officer is not authorized to publish for the requested ESO guild.');return s;}
 function status(req){if(!config.enabled)return {enabled:false,authenticated:false};const s=session(req);if(!s||!guildsFor(s.user.id).length)return {enabled:true,authenticated:false};return {enabled:true,authenticated:true,user:s.user,csrfToken:s.csrf,guildIds:guildsFor(s.user.id),expiresAt:new Date(s.expires).toISOString()};}
 function begin(req){
  enabled();origin(req);cleanup();const prior=session(req);if(prior)csrf(req,prior);if(pending.size>=100)throw failure(503,'Officer sign-in is busy. Try again shortly.');
  const state=random(),browser=random(),verifier=random();pending.set(state,{browser,verifier,expires:now()+300000});
  const url=new URL('https://discord.com/oauth2/authorize');url.search=new URLSearchParams({client_id:config.clientId,redirect_uri:config.redirectURI,response_type:'code',scope:'identify',state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',prompt:'consent'}).toString();
  return {url:url.href,cookies:[cookie(stateName,browser,300)]};
 }
 async function json(url,options,signal){
  const response=await fetchImpl(url,{...options,redirect:'error',signal});
  if(response.status!==200)throw failure(503,'Discord sign-in could not be verified.');let text='',size=0;const decoder=new TextDecoder();if(response.body)for await(const chunk of response.body){size+=chunk.length;if(size>65536)throw failure(503,'Discord sign-in response is unavailable.');text+=decoder.decode(chunk,{stream:true});}text+=decoder.decode();return JSON.parse(text);
 }
 async function finish(req,query){
  enabled();cleanup();const state=query.get('state'),entry=pending.get(state);
  if(!entry||!same(cookies(req).get(stateName),entry.browser)||query.getAll('state').length!==1||query.getAll('code').length!==1||!query.get('code')||query.get('code').length>4096||query.getAll('iss').length!==1||query.get('iss')!=='https://discord.com')throw failure(401,'Officer sign-in state is missing, expired or invalid. Start sign-in again.');
  pending.delete(state);if(exchanging>=4||sessions.size>=100)throw failure(503,'Officer sign-in is busy. Try again shortly.');exchanging++;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6000);
  try{
   const token=await json('https://discord.com/api/v10/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,grant_type:'authorization_code',code:query.get('code'),redirect_uri:config.redirectURI,code_verifier:entry.verifier})},controller.signal);
   if(typeof token.access_token!=='string'||token.access_token.length>4096||String(token.token_type).toLowerCase()!=='bearer'||!String(token.scope).split(' ').includes('identify'))throw failure(401,'Discord identity could not be verified.');
   const profile=await json('https://discord.com/api/v10/users/@me',{headers:{Authorization:'Bearer '+token.access_token}},controller.signal);
   if(controller.signal.aborted||!id(profile.id)||!guildsFor(profile.id).length)throw failure(403,'This Discord account has not been designated as an editor publisher for any ESO guild.');
   const old=cookies(req).get(cookieName);if(old){await store.deleteSession(digest(old));sessions.delete(digest(old));}
   if(sessions.size>=100)throw failure(503,'Officer sessions are busy. Try again shortly.');
   const key=random(),s={id:digest(key),created:now(),lastSeen:now(),csrf:random(),user:{id:profile.id,name:String(profile.global_name||profile.username||profile.id).replace(/[\x00-\x1f\x7f]/g,'').slice(0,128)},expires:now()+lifetime};await store.saveSession(s);sessions.set(s.id,s);
   return {origin:config.origin,cookies:[cookie(stateName,'',0),cookie(cookieName,key,lifetime/1000)]};
  }catch(error){if(error instanceof LibraryError)throw error;throw failure(503,'Discord sign-in could not be completed. Start sign-in again.');}
  finally{clearTimeout(timer);exchanging--;}
 }
 async function logout(req){enabled();origin(req);const s=session(req);if(s){csrf(req,s);await store.deleteSession(s.id);sessions.delete(s.id);}return {cookies:[cookie(cookieName,'',0),cookie(stateName,'',0)]};}
 async function hydrate(req){
  if(!config.enabled)return {cookies:[]};
  const raw=cookies(req).get(cookieName);if(!raw||!/^[A-Za-z0-9_-]{43}$/.test(raw))return {cookies:[]};
  const hash=digest(raw);let record;
  try{record=await store.findSession(hash);}catch{sessions.delete(hash);throw failure(503,'Publishing sign-in cannot be verified while the database is unavailable.');}
  if(!record||record.id!==hash||!id(record.user?.id)||!Number.isFinite(record.expires)||record.expires<=now()){sessions.delete(hash);return {cookies:[cookie(cookieName,'',0)]};}
  const prior=sessions.get(hash),s=prior&&prior.csrf===record.csrf&&prior.user.id===record.user.id?Object.assign(prior,record):record;
  const renewed=now()-s.lastSeen>=600000;
  if(renewed){try{if(!await store.touchSession(hash,now()+lifetime,now())){sessions.delete(hash);return {cookies:[cookie(cookieName,'',0)]};}}catch{sessions.delete(hash);throw failure(503,'Publishing sign-in could not be renewed.');}s.expires=now()+lifetime;s.lastSeen=now();}
  sessions.set(hash,s);cleanup();return {cookies:renewed?[cookie(cookieName,raw,lifetime/1000)]:[]};
 }
 const active=s=>config.enabled&&sessions.get(s.id)===s&&s.expires>now();
 return {hydrate,begin,finish,status,authorize,requireSession,logout,active,close:()=>{sessions.clear();pending.clear();}};
}
