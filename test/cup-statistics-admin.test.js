'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function harness(allowed = true) {
  let sends = 0, renders = 0;
  const replies = [];
  const dependencies = {
    '../../storage': { FILES: {}, readJson: () => ({ roles: { adminRoleIds: ['admin'] } }) },
    '../../storage/defaults': { createSettingsDefault() {} },
    '../events/event-repository': { readEventData: () => ({ cycle: { eventDate: '2026-12-24' } }) },
    '../teams/team-service': { listVisibleTeams: () => [] },
    '../statistics/cup-statistics': require('../src/domain/statistics/cup-statistics'),
    '../statistics/cup-statistics-demo': require('../src/domain/statistics/cup-statistics-demo'),
    '../../../utils/cup-statistics-renderer': { KEYS: Array.from({ length: 8 }, (_, i) => String(i)), renderCupStatistics: async () => { renders++; return { buffer: Buffer.from('image'), fileName: 'TEST.jpg' }; } },
  };
  const context = { module: { exports: {} }, require: id => { if (!dependencies[id]) throw Error('Unexpected dependency: ' + id); return dependencies[id]; } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/admin/cup-statistics-test'), 'utf8'), context);
  const interaction = { customId: 'admin_cup_stats_demo', user: { id: 'user' }, guild: { id: 'guild', members: { fetch: async () => ({ roles: { cache: { has: () => allowed } } }) } },
    isStringSelectMenu: () => false, deferred: false, deferReply: async function() { this.deferred = true; }, editReply: async p => replies.push(p), reply: async p => replies.push(p) };
  const client = { channels: { fetch: async id => { assert.equal(id, '1525035287971889173'); return { send: async payload => { sends++; assert.equal(payload.files.length, 8); assert.match(payload.content, /BEISPIELDATEN/); } }; } } };
  return { api: context.module.exports, interaction, client, replies, get sends() { return sends; }, get renders() { return renders; } };
}
test('non-admin cannot generate or post statistics previews', async () => {
  const h = harness(false); await h.api.handleCupStatisticsTestInteraction(h.interaction, h.client);
  assert.equal(h.sends, 0); assert.equal(h.renders, 0); assert.match(h.replies[0].content, /Nur Admins/);
});
test('admin demo posts eight clearly marked previews only in the test channel', async () => {
  const h = harness(); await h.api.handleCupStatisticsTestInteraction(h.interaction, h.client);
  assert.equal(h.sends, 1); assert.equal(h.renders, 8); assert.match(h.replies[0].content, /acht/);
});
test('admin test panel offers sample data and seven stored-cup choices', async () => {
  const h = harness(); h.interaction.customId = 'admin_cup_statistics_test';
  await h.api.handleCupStatisticsTestInteraction(h.interaction, h.client);
  assert.equal(h.replies[0].components[1].components[0].options.length, 7); assert.equal(h.sends, 0);
});
test('actual-data preview refuses a cup without stored EA values', async () => {
  const h = harness(); h.interaction.customId = 'admin_cup_stats_real'; h.interaction.values = ['thursday'];
  await h.api.handleCupStatisticsTestInteraction(h.interaction, h.client);
  assert.equal(h.sends, 0); assert.match(h.replies[0].content, /noch keine passenden EA-Spielerwerte/);
});
test('Tests category exposes the statistics button within Discord row and select limits', () => {
  const { buildAdminPanelPayload } = require('../src/domain/admin/admin-components');
  const payload = buildAdminPanelPayload('tests'); assert.ok(payload.components.length <= 5);
  const rows = payload.components.map(row => row.toJSON());
  assert.ok(rows.some(row => row.components.some(c => c.custom_id === 'admin_cup_statistics_test')));
  for (const row of rows) { assert.ok(row.components.length <= 5); for (const c of row.components) if (c.options) assert.ok(c.options.length <= 25); }
});
