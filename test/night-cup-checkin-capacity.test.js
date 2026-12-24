'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');
const teams = new Map();
const original = Module._load;
Module._load = function(request, parent, main) {
  if (request === '../teams/team-service') return { findTeamById: id => teams.get(id), isTeamMember: () => false };
  if (request.includes('checkin-ban-integration')) return { findActiveBanForTeamOrManagers: () => null };
  if (request === '../premium/premium-store') return { sortPremiumEntries: rows => rows, premiumLabel: () => ' 💎' };
  return original.call(this, request, parent, main);
};
let format, locked, ui;
try {
  format = require('../src/domain/checkins/checkin-format');
  locked = require('../src/domain/events/event-format');
  ui = require('../src/domain/checkins/checkin-components');
} finally { Module._load = original; }
const { createEventDefault, createSettingsDefault } = require('../src/storage/defaults');
const { isBomberXLocoEvent } = require('../src/domain/events/bomber-x-loco-config');
function fixture(count, nameLength = 30) {
  teams.clear(); const event = createEventDefault('monday'); event.status = 'checkin_open'; event.checkin.isOpen = true;
  for (let i = 0; i < count; i++) {
    const id = `t${i}`, team = { id, clubName: `Verein ${String(i).padStart(3,'0')} ` + 'W'.repeat(nameLength - 11), status: 'active', registrationStatus: 'complete', manager: { userId: 'test-manager' } };
    teams.set(id, team); event.checkin.entries.push({ teamId: id });
  }
  format.recalculateCheckinFormat(event, createSettingsDefault());
  return event;
}
function description(payload) { return payload.embeds.map(e => e.toJSON().description || '').join('\n'); }
function assertDiscordLimits(payload) {
  const embeds = payload.embeds.map(e => e.toJSON());
  assert.ok(embeds.length <= 10);
  let length = 0;
  for (const e of embeds) {
    assert.ok((e.description || '').length <= 4096);
    length += (e.description || '').length + (e.title || '').length;
  }
  assert.ok(length <= 6000, `Discord combined embed length: ${length}`);
}
test('all expansion boundaries appear in the actual check-in payload while the playable field still rounds down', () => {
  for (const [count, display, playable] of [[29,32,28],[30,36,28],[34,40,32],[38,44,36],[42,48,40],[46,52,44],[50,56,48],[54,60,52],[58,64,56],[64,64,64]]) {
    const event = fixture(count); const payload = ui.buildCheckinMessagePayload('monday', event, createSettingsDefault());
    const text = description(payload);
    assert.match(text, new RegExp(`Geöffnete Anmeldeplätze: ${display}`));
    assert.equal(event.format.size, playable);
    assert.match(text, new RegExp(`(?:^|\\n)${display}\\. `));
    assert.doesNotMatch(text, new RegExp(`(?:^|\\n)${display + 1}\\. —`));
    assertDiscordLimits(payload);
  }
});
test('64 teams lock into sixteen full groups, extra signups stay waitlisted, and no byes are fabricated', () => {
  for (const count of [34,36,63,64,65,80]) {
    const event = fixture(count); const field = locked.buildLockedParticipantField(event);
    const expected = Math.min(64, Math.floor(count / 4) * 4);
    assert.equal(field.size, expected); assert.equal(field.activeTeams.length, expected);
    assert.equal(field.waitlistTeams.length, count - expected); assert.equal(field.activeByes.length, 0);
    assert.ok(field.participants.every(p => p.type === 'team'));
    assertDiscordLimits(ui.buildCheckinMessagePayload('monday', event, createSettingsDefault()));
  }
});
test('long-name check-ins and overflow stay within Discord limits and display the overflow count', () => {
  const event = fixture(120); const payload = ui.buildCheckinMessagePayload('monday', event, createSettingsDefault());
  assertDiscordLimits(payload);
  assert.match(description(payload), /56 Teams/);
  assert.match(description(payload), /46 weitere Teams/);
});
test('locked formats retain their membership and size even with many later registrations', () => {
  const event = fixture(32); event.format.lockedAt = '2026-12-24T20:00:00Z';
  const existing = event.checkin.activeTeamIds.slice();
  for (let i = 32; i < 80; i++) { const id = `t${i}`; teams.set(id, { ...teams.get('t0'), id }); event.checkin.entries.push({ teamId: id }); }
  format.recalculateCheckinFormat(event, createSettingsDefault());
  assert.equal(event.format.size, 32); assert.deepEqual(event.checkin.activeTeamIds, existing);
  assert.equal(event.checkin.waitlistTeamIds.length, 48);
  assert.match(description(ui.buildCheckinMessagePayload('monday', event, createSettingsDefault())), /Geöffnete Anmeldeplätze: 32/);
});
test('special events retain their own allowed sizes', () => {
  const event = fixture(40); event.eventKey = 'friday'; event.cycle.eventDate = '2026-09-25'; event.meta.eventMode = 'bomber_x_loco';
  assert.equal(isBomberXLocoEvent(event), true);
  assert.deepEqual(format.getAllowedSizes(createSettingsDefault(), event), [6,12,18,24,30,36,42,48,54,60]);
});
