'use strict';
const fs = require('fs');
const path = require('path');
const layout = require('../config/cup-statistics-layout.json');
const { ROOT_DIR } = require('../src/storage');
const { resolveTeamLogoPath } = require('../src/domain/teams/team-logos');
const { ensureCanvasFontsRegistered } = require('./canvas-fonts');
const { loadCanvasImage } = require('./canvas-image-loader');
const templateCache = new Map();
const TITLES = { overview: 'Loco Cup-Bilanz', scorersTop5: 'Torjäger Top 5', assistsTop5: 'Vorlagengeber Top 5',
  goalkeepersTop5: 'Torhüter Top 5', defendersTop5: 'Abwehr Top 5', midfieldersTop5: 'Mittelfeld Top 5', forwardsTop5: 'Sturm Top 5', tacklersTop5: 'Zweikämpfer Top 5' };
const KEYS = Object.keys(TITLES);
function display(value, digits = 0, percent = false) {
  return value === null || value === undefined || !Number.isFinite(Number(value)) ? '—'
    : percent ? `${Math.round(Number(value) * 100)} %` : Number(value).toFixed(digits).replace('.', ',');
}
function text(ctx, value, x, y, width, size = 30, align = 'center', color = '#f6f7ff') {
  const string = String(value ?? '—');
  ctx.save(); ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
  let fontSize = size;
  do { ctx.font = `400 ${fontSize}px "Odibee Sans", sans-serif`; if (ctx.measureText(string).width <= width || fontSize <= 14) break; fontSize--; } while (true);
  ctx.strokeStyle = '#090b14'; ctx.lineWidth = 3; ctx.strokeText(string, x, y, width); ctx.fillText(string, x, y, width); ctx.restore();
}
async function drawLogo(ctx, canvasApi, team, x, y, size, cache) {
  let image = cache.get(team?.id);
  if (image === undefined) {
    const logoPath = resolveTeamLogoPath(team);
    image = logoPath && fs.existsSync(logoPath) ? await loadCanvasImage(canvasApi, logoPath).catch(() => null) : null;
    cache.set(team?.id, image);
  }
  if (image) {
    const scale = Math.min(size / image.width, size / image.height);
    ctx.drawImage(image, x - image.width * scale / 2, y - image.height * scale / 2, image.width * scale, image.height * scale);
  } else {
    const initials = String(team?.clubName || '?').split(/\s+/).map(w => [...w][0]).join('').slice(0, 3).toUpperCase();
    ctx.save();ctx.strokeStyle = '#8a92aa';ctx.lineWidth = 2;ctx.beginPath();ctx.arc(x, y, size / 2 - 2, 0, Math.PI * 2);ctx.stroke();ctx.restore();
    text(ctx, initials, x, y, size - 8, size * 0.35);
  }
}
async function renderCupStatistics({ snapshot, key }) {
  if (!KEYS.includes(key)) throw new Error('Unbekannte Statistikgrafik.');
  const canvasApi = require('canvas'); ensureCanvasFontsRegistered(canvasApi);
  const l = layout[key], canvas = canvasApi.createCanvas(l.width, l.height), ctx = canvas.getContext('2d');
  if (!templateCache.has(l.template)) templateCache.set(l.template, loadCanvasImage(canvasApi, path.resolve(ROOT_DIR, l.template)).catch(error => { templateCache.delete(l.template); throw error; }));
  ctx.drawImage(await templateCache.get(l.template), 0, 0, l.width, l.height);
  const teamById = new Map(snapshot.teams.map(team => [String(team.id), team])); const logos = new Map();
  const label = snapshot.demo ? 'TEST · CUP #DEMO' : snapshot.preview ? `VORSCHAU #${snapshot.cupNumber ?? '—'}` : `CUP #${snapshot.cupNumber ?? '—'}`;
  text(ctx, label, l.cupLabel.x, l.cupLabel.y, l.cupLabel.maxWidth, 29);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(snapshot.eventDate || '');
  text(ctx, match ? `${match[3]}.${match[2]}.${match[1]}` : 'Datum offen', l.dateLabel.x, l.dateLabel.y, l.dateLabel.maxWidth, 24);
  if (snapshot.demo || snapshot.preview) text(ctx, snapshot.demo ? 'GRAFIKTEST · BEISPIELDATEN' : 'VORSCHAU · AKTUELLE CUP-DATEN', key === 'overview' ? 850 : 835, key === 'overview' ? 130 : 210, 600, 19, 'center', '#ffcc66');
  const coverage = `EA ${snapshot.coverage.completeMatches}/${snapshot.coverage.playedMatches}`;
  if (key === 'overview') {
    for (let i = 0; i < 4; i++) {
      const row = snapshot.topTeams[i], y = l.teams.rowCenters[i];
      if (!row) { text(ctx, 'Nicht ausgespielt', l.teams.nameX, y, l.teams.nameMaxWidth, 26, 'left', '#9fa9bc'); continue; }
      const team = teamById.get(row.teamId);
      await drawLogo(ctx, canvasApi, team, l.teams.crestX, y, 44, logos);
      text(ctx, team?.clubName || 'Unbekannter Verein', l.teams.nameX, y, l.teams.nameMaxWidth, 30, 'left');
      text(ctx, `${display(row.wins)} / ${display(row.draws)} / ${display(row.losses)}`, l.teams.recordX, y, 200, 28);
      text(ctx, `${display(row.goalsFor)}:${display(row.goalsAgainst)}`, l.teams.goalsX, y, 150, 30);
    }
    for (const [section, players, metric] of [['scorers', snapshot.boards.scorersTop5, 'goals'], ['assistProviders', snapshot.boards.assistsTop5, 'assists']]) {
      const positions = l[section];
      for (let i = 0; i < 3; i++) {
        const player = players[i], y = positions.rowCenters[i];
        if (!player) { text(ctx, 'Keine Wertung', positions.nameX, y, positions.nameMaxWidth, 20, 'left', '#9fa9bc'); continue; }
        await drawLogo(ctx, canvasApi, teamById.get(player.teamId), positions.crestX, y, 38, logos);
        text(ctx, player.playerName, positions.nameX, y - 9, positions.nameMaxWidth, 23, 'left');
        text(ctx, player.teamName, positions.nameX, y + 15, positions.nameMaxWidth, 16, 'left', '#aabbd2');
        text(ctx, display(player[metric]), positions.valueX, y, 80, 31);
      }
    }
    text(ctx, display(snapshot.coverage.playedMatches), l.summary.gamesX, l.summary.y, 210, 34);
    text(ctx, display(snapshot.totalGoals), l.summary.totalGoalsX, l.summary.y, 220, 34);
    const win = snapshot.highestWin;
    text(ctx, win ? `${win.homeGoals}:${win.awayGoals}` : '—', l.summary.biggestWinX, l.summary.y - 7, 320, 32);
    if (win) text(ctx, `${teamById.get(win.homeTeamId)?.clubName || '?'} / ${teamById.get(win.awayTeamId)?.clubName || '?'}`, l.summary.biggestWinX, l.summary.y + 21, 360, 15);
    text(ctx, `${coverage} · Bilanz inkl. Wertungen`, 225, 903, 395, 14);
  } else {
    const players = snapshot.boards[key];
    const metrics = {
      scorersTop5: [['gamesX', 'matches'], ['perGameX', 'goalsPerMatch', 1], ['shotsX', 'shots'], ['goalsX', 'goals']],
      assistsTop5: [['gamesX', 'matches'], ['perGameX', 'assistsPerMatch', 1], ['passesMadeX', 'passesMade'], ['assistsX', 'assists']],
      goalkeepersTop5: [['gamesX', 'matches'], ['savesX', 'saves'], ['cleanSheetsX', 'cleanSheets'], ['ratingX', 'averageRating', 2]],
      defendersTop5: [['gamesX', 'matches'], ['tacklesMadeX', 'tacklesMade'], ['cleanSheetsX', 'cleanSheets'], ['ratingX', 'averageRating', 2]],
      midfieldersTop5: [['gamesX', 'matches'], ['assistsX', 'assists'], ['passesMadeX', 'passesMade'], ['ratingX', 'averageRating', 2]],
      forwardsTop5: [['gamesX', 'matches'], ['goalsX', 'goals'], ['shotsX', 'shots'], ['ratingX', 'averageRating', 2]],
      tacklersTop5: [['gamesX', 'matches'], ['perGameX', 'tacklesPerMatch', 1], ['successRateX', 'tacklePercentage', 0, true], ['tacklesMadeX', 'tacklesMade']],
    }[key];
    for (let i = 0; i < 5; i++) {
      const player = players[i], y = l.rowCenters[i];
      if (!player) { text(ctx, 'Keine Wertung', l.nameX, y, l.nameMaxWidth, 24, 'left', '#9fa9bc'); continue; }
      await drawLogo(ctx, canvasApi, teamById.get(player.teamId), l.crestX, y, 62, logos);
      text(ctx, player.playerName, l.nameX, y - 13, l.nameMaxWidth, 32, 'left');
      text(ctx, player.teamName, l.nameX, y + 23, l.nameMaxWidth, 20, 'left', '#acbcd2');
      for (const [column, field, digits = 0, percent = false] of metrics) text(ctx, display(player[field], digits, percent), l[column], y, column === 'ratingX' ? 155 : 145, column === 'ratingX' ? 37 : 34, 'center', i === 0 ? '#ffe492' : '#f6f7ff');
    }
    // Position cards have an empty count badge; the tackle card uses that
    // entire footer for its heading, so put its coverage in the free header.
    if (l.coverageLabel) text(ctx, coverage, l.coverageLabel.x, l.coverageLabel.y, l.coverageLabel.maxWidth, 16);
    else text(ctx, coverage, 836, 235, 400, 18);
  }
  return { buffer: canvas.toBuffer('image/jpeg', { quality: 0.94 }), fileName: `${snapshot.demo ? 'TEST-' : ''}loco-cup-${snapshot.cupNumber || 'demo'}-${key}.jpg`, title: TITLES[key] };
}
module.exports = { renderCupStatistics, KEYS, TITLES, display };
