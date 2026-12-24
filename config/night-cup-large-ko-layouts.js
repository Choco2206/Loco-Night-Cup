'use strict';

const reference = Object.freeze({ width: 1920, height: 1280 });
const participant = (logoX, nameX, y, width = 300, align = 'left') => ({
  logo: { centerX: logoX, centerY: y, width: 58, height: 58 },
  teamName: { x: nameX, y, width, height: 64, align, fontSize: 28 },
});
module.exports = {
  qualification_32: {
    generated: true, template: null, reference, kind: 'qualification',
    slots: Array.from({ length: 32 }, (_, i) => {
      const x = Math.floor(i / 8) * 480;
      return participant(x + 76, x + 120, 252 + (i % 8) * 126);
    }),
  },
  round_of_32: {
    generated: true, template: null, reference, kind: 'round',
    matches: Array.from({ length: 16 }, (_, i) => {
      const x = Math.floor(i / 8) * 960, y = 252 + (i % 8) * 126;
      return {
        home: participant(x + 76, x + 264, y, 270, 'center'),
        away: participant(x + 884, x + 696, y, 270, 'center'),
        score: { x: x + 480, y, width: 110, height: 64, fontSize: 34 },
      };
    }),
  },
  fonts: {
    team: { family: 'Open Sans', weight: '700', maxSize: 28, minSize: 12 },
    score: { family: 'Oxanium', weight: '700', maxSize: 34, minSize: 20 },
  },
  colors: { text: '#ffffff' },
};
