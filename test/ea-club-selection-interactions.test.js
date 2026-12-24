'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const selection = require('../src/domain/teams/ea-club-selection');
function harness() {
  const writes = [];
  const team = { id: 'team1', clubName: 'Legacy', status: 'active', manager: { userId: 'owner' }, coManagers: [] };
  const noop = async () => {};
  const settings = { roles: { managerRoleId: 'manager' }, channels: { teamRegistrationChannelId: 'logos' }, teams: { maxLogoFileSizeMb: 5 } };
  const role = { id: 'manager' };
  const guild = { id: 'guild', roles: { cache: new Map([['manager', role]]) }, members: { fetch: async id => ({ roles: { cache: new Map(id === 'owner' ? [['manager', role]] : []) } }) } };
  const client = { channels: { fetch: async () => ({ send: async () => ({ id: 'logo-instruction' }) }) } };
  const service = { findTeamById: () => team, isTeamMember: (_, id) => id === team.manager.userId,
    updateTeamEaClub: data => { writes.push(data); return { ...team, eaClub: data.eaClub }; },
    createTeam: data => { writes.push(data); return { ...team, eaClub: data.eaClub }; },
    clearExpiredLogoUploads: () => [], requestLogoUpload: () => ({}), setLogoUploadInstructionMessage: noop };
  const dependencies = {
    './ea-club-selection': selection,
    '../../storage': { FILES: {}, readJson: () => settings },
    '../../storage/defaults': { createSettingsDefault: () => settings },
    './team-validation': { requireGuild: i => { if (!i.guild) throw Error('guild required'); } },
    './team-service': service,
    '../team-of-the-tournament': { resolveClub: async () => { const error = Error('multiple'); error.code = 'EA_CLUB_SELECTION_REQUIRED'; error.candidates = [{ clubId: '1', name: 'Legacy XI', platform: 'common-gen5' }, { clubId: '2', name: 'Legacy XF', platform: 'common-gen5' }]; throw error; } },
  };
  const fallback = new Proxy({}, { get: () => noop });
  const context = { module: { exports: {} }, require: id => dependencies[id] || fallback,
    console, setTimeout: () => ({ unref() {} }), clearTimeout };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/teams/team-interactions'), 'utf8'), context);
  function interaction(kind, customId, user = 'owner') {
    const replies = [];
    return { customId, guild, user: { id: user }, replies, values: ['2'], deferred: false, replied: false,
      fields: { getTextInputValue: key => key === 'ea_club_name' ? 'Legacy' : key === 'club_name' ? 'Legacy Cup Team' : '' },
      isButton: () => kind === 'button', isModalSubmit: () => kind === 'modal', isUserSelectMenu: () => false, isStringSelectMenu: () => kind === 'select',
      deferReply: async function() { this.deferred = true; }, deferUpdate: async function() { this.deferred = true; },
      editReply: async payload => replies.push(payload), reply: async payload => replies.push(payload) };
  }
  return { api: context.module.exports, writes, interaction, client, team };
}
test('link modal offers clubs and selection persists only the chosen ID, then blocks replay', async () => {
  const h = harness(); const modal = h.interaction('modal', 'team_ea_club_modal:team1');
  await h.api.handleInteraction(modal, h.client);
  assert.equal(h.writes.length, 0);
  const id = modal.replies[0].components[0].components[0].custom_id;
  const pick = h.interaction('select', id); await h.api.handleInteraction(pick, h.client);
  assert.equal(h.writes.length, 1); assert.equal(h.writes[0].eaClub.clubId, '2');
  await h.api.handleInteraction(h.interaction('select', id), h.client); assert.equal(h.writes.length, 1);
});
test('changed team permissions and another user cannot submit a pending choice', async () => {
  const h = harness(); const modal = h.interaction('modal', 'team_ea_club_modal:team1'); await h.api.handleInteraction(modal, h.client);
  const id = modal.replies[0].components[0].components[0].custom_id;
  const stranger = h.interaction('select', id, 'stranger'); await h.api.handleInteraction(stranger, h.client);
  assert.match(stranger.replies[0].content, /nicht zu dir/); assert.equal(h.writes.length, 0);
  h.team.manager.userId = 'new-owner';
  const oldOwner = h.interaction('select', id); await h.api.handleInteraction(oldOwner, h.client);
  assert.match(oldOwner.replies[0].content, /nicht bearbeiten/); assert.equal(h.writes.length, 0);
});
test('registration preserves form values and creates no team until a club is chosen', async () => {
  const h = harness(); const modal = h.interaction('modal', 'team_register_modal'); await h.api.handleInteraction(modal, h.client);
  assert.equal(h.writes.length, 0);
  const id = modal.replies[0].components[0].components[0].custom_id;
  const pick = h.interaction('select', id); await h.api.handleInteraction(pick, h.client);
  assert.equal(h.writes.length, 1); assert.equal(h.writes[0].clubName, 'Legacy Cup Team');
  assert.equal(h.writes[0].eaClub.clubId, '2'); assert.match(pick.replies[0].content, /wurde angelegt/);
});
