'use strict';
const { FILES, readJson } = require('../../storage');
const { createSettingsDefault } = require('../../storage/defaults');
const { listVisibleTeams } = require('../teams/team-service');
const { buildDashboardDemo } = require('../groups/group-dashboard-demo');
const { buildGroupDashboardModel } = require('../groups/group-dashboard-model');
const pending = new Set();
async function handleGroupDashboardTestInteraction(interaction, client) {
  const selected = interaction.isStringSelectMenu?.() && interaction.customId === 'admin_panel_action_select' ? interaction.values?.[0] : interaction.customId;
  if (selected !== 'admin_group_dashboard_test') return false;
  let key;
  try {
    const settings = readJson(FILES.settings, createSettingsDefault());
    const roles = [...(settings.roles?.adminRoleIds || []), ...(settings.roles?.cupLeadRoleIds || []), ...(settings.permissions?.adminRoleIds || []), ...(settings.permissions?.cupLeadRoleIds || [])];
    const member = await interaction.guild?.members.fetch(interaction.user.id).catch(() => null);
    if (!member || !roles.filter(Boolean).some(id => member.roles.cache.has(String(id)))) throw new Error('Nur Admins und Cup-Leads dürfen den Grafiktest nutzen.');
    await interaction.deferReply({ flags: 64 });
    const lockKey = `${interaction.guild.id}:${interaction.user.id}`;
    if (pending.has(lockKey)) throw new Error('Dein Grafiktest läuft bereits.');
    key = lockKey; pending.add(key);
    const channel = await client.channels.fetch('1525035287971889173');
    if (!channel?.send) throw new Error('Testkanal wurde nicht gefunden.');
    const files = [];
    for (const [size, state] of [[32, 'open'], [32, 'live'], [24, 'own_group_finished'], [24, 'finished'], [36, 'finished'], [64, 'finished']]) {
      const demo = buildDashboardDemo(size, state, listVisibleTeams());
      const model = buildGroupDashboardModel(demo.event, 'A', demo.teams);
      const image = await require('../../../utils/group-dashboard-renderer').renderGroupDashboard({ model, demo: true });
      files.push({ attachment: image.buffer, name: `TEST-gruppenzentrale-${size}-${state}.jpg` });
    }
    await channel.send({ content: '🧪 **GRUPPENZENTRALE · GRAFIKTEST MIT BEISPIELDATEN**\nSechs Ansichten: offen, laufend, eigene Gruppe abgeschlossen, endgültige Qualifikation sowie 36er- und 64er-Format. Keine echten Cup-Ergebnisse oder Wertungen.', files, allowedMentions: { parse: [] } });
    await interaction.editReply({ content: '✅ Sechs befüllte Gruppenzentralen wurden im Testkanal gepostet. Der laufende Cup wurde nicht verändert.', components: [], embeds: [] });
  } catch (error) {
    const payload = { content: `❌ ${error.message}`, components: [], embeds: [], allowedMentions: { parse: [] } };
    if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => null);
    else await interaction.reply({ ...payload, flags: 64 }).catch(() => null);
  } finally { if (key) pending.delete(key); }
  return true;
}
module.exports = { handleGroupDashboardTestInteraction };
