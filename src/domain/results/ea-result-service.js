'use strict';

const { randomBytes } = require('node:crypto');
const { readEventData, updateEventData } = require('../events/event-repository');
const { findTeamById, isTeamMember } = require('../teams/team-service');
const groupResults = require('../groups/group-results');
const koResults = require('../knockout/knockout-results');
const { getFriendlyMatches } = require('../team-of-the-tournament/ea-clubs-client');
const ZERO_SOURCES = new Set(['slot_timeout_0_0', 'matchday_timeout_0_0']);
const SESSION_MS = 30 * 60 * 1000;
const id = () => randomBytes(8).toString('hex');
const key = p => p?.participantKey || `team:${p?.teamId}`;
const stamp = value => {
  if (value === undefined || value === null || value === '') return NaN;
  return /^\d+$/.test(String(value)) ? Number(value) * (Number(value) < 1e11 ? 1000 : 1) : Date.parse(value);
};
function fixtures(event, phase, phaseKey) {
  if (phase === 'knockout') return event.knockout?.rounds?.[phaseKey]?.matches || [];
  const group = phaseKey === 'league' ? event.leaguePhase : event.groups?.groups?.[phaseKey];
  return (group?.matchdays || []).flatMap(day => day.matches || []);
}
function real(match) { return match?.home?.type === 'team' && match?.away?.type === 'team'; }
function ownKeys(match, userId) {
  return [match.home, match.away].filter(p => isTeamMember(findTeamById(p.teamId), userId)).map(key);
}
function selectable(event, phase, phaseKey, userId) {
  return fixtures(event, phase, phaseKey).filter(real).filter(m => ownKeys(m, userId).length);
}
function assertEditable(event, phase, match) {
  if (!real(match)) throw new Error('Diese Begegnung ist nicht mehr verfügbar.');
  if (['admin_decision_required', 'locked'].includes(match.status)) throw new Error('Diese Begegnung braucht eine Admin-Entscheidung.');
  if (match.status === 'pending_confirmation') throw new Error('Für diese Begegnung läuft bereits eine Ergebnisbestätigung.');
  const correction = match.status === 'confirmed';
  if (correction && !ZERO_SOURCES.has(match.result?.source)) throw new Error('Dieses Ergebnis ist bereits bestätigt. Änderungen übernimmt ein Admin.');
  if (phase === 'group' && correction && Object.values(event.knockout?.rounds || {}).some(r => r.matches?.length)) {
    throw new Error('Die K.O.-Phase wurde bereits erstellt. Bitte lass das automatische 0:0 von einem Admin prüfen.');
  }
  if (event.ceremony?.status === 'posted' || event.status === 'completed') throw new Error('Dieser Cup ist abgeschlossen. Bitte wende dich an einen Admin.');
}
function createSession(eventKey, phase, phaseKey, matchId, userId, now = Date.now()) {
  const token = id();
  updateEventData(eventKey, event => {
    const match = fixtures(event, phase, phaseKey).find(m => String(m.id) === String(matchId));
    if (!match || !ownKeys(match, userId).length) throw new Error('Du darfst diese Begegnung nicht melden.');
    assertEditable(event, phase, match);
    if (match.eaResultProposal?.status === 'pending') throw new Error('Ein Ergebnis wartet bereits auf die Bestätigung des Gegners.');
    const pendingTokens = new Set(allMatches(event).filter(m => m.eaResultProposal?.status === 'pending' || m.eaResultProposal?.autoFinalizePending).map(m => m.eaResultProposal.token));
    const sessions = Object.fromEntries(Object.entries(event.eaResultSessions || {}).filter(([t, s]) => s.expiresAt > now || pendingTokens.has(t)));
    sessions[token] = { phase, phaseKey, matchId: String(matchId), userId: String(userId), homeId: match.home.teamId,
      awayId: match.away.teamId, cycleKey: event.cycle?.cycleKey || null, matchCreatedAt: match.meta?.createdAt || null, createdAt: now, expiresAt: now + SESSION_MS };
    event.eaResultSessions = sessions;
    return event;
  });
  return token;
}
function sessionContext(event, token, userId, { opponent = false, now = Date.now() } = {}) {
  const session = event.eaResultSessions?.[token];
  if (!session) throw new Error('Diese Auswahl ist abgelaufen. Bitte öffne EA-Ergebnis abrufen erneut.');
  if (!opponent && (session.userId !== String(userId) || session.expiresAt < now)) throw new Error('Diese Auswahl ist abgelaufen oder gehört einem anderen Manager.');
  const match = fixtures(event, session.phase, session.phaseKey).find(m => String(m.id) === session.matchId);
  if (session.cycleKey !== (event.cycle?.cycleKey || null) || session.matchCreatedAt !== (match?.meta?.createdAt || null)
    || !real(match) || match.home.teamId !== session.homeId || match.away.teamId !== session.awayId) throw new Error('Die Begegnung wurde inzwischen geändert. Bitte neu auswählen.');
  if (!ownKeys(match, userId).length) throw new Error('Du bist für diese Begegnung nicht berechtigt.');
  return { session, match };
}
function allMatches(event) {
  return [...Object.values(event.groups?.groups || {}).flatMap(g => (g.matchdays || []).flatMap(d => d.matches || [])),
    ...(event.leaguePhase?.matchdays || []).flatMap(d => d.matches || []),
    ...Object.values(event.knockout?.rounds || {}).flatMap(r => r.matches || [])];
}
function normalizeName(name) { return String(name || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim(); }
function identifyCandidates(raw, match, teams, event, now = Date.now()) {
  const used = new Set(allMatches(event).filter(m => String(m.id) !== String(match.id)).flatMap(m => [m.result?.eaMatchId,
    m.eaResultProposal?.status === 'pending' ? m.eaResultProposal.eaMatchId : null]).filter(Boolean).map(String));
  for (const capture of event.ceremony?.teamOfTheTournament?.capturedMatches || []) {
    if (String(capture.lncMatchId) !== String(match.id)) for (const value of [capture.eaMatchId, capture.decisionMatchId]) if (value) used.add(String(value));
  }
  const start = stamp(match.release?.releasedAt) || stamp(event.startedAt) || stamp(match.meta?.createdAt) || stamp(event.groups?.drawnAt) || stamp(event.createdAt);
  const end = match.result && ZERO_SOURCES.has(match.result.source) ? stamp(match.result.confirmedAt) + 10 * 60000 : now;
  if (!Number.isFinite(start)) throw new Error('Der zeitliche Bezug dieser Begegnung fehlt. Bitte manuell melden.');
  const unique = [...new Map(raw.map(m => [String(m.matchId ?? m.id ?? ''), m])).values()];
  return unique.flatMap(rawMatch => {
    const matchId = String(rawMatch.matchId ?? rawMatch.id ?? '');
    const at = stamp(rawMatch.timestamp ?? rawMatch.date);
    if (!matchId || used.has(matchId) || !Number.isFinite(at) || at < start - 5 * 60000 || at > Math.min(end, now + 60000)) return [];
    const clubs = Object.entries(rawMatch.clubs || {});
    if (clubs.length !== 2 || clubs.some(([, c]) => Number(c.winnerByDnf) === 1)) return [];
    const oriented = teams.map(team => {
      if (team?.eaClub?.clubId) return clubs.find(([clubId, c]) => String(c.details?.clubId ?? c.clubId ?? clubId) === String(team.eaClub.clubId));
      const names = [team?.eaClub?.name, team?.clubName].filter(Boolean).map(normalizeName);
      return clubs.find(([, c]) => names.includes(normalizeName(c.details?.name || c.name)));
    });
    if (oriented.some(c => !c) || oriented[0][0] === oriented[1][0]) return [];
    const scores = oriented.map(([, c]) => c.goals === null || c.goals === undefined || c.goals === '' ? NaN : Number(c.goals));
    if (scores.some(n => !Number.isInteger(n) || n < 0 || n > 99)) return [];
    return [{ eaMatchId: matchId, eaReferenceAt: new Date(at).toISOString(), homeGoals: scores[0], awayGoals: scores[1] }];
  });
}
async function lookupOnce(eventKey, token, userId) {
  const event = readEventData(eventKey);
  const { session, match } = sessionContext(event, token, userId);
  assertEditable(event, session.phase, match);
  const teams = [match.home, match.away].map(p => findTeamById(p.teamId));
  const linked = teams.filter(t => t?.eaClub?.clubId);
  if (!linked.length) throw new Error('Es ist noch keine EA-Club-ID hinterlegt. Bitte manuell melden oder die Club-Verknüpfung prüfen.');
  const responses = await Promise.allSettled(linked.map(t => getFriendlyMatches(t.eaClub.clubId, t.eaClub.platform, 10, { fresh: true })));
  const candidates = identifyCandidates(responses.filter(r => r.status === 'fulfilled').flatMap(r => r.value), match, teams, event);
  if (!candidates.length && responses.some(r => r.status === 'rejected')) throw new Error('EA ist gerade nicht zuverlässig erreichbar. Bitte später erneut versuchen oder manuell melden.');
  if (candidates.length > 1) throw new Error('Mehrere passende EA-Spiele gefunden. Eine sichere Zuordnung ist gerade nicht möglich. Bitte manuell melden.');
  if (!candidates.length) return null;
  const candidate = candidates[0];
  if (session.phase === 'knockout' && candidate.homeGoals === candidate.awayGoals) throw new Error('EA meldet ein Unentschieden. Bitte das endgültige K.O.-Ergebnis inklusive Entscheidung manuell melden.');
  updateEventData(eventKey, current => {
    const context = sessionContext(current, token, userId);
    assertEditable(current, context.session.phase, context.match);
    current.eaResultSessions[token].candidate = candidate;
    return current;
  });
  return candidate;
}
async function lookup(eventKey, token, userId) {
  const setManualAllowed = allowed => updateEventData(eventKey, event => {
    sessionContext(event, token, userId);
    event.eaResultSessions[token].manualAllowed = allowed;
    if (allowed) delete event.eaResultSessions[token].candidate;
    return event;
  });
  try {
    const found = await lookupOnce(eventKey, token, userId);
    setManualAllowed(!found);
    return found;
  } catch (error) {
    setManualAllowed(true);
    throw error;
  }
}
function propose(eventKey, token, userId, manual = null) {
  let outcome;
  updateEventData(eventKey, event => {
    const { session, match } = sessionContext(event, token, userId);
    assertEditable(event, session.phase, match);
    if (match.eaResultProposal?.status === 'pending') throw new Error('Eine Meldung wartet bereits auf Bestätigung.');
    if (manual && !session.manualAllowed && !session.candidate) throw new Error('Manuell melden ist erst nach einem EA-Abruf möglich.');
    const score = manual || session.candidate;
    if (!score || ![score.homeGoals, score.awayGoals].every(n => /^\d{1,2}$/.test(String(n)))) throw new Error('Bitte gültige Tore zwischen 0 und 99 eingeben.');
    if (session.phase === 'knockout' && Number(score.homeGoals) === Number(score.awayGoals)) throw new Error('In der K.O.-Phase muss ein Sieger feststehen.');
    if (!manual && allMatches(event).some(m => String(m.id) !== String(match.id) && (m.result?.eaMatchId === score.eaMatchId || (m.eaResultProposal?.status === 'pending' && m.eaResultProposal.eaMatchId === score.eaMatchId)))) throw new Error('Dieser EA-Spielbericht ist bereits einer anderen Begegnung zugeordnet.');
    const participantKey = ownKeys(match, userId)[0];
    match.eaResultProposal = { token, status: 'pending', source: manual ? 'manual' : 'ea',
      homeGoals: Number(score.homeGoals), awayGoals: Number(score.awayGoals),
      eaMatchId: manual ? null : score.eaMatchId, eaReferenceAt: manual ? (match.result?.confirmedAt || new Date().toISOString()) : score.eaReferenceAt,
      participantKey, submittedByUserId: String(userId), submittedAt: new Date().toISOString(),
      previousResult: match.result ? { ...match.result } : null };
    outcome = { session, match, proposal: match.eaResultProposal };
    return event;
  });
  return outcome;
}
function decide(eventKey, token, userId, accept, { automatic = false, now = Date.now() } = {}) {
  let outcome;
  updateEventData(eventKey, event => {
    const { session, match } = sessionContext(event, token, userId, { opponent: true });
    const proposal = match.eaResultProposal;
    if (proposal?.token !== token || proposal.status !== 'pending') throw new Error('Diese Meldung ist bereits erledigt oder wurde ersetzt.');
    if (automatic && (!accept || !proposal.messageId || now < confirmationDeadline(proposal))) throw new Error('Die Bestätigungsfrist läuft noch oder die Meldung wurde nicht zugestellt.');
    if (!automatic && (proposal.submittedByUserId === String(userId) || !ownKeys(match, userId).some(p => p !== proposal.participantKey))) throw new Error('Bitte lasst das gegnerische Team bestätigen.');
    assertEditable(event, session.phase, match);
    if (JSON.stringify(match.result || null) !== JSON.stringify(proposal.previousResult) && !ZERO_SOURCES.has(match.result?.source)) throw new Error('Das Ergebnis wurde inzwischen geändert. Bitte einen Admin hinzuziehen.');
    proposal.status = accept ? 'confirmed' : 'rejected';
    proposal.decidedByUserId = automatic ? null : String(userId);
    proposal.decidedAt = new Date(now).toISOString();
    if (automatic) Object.assign(proposal, { confirmationMode: 'timeout', autoFinalizePending: true });
    if (accept) {
      if (proposal.eaMatchId && allMatches(event).some(m => String(m.id) !== String(match.id) && m.result?.eaMatchId === proposal.eaMatchId)) throw new Error('Dieser EA-Spielbericht wurde inzwischen anderweitig verwendet.');
      const result = { homeGoals: proposal.homeGoals, awayGoals: proposal.awayGoals, source: proposal.source === 'ea' ? 'ea_confirmed' : 'teams',
        confirmedAt: proposal.decidedAt, matchPlayed: true, eaReferenceAt: proposal.eaReferenceAt, eaMatchId: proposal.eaMatchId };
      match.resultHistory = [...(match.resultHistory || []), { result: match.result, replacedAt: proposal.decidedAt }];
      match.reports = [];
      match.confirmation = null;
      if (session.phase === 'knockout') koResults.applyConfirmedResult(event, match, { ...result, actorUserId: userId });
      match.status = 'confirmed';
      match.result = result;
      if (session.phase === 'group') {
        const group = session.phaseKey === 'league' ? event.leaguePhase : event.groups.groups[session.phaseKey];
        groupResults.recalculateGroupStandings(group);
        groupResults.updateGroupCompletion(event, group);
        outcome = { event, group, match, status: 'confirmed', completed: groupResults.isGroupComplete(group) };
      } else outcome = { event, round: event.knockout.rounds[session.phaseKey], match, status: 'confirmed', completed: event.knockout.status === 'completed' };
    } else outcome = { event, match, status: 'rejected' };
    outcome.session = session;
    return event;
  });
  return outcome;
}
function confirmationDeadline(proposal) {
  return Date.parse(proposal.confirmationDeadlineAt || '') || Date.parse(proposal.submittedAt) + 3 * 60 * 1000;
}
function confirmExpired(eventKey, token, now = Date.now()) {
  const session = readEventData(eventKey).eaResultSessions?.[token];
  if (!session) throw new Error('Diese Auswahl ist abgelaufen.');
  return decide(eventKey, token, session.userId, true, { automatic: true, now });
}
module.exports = { confirmationDeadline, confirmExpired, allMatches, fixtures, selectable, assertEditable, createSession, sessionContext, identifyCandidates, lookup, propose, decide };
