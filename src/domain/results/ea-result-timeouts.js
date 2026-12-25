'use strict';
const { EVENT_KEYS } = require('../../app/constants');
const { readEventData, updateEventData } = require('../events/event-repository');
const { findTeamById } = require('../teams/team-service');
const service = require('./ea-result-service');
let timer;
let running;
const label = p => p?.displayName || findTeamById(p?.teamId)?.clubName || 'Team';
async function finish(client, eventKey, token) {
  const event = readEventData(eventKey);
  const session = event.eaResultSessions?.[token];
  if (!session) return;
  const match = service.fixtures(event, session.phase, session.phaseKey).find(m => String(m.id) === session.matchId);
  if (match?.eaResultProposal?.token !== token || !match.eaResultProposal.autoFinalizePending || match.eaResultProposal.status !== 'confirmed') return;
  // An admin correction must never be replaced by an old timeout job.
  if (match.result?.confirmedAt !== match.eaResultProposal.decidedAt) {
    updateEventData(eventKey, current => {
      const target = service.fixtures(current, session.phase, session.phaseKey).find(m => String(m.id) === session.matchId);
      if (target?.eaResultProposal?.token === token) delete target.eaResultProposal.autoFinalizePending;
      return current;
    });
    return;
  }
  const outcome = { event, match, session, status: 'confirmed',
    group: session.phaseKey === 'league' ? event.leaguePhase : event.groups?.groups?.[session.phaseKey],
    round: event.knockout?.rounds?.[session.phaseKey], completed: event.knockout?.status === 'completed' };
  if (session.phase === 'knockout') await require('../knockout/knockout-interactions').finalizeConfirmedKnockoutResult(client, eventKey, outcome);
  else await require('../groups/group-interactions').finalizeConfirmedGroupResult(client, eventKey, session.phaseKey, outcome);
  const proposal = match.eaResultProposal;
  const ids = [...new Set([match.home, match.away].flatMap(p => {
    const team = findTeamById(p.teamId);
    return [team?.manager?.userId, ...(team?.coManagers || []).map(c => c.userId)].filter(Boolean).map(String);
  }))];
  try {
    const channel = await client.channels.fetch(proposal.channelId);
    const message = await channel.messages.fetch(proposal.messageId);
    await message.edit({ content: `⏱️ **Ergebnis automatisch übernommen**\n**${label(match.home)} ${match.result.homeGoals}:${match.result.awayGoals} ${label(match.away)}** · Spieltag ${match.matchday || match.release?.slot || 1}\nInnerhalb von 3 Minuten wurde kein Einwand gemeldet. Das ${proposal.source === 'ea' ? 'von EA abgerufene' : 'manuell gemeldete'} Ergebnis zählt jetzt.\n${ids.map(id => `<@${id}>`).join(' ')}`, components: [], allowedMentions: { users: ids, parse: [] } });
  } catch (error) { console.warn('[ea-results] Automatische Bestätigung: Statusnachricht konnte nicht aktualisiert werden:', error.message); }
  updateEventData(eventKey, current => {
    const target = service.fixtures(current, session.phase, session.phaseKey).find(m => String(m.id) === session.matchId);
    if (target?.eaResultProposal?.token === token) delete target.eaResultProposal.autoFinalizePending;
    return current;
  });
}
async function performSweep(client, now) {
  for (const eventKey of EVENT_KEYS) {
    const event = readEventData(eventKey);
    for (const match of service.allMatches(event)) {
      const proposal = match.eaResultProposal;
      if (!proposal || !proposal.messageId) continue;
      try {
        if (proposal.status === 'pending' && service.confirmationDeadline(proposal) <= now) service.confirmExpired(eventKey, proposal.token, now);
        await finish(client, eventKey, proposal.token);
      } catch (error) { console.warn(`[ea-results] Bestätigungsfrist ${eventKey}/${match.id}: ${error.message}`); }
    }
  }
}
function sweep(client, now = Date.now()) {
  if (running) return running;
  running = performSweep(client, now).finally(() => { running = null; });
  return running;
}
async function init(client) {
  if (!timer) {
    timer = setInterval(() => sweep(client).catch(error => console.error('[ea-results] Bestätigungsfristen:', error)), 1000);
    timer.unref?.();
  }
  await sweep(client);
}
module.exports = { init, sweep };
