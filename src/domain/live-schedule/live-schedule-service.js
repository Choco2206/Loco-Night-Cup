'use strict';

const { SEASONAL_CUP_NAME } = require('../events/bomber-x-loco-config');

const { EmbedBuilder } = require('discord.js');
const { EVENT_KEYS } = require('../../app/constants');
const { FILES, readJson, updateJson } = require('../../storage');
const { enqueueCoalesced } = require('../../app/async-coalescer');
const { createMessagesDefault, createSettingsDefault } = require('../../storage/defaults');
const { readEventData } = require('../events/event-repository');
const { recalculateGroupStandings } = require('../groups/group-results');
const { findTeamById } = require('../teams/team-service');
const { getQualificationText, getBomberXLocoQualificationText } = require('../groups/group-embeds');
const { isBomberXLocoEvent } = require('../events/bomber-x-loco-config');
const { renderLeagueSchedule, renderLeagueTable } = require('../../../utils/league-phase-renderer');
const { buildGroupDashboardPayload, supportsGroupDashboard } = require('../groups/group-dashboard');
const { parseDateTime } = require('../checkins/checkin-schedule');

const { GROUP_KEYS } = require('../../app/constants');
const ROUND_ORDER = ['round_of_32', 'round_of_16', 'quarter_final', 'semi_final', 'third_place', 'final'];
const PUBLIC_LIVE_SCHEDULE_CHANNEL_ID = '1516429776070508555';
const PUBLIC_REBUILD_VERSION = 1;
const liveScheduleCleanupTimers = new Map();
const ROUND_LABELS = {
  round_of_32: 'Sechzehntelfinale',
  round_of_16: 'Achtelfinale',
  quarter_final: 'Viertelfinale',
  semi_final: 'Halbfinale',
  third_place: 'Spiel um Platz 3',
  final: 'Finale',
};

function nowIso() { return new Date().toISOString(); }
function readSettings() { return readJson(FILES.settings, createSettingsDefault()); }
function getCycleKey(event) { return event?.cycle?.cycleKey || event?.cycle?.eventDate || event?.format?.lockedAt || event?.groups?.drawnAt || null; }
function isGroupPhaseVisible(event) { return event?.groups?.groups && Object.keys(event.groups.groups).length > 0 && event.knockout?.status === 'not_created'; }
function isLeaguePhaseVisible(event) { return event?.leaguePhase?.phaseType === 'league' && event.leaguePhase.status !== 'not_created' && event.knockout?.status === 'not_created'; }
function isKnockoutVisible(event) { return event?.knockout?.rounds && Object.keys(event.knockout.rounds).length > 0 && event.knockout.status !== 'not_created'; }
function getPhase(event) { if (isKnockoutVisible(event)) return 'knockout'; if (isLeaguePhaseVisible(event)) return 'league'; if (isGroupPhaseVisible(event)) return 'groups'; return null; }
function isLiveEvent(event) { return Boolean(getPhase(event)); }
function resolveParticipantName(participant) { if (!participant) return 'TBD'; if (participant.type === 'bye') return 'Freilos'; if (participant.type === 'placeholder') return participant.displayName || 'TBD'; return participant.displayName || findTeamById(participant.teamId)?.clubName || participant.teamId || 'Team'; }
function isByeMatch(match) { return match?.home?.type === 'bye' || match?.away?.type === 'bye' || match?.status === 'bye'; }
function formatGroupStatus(match) { if (match.status === 'confirmed' && match.result) return `✅ ${match.result.homeGoals}:${match.result.awayGoals}`; if (isByeMatch(match)) return '🎟️ Freilos'; if (match.status === 'pending_confirmation') return '⏳ wartet auf Gegner'; if (match.status === 'admin_decision_required') return '🚨 Admin-Klärung'; return '⏳ offen'; }
function formatKnockoutStatus(match) { if (match.status === 'confirmed' && match.result) return `✅ ${match.result.homeGoals}:${match.result.awayGoals}`; if (match.status === 'pending_confirmation') return '⏳ wartet auf Gegner'; if (match.status === 'admin_decision_required') return '🚨 Admin-Klärung'; return '⏳ offen'; }
function getGroupMatches(group) { return (group.matchdays || []).flatMap(matchday => matchday.matches || []); }
function sortedStandings(group) {
  recalculateGroupStandings(group);
  return (group.standings || []).slice().sort((a, b) => b.points - a.points || b.goalDifference - a.goalDifference || b.goalsFor - a.goalsFor || a.goalsAgainst - b.goalsAgainst || String(a.displayName || '').localeCompare(String(b.displayName || ''), 'de', { sensitivity: 'base' }));
}
function eventDisplayLabel(event) {
  return event?.meta?.eventMode === 'bomber_x_loco'
    ? (event.eventKey === 'bomber_halloween' ? SEASONAL_CUP_NAME : 'Bomber X Loco Cup')
    : `Loco Night Cup ${event?.label || event?.eventKey}`;
}
function buildGroupEmbed(event, group) {
  const table = sortedStandings(group).map((row, index) => `**${index + 1}.** ${row.displayName || findTeamById(row.teamId)?.clubName || row.teamId} · ${row.points} P · ${row.goalDifference >= 0 ? '+' : ''}${row.goalDifference} Diff`);
  const allMatches = getGroupMatches(group);
  const completed = allMatches.filter(match => isByeMatch(match) || (match.status === 'confirmed' && match.result)).length;
  const progress = allMatches.length ? Math.round(completed / allMatches.length * 10) : 0;
  const matchdays = (group.matchdays || []).map(matchday => [
    `**Spieltag ${matchday.matchday}**`,
    ...(matchday.matches || []).map(match => `• ${resolveParticipantName(match.home)} vs ${resolveParticipantName(match.away)} · ${formatGroupStatus(match)}`),
  ].join('\n'));
  return new EmbedBuilder().setTitle(`📋 Gruppe ${group.groupKey}`).setColor(0xff0000).setDescription([
    '**Live-Tabelle**',
    table.join('\n') || 'Noch keine Tabelle.',
    '',
    `**Fortschritt**  ${'🟥'.repeat(progress)}${'⬛'.repeat(10 - progress)}  ${completed}/${allMatches.length} Spiele`,
    '',
    '**Begegnungen**',
    matchdays.join('\n\n') || 'Noch kein Spielplan.',
  ].join('\n')).setFooter({ text: `${eventDisplayLabel(event)} • Gruppenphase` }).setTimestamp(new Date());
}
function roundTitle(roundKey) { if (roundKey === 'third_place') return '🥉 Spiel um Platz 3'; if (roundKey === 'final') return '👑 Finale'; return `🏆 ${ROUND_LABELS[roundKey] || roundKey}`; }
function buildRoundEmbed(event, roundKey, round) {
  const matches = (round.matches || []).map((match, index) => `${index + 1}. ${resolveParticipantName(match.home)} vs ${resolveParticipantName(match.away)} • ${formatKnockoutStatus(match)}`);
  const completed = (round.matches || []).filter(match => isByeMatch(match) || (match.status === 'confirmed' && match.result)).length;
  const total = (round.matches || []).length;
  const progress = total ? Math.round(completed / total * 10) : 0;
  return new EmbedBuilder().setTitle(roundTitle(roundKey)).setColor(roundKey === 'final' ? 0xf2c94c : 0xff0000).setDescription([
    `**Fortschritt**  ${'🟥'.repeat(progress)}${'⬛'.repeat(10 - progress)}  ${completed}/${total} Spiele`,
    '',
    matches.join('\n') || 'Diese Runde ist noch nicht bereit.',
  ].join('\n')).setFooter({ text: `${eventDisplayLabel(event)} • K.O.-Phase` }).setTimestamp(new Date());
}
function headerPayload(event, phase) {
  const size = event.format?.size ? `${event.format.size}er Cup` : 'Cup';
  const label = eventDisplayLabel(event);
  if (phase === 'knockout') return { content: `🏆 ${label} • K.O.-Phase`, allowedMentions: { parse: [] } };
  if (phase === 'league') return { content: `📊 Loco Night Cup ${event.label || event.eventKey} • ${event.format?.size}er-Ligaphase\n🏆 Die besten 8 qualifizieren sich für das Viertelfinale.`, allowedMentions: { parse: [] } };
  const qualification = isBomberXLocoEvent(event)
    ? getBomberXLocoQualificationText(event.format?.size)
    : getQualificationText(event.format?.size);
  return { content: [
    `📊 ${label} • Live-Spielplan`,
    `🏆 Turnierformat: ${size}`,
    '',
    qualification ? (qualification.includes('jeder Gruppe') ? qualification : qualification.replace(/Platz 1(?: & 2| bis \d+)?/, place => `${place} jeder Gruppe`)) : null,
    /beste[nr]? /i.test(qualification) ? 'Die besten weiteren Platzierten werden über alle Gruppen verglichen.' : null,
  ].filter(line => line !== null).join('\n'), allowedMentions: { parse: [] } };
}
async function fetchMessage(channel, messageId) { if (!messageId) return null; return channel.messages.fetch(messageId).catch(() => null); }
async function upsertMessage(channel, messageId, payload) {
  let existing = await fetchMessage(channel, messageId);
  const attachmentName = payload.files?.[0]?.name || null;
  if (!existing && attachmentName) {
    const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    existing = recent?.find(message => message.author?.id === channel.client.user.id && message.attachments?.some(attachment => attachment.name === attachmentName)) || null;
  }
  return existing ? existing.edit(payload) : channel.send(payload);
}
function getKnownMessageIds(state) { return [state?.headerMessageId, ...Object.values(state?.groupMessageIds || {}), ...Object.values(state?.knockoutMessageIds || {})].filter(Boolean); }
async function deleteKnownMessages(channel, state) { const deleted = []; for (const messageId of getKnownMessageIds(state)) { const message = await fetchMessage(channel, messageId); if (!message) continue; await message.delete().catch(() => null); deleted.push(messageId); } return deleted; }
async function clearPublicLiveScheduleBotMessages(channel) {
  let before;
  let deleted = 0;
  while (true) {
    const options = { limit: 100 };
    if (before) options.before = before;
    const batch = await channel.messages.fetch(options).catch(() => null);
    if (!batch?.size) break;
    for (const message of batch.values()) {
      if (message.author?.id !== channel.client.user.id || message.pinned) continue;
      const removed = await message.delete().then(() => true).catch(() => false);
      if (removed) deleted += 1;
    }
    before = batch.last()?.id;
    if (batch.size < 100 || !before) break;
  }
  return deleted;
}
async function getChannel(client, settings) {
  const channelId = settings.channels?.liveScheduleChannelId || PUBLIC_LIVE_SCHEDULE_CHANNEL_ID;
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel?.send) { console.warn(`[live-schedule] Live-Spielplan-Kanal ${channelId} wurde nicht gefunden oder ist nicht beschreibbar.`); return null; }
  return channel;
}
function shouldResetState(state, eventKey, cycleKey) { if (!state) return false; if (state.currentEventKey && state.currentEventKey !== eventKey) return true; if (state.cycleKey && cycleKey && state.cycleKey !== cycleKey) return true; return false; }
function activeGroups(event) { const groups = event.groups?.groups || {}; return GROUP_KEYS.map(groupKey => groups[groupKey]).filter(Boolean); }
function activeRounds(event) { const rounds = event.knockout?.rounds || {}; return ROUND_ORDER.map(roundKey => [roundKey, rounds[roundKey]]).filter(([, round]) => round?.matches?.length && round.status !== 'not_needed'); }

async function performLiveScheduleRefresh(client, eventKey, event = null, orderRepaired = false) {
  if (!client || !EVENT_KEYS.includes(eventKey)) return false;
  const settings = readSettings();
  const channel = await getChannel(client, settings);
  if (!channel) return false;
  const currentEvent = event || readEventData(eventKey);
  const phase = getPhase(currentEvent);
  if (!phase) return false;
  const cycleKey = getCycleKey(currentEvent);
  const rebuildKey = `${eventKey}:${cycleKey || 'no-cycle'}:v${PUBLIC_REBUILD_VERSION}`;
  const messages = readJson(FILES.messages, createMessagesDefault());
  const state = messages.liveSchedule || {};

  if (state.publicRebuildKey !== rebuildKey) {
    const deleted = await clearPublicLiveScheduleBotMessages(channel);
    console.log(`[live-schedule] Öffentlicher Live-Spielplan einmalig bereinigt (${deleted} Bot-Nachrichten) und wird aus dem laufenden Event neu aufgebaut.`);
    updateJson(FILES.messages, createMessagesDefault(), current => {
      current.liveSchedule = {
        ...(current.liveSchedule || {}),
        channelId: channel.id,
        currentEventKey: eventKey,
        cycleKey,
        phase,
        headerMessageId: null,
        groupMessageIds: {},
        knockoutMessageIds: {},
        cleanupStatus: 'rebuilding',
        cleanupScheduledAt: null,
        publicRebuildKey: rebuildKey,
        updatedAt: nowIso(),
      };
      return current;
    });
  } else if (shouldResetState(state, eventKey, cycleKey)) {
    await deleteKnownMessages(channel, state);
    updateJson(FILES.messages, createMessagesDefault(), current => {
      current.liveSchedule = { ...(current.liveSchedule || {}), channelId: channel.id, currentEventKey: null, cycleKey: null, phase: null, headerMessageId: null, groupMessageIds: {}, knockoutMessageIds: {}, cleanupStatus: 'rebuilt', cleanupScheduledAt: null, updatedAt: nowIso() };
      return current;
    });
  }

  const latestMessages = readJson(FILES.messages, createMessagesDefault());
  const latestState = latestMessages.liveSchedule || {};
  const header = await upsertMessage(channel, latestState.headerMessageId, headerPayload(currentEvent, phase));
  const groupMessageIds = { ...(latestState.groupMessageIds || {}) };
  const groupImageKeys = { ...(latestState.groupImageKeys || {}) };
  const knockoutMessageIds = { ...(latestState.knockoutMessageIds || {}) };

  updateJson(FILES.messages, createMessagesDefault(), current => {
    current.liveSchedule = {
      ...(current.liveSchedule || {}),
      channelId: channel.id,
      currentEventKey: eventKey,
      cycleKey,
      phase,
      headerMessageId: header.id,
      groupMessageIds,
      groupImageKeys,
      knockoutMessageIds,
      cleanupStatus: 'active',
      publicRebuildKey: rebuildKey,
      updatedAt: nowIso(),
    };
    return current;
  });

  if (phase === 'groups' || (phase === 'knockout' && activeGroups(currentEvent).some(group => supportsGroupDashboard(currentEvent, group) && groupMessageIds[group.groupKey]))) {
    // Recover posts sent before their ID could be saved, and remove stale duplicates.
    const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    for (const group of activeGroups(currentEvent)) {
      if (phase !== 'groups' && (!supportsGroupDashboard(currentEvent, group) || !groupMessageIds[group.groupKey])) continue;
      const embed = buildGroupEmbed(currentEvent, group);
      const candidates = recent?.filter(message => message.author?.id === client.user.id
        && message.embeds?.[0]?.title === embed.data.title
        && message.embeds?.[0]?.footer?.text === embed.data.footer.text) || null;
      const known = await fetchMessage(channel, groupMessageIds[group.groupKey]);
      const existing = known || candidates?.first() || null;
      let payload = { embeds: [embed], attachments: [], allowedMentions: { parse: [] } };
      let imageKey = null;
      let unchanged = false;
      if (supportsGroupDashboard(currentEvent, group)) {
        try {
          const dashboard = await buildGroupDashboardPayload(currentEvent, group);
          if (dashboard) {
            imageKey = dashboard.dashboardKey || null;
            unchanged = Boolean(existing && imageKey && groupImageKeys[group.groupKey] === imageKey);
            embed.setDescription(null).setImage(`attachment://${dashboard.files[0].name}`);
            payload = { ...dashboard, embeds: [embed] };
          }
        } catch (error) { console.warn(`[live-schedule] Gruppe ${group.groupKey}: Grafik fehlgeschlagen, Textansicht bleibt aktiv: ${error.message}`); }
      }
      const message = unchanged ? existing : existing ? await existing.edit(payload) : await channel.send(payload);
      groupMessageIds[group.groupKey] = message.id;
      if (imageKey) groupImageKeys[group.groupKey] = imageKey;
      updateJson(FILES.messages, createMessagesDefault(), current => {
        current.liveSchedule = { ...(current.liveSchedule || {}), groupMessageIds: { ...(current.liveSchedule?.groupMessageIds || {}), [group.groupKey]: message.id }, groupImageKeys: { ...groupImageKeys }, updatedAt: nowIso() };
        return current;
      });
      for (const duplicate of candidates?.values() || []) {
        if (duplicate.id !== message.id) await duplicate.delete().catch(() => null);
      }
    }
  }
  if (phase === 'league') {
    const table = await renderLeagueTable(currentEvent.leaguePhase);
    const schedule = await renderLeagueSchedule(currentEvent.leaguePhase);
    const tableMessage = await upsertMessage(channel, groupMessageIds.league_table, {
      files: [{ attachment: table, name: 'league-table.png' }],
      allowedMentions: { parse: [] },
    });
    const scheduleMessage = await upsertMessage(channel, groupMessageIds.league_schedule, {
      files: [{ attachment: schedule, name: 'league-schedule.png' }],
      allowedMentions: { parse: [] },
    });
    groupMessageIds.league_table = tableMessage.id;
    groupMessageIds.league_schedule = scheduleMessage.id;
  } else if (phase === 'knockout') {
    for (const [roundKey, round] of activeRounds(currentEvent)) {
      const embed = buildRoundEmbed(currentEvent, roundKey, round);
      let payload = { embeds: [embed], attachments: [], allowedMentions: { parse: [] } };
      let imageKey = null;
      try {
        const dashboard = await require('../knockout/knockout-dashboard').buildKnockoutDashboardPayload(currentEvent, roundKey, round);
        if (dashboard) {
          imageKey = dashboard.dashboardKey;
          embed.setDescription(null).setImage(`attachment://${dashboard.files[0].name}`);
          payload = { ...dashboard, embeds: [embed] };
        }
      } catch (error) { console.warn(`[live-schedule] ${roundKey}: Grafik fehlgeschlagen, Textansicht bleibt aktiv: ${error.message}`); }
      const existing = await fetchMessage(channel, knockoutMessageIds[roundKey]);
      const savedKey = readJson(FILES.messages, createMessagesDefault()).liveSchedule?.knockoutImageKeys?.[roundKey];
      const unchanged = Boolean(existing && imageKey && savedKey === imageKey);
      const message = unchanged ? existing : await upsertMessage(channel, knockoutMessageIds[roundKey], payload);
      knockoutMessageIds[roundKey] = message.id;
      console.log(`[live-schedule] ${eventKey}/${roundKey}: ${imageKey ? 'KO-Grafik' : 'Textansicht'} ${unchanged ? 'unverändert' : 'aktualisiert'} (Nachricht ${message.id}).`);
      updateJson(FILES.messages, createMessagesDefault(), current => {
        current.liveSchedule = { ...(current.liveSchedule || {}), knockoutMessageIds: { ...knockoutMessageIds }, knockoutImageKeys: { ...(current.liveSchedule?.knockoutImageKeys || {}), [roundKey]: imageKey }, updatedAt: nowIso() };
        return current;
      });
    }
  }

  updateJson(FILES.messages, createMessagesDefault(), current => {
    current.liveSchedule = {
      ...(current.liveSchedule || {}),
      channelId: channel.id,
      currentEventKey: eventKey,
      cycleKey,
      phase,
      headerMessageId: header.id,
      groupMessageIds,
      groupImageKeys,
      knockoutMessageIds,
      cleanupStatus: 'active',
      publicRebuildKey: rebuildKey,
      updatedAt: nowIso(),
    };
    return current;
  });
  if (phase === 'groups' && !orderRepaired) {
    const orderedIds = activeGroups(currentEvent).map(group => groupMessageIds[group.groupKey]).filter(Boolean);
    const numeric = orderedIds.every(id => /^\d+$/.test(String(id)));
    if (numeric && orderedIds.some((id, i) => i > 0 && BigInt(id) < BigInt(orderedIds[i - 1]))) {
      try {
        for (const id of orderedIds) {
          const message = await fetchMessage(channel, id);
          if (message?.author?.id === client.user.id && /^📋 Gruppe [A-P]$/.test(message.embeds?.[0]?.title || '')) await message.delete();
        }
        updateJson(FILES.messages, createMessagesDefault(), stored => {
          if (stored.liveSchedule?.currentEventKey === eventKey && stored.liveSchedule?.cycleKey === cycleKey) {
            stored.liveSchedule.groupMessageIds = {}; stored.liveSchedule.groupImageKeys = {};
          }
          return stored;
        });
        return performLiveScheduleRefresh(client, eventKey, readEventData(eventKey), true);
      } catch (error) { console.warn(`[live-schedule] Alphabetische Wiederherstellung wird erneut versucht: ${error.message}`); }
    }
  }
  return true;
}

function refreshLiveSchedule(client, eventKey, event = null) {
  return enqueueCoalesced(`live-schedule:${eventKey}`, () => performLiveScheduleRefresh(client, eventKey, event));
}

async function cleanupLiveScheduleForEvent(client, eventKey) {
  if (!client || !EVENT_KEYS.includes(eventKey)) return { cleaned: false, deletedMessageIds: [] };
  const messages = readJson(FILES.messages, createMessagesDefault());
  const state = messages.liveSchedule || {};

  // Never erase a newer event that already owns the shared public channel.
  if (state.currentEventKey && state.currentEventKey !== eventKey) {
    return { cleaned: false, deletedMessageIds: [] };
  }

  const channel = await getChannel(client, readSettings());
  if (!channel) return { cleaned: false, deletedMessageIds: [] };

  const knownMessageIds = getKnownMessageIds(state);
  await deleteKnownMessages(channel, state);
  // Also remove orphaned/duplicate bot posts whose IDs were lost during an
  // interrupted refresh. The channel is dedicated to the public schedule.
  const orphanedCount = await clearPublicLiveScheduleBotMessages(channel);

  updateJson(FILES.messages, createMessagesDefault(), current => {
    current.liveSchedule = {
      ...(current.liveSchedule || {}),
      channelId: channel.id,
      currentEventKey: null,
      cycleKey: null,
      phase: null,
      headerMessageId: null,
      groupMessageIds: {},
      knockoutMessageIds: {},
      cleanupStatus: 'cleaned',
      cleanupScheduledAt: null,
      publicRebuildKey: null,
      updatedAt: nowIso(),
    };
    return current;
  });

  return { cleaned: true, deletedMessageIds: knownMessageIds, orphanedCount };
}

function getLiveScheduleCleanupAt(event) {
  const eventDate = event?.cycle?.eventDate;
  if (!eventDate) return null;
  const target = parseDateTime(eventDate, '13:00', true, event.cycle?.timezone || 'Europe/Berlin');
  return target && !Number.isNaN(target.getTime()) ? target.toISOString() : null;
}

async function runLiveScheduleCleanup(client, eventKey, scheduledAt) {
  liveScheduleCleanupTimers.delete(eventKey);
  const state = readJson(FILES.messages, createMessagesDefault()).liveSchedule || {};
  if (state.currentEventKey !== eventKey || state.cleanupScheduledAt !== scheduledAt) return false;
  return cleanupLiveScheduleForEvent(client, eventKey);
}

function scheduleLiveScheduleCleanupForEvent(client, eventKey, event = null) {
  if (!client || !EVENT_KEYS.includes(eventKey)) return null;
  const currentEvent = event || readEventData(eventKey);
  const existingState = readJson(FILES.messages, createMessagesDefault()).liveSchedule || {};
  const currentCycleKey = getCycleKey(currentEvent);
  const resumesAfterEventReset = existingState.cleanupStatus === 'scheduled'
    && existingState.currentEventKey === eventKey
    && existingState.cleanupScheduledAt
    && existingState.cycleKey
    && currentCycleKey
    && existingState.cycleKey !== currentCycleKey;
  const scheduledAt = resumesAfterEventReset
    ? existingState.cleanupScheduledAt
    : getLiveScheduleCleanupAt(currentEvent);
  if (!scheduledAt) return null;

  updateJson(FILES.messages, createMessagesDefault(), messages => {
    messages.liveSchedule = {
      ...(messages.liveSchedule || {}),
      currentEventKey: eventKey,
      cleanupStatus: 'scheduled',
      cleanupScheduledAt: scheduledAt,
      updatedAt: nowIso(),
    };
    return messages;
  });

  const previous = liveScheduleCleanupTimers.get(eventKey);
  if (previous) clearTimeout(previous);
  const delay = Math.max(0, new Date(scheduledAt).getTime() - Date.now());
  const timer = setTimeout(() => {
    runLiveScheduleCleanup(client, eventKey, scheduledAt).catch(error => {
      console.warn(`[live-schedule] Separater Cleanup für ${eventKey} fehlgeschlagen: ${error.message}`);
    });
  }, delay);
  if (typeof timer.unref === 'function') timer.unref();
  liveScheduleCleanupTimers.set(eventKey, timer);
  console.log(`[live-schedule] Cleanup für ${eventKey} am Folgetag um 13:00 Uhr geplant (${scheduledAt}).`);
  return { eventKey, scheduledAt, delayMs: delay };
}

function schedulePendingLiveScheduleCleanups(client) {
  const state = readJson(FILES.messages, createMessagesDefault()).liveSchedule || {};
  if (state.cleanupStatus !== 'scheduled' || !state.currentEventKey || !state.cleanupScheduledAt) return [];
  const event = readEventData(state.currentEventKey);
  const scheduled = scheduleLiveScheduleCleanupForEvent(client, state.currentEventKey, event);
  return scheduled ? [scheduled] : [];
}

async function refreshLiveScheduleForActiveEvents(client) {
  let visibleEvents = 0;
  for (const eventKey of EVENT_KEYS) {
    const event = readEventData(eventKey);
    if (!isLiveEvent(event)) continue;
    visibleEvents += 1;
    await refreshLiveSchedule(client, eventKey, event).catch(error => console.warn(`[live-schedule] ${eventKey}: ${error.message}`));
  }
  console.log(`[live-schedule] Wiederherstellung abgeschlossen: ${visibleEvents} Turnierstände mit sichtbarer Spielphase geprüft.`);
}

module.exports = {
  cleanupLiveScheduleForEvent,
  getLiveScheduleCleanupAt,
  refreshLiveSchedule,
  refreshLiveScheduleForActiveEvents,
  scheduleLiveScheduleCleanupForEvent,
  schedulePendingLiveScheduleCleanups,
};

