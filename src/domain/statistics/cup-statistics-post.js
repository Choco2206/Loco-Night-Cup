'use strict';
const { createHash } = require('node:crypto');
const { EVENT_KEYS } = require('../../app/constants');
const { readEventData, updateEventData } = require('../events/event-repository');
const { listVisibleTeams } = require('../teams/team-service');
const { buildCupStatistics } = require('./cup-statistics');
const config = require('../../../config/cup-statistics-layout.json');
const active = new Map();
const NORMAL_EVENTS = EVENT_KEYS.filter(key => ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].includes(key));
let scanTimer = null;
const cycleOf = event => String(event.cycle?.cycleKey || event.cycle?.eventDate || '');
const renderer = () => require('../../../utils/cup-statistics-renderer');
function eligible(eventKey, event) {
  return NORMAL_EVENTS.includes(eventKey) && config.status === 'enabled'
    && String(event.cycle?.eventDate || '') >= config.enabledFromEventDate
    && event.knockout?.status === 'completed' && Boolean(event.ceremony?.teamOfTheTournament?.postedAt);
}
function assertCycle(eventKey, cycle) {
  if (cycleOf(readEventData(eventKey)) !== cycle) throw new Error('Der Cup wurde inzwischen zurückgesetzt.');
}
function saveState(eventKey, cycle, values) {
  updateEventData(eventKey, event => {
    if (cycleOf(event) !== cycle) throw new Error('Statistik gehört zu einem früheren Cup.');
    event.ceremony = event.ceremony || {};
    event.ceremony.cupStatistics = { ...(event.ceremony.cupStatistics || {}), ...values };
    return event;
  });
}
async function publishCupStatistics({ client, eventKey }) {
  const event = readEventData(eventKey), cycle = cycleOf(event);
  if (!eligible(eventKey, event)) return { posted: false, reason: 'not_ready' };
  if (event.ceremony?.cupStatistics?.postedAt) return { posted: false, reason: 'already_posted' };
  const lockKey = `${eventKey}:${cycle}`;
  if (active.has(lockKey)) return active.get(lockKey);
  const run = (async () => {
    try {
      const state = readEventData(eventKey).ceremony?.cupStatistics || {};
      const snapshot = state.snapshot || buildCupStatistics(event, listVisibleTeams());
      if (!snapshot.cupNumber) throw new Error('Die Cup-Nummer des veröffentlichten TOTT fehlt.');
      saveState(eventKey, cycle, { status: 'posting', snapshot, channelId: config.channelId, lastError: null });
      const channel = await client.channels.fetch(config.channelId);
      if (!channel?.send) throw new Error('Statistikkanal wurde nicht gefunden oder ist nicht beschreibbar.');
      const messageIds = { ...(state.messageIds || {}) };
      const { KEYS, TITLES, renderCupStatistics } = renderer();
      const recent = channel.messages?.fetch ? await channel.messages.fetch({ limit: 100 }).catch(() => null) : null;
      for (const key of KEYS) {
        assertCycle(eventKey, cycle);
        if (messageIds[key]) continue;
        const nonce = createHash('sha256').update(`cup-statistics:${eventKey}:${cycle}:${key}`).digest('hex').slice(0, 24);
        const marker = `||lnc-stat:${nonce}||`;
        const recovered = recent && [...recent.values()].find(m => m.author?.id === client.user?.id && m.content?.includes(marker));
        if (recovered) messageIds[key] = recovered.id;
        else {
          const image = await renderCupStatistics({ snapshot, key });
          assertCycle(eventKey, cycle);
          const sent = await channel.send({
            content: `🐺 **LOCO NIGHT CUP #${snapshot.cupNumber} · ${snapshot.eventDate}**\n**${TITLES[key]}** · EA-Spielerwerte beider Teams: ${snapshot.coverage.completeMatches}/${snapshot.coverage.playedMatches} gespielte Begegnungen.\n${marker}`,
            files: [{ attachment: image.buffer, name: image.fileName }], allowedMentions: { parse: [] }, nonce, enforceNonce: true,
          });
          messageIds[key] = sent.id;
        }
        saveState(eventKey, cycle, { messageIds: { ...messageIds } });
      }
      saveState(eventKey, cycle, { status: 'posted', postedAt: new Date().toISOString(), lastError: null, retryAt: null });
      console.info(`[cup-statistics] ${eventKey}: acht Grafiken für Cup #${snapshot.cupNumber} veröffentlicht.`);
      return { posted: true, channelId: channel.id, messageIds };
    } catch (error) {
      if (cycleOf(readEventData(eventKey)) === cycle) saveState(eventKey, cycle, { status: 'failed', lastError: String(error.message), retryAt: new Date(Date.now() + 120000).toISOString() });
      throw error;
    }
  })();
  active.set(lockKey, run);
  try { return await run; } finally { active.delete(lockKey); }
}
function initCupStatistics(client) {
  if (scanTimer) return;
  const scan = async () => {
    for (const eventKey of NORMAL_EVENTS) {
      try {
        const event = readEventData(eventKey), state = event.ceremony?.cupStatistics;
        if (eligible(eventKey, event) && !state?.postedAt && (!state?.retryAt || Date.parse(state.retryAt) <= Date.now())) {
          await publishCupStatistics({ client, eventKey });
        }
      } catch (error) { console.warn(`[cup-statistics] ${eventKey}: ${error.message}`); }
    }
  };
  scanTimer = setInterval(() => { scan().catch(error => console.warn('[cup-statistics]', error.message)); }, 120000);
  scanTimer.unref?.();
  scan().catch(error => console.warn('[cup-statistics]', error.message));
}
module.exports = { publishCupStatistics, initCupStatistics, eligible };
