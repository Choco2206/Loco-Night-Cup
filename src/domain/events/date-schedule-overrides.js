'use strict';

// One-off start in the night of December 24 to December 25 (Europe/Berlin).
// The weekday's recurring profile remains unchanged.
function getDateScheduleOverride(eventKey, eventDate) {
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
