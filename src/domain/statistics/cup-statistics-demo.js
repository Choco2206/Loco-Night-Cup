'use strict';
const { METRICS } = require('./cup-statistics');
function buildStatisticsDemo(realTeams = []) {
  const teams = Array.from({ length: 8 }, (_, i) => ({ id: `demo-team-${i}`, clubName: realTeams[i]?.clubName || `Testverein ${i + 1}`, logo: realTeams[i]?.logo || null }));
  const matches = [], performances = [], capturedMatches = [];
  const part = team => ({ type: 'team', teamId: team.id });
  function fixture(homeIndex, awayIndex, homeGoals, awayGoals) {
    const id = `demo-match-${matches.length}`, eaMatchId = `demo-ea-${matches.length}`;
    const match = { id, status: 'confirmed', home: part(teams[homeIndex]), away: part(teams[awayIndex]), result: { homeGoals, awayGoals, source: 'ea', matchPlayed: true, eaMatchId } };
    matches.push(match); capturedMatches.push({ lncMatchId: id, eaMatchId });
    for (const [index, goals, conceded] of [[homeIndex, homeGoals, awayGoals], [awayIndex, awayGoals, homeGoals]]) {
      for (let p = 0; p < 11; p++) {
        const position = p === 0 ? 'goalkeeper' : p < 4 ? 'defender' : p < 9 ? 'midfielder' : 'forward';
        performances.push({ lncMatchId: id, eaMatchId, teamId: teams[index].id, playerId: `demo-${index}-${p}`,
          playerName: `TEST-${{ goalkeeper: 'TW', defender: 'IV', midfielder: 'MF', forward: 'ST' }[position]}-${index + 1}-${p + 1}`,
          position, rating: 7 + ((index + p + matches.length) % 17) / 10,
          goals: p === 9 ? Math.ceil(goals / 2) : p === 10 ? Math.floor(goals / 2) : 0,
          assists: p === 5 ? goals : 0, shots: p >= 9 ? goals + 2 : 0,
          saves: p === 0 ? 3 + index : 0, cleanSheets: conceded === 0 && p < 4 ? 1 : 0,
          passesMade: 12 + p * 3 + index, tacklesMade: p < 9 ? (p + index) % 5 + 1 : 1,
          tackleAttempts: p < 9 ? (p + index) % 5 + 3 : 2,
          statsAvailable: Object.fromEntries(METRICS.map(field => [field, true])),
        });
      }
    }
    return match;
  }
  for (let round = 0; round < 3; round++) for (let pair = 0; pair < 4; pair++) fixture(pair * 2, pair * 2 + 1, (round + pair + 1) % 4, (round + pair) % 3);
  const final = fixture(0, 1, 2, 1), third = fixture(2, 3, 1, 0);
  const eventDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
  return { teams, event: { cycle: { eventDate, cycleKey: `demo:${eventDate}` }, groups: { groups: { A: { matchdays: [{ matches: matches.slice(0, -2) }] } } },
    knockout: { status: 'completed', rounds: { final: { matches: [final] }, third_place: { matches: [third] } } },
    ceremony: { placements: { firstTeamId: teams[0].id, secondTeamId: teams[1].id, thirdTeamId: teams[2].id, fourthTeamId: teams[3].id },
      teamOfTheTournament: { serialNumber: 'DEMO', performances, capturedMatches } } } };
}
module.exports = { buildStatisticsDemo };
