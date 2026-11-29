// Streaks, badges and ward risk levels. Pure functions, shared with the backend.
import { dayKey } from './util.js';

export const BADGE_IDS = [
  'first_drop',
  'ten_drops',
  'streak_3',
  'streak_7',
  'hazard_hero',
  'quiz_master',
  'reporter',
  'cap_hit',
];

/**
 * stats: { okDrops, streak, specialDrops, quizCorrect, reports, capReached }
 * Returns the ids of badges earned.
 */
export function computeBadges(s) {
  const out = [];
  if (s.okDrops >= 1) out.push('first_drop');
  if (s.okDrops >= 10) out.push('ten_drops');
  if (s.streak >= 3) out.push('streak_3');
  if (s.streak >= 7) out.push('streak_7');
  if (s.specialDrops >= 3) out.push('hazard_hero');
  if (s.quizCorrect >= 10) out.push('quiz_master');
  if (s.reports >= 1) out.push('reporter');
  if (s.capReached) out.push('cap_hit');
  return out;
}

/** Advance a streak {count,last} for a successful drop at time `now`. */
export function updateStreak(streak, now) {
  const today = dayKey(now);
  const yesterday = dayKey(now - 864e5);
  const cur = streak || { count: 0, last: '' };
  if (cur.last === today) return cur;
  return { count: cur.last === yesterday ? cur.count + 1 : 1, last: today };
}

/** The streak a user should SEE right now (a missed day resets it to 0). */
export function liveStreak(streak, now = Date.now()) {
  if (!streak || !streak.last) return 0;
  return streak.last === dayKey(now) || streak.last === dayKey(now - 864e5) ? streak.count : 0;
}

/** Hotspot level for a ward from its segregation rate (0..1 or null) and open reports. */
export function wardRisk(rate, openReports) {
  if (rate == null) return openReports >= 1 ? 'medium' : 'low';
  if (rate < 0.7 || openReports >= 3) return 'high';
  if (rate < 0.82 || openReports >= 1) return 'medium';
  return 'low';
}
