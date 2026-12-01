'use strict';

function assertCanLockEvent(event) {
  if (!['checkin', 'checkin_open', 'idle', 'deadline_reached', 'checkin_closed', 'draw_ready'].includes(event.status)) {
    throw new Error('Format-Lock ist nur vor der Gruppenphase möglich.');
  }

  if (event.format?.lockedAt) {
    throw new Error('Das Format ist bereits gelockt.');
  }

  if (event.groups?.status && event.groups.status !== 'not_created') {
    throw new Error('Gruppen wurden für dieses Event bereits erstellt.');
  }
}

function assertGroupsHaveSlots(groups, expectedSlots = 4) {
  const groupList = Object.values(groups || {});
  const byeCounts = [];

  if (Array.isArray(expectedSlots) && groupList.length !== expectedSlots.length) {
    throw new Error('Die Anzahl der Gruppen stimmt nicht mit dem Turnierformat überein.');
  }

  for (const [index, group] of groupList.entries()) {
    const groupSize = Array.isArray(expectedSlots) ? expectedSlots[index] : expectedSlots;
    if (!Array.isArray(group.slots) || group.slots.length !== groupSize) {
      throw new Error(`Gruppe ${group.groupKey} muss genau ${groupSize} Slots haben.`);
    }

    byeCounts.push(group.slots.filter(slot => slot.type === 'bye').length);
  }

  if (!byeCounts.length) return;

  const totalByeCount = byeCounts.reduce((sum, count) => sum + count, 0);
  const minimumByeCount = Math.min(...byeCounts);
  const maximumByeCount = Math.max(...byeCounts);

  if (totalByeCount <= groupList.length && maximumByeCount > 1) {
    throw new Error('Freilose müssen auf unterschiedliche Gruppen verteilt werden.');
  }

  if (maximumByeCount - minimumByeCount > 1) {
    throw new Error('Freilose müssen möglichst gleichmäßig auf die Gruppen verteilt werden.');
  }
}

function assertGroupsHaveFourSlots(groups) {
  return assertGroupsHaveSlots(groups, 4);
}

module.exports = {
  assertCanLockEvent,
  assertGroupsHaveFourSlots,
  assertGroupsHaveSlots,
};
