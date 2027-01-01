'use strict';

const { isNewYearsEvePause } = require('../events/new-years-eve');

const { isChristmasCooperation } = require('../events/christmas-cooperation');
const { getDateScheduleOverride } = require('../events/date-schedule-overrides');

const { isGtaCupCancelled, GTA_CUP_KEY, GTA_CUP_DATE, GTA_CUP_SIZES, replacesSaturdayCup } = require('../events/loco-gta-cup-config');

const { SEASONAL_CUP_NAME } = require('../events/bomber-x-loco-config');

const CHECKIN_EVENT_STATUSES = [
  'idle', 'checkin', 'checkin_open', 'deadline_reached', 'checkin_closed', 'draw_ready', 'cancelled', 'reset',
];

const EVENT_WEEKDAY_INDEX = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};

const DEFAULT_TIMEZONE = 'Europe/Berlin';
const {
  BOMBER_X_LOCO_FORMAT_SIZES,
  SEASONAL_CUP,
  HALLOWEEN_EVENT_DATE,
  HALLOWEEN_EVENT_KEY,
  buildBomberXLocoSchedule,
  isBomberXLocoDate,
} = require('../events/bomber-x-loco-config');
const { LOCO_ZWERGEN_CUP_FORMAT_SIZES, isLocoZwergenCupDate } = require('../events/loco-zwergen-cup-config');

function getTimeZone(settings, event = {}) {
  return event.cycle?.timezone || settings.timeProfiles?.timezone || DEFAULT_TIMEZONE;
}

function getProfileForEvent(eventKey, settings, event = {}, now = new Date()) {
  const profileKey = settings.timeProfiles?.eventProfiles?.[eventKey] || event.schedule?.profile || 'early';
  const profile = settings.timeProfiles?.profiles?.[profileKey] || null;
  const override = getDateScheduleOverride(eventKey, getEventDateValue(eventKey, event, now, settings));
  return override ? { ...(profile || {}), ...override } : profile;
}

function pad2(value) { return String(value).padStart(2, '0'); }

function toDateOnly(date, timeZone = DEFAULT_TIMEZONE) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function getZonedWeekday(date, timeZone = DEFAULT_TIMEZONE) {
  const value = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(date);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(value);
}

function getTimeZoneOffsetMinutes(timeZone, date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, timeZoneName: 'shortOffset', hour: '2-digit',
  }).formatToParts(date);
  const zone = parts.find(part => part.type === 'timeZoneName')?.value || 'GMT';
  const match = zone.match(/^GMT(?:(?<sign>[+-])(?<hours>\d{1,2})(?::(?<minutes>\d{2}))?)?$/);
  if (!match) return 0;
  const sign = match.groups.sign === '-' ? -1 : 1;
  return sign * (Number(match.groups.hours || 0) * 60 + Number(match.groups.minutes || 0));
}

function parseDateTime(dateValue, timeValue, addDay = false, timeZone = DEFAULT_TIMEZONE) {
  if (!dateValue || !timeValue) return null;
  const [year, month, day] = dateValue.split('-').map(Number);
  const [hour, minute] = timeValue.split(':').map(Number);
  if (![year, month, day, hour, minute].every(Number.isFinite)) return null;

  const utcMs = Date.UTC(year, month - 1, day, hour, minute, 0);
  let offset = getTimeZoneOffsetMinutes(timeZone, new Date(utcMs));
  let parsed = new Date(utcMs - offset * 60 * 1000);
  offset = getTimeZoneOffsetMinutes(timeZone, parsed);
  parsed = new Date(utcMs - offset * 60 * 1000);
  if (addDay) parsed.setUTCDate(parsed.getUTCDate() + 1);
  return parsed;
}

function getCycleResetAt(eventDate, timeZone = DEFAULT_TIMEZONE) {
  return parseDateTime(eventDate, eventDate === '2026-12-31' ? '12:00' : '07:00', true, timeZone);
}

function isActiveCycle(event = {}) {
  if (event.cycle?.eventDate) return true;
  if (event.status && !['idle', 'reset', 'cancelled', 'completed'].includes(event.status)) return true;
  if (event.checkin?.isOpen === true) return true;
  if ((event.checkin?.entries || []).length) return true;
  if ((event.checkin?.activeTeamIds || []).length) return true;
  if ((event.checkin?.waitlistTeamIds || []).length) return true;
  if (event.format?.lockedAt) return true;
  if (event.groups?.status && event.groups.status !== 'not_created') return true;
  if (event.knockout?.status && event.knockout.status !== 'not_created') return true;
  return false;
}

function getCurrentCycleDateValue(eventKey, event = {}, now = new Date(), settings = {}) {
  const targetDay = EVENT_WEEKDAY_INDEX[eventKey];
  if (targetDay === undefined) return null;
  const timeZone = getTimeZone(settings, event);
  const zonedDay = getZonedWeekday(now, timeZone);
  const previousDiffDays = -((zonedDay - targetDay + 7) % 7);
  const previousDate = new Date(now);
  previousDate.setUTCDate(previousDate.getUTCDate() + previousDiffDays);
  const previousDateValue = toDateOnly(previousDate, timeZone);
  const resetAt = getCycleResetAt(previousDateValue, timeZone);
  if (resetAt && now.getTime() < resetAt.getTime()) return previousDateValue;
  const nextDate = new Date(previousDate);
  nextDate.setUTCDate(nextDate.getUTCDate() + 7);
  return toDateOnly(nextDate, timeZone);
}

function getEventDateValue(eventKey, event = {}, now = new Date(), settings = {}) {
  if (eventKey === GTA_CUP_KEY) return GTA_CUP_DATE;
  if (eventKey === HALLOWEEN_EVENT_KEY) return HALLOWEEN_EVENT_DATE;
  const timeZone = getTimeZone(settings, event);
  if (event.cycle?.eventDate) {
    // Keep the delayed New Year tournament intact until its normal ceremony cleanup.
    if (eventKey === 'thursday' && event.cycle.eventDate === '2026-12-31'
        && ['groups', 'groups_running', 'knockout', 'ceremony', 'completed'].includes(event.status)) {
      return event.cycle.eventDate;
    }
    const resetAt = getCycleResetAt(event.cycle.eventDate, timeZone);
    if (!resetAt || now.getTime() < resetAt.getTime()) return event.cycle.eventDate;
  }
  return getCurrentCycleDateValue(eventKey, event, now, settings);
}

function getScheduleDate(eventKey, event, settings, explicitField, profileField, scheduleField, nextDayField = null, now = new Date()) {
  if (event.schedule?.[explicitField]) {
    const explicit = new Date(event.schedule[explicitField]);
    if (!Number.isNaN(explicit.getTime())) return explicit;
  }
  const profile = getProfileForEvent(eventKey, settings, event, now);
  const dateValue = getEventDateValue(eventKey, event, now, settings);
  const timeValue = profile?.[profileField] || event.schedule?.[scheduleField];
  const addDay = Boolean(nextDayField) && (profile?.[nextDayField] === true || event.schedule?.[nextDayField] === true);
  return parseDateTime(dateValue, timeValue, addDay, getTimeZone(settings, event));
}

function buildCycleKey(eventKey, eventDate) { return eventDate ? `${eventKey}_${eventDate}` : null; }

function getPlannedSchedule(eventKey, event, settings, now = new Date()) {
  const profile = getProfileForEvent(eventKey, settings, event, now);
  const eventDate = getEventDateValue(eventKey, event, now, settings);
  const timeZone = getTimeZone(settings, event);

  if (isBomberXLocoDate(eventKey, eventDate)) {
    return buildBomberXLocoSchedule(eventDate, eventKey);
  }

  const normalSchedule = {
    cycleKey: buildCycleKey(eventKey, eventDate),
    eventDate,
    timeZone,
    deadlineAt: parseDateTime(eventDate, profile?.deadlineTime || event.schedule?.deadlineTime, profile?.deadlineIsNextDay === true || event.schedule?.deadlineIsNextDay === true, timeZone),
    lateWindowUntil: parseDateTime(eventDate, profile?.lateWindowUntilTime || event.schedule?.lateWindowUntilTime, profile?.lateWindowIsNextDay === true || event.schedule?.lateWindowIsNextDay === true, timeZone),
    drawAt: parseDateTime(eventDate, profile?.drawTime || event.schedule?.drawTime, profile?.drawIsNextDay === true || event.schedule?.drawIsNextDay === true, timeZone),
    tournamentStartAt: parseDateTime(eventDate, profile?.tournamentStartTime || event.schedule?.tournamentStartTime, profile?.startIsNextDay === true || event.schedule?.startIsNextDay === true, timeZone),
    resetAt: getCycleResetAt(eventDate, timeZone),
    eventMode: isLocoZwergenCupDate(eventKey, eventDate) ? 'loco_zwergen_cup' : 'night_cup',
  };
  return normalSchedule;
}

function resetToOpenCheckinCycle(event) {
  event.status = 'checkin_open';
  event.format = { ...(event.format || {}), size: null, realTeamCount: 0, byeCount: 0, activeByeCount: 0, waitlistByeCount: 0, waitlistCount: 0, lockedAt: null, lockedByUserId: null, participants: [] };
  event.checkin = { ...(event.checkin || {}), isOpen: true, closedAt: null, entries: [], activeTeamIds: [], waitlistTeamIds: [], lateLeaveBans: [], finalStatusMessagePostedAt: null, finalStatusMessageState: null };
  event.byes = [];
  event.groups = { status: 'not_created', drawnAt: null, drawnBy: null, groups: {} };
  event.leaguePhase = {
    phaseType: null, status: 'not_created', participants: [], slots: [], matchdays: [], standings: [],
    currentMatchday: 0, roleId: null, overviewChannelId: null, resultsChannelId: null,
    videoChannelId: null, calculationChannelId: null, qualificationAuditMessageId: null,
    qualificationAuditPostedAt: null, transitionStatus: 'not_started', messages: {},
  };
  event.knockout = { status: 'not_created', createdAt: null, source: { qualifiedRule: null, avoidSameGroupRematches: true }, rounds: {} };
}

function ensureEventCycle(eventKey, event, settings, now = new Date()) {
  const previousEventDate = event.cycle?.eventDate || null;
  const previousResetAt = previousEventDate ? getCycleResetAt(previousEventDate, getTimeZone(settings, event)) : null;
  const planned = getPlannedSchedule(eventKey, event, settings, now);
  if (!planned.eventDate) return false;
  const switchedCycle = Boolean(previousEventDate && previousEventDate !== planned.eventDate && previousResetAt && now.getTime() >= previousResetAt.getTime());

  let changed = false;
  event.cycle = event.cycle || {};
  event.schedule = event.schedule || {};
  event.reset = event.reset || {};
  event.meta = event.meta || {};
  event.format = event.format || {};

  const next = {
    cycleKey: planned.cycleKey, eventDate: planned.eventDate, timezone: planned.timeZone,
    deadlineAt: planned.deadlineAt?.toISOString() || null, lateWindowUntil: planned.lateWindowUntil?.toISOString() || null,
    drawAt: planned.drawAt?.toISOString() || null, tournamentStartAt: planned.tournamentStartAt?.toISOString() || null,
    resetAt: planned.resetAt?.toISOString() || null,
  };

  if (event.meta.eventMode !== planned.eventMode) { event.meta.eventMode = planned.eventMode; changed = true; }
  const allowedSizes = eventKey === GTA_CUP_KEY ? GTA_CUP_SIZES : planned.eventMode === 'bomber_x_loco'
    ? BOMBER_X_LOCO_FORMAT_SIZES
    : planned.eventMode === 'loco_zwergen_cup'
      ? LOCO_ZWERGEN_CUP_FORMAT_SIZES
      : (settings.tournament?.allowedSizes || [8, 16, 24, 32]);
  if (JSON.stringify(event.format.allowedSizes) !== JSON.stringify(allowedSizes)) { event.format.allowedSizes = [...allowedSizes]; changed = true; }
  if (planned.eventMode === 'bomber_x_loco' && Number(event.format.minimumRealTeams) !== 6) { event.format.minimumRealTeams = 6; changed = true; }

  for (const [field, value] of Object.entries({ cycleKey: next.cycleKey, eventDate: next.eventDate, timezone: next.timezone })) {
    if (event.cycle[field] !== value) { event.cycle[field] = value; changed = true; }
  }
  for (const field of ['deadlineAt', 'lateWindowUntil', 'drawAt', 'tournamentStartAt', 'resetAt']) {
    if (event.schedule[field] !== next[field]) { event.schedule[field] = next[field]; changed = true; }
  }
  if (event.reset.resetAt !== next.resetAt) { event.reset.resetAt = next.resetAt; changed = true; }

  if (isNewYearsEvePause(eventKey, planned.eventDate, now) || isChristmasCooperation(eventKey, planned.eventDate) || (eventKey === GTA_CUP_KEY && isGtaCupCancelled(now)) || (eventKey === HALLOWEEN_EVENT_KEY && !SEASONAL_CUP.enabled)) {
    if (event.status !== 'cancelled' || event.checkin?.isOpen !== false) {
      event.status = 'cancelled';
      event.checkin = { ...event.checkin, isOpen: false };
      changed = true;
    }
    return changed;
  }

  const preserveActiveTestTournament = event.meta?.testMode === true
    && Object.keys(event.groups?.groups || {}).length > 0
    && !['not_created', 'reset'].includes(event.groups?.status);

  if (switchedCycle && !preserveActiveTestTournament) { resetToOpenCheckinCycle(event); changed = true; }
  else if (!preserveActiveTestTournament && planned.deadlineAt && now.getTime() < planned.deadlineAt.getTime() && !['checkin', 'checkin_open'].includes(event.status)) { resetToOpenCheckinCycle(event); changed = true; }

  return changed;
}

function getDeadlineAt(eventKey, event, settings, now = new Date()) { return getScheduleDate(eventKey, event, settings, 'deadlineAt', 'deadlineTime', 'deadlineTime', 'deadlineIsNextDay', now); }
function getLateWindowUntil(eventKey, event, settings, now = new Date()) { return getScheduleDate(eventKey, event, settings, 'lateWindowUntil', 'lateWindowUntilTime', 'lateWindowUntilTime', 'lateWindowIsNextDay', now); }
function getDrawAt(eventKey, event, settings, now = new Date()) { return getScheduleDate(eventKey, event, settings, 'drawAt', 'drawTime', 'drawTime', 'drawIsNextDay', now); }
function getTournamentStartAt(eventKey, event, settings, now = new Date()) { return getScheduleDate(eventKey, event, settings, 'tournamentStartAt', 'tournamentStartTime', 'tournamentStartTime', 'startIsNextDay', now); }
function isAfterDeadline(eventKey, event, settings, now = new Date()) { const d = getDeadlineAt(eventKey, event, settings, now); return d ? now.getTime() > d.getTime() : false; }
function canUseCheckinStatus(status) { return CHECKIN_EVENT_STATUSES.includes(status); }

function getCheckinWindowState(eventKey, event, settings, now = new Date()) {
  if (isNewYearsEvePause(eventKey, getEventDateValue(eventKey, event, now, settings), now)) {
    return { label: 'Silvesterpause', phase: 'cancelled', canJoin: false, canLeave: false };
  }
  if (isChristmasCooperation(eventKey, getEventDateValue(eventKey, event, now, settings))) {
    return { label: 'Bomber × Loco Christmas Cup', phase: 'special_event', canJoin: false, canLeave: false };
  }
  if ((eventKey === GTA_CUP_KEY && isGtaCupCancelled(now)) || (eventKey === HALLOWEEN_EVENT_KEY && !SEASONAL_CUP.enabled)) {
    return { label: 'Abgesagt', phase: 'cancelled', canJoin: false, canLeave: false };
  }
  if (replacesSaturdayCup(eventKey, event.cycle?.eventDate, now)) {
    return { label: 'Loco GTA VI Cup', phase: 'special_event', canJoin: false, canLeave: false };
  }
  if (SEASONAL_CUP.enabled && eventKey === 'saturday' && event.cycle?.eventDate === HALLOWEEN_EVENT_DATE) {
    return { label: SEASONAL_CUP_NAME, phase: 'special_event', canJoin: false, canLeave: false };
  }
  if (['checkin_closed', 'draw_ready', 'groups', 'groups_running'].includes(event.status)) return { label: 'Geschlossen', phase: event.status, canJoin: false, canLeave: false };
  if (event.status === 'cancelled') return { label: 'Abgesagt', phase: 'cancelled', canJoin: false, canLeave: false };
  if (event.status === 'reset') return { label: 'Reset', phase: 'reset', canJoin: false, canLeave: false };
  if (!canUseCheckinStatus(event.status)) return { label: 'Geschlossen', phase: 'closed', canJoin: false, canLeave: false };

  const deadlineAt = getDeadlineAt(eventKey, event, settings, now);
  const lateWindowUntil = getLateWindowUntil(eventKey, event, settings, now);
  const isExplicitlyOpen = event.status === 'idle' ? true : event.checkin?.isOpen !== false;
  if (lateWindowUntil) {
    if (deadlineAt && now.getTime() <= deadlineAt.getTime()) return { label: isExplicitlyOpen ? 'Offen' : 'Geschlossen', phase: 'regular', canJoin: isExplicitlyOpen, canLeave: isExplicitlyOpen };
    if (now.getTime() <= lateWindowUntil.getTime()) return { label: isExplicitlyOpen ? 'Late Window' : 'Geschlossen', phase: 'late', canJoin: isExplicitlyOpen, canLeave: isExplicitlyOpen };
    return { label: 'Geschlossen', phase: 'closed_after_late', canJoin: false, canLeave: false };
  }
  if (event.status === 'checkin' && event.checkin?.isOpen === true) return { label: 'Offen', phase: 'manual_open', canJoin: true, canLeave: true };
  return { label: 'Geschlossen', phase: 'closed', canJoin: false, canLeave: false };
}

function canAcceptCheckinActions(eventKey, event, settings, now = new Date()) { return getCheckinWindowState(eventKey, event, settings, now).canJoin; }
function getCheckinWindowLabel(eventKey, event, settings, now = new Date()) { return getCheckinWindowState(eventKey, event, settings, now).label; }

module.exports = {
  CHECKIN_EVENT_STATUSES,
  canAcceptCheckinActions,
  canUseCheckinStatus,
  getCheckinWindowLabel,
  getCheckinWindowState,
  getDeadlineAt,
  getDrawAt,
  getEventDateValue,
  getCycleResetAt,
  getPlannedSchedule,
  getLateWindowUntil,
  getProfileForEvent,
  getTournamentStartAt,
  ensureEventCycle,
  isAfterDeadline,
  parseDateTime,
  toDateOnly,
};
