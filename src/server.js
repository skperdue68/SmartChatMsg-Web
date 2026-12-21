import {editorPublisherConfiguration} from './editor-publisher-auth.js';
import {createEditorPublicationRoutes} from './editor-publication-routes.js';
import http from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import { createLibraryStore } from './library-store.js';
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_FILES, LibraryError } from './library-core.js';
import { createDatabaseLibraryStore, DEFAULT_DATABASE_NAME, LIBRARY_TABLE } from './database-library-store.js';
import { integrationConfiguration, authorizeIntegrationRequest } from './integration-access.js';
const MAX_REQUEST_BYTES = 40 * 1024 * 1024 + 16384;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../public");
const paths = {
  "/publication-preview.js": ["publication-preview.js", "text/javascript"],
  "/editor-publication.js": ["editor-publication.js", "text/javascript"],
  "/publication-proposal.js": ["../src/editor-publication-proposal.js", "text/javascript"],
  "/shared-definitions.js": ["../src/shared-definitions.js", "text/javascript"],
  "/": ["index.html", "text/html"],
  "/style.css": ["style.css", "text/css"],
  "/app.js": ["app.js", "text/javascript"],
  "/scheduling-sliders.js": ["scheduling-sliders.js", "text/javascript"],
  "/logo.svg": ["logo.svg", "image/svg+xml"],
  "/portable.js": ["portable.js", "text/javascript"],
  "/model.js": ["../src/model.js", "text/javascript"],
  "/lua-data.js": ["../src/lua-data.js", "text/javascript"],
};
export function readConfig(env=process.env){
 const host=env.HOST||'127.0.0.1',port=Number(env.PORT||4173);let publicOrigin='';
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('PORT must be 1-65535.');
 if(env.PUBLIC_ORIGIN){const value=new URL(env.PUBLIC_ORIGIN);if(!['http:','https:'].includes(value.protocol)||value.username||value.password||value.pathname!=='/'||value.search||value.hash)throw Error('PUBLIC_ORIGIN must be an HTTP(S) origin without a path or credentials.');publicOrigin=value.origin;}
 const positive=(name,fallback)=>{if(env[name]===undefined||env[name]==='')return fallback;const value=Number(env[name]);if(!Number.isSafeInteger(value)||value<1)throw Error(`${name} must be a positive whole number.`);return value;};
 const flag=(name,fallback)=>{if(env[name]===undefined||env[name]==='')return fallback;const value=String(env[name]).trim().toLowerCase();if(['true','1','yes','on'].includes(value))return true;if(['false','0','no','off'].includes(value))return false;throw Error(`${name} must be true or false.`);};
 const databaseEnabled=flag('SMARTCHATMSG_DB_ENABLED',false);
 const databasePort=Number(env.MARIADB_PORT||3306);
 if(!Number.isInteger(databasePort)||databasePort<1||databasePort>65535)throw Error('MARIADB_PORT must be 1-65535.');
 const databaseUser=env.MARIADB_USER||'';
 if(databaseEnabled&&!databaseUser)throw Error('MARIADB_USER is required when SMARTCHATMSG_DB_ENABLED is enabled.');
 const integration=integrationConfiguration({enabled:flag('SMARTCHATMSG_INTEGRATION_ENABLED',false),token:env.SMARTCHATMSG_INTEGRATION_TOKEN,guildIds:String(env.SMARTCHATMSG_INTEGRATION_GUILD_IDS||'').split(',').map(id=>id.trim()).filter(Boolean)});
 const editorPublishing=editorPublisherConfiguration({enabled:flag('SMARTCHATMSG_EDITOR_PUBLISHING_ENABLED',false),publicOrigin,clientId:env.SMARTCHATMSG_EDITOR_DISCORD_CLIENT_ID,clientSecret:env.SMARTCHATMSG_EDITOR_DISCORD_CLIENT_SECRET,sessionDays:env.SMARTCHATMSG_EDITOR_SESSION_DAYS,guilds:env.SMARTCHATMSG_EDITOR_PUBLISHER_GUILDS});
 if(editorPublishing.enabled&&(!databaseEnabled||!integration.enabled||Object.keys(editorPublishing.guilds).some(id=>!integration.guildIds.includes(id))))throw Error('Editor publishing requires database storage and protected integration authorization for every publisher ESO guild.');
 return {host,port,publicOrigin,editorPublishing,libraryDir:resolve(env.LIBRARY_DIR || 'data/shared-library'),libraryMaxFiles:positive('LIBRARY_MAX_FILES',DEFAULT_MAX_FILES),libraryMaxBytes:positive('LIBRARY_MAX_BYTES',DEFAULT_MAX_BYTES),maxConcurrentUploads:positive('MAX_CONCURRENT_UPLOADS',4),databaseEnabled,integration,database:{host:env.MARIADB_HOST||'127.0.0.1',port:databasePort,user:databaseUser,password:env.MARIADB_PASSWORD||'',database:DEFAULT_DATABASE_NAME,connectionLimit:positive('MARIADB_CONNECTION_LIMIT',10)}};
}
export function createServer(options={}) {
  const config=readConfig({
    HOST:options.host,PORT:options.port,PUBLIC_ORIGIN:options.publicOrigin,LIBRARY_DIR:options.libraryDir,
    LIBRARY_MAX_FILES:options.libraryMaxFiles,LIBRARY_MAX_BYTES:options.libraryMaxBytes,MAX_CONCURRENT_UPLOADS:options.maxConcurrentUploads,
    SMARTCHATMSG_DB_ENABLED:options.databaseEnabled,
    SMARTCHATMSG_EDITOR_SESSION_DAYS:options.editorPublishing?.sessionDays,
    SMARTCHATMSG_EDITOR_PUBLISHING_ENABLED:options.editorPublishing?.enabled,
    SMARTCHATMSG_EDITOR_DISCORD_CLIENT_ID:options.editorPublishing?.clientId,
    SMARTCHATMSG_EDITOR_DISCORD_CLIENT_SECRET:options.editorPublishing?.clientSecret,
    SMARTCHATMSG_EDITOR_PUBLISHER_GUILDS:typeof options.editorPublishing?.guilds==='string'?options.editorPublishing.guilds:JSON.stringify(options.editorPublishing?.guilds),
    SMARTCHATMSG_INTEGRATION_ENABLED:options.integration?.enabled,
    SMARTCHATMSG_INTEGRATION_TOKEN:options.integration?.token,
    SMARTCHATMSG_INTEGRATION_GUILD_IDS:options.integration?.guildIds?.join(','),
    MARIADB_HOST:options.database?.host,MARIADB_PORT:options.database?.port,MARIADB_USER:options.database?.user,
    MARIADB_PASSWORD:options.database?.password,MARIADB_CONNECTION_LIMIT:options.database?.connectionLimit,
  });
  const library = config.databaseEnabled
    ? createDatabaseLibraryStore({...config.database,maxFiles:config.libraryMaxFiles,maxBytes:config.libraryMaxBytes,mysql:options.mysql})
    : createLibraryStore(config.libraryDir,{maxFiles:config.libraryMaxFiles,maxBytes:config.libraryMaxBytes});
  const editorPublication=createEditorPublicationRoutes({config:config.editorPublishing,library,fetchImpl:options.editorFetch,audit:options.editorAudit||((entry)=>console.info('[SmartChatMsg] Guild publication',JSON.stringify(entry)))});
  const databaseStatus = async () => {
    const status = { enabled: config.databaseEnabled, ready: false, name: config.database.database, table: LIBRARY_TABLE };
    if (!config.databaseEnabled) return status;
    try { await library.check(); status.ready = true; } catch { /* database is enabled but not usable */ }
    return status;
  };
  let activeUploads=0;
  const publicHost=config.publicOrigin?new URL(config.publicOrigin).host.toLowerCase():null;
  const handle = async (req, res) => {
    const host = (req.headers.host || "").toLowerCase();
    let path, query;
    try {
      const requestUrl = new URL(req.url, 'http://localhost');
      path = requestUrl.pathname;
      query = requestUrl.searchParams;
    }
    catch {
      // Security: a malformed request target (for example "//[") used to throw here,
      // become an unhandled rejection and terminate the whole process.
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      return res.end('Bad request.');
    }
    const api = path.startsWith('/api/editor-publication/') || path === '/api/library' || path.startsWith('/api/library/') || path === '/api/integration/status' || path === '/api/integration/commands';
    const json = (status, value, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(value));
    };
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) && host!==publicHost) {
      if (api) return json(403, {error:'Host is not allowed.'});
      res.writeHead(403);
      return res.end("Host is not allowed. Configure PUBLIC_ORIGIN for public hosting.");
    }
    if (req.headers.origin && req.headers.origin !== (host===publicHost?config.publicOrigin:`http://${host}`) && req.headers.origin!==config.publicOrigin) {
      if (api) return json(403, {error:'Origin not allowed.'});
      res.writeHead(403);
      return res.end("Origin not allowed.");
    }
    if(path.startsWith('/api/editor-publication/'))return editorPublication.handle(req,res,path,query);
    let integrationGuildId;
    if (path === '/api/integration/commands') {
      try { integrationGuildId = authorizeIntegrationRequest(req, query, config.integration); }
      catch (error) {
        return json(error.status, {error:error.message}, error.status === 401 ? {'WWW-Authenticate':'Bearer realm="GuildSync integration"'} : {});
      }
      if (!config.databaseEnabled) return json(503, {error:'The database backend is not enabled.'});
      // Advertise CAS/idempotent publication only after service/guild authorization.
      res.setHeader('X-SmartChatMsg-Publication-Version','1');
    }
    if (api) {
      try {
        if ((path === '/api/library' && req.method === 'POST') || (path.startsWith('/api/library/') && req.method === 'DELETE') || (req.method==='POST'&&/^\/api\/library\/[a-f0-9]{64}\/load$/.test(path)) || (path === '/api/integration/commands' && req.method === 'PUT')) {
          if (path !== '/api/integration/commands' && !req.headers.origin) return json(403, {error:'A matching Origin is required.'});
          if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return json(415, {error:'Use application/json.'});
          if (Number(req.headers['content-length']) > MAX_REQUEST_BYTES) return json(413, {error:'Request is too large.'});
          // Each in-flight upload may buffer up to 40 MiB, so only a few are accepted at once.
          if (activeUploads >= config.maxConcurrentUploads) return json(503, {error:'The server is busy receiving other uploads. Try again shortly.'}, {'Retry-After':'5'});
          activeUploads++;
          let body;
          try {
            let length = 0; const chunks = [];
            for await (const chunk of req) {
              length += chunk.length;
              if (length > MAX_REQUEST_BYTES) { json(413, {error:'Request is too large.'}); return; }
              chunks.push(chunk);
            }
            try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
            catch { return json(400, {error:'Provide valid JSON.'}); }
          } finally { activeUploads--; }
          if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, {error:'Provide a JSON object.'});
          if (path === '/api/integration/commands') {
            try {
              return json(200, await library.upsertGuildCommands(integrationGuildId, body));
            } catch (error) {
              if (error instanceof LibraryError) return json(error.status, {error:error.message, ...(error.code ? {code:error.code} : {}), ...(error.currentRevision !== undefined ? {currentRevision:error.currentRevision} : {})});
              return json(503, {error:'GuildSync data is not available.'});
            }
          }
          if(req.method==='DELETE')return json(200,{file:await library.remove(path.slice('/api/library/'.length),body.password??'')});
          if(path.endsWith('/load')){const id=path.slice('/api/library/'.length,-'/load'.length),record=await library.describe(id),content=await library.load(id,{password:body.password??''});res.writeHead(200,{'Content-Type':record.kind==='export'?'application/json; charset=utf-8':'text/plain; charset=utf-8','Content-Length':content.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(content);}
          return json(201, {file:await library.save(body.name, body.kind==='export'?JSON.stringify(body.bundle):body.lua, {overwrite:body.overwrite??false,password:body.password??'',kind:body.kind??'configuration'})});
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, {error:'Method not allowed.'}, {Allow:path === '/api/library' ? 'GET, HEAD, POST' : path.startsWith('/api/library/') ? 'GET, HEAD, DELETE' : path === '/api/integration/commands' ? 'GET, HEAD, PUT' : 'GET, HEAD'});
        if (path === '/api/integration/status') return json(200, {database:await databaseStatus()});
        if (path === '/api/integration/commands') {
          try {
            if (req.method === 'HEAD') {
              const guild = await library.guildRevision(integrationGuildId);
              if (guild && (guild.guildId !== integrationGuildId || !/^(0|[1-9][0-9]{0,19})$/.test(guild.revision) || BigInt(guild.revision) > 18446744073709551615n)) throw Error('Invalid revision');
              res.setHeader('X-SmartChatMsg-Guild-Id', integrationGuildId);
              res.setHeader('X-SmartChatMsg-Revision', guild?.revision ?? '0');
              return json(guild ? 200 : 404, {});
            }
            const guild = await library.guildData(integrationGuildId);
            if (!guild) return json(404, {error:'Guild not found.'});
            return json(200, {guild});
          } catch (error) {
            if (error instanceof LibraryError) return json(error.status, {error:error.message, ...(error.code ? {code:error.code} : {}), ...(error.currentRevision !== undefined ? {currentRevision:error.currentRevision} : {})});
            return json(503, {error:'GuildSync data is not available.'});
          }
        }
        if (path === '/api/library') return json(200, {files:await library.list()});
        const id=path.slice('/api/library/'.length),record=await library.describe(id);
        const lua = await library.load(id);
        res.writeHead(200, {'Content-Type':record.kind==='export'?'application/json; charset=utf-8':'text/plain; charset=utf-8', 'Content-Length':lua.length, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'});
        return res.end(req.method === 'HEAD' ? undefined : lua);
      } catch (error) { return json(error instanceof LibraryError ? error.status : 500, {error:error instanceof LibraryError ? error.message : 'Unable to access the shared library.'}); }
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" });
      return res.end();
    }
    const file = paths[path];
    if (!file) {
      res.writeHead(404);
      return res.end("Not found");
    }
    try {
      const data = await readFile(resolve(root, file[0]));
      res.writeHead(200, {
        "Content-Type": file[1] + "; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy":
          "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        "Referrer-Policy": "no-referrer",
      });
      res.end(req.method === "HEAD" ? undefined : data);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  };
  // Security: never let an unexpected error in a request handler become an unhandled
  // rejection, which would crash the process for every user.
  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      try {
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
        res.end('Internal error.');
      } catch { /* connection already gone */ }
    });
  });
  server.ready = library.ready ? library.ready() : Promise.resolve();
  server.ready.catch(() => {});
  server.on('close', () => { editorPublication.close(); if (library.close) library.close().catch(() => {}); });
  return server;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if(existsSync(resolve(process.cwd(),'.env')))process.loadEnvFile(resolve(process.cwd(),'.env'));
  const config=readConfig();
  const server=createServer(config);
  try { await server.ready; } catch (error) {
    console.error('Failed to initialize the database library: ' + error.message);
    process.exit(1);
  }
  // Cut off clients that drip headers or bodies to hold connections (and upload buffers) open.
  server.headersTimeout=30000;server.requestTimeout=120000;
  server.listen(config.port,config.host,()=>console.log(`SmartChatMsg Web listening on ${config.host}:${config.port}${config.publicOrigin?' / public URL: '+config.publicOrigin:''}${config.databaseEnabled?' / library: MariaDB database '+config.database.database:''}`));
}
