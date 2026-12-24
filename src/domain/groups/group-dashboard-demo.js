'use strict';
const { TOURNAMENT_FORMATS } = require('../../app/constants');
function buildDashboardDemo(size = 32, state = 'live', realTeams = []) {
  const config = TOURNAMENT_FORMATS[size], teams = [], groups = {};
  for (let g = 0; g < config.groupCount; g++) {
    const groupKey = String.fromCharCode(65 + g);
    const slots = Array.from({ length: 4 }, (_, i) => {
      const real = realTeams[g * 4 + i], id = `demo-${groupKey}-${i}`;
      const clubName = real?.clubName || `Testverein ${groupKey}${i + 1}`;
      teams.push({ id, clubName, logo: real?.logo || null });
      return { type: 'team', teamId: id, participantKey: `team:${id}`, displayName: clubName, slot: i + 1 };
    });
    const pairs = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
    const scores = [[2, 0], [1, 1], [3, 1], [2, 0], [1, 0], [0, 2]];
    const complete = state === 'finished' || (state === 'own_group_finished' && g === 0);
    const matchdays = pairs.map((day, d) => ({ matchday: d + 1, matches: day.map(([h, a], index) => {
      const n = d * 2 + index, confirmed = complete || (state === 'live' && d === 0);
      let status = confirmed ? 'confirmed' : state === 'live' && d === 1 ? index === 0 ? 'pending_confirmation' : 'admin_decision_required' : 'not_released';
      if (state === 'open' && d === 0) status = 'open';
      return { id: `${groupKey}-${n}`, home: { ...slots[h] }, away: { ...slots[a] }, status,
        reports: status === 'pending_confirmation' ? [{ homeGoals: 1, awayGoals: 0 }] : [],
        result: confirmed ? { homeGoals: scores[n][0] + (state === 'finished' && g % 3 === 1 ? 1 : 0), awayGoals: scores[n][1], source: 'ea', matchPlayed: true } : null };
    }) }));
    groups[groupKey] = { groupKey, name: `Gruppe ${groupKey}`, slots, standings: [], matchdays, status: complete ? 'completed' : 'active', eventKey: 'thursday', formatSize: size };
  }
  return { teams, event: { eventKey: 'thursday', cycle: { eventDate: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date()), cycleKey: 'DEMO' },
    format: { size }, groups: { status: state === 'finished' ? 'completed' : 'active', groups }, knockout: { status: 'not_created', rounds: {} } } };
}
module.exports = { buildDashboardDemo };
