'use strict';

const { isNewYearsEvePause } = require('../events/new-years-eve');

const { GTA_CUP_KEY, GTA_CUP_CHANNEL, replacesSaturdayCup } = require('../events/loco-gta-cup-config');

const { SEASONAL_CUP, SEASONAL_CUP_NAME } = require('../events/bomber-x-loco-config');

const { EVENT_KEYS } = require('../../app/constants');
const { FILES, readJson, updateJson } = require('../../storage');
const { createMessagesDefault, createSettingsDefault } = require('../../storage/defaults');
const { collectValidRealTeams } = require('../events/event-format');
const { drawGroupsForEvent, lockEventFormat } = require('../events/event-lock-service');
const { maybeReleaseNextSlot, scheduleEvent } = require('../groups/group-releases');
const { recalculateCheckinFormat } = require('./checkin-format');
const { readEventData, updateEventData } = require('./checkin-repository');
const { HALLOWEEN_EVENT_KEY, HALLOWEEN_EVENT_DATE, HALLOWEEN_CHECKIN_CHANNEL_ID } = require('../events/bomber-x-loco-config');
const { refreshCheckinMessage } = require('./checkin-panel');
const {
  getDeadlineAt,
  getDrawAt,
  ensureEventCycle,
  getLateWindowUntil,
  getTournamentStartAt,
  toDateOnly,
} = require('./checkin-schedule');

const SAFETY_RECONCILE_INTERVAL_MS = 5 * 60 * 1000;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;
const RECONCILE_SKIP_STATUSES = new Set(['knockout', 'ceremony', 'completed', 'reset']);

let safetyReconcileTimer = null;
let activeClient = null;
let isRunning = false;
const eventTimers = new Map();

function nowIso(now = new Date()) { return now.toISOString(); }
function logStatus(eventKey, status) { console.log(`[checkin-reconcile] ${eventKey} ${status}`); }
function readSettings() { return readJson(FILES.settings, createSettingsDefault()); }
function formatTime(date) {
  if (!date) return 'nicht gesetzt';
  return date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}
function isBomberXLoco(event) { return event?.meta?.eventMode === 'bomber_x_loco'; }
function minimumTeams(settings, event) {
  if (isBomberXLoco(event)) return Number(event.format?.minimumRealTeams || 6);
  return Number(settings.tournament?.minimumRealTeams || event.format?.minimumRealTeams || 8);
}
function currentFormatLabel(event) { return event.format?.size ? `${event.format.size}er Turnier` : 'noch kein gültiges Format'; }
function getValidRealTeamCount(event, now = new Date()) { return collectValidRealTeams(event, now).teams.length; }
function getActiveTeamCount(event) { return Array.isArray(event.checkin?.activeTeamIds) ? event.checkin.activeTeamIds.length : 0; }
function getWaitlistOverflowCount(event) { return Number(event.format?.waitlistCount || 0); }
function drawLabelForEvent(event) { return event.leaguePhase?.phaseType === 'league' ? 'Ligaphasen-Auslosung' : 'Gruppenauslosung'; }

function buildDeadlineMessage(eventKey, event, settings, now = new Date()) {
  const lateDeadlineText = formatTime(getLateWindowUntil(eventKey, event, settings, now));
  const drawText = formatTime(getDrawAt(eventKey, event, settings, now));
  const minimum = minimumTeams(settings, event);
  if (!event.format?.size) {
    return [
      '⚠️ **Aktueller Stand nach offiziellem Anmeldeschluss**', '',
      'Aktuell sind noch nicht genug Teams für den NightCup angemeldet.',
      `Minimum sind ${minimum} Teams.`, '',
      `Teams können sich noch bis ${lateDeadlineText} anmelden.`,
      `Um ${lateDeadlineText} wird final geprüft, ob ein gültiges Format zustande kommt.`,
    ].join('\n');
  }
  return [
    '✅ **Aktueller Stand nach offiziellem Anmeldeschluss**', '',
    `Aktuelles Format: ${currentFormatLabel(event)}`, '',
    `Teams können sich noch bis ${lateDeadlineText} anmelden.`,
    `Um ${lateDeadlineText} wird final geprüft, welches Format zustande kommt.`, '',
    `🎲 Die ${drawLabelForEvent(event)} findet um ${drawText} statt.`,
  ].join('\n');
}

function buildFinalCancelledMessage(event, settings, now = new Date()) {
  const minimum = minimumTeams(settings, event);
  const validTeamCount = getValidRealTeamCount(event, now);
  if (isBomberXLoco(event)) {
    const title = event.eventKey === HALLOWEEN_EVENT_KEY ? SEASONAL_CUP_NAME : 'Bomber X Loco Cup';
    return [
      `❌ **${title} abgesagt**`, '',
      'Zum offiziellen Anmeldeschluss sind leider nicht genug Teams für ein gültiges Turnierformat zusammengekommen.', '',
      `Mindestanzahl: **${minimum} Teams**`,
      `Aktuell gültige Teams: **${validTeamCount}**`, '',
      `Der ${title} kann daher leider nicht stattfinden.`,
    ].join('\n');
  }
  return [
    '❌ **Night Cup abgesagt**', '',
    'Nach Ende des Late-Check-ins sind leider nicht genug Teams für ein gültiges Turnierformat zusammengekommen.', '',
    `Mindestanzahl: **${minimum} Teams**`,
    `Aktuell gültige Teams: **${validTeamCount}**`, '',
    'Der heutige Night Cup findet daher nicht statt.',
  ].join('\n');
}

function buildFinalReadyMessage(eventKey, event, settings, now = new Date()) {
  const waitlistCount = getWaitlistOverflowCount(event);
  if (isBomberXLoco(event)) {
    const title = event.eventKey === HALLOWEEN_EVENT_KEY ? SEASONAL_CUP_NAME : 'Bomber X Loco Cup';
    const drawTime = getDrawAt(eventKey, event, settings, now)?.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
    const attendanceTime = '20:55';
    return [
      `✅ **${title} findet statt**`, '',
      'Der offizielle Anmeldeschluss ist erreicht. Die Anmeldung ist geschlossen.', '',
      `Finales Format: **${currentFormatLabel(event)}**`,
      `Aktive Teams: **${getActiveTeamCount(event)}**`,
      `Warteliste/Überschuss: **${waitlistCount}**`, '',
      `🎲 Die Gruppenauslosung startet um **${drawTime} Uhr**.`,
      `✅ Danach läuft in jeder Gruppe die Anwesenheitsabfrage bis **${attendanceTime} Uhr**.`,
      '🚀 Turnierstart ist um **21:00 Uhr**.',
    ].join('\n');
  }
  return [
    '✅ **Night Cup findet statt**', '',
    'Der Late-Check-in ist beendet.', '',
    `Finales Format: **${currentFormatLabel(event)}**`,
    `Aktive Teams: **${getActiveTeamCount(event)}**`,
    `Warteliste/Überschuss: **${waitlistCount}**`, '',
    `Die ${drawLabelForEvent(event)} startet in **5 Minuten**.`,
  ].join('\n');
}

function isBefore(date, now) { return date && now.getTime() < date.getTime(); }
function isReached(date, now) { return date && now.getTime() >= date.getTime(); }
function clearEventTimer(eventKey) {
  const timer = eventTimers.get(eventKey);
  if (timer) clearTimeout(timer);
  eventTimers.delete(eventKey);
}
function setEventTimer(client, eventKey, targetAt) {
  clearEventTimer(eventKey);
  if (!targetAt) return;
  const delay = Math.max(0, new Date(targetAt).getTime() - Date.now());
  const timer = setTimeout(async () => {
    clearEventTimer(eventKey);
    await reconcileCheckinEvent(eventKey, client).catch(error => {
      console.warn(`[checkin-reconcile] ${eventKey}: scheduled reconcile failed: ${error.message}`);
    });
    scheduleCheckinEvent(client, eventKey);
  }, Math.min(delay, MAX_TIMEOUT_MS));
  if (typeof timer.unref === 'function') timer.unref();
  eventTimers.set(eventKey, timer);
}

function getNextTarget(event, dates, now) {
  const candidates = [];
  if (['idle', 'checkin', 'checkin_open'].includes(event.status)) candidates.push(dates.deadlineAt);
  if (['idle', 'checkin', 'checkin_open', 'deadline_reached', 'checkin_closed'].includes(event.status)) {
    candidates.push(dates.lateWindowUntil, dates.drawAt);
  }
  if (['draw_ready', 'groups', 'groups_running'].includes(event.status)) candidates.push(dates.drawAt, dates.startAt);
  candidates.push(dates.resetAt);
  return candidates.filter(date => date && date.getTime() > now.getTime()).sort((a, b) => a.getTime() - b.getTime())[0] || null;
}

function repairEventCycle(eventKey, settings, now) {
  let changed = false;
  let eventAfter = null;
  updateEventData(eventKey, event => {
    changed = ensureEventCycle(eventKey, event, settings, now);
    if (changed) event.meta = { ...(event.meta || {}), updatedAt: nowIso(now) };
    eventAfter = event;
    return event;
  });
  if (changed) console.log(`[checkin-reconcile] ${eventKey} cycle_repaired`);
  return { changed, event: eventAfter || readEventData(eventKey) };
}

function scheduleCheckinEvent(client, eventKey, now = new Date()) {
  if (eventKey === HALLOWEEN_EVENT_KEY && !SEASONAL_CUP.enabled) { clearEventTimer(eventKey); return null; }
  const settings = readSettings();
  const repaired = repairEventCycle(eventKey, settings, now);
  const event = repaired.event;
  if (RECONCILE_SKIP_STATUSES.has(event.status) && event.status !== 'reset') {
    clearEventTimer(eventKey);
    return null;
  }
  const dates = {
    deadlineAt: getDeadlineAt(eventKey, event, settings, now),
    lateWindowUntil: getLateWindowUntil(eventKey, event, settings, now),
    drawAt: getDrawAt(eventKey, event, settings, now),
    startAt: getTournamentStartAt(eventKey, event, settings, now),
    resetAt: event.schedule?.resetAt ? new Date(event.schedule.resetAt) : null,
  };
  const target = getNextTarget(event, dates, now);
  setEventTimer(client, eventKey, target);
  if (target) console.log(`[checkin-reconcile] ${eventKey} scheduled ${target.toISOString()}`);
  return target;
}

function markCheckinOpen(eventKey, now) {
  let changed = false;
  let eventAfter = null;
  updateEventData(eventKey, event => {
    if (!['idle', 'checkin'].includes(event.status)) { eventAfter = event; return event; }
    event.status = 'checkin_open';
    event.checkin = { ...(event.checkin || {}), isOpen: true, openedAt: event.checkin?.openedAt || nowIso(now) };
    event.meta = { ...(event.meta || {}), updatedAt: nowIso(now) };
    changed = true;
    eventAfter = event;
    return event;
  });
  if (changed) logStatus(eventKey, 'checkin_open');
  return { changed, event: eventAfter || readEventData(eventKey) };
}

async function getCheckinChannel(client, eventKey, settings) {
  const channelId = eventKey === GTA_CUP_KEY ? GTA_CUP_CHANNEL : eventKey === HALLOWEEN_EVENT_KEY
    ? HALLOWEEN_CHECKIN_CHANNEL_ID || settings.channels?.checkinChannelIds?.[eventKey]
    : settings.channels?.checkinChannelIds?.[eventKey];
  if (!client || !channelId) return null;
  const channel = await client.channels.fetch(channelId).catch(() => null);
  return channel?.send ? channel : null;
}
async function fetchMessage(channel, messageId) {
  if (!channel || !messageId) return null;
  return channel.messages.fetch(messageId).catch(() => null);
}
async function upsertStatusMessage(client, eventKey, content) {
  const settings = readSettings();
  const channel = await getCheckinChannel(client, eventKey, settings);
  if (!channel) {
    console.warn(`[checkin-reconcile] ${eventKey}: check-in channel missing for status message`);
    return null;
  }
  const messages = readJson(FILES.messages, createMessagesDefault());
  const state = messages.checkins?.[eventKey] || {};
  const staleChannel = state.channelId && String(state.channelId) !== String(channel.id);
  let message = staleChannel ? null : await fetchMessage(channel, state.summaryMessageId);
  const payload = { content, allowedMentions: { parse: [] } };
  if (message) message = await message.edit(payload);
  else message = await channel.send(payload);
  updateJson(FILES.messages, createMessagesDefault(), current => {
    current.checkins = current.checkins || {};
    current.checkins[eventKey] = current.checkins[eventKey] || {};
    current.checkins[eventKey].channelId = channel.id;
    current.checkins[eventKey].summaryMessageId = message.id;
    current.checkins[eventKey].updatedAt = nowIso();
    if (!current.checkins[eventKey].createdAt) current.checkins[eventKey].createdAt = nowIso();
    return current;
  });
  return message;
}

function markFinalStatusMessagePosted(eventKey, finalState, now = new Date()) {
  return updateEventData(eventKey, event => {
    event.checkin = { ...(event.checkin || {}), finalStatusMessagePostedAt: nowIso(now), finalStatusMessageState: finalState };
    event.meta = { ...(event.meta || {}), updatedAt: nowIso(now) };
    return event;
  });
}

function markDeadlineReached(eventKey, settings, now) {
  let changed = false;
  let eventAfter = null;
  updateEventData(eventKey, event => {
    if (event.format?.lockedAt || RECONCILE_SKIP_STATUSES.has(event.status) || ['groups', 'groups_running'].includes(event.status)) {
      eventAfter = event; return event;
    }
    recalculateCheckinFormat(event, settings, now);
    if (event.status !== 'deadline_reached') {
      event.status = 'deadline_reached';
      event.checkin = { ...(event.checkin || {}), isOpen: true, deadlineReachedAt: event.checkin?.deadlineReachedAt || nowIso(now) };
      event.meta = { ...(event.meta || {}), updatedAt: nowIso(now) };
      changed = true;
    }
    eventAfter = event;
    return event;
  });
  if (changed) logStatus(eventKey, 'deadline_reached');
  return { changed, event: eventAfter || readEventData(eventKey) };
}

function markCheckinClosed(eventKey, settings, now) {
  let changed = false;
  let eventAfter = null;
  updateEventData(eventKey, event => {
    if (['cancelled', 'draw_ready', 'groups', 'groups_running'].includes(event.status) || RECONCILE_SKIP_STATUSES.has(event.status)) {
      eventAfter = event; return event;
    }
    recalculateCheckinFormat(event, settings, now);
    if (event.status !== 'checkin_closed' || event.checkin?.isOpen !== false) {
      event.status = 'checkin_closed';
      event.checkin = {
        ...(event.checkin || {}), isOpen: false,
        closedAt: event.checkin?.closedAt || nowIso(now), finalizedAt: event.checkin?.finalizedAt || nowIso(now),
        finalizationStatus: 'checking',
      };
      event.meta = { ...(event.meta || {}), updatedAt: nowIso(now) };
      changed = true;
    }
    eventAfter = event;
    return event;
  });
  if (changed) logStatus(eventKey, 'checkin_closed');
  return { changed, event: eventAfter || readEventData(eventKey) };
}

function cancelEventAfterLate(eventKey, settings, now) {
  let eventAfter = null;
  updateEventData(eventKey, event => {
    recalculateCheckinFormat(event, settings, now);
    const validRealTeamCount = getValidRealTeamCount(event, now);
    event.status = 'cancelled';
    event.checkin = {
      ...(event.checkin || {}), isOpen: false,
      closedAt: event.checkin?.closedAt || nowIso(now), finalizedAt: event.checkin?.finalizedAt || nowIso(now),
      finalizationStatus: 'cancelled_not_enough_teams',
    };
    event.format = {
      ...(event.format || {}), realTeamCount: validRealTeamCount, activeRealTeamCount: 0,
      waitlistCount: 0, lockedAt: null, lockedByUserId: null, participants: [],
    };
    event.meta = { ...(event.meta || {}), updatedAt: nowIso(now) };
    eventAfter = event;
    return event;
  });
  logStatus(eventKey, 'cancelled');
  return eventAfter || readEventData(eventKey);
}

function markDrawReady(eventKey, now) {
  let eventAfter = null;
  updateEventData(eventKey, event => {
    event.status = 'draw_ready';
    event.checkin = {
      ...(event.checkin || {}), isOpen: false,
      closedAt: event.checkin?.closedAt || nowIso(now), finalizedAt: event.checkin?.finalizedAt || nowIso(now),
      finalizationStatus: 'draw_ready',
    };
    event.meta = { ...(event.meta || {}), updatedAt: nowIso(now) };
    eventAfter = event;
    return event;
  });
  logStatus(eventKey, 'draw_ready');
  return eventAfter || readEventData(eventKey);
}

function finalizeAfterLate(eventKey, settings, now) {
  const current = readEventData(eventKey);
  if (current.status === 'cancelled' || current.status === 'draw_ready' || ['groups', 'groups_running'].includes(current.status)) {
    return { changed: false, event: current, finalState: current.status };
  }
  const closed = markCheckinClosed(eventKey, settings, now);
  const afterClose = closed.event;
  if (getValidRealTeamCount(afterClose, now) < minimumTeams(settings, afterClose)) {
    const cancelled = cancelEventAfterLate(eventKey, settings, now);
    return { changed: true, event: cancelled, finalState: 'cancelled' };
  }
  if (afterClose.format?.lockedAt) {
    const ready = markDrawReady(eventKey, now);
    return { changed: true, event: ready, finalState: 'draw_ready' };
  }
  updateEventData(eventKey, event => recalculateCheckinFormat(event, settings, now));
  const recalculated = readEventData(eventKey);
  if (getValidRealTeamCount(recalculated, now) < minimumTeams(settings, recalculated) || !recalculated.format?.size) {
    const cancelled = cancelEventAfterLate(eventKey, settings, now);
    return { changed: true, event: cancelled, finalState: 'cancelled' };
  }
  try {
    lockEventFormat(eventKey, 'auto-checkin-finalizer', now);
  } catch (error) {
    console.warn(`[checkin-reconcile] ${eventKey}: final format lock failed: ${error.message}`);
    const cancelled = cancelEventAfterLate(eventKey, settings, now);
    return { changed: true, event: cancelled, finalState: 'cancelled' };
  }
  const ready = markDrawReady(eventKey, now);
  return { changed: true, event: ready, finalState: 'draw_ready' };
}

function markGroupsRunning(eventKey, now) {
  let changed = false;
  let eventAfter = null;
  updateEventData(eventKey, event => {
    if (event.status !== 'groups') { eventAfter = event; return event; }
    event.status = 'groups_running';
    event.meta = { ...(event.meta || {}), updatedAt: nowIso(now) };
    changed = true;
    eventAfter = event;
    return event;
  });
  if (changed) logStatus(eventKey, 'groups_running');
  return { changed, event: eventAfter || readEventData(eventKey) };
}

async function maybeDrawGroups({ client, eventKey, event, drawAt, now }) {
  if (!isReached(drawAt, now)) return { changed: false, event };
  if (event.status !== 'draw_ready') return { changed: false, event };
  if (!event.format?.lockedAt || event.groups?.status !== 'not_created') return { changed: false, event };
  try {
    const result = await drawGroupsForEvent({ eventKey, actorUserId: 'auto-checkin-reconcile', client, now });
    const running = markGroupsRunning(eventKey, now);
    return { changed: true, event: running.event || result.event };
  } catch (error) {
    console.warn(`[checkin-reconcile] ${eventKey}: auto draw failed: ${error.message}`);
    return { changed: false, event };
  }
}

async function maybeStartGroups({ client, eventKey, event, startAt, now }) {
  if (!['groups', 'groups_running'].includes(event.status)) return { changed: false, event };
  if (!event.groups?.groups || !Object.keys(event.groups.groups).length) return { changed: false, event };
  if (!isReached(startAt, now)) {
    scheduleEvent(client, eventKey);
    return { changed: false, event };
  }
  const running = event.status === 'groups' ? markGroupsRunning(eventKey, now) : { changed: false, event };
  await maybeReleaseNextSlot(client, eventKey, now).catch(error => {
    console.warn(`[checkin-reconcile] ${eventKey}: auto group release failed: ${error.message}`);
  });
  scheduleEvent(client, eventKey);
  return { changed: running.changed, event: running.event };
}

async function reconcileCheckinEvent(eventKey, client = activeClient, now = new Date()) {
  const settings = readSettings();
  const repaired = repairEventCycle(eventKey, settings, now);
  const event = repaired.event;
  if (isNewYearsEvePause(eventKey, event.cycle?.eventDate, now)) {
    if (repaired.changed) await refreshCheckinMessage(eventKey, client);
    return { changed: repaired.changed, event };
  }
  if (eventKey === HALLOWEEN_EVENT_KEY && !SEASONAL_CUP.enabled) return { changed: repaired.changed, event };
  if (eventKey === HALLOWEEN_EVENT_KEY && event.cycle?.eventDate === HALLOWEEN_EVENT_DATE
      && (repaired.changed || !event.meta?.christmasPanelRefreshedAt)) {
    await refreshCheckinMessage(eventKey, client);
    if (event.checkin?.finalStatusMessagePostedAt) await upsertStatusMessage(client, eventKey, buildFinalReadyMessage(eventKey, event, settings, now));
    updateEventData(eventKey, current => {
      current.meta = { ...current.meta, christmasPanelRefreshedAt: nowIso(now) };
      return current;
    });
  }
  if (replacesSaturdayCup(eventKey, event.cycle?.eventDate, now)) {
    if (repaired.changed) await refreshCheckinMessage(eventKey, client);
    return { changed: repaired.changed, event };
  }
  if (SEASONAL_CUP.enabled && eventKey === 'saturday' && event.cycle?.eventDate === HALLOWEEN_EVENT_DATE) {
    const today = toDateOnly(now) === HALLOWEEN_EVENT_DATE;
    if (repaired.changed || (today && !event.meta?.christmasTodayNoticeAt)) {
      const posted = await refreshCheckinMessage(eventKey, client);
      if (today && posted) updateEventData(eventKey, current => {
        current.meta = { ...(current.meta || {}), christmasTodayNoticeAt: nowIso(now) };
        return current;
      });
    }
    return { changed: repaired.changed, event };
  }
  if (RECONCILE_SKIP_STATUSES.has(event.status) || event.status === 'cancelled') return { changed: false, event };
  const deadlineAt = getDeadlineAt(eventKey, event, settings, now);
  const lateWindowUntil = getLateWindowUntil(eventKey, event, settings, now);
  const drawAt = getDrawAt(eventKey, event, settings, now);
  const startAt = getTournamentStartAt(eventKey, event, settings, now);
  if (['groups', 'groups_running'].includes(event.status)) return maybeStartGroups({ client, eventKey, event, startAt, now });
  let latest = event;
  let changed = repaired.changed;
  if (isBefore(deadlineAt, now)) {
    const open = markCheckinOpen(eventKey, now);
    latest = open.event;
    changed = changed || open.changed;
    if (changed) await refreshCheckinMessage(eventKey, client).catch(error => {
      console.warn(`[checkin-reconcile] ${eventKey}: check-in refresh failed: ${error.message}`);
    });
    return { changed, event: latest };
  }
  if (isReached(deadlineAt, now) && isBefore(lateWindowUntil, now)) {
    const deadline = markDeadlineReached(eventKey, settings, now);
    latest = deadline.event;
    changed = changed || deadline.changed;
    if (deadline.changed) await upsertStatusMessage(client, eventKey, buildDeadlineMessage(eventKey, latest, settings, now));
  }
  if (isReached(lateWindowUntil, now)) {
    const final = finalizeAfterLate(eventKey, settings, now);
    latest = final.event;
    changed = changed || final.changed;
    if (final.changed || !latest.checkin?.finalStatusMessagePostedAt) {
      const message = final.finalState === 'cancelled'
        ? buildFinalCancelledMessage(latest, settings, now)
        : buildFinalReadyMessage(eventKey, latest, settings, now);
      const posted = await upsertStatusMessage(client, eventKey, message);
      if (posted) {
        latest = markFinalStatusMessagePosted(eventKey, final.finalState, now);
        changed = true;
      }
    }
  }
  const draw = await maybeDrawGroups({ client, eventKey, event: latest, drawAt, now });
  latest = draw.event;
  changed = changed || draw.changed;
  if (changed) await refreshCheckinMessage(eventKey, client).catch(error => {
    console.warn(`[checkin-reconcile] ${eventKey}: check-in refresh failed: ${error.message}`);
  });
  return { changed, event: latest };
}

async function reconcileAllCheckins(client = activeClient, now = new Date()) {
  if (isRunning) return { skipped: true };
  isRunning = true;
  const results = [];
  try {
    for (const eventKey of EVENT_KEYS) {
      const result = await reconcileCheckinEvent(eventKey, client, now).catch(error => {
        console.warn(`[checkin-reconcile] ${eventKey}: failed: ${error.message}`);
        return { changed: false, error };
      });
      results.push({ eventKey, ...result });
    }
    return { skipped: false, results };
  } finally { isRunning = false; }
}

function scheduleAllCheckins(client = activeClient, now = new Date()) {
  for (const eventKey of EVENT_KEYS) scheduleCheckinEvent(client, eventKey, now);
}
function startCheckinReconcile(client) {
  if (safetyReconcileTimer) {
    activeClient = client || activeClient;
    return safetyReconcileTimer;
  }
  activeClient = client;
  for (const eventKey of EVENT_KEYS) clearEventTimer(eventKey);
  reconcileAllCheckins(client).catch(error => {
    console.warn(`[checkin-reconcile] startup reconcile failed: ${error.message}`);
  }).finally(() => { scheduleAllCheckins(client); });
  safetyReconcileTimer = setInterval(() => {
    reconcileAllCheckins(client).catch(error => {
      console.warn(`[checkin-reconcile] safety reconcile failed: ${error.message}`);
    }).finally(() => { scheduleAllCheckins(client); });
  }, SAFETY_RECONCILE_INTERVAL_MS);
  if (typeof safetyReconcileTimer.unref === 'function') safetyReconcileTimer.unref();
  console.log(`[checkin-reconcile] started scheduled timers with safety every ${SAFETY_RECONCILE_INTERVAL_MS / 1000}s`);
  return safetyReconcileTimer;
}
function stopCheckinReconcile() {
  if (safetyReconcileTimer) clearInterval(safetyReconcileTimer);
  safetyReconcileTimer = null;
  for (const eventKey of EVENT_KEYS) clearEventTimer(eventKey);
}

module.exports = {
  SAFETY_RECONCILE_INTERVAL_MS,
  reconcileAllCheckins,
  reconcileCheckinEvent,
  scheduleAllCheckins,
  scheduleCheckinEvent,
  startCheckinReconcile,
  stopCheckinReconcile,
};
