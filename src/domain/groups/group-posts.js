'use strict';

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const { FILES, readJson, updateJson } = require('../../storage');
const { createMessagesDefault, createSettingsDefault } = require('../../storage/defaults');
const { refreshLiveSchedule } = require('../live-schedule');
const { enqueueCoalesced } = require('../../app/async-coalescer');
const {
  buildLiveTableEmbed,
  buildScheduleEmbed,
  buildTeamOverviewEmbed,
  getBomberXLocoQualificationText,
  getLiveTableRows,
  getQualificationText,
} = require('./group-embeds');
const { generateLiveTableImage } = require('../../../utils/generateLiveTableImage');
const { generateBomberXLocoLiveTableImage } = require('../../../utils/generateBomberXLocoLiveTableImage');
const { generateGroupScheduleImage } = require('../../../utils/generateGroupScheduleImage');
const { generateBomberXLocoMatchesImage } = require('../../../utils/generateBomberXLocoMatchesImage');
const { isGtaCup } = require('../events/loco-gta-cup-config');
const { generateLocoGtaCupLiveTableImage, generateLocoZwergenCupLiveTableImage } = require('../../../utils/generateLocoZwergenCupLiveTableImage');
const { generateLocoZwergenCupMatchesImage, generateLocoGtaCupMatchesImage } = require('../../../utils/generateLocoZwergenCupMatchesImage');
const { generateFc27LiveTableImage } = require('../../../utils/generateFc27LiveTableImage');
const { generateFc27GroupScheduleImage } = require('../../../utils/generateFc27GroupScheduleImage');
const { EVENT_KEYS } = require('../../app/constants');
const { buildGroupDashboardPayload, supportsGroupDashboard } = require('./group-dashboard');
const completedDashboardSignatures = new Map();
const { readEventData, updateEventData } = require('../events/event-repository');
const { isBomberXLocoEvent } = require('../events/bomber-x-loco-config');
const { isLocoZwergenCupEvent } = require('../events/loco-zwergen-cup-config');
const { getGraphicsVariant } = require('../graphics/graphics-profile');

function nowIso() {
  return new Date().toISOString();
}

function buildHeaderPayload(group) {
  return {
    content: [
      `**${group.name || `Gruppe ${group.groupKey}`}**`,
      '',
      'Dieser Kanal enthält Teamübersicht, Live-Tabelle und Spielplan für die Gruppenphase.',
      'Ergebnisse können über die Buttons unter dem Spielplan gemeldet werden.',
    ].join('\n'),
    allowedMentions: { parse: [] },
  };
}

function buildScheduleButtons(group) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`group_result_open:${group.eventKey}:${group.groupKey}`)
      .setLabel('EA-Ergebnis abrufen')
      .setEmoji('📡')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`group_admin_result_open:${group.eventKey}:${group.groupKey}`)
      .setLabel('Admin-Ergebnis')
      .setEmoji('🛠️')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`group_replacement_open:${group.eventKey}:${group.groupKey}`)
      .setLabel('Nachrücker einsetzen')
      .setEmoji('🔁')
      .setStyle(ButtonStyle.Secondary)
  );
}

function freshMessagePayload(payload) {
  return { ...payload,
    ...(Array.isArray(payload.attachments) ? { attachments: payload.attachments.map(item => ({ ...item })) } : {}),
    ...(Array.isArray(payload.files) ? { files: [...payload.files] } : {}),
  };
}

async function upsertMessage(channel, messageId, payload, label, { sendIfMissing = true } = {}) {
  const existing = messageId ? await channel.messages.fetch(messageId).catch(error => { if (error?.code === 10008) return null; throw error; }) : null;
  if (existing) {
    try {
      return await existing.edit(freshMessagePayload(payload));
    } catch (error) {
      if (error?.code === 10008 && sendIfMissing) return channel.send(freshMessagePayload(payload));
      console.error(`Gruppe ${label}: vorhandene Message konnte nicht aktualisiert werden.`, error);
      throw error;
    }
  }

  if (messageId && !sendIfMissing) {
    throw new Error(`Gespeicherte Message ${messageId} wurde nicht gefunden; es wird keine Ersatznachricht erstellt.`);
  }

  try {
    return await channel.send(freshMessagePayload(payload));
  } catch (error) {
    console.error(`Gruppe ${label}: Message konnte nicht gesendet werden. Bitte Bot-Berechtigungen prüfen.`, error);
    throw error;
  }
}

async function buildLiveTableImagePayload(group) {
  if (group.slots?.length === 5) {
    return { content: null, embeds: [buildLiveTableEmbed(group)], attachments: [], allowedMentions: { parse: [] } };
  }

  const event = group.eventKey ? readEventData(group.eventKey) : null;
  const settings = readJson(FILES.settings, createSettingsDefault());
  const rows = getLiveTableRows(group);
  let image;
  if (isBomberXLocoEvent(event)) {
    image = await generateBomberXLocoLiveTableImage({
      eventKey: group.eventKey,
      eventDate: event.cycle?.eventDate,
      groupKey: group.groupKey,
      rows,
      qualificationText: getBomberXLocoQualificationText(group.formatSize),
    });
  } else if (isGtaCup(event) || isLocoZwergenCupEvent(event)) {
    const renderTable = isGtaCup(event) ? generateLocoGtaCupLiveTableImage : generateLocoZwergenCupLiveTableImage;
    image = await renderTable({
      groupKey: group.groupKey,
      rows,
      qualificationText: getQualificationText(group.formatSize, group.eventKey),
    });
  } else if (getGraphicsVariant(settings) === 'fc27') {
    image = await generateFc27LiveTableImage({
      groupKey: group.groupKey,
      rows,
      qualificationText: getQualificationText(group.formatSize, group.eventKey),
    });
  } else {
    image = await generateLiveTableImage({
        groupKey: group.groupKey,
        rows,
        qualificationText: getQualificationText(group.formatSize, group.eventKey),
      });
  }

  return {
    content: null,
    embeds: [],
    attachments: [],
    files: [{
      attachment: image,
      name: `live-table-group-${String(group.groupKey || 'group').toLowerCase()}.png`,
    }],
    allowedMentions: { parse: [] },
  };
}

async function buildScheduleImagePayload(group, { includeResultButtons = true } = {}) {
  if ([3, 5].includes(group.slots?.length)) {
    return {
      content: null,
      embeds: [buildScheduleEmbed(group)],
      attachments: [],
      components: includeResultButtons ? [buildScheduleButtons(group)] : [],
      allowedMentions: { parse: [] },
    };
  }

  const event = group.eventKey ? readEventData(group.eventKey) : null;
  const settings = readJson(FILES.settings, createSettingsDefault());
  let image;
  if (isBomberXLocoEvent(event)) image = await generateBomberXLocoMatchesImage({ group, eventDate: event.cycle?.eventDate });
  else if (isGtaCup(event)) image = await generateLocoGtaCupMatchesImage({ group });
  else if (isLocoZwergenCupEvent(event)) image = await generateLocoZwergenCupMatchesImage({ group });
  else if (getGraphicsVariant(settings) === 'fc27') image = await generateFc27GroupScheduleImage({ group });
  else {
    image = await generateGroupScheduleImage({
        group,
        debug: process.env.GROUP_SCHEDULE_DEBUG === 'true',
      });
  }
  return {
    content: null,
    embeds: [new EmbedBuilder().setImage(`attachment://${image.fileName}`)],
    attachments: [],
    files: [{ attachment: image.buffer, name: image.fileName }],
    components: includeResultButtons ? [buildScheduleButtons(group)] : [],
    allowedMentions: { parse: [] },
  };
}

function checkpointGroupPosts(group, fields) {
  const event = readEventData(group.eventKey);
  const cycleKey = event.cycle?.cycleKey || event.cycle?.eventDate || null;
  updateEventData(group.eventKey, stored => {
    const target = stored.groups?.groups?.[group.groupKey];
    if (target) Object.assign(target, fields);
    return stored;
  });
  updateJson(FILES.messages, createMessagesDefault(), messages => {
    messages.groups = messages.groups || {};
    const old = messages.groups[group.eventKey];
    const state = old && (!old.cycleKey || !cycleKey || old.cycleKey === cycleKey) ? old : { groups: {} };
    state.cycleKey = cycleKey; state.groups = state.groups || {};
    state.groups[group.groupKey] = { ...(state.groups[group.groupKey] || {}), ...fields };
    messages.groups[group.eventKey] = state;
    return messages;
  });
}

async function retireSeparateTable(channel, oldId, keepId) {
  if (!oldId || String(oldId) === String(keepId)) return null;
  const message = await channel.messages.fetch(oldId).catch(error => {
    if (error?.code === 10008) return null;
    throw error;
  });
  if (!message) return null;
  if (!message.author?.bot || (channel.client?.user?.id && message.author.id !== channel.client.user.id)) return oldId;
  try { await message.delete(); return null; }
  catch (error) { console.warn(`[group-dashboard] Alte Tabellen-Nachricht wird beim nächsten Update erneut bereinigt: ${error.message}`); return oldId; }
}

async function upsertCombinedGroupPosts(channel, group, refs, resultsChannel, teams) {
  const event = readEventData(group.eventKey);
  let payload;
  try { payload = await buildGroupDashboardPayload(event, group); }
  catch (error) {
    console.warn(`[group-dashboard] Grafik nicht verfügbar, Textansicht bleibt nutzbar: ${error.message}`);
    payload = { content: null, embeds: [buildLiveTableEmbed(group), buildScheduleEmbed(group)], attachments: [], allowedMentions: { parse: [] } };
  }
  if (!payload) throw new Error('Gruppenzentrale ist nicht aktiviert.');
  const cycleKey = event.cycle?.cycleKey || event.cycle?.eventDate;
  const assertCycle = () => { const latest = readEventData(group.eventKey); if ((latest.cycle?.cycleKey || latest.cycle?.eventDate) !== cycleKey) throw new Error('Der Cup wurde während der Grafikaktualisierung zurückgesetzt.'); };
  assertCycle();
  const sameChannel = resultsChannel && String(resultsChannel.id) === String(channel.id);
  const ref = key => Object.prototype.hasOwnProperty.call(refs, key) ? refs[key] : group[key] || null;
  const oldTableId = ref('tableMessageId');
  const preferred = refs.scheduleMessageId || group.scheduleMessageId || oldTableId;
  const main = await upsertMessage(channel, preferred, { ...payload, components: sameChannel ? [buildScheduleButtons(group)] : [] },
    `${group.groupKey} Gruppenzentrale`, { sendIfMissing: true });
  checkpointGroupPosts(group, { scheduleMessageId: main.id });
  const tableMessageId = await retireSeparateTable(channel, oldTableId, main.id);
  let resultsScheduleMessageId = ref('resultsScheduleMessageId');
  let resultsTableMessageId = ref('resultsTableMessageId');
  if (resultsChannel && !sameChannel) {
    assertCycle();
    const preferredResult = resultsScheduleMessageId || resultsTableMessageId;
    const result = await upsertMessage(resultsChannel, preferredResult, { ...payload, components: [buildScheduleButtons(group)] },
      `${group.groupKey} Ergebnis-Gruppenzentrale`, { sendIfMissing: true });
    resultsTableMessageId = await retireSeparateTable(resultsChannel, resultsTableMessageId, result.id);
    resultsScheduleMessageId = result.id;
    checkpointGroupPosts(group, { resultsScheduleMessageId });
  } else if (sameChannel) { resultsScheduleMessageId = main.id; resultsTableMessageId = tableMessageId; }
  return { headerMessageId: null, messageId: teams.id, teamsMessageId: teams.id, tableMessageId,
    scheduleMessageId: main.id, resultsTableMessageId, resultsScheduleMessageId };
}

async function upsertGroupPosts(channel, group, refs = {}, resultsChannel = null) {
  const groupWithEvent = {
    ...group,
    eventKey: group.eventKey || refs.eventKey,
  };

  const headerMessageId = refs.headerMessageId || refs.messageId || group.headerMessageId || group.messageId || null;
  const teamsMessageId = refs.teamsMessageId || group.teamsMessageId || null;
  if (headerMessageId && String(headerMessageId) !== String(teamsMessageId || '')) {
    const header = await channel.messages.fetch(headerMessageId).catch(() => null);
    if (header) await header.delete().catch(error => {
      console.warn(`[group-posts] Alte Kopf-Nachricht für Gruppe ${group.groupKey} konnte nicht gelöscht werden: ${error.message}`);
    });
  }
  const teams = await upsertMessage(channel, refs.teamsMessageId || group.teamsMessageId, {
    embeds: [buildTeamOverviewEmbed(group)],
    allowedMentions: { parse: ['users'] },
  }, `${group.groupKey} Teamübersicht`);
  if (supportsGroupDashboard(readEventData(groupWithEvent.eventKey), groupWithEvent)) {
    checkpointGroupPosts(groupWithEvent, { teamsMessageId: teams.id, messageId: teams.id });
    return upsertCombinedGroupPosts(channel, groupWithEvent, refs, resultsChannel, teams);
  }
  const existingTableMessageId = refs.tableMessageId || group.tableMessageId || null;
  let table = existingTableMessageId ? { id: existingTableMessageId } : null;
  try {
    const tablePayload = await buildLiveTableImagePayload(groupWithEvent);
    table = await upsertMessage(
      channel,
      existingTableMessageId,
      tablePayload,
      `${group.groupKey} Live-Tabelle`,
      { sendIfMissing: !existingTableMessageId }
    );
  } catch (error) {
    console.error(`[live-table] Bild/Discord-Update für Gruppe ${group.groupKey} fehlgeschlagen.`, error);

    if (!existingTableMessageId) {
      table = await upsertMessage(channel, null, {
        embeds: [buildLiveTableEmbed(groupWithEvent)],
        allowedMentions: { parse: [] },
      }, `${group.groupKey} Live-Tabelle Fallback`).catch(fallbackError => {
        console.error(`[live-table] Auch das Text-Fallback für Gruppe ${group.groupKey} ist fehlgeschlagen.`, fallbackError);
        return null;
      });
    }
  }
  const existingScheduleMessageId = refs.scheduleMessageId || group.scheduleMessageId || null;
  let schedule;
  try {
    const matches = (groupWithEvent.matchdays || []).flatMap(matchday => matchday.matches || []);
    console.info('[group-schedule] Spielplan wird aktualisiert.', {
      eventKey: groupWithEvent.eventKey,
      groupKey: groupWithEvent.groupKey,
      scheduleMessageId: existingScheduleMessageId,
      matches: matches.map(match => ({
        matchId: match.id,
        status: match.status,
        releasedAt: match.release?.releasedAt || null,
        result: match.result ? `${match.result.homeGoals}:${match.result.awayGoals}` : null,
        reports: Array.isArray(match.reports) ? match.reports.length : 0,
      })),
    });
    schedule = await upsertMessage(
      channel,
      existingScheduleMessageId,
      await buildScheduleImagePayload(groupWithEvent, { includeResultButtons: false }),
      `${group.groupKey} Spielplan`,
      { sendIfMissing: !existingScheduleMessageId }
    );
    console.info('[group-schedule] Spielplan-Nachricht wurde erfolgreich editiert.', {
      eventKey: groupWithEvent.eventKey,
      groupKey: groupWithEvent.groupKey,
      scheduleMessageId: schedule.id,
    });
  } catch (error) {
    console.error(`[group-schedule] Bild/Discord-Update für Gruppe ${group.groupKey} fehlgeschlagen.`, error);
    schedule = await upsertMessage(channel, existingScheduleMessageId, {
      content: null,
      embeds: [buildScheduleEmbed(group)],
      attachments: [],
      components: [],
      allowedMentions: { parse: [] },
    }, `${group.groupKey} Spielplan Fallback`, { sendIfMissing: !existingScheduleMessageId });
  }

  let resultsTableMessageId = refs.resultsTableMessageId || group.resultsTableMessageId || null;
  let resultsScheduleMessageId = refs.resultsScheduleMessageId || group.resultsScheduleMessageId || null;
  if (resultsChannel) {
    const resultsTable = await upsertMessage(
      resultsChannel,
      resultsTableMessageId,
      await buildLiveTableImagePayload(groupWithEvent),
      `${group.groupKey} Ergebnis-Live-Tabelle`,
      { sendIfMissing: !resultsTableMessageId }
    );
    const resultsSchedule = await upsertMessage(
      resultsChannel,
      resultsScheduleMessageId,
      await buildScheduleImagePayload(groupWithEvent, { includeResultButtons: true }),
      `${group.groupKey} Ergebnis-Spielplan`,
      { sendIfMissing: !resultsScheduleMessageId }
    );
    resultsTableMessageId = resultsTable.id;
    resultsScheduleMessageId = resultsSchedule.id;
  }

  return {
    headerMessageId: null,
    messageId: teams.id,
    teamsMessageId: teams.id,
    tableMessageId: table?.id || existingTableMessageId,
    scheduleMessageId: schedule.id,
    resultsTableMessageId,
    resultsScheduleMessageId,
  };
}

async function performGroupPostsRefresh({ client, eventKey, event, group, skipLiveSchedule = false }) {
  if (!client || !group) return null;

  const persistedEvent = readEventData(eventKey);
  const persistedGroup = persistedEvent.groups?.groups?.[group.groupKey] || group;
  const eventForRefresh = persistedEvent.groups?.groups?.[group.groupKey] ? persistedEvent : event;
  const messages = readJson(FILES.messages, createMessagesDefault());
  const referenceState = messages.groups?.[eventKey];
  const currentCycle = persistedEvent.cycle?.cycleKey || persistedEvent.cycle?.eventDate;
  const refs = referenceState?.cycleKey && currentCycle && referenceState.cycleKey !== currentCycle ? {} : referenceState?.groups?.[group.groupKey] || {};
  const channelId = persistedGroup.channelId || refs.channelId;
  if (!channelId) return null;

  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel) return null;
  const resultsChannelId = persistedGroup.resultsChannelId || refs.resultsChannelId;
  const resultsChannel = resultsChannelId
    ? await client.channels.fetch(resultsChannelId).catch(() => null)
    : null;

  const messageRefs = await upsertGroupPosts(channel, {
    ...persistedGroup,
    eventKey,
    formatSize: eventForRefresh.format?.size,
  }, {
    eventKey,
    ...refs,
  }, resultsChannel);

  updateGroupMessageRefs(eventKey, eventForRefresh, [{
    groupKey: persistedGroup.groupKey,
    roleId: persistedGroup.roleId || refs.roleId || null,
    channelId,
    resultsChannelId: resultsChannel?.id || resultsChannelId || null,
    ...messageRefs,
  }]);

  if (!skipLiveSchedule) await refreshLiveSchedule(client, eventKey, eventForRefresh).catch(error => {
    console.warn(`[live-schedule] Gruppen-Refresh für ${eventKey} fehlgeschlagen: ${error.message}`);
  });

  return messageRefs;
}

function refreshGroupPosts({ client, eventKey, event, group }) {
  const current = readEventData(eventKey);
  if (current.groups?.status === 'completed' && supportsGroupDashboard(current, group)) {
    const signature = JSON.stringify([current.cycle?.cycleKey || current.cycle?.eventDate,
      Object.values(current.groups.groups || {}).map(g => [g.groupKey, g.slots, g.matchdays])]);
    if (completedDashboardSignatures.get(eventKey) !== signature) {
      return enqueueCoalesced(`group-posts:${eventKey}:completed-dashboards`, async () => {
        let result;
        const latest = readEventData(eventKey);
        const cycle = latest.cycle?.cycleKey || latest.cycle?.eventDate;
        for (const candidate of Object.values(latest.groups?.groups || {})) {
          const currentCycle = readEventData(eventKey).cycle;
          if ((currentCycle?.cycleKey || currentCycle?.eventDate) !== cycle) throw new Error('Cup-Zyklus wurde während der Abschlussansicht geändert.');
          const refs = await performGroupPostsRefresh({ client, eventKey, event: latest, group: candidate, skipLiveSchedule: true });
          if (candidate.groupKey === group?.groupKey) result = refs;
        }
        await refreshLiveSchedule(client, eventKey, readEventData(eventKey));
        completedDashboardSignatures.set(eventKey, signature);
        return result;
      });
    }
  }
  const groupKey = group?.groupKey || 'unknown';
  return enqueueCoalesced(`group-posts:${eventKey}:${groupKey}`, () => (
    performGroupPostsRefresh({ client, eventKey, event, group })
  ));
}

async function refreshGroupPostsForTeam(client, teamId) {
  if (!client || !teamId) return [];
  const refreshed = [];
  for (const eventKey of EVENT_KEYS) {
    const event = readEventData(eventKey);
    if ((event.leaguePhase?.slots || []).some(slot => slot?.type === 'team' && String(slot.teamId) === String(teamId))) {
      const { refreshLeaguePhasePosts } = require('../league-phase/league-phase-service');
      await refreshLeaguePhasePosts(client, eventKey);
      refreshed.push({ eventKey, groupKey: 'league' });
    }
    for (const group of Object.values(event.groups?.groups || {})) {
      const containsTeam = (group.slots || []).some(slot => (
        slot?.type === 'team' && String(slot.teamId) === String(teamId)
      ));
      if (!containsTeam) continue;
      await refreshGroupPosts({ client, eventKey, event, group });
      refreshed.push({ eventKey, groupKey: group.groupKey });
    }
  }
  return refreshed;
}

function updateGroupMessageRefs(eventKey, event, groupUpdates) {
  updateJson(FILES.messages, createMessagesDefault(), messages => {
    messages.groups = messages.groups || {};
    messages.groups[eventKey] = messages.groups[eventKey] || { cycleKey: null, groups: {} };
    messages.groups[eventKey].cycleKey = event.cycle?.cycleKey || null;
    messages.groups[eventKey].groups = messages.groups[eventKey].groups || {};

    for (const update of groupUpdates) {
      const previous = messages.groups[eventKey].groups[update.groupKey] || {};
      messages.groups[eventKey].groups[update.groupKey] = {
        ...previous,
        channelId: update.channelId,
        roleId: update.roleId,
        messageId: update.messageId || update.teamsMessageId,
        headerMessageId: update.headerMessageId || null,
        teamsMessageId: update.teamsMessageId,
        tableMessageId: update.tableMessageId,
        scheduleMessageId: update.scheduleMessageId,
        resultsChannelId: update.resultsChannelId || previous.resultsChannelId || null,
        resultsTableMessageId: update.resultsTableMessageId !== undefined ? update.resultsTableMessageId : previous.resultsTableMessageId || null,
        resultsScheduleMessageId: update.resultsScheduleMessageId || previous.resultsScheduleMessageId || null,
        updatedAt: nowIso(),
      };
    }

    messages.meta = {
      ...(messages.meta || {}),
      updatedAt: nowIso(),
    };

    return messages;
  });
}

module.exports = {
  buildHeaderPayload,
  buildScheduleButtons,
  refreshGroupPosts,
  refreshGroupPostsForTeam,
  updateGroupMessageRefs,
  upsertGroupPosts,
};
