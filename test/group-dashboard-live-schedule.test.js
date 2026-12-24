'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EmbedBuilder, Collection } = require('discord.js');
function harness(renderFails = false, stableKey = null, unordered = false) {
  const edits = [], sends = [];
  const event = { eventKey: 'thursday', label: 'Donnerstag', cycle: { cycleKey: 'cycle', eventDate: '2026-12-24' }, format: { size: 32 }, groups: { groups: { A: { groupKey: 'A', standings: [], matchdays: [], slots: [] } } }, knockout: { status: 'not_created' } };
  let data = { liveSchedule: { publicRebuildKey: 'thursday:cycle:v1', currentEventKey: 'thursday', cycleKey: 'cycle', headerMessageId: 'header', groupMessageIds: { A: 'group-message' }, knockoutMessageIds: {} } };
  const messages = new Collection(['header', 'group-message'].map(id => [id, { id, author: { id: 'bot' }, embeds: [], edit: async payload => { edits.push({ id, payload }); return { id }; } }]));
  if (unordered) {
    event.groups.groups.B = { ...event.groups.groups.A, groupKey: 'B' };
    data.liveSchedule.groupMessageIds = { A: '200', B: '100' }; messages.delete('group-message');
    for (const [id, letter] of [['200', 'A'], ['100', 'B']]) messages.set(id, { id, author: { id: 'bot' }, embeds: [{ title: '📋 Gruppe '+letter, footer: { text: 'Loco Night Cup Donnerstag • Gruppenphase' } }], edit: async payload => { edits.push({id,payload}); return {id}; }, delete: async () => { messages.delete(id); } });
  }
  const channel = { id: 'live', client: { user: { id: 'bot' } }, messages: { fetch: async id => typeof id === 'object' ? messages : messages.get(id) }, send: async payload => { sends.push(payload); return { id: String(1000+sends.length) }; } };
  const deps = {
    'discord.js': { EmbedBuilder }, '../../app/constants': { EVENT_KEYS: ['thursday'], GROUP_KEYS: ['A', 'B'] },
    '../../storage': { FILES: { messages: 'messages', settings: 'settings' }, readJson: file => file === 'messages' ? data : { channels: { liveScheduleChannelId: 'live' } }, updateJson: (_, defaults, fn) => { data = fn(data); } },
    '../../storage/defaults': { createSettingsDefault: () => ({}), createMessagesDefault: () => ({}) },
    '../../app/async-coalescer': { enqueueCoalesced: (_, fn) => fn() },
    '../events/event-repository': { readEventData: () => event },
    '../groups/group-results': { recalculateGroupStandings() {} }, '../teams/team-service': { findTeamById() {} },
    '../groups/group-embeds': { getQualificationText: () => 'Platz 1 & 2', getBomberXLocoQualificationText: () => '' },
    '../events/bomber-x-loco-config': { SEASONAL_CUP_NAME: 'Special', isBomberXLocoEvent: () => false },
    '../groups/group-dashboard': { supportsGroupDashboard: () => true, buildGroupDashboardPayload: async () => { if (renderFails) throw Error('render unavailable'); const payload = { embeds: [], attachments: [], files: [{ name: 'live-group.jpg', attachment: Buffer.from('image') }], allowedMentions: { parse: [] } }; if (stableKey) Object.defineProperty(payload, 'dashboardKey', { value: stableKey }); return payload; } },
    '../../../utils/league-phase-renderer': {}, '../checkins/checkin-schedule': {},
  };
  const ctx = { module: { exports: {} }, require: id => { if (!deps[id]) throw Error('Unexpected dependency ' + id); return deps[id]; }, console: { warn() {}, log() {} }, Date, setTimeout, clearTimeout };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/live-schedule/live-schedule-service'), 'utf8'), ctx);
  return { api: ctx.module.exports, event, edits, sends, client: { user: { id: 'bot' }, channels: { fetch: async () => channel } } };
}
test('public live schedule replaces the same group embed image without sending new messages', async () => {
  const h = harness(); await h.api.refreshLiveSchedule(h.client, 'thursday', h.event); await h.api.refreshLiveSchedule(h.client, 'thursday', h.event);
  assert.equal(h.sends.length, 0); const groupEdits = h.edits.filter(e => e.id === 'group-message'); assert.equal(groupEdits.length, 2);
  assert.equal(groupEdits[0].payload.embeds[0].toJSON().image.url, 'attachment://live-group.jpg');
  assert.equal(groupEdits[0].payload.embeds[0].toJSON().description, undefined);
  assert.equal(groupEdits[0].payload.attachments.length, 0);
});
test('public live schedule keeps its text fallback if the renderer fails', async () => {
  const h = harness(true); await h.api.refreshLiveSchedule(h.client, 'thursday', h.event);
  const payload = h.edits.find(e => e.id === 'group-message').payload;
  assert.match(payload.embeds[0].toJSON().description, /Live-Tabelle/); assert.equal(h.sends.length, 0);
});

test('unchanged snapshots do not re-upload the same group graphic on every refresh', async () => {
  const h = harness(false, 'stable-image'); await h.api.refreshLiveSchedule(h.client, 'thursday', h.event); await h.api.refreshLiveSchedule(h.client, 'thursday', h.event);
  assert.equal(h.edits.filter(e => e.id === 'group-message').length, 1); assert.equal(h.sends.length, 0);
});
test('existing public group graphics receive a final update when the knockout phase starts', async () => {
  const h = harness(); h.event.knockout = { status: 'active', rounds: { final: { matches: [] } } };
  await h.api.refreshLiveSchedule(h.client, 'thursday', h.event);
  assert.equal(h.edits.filter(e => e.id === 'group-message').length, 1); assert.equal(h.sends.length, 0);
});

test('public groups left out of order after an interrupted rollout are rebuilt alphabetically', async () => {
  const h=harness(false,null,true); await h.api.refreshLiveSchedule(h.client,'thursday',h.event);
  assert.deepEqual(h.sends.map(p=>p.embeds[0].toJSON().title), ['📋 Gruppe A','📋 Gruppe B']);
});
