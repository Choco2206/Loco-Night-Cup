'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT_DIR } = require('../src/storage');
const { resolveTeamLogoPath } = require('../src/domain/teams/team-logos');
const { ensureCanvasFontsRegistered } = require('./canvas-fonts');
const { loadCanvasImage } = require('./canvas-image-loader');
const LABELS = { round_of_32: 'SECHZEHNTELFINALE', round_of_16: 'ACHTELFINALE', quarter_final: 'VIERTELFINALE', semi_final: 'HALBFINALE', third_place: 'SPIEL UM PLATZ 3', final: 'FINALE' };
let templatePromise;
function text(ctx, value, x, y, width, size, color = '#f6f7ff', align = 'left') {
  ctx.save(); ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
  const string = String(value ?? '—');
  for (let s = size; s >= 13; s--) { ctx.font = `400 ${s}px "Odibee Sans", sans-serif`; if (ctx.measureText(string).width <= width) break; }
  ctx.fillText(string, x, y, width); ctx.restore();
}
function panel(ctx, x, y, w, h, accent = '#768399') {
  ctx.save(); const b = 10;
  ctx.beginPath(); ctx.moveTo(x+b,y);ctx.lineTo(x+w-b,y);ctx.lineTo(x+w,y+b);ctx.lineTo(x+w,y+h-b);ctx.lineTo(x+w-b,y+h);ctx.lineTo(x+b,y+h);ctx.lineTo(x,y+h-b);ctx.lineTo(x,y+b);ctx.closePath();
  ctx.fillStyle = 'rgba(7,10,19,0.94)';ctx.fill();ctx.strokeStyle='#c1c6d3';ctx.lineWidth=3;ctx.stroke();
  ctx.strokeStyle=accent;ctx.lineWidth=1.5;ctx.shadowColor=accent;ctx.shadowBlur=9;ctx.stroke();ctx.restore();
}
function winnerSide(match) {
  if (match.status !== 'confirmed') return null;
  if (match.winner?.teamId) { if (match.winner.teamId === match.home?.teamId) return 'home'; if (match.winner.teamId === match.away?.teamId) return 'away'; }
  const r = match.result;
  if (!r || r.homeGoals === r.awayGoals) return null;
  return Number(r.homeGoals) > Number(r.awayGoals) ? 'home' : 'away';
}
function status(match) {
  if (match.home?.type === 'bye' || match.away?.type === 'bye' || match.status === 'bye') return ['Freilos', '#41e999'];
  if (match.status === 'confirmed' && match.result) return ['Ergebnis bestätigt', '#41e999'];
  if (match.status === 'pending_confirmation') return ['Bestätigung ausstehend', '#ffd36a'];
  if (match.status === 'admin_decision_required') return ['Admin-Klärung', '#ff6678'];
  return ['Begegnung offen', '#a8b7d0'];
}
async function renderKnockoutDashboard({ event, roundKey, matches, teams = [], demo = false }) {
  if (!LABELS[roundKey]) throw Error(`Unbekannte KO-Runde: ${roundKey}`);
  if (!matches.length || matches.length > 16) throw Error('KO-Grafik benötigt 1 bis 16 Begegnungen.');
  const api = require('canvas'); ensureCanvasFontsRegistered(api);
  if (!templatePromise) templatePromise = loadCanvasImage(api, path.join(ROOT_DIR, 'assets/knockout/loco-ko-dashboard.jpg')).catch(e => { templatePromise = null; throw e; });
  const canvas = api.createCanvas(1536, 1024), ctx = canvas.getContext('2d');
  ctx.drawImage(await templatePromise, 0, 0, 1536, 1024);
  const teamMap = new Map(teams.map(t => [t.id, t])), logos = new Map();
  const name = p => p?.type === 'bye' ? 'Freilos' : p?.displayName || teamMap.get(p?.teamId)?.clubName || (p?.type === 'placeholder' ? 'Noch offen' : p?.teamId) || 'Noch offen';
  async function logo(p, x, y, size) {
    const team = teamMap.get(p?.teamId); let image = logos.get(p?.teamId);
    if (image === undefined) { const file = resolveTeamLogoPath(team); image = file && fs.existsSync(file) ? await loadCanvasImage(api, file).catch(() => null) : null; logos.set(p?.teamId, image); }
    if (image) { const s = Math.min(size/image.width,size/image.height);ctx.drawImage(image,x-image.width*s/2,y-image.height*s/2,image.width*s,image.height*s); }
    else text(ctx, name(p).split(/\s+/).map(w => [...w][0]).join('').slice(0,3).toUpperCase(), x, y, size, size*.58, '#aabbd6', 'center');
  }
  const completed = matches.filter(m => (m.status === 'confirmed' && m.result) || m.status === 'bye' || m.home?.type === 'bye' || m.away?.type === 'bye').length;
  text(ctx, LABELS[roundKey], 762, 104, 455, 39, '#ffffff', 'center');
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(event.cycle?.eventDate || '');
  text(ctx, d ? `${d[3]}.${d[2]}.${d[1]}` : 'Datum offen', 1364, 46, 215, 27, '#ffffff', 'center');
  text(ctx, `${completed}/${matches.length} SPIELE BESTÄTIGT`, 1350, 102, 240, 24, '#ffffff', 'center');
  const n = matches.length, columns = n >= 4 ? 2 : 1, rows = Math.ceil(n/columns);
  const large = n <= 2, gap = 16, w = columns === 2 ? 684 : 1160;
  const h = n === 1 ? 330 : n === 2 ? 240 : n <= 4 ? 235 : n <= 8 ? 156 : 78;
  const totalH = rows*h + (rows-1)*gap, startY = 218 + (704-totalH)/2;
  const accent = roundKey === 'final' ? '#f2c94c' : roundKey === 'third_place' ? '#cd925b' : '#8798c4';
  for (let i=0;i<n;i++) {
    const match = matches[i], col = Math.floor(i/rows), row = i%rows;
    const x = columns === 1 ? (1536-w)/2 : 68+col*(w+32), y = startY+row*(h+gap);
    const [label,color] = status(match), winner = winnerSide(match);
    panel(ctx,x,y,w,h,accent);
    const dense = n > 8, logoSize = dense ? 25 : large ? 68 : 40;
    const homeY = y+h*(dense ? .26 : .30), awayY=y+h*(dense ? .60 : .63);
    const logoX = x+(dense ? 34 : large ? 72 : 44), nameX=logoX+logoSize/2+14;
    const scoreX=x+w-(dense ? 62 : large ? 125 : 80), scoreW=dense ? 88 : large ? 180 : 120;
    const nameW=scoreX-scoreW/2-nameX-20;
    if (winner) {
      ctx.fillStyle='rgba(65,233,153,0.09)'; const cy=winner==='home'?homeY:awayY;ctx.fillRect(x+8,cy-logoSize*.65,w-scoreW-35,logoSize*1.3);
      ctx.fillStyle='#41e999';ctx.fillRect(x+6,cy-logoSize*.65,3,logoSize*1.3);
    }
    for (const [side,cy] of [['home',homeY],['away',awayY]]) { await logo(match[side],logoX,cy,logoSize); text(ctx,name(match[side]),nameX,cy,nameW,dense?26:large?46:32,winner===side?'#41e999':'#f6f7ff'); }
    const confirmed=match.status==='confirmed'&&match.result;
    const score=confirmed?`${match.result.homeGoals}:${match.result.awayGoals}`:'VS';
    panel(ctx,scoreX-scoreW/2,y+h*.19,scoreW,h*.54,confirmed?'#41e999':accent);
    text(ctx,score,scoreX,y+h*.46,scoreW-12,dense?32:large?76:48,confirmed?'#41e999':'#b8c5dd','center');
    text(ctx,`${String(i+1).padStart(2,'0')} · ${label}`,x+w/2,y+h*.87,w-35,dense?16:large?25:20,color,'center');
    if (confirmed && winner && large) text(ctx,`${roundKey==='final'?'CUP-SIEGER':roundKey==='third_place'?'PLATZ 3':'WEITER'}: ${name(match[winner])}`,x+w/2,y+h*.77,w-90,26,accent,'center');
  }
  text(ctx,demo?'VORSCHAU · BEISPIELDATEN':'GRÜN: Sieger · GELB: Bestätigung ausstehend · ROT: Admin-Klärung',768,944,1320,21,'#b9c5d9','center');
  return { buffer:canvas.toBuffer('image/jpeg',{quality:.94}), fileName:`loco-ko-${roundKey}-live.jpg` };
}
module.exports = { renderKnockoutDashboard, winnerSide, status, LABELS };
