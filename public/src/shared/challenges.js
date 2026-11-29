// Weekly challenges and partner-reward helpers. Pure functions, shared by the browser and the Node backend.
import { dayKey } from './util.js';

const SPECIAL = ['ewaste', 'hazardous', 'domestic_hazardous'];

/** Monday 00:00 (local) of the week containing ts. */
export function weekStart(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}
export const weekKey = (ts) => dayKey(weekStart(ts).getTime());

export function daysLeftInWeek(ts) {
  const end = weekStart(ts);
  end.setDate(end.getDate() + 7);
  return Math.max(1, Math.ceil((end.getTime() - ts) / 864e5));
}

/** Ledger kind used to remember that a challenge bonus was claimed in a given week. */
export const claimKind = (id, wk) => `challenge:${id}:${wk}`;

/**
 * Progress for every challenge this week.
 * ctx: { now, userId, drops:[{t,itemId,ok,spot}], reports:[{userId,createdAt}], categoryOf(itemId), campusOk, ledger:[{kind}] }
 */
export function challengeProgress(defs, ctx) {
  const wk = weekKey(ctx.now);
  const from = weekStart(ctx.now).getTime();
  const myOk = ctx.drops.filter((d) => d.ok && d.spot !== 'failed' && d.t >= from);
  const mine = {
    ok_drops: myOk.length,
    special_drops: myOk.filter((d) => SPECIAL.includes(ctx.categoryOf(d.itemId))).length,
    reports: ctx.reports.filter((r) => r.userId === ctx.userId && r.createdAt >= from).length,
  };
  const claimed = new Set(ctx.ledger.map((l) => l.kind));
  return defs.map((c) => {
    const community = c.scope === 'community';
    const progress = community ? ctx.campusOk : mine[c.metric] || 0;
    const done = progress >= c.target;
    const isClaimed = claimed.has(claimKind(c.id, wk));
    return {
      id: c.id, scope: c.scope, name: c.name, desc: c.desc, target: c.target, bonus: c.bonus,
      progress: Math.min(progress, c.target), done, claimed: isClaimed,
      claimable: done && !isClaimed && (!community || myOk.length >= 1),
    };
  });
}

/** Short voucher code derived from who/when/what, so it needs no extra storage. */
export function redeemCode(userId, t, rewardId) {
  let h = 2166136261;
  const s = `${userId}|${t}|${rewardId}`;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return 'SR-' + h.toString(36).toUpperCase().padStart(7, '0').slice(0, 6);
}

/** Past redemptions from the points ledger (entries with kind "redeem:<rewardId>"). */
export function redemptions(userId, ledger) {
  return ledger
    .filter((l) => String(l.kind).startsWith('redeem:'))
    .map((l) => {
      const id = l.kind.slice(7);
      return { id, t: l.t, cost: -l.pts, code: redeemCode(userId, l.t, id) };
    })
    .sort((a, b) => b.t - a.t);
}
