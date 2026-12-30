'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function harness(status, league = false, failRefresh = false) {
  const calls = [];
  const outcome = { group: league ? { phaseType: 'league' } : {}, event: {}, match: {} };
  const deps = {
    'discord.js': {},
    '../../app/constants': {}, '../../storage': {}, '../../storage/defaults': {},
    '../events/event-repository': { readEventData: () => ({ groups: { status } }) },
    '../teams/team-service': {},
    './group-posts': { refreshGroupPosts: async () => { calls.push('images'); if (failRefresh) throw Error('image offline'); } },
    '../league-phase': { refreshLeaguePhasePosts: async () => calls.push('league-images') },
    './group-releases': { afterGroupResultConfirmed: async () => calls.push('advance') },
    './group-replacements': {}, './group-results': {}, '../results/result-confirmation-service': {},
    '../team-of-the-tournament': { scheduleRatingCapture: () => calls.push('ratings') },
  };
  const ctx = { module: { exports: {} }, require: id => { assert.ok(deps[id], id); return deps[id]; } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/domain/groups/group-interactions'), 'utf8'), ctx);
  return { calls, run: () => ctx.module.exports.finalizeConfirmedGroupResult({}, 'monday', league ? 'league' : 'A', outcome) };
}

test('all groups complete: advance to K.O. before refreshing group and live images', async () => {
  const h = harness('completed'); await h.run();
  assert.deepEqual(h.calls, ['ratings', 'advance', 'images']);
});
test('a failed final group image refresh cannot prevent the already completed K.O. transition', async () => {
  const h = harness('completed', false, true);
  await assert.rejects(h.run(), /image offline/);
  assert.deepEqual(h.calls, ['ratings', 'advance', 'images']);
});
test('unfinished groups and league phase retain their existing update order', async () => {
  const group = harness('running'); await group.run();
  assert.deepEqual(group.calls, ['ratings', 'images', 'advance']);
  const league = harness('completed', true); await league.run();
  assert.deepEqual(league.calls, ['ratings', 'league-images', 'advance']);
});
