'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const { buildLogoUploadModal, buildLogoUploadButton, buildRegisterModal } = require('../src/domain/teams/team-components');
const settings = { teams: { maxLogoFileSizeMb: 5, clubNameMinLength: 2, clubNameMaxLength: 40 } };

test('upload modal requires exactly one file and registration retains all five fields', () => {
  const modal = buildLogoUploadModal({ id: 'team' }, settings).toJSON();
  assert.equal(modal.custom_id, 'team_logo_modal:team');
  assert.equal(modal.components[0].type, 18);
  assert.deepEqual(modal.components[0].component, {
    type: 19, custom_id: 'team_logo', min_values: 1, max_values: 1, required: true,
  });
  assert.equal(buildLogoUploadButton({ id: 'team' }).toJSON().components[0].custom_id, 'team_logo_update_open:team');
  assert.equal(buildRegisterModal(settings).toJSON().components.length, 5);
});

function harness(member = true) {
  const events = [];
  const team = { id: 'team', clubName: 'Loco', manager: { userId: 'owner' } };
  const attachment = { url: 'https://cdn.discordapp.com/logo.png', size: 10 };
  const mocks = {
    '../../storage': { FILES: {}, readJson: () => settings },
    '../../storage/defaults': { createSettingsDefault: () => settings },
    './team-validation': { requireGuild: () => {} },
    './team-service': { findTeamById: () => team, isTeamMember: () => member },
    './team-components': { buildLogoUploadModal: () => ({ custom_id: 'upload' }) },
    './team-logos': { saveLogoFromAttachment: async args => {
      assert.equal(args.team, team); assert.equal(args.attachment, attachment);
      assert.equal(args.userId, 'owner'); events.push('save'); return { team };
    } },
    '../nicknames': { setTeamManagerNickname: async () => events.push('nickname') },
    './team-overview': { refreshRegisteredTeamsOverview: async () => events.push('overview') },
    '../groups/group-posts': { refreshGroupPostsForTeam: async () => events.push('groups') },
  };
  const context = { require: name => mocks[name] || {}, module: { exports: {} }, console };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/teams/team-interactions'), 'utf8'), context);
  const interaction = {
    customId: 'team_logo_modal:team', guild: { id: 'guild' }, user: { id: 'owner' },
    isButton: () => false, isModalSubmit: () => true,
    fields: { getUploadedFiles: () => ({ size: 1, first: () => attachment }) },
    deferReply: async () => events.push('defer'),
    editReply: async payload => { events.push('reply'); assert.match(payload.content, /gespeichert/); },
    reply: async payload => events.push(payload.content),
  };
  return { handle: context.module.exports.handleInteraction, interaction, events };
}

test('modal saves its own attachment and refreshes the same logo consumers', async () => {
  const { handle, interaction, events } = harness();
  assert.equal(await handle(interaction, {}), true);
  assert.deepEqual(events, ['defer', 'save', 'nickname', 'overview', 'groups', 'reply']);
});

test('logo button opens a modal without sending a channel message', async () => {
  const { handle, interaction, events } = harness();
  interaction.customId = 'team_logo_update_open:team';
  interaction.isButton = () => true;
  interaction.showModal = async modal => { assert.equal(modal.custom_id, 'upload'); events.push('modal'); };
  await handle(interaction, {});
  assert.deepEqual(events, ['modal']);
});

test('a user outside the team cannot submit a logo', async () => {
  const { handle, interaction, events } = harness(false);
  await handle(interaction, {});
  assert.equal(events.length, 1);
  assert.match(events[0], /nicht bearbeiten/);
});

test('missing or multiple files cannot be saved', async () => {
  for (const size of [0, 2]) {
    const { handle, interaction, events } = harness();
    interaction.fields.getUploadedFiles = () => ({ size });
    interaction.editReply = async payload => events.push(payload.content);
    await handle(interaction, {});
    assert.equal(events.includes('save'), false);
    assert.match(events[1], /genau ein Teamlogo/);
  }
});
