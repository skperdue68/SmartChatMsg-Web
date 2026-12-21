import { timingSafeEqual } from 'node:crypto';
import { LibraryError } from './library-core.js';

// This is the ESO GetGuildId identity, not a Discord server ID or local slot.
// Keep it textual: valid IDs can exceed JavaScript's safe integer range.
export function normalizeEsoGuildId(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,31}$/.test(value)) {
    throw new LibraryError(400, 'guildId must be a positive decimal ESO guild ID string (1–32 digits, no leading zeros).');
  }
  return value;
}

export function integrationConfiguration({ enabled = false, token = '', guildIds = [] } = {}) {
  // Stale/incomplete optional settings must not disrupt the independent library.
  if (!enabled) return { enabled: false, token: '', guildIds: [] };
  if (typeof token !== 'string' || token.length < 32 || token.length > 512 || !/^[A-Za-z0-9._~+/-]+={0,2}$/.test(token)) {
    throw new Error('SMARTCHATMSG_INTEGRATION_TOKEN must be a server-only bearer token of 32–512 characters without whitespace.');
  }
  if (!Array.isArray(guildIds) || !guildIds.length || guildIds.length > 1000) {
    throw new Error('SMARTCHATMSG_INTEGRATION_GUILD_IDS must list the authorized ESO guild IDs (maximum 1000).');
  }
  try { guildIds = [...new Set(guildIds.map(normalizeEsoGuildId))]; }
  catch { throw new Error('SMARTCHATMSG_INTEGRATION_GUILD_IDS must contain only positive decimal ESO guild IDs (1–32 digits, no leading zeros).'); }
  return { enabled: true, token, guildIds };
}

// Run before buffering the body or calling the database, for every command API method.
// A matching Host/Origin alone is deliberately insufficient authentication.
export function authorizeIntegrationRequest(req, query, config) {
  if (!config.enabled) throw new LibraryError(503, 'GuildSync integration is disabled.');
  const match = typeof req.headers.authorization === 'string'
    && /^Bearer ([A-Za-z0-9._~+/-]+={0,2})$/i.exec(req.headers.authorization);
  const supplied = Buffer.from(match ? match[1] : '');
  const expected = Buffer.from(config.token);
  if (!match || req.headersDistinct?.authorization?.length > 1 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new LibraryError(401, 'A valid GuildSync service bearer credential is required.');
  }
  if (query.getAll('guildId').length !== 1) throw new LibraryError(400, 'Provide exactly one guildId query parameter.');
  const guildId = normalizeEsoGuildId(query.get('guildId'));
  if (!config.guildIds.includes(guildId)) throw new LibraryError(403, 'This service credential is not authorized for the requested ESO guild.');
  return guildId;
}
