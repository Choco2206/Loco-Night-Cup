'use strict';

const { escapeMarkdown } = require('discord.js');

const { SEASONAL_CUP, SEASONAL_CUP_NAME, SEASONAL_CUP_ICON, SEASONAL_CUP_DISPLAY_DATE } = require('../events/bomber-x-loco-config');

const { EVENT_KEYS } = require('../../app/constants');
const { FILES, readJson } = require('../../storage');
const { createSettingsDefault } = require('../../storage/defaults');
const { checkInTeam, withdrawTeam } = require('./checkin-service');
const { handleInteraction: handleBomberManualDrawInteraction } = require('./bomber-x-loco-manual-draw');
const {
  refreshCheckinMessage,
  refreshCheckinMessages,
} = require('./checkin-panel');
const { BOMBER_X_LOCO_CHECKIN_CHANNEL_ID, BOMBER_X_LOCO_EVENT_KEY, HALLOWEEN_EVENT_KEY, HALLOWEEN_CHECKIN_CHANNEL_ID, isBomberXLocoEvent } = require('../events/bomber-x-loco-config');

const { postCheckinActivityLog } = require('./checkin-activity-log');

const EPHEMERAL = 64;

function parseCheckinButton(customId) {
  if (!customId || typeof customId !== 'string') return null;

  if (customId === 'bomber_x_loco_prejoin') {
    return { action: 'checkin_join', eventKey: BOMBER_X_LOCO_EVENT_KEY };
  }
  if (customId === 'bomber_x_loco_preleave') {
    return { action: 'checkin_leave', eventKey: BOMBER_X_LOCO_EVENT_KEY };
  }

  const [action, eventKey] = customId.split(':');
  if (!['checkin_join', 'checkin_leave'].includes(action)) return null;
  if (!EVENT_KEYS.includes(eventKey)) return null;
  return { action, eventKey };
}

async function handleJoin(interaction, client, eventKey) {
  await interaction.deferReply({ flags: EPHEMERAL });
  const result = checkInTeam({ eventKey, userId: interaction.user.id });
  await postCheckinActivityLog(client, { action: 'join', eventKey, result, user: interaction.user });
  await refreshCheckinMessage(eventKey, client);
  if (result.pendingPayment) {
    const teamName = escapeMarkdown(result.team.clubName);
    const paymentDetails = {
      content: [
        '🌴 Danke, dass du dich für den **Loco GTA VI Cup** angemeldet hast!',
        '',
        '**Teilnahmegebühr:** 5 € pro Team',
        '**Zahlung:** ausschließlich per PayPal über „Freunde und Familie“',
        '**PayPal-Adresse: loco.nightcup@gmx.de**',
        '',
        `**Verwendungszweck:** Teilnahmegebühr Loco GTA 6 Cup - ${teamName}`,
        '',
        'Bitte gib den Verwendungszweck inklusive Teamnamen vollständig an. Dein Team steht auf der Freigabeliste. Die Zahlung muss eindeutig eurem Team zugeordnet werden können.',
        '',
        '❗ **Euer Startplatz ist erst sicher, wenn die Turnierleitung eure Zahlung bestätigt hat und ihr in der Teilnehmerliste auf einem Startplatz steht.** Die Plätze werden nach Zahlungseingang vergeben. Teams, deren Zahlung früher eingeht, haben Vorrang. Die Anmeldung allein reserviert keinen Platz.',
      ].join('\n'),
      allowedMentions: { parse: [] },
    };
    const reply = interaction.editReply(paymentDetails);
    if (result.changed) {
      await Promise.all([
        reply,
        interaction.user.send(paymentDetails).catch(error => {
          if (error.code !== 50007) console.error('[gta-cup] Zahlungsinfos per DM fehlgeschlagen:', error);
        }),
      ]);
    } else {
      await reply;
    }
    return true;
  }
  if (result.alreadyCheckedIn) {
    await interaction.editReply('Dein Team ist für dieses Event bereits eingecheckt. Es wurde kein Duplikat erzeugt.');
    return true;
  }
  const waitlist = (result.event.checkin?.waitlistTeamIds || []).map(String);
  const waitlistPosition = waitlist.indexOf(String(result.team.id));
  if (isBomberXLocoEvent(result.event) && waitlistPosition >= 0) {
    await interaction.editReply(`✅ ${result.team.clubName} wurde auf Wartelistenplatz ${waitlistPosition + 1} eingetragen und rückt bei einer Abmeldung automatisch nach.`);
    return true;
  }
  await interaction.editReply(`${result.team.clubName} wurde eingecheckt.`);
  return true;
}

async function handleLeave(interaction, client, eventKey) {
  await interaction.deferReply({ flags: EPHEMERAL });
  const result = withdrawTeam({ eventKey, userId: interaction.user.id });
  await postCheckinActivityLog(client, { action: 'leave', eventKey, result, user: interaction.user });
  if (!result.wasCheckedIn) {
    await refreshCheckinMessage(eventKey, client);
    await interaction.editReply('Dein Team war für dieses Event nicht eingecheckt.');
    return true;
  }
  if (result.lateWithdrawal) {
    await refreshCheckinMessages(result.affectedEventKeys, client);
    await interaction.editReply('Abmeldung nach Deadline: Es wurde eine 7-Tage-Sperre erstellt und das Team aus allen Check-ins entfernt.');
    return true;
  }
  await refreshCheckinMessage(eventKey, client);
  await interaction.editReply(`${result.team.clubName} wurde vom Event abgemeldet.`);
  return true;
}

async function handleInteraction(interaction, client) {
  if (await require('./gta-cup-payment-panel').handleGtaPaymentInteraction(interaction, client)) return true;
  if (await require('./halloween-replacement-interactions').handleInteraction(interaction, client)) return true;
  if (await handleBomberManualDrawInteraction(interaction, client)) return true;
  if (!interaction.isButton()) return false;

  if (interaction.customId === `bomber_x_loco_redirect:${BOMBER_X_LOCO_EVENT_KEY}`) {
    await interaction.reply({
      content: [
        '💣🐺 **Für diesen Freitag findet kein regulärer Loco Night Cup statt.**',
        '',
        'Am **25.09.2026** läuft stattdessen der **Bomber X Loco Cup**.',
        `Wenn ihr teilnehmen wollt, meldet euch hier an: <#${BOMBER_X_LOCO_CHECKIN_CHANNEL_ID}>`,
      ].join('\n'),
      flags: EPHEMERAL,
    });
    return true;
  }

  if (!SEASONAL_CUP.enabled && (interaction.customId === `bomber_x_loco_redirect:${HALLOWEEN_EVENT_KEY}` || parseCheckinButton(interaction.customId)?.eventKey === HALLOWEEN_EVENT_KEY)) {
    await interaction.reply({ content: 'Der Christmas Cup findet nicht auf diesem Server statt. Bitte nutzt den regulären Samstag-Check-in.', flags: EPHEMERAL });
    return true;
  }
  if (interaction.customId === `bomber_x_loco_redirect:${HALLOWEEN_EVENT_KEY}`) {
    const settings = readJson(FILES.settings, createSettingsDefault());
    const channelId = HALLOWEEN_CHECKIN_CHANNEL_ID || settings.channels?.checkinChannelIds?.[HALLOWEEN_EVENT_KEY];
    await interaction.reply({ content: `💣🐺${SEASONAL_CUP_ICON} Am **${SEASONAL_CUP_DISPLAY_DATE}** läuft der **${SEASONAL_CUP_NAME}**. Anmeldung im <#${channelId}>.`, flags: EPHEMERAL });
    return true;
  }

  const parsed = parseCheckinButton(interaction.customId);
  if (!parsed) return false;

  try {
    if (parsed.action === 'checkin_join') return await handleJoin(interaction, client, parsed.eventKey);
    if (parsed.action === 'checkin_leave') return await handleLeave(interaction, client, parsed.eventKey);
    return false;
  } catch (error) {
    console.error('[checkin] Interaction fehlgeschlagen', {
      customId: interaction.customId,
      eventKey: parsed.eventKey,
      userId: interaction.user?.id,
      channelId: interaction.channelId || interaction.message?.channelId,
      messageId: interaction.message?.id,
      error: error?.stack || error,
    });

    const message = error?.message || 'Check-in konnte nicht verarbeitet werden.';
    if (interaction.deferred || interaction.replied) await interaction.editReply(message).catch(() => {});
    else await interaction.reply({ content: message, flags: EPHEMERAL }).catch(() => {});
    return true;
  }
}

module.exports = { handleInteraction, parseCheckinButton };
