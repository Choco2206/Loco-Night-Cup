'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function harness(allowed) {
  const replies = [], sends = []; let renders = 0;
  const deps = { '../../storage': { FILES: {}, readJson: () => ({ roles: { adminRoleIds: ['admin'] } }) }, '../../storage/defaults': { createSettingsDefault: () => ({}) },
    '../teams/team-service': { listVisibleTeams: () => [] },
    '../groups/group-dashboard-demo': { buildDashboardDemo: () => ({ teams: [], event: {} }) },
    '../groups/group-dashboard-model': { buildGroupDashboardModel: () => ({}) },
    '../../../utils/group-dashboard-renderer': { renderGroupDashboard: async () => { renders++; return { buffer: Buffer.from('image') }; } } };
  const context = { module: { exports: {} }, require: id => { if (!deps[id]) throw Error('Unexpected dependency '+id); return deps[id]; } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/admin/group-dashboard-test'), 'utf8'), context);
  const i = { customId: 'admin_group_dashboard_test', user: { id: 'owner' }, guild: { id: 'guild', members: { fetch: async () => ({ roles: { cache: { has: () => allowed } } }) } }, isStringSelectMenu: () => false,
    deferred: false, deferReply: async function() { this.deferred = true; }, editReply: async p => replies.push(p), reply: async p => replies.push(p) };
  const client = { channels: { fetch: async id => { assert.equal(id, '1525035287971889173'); return { send: async p => sends.push(p) }; } } };
  return { api: context.module.exports, i, client, sends, replies, get renders() { return renders; } };
}
test('unauthorized users cannot generate dashboard tests', async () => { const h = harness(false); await h.api.handleGroupDashboardTestInteraction(h.i, h.client); assert.equal(h.renders,0); assert.equal(h.sends.length,0); assert.match(h.replies[0].content,/Nur Admins/); });
test('admin test posts six marked examples in the test channel without event writes', async () => { const h = harness(true); await h.api.handleGroupDashboardTestInteraction(h.i, h.client); assert.equal(h.renders,6); assert.equal(h.sends[0].files.length,6); assert.match(h.sends[0].content,/BEISPIELDATEN/); });
test('new test button fits the existing admin panel without exceeding Discord limits', () => {
  const { buildAdminPanelPayload } = require('../src/domain/admin/admin-components'); const p=buildAdminPanelPayload('tests'); assert.equal(p.components.length,5);
  const rows=p.components.map(r=>r.toJSON());assert.ok(rows.some(r=>r.components.some(c=>c.custom_id==='admin_group_dashboard_test')));
  for(const row of rows){assert.ok(row.components.length<=5);for(const c of row.components)if(c.options)assert.ok(c.options.length<=25);}
});
