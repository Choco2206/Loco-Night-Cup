'use strict';
const { randomUUID } = require('node:crypto');
const sessions = new Map();
const TTL_MS = 10 * 60 * 1000;
const PAGE_SIZE = 25;

function createSelection({ userId, guildId, candidates, mode, data, now = Date.now() }) {
  for (const [id, entry] of sessions) if (entry.expiresAt <= now) sessions.delete(id);
  if (sessions.size >= 500) throw new Error('Die Clubsuche ist gerade ausgelastet. Bitte versuche es gleich erneut.');
  const id = randomUUID();
  const session = { id, userId: String(userId), guildId: String(guildId), candidates, mode, data, expiresAt: now + TTL_MS, busy: false };
  sessions.set(id, session);
  return session;
}
function getSelection(id, userId, guildId, now = Date.now()) {
  const entry = sessions.get(id);
  if (!entry || entry.expiresAt <= now) {
    sessions.delete(id);
    throw new Error('Diese Clubauswahl ist abgelaufen. Bitte starte die EA-Clubsuche erneut.');
  }
  if (entry.userId !== String(userId) || entry.guildId !== String(guildId)) throw new Error('Diese Clubauswahl gehört nicht zu dir.');
  if (entry.busy) throw new Error('Diese Auswahl wird bereits verarbeitet.');
  return entry;
}
function pickClub(entry, value) {
  const club = entry.candidates.find(candidate => String(candidate.clubId) === String(value));
  if (!club) throw new Error('Dieser Verein gehört nicht zu den Suchtreffern.');
  return club;
}
function finishSelection(id) { sessions.delete(id); }
function selectionPayload(entry, page = 0) {
  const pages = Math.ceil(entry.candidates.length / PAGE_SIZE);
  if (!Number.isInteger(page) || page < 0 || page >= pages) throw new Error('Ungültige Ergebnisseite.');
  const options = entry.candidates.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(club => ({
    label: club.name.slice(0, 100), value: String(club.clubId),
    description: `Club-ID: ${club.clubId} · ${club.platform || 'common-gen5'}`.slice(0, 100),
  }));
  const components = [{ type: 1, components: [{ type: 3, custom_id: `team_ea_pick:${entry.id}`, placeholder: 'Deinen EA-Club auswählen', min_values: 1, max_values: 1, options }] }];
  if (pages > 1) components.push({ type: 1, components: [
    { type: 2, style: 2, label: 'Zurück', custom_id: `team_ea_page:${entry.id}:${page - 1}`, disabled: page === 0 },
    { type: 2, style: 2, label: 'Weiter', custom_id: `team_ea_page:${entry.id}:${page + 1}`, disabled: page === pages - 1 },
  ] });
  return { content: `🔎 EA liefert mehrere oder nur ähnliche Treffer. Wähle deinen Verein anhand von Name und Club-ID aus. Ist er nicht dabei, starte die Suche mit einem anderen Namen erneut.\nSeite ${page + 1}/${pages} · Auswahl 10 Minuten gültig.`, components, embeds: [], allowedMentions: { parse: [] } };
}
module.exports = { createSelection, getSelection, pickClub, finishSelection, selectionPayload };
