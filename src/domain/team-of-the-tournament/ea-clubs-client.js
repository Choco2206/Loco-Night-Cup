'use strict';

const {fetchWithPython,checkPython}=require('../../infrastructure/ea-python-transport');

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
          const response = await fetchWithPython(url, {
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
  if(path==='clubs/matches')params={...params,maxResultCount:Math.min(10,Math.max(1,Number(params?.maxResultCount)||10))};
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

function normalizedClubName(name) {
  return String(name || '').normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de');
}

async function searchClubs(clubName, platform = DEFAULT_PLATFORM, scope = 'all_time') {
  const path = scope === 'current_season' ? 'currentSeasonLeaderboard/search' : 'allTimeLeaderboard/search';
  const payload = await requestJson(path, { platform, clubName, maxResultCount: 100 }, { operation: 'club_search' });
  const unique = new Map();
  for (const raw of clubArray(payload)) {
    const club = normalizeClub(raw);
    if (club && !unique.has(club.clubId)) unique.set(club.clubId, { ...club, platform });
  }
  return [...unique.values()];
}

async function resolveClub(clubName, platform = DEFAULT_PLATFORM) {
  const cleanName = String(clubName || '').normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').trim().replace(/\s+/g, ' ');
  if (!cleanName) return null;
  let clubs = await searchClubs(cleanName, platform);
  const matches = () => clubs.filter(club => normalizedClubName(club.name) === normalizedClubName(cleanName));
  let exact = matches();
  if (exact.length === 1) return exact[0];
  // The all-time index can lag behind a renamed/new club. Do not select a
  // partial match before checking the current-season index as well.
  if (!exact.length) {
    const current = await searchClubs(cleanName, platform, 'current_season');
    const unique = new Map(clubs.map(club => [club.clubId, club]));
    for (const club of current) unique.set(club.clubId, club);
    clubs = [...unique.values()];
    exact = matches();
    if (exact.length === 1) return exact[0];
  }
  if (!clubs.length) throw new Error(`EA-Club **${cleanName}** wurde nicht gefunden. Prüfe den Ingame-Namen und versuche es später erneut.`);
  const error = new Error(`EA liefert mehrere oder nur ähnliche Clubs zu **${cleanName}**. Bitte wähle den richtigen Verein aus.`);
  error.code = 'EA_CLUB_SELECTION_REQUIRED';
  error.candidates = exact.length > 1 ? exact : clubs;
  throw error;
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
  checkPython,
  FRIENDLY_CACHE_TTL_MS,
  REQUEST_TIMEOUT_MS,
  clearFriendlyMatchCache,
  getFriendlyMatches,
  resolveClub,
  searchClubs,
  setEaDiagnostics,
};

