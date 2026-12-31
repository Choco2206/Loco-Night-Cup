'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEventDefault, createSettingsDefault } = require('../src/storage/defaults');
const { ensureEventCycle, getCheckinWindowState } = require('../src/domain/checkins/checkin-schedule');
const { buildNewYearsEvePayload } = require('../src/domain/events/new-years-eve');
test('Silvester closes the event and stale check-in actions throughout the evening', () => {
  const settings = createSettingsDefault();
  for (const time of ['09:00', '22:40', '23:05']) {
    const event = createEventDefault('thursday');
    const now = new Date(`2026-12-31T${time}:00+01:00`);
    ensureEventCycle('thursday', event, settings, now);
    assert.equal(event.status, 'cancelled');
    assert.equal(event.checkin.isOpen, false);
    assert.equal(getCheckinWindowState('thursday', event, settings, now).canJoin, false);
  }
  assert.deepEqual(buildNewYearsEvePayload().components, []);
});
test('Friday and the following Thursday remain open', () => {
  const settings = createSettingsDefault();
  for (const [key, date] of [['friday', '2027-01-01'], ['thursday', '2027-01-07']]) {
    const event = createEventDefault(key);
    const now = new Date(`${date}T12:00:00+01:00`);
    ensureEventCycle(key, event, settings, now);
    assert.equal(getCheckinWindowState(key, event, settings, now).canJoin, true);
  }
});
