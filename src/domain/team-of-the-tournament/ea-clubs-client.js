'use strict';

const EA_BASE_URL = 'https://proclubs.ea.com/api/fc';
const DEFAULT_PLATFORM = 'common-gen5';
const REQUEST_TIMEOUT_MS = 25000;
const MIN_REQUEST_GAP_MS = 750;
const FRIENDLY_CACHE_TTL_MS = 60000;
const MAX_REQUEST_ATTEMPTS = 3;
const FORBIDDEN_COOLDOWN_MS = 5 * 60 * 1000;

let queueTail = Promise.resolve();
let nextRequestAt = 0;
let forbiddenUntil = 0;
const friendlyCache = new Map();
const friendlyInFlight = new Map();
let diagnostics = null;

function setEaDiagnostics(handler) {
  diagnostics = typeof handler === 'function' ? handler : null;
}

function emitDiagnostic(payload) {
  if (!diagnostics) return;
  Promise.resolve(diagnostics({ at: new Date().toISOString(), ...payload })).catch(() => null);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function forbiddenError(deferred = false) {
  const error = new Error(deferred
    ? 'EA-Zugriff wegen HTTP 403 vorübergehend pausiert; keine neue Anfrage gesendet.'
    : 'EA Clubs antwortet mit HTTP 403 (Zugriff verweigert).');
  error.status = 403;
  error.retryAt = forbiddenUntil;
  error.deferred = deferred;
  return error;
}

function retryAfterMs(response, fallback) {
  const value = response.headers?.get?.('retry-after');
  if (!value) return fallback;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const until = Date.parse(value);
  return Number.isFinite(until) ? Math.max(0, until - Date.now()) : fallback;
}

async function runQueued(task) {
  const run = async () => {
    if (Date.now() < forbiddenUntil) throw forbiddenError(true);
    const waitMs = Math.max(0, nextRequestAt - Date.now());
    if (waitMs) await sleep(waitMs);
    if (Date.now() < forbiddenUntil) throw forbiddenError(true);
    try {
      return await task();
    } finally {
      nextRequestAt = Math.max(nextRequestAt, Date.now() + MIN_REQUEST_GAP_MS);
    }
  };
  const current = queueTail.then(run, run);
  queueTail = current.catch(() => null);
  return current;
}

function browserHeaders() {
  return {
    accept: 'application/json, text/plain, */*',
    'accept-language': 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
    'cache-control': 'no-cache',
    pragma: 'no-cache',
    referer: 'https://proclubs.ea.com/',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
    'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  };
}

async function fetchJson(url, context = {}) {
  if (Date.now() < forbiddenUntil) throw forbiddenError(true);
  let lastError = null;
  for (let attempt = 1; attempt <= MAX_REQUEST_ATTEMPTS; attempt += 1) {
    const startedAt = Date.now();
    try {
      emitDiagnostic({ type: 'request_started', attempt, ...context });
      const result = await runQueued(async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        if (typeof timeout.unref === 'function') timeout.unref();
        try {
          const response = await fetch(url, {
            headers: browserHeaders(),
            signal: controller.signal,
          });
          if (!response.ok) {
            if (response.status === 403) {
              forbiddenUntil = Date.now() + Math.max(FORBIDDEN_COOLDOWN_MS, retryAfterMs(response, FORBIDDEN_COOLDOWN_MS));
              console.warn(`[ea-clubs] HTTP 403: EA-Zugriff verweigert; weitere Anfragen pausiert bis ${new Date(forbiddenUntil).toISOString()}.`);
              throw forbiddenError();
            }
            if (response.status === 429) {
              const retryAfter = response.headers?.get?.('retry-after');
              const seconds = Number(retryAfter);
              const until = retryAfter && !Number.isFinite(seconds) ? Date.parse(retryAfter) : 0;
              const pause = retryAfter && Number.isFinite(seconds) ? seconds * 1000
                : (until ? Math.max(0, until - Date.now()) : 30000);
              nextRequestAt = Math.max(nextRequestAt, Date.now() + Math.max(1000, pause));
            }
            const error = new Error(`EA Clubs antwortet mit HTTP ${response.status}.`);
            error.status = response.status;
            throw error;
          }
          return response.json();
        } finally {
          clearTimeout(timeout);
        }
      });
      emitDiagnostic({ type: 'request_succeeded', attempt, durationMs: Date.now() - startedAt, ...context });
      return result;
    } catch (error) {
      lastError = error?.name === 'AbortError'
        ? new Error(`EA Clubs hat nach ${Math.round(REQUEST_TIMEOUT_MS / 1000)} Sekunden nicht geantwortet.`)
        : error;
      emitDiagnostic({
        type: error?.deferred ? 'request_deferred' : error?.name === 'AbortError' ? 'request_timeout' : 'request_failed',
        attempt,
        durationMs: Date.now() - startedAt,
        error: String(lastError?.message || lastError),
        ...context,
      });
      const retryable = error?.name === 'AbortError' || Number(error?.status) >= 500 || error?.status === 429;
      if (!retryable || attempt >= MAX_REQUEST_ATTEMPTS) break;
      await sleep(1000 * attempt * attempt);
    }
  }
  throw lastError || new Error('EA Clubs Anfrage fehlgeschlagen.');
}

async function requestJson(path, params, context = {}) {
  const env = typeof process === 'undefined' ? {} : process.env;
  if (env.LOCO_EA_CONNECT_URL || env.LOCO_EA_CONNECT_READ_TOKEN) {
    if (!env.LOCO_EA_CONNECT_URL || !env.LOCO_EA_CONNECT_READ_TOKEN) throw new Error('EA Connect ist unvollständig konfiguriert: URL und Leseschlüssel werden benötigt.');
    const url = new URL('/v1/ea/' + path, env.LOCO_EA_CONNECT_URL);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('EA Connect benötigt eine HTTPS-URL ohne Zugangsdaten.');
    for (const [key, value] of Object.entries(params || {})) if (value !== null && value !== undefined && value !== '') url.searchParams.set(key, String(value));
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90000);
    timeout.unref?.();
    const startedAt = Date.now();
    try {
      const response = await fetch(url, {headers: {accept: 'application/json', authorization: 'Bearer ' + env.LOCO_EA_CONNECT_READ_TOKEN}, signal: controller.signal, redirect: 'error'});
      let body; try { body = await response.json(); } catch { throw new Error('EA Connect lieferte keine gültige JSON-Antwort.'); }
      if (!response.ok) {
        const status = Number(body.upstreamStatus) || response.status;
        const message = status === 403 ? 'EA Connect: EA verweigert den Zugriff (HTTP 403).'
          : status === 407 ? 'EA Connect: Proxy-Anmeldung fehlgeschlagen (HTTP 407).'
          : response.status === 401 ? 'EA Connect: Leseschlüssel wird nicht akzeptiert (HTTP 401).'
          : 'EA Connect: ' + String(body.error || 'HTTP ' + response.status);
        const error = new Error(message);
        error.status = status; error.retryAt = Number(body.retryAt) || 0; error.code = body.code;
        throw error;
      }
      if (body.source !== 'ea-api' || body.stale !== false || !Object.hasOwn(body, 'data')) throw new Error('EA Connect lieferte keine aktuellen EA-Daten.');
      emitDiagnostic({type: 'connect_request_succeeded', path, durationMs: Date.now()-startedAt, cached: !!body.cached, updatedAt: body.updatedAt, ...context});
      return body.data;
    } catch (error) {
      emitDiagnostic({type: 'connect_request_failed', path, error: error.name === 'AbortError' ? 'EA Connect timeout' : error.message, ...context});
      if (error.name === 'AbortError') throw new Error('EA Connect hat innerhalb von 90 Sekunden nicht geantwortet.');
      throw error;
    } finally { clearTimeout(timeout); }
  }
  const url = new URL(`${EA_BASE_URL}/${path}`);
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== null && value !== undefined && value !== '') url.searchParams.set(key, String(value));
  }
  return fetchJson(url, { path, ...context });
}

function clubArray(payload) {
  if (Array.isArray(payload)) return payload;
  for (const key of ['clubs', 'items', 'results', 'leaderboard']) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  return payload && typeof payload === 'object'
    ? Object.values(payload).filter(value => value && typeof value === 'object')
    : [];
}

function normalizeClub(raw) {
  const clubId = raw?.clubId ?? raw?.club_id ?? raw?.id;
  const name = raw?.name ?? raw?.clubName ?? raw?.club_name ?? raw?.clubInfo?.name;
  if (clubId === null || clubId === undefined || !name) return null;
  return { clubId: String(clubId), name: String(name), raw };
}

async function searchClubs(clubName, platform = DEFAULT_PLATFORM) {
  const payload = await requestJson('allTimeLeaderboard/search', { platform, clubName }, { operation: 'club_search' });
  return clubArray(payload).map(normalizeClub).filter(Boolean);
}

async function resolveClub(clubName, platform = DEFAULT_PLATFORM) {
  const cleanName = String(clubName || '').trim();
  if (!cleanName) return null;
  const clubs = await searchClubs(cleanName, platform);
  const exact = clubs.filter(club => club.name.localeCompare(cleanName, 'de', { sensitivity: 'base' }) === 0);
  if (exact.length === 1) return { ...exact[0], platform };
  if (!exact.length && clubs.length === 1) return { ...clubs[0], platform };
  if (!clubs.length) throw new Error(`EA-Club **${cleanName}** wurde nicht gefunden.`);
  throw new Error(`EA-Clubname **${cleanName}** ist nicht eindeutig. Bitte gib den Namen exakt wie in EA FC ein.`);
}


async function getFriendlyMatches(clubId, platform = DEFAULT_PLATFORM, maxResultCount = 50, options = {}) {
  const cacheKey = `${platform}:${clubId}:${maxResultCount}`;
  if (friendlyInFlight.has(cacheKey)) return friendlyInFlight.get(cacheKey);
  const cached = friendlyCache.get(cacheKey);
  if (!options.fresh && cached && Date.now() - cached.storedAt < FRIENDLY_CACHE_TTL_MS) {
    emitDiagnostic({
      type: 'cache_hit',
      operation: 'friendly_matches',
      clubId: String(clubId),
      platform,
      matchCount: cached.matches.length,
      ageMs: Date.now() - cached.storedAt,
    });
    return cached.matches;
  }

  const work = (async () => {
  const payload = await requestJson('clubs/matches', {
    platform,
    clubIds: clubId,
    matchType: 'friendlyMatch',
    maxResultCount,
  }, {
    operation: 'friendly_matches',
    clubId: String(clubId),
    platform,
  });
  const matches = Array.isArray(payload) ? payload : payload?.matches;
  if (!Array.isArray(matches)) {
    throw new Error('EA lieferte keine gültige Spielliste (unerwartetes Antwortformat statt leerer Historie).');
  }
  friendlyCache.set(cacheKey, { storedAt: Date.now(), matches });
  emitDiagnostic({
    type: 'cache_store',
    operation: 'friendly_matches',
    clubId: String(clubId),
    platform,
    matchCount: matches.length,
  });
  return matches;
  })();
  friendlyInFlight.set(cacheKey, work);
  try { return await work; } finally { friendlyInFlight.delete(cacheKey); }
}

function clearFriendlyMatchCache() {
  friendlyCache.clear();
}

module.exports = {
  DEFAULT_PLATFORM,
  FRIENDLY_CACHE_TTL_MS,
  REQUEST_TIMEOUT_MS,
  clearFriendlyMatchCache,
  getFriendlyMatches,
  resolveClub,
  searchClubs,
  setEaDiagnostics,
};

