'use strict';
const { TOURNAMENT_FORMATS } = require('../../app/constants');
const { recalculateGroupStandings } = require('./group-results');
const { rankGroupRows } = require('./group-ranking');
const { qualifyTeams } = require('../knockout/knockout-qualification');
const { isBomberXLocoEvent } = require('../events/bomber-x-loco-config');
const { isGtaCup } = require('../events/loco-gta-cup-config');
const { isLocoZwergenCupEvent } = require('../events/loco-zwergen-cup-config');
const NORMAL = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const ROUND_NAMES = { semi_final: 'Halbfinale', quarter_final: 'Viertelfinale', round_of_16: 'Achtelfinale', round_of_32: 'Sechzehntelfinale' };
function supportsGroupDashboard(event, group) {
  return NORMAL.includes(event?.eventKey || group?.eventKey) && group?.slots?.length === 4
    && Boolean(TOURNAMENT_FORMATS[Number(event?.format?.size)])
    && !isBomberXLocoEvent(event) && !isGtaCup(event) && !isLocoZwergenCupEvent(event);
}
function groupComplete(group) {
  const matches = (group.matchdays || []).flatMap(d => d.matches || []);
  return matches.length > 0 && matches.every(m => m.status === 'bye' || (m.status === 'confirmed' && m.result));
}
function qualificationRule(config) {
  const direct = (config.bestThirds || 0) >= config.groupCount ? 3 : 2;
  const parts = [`Platz 1–${direct} direkt`];
  if ((config.bestThirds || 0) > 0 && direct < 3) parts.push(`${config.bestThirds} beste Drittplatzierte`);
  if (config.bestFourths > 0) parts.push(`${config.bestFourths} beste Viertplatzierte`);
  return { direct, text: `${parts.join(' + ')} → ${ROUND_NAMES[config.firstRoundKey] || 'K.O.-Phase'}` };
}
function buildGroupDashboardModel(event, groupKey, teams = [], groupOverride = null) {
  const copy = structuredClone(event);
  const group = structuredClone(groupOverride || copy.groups?.groups?.[groupKey]);
  if (!group || !supportsGroupDashboard(copy, group)) throw new Error('Diese Gruppe verwendet die bisherige Ansicht.');
  copy.groups = { ...(copy.groups || {}), groups: { ...(copy.groups?.groups || {}), [groupKey]: group } };
  recalculateGroupStandings(group);
  const config = TOURNAMENT_FORMATS[Number(copy.format.size)];
  const rule = qualificationRule(config);
  const expected = Array.from({ length: config.groupCount }, (_, i) => String.fromCharCode(65 + i));
  const allComplete = expected.every(key => copy.groups.groups[key] && groupComplete(copy.groups.groups[key]));
  const completed = groupComplete(group);
  let qualified = null;
  // Reuse the bracket's real qualification, including its cross-group
  // comparisons and deterministic tie breaker. Never invent another ranking.
  if (allComplete) {
    copy.groups.status = 'completed';
    for (const key of expected) copy.groups.groups[key].status = 'completed';
    qualified = new Set(qualifyTeams(copy).qualifiedTeams.map(t => String(t.teamId)));
  }
  const teamById = new Map(teams.map(t => [String(t.id), t]));
  const rows = rankGroupRows(group).map((row, index) => {
    const rank = index + 1, teamId = String(row.teamId);
    let color = 'outside', label = 'Aktuell außerhalb';
    if (qualified) { color = qualified.has(teamId) ? 'direct' : 'outside'; label = qualified.has(teamId) ? 'QUALIFIZIERT' : 'AUSGESCHIEDEN'; }
    else if (rank <= rule.direct) { color = 'direct'; label = completed ? 'QUALIFIZIERT · Direktplatz' : 'Direktplatz · Zwischenstand'; }
    else if ((rank === 3 && config.bestThirds > 0) || (rank === 4 && config.bestFourths > 0)) { color = 'wildcard'; label = 'Zusatzplatz · Vergleich offen'; }
    else if (completed) label = 'AUSGESCHIEDEN';
    return { ...row, rank, teamId, name: row.displayName || teamById.get(teamId)?.clubName || teamId, color, label };
  });
  for (const slot of group.slots.filter(s => s.type === 'bye')) rows.push({ rank: rows.length + 1, isBye: true, name: 'Freilos / spielfrei', color: 'neutral', label: 'Kein Tabellenplatz' });
  function participant(p) {
    const teamId = p?.teamId ? String(p.teamId) : null;
    return { teamId, name: p?.type === 'bye' ? 'Spielfrei' : p?.displayName || teamById.get(teamId)?.clubName || teamId || 'Noch offen' };
  }
  const matchdays = (group.matchdays || []).slice(0, 3).map((day, index) => ({ number: day.matchday || index + 1, matches: (day.matches || []).slice(0, 2).map(match => {
    const confirmed = match.status === 'confirmed' && match.result;
    const auto = ['slot_timeout_0_0', 'matchday_timeout_0_0'].includes(match.result?.source);
    const statuses = { not_released: 'Noch nicht freigegeben', open: 'Freigegeben · Ergebnis offen', pending_confirmation: 'Bestätigung ausstehend', admin_decision_required: 'Admin-Klärung', bye: 'Spielfrei' };
    return { id: match.id, home: participant(match.home), away: participant(match.away), status: match.status,
      score: confirmed ? `${match.result.homeGoals}:${match.result.awayGoals}` : '–:–',
      label: confirmed ? auto ? 'Automatische Zeitwertung' : match.result.source === 'admin' ? 'Bestätigt · Admin' : 'Ergebnis bestätigt' : statuses[match.status] || 'Ergebnis offen',
      stateColor: confirmed ? auto ? 'wildcard' : 'direct' : ['pending_confirmation', 'admin_decision_required'].includes(match.status) ? 'wildcard' : 'neutral',
    };
  }) }));
  const matches = (group.matchdays || []).flatMap(d => d.matches || []);
  return { groupKey, eventKey: copy.eventKey, eventDate: copy.cycle?.eventDate || null, formatSize: copy.format.size,
    rows: rows.slice(0, 4), matchdays, qualificationText: rule.text, final: allComplete,
    legend: allComplete ? 'GRÜN: qualifiziert    ·    ROT: ausgeschieden'
      : 'GRÜN: Direktplatz    ·    GELB: Gruppenvergleich    ·    ROT: außerhalb    |    Zwischenstand',
    completedMatches: matches.filter(m => m.status === 'bye' || (m.status === 'confirmed' && m.result)).length,
    totalMatches: matches.length,
    teams: teams.map(t => ({ id: String(t.id), clubName: t.clubName, logo: t.logo || null })),
  };
}
module.exports = { supportsGroupDashboard, buildGroupDashboardModel, groupComplete, qualificationRule };
