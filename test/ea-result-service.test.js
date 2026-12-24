'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');
let event;
let response = [];
let fail = false;
const now = Date.now();
const teams = {
  a: { id: 'a', clubName: 'Loco Squad', manager: { userId: 'ua' }, eaClub: { clubId: '111', platform: 'common-gen5' } },
  b: { id: 'b', clubName: 'Locolinho', manager: { userId: 'ub' }, eaClub: { clubId: '222', platform: 'common-gen5' } },
};
const original = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === '../events/event-repository') return {
    readEventData: () => structuredClone(event),
    updateEventData: (_, fn) => { const next = fn(structuredClone(event)); event = next; return next; },
  };
  if (request === '../teams/team-service') return { findTeamById: id => teams[id], isTeamMember: (team, user) => team?.manager.userId === user };
  if (request === '../team-of-the-tournament/ea-clubs-client') return { getFriendlyMatches: async () => { if (fail) throw new Error('403'); return response; } };
  return original.call(this, request, parent, isMain);
};
const service = require('../src/domain/results/ea-result-service');
Module._load = original;
const part = teamId => ({ type: 'team', teamId, participantKey: `team:${teamId}`, displayName: teams[teamId].clubName });
function fixture(id = 'm1', day = 1) {
  return { id, matchday: day, status: 'open', home: part('a'), away: part('b'), reports: [], result: null,
    release: { releasedAt: new Date(now - 20 * 60000).toISOString() } };
}
function setup() {
  fail = false; response = [];
  teams.b.eaClub = { clubId: '222', platform: 'common-gen5' };
  const match = fixture();
  event = { createdAt: new Date(now - 60 * 60000).toISOString(), groups: { groups: { A: {
    groupKey: 'A', slots: [part('a'), part('b')], matchdays: [{ matches: [match] }, { matches: [fixture('m2', 2)] }],
  } } }, knockout: { rounds: {} }, ceremony: {} };
  return match;
}
function current() { return event.groups.groups.A.matchdays[0].matches[0]; }
function raw(id = 'ea1', options = {}) {
  return { matchId: id, timestamp: Math.floor((now - 10 * 60000) / 1000), clubs: {
    222: { goals: '1', details: { name: 'Locolinho', clubId: '222' } },
    111: { goals: '3', details: { name: 'Loco Squad', clubId: '111' } },
  }, ...options };
}
function session() { return service.createSession('monday', 'group', 'A', 'm1', 'ua'); }
function manual(token) { event.eaResultSessions[token].manualAllowed = true; return service.propose('monday', token, 'ua', { homeGoals: '3', awayGoals: '1' }); }

test('all own matchdays remain selectable regardless of release and automatic score', () => {
  setup(); current().status = 'confirmed'; current().result = { homeGoals: 0, awayGoals: 0, source: 'slot_timeout_0_0' };
  event.groups.groups.A.matchdays[1].matches[0].release = {};
  assert.equal(service.selectable(event, 'group', 'A', 'ua').length, 2);
  assert.equal(service.selectable(event, 'group', 'A', 'outsider').length, 0);
});
test('automatic zero stays counted until the opponent explicitly confirms, even after next matchday', () => {
  setup(); current().status = 'confirmed'; current().result = { homeGoals: 0, awayGoals: 0, source: 'slot_timeout_0_0', confirmedAt: new Date(now).toISOString() };
  const token = session(); manual(token);
  assert.equal(current().result.homeGoals, 0);
  assert.throws(() => service.decide('monday', token, 'ua', true), /gegnerische/);
  const outcome = service.decide('monday', token, 'ub', true);
  assert.equal(outcome.match.result.homeGoals, 3);
  assert.equal(current().resultHistory[0].result.source, 'slot_timeout_0_0');
  assert.equal(outcome.group.standings.find(r => r.teamId === 'a').points, 3);
  assert.throws(() => service.decide('monday', token, 'ub', true), /erledigt/);
});
test('rejecting preserves the automatic score and permits a new report', () => {
  setup(); current().status = 'confirmed'; current().result = { homeGoals: 0, awayGoals: 0, source: 'matchday_timeout_0_0' };
  const token = session(); manual(token); service.decide('monday', token, 'ub', false);
  assert.equal(current().result.homeGoals, 0);
  assert.ok(session());
});
test('cannot alter already confirmed real or administrative results', () => {
  for (const source of ['admin', 'teams', 'ea_confirmed', 'team_timeout']) {
    setup(); current().status = 'confirmed'; current().result = { source, homeGoals: 0, awayGoals: 0 };
    assert.throws(session, /bereits bestätigt/);
  }
});
test('zero correction refuses to change generated knockout brackets, including races', () => {
  setup(); current().status = 'confirmed'; current().result = { source: 'slot_timeout_0_0', homeGoals: 0, awayGoals: 0 };
  const token = session(); manual(token);
  event.knockout.rounds.final = { matches: [fixture('final')] };
  assert.throws(() => service.decide('monday', token, 'ub', true), /K.O.-Phase/);
  assert.equal(current().result.homeGoals, 0);
});
test('sessions validate manager ownership, current memberships and replaced participants', () => {
  setup(); const token = session();
  assert.throws(() => service.sessionContext(event, token, 'ub'), /anderen Manager/);
  assert.throws(() => service.decide('monday', token, 'outsider', true), /berechtigt/);
  current().away.teamId = 'replacement';
  assert.throws(() => service.sessionContext(event, token, 'ua'), /geändert/);
});
test('EA identity uses both club IDs and oriented goals rather than response ordering', () => {
  setup(); const found = service.identifyCandidates([raw()], current(), [teams.a, teams.b], event, now);
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].homeGoals, found[0].awayGoals], [3, 1]);
  assert.equal(found[0].eaMatchId, 'ea1');
});
test('one club link requires the exact opponent name, never just a matching time', () => {
  setup(); teams.b.eaClub = null;
  assert.equal(service.identifyCandidates([raw()], current(), [teams.a, teams.b], event, now).length, 1);
  const wrong = raw(); wrong.clubs['222'].details.name = 'Falscher Gegner';
  assert.equal(service.identifyCandidates([wrong], current(), [teams.a, teams.b], event, now).length, 0);
});
test('rejects stale timestamps, wrong IDs, DNF, invalid scores and used EA reports', () => {
  setup();
  const wrongId = raw(); wrongId.clubs['222'].details.clubId = '333';
  const dnf = raw(); dnf.clubs['111'].winnerByDnf = '1';
  const badScore = raw(); badScore.clubs['111'].goals = null;
  for (const candidate of [wrongId, dnf, badScore, raw('old', { timestamp: Math.floor((now - 90 * 60000) / 1000) })]) {
    assert.equal(service.identifyCandidates([candidate], current(), [teams.a, teams.b], event, now).length, 0);
  }
  event.groups.groups.A.matchdays[1].matches[0].result = { eaMatchId: 'ea1' };
  assert.equal(service.identifyCandidates([raw()], current(), [teams.a, teams.b], event, now).length, 0);
});
test('empty EA histories preserve all match data and never fabricate a draw', async () => {
  setup(); const token = session();
  assert.equal(await service.lookup('monday', token, 'ua'), null);
  assert.equal(current().result, null);
  assert.equal(current().status, 'open');
});
test('HTTP errors are distinct from an empty EA match history', async () => {
  setup(); const token = session(); fail = true;
  await assert.rejects(service.lookup('monday', token, 'ua'), /nicht zuverlässig erreichbar/);
});
test('ambiguous matches require manual input rather than selecting the newest one', async () => {
  setup(); const token = session(); response = [raw('one'), raw('two')];
  await assert.rejects(service.lookup('monday', token, 'ua'), /Mehrere passende/);
});
test('EA result persists the verified match ID and original timestamp for delayed TOTT capture', async () => {
  setup(); const token = session(); response = [raw()];
  const found = await service.lookup('monday', token, 'ua');
  service.propose('monday', token, 'ua');
  const outcome = service.decide('monday', token, 'ub', true);
  assert.equal(outcome.match.result.eaMatchId, 'ea1');
  assert.equal(outcome.match.result.eaReferenceAt, found.eaReferenceAt);
  assert.equal(outcome.match.result.source, 'ea_confirmed');
});
test('only one concurrent proposal can be adopted', () => {
  setup(); const one = session(); const two = session(); manual(one);
  assert.throws(() => manual(two), /bereits/);
});
test('pending proposal sessions survive ordinary session cleanup and restart', () => {
  setup(); const one = session(); manual(one);
  event.eaResultSessions[one].expiresAt = now - 1;
  service.createSession('monday', 'group', 'A', 'm2', 'ua');
  assert.ok(event.eaResultSessions[one]);
  assert.equal(service.decide('monday', one, 'ub', true).status, 'confirmed');
});
test('an admin change invalidates any pending proposal', () => {
  setup(); const token = session(); manual(token);
  current().status = 'confirmed'; current().result = { source: 'admin', homeGoals: 0, awayGoals: 2 };
  assert.throws(() => service.decide('monday', token, 'ub', true), /bereits bestätigt/);
});
test('unreleased fixture can be manually reported with explicit opponent confirmation', () => {
  setup(); current().release = {};
  const token = session(); manual(token);
  assert.equal(service.decide('monday', token, 'ub', true).match.result.homeGoals, 3);
});
test('knockout confirmation advances the existing bracket and rejects draw reports', () => {
  setup(); const final = fixture('final'); final.status = 'locked'; final.home = null; final.away = part('b');
  const match = fixture('semi'); match.next = { roundKey: 'final', matchId: 'final', side: 'home' };
  event.knockout = { status: 'running', rounds: { semi_final: { matches: [match] }, final: { matches: [final] } } };
  const token = service.createSession('monday', 'knockout', 'semi_final', 'semi', 'ua');
  event.eaResultSessions[token].manualAllowed = true;
  assert.throws(() => service.propose('monday', token, 'ua', { homeGoals: 1, awayGoals: 1 }), /Sieger/);
  manual(token); service.decide('monday', token, 'ub', true);
  assert.equal(event.knockout.rounds.final.matches[0].home.teamId, 'a');
  assert.equal(event.knockout.rounds.final.matches[0].status, 'open');
});

test('confirmed final exposes tournament completion for Hall of Fame, rankings and TOTT posting', () => {
  setup(); event.knockout = { status: 'running', rounds: { final: { matches: [fixture('final')] } } };
  const token = service.createSession('monday', 'knockout', 'final', 'final', 'ua');
  manual(token);
  const outcome = service.decide('monday', token, 'ub', true);
  assert.equal(outcome.completed, true);
  assert.equal(outcome.event.knockout.placements.firstTeamId, 'a');
  assert.equal(outcome.event.ceremony.status, 'ready');
});
test('an EA pending proposal can replace an automatic zero applied after it was submitted', () => {
  setup(); const token = session(); manual(token);
  current().status = 'confirmed'; current().result = { homeGoals: 0, awayGoals: 0, source: 'slot_timeout_0_0' };
  assert.equal(service.decide('monday', token, 'ub', true).match.result.homeGoals, 3);
});

test('old confirmations cannot affect a new Cup cycle with the same teams and fixture IDs', () => {
  setup(); event.cycle = { cycleKey: 'monday_2026-12-21' }; const token = session(); manual(token);
  event.cycle.cycleKey = 'monday_2026-12-28';
  assert.throws(() => service.decide('monday', token, 'ub', true), /geändert/);
});

test('manual report is unavailable before an EA lookup and becomes available after an empty response', async () => {
  setup(); const token = session();
  assert.throws(() => service.propose('monday', token, 'ua', { homeGoals: 1, awayGoals: 0 }), /EA-Abruf/);
  assert.equal(await service.lookup('monday', token, 'ua'), null);
  assert.equal(service.propose('monday', token, 'ua', { homeGoals: 1, awayGoals: 0 }).proposal.source, 'manual');
});
test('a successful EA preview permits a manual alternative while confirmed EA results remain locked', async () => {
  setup(); const token = session(); response = [raw()];
  await service.lookup('monday', token, 'ua');
  const candidate = structuredClone(event.eaResultSessions[token].candidate);
  const manual = service.propose('monday', token, 'ua', { homeGoals: 0, awayGoals: 0 });
  assert.equal(manual.proposal.source, 'manual');
  assert.equal(manual.proposal.eaMatchId, null);
  assert.equal(current().result, null);
  service.decide('monday', token, 'ub', false);
  assert.deepEqual(event.eaResultSessions[token].candidate, candidate);
  service.propose('monday', token, 'ua'); service.decide('monday', token, 'ub', true);
  assert.throws(session, /bereits bestätigt/);
});
