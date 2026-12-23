'use strict';

const CHRISTMAS_COOPERATION_DATE = '2026-12-23';
const BOMBER_SERVER_URL = 'https://discord.gg/cZ2hr6URJ';

function isChristmasCooperation(eventKey, eventDate) {
  return eventKey === 'wednesday' && eventDate === CHRISTMAS_COOPERATION_DATE;
}

function buildChristmasCooperationPayload() {
  return {
    content: [
      '💣🎄 **BOMBER × LOCO CHRISTMAS CUP | 23.12.2026**',
      '',
      '**Heute findet kein klassischer Loco Night Cup statt!**',
      'Stattdessen veranstalten wir gemeinsam mit dem Bomber Cup den **Bomber × Loco Christmas Cup**. 🏆',
      '',
      'Gespielt wird auf dem **Bomber Cup Server**. Meldet euch dort an und kämpft mit eurem Team um den ersten Platz!',
      '',
      `👉 **Hier geht’s zum Server und zur Anmeldung:** ${BOMBER_SERVER_URL}`,
      '',
      'Die Anmeldung hier auf unserem Server bleibt für den 23.12. geschlossen.',
    ].join('\n'),
    embeds: [],
    components: [{ type: 1, components: [{ type: 2, style: 5, label: 'Zum Bomber Cup Server', url: BOMBER_SERVER_URL }] }],
    allowedMentions: { parse: [] },
  };
}

module.exports = { CHRISTMAS_COOPERATION_DATE, BOMBER_SERVER_URL, isChristmasCooperation, buildChristmasCooperationPayload };
