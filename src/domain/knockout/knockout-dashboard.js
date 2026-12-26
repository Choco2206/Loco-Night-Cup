'use strict';
const { createHash } = require('node:crypto');
const { listVisibleTeams } = require('../teams/team-service');
const cache = new Map();
async function buildKnockoutDashboardPayload(event, roundKey, round) {
  // Seasonal partner cups retain their own artwork and publication flow.
  if (event.meta?.eventMode === 'bomber_x_loco') return null;
  const matches = round.matches || [];
  const ids = new Set(matches.flatMap(m => [m.home?.teamId, m.away?.teamId]).filter(Boolean));
  const teams = listVisibleTeams().filter(t => ids.has(t.id));
  const model = { event: { cycle: event.cycle }, roundKey, matches, teams };
  const key = createHash('sha256').update(JSON.stringify(model)).digest('hex');
  if (!cache.has(key)) {
    const promise = require('../../../utils/knockout-dashboard-renderer').renderKnockoutDashboard(model).catch(error => { cache.delete(key); throw error; });
    cache.set(key,promise); while(cache.size>24)cache.delete(cache.keys().next().value);
  }
  const image = await cache.get(key);
  const payload = { content:null, embeds:[], attachments:[], files:[{attachment:image.buffer,name:image.fileName}], allowedMentions:{parse:[]} };
  Object.defineProperty(payload,'dashboardKey',{value:key});
  return payload;
}
module.exports = { buildKnockoutDashboardPayload };
