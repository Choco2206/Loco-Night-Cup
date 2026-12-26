'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { buildStatisticsDemo } = require('../src/domain/statistics/cup-statistics-demo');
function harness({ failAt = 0, recovered = [], resetAt = 0 } = {}) {
  const demo = buildStatisticsDemo(); let event = demo.event;
  event.cycle.eventDate = '2026-12-24'; event.cycle.cycleKey = 'thursday:2026-12-24';
  event.ceremony.teamOfTheTournament.postedAt = '2026-12-25T01:00:00Z';
  let attempts = 0, fail = failAt; const sent = []; const rendered = [];
  const keys = ['overview', 'scorersTop5', 'assistsTop5', 'goalkeepersTop5', 'defendersTop5', 'midfieldersTop5', 'forwardsTop5', 'tacklersTop5'];
  const deps = {
    '../../app/constants': { EVENT_KEYS: ['thursday', 'friday', 'bomber_halloween'] },
    '../events/event-repository': { readEventData: () => structuredClone(event), updateEventData: (_, fn) => { event = fn(structuredClone(event)); } },
    '../teams/team-service': { listVisibleTeams: () => demo.teams },
    './cup-statistics': require('../src/domain/statistics/cup-statistics'),
    '../../../config/cup-statistics-layout.json': { status: 'enabled', enabledFromEventDate: '2026-12-24', channelId: 'stats' },
    '../../../utils/cup-statistics-renderer': { KEYS: keys, TITLES: Object.fromEntries(keys.map(k => [k, k])), renderCupStatistics: async ({ key }) => { rendered.push(key); return { buffer: Buffer.from(key), fileName: key + '.jpg' }; } },
  };
  const context = { module: { exports: {} }, require: id => deps[id] || require(id), console: { info() {}, warn() {} }, setInterval: () => ({ unref() {} }) };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/statistics/cup-statistics-post'), 'utf8'), context);
  const client = { user: { id: 'bot' }, channels: { fetch: async () => ({ id: 'stats', messages: { fetch: async () => new Map(recovered.map(m => [m.id, m])) }, send: async payload => {
    attempts++; if (fail && attempts === fail) { fail = 0; throw Error('temporary send failure'); }
    if (resetAt && attempts === resetAt) event.cycle.cycleKey = 'new-cup';
    const result = { id: 'message-' + attempts, ...payload }; sent.push(result); return result;
  } }) } };
  return { api: context.module.exports, client, sent, rendered, get event() { return event; } };
}
test('publication waits for completed cup and successfully posted TOTT', async () => {
  const h = harness(); h.event.ceremony.teamOfTheTournament.postedAt = null;
  assert.equal((await h.api.publishCupStatistics({ client: h.client, eventKey: 'thursday' })).posted, false); assert.equal(h.sent.length, 0);
});
test('eight images share one dated announcement and concurrent calls send once', async () => {
  const h = harness(); await Promise.all([1, 2, 3].map(() => h.api.publishCupStatistics({ client: h.client, eventKey: 'thursday' })));
  assert.equal(h.sent.length, 1); assert.equal(h.sent[0].files.length, 8); assert.match(h.sent[0].content, /@everyone/); assert.match(h.sent[0].content, /24\.12\.2026/); assert.equal(Object.keys(h.event.ceremony.cupStatistics.messageIds).length, 8);
  assert.equal((await h.api.publishCupStatistics({ client: h.client, eventKey: 'thursday' })).reason, 'already_posted');
  assert.ok(h.sent.every(m => m.enforceNonce && m.allowedMentions.parse.includes('everyone')));
});
test('failed bundle retries as a single message', async () => {
  const h = harness({ failAt: 1 });
  await assert.rejects(h.api.publishCupStatistics({ client: h.client, eventKey: 'thursday' }), /temporary/);
  assert.equal(h.event.ceremony.cupStatistics.messageIds, undefined);
  await h.api.publishCupStatistics({ client: h.client, eventKey: 'thursday' }); assert.equal(h.sent.length, 1);
});
test('cycle reset during send never writes old statistics into the new cup', async () => {
  const h = harness({ resetAt: 1 }); await assert.rejects(h.api.publishCupStatistics({ client: h.client, eventKey: 'thursday' }), /früheren|zurückgesetzt/);
  assert.equal(h.sent.length, 1); assert.equal(h.event.ceremony.cupStatistics.postedAt, undefined);
});
test('earlier cups and special events are not back-posted by the initial rollout', async () => {
  const h = harness(); h.event.cycle.eventDate = '2026-12-23';
  assert.equal((await h.api.publishCupStatistics({ client: h.client, eventKey: 'thursday' })).reason, 'not_ready');
  h.event.cycle.eventDate = '2026-12-24'; assert.equal((await h.api.publishCupStatistics({ client: h.client, eventKey: 'bomber_halloween' })).reason, 'not_ready');
});
test('a message sent just before a crash is recovered by its own-bot marker', async () => {
  const crypto = require('node:crypto'); const nonce = crypto.createHash('sha256').update('cup-statistics:thursday:thursday:2026-12-24:bundle').digest('hex').slice(0, 24);
  const h = harness({ recovered: [{ id: 'already-sent', author: { id: 'bot' }, content: `||lnc-stat:${nonce}||` }] });
  await h.api.publishCupStatistics({ client: h.client, eventKey: 'thursday' });
  assert.equal(h.sent.length, 0); assert.equal(h.event.ceremony.cupStatistics.messageIds.overview, 'already-sent');
});
