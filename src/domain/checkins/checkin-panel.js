'use strict';

const { isNewYearsEvePause, buildNewYearsEvePayload } = require('../events/new-years-eve');

const { isChristmasCooperation, buildChristmasCooperationPayload } = require('../events/christmas-cooperation');

const { isGtaCupCancelled, GTA_CUP_CHANNEL, GTA_CUP_KEY, isGtaCup, replacesSaturdayCup } = require('../events/loco-gta-cup-config');
const { buildGtaPaymentPayload } = require('./gta-cup-payment-panel');

const { EVENT_KEYS } = require('../../app/constants');
const { FILES, readJson, updateJson } = require('../../storage');
const { createMessagesDefault, createSettingsDefault } = require('../../storage/defaults');
const { getPublicCheckinState } = require('./checkin-service');
const { buildCheckinMessagePayload } = require('./checkin-components');
const { resolveHalloweenChannel } = require('./halloween-channel');
const { getCheckinWindowState, getEventDateValue, toDateOnly } = require('./checkin-schedule');
const { SEASONAL_CUP, HALLOWEEN_EVENT_DATE, BOMBER_X_LOCO_EVENT_KEY, HALLOWEEN_EVENT_KEY, HALLOWEEN_CHECKIN_CHANNEL_ID, isBomberXLocoEvent } = require('../events/bomber-x-loco-config');
const {
  BOMBER_X_LOCO_CHECKIN_CHANNEL_ID,
  buildBomberXLocoPayload,
  buildBomberXLocoBlockerPayload,
} = require('./bomber-x-loco-checkin');

const LEGACY_BOMBER_X_LOCO_MESSAGE_ID = '1545402690828501013';

async function fetchMessage(channel, messageId) {
  if (!messageId) return null;
  return channel.messages.fetch(messageId).catch(() => null);
}

function getMessageState(messages, eventKey) {
  messages.checkins = messages.checkins || {};
  messages.checkins[eventKey] = messages.checkins[eventKey] || {
    channelId: null,
    mainMessageId: null,
    specialChannelId: null,
    specialMainMessageId: null,
    teamsListMessageIds: [],
    waitlistMessageIds: [],
    warningMessageId: null,
    summaryMessageId: null,
    createdAt: null,
    updatedAt: null,
  };
  return messages.checkins[eventKey];
}

function createEditPayload(payload) {
  return { content: null, ...payload, attachments: [] };
}

async function deleteSummaryMessageIfOpen({ channel, state, eventKey, event, settings }) {
  if (!state.summaryMessageId) return false;
  const windowState = getCheckinWindowState(eventKey, event, settings);
  if (!windowState.canJoin || !['regular', 'manual_open'].includes(windowState.phase)) return false;
  const sameChannel = !state.channelId || String(state.channelId) === String(channel.id);
  const message = sameChannel ? await fetchMessage(channel, state.summaryMessageId) : null;
  if (message) await message.delete().catch(() => null);
  updateJson(FILES.messages, createMessagesDefault(), current => {
    getMessageState(current, eventKey).summaryMessageId = null;
    return current;
  });
  return true;
}

async function upsertMessage(channel, messageId, payload) {
  let message = await fetchMessage(channel, messageId);
  if (message) await message.edit(createEditPayload(payload));
  else message = await channel.send(payload);
  return message;
}

async function removeLegacyBomberPanel(client) {
  if (Date.now() >= new Date('2026-09-26T07:00:00+02:00').getTime()) return false;
  const specialChannel = await client.channels.fetch(BOMBER_X_LOCO_CHECKIN_CHANNEL_ID).catch(() => null);
  if (!specialChannel?.send) return false;

  const legacyMessage = await fetchMessage(specialChannel, LEGACY_BOMBER_X_LOCO_MESSAGE_ID);
  if (!legacyMessage) return false;

  const messages = readJson(FILES.messages, createMessagesDefault());
  const state = getMessageState(messages, BOMBER_X_LOCO_EVENT_KEY);
  const storedMessageId = state.specialMainMessageId ? String(state.specialMainMessageId) : null;

  // Alte Sondernachricht wirklich vollständig entfernen. Falls im Speicher noch
  // eine andere alte Bomber-Nachricht referenziert ist, wird auch diese entfernt,
  // damit anschließend genau ein frisches Panel vom laufenden Bot erstellt wird.
  await legacyMessage.delete().catch(error => {
    console.error('[checkin-panel] Legacy Bomber X Loco Panel konnte nicht gelöscht werden:', error);
  });

  if (storedMessageId && storedMessageId !== LEGACY_BOMBER_X_LOCO_MESSAGE_ID) {
    const storedMessage = await fetchMessage(specialChannel, storedMessageId);
    if (storedMessage) await storedMessage.delete().catch(() => null);
  }

  updateJson(FILES.messages, createMessagesDefault(), current => {
    const currentState = getMessageState(current, BOMBER_X_LOCO_EVENT_KEY);
    currentState.specialChannelId = String(specialChannel.id);
    currentState.specialMainMessageId = null;
    currentState.updatedAt = new Date().toISOString();
    return current;
  });

  console.log('[checkin-panel] Altes Bomber X Loco Panel entfernt', {
    oldMessageId: LEGACY_BOMBER_X_LOCO_MESSAGE_ID,
    channelId: specialChannel.id,
  });
  return true;
}

async function refreshBomberXLocoPanel({ eventKey, event, client, settings, state }) {
  const specialChannelId = eventKey === HALLOWEEN_EVENT_KEY
    ? HALLOWEEN_CHECKIN_CHANNEL_ID || settings.channels?.checkinChannelIds?.[HALLOWEEN_EVENT_KEY]
    : BOMBER_X_LOCO_CHECKIN_CHANNEL_ID;
  const specialChannel = eventKey === HALLOWEEN_EVENT_KEY
    ? await resolveHalloweenChannel(client, settings)
    : await client.channels.fetch(specialChannelId).catch(() => null);
  if (!specialChannel?.send) {
    console.warn(`[checkin-panel] ${eventKey}: Bomber X Loco channel not writable`);
    return false;
  }

  // Ab hier läuft der Bomber-Check-in wie der normale Check-in:
  // eine gespeicherte Message-ID, upsert, dieselben checkin_join/checkin_leave Buttons
  // und dieselbe Check-in-Service-Logik. Nur Darstellung, Kanal und Formate sind speziell.
  const specialMessage = await upsertMessage(
    specialChannel,
    state.specialMainMessageId,
    eventKey === HALLOWEEN_EVENT_KEY && !SEASONAL_CUP.enabled
      ? { content: 'Der Bomber X Loco Christmas Cup findet nicht auf diesem Server statt. Am 19.12. läuft hier der reguläre Loco Night Cup.', embeds: [], components: [], files: [], allowedMentions: { parse: [] } }
      : buildBomberXLocoPayload(event, settings),
  );

  const normalChannelId = settings.channels?.checkinChannelIds?.[eventKey];
  if (normalChannelId && eventKey !== HALLOWEEN_EVENT_KEY) {
    const normalChannel = await client.channels.fetch(normalChannelId).catch(() => null);
    if (normalChannel?.send) {
      const blockerMessage = await upsertMessage(normalChannel, state.mainMessageId, buildBomberXLocoBlockerPayload());
      state.channelId = normalChannel.id;
      state.mainMessageId = blockerMessage.id;
    }
  }

  state.specialChannelId = specialChannel.id;
  state.specialMainMessageId = specialMessage.id;
  return true;
}

async function adoptBomberXLocoPanelMessage(message, client) {
  if (!message || String(message.channelId) !== String(BOMBER_X_LOCO_CHECKIN_CHANNEL_ID)) return false;

  const messages = readJson(FILES.messages, createMessagesDefault());
  const state = getMessageState(messages, BOMBER_X_LOCO_EVENT_KEY);
  const previousMessageId = state.specialMainMessageId;

  if (previousMessageId && String(previousMessageId) !== String(message.id)) {
    const channel = await client.channels.fetch(BOMBER_X_LOCO_CHECKIN_CHANNEL_ID).catch(() => null);
    const previousMessage = channel ? await fetchMessage(channel, previousMessageId) : null;
    if (previousMessage) await previousMessage.delete().catch(() => null);
  }

  const timestamp = new Date().toISOString();
  updateJson(FILES.messages, createMessagesDefault(), current => {
    const currentState = getMessageState(current, BOMBER_X_LOCO_EVENT_KEY);
    currentState.specialChannelId = String(message.channelId);
    currentState.specialMainMessageId = String(message.id);
    currentState.updatedAt = timestamp;
    if (!currentState.createdAt) currentState.createdAt = timestamp;
    return current;
  });

  const settings = readJson(FILES.settings, createSettingsDefault());
  const { event } = getPublicCheckinState(BOMBER_X_LOCO_EVENT_KEY);
  if (isBomberXLocoEvent(event)) {
    await message.edit(createEditPayload(buildBomberXLocoPayload(event, settings))).catch(() => null);
  }
  return true;
}

let gtaPanelRefresh = Promise.resolve();

function refreshCheckinMessage(eventKey, client) {
  if (eventKey !== GTA_CUP_KEY) return refreshCheckinMessageNow(eventKey, client);
  const refresh = gtaPanelRefresh.then(() => refreshCheckinMessageNow(eventKey, client));
  gtaPanelRefresh = refresh.catch(() => {});
  return refresh;
}

async function refreshCheckinMessageNow(eventKey, client) {
  const settings = readJson(FILES.settings, createSettingsDefault());
  const { event } = getPublicCheckinState(eventKey);
  const messages = readJson(FILES.messages, createMessagesDefault());
  const state = getMessageState(messages, eventKey);

  if (isBomberXLocoEvent(event)) {
    const refreshed = await refreshBomberXLocoPanel({ eventKey, event, client, settings, state });
    if (!refreshed) return false;
    const timestamp = new Date().toISOString();
    updateJson(FILES.messages, createMessagesDefault(), current => {
      const currentState = getMessageState(current, eventKey);
      Object.assign(currentState, state, { updatedAt: timestamp });
      if (!currentState.createdAt) currentState.createdAt = timestamp;
      return current;
    });
    console.log(`[checkin-panel] ${eventKey}: Bomber X Loco special panel refreshed`, {
      messageId: state.specialMainMessageId,
      channelId: state.specialChannelId,
    });
    return true;
  }

  const channelId = isGtaCup(event) ? GTA_CUP_CHANNEL : settings.channels?.checkinChannelIds?.[eventKey];
  if (!channelId) {
    console.warn(`[checkin-panel] ${eventKey}: no check-in channel configured`);
    return false;
  }
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel?.send) return false;

  const gtaCancelled = isGtaCup(event) && isGtaCupCancelled();
  const saturdayChannelId = settings.channels?.checkinChannelIds?.saturday;
  const payload = isNewYearsEvePause(eventKey, getEventDateValue(eventKey, event, new Date(), settings))
    ? buildNewYearsEvePayload()
    : isChristmasCooperation(eventKey, getEventDateValue(eventKey, event, new Date(), settings))
    ? buildChristmasCooperationPayload()
    : gtaCancelled
    ? {
      content: '🌴 **Der Loco GTA VI Cup am 28.11.2026 ist abgesagt.** Stattdessen findet der reguläre Loco Night Cup statt.'
        + (saturdayChannelId ? ` Zum Check-in: <#${saturdayChannelId}>.` : ''),
      embeds: [],
      components: [],
      allowedMentions: { parse: [] },
    }
    : replacesSaturdayCup(eventKey, event.cycle?.eventDate)
    ? {
      content: `🌴 Am **28.11.2026** läuft der **Loco GTA VI Cup**. Anmeldung in <#${GTA_CUP_CHANNEL}>.`,
      embeds: [],
      components: [],
      allowedMentions: { parse: [] },
    }
    : SEASONAL_CUP.enabled && eventKey === 'saturday' && event.cycle?.eventDate === HALLOWEEN_EVENT_DATE
    ? buildBomberXLocoBlockerPayload({ halloween: true, today: toDateOnly(new Date()) === HALLOWEEN_EVENT_DATE, channelId: HALLOWEEN_CHECKIN_CHANNEL_ID || settings.channels?.checkinChannelIds?.[HALLOWEEN_EVENT_KEY] })
    : buildCheckinMessagePayload(eventKey, event, settings);
  await deleteSummaryMessageIfOpen({ channel, state, eventKey, event, settings });
  const hasStaleChannelRef = state.channelId && String(state.channelId) !== String(channel.id);
  const message = await upsertMessage(channel, hasStaleChannelRef ? null : state.mainMessageId, payload);

  const timestamp = new Date().toISOString();
  updateJson(FILES.messages, createMessagesDefault(), current => {
    const currentState = getMessageState(current, eventKey);
    currentState.channelId = channel.id;
    currentState.mainMessageId = message.id;
    currentState.updatedAt = timestamp;
    if (!currentState.createdAt) currentState.createdAt = timestamp;
    return current;
  });

  if (isGtaCup(event)) {
    const paymentPayload = gtaCancelled
      ? { content: 'Die Zahlungsfreigabe ist geschlossen. Bitte überweist keine Teilnahmegebühr mehr.', embeds: [], components: [] }
      : buildGtaPaymentPayload(event, settings);
    const paymentMessage = await upsertMessage(channel, state.paymentMessageId, paymentPayload);
    updateJson(FILES.messages, createMessagesDefault(), current => {
      getMessageState(current, eventKey).paymentMessageId = paymentMessage.id;
      return current;
    });
  }
  return true;
}

async function refreshCheckinMessages(eventKeys, client) {
  const uniqueKeys = [...new Set(eventKeys || [])].filter(eventKey => EVENT_KEYS.includes(eventKey));
  let refreshed = 0;
  for (const eventKey of uniqueKeys) if (await refreshCheckinMessage(eventKey, client)) refreshed += 1;
  console.log(`[checkin-panel] refreshed ${refreshed}/${uniqueKeys.length} check-in panels`);
  return refreshed;
}

async function ensureAllCheckinMessages(client) {
  // Einmalige Migration der kaputten alten Bomber-Nachricht. Entscheidend ist die
  // tatsächliche Discord-Message-ID, nicht was gerade in messages.json gespeichert ist.
  await removeLegacyBomberPanel(client);
  await refreshCheckinMessages(EVENT_KEYS, client);
}

module.exports = {
  adoptBomberXLocoPanelMessage,
  ensureAllCheckinMessages,
  refreshCheckinMessage,
  refreshCheckinMessages,
};
