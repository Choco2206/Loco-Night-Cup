'use strict';

// One-off start in the night of December 24 to December 25 (Europe/Berlin).
// The weekday's recurring profile remains unchanged.
function getDateScheduleOverride(eventKey, eventDate) {
  if (eventKey === 'thursday' && eventDate === '2026-12-31') {
    return {
      deadlineTime: '02:30', lateWindowUntilTime: '02:45',
      drawTime: '02:50', tournamentStartTime: '03:00',
      deadlineIsNextDay: true, lateWindowIsNextDay: true,
      drawIsNextDay: true, startIsNextDay: true,
    };
  }
  if (eventKey === 'wednesday' && eventDate === '2026-12-30') {
    return {
      deadlineTime: '23:15',
      lateWindowUntilTime: '23:30',
      drawTime: '23:35',
      tournamentStartTime: '23:45',
      deadlineIsNextDay: false,
      lateWindowIsNextDay: false,
      drawIsNextDay: false,
      startIsNextDay: false,
    };
  }
  if (eventKey !== 'thursday' || eventDate !== '2026-12-24') return null;
  return {
    deadlineTime: '23:45',
    lateWindowUntilTime: '00:00',
    drawTime: '00:05',
    tournamentStartTime: '00:15',
    deadlineIsNextDay: false,
    lateWindowIsNextDay: true,
    drawIsNextDay: true,
    startIsNextDay: true,
  };
}

module.exports = { getDateScheduleOverride };
