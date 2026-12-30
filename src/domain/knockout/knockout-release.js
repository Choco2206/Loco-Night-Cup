'use strict';

const INVITE_WINDOW_MINUTES = 5;
const ROUND_REMINDER_MINUTES = 20;
const ROUND_VIDEO_CHANNEL_NAMES = {
  round_of_32: 'größenvideo-ko-sechzehntelfinale',
  round_of_16: 'größenvideo-ko-achtelfinale',
  quarter_final: 'größenvideo-ko-viertelfinale',
  semi_final: 'größenvideo-ko-halbfinale',
  third_place: 'größenvideo-ko-platz-3',
  final: 'größenvideo-ko-finale',
};

function addMinutes(date, minutes) { return new Date(date.getTime() + minutes * 60 * 1000); }
function formatHm(date) {
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}
function isReleasedMatch(match) {
  return match?.home?.type === 'team' && match?.away?.type === 'team'
    && ['open', 'pending_confirmation', 'admin_decision_required'].includes(match.status)
    && match.release?.releasedAt;
}
function getRoundReleaseAt(round) {
  return (round?.matches || []).filter(isReleasedMatch).map(match => new Date(match.release.releasedAt))
    .filter(date => !Number.isNaN(date.getTime())).sort((a, b) => a.getTime() - b.getTime())[0] || null;
}
function getRoundReminderAt(releasedAt) { return addMinutes(releasedAt, ROUND_REMINDER_MINUTES); }
function roundConfirmed(round) {
  return Boolean(round?.matches?.length) && round.matches.every(match => match.status === 'confirmed');
}
function isRoundReadyForRelease(event, roundKey) {
  const knockout = event?.knockout || {};
  const round = knockout.rounds?.[roundKey];
  if (!getRoundReleaseAt(round)) return false;
  if (roundKey === knockout.firstRoundKey) return true;
  const prerequisiteByRound = {
    round_of_16: 'round_of_32',
    quarter_final: 'round_of_16',
    semi_final: 'quarter_final',
    third_place: 'semi_final',
    final: 'semi_final',
  };
  const prerequisite = prerequisiteByRound[roundKey];
  const prerequisiteRound = prerequisite ? knockout.rounds?.[prerequisite] : null;
  return !prerequisite
    || prerequisiteRound?.status === 'completed'
    || prerequisiteRound?.status === 'not_needed'
    || roundConfirmed(prerequisiteRound);
}
// Keep only the current stage and one stage ahead on the preparation path.
// The two placement matches form one stage so neither waits for the other.
function getRoundPostPlan(event) {
  const rounds = event?.knockout?.rounds || {};
  const stages = [
    ['round_of_32'], ['round_of_16'], ['quarter_final'], ['semi_final'], ['third_place', 'final'],
  ].map(keys => keys.filter(key => rounds[key]?.matches?.length && rounds[key].status !== 'not_needed'))
    .filter(keys => keys.length);
  const complete = key => rounds[key].status === 'completed'
    || rounds[key].matches.every(match => match.status === 'confirmed');
  const index = stages.findIndex(keys => !keys.every(complete));
  if (index < 0) return { current: stages.at(-1) || [], next: [], previous: [] };
  return { current: stages[index], next: stages[index + 1] || [], previous: stages[index - 1] || [] };
}

function buildRoundReleaseContent({ label, releasedAt }) {
  const inviteEnd = addMinutes(releasedAt, INVITE_WINDOW_MINUTES);
  return [`📢 **${label} ist freigegeben.**`,`Einladezeit: **${formatHm(releasedAt)} Uhr bis ${formatHm(inviteEnd)} Uhr**.`,'Bitte ladet eure Gegner innerhalb dieses Zeitfensters ein und startet anschließend eure Partie.'].join('\n');
}
function buildRoundReleasePayload({ label, releasedAt, roleId = null }) {
  const content = buildRoundReleaseContent({ label, releasedAt });
  return { content: roleId ? `<@&${roleId}>\n${content}` : content, allowedMentions: { parse: [], roles: roleId ? [roleId] : [] } };
}

module.exports = {
  getRoundPostPlan,
  INVITE_WINDOW_MINUTES,
  ROUND_REMINDER_MINUTES,
  ROUND_VIDEO_CHANNEL_NAMES,
  buildRoundReleaseContent,
  buildRoundReleasePayload,
  getRoundReleaseAt,
  getRoundReminderAt,
  isRoundReadyForRelease,
};
