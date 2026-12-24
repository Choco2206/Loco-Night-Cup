'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { GROUP_KEYS, TOURNAMENT_FORMAT_SIZES, TOURNAMENT_FORMATS } = require('../src/app/constants');
const { createEventDefault, createSettingsDefault } = require('../src/storage/defaults');
const { createGroups } = require('../src/domain/groups/group-draw');
const { qualifyTeams } = require('../src/domain/knockout/knockout-qualification');
const { buildKnockoutRounds } = require('../src/domain/knockout/knockout-bracket');
const { applyConfirmedResult } = require('../src/domain/knockout/knockout-results');
const { getQualificationText } = require('../src/domain/groups/group-embeds');
const { nightCupDisplaySlots } = require('../src/domain/checkins/night-cup-capacity');
const { migrateGroupCapacitySettings, migrateTournamentFormatSettings, migrateEventFormat } = require('../src/storage/initialize');
const { validateSettings } = require('../src/validation/settings.schema');
const { validateEvent } = require('../src/validation/events.schema');
const { getKoLayout, renderKoImage } = require('../utils/ko-image-renderer');

function completedEvent(size) {
  const event = createEventDefault('monday'); event.format.size = size;
  const participants = Array.from({ length: size }, (_, i) => ({ type: 'team', teamId: `team-${i}`, displayName: `Testverein ${i}` }));
  event.groups.groups = createGroups({ eventKey: 'monday', field: { groupCount: size / 4, participants }, settings: createSettingsDefault(), createdAt: '2026-12-24T20:00:00Z' });
  for (const [g, group] of Object.values(event.groups.groups).entries()) {
    group.status = 'completed';
    for (const match of group.matchdays.flatMap(day => day.matches)) {
      match.status = 'confirmed';
      match.result = { homeGoals: match.home.slot < match.away.slot ? g + 2 : 0, awayGoals: match.away.slot < match.home.slot ? g + 2 : 0 };
    }
  }
  event.groups.status = 'completed'; return event;
}

test('check-in grows at every requested boundary and stops at 64; a locked Cup never grows', () => {
  assert.equal(nightCupDisplaySlots(0), 32);
  for (const [count, size] of [[29,32],[30,36],[33,36],[34,40],[38,44],[42,48],[46,52],[50,56],[54,60],[58,64],[64,64],[100,64]]) {
    assert.equal(nightCupDisplaySlots(count), size, `count ${count}`);
  }
  assert.equal(nightCupDisplaySlots(60, 32), 32);
});
for (const size of [36,40,44,48,52,56,60,64]) test(`${size} teams: complete groups, exact 32 qualifiers and a bye-free bracket through the final`, () => {
  const event = completedEvent(size);
  const groups = Object.values(event.groups.groups);
  assert.equal(groups.length, size / 4);
  assert.equal(groups.at(-1).groupKey, GROUP_KEYS[size / 4 - 1]);
  assert.equal(new Set(groups.flatMap(g => g.slots.map(p => p.teamId))).size, size);
  for (const group of groups) {
    assert.equal(group.slots.length, 4); assert.equal(group.matchdays.length, 3);
    assert.equal(group.matchdays.flatMap(d => d.matches).length, 6);
    assert.ok(group.slots.every(p => p.type === 'team'));
  }
  const originalInfo = console.info; console.info = () => {};
  let qualification;
  try { qualification = qualifyTeams(event); } finally { console.info = originalInfo; }
  const qualified = qualification.qualifiedTeams;
  assert.equal(qualified.length, 32);
  assert.equal(new Set(qualified.map(t => t.teamId)).size, 32);
  assert.equal(qualified.filter(t => t.groupRank <= 2).length, size / 2);
  assert.equal(qualified.filter(t => t.groupRank === 3).length, TOURNAMENT_FORMATS[size].bestThirds);
  assert.equal(qualified.filter(t => t.groupRank === 4).length, TOURNAMENT_FORMATS[size].bestFourths);
  const bracket = buildKnockoutRounds({ eventKey: 'monday', qualifiedTeams: qualified });
  assert.equal(bracket.firstRoundKey, 'round_of_32');
  assert.equal(bracket.rounds.round_of_32.matches.length, 16);
  for (const match of bracket.rounds.round_of_32.matches) {
    assert.equal(match.home.type, 'team'); assert.equal(match.away.type, 'team');
    assert.notEqual(match.home.groupKey, match.away.groupKey);
  }
  event.knockout = { ...event.knockout, ...bracket, status: 'running' };
  for (const roundKey of ['round_of_32','round_of_16','quarter_final','semi_final','third_place','final']) {
    for (const match of event.knockout.rounds[roundKey].matches) {
      assert.equal(match.home.type, 'team'); assert.equal(match.away.type, 'team');
      applyConfirmedResult(event, match, { homeGoals: 2, awayGoals: 1, source: 'teams', actorUserId: 'test-manager' });
    }
  }
  assert.equal(event.knockout.status, 'completed');
  assert.ok(event.knockout.placements.firstTeamId);
  assert.equal(event.ceremony.status, 'ready');
  assert.deepEqual(validateEvent(event, 'monday'), []);
  assert.match(getQualificationText(size, 'monday'), /Weiterkommen/);
});
test('32 teams retain only sixteen qualifiers', () => {
  assert.equal(qualifyTeams(completedEvent(32)).qualifiedTeams.length, 16);
});
test('old persisted settings migrate to all sixteen group maps and formats without touching existing IDs or locked fields', () => {
  const settings = createSettingsDefault(); settings.tournament.allowedSizes = [8,12,16,20,24,28,32];
  settings.roles.groupRoleIds.A = '1516390719411982346';
  for (const groupKey of ['M','N','O','P']) { delete settings.roles.groupRoleIds[groupKey]; delete settings.channels.groupChannelIds[groupKey]; }
  assert.equal(migrateGroupCapacitySettings(settings), true);
  assert.equal(migrateTournamentFormatSettings(settings), true);
  assert.equal(settings.roles.groupRoleIds.A, '1516390719411982346');
  assert.deepEqual(settings.tournament.allowedSizes, TOURNAMENT_FORMAT_SIZES);
  assert.deepEqual(validateSettings(settings), []);
  assert.equal(migrateGroupCapacitySettings(settings), false);
  const event = createEventDefault('monday'); event.format.allowedSizes = [8,12,16,20,24,28,32];
  event.format.size = 32; event.format.lockedAt = '2026-12-24T20:00:00Z';
  migrateEventFormat(event);
  assert.equal(event.format.size, 32); assert.equal(event.format.lockedAt, '2026-12-24T20:00:00Z');
  assert.deepEqual(validateEvent(event, 'monday'), []);
});
test('standard Loco graphics render all 32 qualifiers and 16 first-round matches without special-event branding', async () => {
  const event = completedEvent(64); const qualified = qualifyTeams(event).qualifiedTeams;
  const bracket = buildKnockoutRounds({ eventKey: 'monday', qualifiedTeams: qualified });
  const layout = getKoLayout({ phase: 'round_of_32', eventId: 'monday_2026-12-28', variant: 'fc27' });
  assert.equal(layout.layout.matches.length, 16); assert.equal(layout.layout.overlayFrames, true);
  assert.equal(getKoLayout({ phase: 'qualification_overview', qualifiedTeamCount: 32, eventId: 'monday_2026-12-28', variant: 'fc27' }).layout.slots.length, 32);
  for (const phase of ['qualification_overview','round_of_32']) {
    const image = await renderKoImage({ phase, qualifiedTeams: qualified, matches: bracket.rounds.round_of_32.matches, eventId: 'monday_2026-12-28', variant: 'fc27' });
    assert.equal(image.width, 1536); assert.equal(image.height, 1024);
    assert.equal(image.buffer.subarray(1,4).toString(), 'PNG');
    if (process.env.NIGHT_CUP_TEST_PREVIEW_DIR) {
      fs.mkdirSync(process.env.NIGHT_CUP_TEST_PREVIEW_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.NIGHT_CUP_TEST_PREVIEW_DIR, `${phase}.png`), image.buffer);
    }
  }
});

test('real bootstrap upgrades legacy on-disk settings and retains a running locked 32-team Cup', () => {
  const { mkdtempSync, rmSync } = fs, { tmpdir } = require('node:os');
  const { spawnSync } = require('node:child_process');
  const root = path.resolve(__dirname, '..'); const temp = mkdtempSync(path.join(tmpdir(), 'nightcup64-migration-'));
  try {
    fs.mkdirSync(path.join(temp, 'config'), { recursive: true });
    const seed = JSON.parse(fs.readFileSync(path.join(root, 'config/settings.seed.json'), 'utf8'));
    fs.writeFileSync(path.join(temp, 'config/settings.seed.json'), JSON.stringify(seed));
    fs.mkdirSync(path.join(temp, 'data/events'), { recursive: true });
    fs.mkdirSync(path.join(temp, 'data/settings'), { recursive: true });
    fs.writeFileSync(path.join(temp, 'data/settings/settings.json'), JSON.stringify(seed));
    const event = completedEvent(32); event.status = 'groups'; event.groups.status = 'running';
    event.cycle = { cycleKey: 'monday_2026-12-21', eventDate: '2026-12-21', timezone: 'Europe/Berlin' };
    event.format.lockedAt = '2026-12-21T22:50:00Z'; event.format.allowedSizes = [8,12,16,20,24,28,32];
    fs.writeFileSync(path.join(temp, 'data/events/monday.json'), JSON.stringify(event));
    const script = `const assert=require('node:assert/strict'),fs=require('node:fs');
      const RealDate=Date, now=RealDate.parse('2026-12-21T23:30:00Z');
      global.Date=class extends RealDate { constructor(...args){super(...(args.length?args:[now]));} static now(){return now;} };
      require(${JSON.stringify(path.join(root, 'src/app/bootstrap'))}).bootstrapPhaseOne();
      const settings=JSON.parse(fs.readFileSync('data/settings/settings.json'));
      const event=JSON.parse(fs.readFileSync('data/events/monday.json'));
      assert.equal(settings.tournament.allowedSizes.at(-1),64);
      assert.equal(Object.keys(settings.roles.groupRoleIds).length,16);
      assert.equal(event.format.size,32);assert.equal(event.format.lockedAt,'2026-12-21T22:50:00Z');
      assert.equal(Object.keys(event.groups.groups).length,8);
      console.log('Legacy storage upgraded; locked 32-team Cup preserved.');`;
    const result = spawnSync(process.execPath, ['-e', script], { cwd: temp, encoding: 'utf8', timeout: 20000 });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test('Hall of Fame selects and renders the complete 32-team Road to Glory', async () => {
  const { getKoProgressionRenderer } = require('../src/domain/ceremony/ceremony-test-service');
  const { renderKoProgression32 } = require('../utils/ko-progression-renderer');
  assert.equal(getKoProgressionRenderer('round_of_32'), renderKoProgression32);
  const event = completedEvent(64);
  const qualified = qualifyTeams(event).qualifiedTeams;
  const bracket = buildKnockoutRounds({ eventKey: 'monday', qualifiedTeams: qualified });
  const image = await renderKoProgression32({ rounds: bracket.rounds, serialNumber: 64 });
  assert.match(image.fileName, /^nightcup-road-to-glory-32-/);
  assert.equal(image.width, 2304); assert.equal(image.height, 1536);
  assert.equal(image.buffer.subarray(1,4).toString(), 'PNG');
  if (process.env.NIGHT_CUP_TEST_PREVIEW_DIR) fs.writeFileSync(path.join(process.env.NIGHT_CUP_TEST_PREVIEW_DIR, 'road-to-glory.png'), image.buffer);
});
