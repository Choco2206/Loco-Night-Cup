'use strict';

function isNewYearsEvePause(eventKey, eventDate, now = new Date()) {
  return eventKey === 'thursday' && eventDate === '2026-12-31'
    && now.getTime() < new Date('2027-01-01T00:00:00+01:00').getTime();
}

function buildNewYearsEvePayload() {
  return {
    content: [
      '🎆🐺 **LOCO FAMILY, WIR RUTSCHEN REIN! | 31.12.2026**',
      '',
      '**Heute Abend findet kein Loco Night Cup statt.**',
      'Heute lassen wir die Korken knallen und den Pokal im Schrank! 🍾🔥',
      '',
      'Was für Nächte mit euch! Danke an jedes Team, jeden Spieler und alle, die den Loco Night Cup mit Leben füllen. Ihr macht die Nächte hier legendär. 🖤🏆',
      '',
      'Wir wünschen euch und euren Lieblingsmenschen einen **guten Rutsch und ein starkes 2027**! Bleibt gesund, feiert das Leben und nehmt die guten Vibes mit ins neue Jahr. Auf neue Chancen, große Momente und noch mehr gemeinsame Nächte! 🚀',
      '',
      '🔒 **Der Check-in für heute bleibt geschlossen. Eine Anmeldung ist nicht möglich.**',
      '',
      '**Heute zählt der Countdown. Im neuen Jahr zählen wieder die Tore.** ⚽🎇',
      '**Kommt gut rein, Loco Family! Euer Loco Night Cup Team 🐺❤️**',
    ].join('\n'),
    embeds: [],
    components: [],
    allowedMentions: { parse: [] },
  };
}

module.exports = { isNewYearsEvePause, buildNewYearsEvePayload };
