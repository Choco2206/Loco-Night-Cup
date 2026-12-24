'use strict';
const fs = require('fs');
const path = require('path');
const layout = require('../config/group-dashboard-layout.json');
const { ROOT_DIR } = require('../src/storage');
const { resolveTeamLogoPath } = require('../src/domain/teams/team-logos');
const { ensureCanvasFontsRegistered } = require('./canvas-fonts');
const { loadCanvasImage } = require('./canvas-image-loader');
let templatePromise;
function text(ctx, value, x, y, width, size = 28, align = 'center', color = '#f6f7ff') {
  const string = String(value ?? '—'); ctx.save(); ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
  let s = size; do { ctx.font = `400 ${s}px "Odibee Sans", sans-serif`; if (ctx.measureText(string).width <= width || s <= 13) break; s--; } while (true);
  ctx.strokeStyle = '#090b14'; ctx.lineWidth = 2; ctx.strokeText(string, x, y, width); ctx.fillText(string, x, y, width); ctx.restore();
}
async function renderGroupDashboard({ model, demo = false }) {
  const canvasApi = require('canvas'); ensureCanvasFontsRegistered(canvasApi);
  if (!templatePromise) templatePromise = loadCanvasImage(canvasApi, path.resolve(ROOT_DIR, layout.template)).catch(e => { templatePromise = null; throw e; });
  const canvas = canvasApi.createCanvas(layout.width, layout.height), ctx = canvas.getContext('2d');
  ctx.drawImage(await templatePromise, 0, 0, layout.width, layout.height);
  const teams = new Map(model.teams.map(t => [t.id, t])), logos = new Map();
  async function logo(teamId, fallback, x, y, size) {
    const team = teams.get(teamId); let image = logos.get(teamId);
    if (image === undefined) { const p = resolveTeamLogoPath(team); image = p && fs.existsSync(p) ? await loadCanvasImage(canvasApi, p).catch(() => null) : null; logos.set(teamId, image); }
    if (image) { const scale = Math.min(size / image.width, size / image.height);ctx.drawImage(image, x - image.width * scale / 2, y - image.height * scale / 2, image.width * scale, image.height * scale); }
    else text(ctx, String(team?.clubName || fallback || '?').split(/\s+/).map(s => [...s][0]).join('').slice(0, 3).toUpperCase(), x, y, size, size * 0.62, 'center', '#bec9df');
  }
  text(ctx, `${demo ? 'TEST · ' : ''}GRUPPE ${model.groupKey}`, layout.group.x, layout.group.y, layout.group.width, 40);
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(model.eventDate || '');
  text(ctx, date ? `${date[3]}.${date[2]}.${date[1]}` : 'Datum offen', layout.date.x, layout.date.y, layout.date.width, 27);
  text(ctx, `${model.formatSize}ER CUP · ${model.completedMatches}/${model.totalMatches} SPIELE`, layout.progress.x, layout.progress.y, layout.progress.width, 23);
  const t = layout.table;
  for (let i = 0; i < model.rows.length; i++) {
    const row = model.rows[i], y = t.rowCenters[i], color = layout.colors[row.color];
    ctx.save();ctx.fillStyle = color;ctx.globalAlpha = 0.08;ctx.fillRect(t.left + 1, y - 26, t.right - t.left - 2, 52);ctx.globalAlpha = 1;
    ctx.strokeStyle = color;ctx.lineWidth = model.final || row.label.startsWith('QUALIFIZIERT') ? 3 : 1.5;ctx.strokeRect(t.left + 2, y - 26, t.right - t.left - 4, 52);ctx.fillRect(t.left + 2, y - 25, 4, 50);ctx.restore();
    text(ctx, row.rank, t.rankX, y, 55, 33, 'center', color);
    if (!row.isBye) await logo(row.teamId, row.name, t.logoX, y, 38);
    text(ctx, row.name, t.nameX, y - 8, t.nameWidth, 29, 'left');
    text(ctx, row.label, t.nameX, y + 16, t.nameWidth, 15, 'left', color);
    if (!row.isBye) {
      for (const [x, v] of [[t.playedX, row.played], [t.winsX, row.wins], [t.drawsX, row.draws], [t.lossesX, row.losses], [t.pointsX, row.points]]) text(ctx, v || 0, x, y, 62, 31);
      text(ctx, `${row.goalsFor || 0}:${row.goalsAgainst || 0}`, t.goalsX, y, 102, 30);
      text(ctx, row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference || 0, t.differenceX, y, 78, 30);
    }
  }
  for (let d = 0; d < 3; d++) for (let m = 0; m < 2; m++) {
    const match = model.matchdays[d]?.matches[m], column = layout.matchdays[d], row = layout.matches[m];
    if (!match) { text(ctx, 'Keine Begegnung', column.nameX, row.homeY + 18, column.nameWidth, 24, 'left', '#9ca7ba'); continue; }
    for (const [participant, y] of [[match.home, row.homeY], [match.away, row.awayY]]) {
      await logo(participant.teamId, participant.name, column.logoX, y, 28);
      text(ctx, participant.name, column.nameX, y, column.nameWidth, 25, 'left');
    }
    text(ctx, match.score, column.scoreX, row.scoreY, 62, 31, 'center', layout.colors[match.stateColor]);
    text(ctx, match.label, column.statusX, row.statusY, 355, 16, 'center', layout.colors[match.stateColor]);
  }
  text(ctx, model.qualificationText, layout.qualification.x, layout.qualification.y, layout.qualification.width, 28);
  text(ctx, demo ? `GRAFIKTEST · BEISPIELDATEN   |   ${model.legend}` : model.legend, layout.legend.x, layout.legend.y, layout.legend.width, 22);
  return { buffer: canvas.toBuffer('image/jpeg', { quality: 0.94 }), fileName: `${demo ? 'TEST-' : ''}loco-gruppe-${model.groupKey.toLowerCase()}-live.jpg` };
}
module.exports = { renderGroupDashboard };
