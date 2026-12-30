'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const discord = require('discord.js');
const release = require('../src/domain/knockout/knockout-release');
const { buildKnockoutRounds, ROUND_LABELS } = require('../src/domain/knockout/knockout-bracket');

function harness(count = 32) {
  const qualifiedTeams = Array.from({ length: count }, (_, i) => ({
    type: 'team', teamId: String(i + 1), participantKey: `team:${i + 1}`,
    displayName: `Team ${i + 1}`, seed: i + 1, groupKey: String(i % (count / 2)), groupRank: i < count / 2 ? 1 : 2,
  }));
  const bracket = buildKnockoutRounds({ eventKey: 'monday', qualifiedTeams });
  let event = { label: 'Montag', cycle: { cycleKey: 'monday_test' }, format: { size: count * 2 }, knockout: { ...bracket, status: 'created', qualifiedTeams } };
  let settings = { roles: { knockoutRoleIds: {} }, channels: {}, categories: {} };
  let messages = {};
  let api;
  let failChannel = null;
  let beforeRender = null;
  const log = [], renders = [], channels = new discord.Collection(), roles = new discord.Collection(), members = new discord.Collection();
  const client = { user: { id: 'bot' } };
  const guild = { client };
  guild.roles = {
    everyone: { id: 'everyone' }, cache: roles, fetch: async id => roles.get(id),
    create: async options => {
      log.push(`role:${options.name}`);
      const role = { ...options, id: `role-${roles.size}`, members: new discord.Collection() };
      roles.set(role.id, role); return role;
    },
  };
  for (const team of qualifiedTeams) {
    const member = { id: `user-${team.teamId}`, roles: {
      cache: new discord.Collection(),
      add: async id => { log.push(`assign:${member.id}:${id}`); member.roles.cache.set(id, roles.get(id)); roles.get(id).members.set(member.id, member); },
      remove: async id => { member.roles.cache.delete(id); roles.get(id).members.delete(member.id); },
    } };
    members.set(member.id, member);
  }
  guild.members = { fetch: async id => id ? members.get(id) : members };
  guild.channels = {
    cache: channels, fetch: async id => channels.get(id),
    create: async options => {
      log.push(`channel:${options.name}`);
      if (options.name === failChannel) throw Error('temporary Discord failure');
      const posted = new discord.Collection();
      const channel = {
        ...options, id: `channel-${channels.size}`, parentId: options.parent, client,
        isTextBased: () => options.type === discord.ChannelType.GuildText,
        permissionOverwrites: { cache: new discord.Collection(), edit: async (id, value) => log.push(`permission:${options.name}:${id}:${value.ViewChannel}`), delete: async () => {} },
        messages: { fetch: async id => typeof id === 'string' ? posted.get(id) : posted },
        send: async payload => {
          const id = `message-${posted.size}`;
          const message = { id, author: client.user, embeds: payload.embeds?.map(e => e.toJSON()) || [], edit: async updated => { log.push(`edit:${options.name}`); message.payload = updated; return message; }, payload };
          posted.set(id, message);
          log.push(payload.content?.includes('ist freigegeben') ? `release:${options.name}` : `post:${options.name}`);
          return message;
        },
      };
      channels.set(channel.id, channel); return channel;
    },
  };
  const deps = {
    'discord.js': discord,
    '../../app/constants': { EVENT_KEYS: ['monday'] },
    '../../app/async-coalescer': { enqueueCoalesced: async (_, task) => task() },
    '../../storage': {
      FILES: { settings: 'settings', messages: 'messages' },
      readJson: file => structuredClone(file === 'settings' ? settings : messages),
      updateJson: (file, defaults, update) => { if (file === 'settings') settings = update(settings); else messages = update(messages); },
    },
    '../../storage/defaults': { createSettingsDefault: () => ({}), createMessagesDefault: () => ({}) },
    '../events/event-repository': { readEventData: () => structuredClone(event), updateEventData: (_, update) => { event = update(event); } },
    '../groups/group-roles': { getConfiguredGuild: async () => guild, getTeamUserIds: team => team ? [`user-${team.teamId}`] : [] },
    '../teams/team-service': { findTeamById: teamId => ({ teamId, clubName: `Team ${teamId}` }) },
    './knockout-bracket': { ROUND_LABELS }, './knockout-release': release,
    '../../../utils/ko-image-renderer': { renderKoImage: async ({ phase }) => { renders.push(phase); log.push(`render:${phase}`); if (beforeRender) await beforeRender(phase); return { buffer: Buffer.from('image'), fileName: `${phase}.png` }; } },
    '../graphics/graphics-profile': { getGraphicsVariant: () => 'fc27' },
    '../events/bomber-x-loco-config': { isBomberXLocoEvent: () => false },
    '../events/loco-zwergen-cup-config': { isLocoZwergenCupEvent: () => false },
  };
  function boot() {
    const ctx = { module: { exports: {} }, require: id => { assert.ok(deps[id], id); return deps[id]; }, console: { info() {}, warn() {}, error() {} }, setTimeout: () => ({ unref() {} }), clearTimeout() {}, Date };
    vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/knockout/knockout-posts'), 'utf8'), ctx);
    api = ctx.module.exports;
  }
  boot();
  const resultContext = { module: { exports: {} }, require: id => deps[id], Date };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/knockout/knockout-results'), 'utf8'), resultContext);
  return {
    confirm(roundKey, matchId) {
      return resultContext.module.exports.setAdminResult({ eventKey: 'monday', roundKey, matchId,
        adminUserId: 'admin', homeGoals: '2', awayGoals: '1' });
    },
    log, renders, channels, roles, members,
    get event() { return event; },
    get messages() { return messages; },
    get settings() { return settings; },
    failOn(name) { failChannel = name; },
    onRender(callback) { beforeRender = callback; },
    restart: boot,
    refresh: () => api.upsertKnockoutPost({ client, guild, eventKey: 'monday', event }),
  };
}

for (const count of [4, 8, 16, 32]) {
  test(`${count} qualifiers: release current round before preparing the next stage or overview image`, async () => {
    const h = harness(count);
    const first = h.event.knockout.firstRoundKey;
    const names = { round_of_32: 'ko-sechzehntelfinale', round_of_16: 'ko-achtelfinale', quarter_final: 'ko-viertelfinale', semi_final: 'ko-halbfinale' };
    const firstChannels = { round_of_32: 'ergebnisse-sechzehntelfinale', round_of_16: 'ergebnisse-achtelfinale', quarter_final: 'ergebnisse-viertelfinale', semi_final: 'ergebnisse-halbfinale' };
    const before = structuredClone(h.event.knockout.rounds);
    await h.refresh();
    const ping = h.log.indexOf(`release:${names[first]}`);
    assert.ok(ping >= 0);
    const firstRole = h.settings.roles.knockoutRoleIds[first];
    assert.equal(h.roles.get(firstRole).members.size, count);
    assert.ok(h.log.indexOf(`permission:${firstChannels[first]}:${firstRole}:true`) < ping);
    assert.ok(h.log.indexOf(`post:${firstChannels[first]}`) < ping);
    assert.ok(h.log.indexOf('render:qualification_overview') > ping);
    const plan = release.getRoundPostPlan(h.event);
    for (const next of plan.next) assert.ok(h.log.indexOf(`render:${next}`) > ping);
    const expected = [...plan.current, ...plan.next, 'qualification_overview'].sort();
    assert.deepEqual(h.renders.slice().sort(), expected);
    assert.deepEqual(h.event.knockout.rounds[first].matches, before[first].matches);
    assert.equal(h.log.filter(x => x.startsWith('release:')).length, 1);
    h.restart();
    const channelCount = h.channels.size;
    await h.refresh();
    assert.equal(h.channels.size, channelCount);
    assert.equal(h.log.filter(x => x.startsWith('release:')).length, 1, 'no duplicate ping on restart');
  });
}

test('failure preparing the next round preserves the first release and recovers without duplicates', async () => {
  const h = harness(32);
  h.failOn('ko-achtelfinale');
  await assert.rejects(h.refresh(), /temporary Discord failure/);
  assert.ok(h.event.knockout.rounds.round_of_32.channelId);
  assert.ok(h.messages.knockout.monday.rounds.round_of_32.releaseMessageId);
  assert.equal(h.log.filter(x => x.startsWith('release:')).length, 1);
  h.failOn(null); h.restart(); await h.refresh();
  assert.equal(h.log.filter(x => x.startsWith('release:')).length, 1);
  assert.ok(h.event.knockout.rounds.round_of_16.channelId);
});

test('early winners receive next-round access without releasing that round before all results', async () => {
  const h = harness(16);
  await h.refresh();
  const first = h.event.knockout.rounds.round_of_16;
  const next = h.event.knockout.rounds.quarter_final;
  const match = first.matches[0];
  match.status = 'confirmed'; match.winner = match.home;
  const target = next.matches.find(m => m.id === match.next.matchId);
  target[match.next.side] = structuredClone(match.winner);
  await h.refresh();
  const role = h.settings.roles.knockoutRoleIds.quarter_final;
  assert.ok(h.members.get(`user-${match.home.teamId}`).roles.cache.has(role));
  assert.equal(h.log.includes('release:ko-viertelfinale'), false);
});

test('after a stage completes the next release precedes preparation of its successor', async () => {
  const h = harness(32); await h.refresh();
  const rounds = h.event.knockout.rounds;
  for (const match of rounds.round_of_32.matches) {
    match.status = 'confirmed'; match.winner = match.home;
    const next = rounds[match.next.roundKey].matches.find(m => m.id === match.next.matchId);
    next[match.next.side] = structuredClone(match.home);
  }
  rounds.round_of_32.status = 'completed';
  for (const match of rounds.round_of_16.matches) { match.status = 'open'; match.release = { releasedAt: new Date().toISOString() }; }
  rounds.round_of_16.status = 'open';
  const offset = h.log.length; await h.refresh();
  const log = h.log.slice(offset);
  assert.ok(log.indexOf('release:ko-achtelfinale') >= 0);
  assert.ok(log.indexOf('release:ko-achtelfinale') < log.indexOf('render:quarter_final'));
  assert.equal(h.event.knockout.rounds.semi_final.channelId, null);
});

test('a concurrently completed prerequisite cannot release a snapshot missing participants or roles', async () => {
  const h = harness(16);
  h.onRender(phase => {
    if (phase !== 'quarter_final') return;
    h.event.knockout.rounds.round_of_16.status = 'completed';
    for (const match of h.event.knockout.rounds.quarter_final.matches) {
      match.home = { type: 'team', teamId: '1' }; match.away = { type: 'team', teamId: '2' };
      match.status = 'open'; match.release = { releasedAt: new Date().toISOString() };
    }
  });
  await h.refresh();
  assert.equal(h.log.includes('release:ko-viertelfinale'), false);
  h.onRender(null); await h.refresh();
  assert.equal(h.log.includes('release:ko-viertelfinale'), true);
});

test('semifinals prepare both placement channels and completion refreshes both terminal matches', () => {
  const h = harness(4);
  assert.deepEqual(release.getRoundPostPlan(h.event).next, ['third_place', 'final']);
  for (const round of Object.values(h.event.knockout.rounds)) {
    if (!round.matches?.length) continue;
    round.status = 'completed'; for (const match of round.matches) match.status = 'confirmed';
  }
  assert.deepEqual(release.getRoundPostPlan(h.event).current, ['third_place', 'final']);
});


test('role assignment failure prevents release until all participants have access', async () => {
  const h = harness(16);
  const member = h.members.get('user-1');
  const original = member.roles.add;
  member.roles.add = async () => { throw Error('role permission missing'); };
  await assert.rejects(h.refresh(), /role permission missing/);
  assert.equal(h.log.some(x => x.startsWith('release:')), false);
  member.roles.add = original; await h.refresh();
  assert.equal(h.log.filter(x => x.startsWith('release:')).length, 1);
});

test('image failure still provides fixtures and buttons before release', async () => {
  const h = harness(8);
  h.onRender(() => { throw Error('renderer unavailable'); });
  await h.refresh();
  const results = [...h.channels.values()].find(c => c.name === 'ergebnisse-viertelfinale');
  const posts = await results.messages.fetch({ limit: 50 });
  assert.ok(posts.first().payload.components.length);
  assert.ok(posts.first().payload.embeds[0].toJSON().description.includes('Team'));
  assert.ok(h.log.includes('release:ko-viertelfinale'));
});

for (const count of [4, 8, 16, 32]) {
  test(`${count} qualifiers: real result progression through final and third place keeps every winner and placement`, async () => {
    const h = harness(count);
    await h.refresh();
    const stages = ['round_of_32', 'round_of_16', 'quarter_final', 'semi_final', 'third_place', 'final'];
    for (const key of stages) {
      const round = h.event.knockout.rounds[key];
      if (!round?.matches?.length) continue;
      for (const match of round.matches) {
        assert.equal(match.home.type, 'team'); assert.equal(match.away.type, 'team');
        const winnerId = match.home.teamId;
        h.confirm(key, match.id);
        assert.equal(h.event.knockout.rounds[key].matches.find(m => m.id === match.id).winner.teamId, winnerId);
      }
      await h.refresh();
      h.restart();
    }
    assert.equal(h.event.knockout.status, 'completed');
    const placements = h.event.knockout.placements;
    assert.equal(new Set([placements.firstTeamId, placements.secondTeamId, placements.thirdTeamId, placements.fourthTeamId]).size, 4);
    assert.equal(h.event.ceremony.status, 'ready');
    const expectedPings = stages.filter(key => h.event.knockout.rounds[key]?.matches?.length).length;
    assert.equal(h.log.filter(x => x.startsWith('release:')).length, expectedPings);
  });
}


test('permission write failure prevents a release with inaccessible channels', async () => {
  const h = harness(8);
  await h.refresh();
  const round = h.event.knockout.rounds.quarter_final;
  const channel = h.channels.get(round.resultsChannelId);
  const original = channel.permissionOverwrites.edit;
  channel.permissionOverwrites.edit = async () => { throw Error('channel permissions unavailable'); };
  // Simulate recovery of the channel setup before any successful announcement.
  const state = h.messages.knockout.monday.rounds.quarter_final;
  state.releaseMessageId = null;
  await assert.rejects(h.refresh(), /channel permissions unavailable/);
  assert.equal(h.log.filter(x => x.startsWith('release:')).length, 1);
  channel.permissionOverwrites.edit = original;
});
