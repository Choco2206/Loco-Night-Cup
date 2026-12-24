'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { buildDashboardDemo } = require('../src/domain/groups/group-dashboard-demo');
const { buildGroupDashboardModel } = require('../src/domain/groups/group-dashboard-model');
const { renderGroupDashboard } = require('../utils/group-dashboard-renderer');
test('renders measured combined dashboard with six matches, long names and qualification colors', async () => {
  const d = buildDashboardDemo(32, 'live'); d.event.groups.groups.A.slots[0].displayName = 'Ein besonders langer Vereinsname eSports';
  const m = buildGroupDashboardModel(d.event, 'A', d.teams); const image = await renderGroupDashboard({ model: m, demo: true });
  const info = await sharp(image.buffer).metadata(); assert.equal(info.width, 1536); assert.equal(info.height, 1024); assert.equal(info.format, 'jpeg');
  assert.equal(m.matchdays.flatMap(day => day.matches).length, 6); assert.ok(image.buffer.length < 8 * 1024 * 1024);
});
