'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const fs = require('node:fs');
const path = require('node:path');
const { buildStatisticsDemo } = require('../src/domain/statistics/cup-statistics-demo');
const { buildCupStatistics } = require('../src/domain/statistics/cup-statistics');
const { KEYS, renderCupStatistics } = require('../utils/cup-statistics-renderer');
const layouts = require('../config/cup-statistics-layout.json');
test('all eight measured templates render actual populated JPEGs within Discord attachment limits', async () => {
  const demo = buildStatisticsDemo(); demo.teams[0].clubName = 'Verein mit einem besonders langen Vereinsnamen';
  const snapshot = buildCupStatistics(demo.event, demo.teams, { demo: true });
  let total = 0;
  for (const key of KEYS) {
    const layout = layouts[key];
    const template = await sharp(fs.readFileSync(path.resolve(layout.template))).metadata();
    assert.equal(template.width, layout.width); assert.equal(template.height, layout.height);
    assert.ok((layout.rowCenters || layout.teams.rowCenters).every(y => y > 0 && y < layout.height));
    const image = await renderCupStatistics({ snapshot, key }); const info = await sharp(image.buffer).metadata();
    assert.equal(info.width, 1672); assert.equal(info.height, 941); assert.equal(info.format, 'jpeg');
    assert.ok(image.buffer.length > 50000 && image.buffer.length < 8 * 1024 * 1024); total += image.buffer.length;
    assert.match(image.fileName, /^TEST-/);
  }
  assert.ok(total < 25 * 1024 * 1024);
});
