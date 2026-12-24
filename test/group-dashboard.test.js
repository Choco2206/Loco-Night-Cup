'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildDashboardDemo } = require('../src/domain/groups/group-dashboard-demo');
const { buildGroupDashboardModel, supportsGroupDashboard } = require('../src/domain/groups/group-dashboard-model');
const { qualifyTeams } = require('../src/domain/knockout/knockout-qualification');
const { TOURNAMENT_FORMAT_SIZES, TOURNAMENT_FORMATS } = require('../src/app/constants');
function quiet(fn) { const log = console.info, warn = console.warn; console.info = console.warn = () => {}; try { return fn(); } finally { console.info = log; console.warn = warn; } }
test('dashboard recalculates the real table without modifying the running event', () => quiet(() => {
  const demo = buildDashboardDemo(32, 'live'), before = JSON.stringify(demo.event);
  const m = buildGroupDashboardModel(demo.event, 'A', demo.teams);
  assert.equal(JSON.stringify(demo.event), before); assert.equal(m.rows.length, 4); assert.equal(m.completedMatches, 2);
  assert.equal(m.rows[0].points, 3); assert.ok(m.rows.every(row => !/QUALIFIZIERT|AUSGESCHIEDEN/.test(row.label)));
}));
test('unconfirmed and unreleased matches never look like confirmed 0:0 results', () => quiet(() => {
  const d = buildDashboardDemo(32, 'live');
  d.event.groups.groups.A.matchdays[1].matches[0].result = { homeGoals: 9, awayGoals: 0 };
  const m = buildGroupDashboardModel(d.event, 'A', d.teams);
  assert.equal(m.matchdays[1].matches[0].score, '–:–'); assert.match(m.matchdays[1].matches[0].label, /Bestätigung/);
  assert.equal(m.matchdays[2].matches[0].score, '–:–'); assert.equal(m.completedMatches, 2);
}));
test('32 and 64 formats have two direct positions; 36 and 40 formats have three', () => quiet(() => {
  for (const [size, count] of [[32, 2], [64, 2], [36, 3], [40, 3]]) {
    const d = buildDashboardDemo(size, 'live'); const m = buildGroupDashboardModel(d.event, 'A', d.teams);
    assert.equal(m.rows.filter(r => r.color === 'direct').length, count);
  }
}));
test('a completed own group does not prematurely decide a cross-group wildcard', () => quiet(() => {
  const d = buildDashboardDemo(24, 'own_group_finished'), m = buildGroupDashboardModel(d.event, 'A', d.teams);
  assert.ok(m.rows.slice(0, 2).every(r => r.label.includes('QUALIFIZIERT')));
  assert.equal(m.rows[2].color, 'wildcard'); assert.match(m.rows[2].label, /offen/); assert.equal(m.final, false);
}));
test('final markings exactly match the actual knockout qualifiers for every normal cup size', () => quiet(() => {
  for (const size of TOURNAMENT_FORMAT_SIZES) {
    const d = buildDashboardDemo(size, 'finished'); const official = new Set(qualifyTeams(structuredClone(d.event)).qualifiedTeams.map(t => t.teamId));
    const displayed = new Set();
    for (const key of Object.keys(d.event.groups.groups)) {
      const m = buildGroupDashboardModel(d.event, key, d.teams); assert.equal(m.final, true);
      for (const row of m.rows) if (row.color === 'direct') { assert.equal(row.label, 'QUALIFIZIERT'); displayed.add(row.teamId); }
      assert.ok(m.rows.filter(r => r.color === 'outside').every(r => r.label === 'AUSGESCHIEDEN'));
    }
    assert.equal(displayed.size, TOURNAMENT_FORMATS[size].qualifiedCount); assert.deepEqual([...displayed].sort(), [...official].sort());
  }
}));
test('unsupported group sizes and special events retain their existing layouts', () => {
  const d = buildDashboardDemo(); const group = d.event.groups.groups.A;
  assert.equal(supportsGroupDashboard(d.event, group), true);
  assert.equal(supportsGroupDashboard({ ...d.event, eventKey: 'bomber_halloween' }, group), false);
  assert.equal(supportsGroupDashboard(d.event, { ...group, slots: group.slots.slice(0, 3) }), false);
});
test('automatic zero results are shown explicitly as time awards', () => quiet(() => {
  const d = buildDashboardDemo(32, 'live');
  d.event.groups.groups.A.matchdays[0].matches[0].result = { homeGoals: 0, awayGoals: 0, source: 'matchday_timeout_0_0', matchPlayed: false };
  const m = buildGroupDashboardModel(d.event, 'A', d.teams); assert.equal(m.matchdays[0].matches[0].score, '0:0'); assert.match(m.matchdays[0].matches[0].label, /Zeitwertung/);
}));
