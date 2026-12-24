'use strict';

const { EVENT_KEYS } = require('../../app/constants');
const { FILES, readJson, updateJson } = require('../../storage');
const { createSettingsDefault } = require('../../storage/defaults');
const { readEventData, updateEventData } = require('../events/event-repository');
const { ensureGroupChannel, ensureGroupResultsChannel, ensureGroupVideoChannel, getGroupUserIds } = require('./group-channels');
const { getConfiguredGuild, getGroupTeamIds, ensureGroupRolesAndMembers } = require('./group-roles');
const { refreshGroupPosts } = require('./group-posts');

function isActiveGroupPhase(event) {
  return event.groups?.groups
    && event.groups.status
    && !['not_created', 'completed', 'reset'].includes(event.groups.status);
}

function groupIncludesTeam(group, teamId) {
  const id = String(teamId);
  return getGroupTeamIds(group).some(entry => String(entry) === id);
}

async function assignGroupRoleToUsers(guild, group, userIds) {
  if (!guild || !group?.roleId) return 0;
  let assigned = 0;

  for (const userId of userIds) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (!member || member.roles.cache.has(group.roleId)) continue;
    await member.roles.add(group.roleId, 'Loco Night Cup Gruppenrechte nach Co-VM-Änderung').then(() => {
      assigned += 1;
    }).catch(() => null);
  }

  return assigned;
}

async function syncTeamGroupAccess({ client, guild = null, teamId, settings = readJson(FILES.settings, createSettingsDefault()) }) {
  if (!teamId) return { groups: 0, rolesAssigned: 0, postsRefreshed: 0 };
  const targetGuild = guild || await getConfiguredGuild(client, settings);
  if (!targetGuild) return { groups: 0, rolesAssigned: 0, postsRefreshed: 0 };

  let groups = 0;
  let rolesAssigned = 0;
  let postsRefreshed = 0;

  for (const eventKey of EVENT_KEYS) {
    const event = readEventData(eventKey);
    if (!isActiveGroupPhase(event)) continue;

    for (const group of Object.values(event.groups.groups || {})) {
      if (!groupIncludesTeam(group, teamId)) continue;
      const userIds = getGroupUserIds(group);
      rolesAssigned += await assignGroupRoleToUsers(targetGuild, group, userIds);

      const channel = await ensureGroupChannel(targetGuild, settings, group, userIds).catch(error => {
        console.error(`Gruppe ${group.groupKey}: Gruppenrechte konnten nach Co-VM-Änderung nicht synchronisiert werden.`, error);
        return null;
      });
      const resultsChannel = await ensureGroupResultsChannel(targetGuild, settings, group, userIds).catch(error => {
        console.error(`Gruppe ${group.groupKey}: Ergebnis-Kanal konnte nicht synchronisiert werden.`, error);
        return null;
      });
      if (resultsChannel?.id && String(group.resultsChannelId || '') !== String(resultsChannel.id)) {
        group.resultsChannelId = resultsChannel.id;
        updateEventData(eventKey, stored => {
          if (stored.groups?.groups?.[group.groupKey]) {
            stored.groups.groups[group.groupKey].resultsChannelId = resultsChannel.id;
          }
          return stored;
        });
      }
      await ensureGroupVideoChannel(targetGuild, settings, group).catch(error => {
        console.error(`Gruppe ${group.groupKey}: Größenvideo-Kanal konnte nicht synchronisiert werden.`, error);
        return null;
      });
      const groupForRefresh = channel?.id ? { ...group, channelId: channel.id } : group;
      await refreshGroupPosts({ client, eventKey, event, group: groupForRefresh }).then(result => {
        if (result) postsRefreshed += 1;
      }).catch(error => {
        console.error(`Gruppe ${group.groupKey}: Gruppenposts konnten nach Co-VM-Änderung nicht aktualisiert werden.`, error);
      });

      groups += 1;
    }
  }

  return { groups, rolesAssigned, postsRefreshed };
}

let recoveryFlight = null;
let recoveryTimer = null;
async function reconcileGroupResources(client, retryOnly) {
  const settings = readJson(FILES.settings, createSettingsDefault());
  const guild = await getConfiguredGuild(client, settings);
  if (!guild) return 0;
  let reconciled = 0;
  for (const eventKey of EVENT_KEYS) {
    const event = readEventData(eventKey);
    if (!isActiveGroupPhase(event)) continue;
    const entries = Object.values(event.groups.groups || {}).sort((a, b) => String(a.groupKey).localeCompare(String(b.groupKey), 'en'));
    if (retryOnly && event.groups.resourcesStartedAt && !event.groups.resourcesCompletedAt && Date.now() - Date.parse(event.groups.resourcesStartedAt) < 300000) continue;
    if (retryOnly && entries.every(group => group.resourceSync?.status === 'ready')) continue;
    const cycle = event.cycle?.cycleKey || event.cycle?.eventDate;
    await ensureGroupRolesAndMembers({ client, event, settings }).catch(error => console.warn(`[group-recovery] Rollen: ${error.message}`));
    for (const group of entries) {
      if (retryOnly && group.resourceSync?.status === 'ready') continue;
      if ((readEventData(eventKey).cycle?.cycleKey || readEventData(eventKey).cycle?.eventDate) !== cycle) break;
      try {
        const userIds = getGroupUserIds(group);
        const overview = await ensureGroupChannel(guild, settings, group, userIds);
        const results = await ensureGroupResultsChannel(guild, settings, group, userIds);
        const video = await ensureGroupVideoChannel(guild, settings, group);
        updateEventData(eventKey, stored => {
          const target = stored.groups?.groups?.[group.groupKey];
          if (target) Object.assign(target, { channelId: overview.id, resultsChannelId: results.id, videoChannelId: video?.id || null, roleId: group.roleId || target.roleId });
          return stored;
        });
        await refreshGroupPosts({ client, eventKey, event: readEventData(eventKey), group: { ...group, channelId: overview.id, resultsChannelId: results.id } });
        await require('./attendance-service').ensureAttendancePost(client, eventKey, group.groupKey);
        updateJson(FILES.settings, createSettingsDefault(), stored => {
          stored.channels = stored.channels || {}; stored.channels.groupChannelIds = stored.channels.groupChannelIds || {};
          stored.roles = stored.roles || {}; stored.roles.groupRoleIds = stored.roles.groupRoleIds || {};
          stored.channels.groupChannelIds[group.groupKey] = overview.id;
          if (group.roleId) stored.roles.groupRoleIds[group.groupKey] = group.roleId;
          return stored;
        });
        updateEventData(eventKey, stored => {
          const target = stored.groups?.groups?.[group.groupKey];
          if (target) target.resourceSync = { status: 'ready', lastError: null, updatedAt: new Date().toISOString() };
          return stored;
        });
        reconciled++;
      } catch (error) {
        console.error(`[group-recovery] ${eventKey}/${group.groupKey}: ${error.message}; weitere Gruppen werden fortgesetzt.`);
        updateEventData(eventKey, stored => {
          const target = stored.groups?.groups?.[group.groupKey];
          if (target) target.resourceSync = { status: 'pending', lastError: String(error.message), updatedAt: new Date().toISOString() };
          return stored;
        });
      }
    }
    if (guild.channels?.setPositions && settings.categories?.groupCategoryId) {
      const currentGroups = Object.values(readEventData(eventKey).groups?.groups || {}).sort((a, b) => String(a.groupKey).localeCompare(String(b.groupKey), 'en'));
      const channels = currentGroups.flatMap(g => [g.channelId, g.resultsChannelId, g.videoChannelId]).map(id => guild.channels.cache.get(id)).filter(c => c && c.parentId === settings.categories.groupCategoryId);
      if (channels.length) {
        const first = Math.min(...channels.map(c => c.rawPosition ?? c.position ?? 0));
        await guild.channels.setPositions(channels.map((c, i) => ({ channel: c.id, position: first + i }))).catch(error => console.warn(`[group-recovery] Kanalreihenfolge: ${error.message}`));
      }
    }
  }
  return reconciled;
}
function reconcileActiveGroupChannels(client, retryOnly = false) {
  if (!recoveryTimer) {
    recoveryTimer = setInterval(() => reconcileActiveGroupChannels(client, true).catch(error => console.warn('[group-recovery]', error.message)), 30000);
    recoveryTimer.unref?.();
  }
  if (recoveryFlight) return recoveryFlight;
  recoveryFlight = reconcileGroupResources(client, retryOnly).finally(() => { recoveryFlight = null; });
  return recoveryFlight;
}

module.exports = {
  reconcileActiveGroupChannels,
  syncTeamGroupAccess,
};
