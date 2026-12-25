'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');
let event;
let data = [];
let fail = false;
let finalized = 0;
const now = Date.now();
const teams = {
  a: { id: 'a', clubName: 'Loco Squad', manager: { userId: 'ua' }, coManagers: [{ userId: 'coa' }], eaClub: { clubId: '111' } },
  b: { id: 'b', clubName: 'Locolinho', manager: { userId: 'ub' }, coManagers: [{ userId: 'cob' }], eaClub: { clubId: '222' } },
};
const original = Module._load;
Module._load = function(request, parent, main) {
  if (request === '../events/event-repository') return {
    readEventData: () => structuredClone(event), updateEventData: (_, fn) => { event = fn(structuredClone(event)); return event; },
  };
  if (request === '../teams/team-service') return { findTeamById: id => teams[id], isTeamMember: (team, user) => team && [team.manager.userId, ...team.coManagers.map(c => c.userId)].includes(user) };
  if (request === '../team-of-the-tournament/ea-clubs-client') return { getFriendlyMatches: async () => { if (fail) throw new Error('HTTP403'); return data; } };
  return original.call(this, request, parent, main);
};
const ui = require('../src/domain/results/ea-result-interactions');
Module._load = original;
const part = teamId => ({ type: 'team', teamId, participantKey: `team:${teamId}` });
function setup() {
  data = []; fail = false; finalized = 0;
  const match = { id: 'group_A_day_1', home: part('a'), away: part('b'), matchday: 1, status: 'confirmed', reports: [],
    release: { releasedAt: new Date(now - 20 * 60000).toISOString() },
    result: { homeGoals: 0, awayGoals: 0, source: 'slot_timeout_0_0', confirmedAt: new Date(now - 1000).toISOString() } };
  event = { groups: { groups: { A: { slots: [part('a'), part('b')], matchdays: [{ matches: [match] }] } } }, knockout: { rounds: {} }, ceremony: {} };
}
const toJSON = rows => (rows || []).map(r => r.toJSON());
function interaction(customId, user = 'ua', values = null) {
  const i = { customId, user: { id: user }, channelId: 'result-channel', values, replies: [], sent: [], edits: [],
    isButton: () => !values && !customId.startsWith('ear_score'), isStringSelectMenu: () => !!values, isModalSubmit: () => customId.startsWith('ear_score'),
    reply: async payload => { toJSON(payload.components); i.replies.push(payload); },
    update: async payload => { toJSON(payload.components); i.replies.push(payload); },
    deferUpdate: async () => {}, deferReply: async () => {},
    editReply: async payload => { toJSON(payload.components); i.replies.push(payload); },
    showModal: async modal => { i.modal = modal.toJSON(); },
    channel: { send: async payload => { assert.equal(typeof payload.content, 'string'); toJSON(payload.components); i.sent.push(payload); return { id: 'notice' }; } },
    message: { edit: async payload => { i.edits.push(payload); } },
  };
  return i;
}
async function click(i) {
  const old = Module._load;
  Module._load = function(request, parent, main) {
    if (request === '../groups/group-interactions') return { finalizeConfirmedGroupResult: async () => { finalized++; } };
    return old.call(this, request, parent, main);
  };
  try { return await ui.handleInteraction(i, {}); } finally { Module._load = old; }
}
function actionId(payload, index = 0) { return toJSON(payload.components)[0].components[index].custom_id; }

test('Discord flow selects the old matchday, previews EA, mentions opponents and finalizes only after confirmation', async () => {
  setup();
  const open = interaction('group_result_open:monday:A'); await click(open);
  assert.match(open.replies[0].content, /EA-Ergebnis abrufen/);
  const day = interaction(actionId(open.replies[0]), 'ua', ['1']); await click(day);
  assert.match(toJSON(day.replies[0].components)[0].components[0].options[0].description, /Automatische Wertung/);
  data = [{ matchId: 'ea-proof', timestamp: Math.floor((now - 10 * 60000) / 1000), clubs: {
    111: { goals: '2', details: { name: 'Loco Squad' } }, 222: { goals: '1', details: { name: 'Locolinho' } },
  } }];
  const select = interaction(actionId(day.replies[0]), 'ua', ['group_A_day_1']); await click(select);
  assert.match(select.replies[0].content, /2:1/);
  assert.equal(toJSON(select.replies[0].components)[0].components.length, 2);
  const adopt = interaction(actionId(select.replies[0])); await click(adopt);
  assert.equal(finalized, 0);
  assert.deepEqual(adopt.sent[0].allowedMentions.users, ['ub', 'cob']);
  assert.match(adopt.sent[0].content, /<@ub>/);
  assert.match(adopt.sent[0].content, /3 Minuten/);
  assert.match(adopt.sent[0].content, /<t:\d+:R>/);
  const deadline = event.groups.groups.A.matchdays[0].matches[0].eaResultProposal.confirmationDeadlineAt;
  assert.ok(Date.parse(deadline) > Date.now() + 170000);
  const confirm = interaction(actionId(adopt.sent[0]), 'ub'); await click(confirm);
  assert.equal(finalized, 1);
  assert.equal(confirm.edits[0].components.length, 0);
  assert.match(confirm.edits[0].content, /Ergebnis sitzt/);
  assert.deepEqual(confirm.edits[0].allowedMentions.users, ['ua', 'coa', 'ub', 'cob']);
  assert.equal(event.groups.groups.A.matchdays[0].matches[0].result.eaMatchId, 'ea-proof');
});
test('not-yet-published match offers retry and manual entry without changing old score', async () => {
  setup(); const select = interaction('ear_match:monday:group:A', 'ua', ['group_A_day_1']); await click(select);
  const fetch = interaction(actionId(select.replies[0])); await click(fetch);
  assert.match(fetch.replies[0].content, /EA braucht noch einen Moment/);
  assert.equal(toJSON(fetch.replies[0].components)[0].components.length, 2);
  assert.equal(event.groups.groups.A.matchdays[0].matches[0].result.source, 'slot_timeout_0_0');
});
test('unreachable EA explains the connection failure and keeps retry available', async () => {
  setup(); const select = interaction('ear_match:monday:group:A', 'ua', ['group_A_day_1']); await click(select); fail = true;
  const fetch = interaction(actionId(select.replies[0])); await click(fetch);
  assert.match(fetch.replies[0].content, /nicht zuverlässig erreichbar/);
  assert.match(actionId(fetch.replies[0]), /ear_fetch/);
});
test('manual alternative opens score modal for the exact selected fixture', async () => {
  setup(); const select = interaction('ear_match:monday:group:A', 'ua', ['group_A_day_1']); await click(select);
  const manual = interaction(actionId(select.replies[0], 1)); await click(manual);
  assert.match(manual.modal.custom_id, /^ear_score:monday:/);
  assert.equal(manual.modal.components.length, 2);
});

test('incorrect EA 3:0 preview can be manually reported as 0:0 and only changes after opponent confirmation', async () => {
  setup();
  data = [{ matchId: 'ea-draw-disconnect', timestamp: Math.floor((now - 10 * 60000) / 1000), clubs: {
    111: { goals: '0', details: { name: 'Loco Squad' } }, 222: { goals: '3', details: { name: 'Locolinho' } },
  } }];
  const select = interaction('ear_match:monday:group:A', 'ua', ['group_A_day_1']); await click(select);
  assert.match(select.replies[0].content, /0:3/);
  const buttons = toJSON(select.replies[0].components)[0].components;
  assert.match(buttons[1].label, /Stimmt nicht/);
  const manual = interaction(buttons[1].custom_id); await click(manual);
  assert.ok(manual.modal);
  const submit = interaction(manual.modal.custom_id);
  submit.fields = { getTextInputValue: () => '0' };
  await click(submit);
  const match = () => event.groups.groups.A.matchdays[0].matches[0];
  assert.equal(match().result.source, 'slot_timeout_0_0');
  assert.equal(match().eaResultProposal.source, 'manual');
  assert.equal(match().eaResultProposal.eaMatchId, null);
  assert.match(submit.sent[0].content, /0:0/);
  assert.deepEqual(submit.sent[0].allowedMentions.users, ['ub', 'cob']);
  const confirm = interaction(actionId(submit.sent[0]), 'cob'); await click(confirm);
  assert.equal(match().result.source, 'teams');
  assert.deepEqual([match().result.homeGoals, match().result.awayGoals], [0, 0]);
  assert.equal(finalized, 1);
});
