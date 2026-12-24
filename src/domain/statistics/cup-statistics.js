'use strict';

const METRICS = ['goals', 'assists', 'shots', 'saves', 'cleanSheets', 'passesMade', 'tacklesMade', 'tackleAttempts'];
const idOf = participant => participant?.type === 'team' ? String(participant.teamId || participant.id || '') : '';
const numeric = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
function eventMatches(event) {
  const matches = [...Object.values(event.groups?.groups || {}).flatMap(g => g.matchdays || []).flatMap(d => d.matches || []),
    ...(event.leaguePhase?.matchdays || []).flatMap(d => d.matches || []),
    ...Object.values(event.knockout?.rounds || {}).flatMap(r => r.matches || [])];
  return [...new Map(matches.filter(m => m?.id).map(m => [String(m.id), m])).values()];
}
function confirmedMatch(match) {
  return match?.status === 'confirmed' && idOf(match.home) && idOf(match.away)
    && numeric(match.result?.homeGoals) && numeric(match.result?.awayGoals);
}
function playedMatch(match) {
  return confirmedMatch(match) && match.result.matchPlayed !== false
    && !['slot_timeout_0_0', 'matchday_timeout_0_0'].includes(match.result.source)
    && (match.result.source !== 'admin' || match.result.matchPlayed === true);
}
function metricKnown(row, field) {
  if (!numeric(row[field])) return false;
  if (row.statsAvailable) return row.statsAvailable[field] === true;
  // Older TOTT rows mapped missing EA values to zero. A legacy zero cannot
  // distinguish an absent field from a real zero, so do not claim certainty.
  return Number(row[field]) > 0;
}
function aggregatePlayers(rows) {
  const players = new Map();
  for (const row of rows) {
    const key = `${row.teamId}:${row.playerId}`;
    if (!players.has(key)) players.set(key, { teamId: String(row.teamId), playerId: String(row.playerId), playerName: row.playerName,
      matches: 0, ratingTotal: 0, known: Object.fromEntries(METRICS.map(field => [field, true])),
      ...Object.fromEntries(METRICS.map(field => [field, 0])) });
    const player = players.get(key);
    player.playerName = String(row.playerName); player.matches++; player.ratingTotal += Number(row.rating);
    for (const field of METRICS) {
      if (!metricKnown(row, field)) player.known[field] = false;
      else player[field] += Number(row[field]);
    }
  }
  return [...players.values()].map(player => ({ ...player, averageRating: player.ratingTotal / player.matches,
    ...Object.fromEntries(METRICS.map(field => [field, player.known[field] ? player[field] : null])),
    goalsPerMatch: player.known.goals ? player.goals / player.matches : null,
    assistsPerMatch: player.known.assists ? player.assists / player.matches : null,
    tacklesPerMatch: player.known.tacklesMade ? player.tacklesMade / player.matches : null,
    tacklePercentage: player.known.tacklesMade && player.known.tackleAttempts && player.tackleAttempts > 0
      ? player.tacklesMade / player.tackleAttempts : null,
  }));
}
const stable = (a, b) => `${a.teamId}:${a.playerId}`.localeCompare(`${b.teamId}:${b.playerId}`, 'en');
const descending = (a, b) => (b ?? -Infinity) - (a ?? -Infinity) || 0;
function leaders(players, field, secondary) {
  return players.filter(p => p[field] !== null && p[field] > 0).sort((a, b) => descending(a[field], b[field])
    || descending(a[secondary], b[secondary]) || b.averageRating - a.averageRating || stable(a, b)).slice(0, 5);
}
function positionLeaders(rows, position, secondary) {
  return aggregatePlayers(rows.filter(row => row.position === position)).filter(p => p.matches >= 2)
    .sort((a, b) => b.averageRating - a.averageRating || b.matches - a.matches
      || descending(a[secondary], b[secondary]) || stable(a, b)).slice(0, 5);
}
function placementIds(event) {
  const placements = event.ceremony?.placements || event.knockout?.placements || {};
  const final = event.knockout?.rounds?.final?.matches?.find(confirmedMatch);
  const bronze = event.knockout?.rounds?.third_place?.matches?.find(confirmedMatch);
  const winner = match => {
    if (!match) return null;
    const home = Number(match.result.homeGoals), away = Number(match.result.awayGoals);
    if (home === away) return null; // Never guess a penalty winner from a drawn score.
    return home > away ? idOf(match.home) : idOf(match.away);
  };
  const first = placements.firstTeamId ? String(placements.firstTeamId) : winner(final);
  const second = placements.secondTeamId ? String(placements.secondTeamId) : final && first
    ? [idOf(final.home), idOf(final.away)].find(id => id !== first) : null;
  const third = placements.thirdTeamId ? String(placements.thirdTeamId) : winner(bronze);
  const fourth = placements.fourthTeamId ? String(placements.fourthTeamId) : bronze && third
    ? [idOf(bronze.home), idOf(bronze.away)].find(id => id !== third) : null;
  return [first || null, second || null, third || null, fourth || null];
}
function buildCupStatistics(event, teams = [], { demo = false } = {}) {
  const matches = eventMatches(event).filter(confirmedMatch);
  const played = matches.filter(playedMatch);
  const fixtures = new Map(played.map(match => [String(match.id), match]));
  const captures = new Map((event.ceremony?.teamOfTheTournament?.capturedMatches || []).map(c => [String(c.lncMatchId), String(c.eaMatchId)]));
  const seen = new Set(), fixtureEa = new Map(), eaFixtures = new Map();
  const rows = (event.ceremony?.teamOfTheTournament?.performances || []).filter(row => {
    const fixtureId = String(row.lncMatchId || ''), eaId = String(row.eaMatchId || '');
    const match = fixtures.get(fixtureId);
    if (!match || !eaId || !row.playerId || !row.playerName || !numeric(row.rating)) return false;
    if (![idOf(match.home), idOf(match.away)].includes(String(row.teamId))) return false;
    if (match.result.eaMatchId && String(match.result.eaMatchId) !== eaId) return false;
    if (captures.has(fixtureId) && captures.get(fixtureId) !== eaId) return false;
    if (fixtureEa.has(fixtureId) && fixtureEa.get(fixtureId) !== eaId) return false;
    if (eaFixtures.has(eaId) && eaFixtures.get(eaId) !== fixtureId) return false;
    const key = `${eaId}:${row.playerId}`;
    if (seen.has(key)) return false;
    seen.add(key); fixtureEa.set(fixtureId, eaId); eaFixtures.set(eaId, fixtureId);
    return true;
  });
  const teamStats = new Map();
  for (const match of matches) {
    for (const [participant, scored, conceded] of [[match.home, match.result.homeGoals, match.result.awayGoals], [match.away, match.result.awayGoals, match.result.homeGoals]]) {
      const id = idOf(participant);
      if (!teamStats.has(id)) teamStats.set(id, { wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0 });
      const stats = teamStats.get(id); stats.goalsFor += Number(scored); stats.goalsAgainst += Number(conceded);
      stats[Number(scored) > Number(conceded) ? 'wins' : Number(scored) < Number(conceded) ? 'losses' : 'draws']++;
    }
  }
  const teamById = new Map(teams.map(team => [String(team.id), team]));
  const topTeams = placementIds(event).map((id, index) => id ? { teamId: id, place: index + 1, ...(teamStats.get(id) || {}) } : null);
  const players = aggregatePlayers(rows);
  const mostDecisive = [...played].sort((a, b) => Math.abs(b.result.homeGoals - b.result.awayGoals) - Math.abs(a.result.homeGoals - a.result.awayGoals)
    || Math.max(b.result.homeGoals, b.result.awayGoals) - Math.max(a.result.homeGoals, a.result.awayGoals) || String(a.id).localeCompare(String(b.id)))[0];
  const enrich = player => ({ ...player, teamName: teamById.get(player.teamId)?.clubName || 'Unbekannter Verein' });
  const boards = {
    scorersTop5: leaders(players, 'goals', 'goalsPerMatch'), assistsTop5: leaders(players, 'assists', 'assistsPerMatch'),
    goalkeepersTop5: positionLeaders(rows, 'goalkeeper', 'saves'), defendersTop5: positionLeaders(rows, 'defender', 'tacklesMade'),
    midfieldersTop5: positionLeaders(rows, 'midfielder', 'assists'), forwardsTop5: positionLeaders(rows, 'forward', 'goals'),
    tacklersTop5: leaders(players, 'tacklesMade', 'tacklePercentage'),
  };
  return { schemaVersion: 1, demo, cupNumber: event.ceremony?.teamOfTheTournament?.serialNumber || null,
    eventDate: event.cycle?.eventDate || null, cycleKey: event.cycle?.cycleKey || event.cycle?.eventDate || null,
    createdAt: new Date().toISOString(), teams: teams.map(t => ({ id: String(t.id), clubName: t.clubName, logo: t.logo || null })),
    topTeams, boards: Object.fromEntries(Object.entries(boards).map(([key, value]) => [key, value.map(enrich)])),
    coverage: { playedMatches: played.length, capturedMatches: fixtureEa.size, playerRows: rows.length,
      completeMatches: played.filter(m => [idOf(m.home), idOf(m.away)].every(id => rows.some(r => String(r.lncMatchId) === String(m.id) && String(r.teamId) === id))).length },
    totalGoals: played.reduce((sum, m) => sum + Number(m.result.homeGoals) + Number(m.result.awayGoals), 0),
    highestWin: mostDecisive && Number(mostDecisive.result.homeGoals) !== Number(mostDecisive.result.awayGoals) ? {
      homeTeamId: idOf(mostDecisive.home), awayTeamId: idOf(mostDecisive.away), homeGoals: Number(mostDecisive.result.homeGoals), awayGoals: Number(mostDecisive.result.awayGoals) } : null,
  };
}
module.exports = { METRICS, eventMatches, confirmedMatch, playedMatch, placementIds, buildCupStatistics };
