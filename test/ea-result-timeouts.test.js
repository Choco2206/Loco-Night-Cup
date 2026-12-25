'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
let event, calls, failFinalize, edits;
const teams = { a: { id: 'a', clubName: 'A', manager: { userId: 'ua' } }, b: { id: 'b', clubName: 'B', manager: { userId: 'ub' } } };
const original = Module._load;
const finalize = async () => { if (failFinalize) throw Error('temporary'); calls++; };
Module._load = function(request, parent, main) {
  if (request === '../../app/constants') return { EVENT_KEYS: ['monday'] };
  if (request === '../events/event-repository') return { readEventData: () => structuredClone(event), updateEventData: (_, fn) => { const next = fn(structuredClone(event)); event = next; return next; } };
  if (request === '../teams/team-service') return { findTeamById: id => teams[id], isTeamMember: (team, user) => team?.manager.userId === user };
  if (request === '../team-of-the-tournament/ea-clubs-client') return {};
  if (request === '../groups/group-interactions') return { finalizeConfirmedGroupResult: finalize };
  if (request === '../knockout/knockout-interactions') return { finalizeConfirmedKnockoutResult: finalize };
  return original.call(this, request, parent, main);
};
const service = require('../src/domain/results/ea-result-service');
const timeouts = require('../src/domain/results/ea-result-timeouts');
Module._load = original;
const client = { channels: { fetch: async () => ({ messages: { fetch: async () => ({ edit: async payload => { edits.push(payload); } }) } }) } };
const part = teamId => ({ type: 'team', teamId, participantKey: `team:${teamId}` });
function setup(phase = 'group', source = 'manual') {
  calls = 0; edits = []; failFinalize = false;
  const match = { id: 'm1', home: part('a'), away: part('b'), status: 'open', reports: [], matchday: 1, result: null };
  event = { groups: { groups: { A: { slots: [part('a'), part('b')], matchdays: [{ matches: [match] }] } } }, knockout: { status: 'running', rounds: {} }, ceremony: {} };
  if (phase === 'knockout') { event.groups.groups = {}; event.knockout.rounds.final = { matches: [match] }; }
  const token = service.createSession('monday', phase, phase === 'group' ? 'A' : 'final', 'm1', 'ua');
  event.eaResultSessions[token].manualAllowed = true;
  event.eaResultSessions[token].candidate = { homeGoals: 2, awayGoals: 1, eaMatchId: 'ea-1', eaReferenceAt: new Date().toISOString() };
  service.propose('monday', token, 'ua', source === 'manual' ? { homeGoals: phase === 'group' ? 0 : 2, awayGoals: phase === 'group' ? 0 : 1 } : null);
  const get = () => service.fixtures(event, phase, phase === 'group' ? 'A' : 'final')[0];
  const deadline = Date.now() + 180000;
  Object.assign(get().eaResultProposal, { channelId: 'channel', messageId: 'message', confirmationDeadlineAt: new Date(deadline).toISOString() });
  return { token, get, deadline };
}
async function sweep(now) {
  const old = Module._load;
  Module._load = function(request, parent, main) {
    if (request === '../groups/group-interactions') return { finalizeConfirmedGroupResult: finalize };
    if (request === '../knockout/knockout-interactions') return { finalizeConfirmedKnockoutResult: finalize };
    return old.call(this, request, parent, main);
  };
  try { await timeouts.sweep(client, now); } finally { Module._load = old; }
}
for (const phase of ['group', 'knockout']) for (const source of ['ea', 'manual']) test(`${phase} ${source}: 3-minute boundary, finalization and no duplicate confirmation`, async () => {
  const h = setup(phase, source);
  await sweep(h.deadline - 1); assert.equal(h.get().result, null); assert.equal(calls, 0);
  await sweep(h.deadline); assert.equal(h.get().status, 'confirmed'); assert.equal(calls, 1);
  assert.equal(h.get().eaResultProposal.confirmationMode, 'timeout');
  assert.equal(h.get().result.source, source === 'ea' ? 'ea_confirmed' : 'teams');
  assert.equal(edits.length, 1); assert.equal(edits[0].components.length, 0);
  if (phase === 'knockout') assert.equal(event.knockout.status, 'completed');
  await sweep(h.deadline + 1000); assert.equal(calls, 1);
});
test('opponent rejection prevents automatic acceptance', async () => { const h = setup(); service.decide('monday', h.token, 'ub', false); await sweep(h.deadline); assert.equal(h.get().result, null); assert.equal(calls, 0); });
test('early opponent confirmation cannot be applied a second time by the timeout', async () => { const h = setup(); service.decide('monday', h.token, 'ub', true); await sweep(h.deadline); assert.equal(h.get().result.source, 'teams'); assert.equal(calls, 0); });
test('undelivered proposals and admin overrides remain protected', async () => {
  let h = setup(); delete h.get().eaResultProposal.messageId; await sweep(h.deadline); assert.equal(h.get().result, null);
  h = setup(); Object.assign(h.get(), { status: 'confirmed', result: { homeGoals: 4, awayGoals: 1, source: 'admin' } }); await sweep(h.deadline); assert.equal(h.get().result.source, 'admin'); assert.equal(calls, 0);
});
test('restart recovers a confirmed timeout whose downstream update previously failed', async () => {
  const h = setup(); failFinalize = true; await sweep(h.deadline); assert.equal(h.get().eaResultProposal.autoFinalizePending, true);
  event = structuredClone(event); failFinalize = false; await sweep(h.deadline + 1000);
  assert.equal(calls, 1); assert.equal(h.get().eaResultProposal.autoFinalizePending, undefined);
});
