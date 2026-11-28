'use strict';

const { isGtaCupCancelled, isGtaCup } = require('../events/loco-gta-cup-config');

const { EVENT_KEYS } = require('../../app/constants');
const { FILES, readJson } = require('../../storage');
const { createSettingsDefault } = require('../../storage/defaults');
const { readEventData, updateEventData } = require('./checkin-repository');
const { isValidTournamentTeam, recalculateCheckinFormat } = require('./checkin-format');
const { createLateWithdrawalBan } = require('./checkin-ban-integration');
const {
  assertCheckinActionAllowed,
  assertEventSupportsPhaseThree,
  assertTeamHasNoActiveBan,
  getEligibleTeamForUser,
} = require('./checkin-validation');
const { ensureEventCycle, getCheckinWindowState, isAfterDeadline } = require('./checkin-schedule');
const { findTeamById, isTeamMember } = require('../teams/team-service');

function nowIso(now = new Date()) { return now.toISOString(); }
function readSettings() { return readJson(FILES.settings, createSettingsDefault()); }
function hasTeamEntry(event, teamId) { return (event.checkin?.entries || []).some(entry => String(entry.teamId) === String(teamId)); }

function assertManualCheckinEventEditable(event) {
  if (event.status === 'cancelled' || event.status === 'reset') throw new Error('Bei diesem Event kann der Check-in nicht manuell geändert werden.');
  if (['groups', 'groups_running', 'knockout', 'ceremony', 'completed'].includes(event.status)) throw new Error('Dieses Event ist bereits im Turnierlauf. Check-ins bitte nicht mehr manuell ändern.');
}

function getManualCheckinTeam(teamId, now = new Date()) {
  const team = findTeamById(teamId);
  if (!team || team.status === 'deleted') throw new Error('Team wurde nicht gefunden.');
  if (!isValidTournamentTeam(team, now)) throw new Error('Team ist nicht aktiv/vollständig registriert oder aktuell gesperrt.');
  return team;
}

function ensureCheckinShape(event) {
  event.checkin = event.checkin || {};
  event.checkin.entries = Array.isArray(event.checkin.entries) ? event.checkin.entries : [];
  event.checkin.activeTeamIds = Array.isArray(event.checkin.activeTeamIds) ? event.checkin.activeTeamIds : [];
  event.checkin.waitlistTeamIds = Array.isArray(event.checkin.waitlistTeamIds) ? event.checkin.waitlistTeamIds : [];
  event.checkin.lateLeaveBans = Array.isArray(event.checkin.lateLeaveBans) ? event.checkin.lateLeaveBans : [];
  event.format = event.format || {};
  return event;
}

function removeTeamFromEvent(event, teamId) {
  ensureCheckinShape(event);
  const id = String(teamId);
  const before = event.checkin.entries.length;
  event.checkin.entries = event.checkin.entries.filter(entry => String(entry.teamId) !== id);
  event.checkin.activeTeamIds = event.checkin.activeTeamIds.filter(entryTeamId => String(entryTeamId) !== id);
  event.checkin.waitlistTeamIds = event.checkin.waitlistTeamIds.filter(entryTeamId => String(entryTeamId) !== id);
  return before !== event.checkin.entries.length;
}

function getCheckedInTeamForUser(event, userId) {
  ensureCheckinShape(event);
  for (const entry of event.checkin.entries) {
    const team = findTeamById(entry.teamId);
    if (team && team.status !== 'deleted' && isTeamMember(team, userId)) return team;
  }
  return null;
}

function checkInTeam({ eventKey, userId, now = new Date() }) {
  const settings = readSettings();
  const team = getEligibleTeamForUser(userId);
  assertTeamHasNoActiveBan({ team, actorUserId: userId, now });
  let result;
  updateEventData(eventKey, event => {
    ensureCheckinShape(event);
    assertCheckinActionAllowed({ eventKey, event, settings, now });
    if (hasTeamEntry(event, team.id)) {
      recalculateCheckinFormat(event, settings);
      result = { changed: false, alreadyCheckedIn: true, team, event };
      return event;
    }
    const timestamp = nowIso(now);
    if (isGtaCup(event)) {
      if (event.format?.lockedAt) throw new Error('Das Turnierformat ist bereits festgelegt.');
      event.checkin.pendingPaymentEntries ||= [];
      const pending = event.checkin.pendingPaymentEntries;
      const changed = !pending.some(entry => entry.teamId === String(team.id));
      if (changed) pending.push({ teamId: String(team.id), checkedInByUserId: String(userId), checkedInAt: timestamp });
      result = { changed, pendingPayment: true, team, event };
      return event;
    }
    event.checkin.entries.push({ teamId: String(team.id), checkedInByUserId: String(userId), checkedInAt: timestamp });
    event.meta = { ...event.meta, updatedAt: timestamp };
    recalculateCheckinFormat(event, settings);
    result = { changed: true, alreadyCheckedIn: false, team, event };
    return event;
  });
  return result;
}

function withdrawTeam({ eventKey, userId, now = new Date() }) {
  const settings = readSettings();
  const event = readEventData(eventKey);
  ensureCheckinShape(event);
  assertEventSupportsPhaseThree(event);
  if (event.status === 'cancelled' || event.status === 'reset') throw new Error('Bei diesem Event ist keine Abmeldung möglich.');
  if (!getCheckinWindowState(eventKey, event, settings, now).canLeave) throw new Error('Die Anmeldung ist bereits geschlossen.');

  // Wichtig: Beim Abmelden zählt das Team, das für dieses Event tatsächlich in der
  // Teilnehmerliste steht. Dadurch kann ein alter/mehrdeutiger Team-Membership-Eintrag
  // nicht dazu führen, dass der Bot das falsche Team prüft und "nicht eingecheckt" meldet.
  const team = getCheckedInTeamForUser(event, userId) || getEligibleTeamForUser(userId);
  if (isGtaCup(event) && (event.checkin.pendingPaymentEntries || []).some(entry => entry.teamId === String(team.id))) {
    const updatedEvent = updateEventData(eventKey, current => {
      current.checkin.pendingPaymentEntries = current.checkin.pendingPaymentEntries.filter(entry => entry.teamId !== String(team.id));
      return current;
    });
    return { changed: true, wasCheckedIn: true, lateWithdrawal: false, team, event: updatedEvent };
  }
  if (!hasTeamEntry(event, team.id)) return { changed: false, wasCheckedIn: false, lateWithdrawal: false, team, event };

  if (!isGtaCup(event) && isAfterDeadline(eventKey, event, settings, now)) {
    const ban = createLateWithdrawalBan({ team, eventKey, actorUserId: userId, settings, now });
    const affectedEventKeys = removeTeamFromAllEvents({ teamId: team.id, settings, now });
    updateEventData(eventKey, current => {
      ensureCheckinShape(current);
      current.checkin.lateLeaveBans.push({ banId: ban.id, teamId: String(team.id), createdAt: nowIso(now), createdByUserId: String(userId) });
      return current;
    });
    return { changed: true, wasCheckedIn: true, lateWithdrawal: true, ban, affectedEventKeys, team, event };
  }

  let updatedEvent;
  updateEventData(eventKey, current => {
    removeTeamFromEvent(current, team.id);
    recalculateCheckinFormat(current, settings);
    current.meta = { ...current.meta, updatedAt: nowIso(now) };
    updatedEvent = current;
    return current;
  });
  return { changed: true, wasCheckedIn: true, lateWithdrawal: false, team, event: updatedEvent };
}

function adminCheckInTeam({ eventKey, teamId, actorUserId, now = new Date() }) {
  const settings = readSettings();
  const team = getManualCheckinTeam(teamId, now);
  let result;
  updateEventData(eventKey, event => {
    ensureCheckinShape(event);
    assertManualCheckinEventEditable(event);
    if (isGtaCup(event)) throw new Error('Nutze die Zahlungsfreigabe unter dem Check-in.');
    if (hasTeamEntry(event, team.id)) {
      recalculateCheckinFormat(event, settings, now);
      result = { changed: false, alreadyCheckedIn: true, team, event };
      return event;
    }
    const timestamp = nowIso(now);
    event.checkin.entries.push({ teamId: String(team.id), checkedInByUserId: String(actorUserId), checkedInAt: timestamp, checkedInByAdmin: true });
    event.meta = { ...event.meta, updatedAt: timestamp };
    recalculateCheckinFormat(event, settings, now);
    result = { changed: true, alreadyCheckedIn: false, team, event };
    return event;
  });
  return result;
}

function adminWithdrawTeam({ eventKey, teamId, actorUserId, now = new Date() }) {
  const settings = readSettings();
  const team = findTeamById(teamId);
  if (!team || team.status === 'deleted') throw new Error('Team wurde nicht gefunden.');
  let result;
  updateEventData(eventKey, event => {
    ensureCheckinShape(event);
    assertManualCheckinEventEditable(event);
    if (isGtaCup(event) && event.format?.lockedAt) throw new Error('Das Turnierformat ist bereits festgelegt.');
    if (!hasTeamEntry(event, teamId)) {
      recalculateCheckinFormat(event, settings, now);
      result = { changed: false, wasCheckedIn: false, team, event };
      return event;
    }
    removeTeamFromEvent(event, teamId);
    event.meta = { ...event.meta, updatedAt: nowIso(now), lastManualCheckinChange: { action: 'withdraw', teamId: String(teamId), actorUserId: String(actorUserId), changedAt: nowIso(now) } };
    recalculateCheckinFormat(event, settings, now);
    result = { changed: true, wasCheckedIn: true, team, event };
    return event;
  });
  return result;
}

function removeTeamFromAllEvents({ teamId, settings = readSettings(), now = new Date() }) {
  const affectedEventKeys = [];
  for (const eventKey of EVENT_KEYS) {
    updateEventData(eventKey, event => {
      const changed = removeTeamFromEvent(event, teamId);
      if (!changed) return event;
      recalculateCheckinFormat(event, settings);
      event.meta = { ...event.meta, updatedAt: nowIso(now) };
      affectedEventKeys.push(eventKey);
      return event;
    });
  }
  return affectedEventKeys;
}

function refreshEventFormat(eventKey) {
  const settings = readSettings();
  return updateEventData(eventKey, event => {
    ensureEventCycle(eventKey, event, settings);
    if (isGtaCup(event) && isGtaCupCancelled()) return event;
    return recalculateCheckinFormat(event, settings);
  });
}

function getPublicCheckinState(eventKey) {
  const settings = readSettings();
  const event = refreshEventFormat(eventKey);
  return { event, settings };
}

function reviewGtaCupPayment({ eventKey, teamId, reference, approved, actorUserId, now = new Date() }) {
  const settings = readSettings();
  let result;
  updateEventData(eventKey, event => {
    if (!isGtaCup(event)) throw new Error('Ungültiges Event.');
    const pending = event.checkin?.pendingPaymentEntries || [];
    const matches = pending.filter(entry => teamId
      ? String(entry.teamId) === teamId
      : entry.teamId === reference || findTeamById(entry.teamId)?.clubName?.toLowerCase() === reference?.toLowerCase());
    if (matches.length !== 1) throw new Error('Kein eindeutiges Team auf der Freigabeliste gefunden. Gib die Team-ID an.');
    const [entry] = matches;
    const team = approved ? getManualCheckinTeam(entry.teamId, now) : findTeamById(entry.teamId);
    if (approved) {
      assertCheckinActionAllowed({ eventKey, event, settings, now });
      if (event.format?.lockedAt) throw new Error('Das Turnierformat ist bereits festgelegt.');
      if (hasTeamEntry(event, entry.teamId)) throw new Error('Dieses Team ist bereits bestätigt.');
      event.checkin.entries.push({
        ...entry,
        paymentConfirmedAt: nowIso(now),
        paymentConfirmedByUserId: String(actorUserId),
      });
      recalculateCheckinFormat(event, settings, now);
    }
    event.checkin.pendingPaymentEntries = pending.filter(item => item !== entry);
    result = { event, team, entry, changed: true };
    return event;
  });
  return result;
}

module.exports = { reviewGtaCupPayment, adminCheckInTeam, adminWithdrawTeam, checkInTeam, getPublicCheckinState, hasTeamEntry, refreshEventFormat, removeTeamFromAllEvents, withdrawTeam };
