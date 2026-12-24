'use strict';

const path = require('path');
const LAYOUTS = require('../config/ko-image-layouts');
const CHRISTMAS_LAYOUTS = require('../config/bomber-x-loco-christmas-ko-image-layouts');
const LARGE_NIGHT_CUP_LAYOUTS = require('../config/night-cup-large-ko-layouts');
const FC27_LAYOUTS = require('../config/ko-image-layouts-fc27');
const BOMBER_X_LOCO_LAYOUTS = require('../config/bomber-x-loco-ko-image-layouts');
const BOMBER_X_LOCO_HALLOWEEN_LAYOUTS = require('../config/bomber-x-loco-halloween-ko-image-layouts');
const LOCO_ZWERGEN_CUP_LAYOUTS = require('../config/loco-zwergen-cup-ko-image-layouts');
const GTA_LAYOUTS = require('../config/loco-gta-cup-ko-image-layouts');
const { GTA_CUP_KEY, GTA_CUP_DATE } = require('../src/domain/events/loco-gta-cup-config');
const { ROOT_DIR } = require('../src/storage');
const { findTeamById } = require('../src/domain/teams/team-service');
const { drawFittedText, drawTeamLogoOrFallback } = require('./generateGroupScheduleImage');
const { ensureCanvasFontsRegistered } = require('./canvas-fonts');
const { loadCanvasImage } = require('./canvas-image-loader');

const { HALLOWEEN_EVENT_KEY, SEASONAL_CUP, isHalloweenCycle, isBomberXLocoDate } = require('../src/domain/events/bomber-x-loco-config');
const LOCO_ZWERGEN_CUP_CYCLE_KEY = 'saturday_2026-09-12';
let canvasApi = null;
let renderSequence = 0;
const templateCache = new Map();

function getCanvasApi() {
  if (!canvasApi) canvasApi = require('canvas');
  ensureCanvasFontsRegistered(canvasApi);
  return canvasApi;
}

function isBomberXLocoRender(eventId) {
  const [, eventKey, eventDate] = /^(.*)_(\d{4}-\d{2}-\d{2})$/.exec(String(eventId || '')) || [];
  return isHalloweenCycle(eventId) || isBomberXLocoDate(eventKey, eventDate);
}

function isLocoZwergenCupRender(eventId) {
  return String(eventId || '') === LOCO_ZWERGEN_CUP_CYCLE_KEY;
}

function isChristmasCycle(eventId) {
  return SEASONAL_CUP.theme === 'christmas'
    && eventId === `${HALLOWEEN_EVENT_KEY}_${SEASONAL_CUP.date}`;
}

function isGtaRoundLayout(eventId, phase) {
  return (eventId === GTA_CUP_KEY || eventId === `${GTA_CUP_KEY}_${GTA_CUP_DATE}`) && Boolean(GTA_LAYOUTS[phase]);
}

function getKoTemplate({ phase, qualifiedTeamCount, eventId = null }) {
  const gtaKey = phase === 'qualification_overview' ? `qualification_${Number(qualifiedTeamCount)}` : phase;
  if (isGtaRoundLayout(eventId, gtaKey)) return gtaKey;
  const bomberXLoco = isBomberXLocoRender(eventId);
  const locoZwergenCup = isLocoZwergenCupRender(eventId);
  if (phase === 'qualification_overview') {
    if (![4, 8, 16, 32].includes(Number(qualifiedTeamCount))
      && !(isChristmasCycle(eventId) && Number(qualifiedTeamCount) === 32)) throw new Error(`Keine K.O.-Uebersicht fuer ${qualifiedTeamCount} Teams.`);
    return `qualification_${Number(qualifiedTeamCount)}`;
  }

  if ((bomberXLoco || locoZwergenCup) && ['round_of_32', 'round_of_16', 'quarter_final', 'semi_final', 'third_place', 'final'].includes(phase)) {
    return phase;
  }

  if (![
    'round_of_32', 'round_of_16', 'quarter_final', 'semi_final', 'third_place', 'final',
  ].includes(phase)) {
    throw new Error(`Unbekannte K.O.-Bildphase: ${phase}`);
  }
  return phase;
}

function getKoLayout(options) {
  const key = getKoTemplate(options);
  let layouts = LAYOUTS;
  if (isGtaRoundLayout(options.eventId, key)) layouts = GTA_LAYOUTS;
  else if (isHalloweenCycle(options.eventId) && BOMBER_X_LOCO_HALLOWEEN_LAYOUTS[key]) layouts = BOMBER_X_LOCO_HALLOWEEN_LAYOUTS;
  else if (isChristmasCycle(options.eventId) && CHRISTMAS_LAYOUTS[key]) layouts = CHRISTMAS_LAYOUTS;
  else if (options.variant === 'fc27' && FC27_LAYOUTS[key]) layouts = FC27_LAYOUTS;
  else if (isBomberXLocoRender(options.eventId) && BOMBER_X_LOCO_LAYOUTS[key]) layouts = BOMBER_X_LOCO_LAYOUTS;
  else if (isLocoZwergenCupRender(options.eventId) && LOCO_ZWERGEN_CUP_LAYOUTS[key]) layouts = LOCO_ZWERGEN_CUP_LAYOUTS;
  if (!layouts[key] && LARGE_NIGHT_CUP_LAYOUTS[key]) layouts = LARGE_NIGHT_CUP_LAYOUTS;
  const layout = layouts[key];
  if (!layout) throw new Error(`K.O.-Layout fehlt: ${key}`);
  return { key, layout, layouts };
}

function loadTemplate(templatePath) {
  const absolute = path.resolve(ROOT_DIR, templatePath);
  if (!templateCache.has(absolute)) {
    templateCache.set(absolute, loadCanvasImage(getCanvasApi(), absolute).catch(error => {
      templateCache.delete(absolute);
      throw error;
    }));
  }
  return templateCache.get(absolute);
}

function asParticipant(entry) {
  if (!entry) return null;
  if (entry.type) return entry;
  return { type: 'team', teamId: entry.teamId, displayName: entry.displayName, participantKey: `team:${entry.teamId}` };
}

function participantName(participant) {
  if (!participant) return '';
  if (participant.type === 'placeholder') return participant.displayName || '';
  if (participant.type === 'bye') return 'Freilos';
  return participant.displayName || findTeamById(participant.teamId)?.clubName || participant.teamId || '';
}

function scaleBox(box, scaleX, scaleY) {
  return {
    centerX: box.centerX * scaleX, centerY: box.centerY * scaleY,
    width: box.width * scaleX, height: box.height * scaleY,
  };
}

function scaleTextBox(box, scaleX, scaleY) {
  return { ...box, x: box.x * scaleX, y: box.y * scaleY, width: box.width * scaleX, height: box.height * scaleY };
}

async function drawParticipant(ctx, participantValue, slot, scaleX, scaleY, layouts) {
  const participant = asParticipant(participantValue);
  const name = participantName(participant);
  if (!name) return;
  if (participant?.type === 'team') {
    await drawTeamLogoOrFallback({ ctx, participant, logoBox: scaleBox(slot.logo, scaleX, scaleY), scaleY });
  }
  const box = scaleTextBox(slot.teamName, scaleX, scaleY);
  drawFittedText({
    ctx, text: name, x: box.x, y: box.y, maxWidth: box.width,
    maxFontSize: (slot.teamName.fontSize || layouts.fonts.team.maxSize) * scaleY,
    minFontSize: layouts.fonts.team.minSize * scaleY,
    align: box.align || 'left', font: layouts.fonts.team, color: layouts.colors.text,
  });
}

function officialScore(match) {
  if (match?.status !== 'confirmed' || !match.result) return null;
  const home = Number(match.result.homeGoals);
  const away = Number(match.result.awayGoals);
  return Number.isFinite(home) && Number.isFinite(away) ? { home, away } : null;
}

function drawScore(ctx, value, box, scaleX, scaleY, layouts) {
  drawFittedText({
    ctx, text: String(value), x: box.x * scaleX, y: box.y * scaleY,
    maxWidth: box.width * scaleX,
    maxFontSize: (box.fontSize || layouts.fonts.score.maxSize) * scaleY,
    minFontSize: layouts.fonts.score.minSize * scaleY,
    align: 'center', font: layouts.fonts.score, color: layouts.colors.text,
  });
}

function drawLargeNightCupFrames(ctx, layout, scaleX, scaleY) {
  ctx.save();
  ctx.scale(scaleX, scaleY);
  function panel(x, y, width, height, accent) {
    const bevel = 11;
    ctx.beginPath(); ctx.moveTo(x + bevel, y);
    ctx.lineTo(x + width - bevel, y); ctx.lineTo(x + width, y + bevel);
    ctx.lineTo(x + width, y + height - bevel); ctx.lineTo(x + width - bevel, y + height);
    ctx.lineTo(x + bevel, y + height); ctx.lineTo(x, y + height - bevel);
    ctx.lineTo(x, y + bevel); ctx.closePath();
    const fill = ctx.createLinearGradient(0, y, 0, y + height);
    fill.addColorStop(0, '#17191e'); fill.addColorStop(0.5, '#090a0d'); fill.addColorStop(1, '#16181e');
    ctx.fillStyle = fill; ctx.fill();
    const metal = ctx.createLinearGradient(0, y, 0, y + height);
    metal.addColorStop(0, '#f2f2ef'); metal.addColorStop(0.22, '#64666c');
    metal.addColorStop(0.5, '#101116'); metal.addColorStop(0.8, '#b8bac0'); metal.addColorStop(1, '#ecece8');
    ctx.strokeStyle = metal; ctx.lineWidth = 5; ctx.stroke();
    ctx.strokeStyle = accent; ctx.lineWidth = 2;
    ctx.shadowColor = accent; ctx.shadowBlur = 11; ctx.stroke(); ctx.shadowBlur = 0;
  }
  if (layout.kind === 'qualification') {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '700 27px Open Sans'; ctx.fillStyle = '#ffffff';
    ctx.fillText('DIESE 32 TEAMS SIND QUALIFIZIERT', 960, 421);
    for (let i = 0; i < 32; i++) {
      const column = Math.floor(i / 8), x = column * 480, y = 480 + (i % 8) * 90;
      const accent = ['#ff334d', '#f2bd61', '#f2bd61', '#4489ff'][column];
      panel(x + 20, y - 38, 440, 76, accent);
      panel(x + 44, y - 31, 64, 62, '#c6b28a');
      ctx.textAlign = 'right'; ctx.font = '700 15px Oxanium'; ctx.fillStyle = '#f2c65d';
      ctx.fillText(String(i + 1).padStart(2, '0'), x + 449, y - 25);
    }
    panel(560, 1204, 800, 50, '#d6ac51');
    ctx.textAlign = 'center'; ctx.font = '700 28px Oxanium'; ctx.fillStyle = '#f2ce76';
    ctx.fillText('32 QUALIFIZIERTE TEAMS', 960, 1229);
  } else {
    for (let i = 0; i < 16; i++) {
      const x = Math.floor(i / 8) * 960, y = 480 + (i % 8) * 90;
      panel(x + 40, y - 38, 72, 76, '#ff334d');
      panel(x + 120, y - 38, 292, 76, '#ff334d');
      panel(x + 428, y - 38, 104, 76, '#c5c6cf');
      panel(x + 548, y - 38, 292, 76, '#4489ff');
      panel(x + 848, y - 38, 72, 76, '#4489ff');
    }
  }
  ctx.restore();
}

async function renderKoImage({ phase, qualifiedTeams = [], matches = [], eventId = 'event', version = Date.now(), variant = null }) {
  const { key, layout, layouts } = getKoLayout({ phase, qualifiedTeamCount: qualifiedTeams.length, eventId, variant });
  const template = await loadTemplate(layout.template);
  const width = template.naturalWidth || template.width;
  const height = template.naturalHeight || template.height;
  const scaleX = width / layout.reference.width;
  const scaleY = height / layout.reference.height;
  const canvas = getCanvasApi().createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(template, 0, 0, width, height);
  if (layout.overlayFrames) drawLargeNightCupFrames(ctx, layout, scaleX, scaleY);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
  ctx.shadowBlur = 4 * scaleY;

  if (layout.kind === 'qualification') {
    for (let index = 0; index < layout.slots.length; index += 1) {
      await drawParticipant(ctx, qualifiedTeams[index], layout.slots[index], scaleX, scaleY, layouts);
    }
  } else {
    for (let index = 0; index < layout.matches.length; index += 1) {
      const match = matches[index];
      if (!match) continue;
      const slot = layout.matches[index];
      await drawParticipant(ctx, match.home, slot.home, scaleX, scaleY, layouts);
      await drawParticipant(ctx, match.away, slot.away, scaleX, scaleY, layouts);
      const score = officialScore(match);
      if (score && layout.splitScore) {
        drawScore(ctx, score.home, slot.score.home, scaleX, scaleY, layouts);
        drawScore(ctx, score.away, slot.score.away, scaleX, scaleY, layouts);
      } else if (score) {
        drawScore(ctx, `${score.home}:${score.away}`, slot.score, scaleX, scaleY, layouts);
      } else if (layout.overlayFrames) {
        drawScore(ctx, 'VS', slot.score, scaleX, scaleY, layouts);
      }
    }
  }

  renderSequence = (renderSequence + 1) % 1000000;
  return {
    buffer: canvas.toBuffer('image/png'),
    fileName: `ko-${String(eventId).replace(/[^a-z0-9_-]+/gi, '-')}-${key}-${version}-${renderSequence}.png`,
    template: layout.template,
    width,
    height,
  };
}

module.exports = { getKoLayout, getKoTemplate, officialScore, renderKoImage };
