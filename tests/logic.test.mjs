// Unit tests for the shared business rules (fraud checks, duplicates, streaks, badges).
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateDrop } from '../public/src/shared/fraud.js';
import { findDuplicate, canTransition } from '../public/src/shared/reports.js';
import { updateStreak, liveStreak, computeBadges, wardRisk } from '../public/src/shared/engagement.js';
import { dayKey, haversine, hamming } from '../public/src/shared/util.js';
import { challengeProgress, weekStart, weekKey, redeemCode, redemptions, claimKind } from '../public/src/shared/challenges.js';

const rules = JSON.parse(fs.readFileSync(new URL('../public/rules.json', import.meta.url)));
const seed = JSON.parse(fs.readFileSync(new URL('../public/data/seed.json', import.meta.url)));
const item = (id) => rules.items.find((i) => i.id === id);
const bin = (id) => seed.bins.find((b) => b.id === id);
const NOW = new Date('2026-11-20T10:00:00').getTime();
const at = (b, dLat = 0) => ({ lat: b.lat + dLat, lng: b.lng, accuracy: 5 });

test('correct item in the right bin at the bin earns the item points', () => {
  const r = validateDrop({ now: NOW, item: item('banana_peel'), bin: bin('BIN-A-G1'), rules, loc: at(bin('BIN-A-G1')) });
  assert.equal(r.ok, true);
  assert.equal(r.points, 10);
  assert.deepEqual(r.reasons, []);
});

test('hazardous items earn more and need the red bin', () => {
  const ok = validateDrop({ now: NOW, item: item('battery'), bin: bin('BIN-H-R1'), rules, loc: at(bin('BIN-H-R1')) });
  assert.equal(ok.ok, true);
  assert.equal(ok.points, 20);
  const bad = validateDrop({ now: NOW, item: item('battery'), bin: bin('BIN-H-G1'), rules, loc: at(bin('BIN-H-G1')) });
  assert.equal(bad.ok, false);
  assert.equal(bad.reasons[0], 'wrong_bin');
  assert.equal(bad.points, 0);
});

test('geofence: too far from the bin fails, with the measured distance', () => {
  const r = validateDrop({ now: NOW, item: item('banana_peel'), bin: bin('BIN-A-G1'), rules, loc: at(bin('BIN-A-G1'), 0.01) });
  assert.ok(r.reasons.includes('geofence'));
  assert.ok(r.distance > 1000);
});

test('no location means no points', () => {
  const r = validateDrop({ now: NOW, item: item('banana_peel'), bin: bin('BIN-A-G1'), rules, loc: null });
  assert.ok(r.reasons.includes('no_location'));
  assert.equal(r.ok, false);
});

test('cooldown: the same item again within 3 minutes is rejected, a different item is fine', () => {
  const history = [{ t: NOW - 60e3, itemId: 'banana_peel', hash: null, ok: true, pts: 10 }];
  const same = validateDrop({ now: NOW, item: item('banana_peel'), bin: bin('BIN-A-G1'), rules, history, loc: at(bin('BIN-A-G1')) });
  assert.ok(same.reasons.includes('cooldown'));
  const other = validateDrop({ now: NOW, item: item('eggshell'), bin: bin('BIN-A-G1'), rules, history: [{ ...history[0], t: NOW - 30e3 }], loc: at(bin('BIN-A-G1')) });
  assert.equal(other.reasons.includes('cooldown'), false);
});

test('velocity: two drops within 8 seconds are rejected', () => {
  const history = [{ t: NOW - 3e3, itemId: 'eggshell', hash: null, ok: true, pts: 10 }];
  const r = validateDrop({ now: NOW, item: item('banana_peel'), bin: bin('BIN-A-G1'), rules, history, loc: at(bin('BIN-A-G1')) });
  assert.ok(r.reasons.includes('too_fast'));
});

test('duplicate image: a near-identical photo hash within 24h is rejected; a very different one is fine', () => {
  const history = [{ t: NOW - 3600e3, itemId: 'eggshell', hash: 'f0f0f0f0f0f0f0f0', ok: true, pts: 10 }];
  const same = validateDrop({ now: NOW, item: item('banana_peel'), bin: bin('BIN-A-G1'), rules, history, imageHash: 'f0f0f0f0f0f0f0f1', loc: at(bin('BIN-A-G1')) });
  assert.ok(same.reasons.includes('duplicate_image'));
  const diff = validateDrop({ now: NOW, item: item('banana_peel'), bin: bin('BIN-A-G1'), rules, history, imageHash: '0f0f0f0f0f0f0f0f', loc: at(bin('BIN-A-G1')) });
  assert.equal(diff.reasons.includes('duplicate_image'), false);
});

test('daily cap: once 60 points are earned today, further drops earn nothing', () => {
  const history = Array.from({ length: 6 }, (_, i) => ({ t: NOW - (i + 1) * 600e3, itemId: 'x' + i, hash: null, ok: true, pts: 10 }));
  const r = validateDrop({ now: NOW, item: item('banana_peel'), bin: bin('BIN-A-G1'), rules, history, loc: at(bin('BIN-A-G1')) });
  assert.ok(r.reasons.includes('daily_cap'));
  assert.equal(r.earnedToday, 60);
});

test('a failed (wrong bin) attempt does not block an immediate correct retry', () => {
  const history = [{ t: NOW - 2e3, itemId: 'banana_peel', hash: null, ok: false, pts: 0 }];
  const r = validateDrop({ now: NOW, item: item('banana_peel'), bin: bin('BIN-A-G1'), rules, history, loc: at(bin('BIN-A-G1')) });
  assert.equal(r.ok, true);
});

test('unknown item / bin are rejected cleanly', () => {
  assert.deepEqual(validateDrop({ now: NOW, item: null, bin: bin('BIN-A-G1'), rules }).reasons, ['unknown_item']);
  assert.deepEqual(validateDrop({ now: NOW, item: item('eggshell'), bin: null, rules }).reasons, ['unknown_bin']);
});

test('duplicate reports: nearby, same landmark, and same photo are caught; resolved ones are not', () => {
  const base = { id: 'R-1', userId: 'u1', type: 'overflow', ward: 'block-a', status: 'Submitted', loc: { lat: 23.0778, lng: 76.8502 }, landmark: 'Block A gate', imageHash: 'aaaaaaaaaaaaaaaa', createdAt: NOW - 3600e3 };
  const near = findDuplicate([base], { userId: 'u2', type: 'overflow', ward: 'block-a', loc: { lat: 23.07783, lng: 76.85022 }, landmark: '', imageHash: null }, NOW, rules);
  assert.equal(near && near.reason, 'nearby');
  const lm = findDuplicate([base], { userId: 'u2', type: 'overflow', ward: 'block-a', loc: null, landmark: '  block a GATE! ', imageHash: null }, NOW, rules);
  assert.equal(lm && lm.reason, 'landmark');
  const photo = findDuplicate([{ ...base, status: 'Resolved' }], { userId: 'u1', type: 'dumping', ward: 'hostel', loc: null, landmark: 'x', imageHash: 'aaaaaaaaaaaaaaab' }, NOW, rules);
  assert.equal(photo && photo.reason, 'same_photo');
  const resolved = findDuplicate([{ ...base, status: 'Resolved' }], { userId: 'u2', type: 'overflow', ward: 'block-a', loc: base.loc, landmark: '', imageHash: null }, NOW, rules);
  assert.equal(resolved, null);
  const otherType = findDuplicate([base], { userId: 'u2', type: 'dumping', ward: 'block-a', loc: base.loc, landmark: '', imageHash: null }, NOW, rules);
  assert.equal(otherType, null);
});

test('report status transitions follow Submitted -> In Review -> Resolved', () => {
  assert.equal(canTransition('Submitted', 'In Review'), true);
  assert.equal(canTransition('In Review', 'Resolved'), true);
  assert.equal(canTransition('Submitted', 'Resolved'), false);
  assert.equal(canTransition('Resolved', 'Submitted'), false);
  assert.equal(canTransition('Submitted', 'Rejected'), true);
});

test('streaks: consecutive days grow, a gap resets, display drops to 0 after a missed day', () => {
  const day = (n) => NOW + n * 864e5;
  let s = updateStreak(null, day(0));
  assert.deepEqual(s, { count: 1, last: dayKey(day(0)) });
  assert.equal(updateStreak(s, day(0)).count, 1);
  s = updateStreak(s, day(1));
  s = updateStreak(s, day(2));
  assert.equal(s.count, 3);
  assert.equal(liveStreak(s, day(3)), 3);
  assert.equal(liveStreak(s, day(4)), 0);
  assert.equal(updateStreak(s, day(5)).count, 1);
});

test('badges and ward risk', () => {
  const b = computeBadges({ okDrops: 10, streak: 3, specialDrops: 3, quizCorrect: 10, reports: 1, capReached: true });
  assert.deepEqual(b, ['first_drop', 'ten_drops', 'streak_3', 'hazard_hero', 'quiz_master', 'reporter', 'cap_hit']);
  assert.equal(wardRisk(0.6, 0), 'high');
  assert.equal(wardRisk(0.9, 3), 'high');
  assert.equal(wardRisk(0.75, 0), 'medium');
  assert.equal(wardRisk(0.9, 1), 'medium');
  assert.equal(wardRisk(0.9, 0), 'low');
});

test('helpers: haversine and hamming', () => {
  assert.ok(Math.abs(haversine({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }) - 111195) < 200);
  assert.equal(hamming('ff', 'f0'), 4);
  assert.equal(hamming('ff', 'fff'), 64);
});

test('weeks start on Monday', () => {
  const wed = new Date('2026-11-25T15:00:00').getTime();
  assert.equal(weekStart(wed).getDay(), 1);
  assert.equal(weekKey(wed), '2026-11-23');
  assert.equal(weekKey(new Date('2026-11-29T23:00:00').getTime()), '2026-11-23'); // Sunday
  assert.equal(weekKey(new Date('2026-11-30T00:10:00').getTime()), '2026-11-30'); // next Monday
});

test('challenge progress: personal, special, reports, community and claim rules', () => {
  const now = new Date('2026-11-25T12:00:00').getTime();
  const defs = seed.challenges;
  const cat = (id) => rules.items.find((i) => i.id === id)?.category;
  const drop = (id, daysAgo, extra = {}) => ({ t: now - daysAgo * 864e5, itemId: id, ok: true, ...extra });
  const base = { now, userId: 'u1', reports: [], categoryOf: cat, campusOk: 100, ledger: [] };
  const get = (res, id) => res.find((c) => c.id === id);

  let r = challengeProgress(defs, { ...base, drops: [drop('banana_peel', 0), drop('battery', 1), drop('battery', 1.1), drop('eggshell', 6)] });
  assert.equal(get(r, 'week-sorter').progress, 3); // the 6-days-ago drop is last week
  assert.equal(get(r, 'week-hazard').progress, 2);
  assert.equal(get(r, 'week-hazard').claimable, true);
  assert.equal(get(r, 'week-sorter').claimable, false);
  assert.equal(get(r, 'campus-goal').done, false);

  // failed spot checks and failed drops do not count
  r = challengeProgress(defs, { ...base, drops: [drop('battery', 0, { spot: 'failed' }), drop('battery', 0, { ok: false })] });
  assert.equal(get(r, 'week-hazard').progress, 0);

  // reports count only mine, this week
  r = challengeProgress(defs, { ...base, drops: [], reports: [{ userId: 'u1', createdAt: now - 3600e3 }, { userId: 'u2', createdAt: now }] });
  assert.equal(get(r, 'week-reporter').done, true);

  // community goal: done but needs at least one own drop to claim; claimed once
  const goal = defs.find((c) => c.id === 'campus-goal').target;
  r = challengeProgress(defs, { ...base, campusOk: goal + 5, drops: [] });
  assert.equal(get(r, 'campus-goal').done, true);
  assert.equal(get(r, 'campus-goal').claimable, false);
  r = challengeProgress(defs, { ...base, campusOk: goal + 5, drops: [drop('eggshell', 0)] });
  assert.equal(get(r, 'campus-goal').claimable, true);
  r = challengeProgress(defs, { ...base, campusOk: goal + 5, drops: [drop('eggshell', 0)], ledger: [{ kind: claimKind('campus-goal', weekKey(now)) }] });
  assert.equal(get(r, 'campus-goal').claimed, true);
  assert.equal(get(r, 'campus-goal').claimable, false);
});

test('voucher codes are stable per redemption and listed from the ledger', () => {
  const a = redeemCode('u1', 1000, 'sapling');
  assert.match(a, /^SR-[0-9A-Z]{6}$/);
  assert.equal(a, redeemCode('u1', 1000, 'sapling'));
  assert.notEqual(a, redeemCode('u1', 1001, 'sapling'));
  const list = redemptions('u1', [{ kind: 'quiz', t: 1, pts: 5 }, { kind: 'redeem:sapling', t: 1000, pts: -200 }]);
  assert.deepEqual(list, [{ id: 'sapling', t: 1000, cost: 200, code: a }]);
});
