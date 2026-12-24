'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function harness() {
  let fail = true; const attempted = [], posted = [];
  let event = { eventKey: 'thursday', cycle: { cycleKey: 'cup-24' }, format: { size: 12, participants: ['unchanged'] }, groups: { status: 'created', groups: Object.fromEntries(['C','A','B'].map(groupKey => [groupKey, { groupKey, slots: [{ teamId: groupKey }], matchdays: [{ matches: [{ id: groupKey, result: { homeGoals: 2, awayGoals: 1 } }] }] }])) } };
  let settings = { channels: { groupChannelIds: {} }, roles: { groupRoleIds: {} } };
  const before = JSON.stringify(event);
  const deps = {
    '../../app/constants': { EVENT_KEYS: ['thursday'] }, '../../storage': { FILES: {}, readJson: () => settings, updateJson: (_, defaults, fn) => { settings = fn(settings); } },
    '../../storage/defaults': { createSettingsDefault: () => ({}) },
    '../events/event-repository': { readEventData: () => event, updateEventData: (_, fn) => { event = fn(event); } },
    './group-channels': { getGroupUserIds: () => [], ensureGroupChannel: async (_, s, g) => { attempted.push(g.groupKey); if (g.groupKey === 'B' && fail) { fail = false; throw Error('temporary B failure'); } return { id: 'group-'+g.groupKey }; }, ensureGroupResultsChannel: async (_,s,g) => ({ id: 'results-'+g.groupKey }), ensureGroupVideoChannel: async (_,s,g) => ({ id:'video-'+g.groupKey }) },
    './group-roles': { getConfiguredGuild: async () => ({}), getGroupTeamIds: () => [], ensureGroupRolesAndMembers: async ({event}) => { for(const group of Object.values(event.groups.groups)) group.roleId='role-'+group.groupKey; } },
    './group-posts': { refreshGroupPosts: async ({group}) => posted.push(group.groupKey) },
    './attendance-service': { ensureAttendancePost: async () => {} },
  };
  const ctx = { module: { exports: {} }, require: id => { if (!deps[id]) throw Error('unexpected '+id); return deps[id]; }, console: { warn() {}, error() {} }, setInterval: () => ({ unref() {} }), Date };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/groups/group-access-sync'),'utf8'),ctx);
  return { api:ctx.module.exports,attempted,posted,before,get event(){return event;} };
}
test('recovery proceeds alphabetically past a failed group and retries only unfinished groups', async () => {
  const h=harness(); assert.equal(await h.api.reconcileActiveGroupChannels({}),2);
  assert.deepEqual(h.attempted,['A','B','C']); assert.deepEqual(h.posted,['A','C']);
  assert.equal(h.event.groups.groups.B.resourceSync.status,'pending');
  assert.equal(await h.api.reconcileActiveGroupChannels({},true),1);
  assert.deepEqual(h.attempted,['A','B','C','B']); assert.equal(h.event.groups.groups.B.resourceSync.status,'ready');
});
test('recovery preserves the draw, participants, fixtures and already played scores', async () => {
  const h=harness(); const before=JSON.parse(h.before); await h.api.reconcileActiveGroupChannels({}); await h.api.reconcileActiveGroupChannels({},true);
  assert.deepEqual(h.event.format,before.format);
  for(const key of ['A','B','C']){assert.deepEqual(h.event.groups.groups[key].slots,before.groups.groups[key].slots);assert.deepEqual(h.event.groups.groups[key].matchdays,before.groups.groups[key].matchdays);}
});
test('simultaneous recovery requests share one in-flight recovery', async () => {
  const h=harness(); const first=h.api.reconcileActiveGroupChannels({}); const second=h.api.reconcileActiveGroupChannels({}); assert.equal(first,second); await first; assert.deepEqual(h.attempted,['A','B','C']);
});
