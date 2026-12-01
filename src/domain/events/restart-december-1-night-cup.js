'use strict';

const { createHash } = require('node:crypto');
const { existsSync } = require('node:fs');
const { FILES, createEventDefault, writeJsonAtomic } = require('../../storage');
const { findTeamById } = require('../teams/team-service');
const { readEventData } = require('./event-repository');
const { buildLockedParticipantField } = require('./event-format');
const { drawGroupsForEvent, lockEventFormat } = require('./event-lock-service');
const { resetEventForTesting } = require('./event-cleanup-service');
const { refreshCheckinMessage } = require('../checkins/checkin-panel');

const EVENT_KEY = 'tuesday';
const EVENT_DATE = '2026-12-01';
const ROSTER_SIGNATURE = '8f09a9efa2abf63c3d74714877e4117c0f51ceed3a861f68eb04002b8c1bbc0b';

async function restartDecember1NightCup(client, now = new Date()) {
  // Only run during the specific Tuesday cup, including its window after midnight.
  if (now < new Date('2026-12-01T22:00:00Z') || now >= new Date('2026-12-02T03:00:00Z')) return false;
  const event = readEventData(EVENT_KEY);
  if (event.cycle?.eventDate !== EVENT_DATE) return false;

  if (!event.meta?.december1DrawRestart) {
    if (event.knockout?.status !== 'not_created' || event.ceremony?.status === 'posted') return false;
    const ids = [...event.checkin.activeTeamIds, ...event.checkin.waitlistTeamIds].map(String);
    if (ids.length !== 19 || new Set(ids).size !== 19) return false;

    // Check both absentees and the two teams around the new cutoff against the check-in.
    const clubs = [2, 16, 17, 18].map(index => findTeamById(ids[index])?.clubName?.trim().toLowerCase().normalize());
    const signature = createHash('sha256').update(clubs.join('|')).digest('hex');
    if (signature !== ROSTER_SIGNATURE) return false;

    const absent = new Set([ids[2], ids[18]]);
    const defaults = createEventDefault(EVENT_KEY);
    const restartEvent = {
      ...defaults,
      status: 'checkin_closed',
      cycle: event.cycle,
      schedule: event.schedule,
      checkin: {
        ...event.checkin,
        isOpen: false,
        entries: event.checkin.entries.filter(entry => !absent.has(String(entry.teamId))),
        activeTeamIds: [],
        waitlistTeamIds: [],
      },
      meta: { ...defaults.meta, createdAt: event.meta?.createdAt || defaults.meta.createdAt, december1DrawRestart: true },
    };
    const field = buildLockedParticipantField(restartEvent, now);
    if (field.size !== 16 || field.realTeamCount !== 16 || field.waitlistTeams.length !== 1
        || String(field.activeTeams[15]?.id) !== ids[16] || String(field.waitlistTeams[0]?.id) !== ids[17]) {
      throw new Error('Der Check-in entspricht nicht dem erwarteten Feld für die neue Auslosung.');
    }

    const backupPath = `${FILES.events[EVENT_KEY]}.${EVENT_DATE}.before-redraw.json`;
    if (!existsSync(backupPath)) writeJsonAtomic(backupPath, event);
    await resetEventForTesting({ eventKey: EVENT_KEY, client, restartEvent });
  }

  const pending = readEventData(EVENT_KEY);
  if (pending.groups.status !== 'not_created') return false;
  if (!pending.format.lockedAt) lockEventFormat(EVENT_KEY, null, now);
  await drawGroupsForEvent({ eventKey: EVENT_KEY, client, now });
  await refreshCheckinMessage(EVENT_KEY, client);
  console.info('[cup-restart] Dienstag, 01.12.2026: 16 Teams in vier Vierergruppen neu ausgelost.');
  return true;
}

module.exports = { restartDecember1NightCup };
