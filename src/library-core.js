import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { readEventBundle } from '../public/portable.js';
import { parseSavedVariables } from './lua-data.js';
import { accounts, requireCurrentScheduleFormat, validateCommandNamesForAddon } from './model.js';

export const MAX_LUA_BYTES = 20 * 1024 * 1024;
export const DEFAULT_MAX_FILES = 500;
export const DEFAULT_MAX_BYTES = 1024 * 1024 * 1024;
export class LibraryError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const scrypt = promisify(scryptCallback);
export const validId = id => /^[a-f0-9]{64}$/.test(id);
export const publicMetadata = ({ passwordHash, passwordSalt, ...record }) => ({ ...record, kind: record.kind || 'configuration', protected: Boolean(passwordHash) });

// Overwrite-password guesses are throttled per entry: after this many consecutive failures the
// entry refuses further attempts for a growing delay (30 s, 60 s, ... capped at 15 minutes).
const FREE_PASSWORD_ATTEMPTS = 5, BASE_LOCKOUT_MS = 30000, MAX_LOCKOUT_MS = 15 * 60000;

export function libraryId(name) {
  return createHash('sha256').update(name.toLowerCase().normalize('NFC')).digest('hex');
}

export function validatePassword(password) {
  if (typeof password !== 'string' || Buffer.byteLength(password) > 1024) throw new LibraryError(400, 'Password must be text of at most 1024 bytes.');
  return password;
}

function validateName(name) {
  if (typeof name !== 'string') throw new LibraryError(400, 'Provide a friendly name.');
  name = name.trim().normalize('NFC');
  if (!name || [...name].length > 120 || /\p{Cc}/u.test(name)) throw new LibraryError(400, 'Use a name of 1–120 characters without control characters.');
  return name;
}

function validateKind(kind) {
  if (!['configuration', 'export'].includes(kind)) throw new LibraryError(400, 'Choose a full configuration or event export.');
  return kind;
}

export function createPasswordGuard({ now = Date.now } = {}) {
  const failures = new Map();
  return {
    async verify(id, existing, password, action) {
      if (!existing?.passwordHash) return;
      const lock = failures.get(id);
      if (lock && lock.until > now()) throw new LibraryError(429, `Too many incorrect ${action} passwords. Try again in ${Math.ceil((lock.until - now()) / 1000)} seconds.`);
      const hash = await scrypt(password, existing.passwordSalt, 64);
      if (!timingSafeEqual(hash, Buffer.from(existing.passwordHash, 'hex'))) {
        const count = (lock?.count || 0) + 1;
        failures.set(id, { count, until: count >= FREE_PASSWORD_ATTEMPTS ? now() + Math.min(MAX_LOCKOUT_MS, BASE_LOCKOUT_MS * 2 ** (count - FREE_PASSWORD_ATTEMPTS)) : 0 });
        throw new LibraryError(403, `Incorrect ${action} password.`);
      }
      failures.delete(id);
    },
    async hash(password) {
      const passwordSalt = randomBytes(16).toString('hex');
      const passwordHash = (await scrypt(password, passwordSalt, 64)).toString('hex');
      return { passwordSalt, passwordHash };
    },
    clear(id) { failures.delete(id); },
  };
}

export function createExclusiveLock() {
  const pending = new Map();
  return async function exclusive(id, action) {
    const prior = pending.get(id) || Promise.resolve();
    let release;
    const gate = new Promise(resolve => release = resolve);
    pending.set(id, gate);
    await prior;
    try { return await action(); }
    finally { release(); if (pending.get(id) === gate) pending.delete(id); }
  };
}

export function prepareLibrarySave({ name, content, overwrite = false, password = '', kind = 'configuration' }) {
  if (typeof overwrite !== 'boolean') throw new LibraryError(400, 'Overwrite must be true or false.');
  kind = validateKind(kind);
  validatePassword(password);
  name = validateName(name);
  if (typeof content !== 'string') throw new LibraryError(400, 'Provide SavedVariables Lua text.');
  if (Buffer.byteLength(content, 'utf8') > MAX_LUA_BYTES) throw new LibraryError(413, 'SavedVariables must be at most 20 MiB.');
  if (kind === 'export') {
    try { content = JSON.stringify(readEventBundle(JSON.parse(content))); }
    catch (error) { throw new LibraryError(400, 'Invalid event export: ' + error.message); }
  } else {
    // Parse once: parsing is synchronous, so repeating it doubles the time the event loop is blocked.
    let parsed;
    try { parsed = parseSavedVariables(content); if (!accounts(parsed).length) throw Error('No accounts'); }
    catch { throw new LibraryError(400, 'Provide valid SmartChatMsg SavedVariables containing an account.'); }
    try { validateCommandNamesForAddon(requireCurrentScheduleFormat(parsed)); } catch (error) { throw new LibraryError(400, error.message); }
  }
  return { id: libraryId(name), name, kind, overwrite, password, content, bytes: Buffer.byteLength(content, 'utf8') };
}
