'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCupStatistics, METRICS } = require('../src/domain/statistics/cup-statistics');
const { buildStatisticsDemo } = require('../src/domain/statistics/cup-statistics-demo');
function fixture() { return buildStatisticsDemo(); }
test('all seven leaderboards contain five entries and top four use official placements', () => {
  const { event, teams } = fixture(); const snapshot = buildCupStatistics(event, teams);
  assert.equal(Object.keys(snapshot.boards).length, 7);
  assert.ok(Object.values(snapshot.boards).every(rows => rows.length === 5));
  assert.deepEqual(snapshot.topTeams.map(t => t.teamId), teams.slice(0, 4).map(t => t.id));
  assert.equal(snapshot.coverage.playedMatches, 14); assert.equal(snapshot.coverage.completeMatches, 14);
});
test('retrieving both club histories and repeated player rows never doubles totals', () => {
  const { event, teams } = fixture(); const rows = event.ceremony.teamOfTheTournament.performances;
  const before = buildCupStatistics(event, teams); rows.push(...structuredClone(rows));
  const after = buildCupStatistics(event, teams); assert.deepEqual(after.boards, before.boards); assert.deepEqual(after.coverage, before.coverage);
});
test('unrelated EA games, wrong participant IDs and reused EA match IDs are rejected', () => {
  const { event, teams } = fixture(); const before = buildCupStatistics(event, teams);
  const rows = event.ceremony.teamOfTheTournament.performances;
  rows.push({ ...rows[0], lncMatchId: 'other-cup', playerId: 'foreign', goals: 999 });
  rows.push({ ...rows[0], teamId: 'not-in-fixture', playerId: 'foreign', goals: 999 });
  rows.push({ ...rows[0], lncMatchId: 'demo-match-1', playerId: 'reused', goals: 999 });
  assert.deepEqual(buildCupStatistics(event, teams).boards, before.boards);
});
test('automatic zero draws have no player stats; a played admin correction restores eligibility', () => {
  const { event, teams } = fixture();
  const match = event.groups.groups.A.matchdays[0].matches[0];
  match.result = { homeGoals: 0, awayGoals: 0, source: 'matchday_timeout_0_0', matchPlayed: false };
  const automatic = buildCupStatistics(event, teams);
  assert.equal(automatic.coverage.playedMatches, 13); assert.equal(automatic.coverage.completeMatches, 13);
  match.result = { homeGoals: 2, awayGoals: 1, source: 'admin', matchPlayed: true };
  const corrected = buildCupStatistics(event, teams);
  assert.equal(corrected.coverage.playedMatches, 14); assert.equal(corrected.coverage.completeMatches, 14);
  match.result.matchPlayed = false;
  assert.equal(buildCupStatistics(event, teams).coverage.playedMatches, 13);
});
test('highest win excludes administrative forfeits and team totals include official results', () => {
  const { event, teams } = fixture(); const match = event.groups.groups.A.matchdays[0].matches[0];
  match.result = { homeGoals: 99, awayGoals: 0, source: 'admin', matchPlayed: false };
  const snapshot = buildCupStatistics(event, teams);
  assert.ok(snapshot.highestWin.homeGoals < 99); assert.ok(snapshot.topTeams[0].goalsFor >= 99);
});
test('position awards count only appearances in that position and require two actual games', () => {
  const { event, teams } = fixture(); const rows = event.ceremony.teamOfTheTournament.performances;
  const oneKeeper = rows.find(row => row.position === 'goalkeeper').playerId;
  let first = true;
  for (const row of rows.filter(row => row.playerId === oneKeeper)) { if (!first) row.position = 'forward'; first = false; }
  const snapshot = buildCupStatistics(event, teams);
  assert.ok(!snapshot.boards.goalkeepersTop5.some(p => p.playerId === oneKeeper));
  assert.ok(snapshot.boards.goalkeepersTop5.every(p => p.matches >= 2));
});
test('missing metrics remain unknown, real zero remains zero, and no attempts means no percentage', () => {
  const { event, teams } = fixture();
  for (const row of event.ceremony.teamOfTheTournament.performances) {
    row.statsAvailable.shots = false; row.shots = 0;
    row.tackleAttempts = 0; row.saves = 0;
  }
  const snapshot = buildCupStatistics(event, teams);
  assert.equal(snapshot.boards.scorersTop5[0].shots, null);
  assert.equal(snapshot.boards.goalkeepersTop5[0].saves, 0);
  assert.equal(snapshot.boards.tacklersTop5[0].tacklePercentage, null);
});
test('a report explicitly approved on the result cannot be replaced with another report', () => {
  const { event, teams } = fixture(); const match = event.groups.groups.A.matchdays[0].matches[0];
  match.result.eaMatchId = 'different-report';
  assert.equal(buildCupStatistics(event, teams).coverage.completeMatches, 13);
});
test('total-based rankings and average rating ranking obey documented tie breakers', () => {
  const { event, teams } = fixture();
  const snapshot = buildCupStatistics(event, teams);
  for (const board of ['scorersTop5', 'assistsTop5', 'tacklersTop5']) {
    const field = { scorersTop5: 'goals', assistsTop5: 'assists', tacklersTop5: 'tacklesMade' }[board];
    const rows = snapshot.boards[board]; assert.ok(rows.every((row, i) => !i || row[field] <= rows[i - 1][field]));
  }
  const rows = snapshot.boards.defendersTop5; assert.ok(rows.every((row, i) => !i || row.averageRating <= rows[i - 1].averageRating));
});
test('no data produces empty rankings, not fabricated winners', () => {
  const snapshot = buildCupStatistics({ cycle: { eventDate: '2026-12-24' } }, []);
  assert.ok(Object.values(snapshot.boards).every(b => b.length === 0));
  assert.deepEqual(snapshot.topTeams, [null, null, null, null]); assert.equal(snapshot.highestWin, null);
});
