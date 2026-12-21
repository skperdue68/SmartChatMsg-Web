import {LibraryError} from './library-core.js';
export const EDITOR_SESSIONS_TABLE='smartchatmsg_editor_sessions';
export const EDITOR_SELECTIONS_TABLE='smartchatmsg_editor_selections';
export const EDITOR_SCHEMA_SQL=[
 `CREATE TABLE IF NOT EXISTS \`${EDITOR_SESSIONS_TABLE}\` (
 session_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 discord_user_id VARCHAR(32) CHARACTER SET ascii NOT NULL,
 display_name VARCHAR(128) NOT NULL,
 csrf_token VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 created_at VARCHAR(32) NOT NULL,
 last_seen_at VARCHAR(32) NOT NULL,
 expires_at VARCHAR(32) NOT NULL,
 PRIMARY KEY (session_hash), KEY editor_session_expiry (expires_at)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
 `CREATE TABLE IF NOT EXISTS \`${EDITOR_SELECTIONS_TABLE}\` (
 discord_user_id VARCHAR(32) CHARACTER SET ascii NOT NULL,
 guild_id VARCHAR(32) CHARACTER SET ascii NOT NULL,
 selected_commands TEXT NOT NULL,
 updated_at VARCHAR(32) NOT NULL,
 PRIMARY KEY (discord_user_id,guild_id)
 ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
];
const validId=value=>typeof value==='string'&&/^[1-9][0-9]{0,31}$/.test(value);
const bad=message=>new LibraryError(400,message);
const iso=value=>new Date(value).toISOString();
function selection(userId,guildId,ids){
 if(!validId(userId)||!validId(guildId))throw bad('A valid officer and ESO guild are required.');
 if(!Array.isArray(ids)||ids.length>100||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!/^[A-Za-z0-9._:-]{1,128}$/.test(id)))throw bad('Choose at most 100 distinct stable command IDs.');
 return ids;
}
export function createEditorStateStore({getPool,now=Date.now}){
 const safe=async action=>{try{return await action();}catch(error){if(error instanceof LibraryError)throw error;throw new LibraryError(503,'Persistent publishing state is unavailable. Try again when the database is available.');}};
 return {
  saveSession:s=>safe(async()=>{
   if(!/^[a-f0-9]{64}$/.test(s.id)||!validId(s.user.id)||!/^[A-Za-z0-9_-]{43}$/.test(s.csrf)||typeof s.user.name!=='string'||s.user.name.length>128)throw bad('Invalid publisher session.');
   const pool=await getPool(),connection=await pool.getConnection();
   try{
    await connection.beginTransaction();
    await connection.execute(`DELETE FROM \`${EDITOR_SESSIONS_TABLE}\` WHERE expires_at <= ?`,[iso(now())]);
    const [rows]=await connection.execute(`SELECT * FROM \`${EDITOR_SESSIONS_TABLE}\` FOR UPDATE`);
    if(rows.length>=100)throw new LibraryError(503,'Officer sessions are busy. Sign out of an unused browser or try again later.');
    await connection.execute(`INSERT INTO \`${EDITOR_SESSIONS_TABLE}\` (session_hash,discord_user_id,display_name,csrf_token,created_at,last_seen_at,expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,[s.id,s.user.id,s.user.name,s.csrf,iso(s.created),iso(s.lastSeen),iso(s.expires)]);
    await connection.commit();
   }catch(error){await connection.rollback().catch(()=>{});throw error;}finally{connection.release();}
  }),
  findSession:hash=>safe(async()=>{
   if(!/^[a-f0-9]{64}$/.test(hash))return null;
   const pool=await getPool(),[rows]=await pool.execute(`SELECT * FROM \`${EDITOR_SESSIONS_TABLE}\` WHERE session_hash = ?`,[hash]),r=rows[0];
   return r?{id:r.session_hash,user:{id:r.discord_user_id,name:r.display_name},csrf:r.csrf_token,created:Date.parse(r.created_at),lastSeen:Date.parse(r.last_seen_at),expires:Date.parse(r.expires_at)}:null;
  }),
  touchSession:(hash,expires,lastSeen)=>safe(async()=>{const pool=await getPool(),[result]=await pool.execute(`UPDATE \`${EDITOR_SESSIONS_TABLE}\` SET expires_at = ?, last_seen_at = ? WHERE session_hash = ?`,[iso(expires),iso(lastSeen),hash]);return result.affectedRows>0;}),
  deleteSession:hash=>safe(async()=>{const pool=await getPool();await pool.execute(`DELETE FROM \`${EDITOR_SESSIONS_TABLE}\` WHERE session_hash = ?`,[hash]);}),
  loadSelection:(userId,guildId)=>safe(async()=>{
   selection(userId,guildId,[]);const pool=await getPool(),[rows]=await pool.execute(`SELECT * FROM \`${EDITOR_SELECTIONS_TABLE}\` WHERE discord_user_id = ? AND guild_id = ?`,[userId,guildId]);
   return rows.length?selection(userId,guildId,JSON.parse(rows[0].selected_commands)):[];
  }),
  saveSelection:(userId,guildId,ids)=>safe(async()=>{
   selection(userId,guildId,ids);const pool=await getPool();
   await pool.execute(`INSERT INTO \`${EDITOR_SELECTIONS_TABLE}\` (discord_user_id,guild_id,selected_commands,updated_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE selected_commands = VALUES(selected_commands), updated_at = VALUES(updated_at)`,[userId,guildId,JSON.stringify(ids),iso(now())]);
  })
 };
}
