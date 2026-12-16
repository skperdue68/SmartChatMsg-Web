import { mkdir, open, readdir, readFile, link, unlink, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  createExclusiveLock,
  createPasswordGuard,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_FILES,
  LibraryError,
  MAX_LUA_BYTES,
  prepareLibrarySave,
  publicMetadata,
  validId,
  validatePassword,
} from './library-core.js';

export { DEFAULT_MAX_BYTES, DEFAULT_MAX_FILES, LibraryError, MAX_LUA_BYTES };
// Windows scanners/readers can briefly deny replacing or deleting a closed file.
// Retry only transient Windows errors; publication stays an atomic rename.
export async function retryLibraryFileOperation(operation,{platform=process.platform,delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
  for(let attempt=0;;attempt++){
    try{return await operation();}
    catch(error){
      if(platform!=='win32'||!['EPERM','EACCES','EBUSY'].includes(error.code)||attempt>=5)throw error;
      await delay(50*2**attempt);
    }
  }
}
export function createLibraryStore(directory, {maxFiles = DEFAULT_MAX_FILES, maxBytes = DEFAULT_MAX_BYTES, now = Date.now} = {}) {
  const location = resolve(directory);
  const exclusive = createExclusiveLock();
  const passwords = createPasswordGuard({ now });
  const filename = id => resolve(location, `${id}.scm`);
  async function metadata(path) {
    const handle = await open(path, 'r');
    try {
      const buffer = Buffer.alloc(4096);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const newline = buffer.subarray(0, bytesRead).indexOf(10);
      if (newline < 0) throw Error('Invalid library record');
      const value = JSON.parse(buffer.subarray(0, newline).toString('utf8'));
      if (!validId(value.id) || typeof value.name !== 'string' || typeof value.createdAt !== 'string' || !Number.isInteger(value.bytes)) throw Error('Invalid library record');
      return value;
    } finally { await handle.close(); }
  }
  async function records() {
    let entries;
    try { entries = await readdir(location); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const found = [];
    for (const entry of entries) {
      if (!/^[a-f0-9]{64}\.scm$/.test(entry)) continue;
      // One unreadable record must not make the whole library unavailable.
      try { found.push(await metadata(resolve(location, entry))); } catch { /* skip */ }
    }
    return found;
  }
  return {
    async list() {
      const files = (await records()).map(publicMetadata);
      return files.sort((a,b)=>a.name.localeCompare(b.name,'en',{sensitivity:'base',numeric:true})||a.id.localeCompare(b.id));
    },
    async save(name, lua, {overwrite=false,password='',kind='configuration'}={}) {
      const prepared = prepareLibrarySave({ name, content: lua, overwrite, password, kind });
      const { id, bytes: size, content } = prepared;
      return exclusive(id,async()=>{
      let existing;
      try { existing=await metadata(filename(id)); }catch(error){if(error.code!=='ENOENT')throw error;}
      if(existing&&!prepared.overwrite)throw new LibraryError(409,'That name already exists; choose a unique name or confirm overwrite.');
      if(existing&&(existing.kind||'configuration')!==prepared.kind)throw new LibraryError(400,'That name belongs to a different file type. Choose another name.');
      await passwords.verify(id,existing,prepared.password,'overwrite');
      // Anyone can publish, so bound what the library may grow to.
      const used=(await records()).filter(record=>record.id!==id);
      if(used.length>=maxFiles)throw new LibraryError(507,'The shared library has reached its maximum number of files.');
      if(used.reduce((total,record)=>total+record.bytes,0)+size>maxBytes)throw new LibraryError(507,'The shared library does not have room for this file.');
      const file={id,name:prepared.name,kind:prepared.kind,createdAt:existing?.createdAt||new Date().toISOString(),bytes:size};
      if(existing)file.updatedAt=new Date().toISOString();
      if(existing?.passwordHash){file.passwordHash=existing.passwordHash;file.passwordSalt=existing.passwordSalt;}
      else if(prepared.password)Object.assign(file,await passwords.hash(prepared.password));
      await mkdir(location, { recursive: true });
      const temporary = resolve(location, `${randomUUID()}.tmp`);
      let handle;
      try {
        handle = await open(temporary, 'wx');
        await handle.writeFile(JSON.stringify(file) + '\n' + content, 'utf8');
        await handle.sync();
        await handle.close(); handle = null;
        try { if(prepared.overwrite)await retryLibraryFileOperation(()=>rename(temporary,filename(id)));else await link(temporary, filename(id)); }
        catch (error) { if (error.code === 'EEXIST') throw new LibraryError(409, 'That name already exists; choose a unique name.'); throw error; }
        return publicMetadata(file);
      } finally { if (handle) await handle.close(); await unlink(temporary).catch(() => {}); }
      });
    },
    async remove(id,password='') {
      if(!validId(id))throw new LibraryError(404,'Shared file not found.');
      validatePassword(password);
      return exclusive(id,async()=>{
        let existing;
        try {existing=await metadata(filename(id));}catch(error){if(error.code==='ENOENT')throw new LibraryError(404,'Shared file not found.');throw error;}
        await passwords.verify(id,existing,password,'delete');
        await retryLibraryFileOperation(()=>unlink(filename(id)));passwords.clear(id);
        return publicMetadata(existing);
      });
    },
    async describe(id) {if(!validId(id))throw new LibraryError(404,'Shared file not found.');try{return publicMetadata(await metadata(filename(id)));}catch(error){if(error.code==='ENOENT')throw new LibraryError(404,'Shared file not found.');throw error;}},
    async load(id,{password=''}={}) {
      if (!validId(id)) throw new LibraryError(404, 'Shared file not found.');
      validatePassword(password);
      return exclusive(id,async()=>{
        let record,data;
        try {record=await metadata(filename(id));}
        catch(error){if(error.code==='ENOENT')throw new LibraryError(404,'Shared file not found.');throw error;}
        if((record.kind||'configuration')==='configuration'&&record.passwordHash){
          if(!password)throw new LibraryError(403,'Password required to load this configuration.');
          await passwords.verify(id,record,password,'load');
        }
        try {data=await readFile(filename(id));}
        catch(error){if(error.code==='ENOENT')throw new LibraryError(404,'Shared file not found.');throw error;}
        const newline=data.indexOf(10);if(newline<0)throw Error('Invalid library record');
        return data.subarray(newline+1);
      });
    },
  };
}
