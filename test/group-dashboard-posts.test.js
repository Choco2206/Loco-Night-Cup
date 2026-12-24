'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const discord = require('discord.js');
function harness({ renderFails = false, deleteFails = false, supported = true, serialize = false } = {}) {
  const edits = [], sends = [], deletes = [], fetches = [];
  const event = { eventKey: 'thursday', format: { size: 32 }, groups: { groups: {} } };
  const group = { groupKey: 'A', eventKey: 'thursday', slots: [], matchdays: [], tableMessageId: 'old-table', resultsTableMessageId: 'old-results-table' };
  const messages = new Map();
  const serializePayload = payload => {
    if (!serialize || !payload.files?.length) return;
    discord.MessagePayload.create({ client: { options: {} } }, payload).resolveBody();
    const ids = payload.attachments.map(item => item.id);
    assert.equal(new Set(ids).size, ids.length, 'Discord attachment IDs must be unique');
  };
  const add = id => messages.set(id, { id, author: { bot: true, id: 'bot' }, edit: async payload => { serializePayload(payload); edits.push({ id, payload }); return { id }; }, delete: async () => { if (deleteFails) throw Error('temporary delete error'); deletes.push(id); messages.delete(id); } });
  ['teams', 'old-table', 'schedule', 'old-results-table', 'results-schedule'].forEach(add);
  const channel = id => ({ id, client: { user: { id: 'bot' } }, messages: { fetch: async id => { fetches.push(id); if (!messages.has(id)) throw Object.assign(Error('unknown'), { code: 10008 }); return messages.get(id); } }, send: async payload => { serializePayload(payload); const id = 'new-' + sends.length; sends.push(payload); add(id); return { id }; } });
  event.groups.groups.A = group;
  const fallback = new Proxy({}, { get: () => () => null });
  const deps = {
    'discord.js': discord, '../../storage': { FILES: {}, readJson: () => ({}), updateJson() {} }, '../../storage/defaults': { createSettingsDefault: () => ({}), createMessagesDefault: () => ({}) },
    './group-dashboard': { supportsGroupDashboard: () => supported, buildGroupDashboardPayload: async () => { if (renderFails) throw Error('renderer unavailable'); return { embeds: [], attachments: [], files: [{ attachment: Buffer.from('image'), name: 'dashboard.jpg' }] }; } },
    './group-embeds': { buildTeamOverviewEmbed: () => ({ title: 'Teams' }), buildLiveTableEmbed: () => ({ title: 'Tabelle' }), buildScheduleEmbed: () => ({ title: 'Begegnungen' }) },
    '../events/event-repository': { readEventData: () => event, updateEventData: (_, fn) => fn(event) },
  };
  const ctx = { module: { exports: {} }, require: id => deps[id] || fallback, console: { warn() {}, error() {}, info() {} } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/groups/group-posts'), 'utf8'), ctx);
  const refs = { teamsMessageId: 'teams', tableMessageId: 'old-table', scheduleMessageId: 'schedule', resultsTableMessageId: 'old-results-table', resultsScheduleMessageId: 'results-schedule' };
  return { api: ctx.module.exports, event, messages, group, refs, channel, edits, sends, deletes, fetches };
}
test('combines table and matches by editing existing messages, preserving result buttons', async () => {
  const h = harness(); const refs = await h.api.upsertGroupPosts(h.channel('group'), h.group, h.refs, h.channel('results'));
  assert.equal(h.sends.length, 0); assert.deepEqual(h.deletes, ['old-table', 'old-results-table']);
  assert.equal(refs.tableMessageId, null); assert.equal(refs.resultsTableMessageId, null);
  assert.equal(refs.scheduleMessageId, 'schedule'); assert.equal(refs.resultsScheduleMessageId, 'results-schedule');
  const result = h.edits.find(e => e.id === 'results-schedule').payload;
  assert.equal(result.files.length, 1);
  assert.equal(result.components[0].toJSON().components[0].custom_id, 'group_result_open:thursday:A');
});
test('subsequent updates retain the same image message and do not resurrect deleted table refs', async () => {
  const h = harness(); const refs = await h.api.upsertGroupPosts(h.channel('group'), h.group, h.refs, h.channel('results')); h.fetches.length = 0;
  await h.api.upsertGroupPosts(h.channel('group'), h.group, refs, h.channel('results'));
  assert.equal(h.sends.length, 0); assert.ok(!h.fetches.includes('old-table')); assert.ok(!h.fetches.includes('old-results-table'));
});
test('render failure keeps a readable combined text fallback and result actions', async () => {
  const h = harness({ renderFails: true }); await h.api.upsertGroupPosts(h.channel('group'), h.group, h.refs, h.channel('results'));
  const result = h.edits.find(e => e.id === 'results-schedule').payload;
  assert.equal(result.embeds.length, 2); assert.equal(result.components[0].toJSON().components.length, 3);
});
test('a failed old-table deletion keeps its ref for a later retry', async () => {
  const h = harness({ deleteFails: true }); const refs = await h.api.upsertGroupPosts(h.channel('group'), h.group, h.refs, h.channel('results'));
  assert.equal(refs.tableMessageId, 'old-table'); assert.equal(refs.resultsTableMessageId, 'old-results-table'); assert.equal(h.sends.length, 0);
});

test('confirmed missing Discord messages are recreated without blocking the remaining group posts', async () => {
  const h = harness(); h.messages.delete('schedule'); h.messages.delete('results-schedule');
  const refs = await h.api.upsertGroupPosts(h.channel('group'), h.group, h.refs, h.channel('results'));
  assert.equal(h.sends.length, 2); assert.equal(refs.scheduleMessageId, 'new-0'); assert.equal(refs.resultsScheduleMessageId, 'new-1');
  assert.equal(h.event.groups.groups.A.scheduleMessageId, 'new-0'); assert.equal(h.event.groups.groups.A.resultsScheduleMessageId, 'new-1');
});

test('Discord serialization does not share attachment IDs across overview and result uploads', async () => {
  const h = harness({ serialize: true });
  h.messages.delete('schedule'); h.messages.delete('results-schedule');
  const refs = await h.api.upsertGroupPosts(h.channel('group'), h.group, h.refs, h.channel('results'));
  await h.api.upsertGroupPosts(h.channel('group'), h.group, refs, h.channel('results'));
  assert.equal(h.sends.length, 2);
  for (const payload of h.sends) assert.equal(payload.attachments.length, 1);
});
