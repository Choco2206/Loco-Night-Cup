'use strict';
const { FILES, readJson } = require('../../storage');
const { createSettingsDefault } = require('../../storage/defaults');
const { readEventData } = require('../events/event-repository');
const { listVisibleTeams } = require('../teams/team-service');
const { buildCupStatistics } = require('../statistics/cup-statistics');
const { buildStatisticsDemo } = require('../statistics/cup-statistics-demo');
const TEST_CHANNEL_ID = '1525035287971889173';
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const DAY_LABELS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const pending = new Set();
function action(interaction) {
  return interaction.isStringSelectMenu?.() && interaction.customId === 'admin_panel_action_select' ? interaction.values?.[0] : interaction.customId;
}
async function requireAdmin(interaction) {
  const settings = readJson(FILES.settings, createSettingsDefault());
  const roles = [...(settings.roles?.adminRoleIds || []), ...(settings.roles?.cupLeadRoleIds || []), ...(settings.permissions?.adminRoleIds || []), ...(settings.permissions?.cupLeadRoleIds || [])];
  const member = await interaction.guild?.members.fetch(interaction.user.id).catch(() => null);
  if (!member || !roles.filter(Boolean).some(id => member.roles.cache.has(String(id)))) throw new Error('Nur Admins und Cup-Leads dürfen den Statistiktest verwenden.');
}
async function handleCupStatisticsTestInteraction(interaction, client) {
  const selected = action(interaction);
  if (!['admin_cup_statistics_test', 'admin_cup_stats_demo', 'admin_cup_stats_real'].includes(selected)) return false;
  const lock = `${interaction.guild?.id}:${interaction.user?.id}`;
  let locked = false;
  try {
    await requireAdmin(interaction);
    await interaction.deferReply({ flags: 64 });
    if (selected === 'admin_cup_statistics_test') {
      const options = DAYS.map(key => {
        const event = readEventData(key);
        return { label: `${event.cycle?.eventDate || 'Kein Cup'} · ${DAY_LABELS[DAYS.indexOf(key)]}`, value: key, description: `${event.ceremony?.teamOfTheTournament?.performances?.length || 0} gespeicherte Spieler-Spielwerte` };
      });
      await interaction.editReply({ content: '📊 **Cup-Statistiken testen**\nAlle acht Grafiken werden ausschließlich im Testkanal gepostet. Testdaten verändern keine Ergebnisse, TOTT-Wertungen oder Cup-Nummern.\nWähle Beispieldaten oder einen Cup mit bereits gespeicherten EA-Daten.',
        components: [{ type: 1, components: [{ type: 2, style: 1, custom_id: 'admin_cup_stats_demo', label: 'Mit Beispieldaten testen', emoji: { name: '🧪' } }] },
          { type: 1, components: [{ type: 3, custom_id: 'admin_cup_stats_real', placeholder: 'Mit gespeicherten Cup-Daten testen', options, min_values: 1, max_values: 1 }] }], allowedMentions: { parse: [] } });
      return true;
    }
    if (pending.has(lock)) throw new Error('Dein Statistiktest läuft bereits.');
    pending.add(lock); locked = true;
    let snapshot;
    if (selected === 'admin_cup_stats_demo') {
      const demo = buildStatisticsDemo(listVisibleTeams()); snapshot = buildCupStatistics(demo.event, demo.teams, { demo: true });
    } else {
      const eventKey = interaction.values?.[0];
      if (!DAYS.includes(eventKey)) throw new Error('Ungültiger Cup.');
      snapshot = buildCupStatistics(readEventData(eventKey), listVisibleTeams());
      snapshot.preview = true;
      if (!snapshot.coverage.playerRows) throw new Error('Für diesen Cup sind noch keine passenden EA-Spielerwerte gespeichert. Nutze bis dahin den Test mit Beispieldaten.');
    }
    const channel = await client.channels.fetch(TEST_CHANNEL_ID);
    if (!channel?.send) throw new Error('Testkanal wurde nicht gefunden.');
    const { KEYS, renderCupStatistics } = require('../../../utils/cup-statistics-renderer');
    const files = [];
    for (const key of KEYS) { const image = await renderCupStatistics({ snapshot, key }); files.push({ attachment: image.buffer, name: image.fileName }); }
    await channel.send({ content: snapshot.demo ? '🧪 **GRAFIKTEST · BEISPIELDATEN**\nVereinswappen aus den Registrierungen, Spieler und Zahlen sind Testdaten. Kein offizielles Cup-Ergebnis.'
      : `🧪 **VORSCHAU · GESPEICHERTE CUP-DATEN · ${snapshot.eventDate}**\nZwischenstand mit EA-Spielerwerten beider Teams für ${snapshot.coverage.completeMatches}/${snapshot.coverage.playedMatches} gespielte Begegnungen. Keine offizielle Veröffentlichung.`,
      files, allowedMentions: { parse: [] } });
    await interaction.editReply({ content: `✅ Alle acht befüllten Grafiken wurden in <#${TEST_CHANNEL_ID}> gepostet. Ergebnisse und Wertungen bleiben unverändert.`, components: [], embeds: [] });
  } catch (error) {
    const payload = { content: `❌ ${error.message}`, components: [], embeds: [], allowedMentions: { parse: [] } };
    if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => null);
    else await interaction.reply({ ...payload, flags: 64 }).catch(() => null);
  } finally { if (locked) pending.delete(lock); }
  return true;
}
module.exports = { handleCupStatisticsTestInteraction };
