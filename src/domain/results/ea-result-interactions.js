'use strict';

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { readEventData, updateEventData } = require('../events/event-repository');
const { findTeamById } = require('../teams/team-service');
const service = require('./ea-result-service');
const row = (...buttons) => new ActionRowBuilder().addComponents(...buttons);
const button = (action, eventKey, token, label, style = ButtonStyle.Secondary) => new ButtonBuilder()
  .setCustomId(`ear_${action}:${eventKey}:${token}`).setLabel(label).setStyle(style);
const label = p => p?.displayName || findTeamById(p?.teamId)?.clubName || 'Team';
const matchLabel = m => `${label(m.home)} gegen ${label(m.away)}`;
const contacts = p => {
  const t = findTeamById(p.teamId);
  return [t?.manager?.userId, ...(t?.coManagers || []).map(c => c.userId)].filter(Boolean).map(String);
};
function context(eventKey, token, userId) { return service.sessionContext(readEventData(eventKey), token, userId); }
function dayOptions(matches) {
  return [...new Set(matches.map(m => Number(m.matchday || m.release?.slot || 1)))].sort((a, b) => a - b)
    .map(day => ({ label: `Spieltag ${day}`, value: String(day) }));
}
async function open(interaction, eventKey, phase, phaseKey) {
  const matches = service.selectable(readEventData(eventKey), phase, phaseKey, interaction.user.id);
  if (!matches.length) {
    await interaction.reply({ content: '🐺 Für dein Team gibt es hier noch keine feststehende Begegnung.', flags: 64 });
    return true;
  }
  await interaction.reply({ content: '📡 **EA-Ergebnis abrufen**\nWähle deinen Spieltag. Auch eine automatische 0:0-Wertung bleibt zur nachträglichen Meldung auswählbar.',
    components: [row(new StringSelectMenuBuilder().setCustomId(`ear_day:${eventKey}:${phase}:${phaseKey}`)
      .setPlaceholder('Spieltag auswählen').addOptions(dayOptions(matches).slice(0, 25)))], flags: 64 });
  return true;
}
async function selectDay(interaction, eventKey, phase, phaseKey) {
  const matches = service.selectable(readEventData(eventKey), phase, phaseKey, interaction.user.id)
    .filter(m => Number(m.matchday || m.release?.slot || 1) === Number(interaction.values?.[0]));
  if (!matches.length) throw new Error('Diese Begegnung ist nicht mehr verfügbar. Bitte neu auswählen.');
  await interaction.update({ content: `🐺 **Spieltag ${interaction.values[0]}** · Wähle deine Begegnung.`,
    components: [row(new StringSelectMenuBuilder().setCustomId(`ear_match:${eventKey}:${phase}:${phaseKey}`)
      .setPlaceholder('Begegnung auswählen').addOptions(matches.slice(0, 25).map(m => ({
        label: matchLabel(m).slice(0, 100), value: String(m.id), description: m.result
          ? `${m.result.homeGoals}:${m.result.awayGoals} · ${String(m.result.source).endsWith('_0_0') ? 'Automatische Wertung' : 'Bereits bestätigt'}`
          : m.eaResultProposal?.status === 'pending' ? 'Gegnerbestätigung steht aus' : m.release?.releasedAt ? 'Ergebnis offen' : 'Noch nicht freigegeben',
      }))))] });
  return true;
}
function methodRows(eventKey, token) {
  return [row(button('fetch', eventKey, token, '📡 Von EA abrufen', ButtonStyle.Primary), button('manual', eventKey, token, '✍️ Manuell melden'))];
}
async function selectMatch(interaction, eventKey, phase, phaseKey) {
  const token = service.createSession(eventKey, phase, phaseKey, interaction.values?.[0], interaction.user.id);
  return fetchResult(interaction, eventKey, token);
}
async function fetchResult(interaction, eventKey, token) {
  await interaction.deferUpdate();
  let found;
  try { found = await service.lookup(eventKey, token, interaction.user.id); }
  catch (error) {
    await interaction.editReply({ content: `📡 **Abruf gerade nicht möglich**\n${error.message}\nEs wurde kein Ergebnis verändert.`, components: methodRows(eventKey, token) });
    return true;
  }
  const { match } = context(eventKey, token, interaction.user.id);
  await interaction.editReply(found ? {
    content: `📡 **EA-Spielbericht gefunden**\n**${label(match.home)} ${found.homeGoals}:${found.awayGoals} ${label(match.away)}**\nEA-Spielzeit: <t:${Math.floor(Date.parse(found.eaReferenceAt) / 1000)}:f>\n\nStimmt das Ergebnis? Übernimm es und lass es vom Gegner bestätigen.\nWeicht der EA-Bericht vom gespielten Ergebnis ab, zum Beispiel nach einem Spielabbruch, wähle „Stimmt nicht · manuell melden“.`,
    components: [row(button('adopt', eventKey, token, '✅ Ergebnis übernehmen', ButtonStyle.Success), button('manual', eventKey, token, '✍️ Stimmt nicht · manuell melden'))],
  } : {
    content: `📡 **EA braucht noch einen Moment**\nFür **${matchLabel(match)}** wurde noch kein passender Spielbericht gefunden. Nach Abpfiff kann die Bereitstellung etwas dauern.\n\nVersuch es gleich nochmal oder melde das Ergebnis manuell. Es wurde kein Ergebnis verändert.`,
    components: [row(button('fetch', eventKey, token, '🔄 Erneut abrufen', ButtonStyle.Primary), button('manual', eventKey, token, '✍️ Manuell melden'))],
  });
  return true;
}
async function manual(interaction, eventKey, token) {
  const { match, session } = context(eventKey, token, interaction.user.id);
  if (!session.manualAllowed && !session.candidate) throw new Error('Bitte rufe zuerst das EA-Ergebnis ab. Danach kannst du ein fehlendes oder abweichendes Ergebnis manuell melden.');
  await interaction.showModal(new ModalBuilder().setCustomId(`ear_score:${eventKey}:${token}`).setTitle('Ergebnis manuell melden')
    .addComponents(...['home', 'away'].map(side => row(new TextInputBuilder().setCustomId(`${side}_goals`)
      .setLabel(`${label(match[side])} · Tore`.slice(0, 45)).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(2)))));
  return true;
}
async function submit(interaction, eventKey, token, client, manualScore = null) {
  await interaction.deferReply({ flags: 64 });
  const { match, proposal } = service.propose(eventKey, token, interaction.user.id, manualScore);
  const opponent = [match.home, match.away].find(p => (p.participantKey || `team:${p.teamId}`) !== proposal.participantKey);
  const ids = [...new Set(contacts(opponent))];
  const confirmationDeadlineAt = new Date(Date.now() + 3 * 60 * 1000).toISOString();
  const message = await interaction.channel.send({
    content: [`🐺 **Abgepfiffen. Jetzt seid ihr dran!**`,
      `**${label(match.home)} ${proposal.homeGoals}:${proposal.awayGoals} ${label(match.away)}** · Spieltag ${match.matchday || match.release?.slot || 1}`,
      proposal.source === 'ea' ? '📡 Ergebnis aus dem EA-Spielbericht übernommen.' : '✍️ Ergebnis vom gegnerischen Manager gemeldet.',
      ids.map(id => `<@${id}>`).join(' '), `Ihr habt **3 Minuten** zum Bestätigen oder Beanstanden. Ohne Rückmeldung wird das Ergebnis automatisch übernommen: <t:${Math.floor(Date.parse(confirmationDeadlineAt) / 1000)}:R>. Bis dahin bleibt die bisherige Wertung bestehen.`].join('\n'),
    components: [row(button('confirm', eventKey, token, '✅ Ergebnis bestätigen', ButtonStyle.Success), button('reject', eventKey, token, '🚩 Ergebnis beanstanden', ButtonStyle.Danger))],
    allowedMentions: { users: ids, parse: [] },
  }).catch(async error => {
    updateEventData(eventKey, event => {
      const { match: current } = service.sessionContext(event, token, interaction.user.id);
      if (current.eaResultProposal?.token === token) current.eaResultProposal.status = 'delivery_failed';
      return event;
    });
    throw error;
  });
  updateEventData(eventKey, event => {
    const { match: current } = service.sessionContext(event, token, interaction.user.id);
    if (current.eaResultProposal?.token === token) Object.assign(current.eaResultProposal, { channelId: interaction.channelId, messageId: message.id, confirmationDeadlineAt });
    return event;
  });
  await interaction.editReply({ content: '📡 Ergebnis gemeldet. Der Gegner hat 3 Minuten zum Bestätigen oder Beanstanden. Ohne Rückmeldung wird es automatisch übernommen.' });
  return true;
}
async function decide(interaction, eventKey, token, client, accept) {
  await interaction.deferReply({ flags: 64 });
  const outcome = service.decide(eventKey, token, interaction.user.id, accept);
  const { match, session } = outcome;
  const ids = [...new Set([match.home, match.away].flatMap(contacts))];
  await interaction.message.edit({
    content: accept ? `✅ **Ergebnis sitzt!**\n**${label(match.home)} ${match.result.homeGoals}:${match.result.awayGoals} ${label(match.away)}** · Spieltag ${match.matchday || match.release?.slot || 1}\n${match.eaResultProposal.source === 'ea' ? 'Von EA abgerufen' : 'Manuell gemeldet'} und durch die Gegenseite bestätigt.\n${ids.map(id => `<@${id}>`).join(' ')}`
      : `🚩 **Ergebnis wird geprüft**\n**${matchLabel(match)}**\nDie Gegenseite hat die Meldung beanstandet. Die bisherige Wertung bleibt bestehen. Bitte klärt die Abweichung und meldet neu oder zieht einen Admin dazu.`,
    components: [], allowedMentions: { users: accept ? ids : [], parse: [] },
  }).catch(error => console.warn('[ea-results] Statusnachricht konnte nicht aktualisiert werden:', error.message));
  await interaction.editReply({ content: accept ? '✅ Ergebnis bestätigt. Die Anzeigen und Statistiken werden aktualisiert.' : '🚩 Meldung beanstandet. Das Ergebnis wurde nicht übernommen.' }).catch(() => null);
  if (accept) {
    if (session.phase === 'knockout') {
      const { finalizeConfirmedKnockoutResult } = require('../knockout/knockout-interactions');
      await finalizeConfirmedKnockoutResult(client, eventKey, outcome);
    } else {
      const { finalizeConfirmedGroupResult } = require('../groups/group-interactions');
      await finalizeConfirmedGroupResult(client, eventKey, session.phaseKey, outcome);
    }
  }
  return true;
}
async function handleInteraction(interaction, client) {
  const parts = String(interaction.customId || '').split(':');
  const [action, eventKey, token, phaseKey] = parts;
  if (interaction.isButton?.() && ['group_result_open', 'ko_result_open'].includes(action)) {
    // Preserve the existing isolated admin test panel.
    if (String(eventKey).startsWith('league_test_')) return false;
    return open(interaction, eventKey, action === 'ko_result_open' ? 'knockout' : 'group', token);
  }
  if (!action.startsWith('ear_')) return false;
  if (interaction.isStringSelectMenu?.()) {
    if (action === 'ear_day') return selectDay(interaction, eventKey, token, phaseKey);
    if (action === 'ear_match') return selectMatch(interaction, eventKey, token, phaseKey);
  }
  if (interaction.isButton?.()) {
    if (action === 'ear_fetch') return fetchResult(interaction, eventKey, token);
    if (action === 'ear_manual') return manual(interaction, eventKey, token);
    if (action === 'ear_adopt') return submit(interaction, eventKey, token, client);
    if (['ear_confirm', 'ear_reject'].includes(action)) return decide(interaction, eventKey, token, client, action === 'ear_confirm');
  }
  if (interaction.isModalSubmit?.() && action === 'ear_score') return submit(interaction, eventKey, token, client, {
    homeGoals: interaction.fields.getTextInputValue('home_goals'), awayGoals: interaction.fields.getTextInputValue('away_goals'),
  });
  return false;
}
module.exports = { handleInteraction, open };
