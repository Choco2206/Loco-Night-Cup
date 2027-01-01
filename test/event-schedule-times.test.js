'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createEventDefault, createSettingsDefault } = require('../src/storage/defaults');
const { ensureEventCycle, getPlannedSchedule } = require('../src/domain/checkins/checkin-schedule');

test('starts Monday through Thursday and Sunday at 23:00 with unchanged lead times', () => {
  const settings = createSettingsDefault();

  for (const eventKey of ['monday', 'tuesday', 'wednesday', 'thursday', 'sunday']) {
    const event = createEventDefault(eventKey);
    const profile = settings.timeProfiles.profiles[settings.timeProfiles.eventProfiles[eventKey]];
    assert.deepEqual(
      {
        deadlineTime: profile.deadlineTime,
        lateWindowUntilTime: profile.lateWindowUntilTime,
        drawTime: profile.drawTime,
        tournamentStartTime: profile.tournamentStartTime,
        startIsNextDay: profile.startIsNextDay,
      },
      {
        deadlineTime: '22:30',
        lateWindowUntilTime: '22:45',
        drawTime: '22:50',
        tournamentStartTime: '23:00',
        startIsNextDay: false,
      },
    );
  }

  const monday = createEventDefault('monday');
  monday.cycle.eventDate = '2026-08-10';
  const planned = getPlannedSchedule('monday', monday, settings, new Date('2026-08-10T12:00:00.000Z'));
  assert.equal(planned.deadlineAt.toISOString(), '2026-08-10T20:30:00.000Z');
  assert.equal(planned.lateWindowUntil.toISOString(), '2026-08-10T20:45:00.000Z');
  assert.equal(planned.drawAt.toISOString(), '2026-08-10T20:50:00.000Z');
  assert.equal(planned.tournamentStartAt.toISOString(), '2026-08-10T21:00:00.000Z');
});

test('keeps Friday and Saturday on the existing 00:15 late schedule', () => {
  const settings = createSettingsDefault();
  for (const eventKey of ['friday', 'saturday']) {
    assert.equal(settings.timeProfiles.eventProfiles[eventKey], 'weekend_late_night');
  }

  const friday = createEventDefault('friday');
  friday.cycle.eventDate = '2026-08-07';
  const planned = getPlannedSchedule('friday', friday, settings, new Date('2026-08-07T12:00:00.000Z'));
  assert.equal(planned.deadlineAt.toISOString(), '2026-08-07T21:45:00.000Z');
  assert.equal(planned.lateWindowUntil.toISOString(), '2026-08-07T22:00:00.000Z');
  assert.equal(planned.drawAt.toISOString(), '2026-08-07T22:05:00.000Z');
  assert.equal(planned.tournamentStartAt.toISOString(), '2026-08-07T22:15:00.000Z');
});

test('clears a previous league phase when the next check-in cycle opens', () => {
  const settings = createSettingsDefault();
  const event = createEventDefault('tuesday');
  event.status = 'completed';
  event.cycle.eventDate = '2026-08-25';
  event.format.size = 20;
  event.format.lockedAt = '2026-08-25T20:30:00.000Z';
  event.leaguePhase = {
    ...event.leaguePhase,
    phaseType: 'league',
    status: 'completed',
    participants: Array.from({ length: 20 }, (_, index) => ({ teamId: String(index + 1) })),
    matchdays: Array.from({ length: 4 }, () => ({ matches: [] })),
  };

  const changed = ensureEventCycle('tuesday', event, settings, new Date('2026-09-01T12:00:00.000Z'));

  assert.equal(changed, true);
  assert.equal(event.status, 'checkin_open');
  assert.equal(event.format.size, null);
  assert.equal(event.leaguePhase.phaseType, null);
  assert.equal(event.leaguePhase.status, 'not_created');
  assert.deepEqual(event.leaguePhase.participants, []);
  assert.deepEqual(event.leaguePhase.matchdays, []);
});

test('December 24 Cup moves the full schedule into the night of Thursday to Friday exactly once', () => {
  const settings = createSettingsDefault();
  const event = createEventDefault('thursday'); event.cycle.eventDate = '2026-12-24';
  const now = new Date('2026-12-24T13:00:00Z');
  const planned = getPlannedSchedule('thursday', event, settings, now);
  assert.equal(planned.deadlineAt.toISOString(), '2026-12-24T22:45:00.000Z');
  assert.equal(planned.lateWindowUntil.toISOString(), '2026-12-24T23:00:00.000Z');
  assert.equal(planned.drawAt.toISOString(), '2026-12-24T23:05:00.000Z');
  assert.equal(planned.tournamentStartAt.toISOString(), '2026-12-24T23:15:00.000Z');
  assert.equal(planned.cycleKey, 'thursday_2026-12-24');
  const { getProfileForEvent, getCheckinWindowState, getTournamentStartAt, getDrawAt } = require('../src/domain/checkins/checkin-schedule');
  const profile = getProfileForEvent('thursday', settings, event, now);
  assert.equal(profile.startIsNextDay, true);
  assert.equal(profile.lateWindowIsNextDay, true);
  event.schedule.tournamentStartAt = '2026-12-24T22:00:00.000Z';
  event.schedule.drawAt = '2026-12-24T21:50:00.000Z';
  event.status = 'checkin_open'; event.checkin.isOpen = true;
  event.checkin.entries = [{ teamId: 'registered-team' }];
  ensureEventCycle('thursday', event, settings, now);
  assert.equal(getTournamentStartAt('thursday', event, settings, now).toISOString(), '2026-12-24T23:15:00.000Z');
  assert.equal(getDrawAt('thursday', event, settings, now).toISOString(), '2026-12-24T23:05:00.000Z');
  assert.equal(event.checkin.entries[0].teamId, 'registered-team');
  assert.equal(getCheckinWindowState('thursday', event, settings, new Date('2026-12-24T22:30:00Z')).phase, 'regular');
  assert.equal(getCheckinWindowState('thursday', event, settings, new Date('2026-12-24T22:50:00Z')).phase, 'late');
  assert.equal(getCheckinWindowState('thursday', event, settings, new Date('2026-12-24T23:01:00Z')).canJoin, false);
  assert.equal(getPlannedSchedule('thursday', event, settings, new Date('2026-12-24T23:10:00Z')).tournamentStartAt.toISOString(), '2026-12-24T23:15:00.000Z');
  assert.equal(settings.timeProfiles.profiles.weekend_night.tournamentStartTime, '23:00');
});
test('the date-specific change does not move the next Thursday or the Friday Cup', () => {
  const settings = createSettingsDefault();
  const thursday = createEventDefault('thursday'); thursday.cycle.eventDate = '2027-01-07';
  assert.equal(getPlannedSchedule('thursday', thursday, settings, new Date('2027-01-07T12:00:00Z')).tournamentStartAt.toISOString(), '2027-01-07T22:00:00.000Z');
  const friday = createEventDefault('friday'); friday.cycle.eventDate = '2026-12-25';
  assert.equal(getPlannedSchedule('friday', friday, settings, new Date('2026-12-25T12:00:00Z')).tournamentStartAt.toISOString(), '2026-12-25T23:15:00.000Z');
});


test('New Year reopens the paused Thursday cycle at 03:00 and preserves Friday 00:15', () => {
  const settings = createSettingsDefault();
  const event = createEventDefault('thursday');
  event.cycle.eventDate = '2026-12-31';
  event.status = 'cancelled'; event.checkin.isOpen = false;
  const now = new Date('2027-01-01T01:30:00+01:00');
  ensureEventCycle('thursday', event, settings, now);
  assert.equal(event.status, 'checkin_open');
  assert.equal(event.checkin.isOpen, true);
  assert.equal(event.schedule.deadlineAt, '2027-01-01T01:30:00.000Z');
  assert.equal(event.schedule.lateWindowUntil, '2027-01-01T01:45:00.000Z');
  assert.equal(event.schedule.drawAt, '2027-01-01T01:50:00.000Z');
  assert.equal(event.schedule.tournamentStartAt, '2027-01-01T02:00:00.000Z');
  assert.equal(event.schedule.resetAt, '2027-01-01T11:00:00.000Z');
  event.status = 'ceremony';
  ensureEventCycle('thursday', event, settings, new Date('2027-01-01T13:00:00+01:00'));
  assert.equal(event.cycle.eventDate, '2026-12-31');
  assert.equal(event.status, 'ceremony');
  const friday = createEventDefault('friday');
  ensureEventCycle('friday', friday, settings, now);
  assert.equal(friday.cycle.eventDate, '2027-01-01');
  assert.equal(friday.schedule.tournamentStartAt, '2027-01-01T23:15:00.000Z');
  assert.notEqual(friday.cycle.cycleKey, event.cycle.cycleKey);
});
