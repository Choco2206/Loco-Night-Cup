'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const selection = require('../src/domain/teams/ea-club-selection');
function client(responses) {
  const calls = [];
  const context = { module: { exports: {} }, URL, AbortController, setTimeout, clearTimeout, console,
    require: () => ({ fetchWithPython: async url => {
      calls.push(url);
      const data = responses[url.pathname.split('/').slice(-2).join('/')];
      return { ok: true, json: async () => data || [] };
    } }) };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/team-of-the-tournament/ea-clubs-client'), 'utf8'), context);
  return { api: context.module.exports, calls };
}
const club = (clubId, name) => ({ clubId, clubInfo: { name } });
test('Legacy x is resolved from current season when all-time only returns similar clubs', async () => {
  const { api, calls } = client({ 'allTimeLeaderboard/search': [club('288772', 'Legacy XF'), club('63243', 'Legacy XI')],
    'currentSeasonLeaderboard/search': [club('2780465', 'Legacy x'), club('1575110', 'LEGACY XIII')] });
  const result = await api.resolveClub('Legacy x');
  assert.equal(result.clubId, '2780465'); assert.equal(result.platform, 'common-gen5');
  assert.equal(calls.length, 2);
  assert.ok(calls.every(url => url.searchParams.get('maxResultCount') === '100'));
});
test('exact names normalize whitespace and Unicode; duplicate IDs do not create ambiguity', async () => {
  const { api, calls } = client({ 'allTimeLeaderboard/search': [club('1', 'LEGACY X'), club('1', 'LEGACY X'), club('2', 'Legacy XI')] });
  assert.equal((await api.resolveClub('  Ｌｅｇａｃｙ\u00a0 x\u200b ')).clubId, '1');
  assert.equal(calls.length, 1);
});
test('a single partial result is offered for confirmation instead of linked silently', async () => {
  const { api } = client({ 'allTimeLeaderboard/search': [club('2', 'Legacy XI')] });
  await assert.rejects(api.resolveClub('Legacy x'), e => e.code === 'EA_CLUB_SELECTION_REQUIRED' && e.candidates[0].clubId === '2');
});
test('identical names with different IDs remain a user choice', async () => {
  const { api } = client({ 'allTimeLeaderboard/search': [club('1', 'Legacy x'), club('2', 'Legacy X')] });
  await assert.rejects(api.resolveClub('Legacy x'), e => e.candidates.length === 2);
});
test('empty results are not linked to any club', async () => {
  const { api } = client({}); await assert.rejects(api.resolveClub('Legacy x'), /nicht gefunden/);
});
test('selection binds actor and guild, expires, rejects forged clubs and cannot be replayed', () => {
  const entry = selection.createSelection({ userId: 'owner', guildId: 'server', candidates: [{ clubId: '1', name: 'Legacy x' }], now: 100 });
  assert.throws(() => selection.getSelection(entry.id, 'other', 'server', 101), /nicht zu dir/);
  assert.throws(() => selection.getSelection(entry.id, 'owner', 'other', 101), /nicht zu dir/);
  assert.throws(() => selection.pickClub(entry, '2'), /Suchtreffern/);
  assert.equal(selection.pickClub(entry, '1').clubId, '1');
  selection.finishSelection(entry.id);
  assert.throws(() => selection.getSelection(entry.id, 'owner', 'server', 101), /abgelaufen/);
  const expired = selection.createSelection({ userId: 'owner', guildId: 'server', candidates: [], now: 100 });
  assert.throws(() => selection.getSelection(expired.id, 'owner', 'server', 600101), /abgelaufen/);
});
test('more than 25 clubs are paginated without omitting candidates', () => {
  const entry = selection.createSelection({ userId: 'owner', guildId: 'server', candidates: Array.from({ length: 60 }, (_, i) => ({ clubId: String(i), name: 'Club ' + i })) });
  const options = [0, 1, 2].flatMap(page => selection.selectionPayload(entry, page).components[0].components[0].options);
  assert.equal(options.length, 60); assert.equal(new Set(options.map(o => o.value)).size, 60);
  assert.throws(() => selection.selectionPayload(entry, 3), /Ergebnisseite/);
  selection.finishSelection(entry.id);
});
