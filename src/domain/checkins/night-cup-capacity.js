'use strict';

const MAX_NIGHT_CUP_TEAMS = 64;

// Open four more display slots when only two of the current slots remain.
// This does not change the playable field, which is chosen at format lock.
function nightCupDisplaySlots(participantCount, lockedSize = null) {
  if (lockedSize) return Math.max(32, Math.min(MAX_NIGHT_CUP_TEAMS, Number(lockedSize)));
  let slots = 32;
  for (let next = 36; next <= MAX_NIGHT_CUP_TEAMS; next += 4) {
    if (Number(participantCount) >= next - 6) slots = next;
  }
  return slots;
}

module.exports = { MAX_NIGHT_CUP_TEAMS, nightCupDisplaySlots };
