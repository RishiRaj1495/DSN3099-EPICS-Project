// Citizen-report helpers: duplicate detection + status transitions. Shared with the backend.
import { haversine, hamming } from './util.js';

export const STATUSES = ['Submitted', 'In Review', 'Resolved', 'Rejected'];
export const OPEN_STATUSES = ['Submitted', 'In Review'];

const TRANSITIONS = {
  Submitted: ['In Review', 'Rejected'],
  'In Review': ['Resolved', 'Rejected', 'Submitted'],
  Resolved: [],
  Rejected: [],
};

export const canTransition = (from, to) => from === to || (TRANSITIONS[from] || []).includes(to);

export function normLandmark(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9ऀ-ॿ ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Is `cand` a duplicate of something already reported?
 * cand: {userId,type,ward,loc|null,landmark,imageHash|null}
 * Returns {id, reason} or null.
 *   reason = 'nearby' | 'landmark' | 'same_photo'
 */
export function findDuplicate(existing, cand, now, rules) {
  const r = rules.reports;
  const lm = normLandmark(cand.landmark);
  for (const x of existing) {
    const open = OPEN_STATUSES.includes(x.status);

    // Same user re-sending the same photo (any status) within the window.
    if (
      cand.imageHash &&
      x.imageHash &&
      x.userId === cand.userId &&
      now - x.createdAt < r.photoWindowDays * 864e5 &&
      hamming(x.imageHash, cand.imageHash) <= r.photoHashDistance
    )
      return { id: x.id, reason: 'same_photo' };

    if (!open || x.type !== cand.type) continue;

    if (cand.loc && x.loc && haversine(cand.loc, x.loc) <= r.duplicateRadiusMeters) {
      return { id: x.id, reason: 'nearby' };
    }
    if (lm && x.ward === cand.ward && normLandmark(x.landmark) === lm) {
      return { id: x.id, reason: 'landmark' };
    }
  }
  return null;
}
