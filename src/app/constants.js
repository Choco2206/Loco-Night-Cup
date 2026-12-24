'use strict';

const { SEASONAL_CUP_NAME } = require('../domain/events/bomber-x-loco-config');

const { GTA_CUP_KEY } = require('../domain/events/loco-gta-cup-config');

const RULES_FORUM_CHANNEL_ID = '1571156165596028948';

const EVENT_KEYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'bomber_halloween',
  GTA_CUP_KEY,
];

const EVENT_LABELS = {
  monday: 'Montag',
  tuesday: 'Dienstag',
  wednesday: 'Mittwoch',
  thursday: 'Donnerstag',
  friday: 'Freitag',
  saturday: 'Samstag',
  sunday: 'Sonntag',
  bomber_halloween: SEASONAL_CUP_NAME,
  [GTA_CUP_KEY]: 'Loco GTA VI Cup',
};

const GROUP_KEYS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P'];
const TOURNAMENT_FORMAT_SIZES = [8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64];

const LEAGUE_PHASE_FORMATS = {
  14: { size: 14, matchdays: 4, matchesPerDay: 7, totalMatches: 28, qualifiedCount: 8 },
  18: { size: 18, matchdays: 4, matchesPerDay: 9, totalMatches: 36, qualifiedCount: 8 },
  // Retained for already drawn 20-team leagues across a deployment.
  20: { size: 20, matchdays: 4, matchesPerDay: 10, totalMatches: 40, qualifiedCount: 8 },
};
const LEAGUE_PHASE_VIDEO_CHANNEL_NAME = 'größenvideo-ligaphase';

function isLeaguePhaseTestFormat(format) {
  return [14, 18].includes(Number(format));
}

const TOURNAMENT_FORMATS = {
  8: { groupCount: 2, qualifiedCount: 4, bestThirds: 0, firstRoundKey: 'semi_final', rule: 'top2' },
  12: { groupCount: 3, qualifiedCount: 8, bestThirds: 2, firstRoundKey: 'quarter_final', rule: 'top2_plus_2_best_thirds' },
  14: { groupCount: 4, groupSizes: [4, 4, 3, 3], qualifiedCount: 8, bestThirds: 0, firstRoundKey: 'quarter_final', rule: 'top2' },
  16: { groupCount: 4, qualifiedCount: 8, bestThirds: 0, firstRoundKey: 'quarter_final', rule: 'top2' },
  18: { groupCount: 4, groupSizes: [5, 5, 4, 4], qualifiedCount: 8, bestThirds: 0, firstRoundKey: 'quarter_final', rule: 'top2' },
  20: { groupCount: 5, qualifiedCount: 16, bestThirds: 5, bestFourths: 1, firstRoundKey: 'round_of_16', rule: 'top2_plus_5_best_thirds_plus_1_best_fourth' },
  24: { groupCount: 6, qualifiedCount: 16, bestThirds: 4, firstRoundKey: 'round_of_16', rule: 'top2_plus_4_best_thirds' },
  28: { groupCount: 7, qualifiedCount: 16, bestThirds: 2, firstRoundKey: 'round_of_16', rule: 'top2_plus_2_best_thirds' },
  32: { groupCount: 8, qualifiedCount: 16, bestThirds: 0, firstRoundKey: 'round_of_16', rule: 'top2' },
  36: { groupCount: 9, qualifiedCount: 32, bestThirds: 9, bestFourths: 5, firstRoundKey: 'round_of_32', rule: 'top2_plus_9_best_thirds_plus_5_best_fourths' },
  40: { groupCount: 10, qualifiedCount: 32, bestThirds: 10, bestFourths: 2, firstRoundKey: 'round_of_32', rule: 'top2_plus_10_best_thirds_plus_2_best_fourths' },
  44: { groupCount: 11, qualifiedCount: 32, bestThirds: 10, bestFourths: 0, firstRoundKey: 'round_of_32', rule: 'top2_plus_10_best_thirds' },
  48: { groupCount: 12, qualifiedCount: 32, bestThirds: 8, bestFourths: 0, firstRoundKey: 'round_of_32', rule: 'top2_plus_8_best_thirds' },
  52: { groupCount: 13, qualifiedCount: 32, bestThirds: 6, bestFourths: 0, firstRoundKey: 'round_of_32', rule: 'top2_plus_6_best_thirds' },
  56: { groupCount: 14, qualifiedCount: 32, bestThirds: 4, bestFourths: 0, firstRoundKey: 'round_of_32', rule: 'top2_plus_4_best_thirds' },
  60: { groupCount: 15, qualifiedCount: 32, bestThirds: 2, bestFourths: 0, firstRoundKey: 'round_of_32', rule: 'top2_plus_2_best_thirds' },
  64: { groupCount: 16, qualifiedCount: 32, bestThirds: 0, bestFourths: 0, firstRoundKey: 'round_of_32', rule: 'top2' },
};

const KNOCKOUT_ROUNDS = [
  'round_of_32',
  'round_of_16',
  'quarter_final',
  'semi_final',
  'third_place',
  'final',
];

const EVENT_STATUSES = [
  'idle',
  'checkin',
  'checkin_open',
  'deadline_reached',
  'checkin_closed',
  'draw_ready',
  'groups',
  'groups_running',
  'league_phase',
  'knockout',
  'ceremony',
  'completed',
  'cancelled',
  'reset',
];

const TEAM_STATUSES = ['active', 'leaderless', 'suspended', 'deleted'];
const REGISTRATION_STATUSES = ['complete', 'incomplete'];
const BAN_STATUSES = ['active', 'expired', 'revoked'];
const BAN_REASONS = [
  'late_withdrawal',
  'no_show',
  'left_tournament',
  'disrespect',
  'admin_other',
];

const EVENT_PROFILE_BY_KEY = {
  monday: 'weekend_night',
  tuesday: 'weekend_night',
  wednesday: 'weekend_night',
  thursday: 'weekend_night',
  friday: 'weekend_late_night',
  saturday: 'weekend_late_night',
  sunday: 'weekend_night',
  bomber_halloween: 'weekend_late_night',
  [GTA_CUP_KEY]: 'weekend_late_night',
};

const DATA_VERSION = 1;

module.exports = {
  RULES_FORUM_CHANNEL_ID,
  BAN_REASONS,
  BAN_STATUSES,
  DATA_VERSION,
  EVENT_KEYS,
  EVENT_LABELS,
  EVENT_PROFILE_BY_KEY,
  EVENT_STATUSES,
  GROUP_KEYS,
  KNOCKOUT_ROUNDS,
  LEAGUE_PHASE_FORMATS,
  LEAGUE_PHASE_VIDEO_CHANNEL_NAME,
  REGISTRATION_STATUSES,
  TEAM_STATUSES,
  TOURNAMENT_FORMAT_SIZES,
  TOURNAMENT_FORMATS,
  isLeaguePhaseTestFormat,
};
