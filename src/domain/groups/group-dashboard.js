'use strict';
const { createHash } = require('node:crypto');
const config = require('../../../config/group-dashboard-layout.json');
const { listVisibleTeams } = require('../teams/team-service');
const { buildGroupDashboardModel, supportsGroupDashboard: supportsModel } = require('./group-dashboard-model');
const cache = new Map();
const supportsGroupDashboard = (event, group) => config.enabled && supportsModel(event, group);
async function buildGroupDashboardPayload(event, group, { demo = false } = {}) {
  if (!config.enabled || !supportsGroupDashboard(event, group)) return null;
  const model = buildGroupDashboardModel(event, group.groupKey, listVisibleTeams(), group);
  const key = createHash('sha256').update(JSON.stringify({ model, demo })).digest('hex');
  if (!cache.has(key)) {
    const promise = require('../../../utils/group-dashboard-renderer').renderGroupDashboard({ model, demo }).catch(error => { cache.delete(key); throw error; });
    cache.set(key, promise);
    while (cache.size > 24) cache.delete(cache.keys().next().value);
  }
  const image = await cache.get(key);
  const payload = { content: null, embeds: [], attachments: [], files: [{ attachment: image.buffer, name: image.fileName }], allowedMentions: { parse: [] } };
  Object.defineProperty(payload, 'dashboardKey', { value: key });
  return payload;
}
module.exports = { buildGroupDashboardPayload, supportsGroupDashboard };
