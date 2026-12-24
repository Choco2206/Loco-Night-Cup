'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function harness(errorCode) {
  const release = { releasedAt: '2026-12-24T23:15:00Z', inviteStartAt: '2026-12-24T23:15:00Z', inviteEndAt: '2026-12-24T23:20:00Z', autoScoreAt: '2026-12-24T23:45:00Z', releaseMessageIds: { A: 'old' } };
  const event = { groups: { groups: { A: { channelId: 'group-a' } }, releases: { groups: { A: { slots: { 1: release } } } } } };
  const sent = [];
  const channel = { messages: { fetch: async () => { if (errorCode) throw Object.assign(Error('Discord'), { code: errorCode }); return { id: 'old' }; } }, send: async payload => { sent.push(payload); return { id: 'new' }; } };
  const fallback = new Proxy({}, { get: () => () => null });
  const deps = { '../events/event-repository': { updateEventData() {} } };
  const context = { module: { exports: {} }, require: id => deps[id] || fallback, console, Map, Date, Intl };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/groups/group-releases'), 'utf8') + '\nmodule.exports.postReleaseMessage = postReleaseMessage;', context);
  return { event, release, sent, run: () => context.module.exports.postReleaseMessage({ channels: { fetch: async () => channel } }, 'thursday', event, 'A', 1) };
}
test('deleted release notice is restored without changing original release or scoring deadlines', async () => {
  const h = harness(10008); const before = JSON.stringify(h.release); await h.run();
  assert.equal(h.sent.length, 1); assert.match(h.sent[0].content, /Spieltag 1 ist freigegeben/); assert.equal(JSON.stringify(h.release), before);
});
test('existing release notice is not duplicated', async () => { const h = harness(); await h.run(); assert.equal(h.sent.length, 0); });
test('permission errors do not cause duplicate release notices', async () => { const h = harness(50013); await assert.rejects(h.run()); assert.equal(h.sent.length, 0); });
