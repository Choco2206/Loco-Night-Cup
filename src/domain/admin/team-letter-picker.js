'use strict';

const { ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');

function teamInitial(value) {
  const normalized = String(value || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const first = normalized.charAt(0);
  return /^[A-Z]$/.test(first) ? first : '#';
}

function availableLetters(items, getName) {
  const counts = new Map();
  for (const item of items) {
    const letter = teamInitial(getName(item));
    counts.set(letter, (counts.get(letter) || 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => {
      if (a === '#') return 1;
      if (b === '#') return -1;
      return a.localeCompare(b, 'de');
    });
}

function buildLetterRows({ customIdPrefix, items, getName }) {
  const letters = availableLetters(items, getName);
  if (!letters.length) throw new Error('Es gibt keine auswählbaren Teams.');

  const rows = [];
  for (let offset = 0; offset < letters.length; offset += 25) {
    const chunk = letters.slice(offset, offset + 25);
    rows.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`${customIdPrefix}:${Math.floor(offset / 25)}`)
        .setPlaceholder(rows.length ? 'Weitere Buchstaben auswählen' : 'Anfangsbuchstaben auswählen')
        .addOptions(chunk.map(([letter, count]) => ({
          label: letter === '#' ? '# / Zahl / Sonderzeichen' : letter,
          value: letter,
          description: `${count} Team${count === 1 ? '' : 's'}`,
        })))
    ));
  }
  return rows;
}

module.exports = { teamInitial, buildLetterRows };
