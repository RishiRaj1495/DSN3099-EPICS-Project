// Anti-fraud / drop validation. SINGLE SOURCE OF TRUTH:
// the browser (local adapter) and the Node backend both import this file,
// so the rules behave identically in demo mode and in production.
import { haversine, dayKey, hamming } from './util.js';

export const REASONS = [
  'unknown_item',
  'unknown_bin',
  'wrong_bin',
  'no_location',
  'geofence',
  'duplicate_image',
  'cooldown',
  'too_fast',
  'daily_cap',
];

/**
 * Decide whether a bin drop earns points.
 * @param {object} p
 * @param {number} p.now                 epoch ms
 * @param {object} p.item                rules.items[n]
 * @param {object} p.bin                 {id,color,lat,lng,radius?}
 * @param {object} p.rules               parsed rules.json
 * @param {Array}  p.history             this user's previous attempts [{t,itemId,hash,ok,pts}]
 * @param {string|null} p.imageHash      perceptual hash of the scanned photo (or null for manual picks)
 * @param {object|null} p.loc            {lat,lng,accuracy?}
 * @returns {{ok:boolean, reasons:string[], points:number, distance:number|null, earnedToday:number}}
 */
export function validateDrop({ now, item, bin, rules, history = [], imageHash = null, loc = null }) {
  if (!item) return { ok: false, reasons: ['unknown_item'], points: 0, distance: null, earnedToday: 0 };
  if (!bin) return { ok: false, reasons: ['unknown_bin'], points: 0, distance: null, earnedToday: 0 };

  const e = rules.engagement;
  const reasons = [];

  // 1. Right bin for this item?
  const expected = rules.categories[item.category]?.bin;
  if (bin.color !== expected) reasons.push('wrong_bin');

  // 2. Is the user physically at the bin? (geofence)
  let distance = null;
  if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') {
    reasons.push('no_location');
  } else {
    distance = Math.round(haversine(loc, bin));
    const radius = bin.radius ?? e.geofenceMeters;
    const slack = clamp0(loc.accuracy, e.maxAccuracySlackMeters ?? 30);
    if (distance > radius + slack) reasons.push('geofence');
  }

  // Only SUCCESSFUL drops count towards cooldown / duplicates / caps, so a
  // wrong-bin attempt can be corrected straight away.
  const good = history.filter((h) => h.ok);

  // 3. Same photo again?
  if (
    imageHash &&
    good.some(
      (h) =>
        h.hash &&
        now - h.t < e.duplicateWindowHours * 3600e3 &&
        hamming(h.hash, imageHash) <= e.duplicateHashDistance
    )
  )
    reasons.push('duplicate_image');

  // 4. Same item again too soon?
  if (good.some((h) => h.itemId === item.id && now - h.t < e.cooldownSeconds * 1000)) reasons.push('cooldown');

  // 5. Velocity limit across all items.
  if (good.some((h) => now - h.t < e.minSecondsBetweenDrops * 1000)) reasons.push('too_fast');

  // 6. Daily cap.
  const today = dayKey(now);
  const earnedToday = good.filter((h) => dayKey(h.t) === today).reduce((a, h) => a + (h.pts || 0), 0);
  if (earnedToday >= e.dailyPointCap) reasons.push('daily_cap');

  const ok = reasons.length === 0;
  return { ok, reasons, points: ok ? item.points : 0, distance, earnedToday };
}

function clamp0(v, max) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, max);
}
