// Business logic of the API. It imports the SAME shared modules the browser uses (public/src/shared),
// so the anti-fraud rules, badges and duplicate detection behave identically in demo mode and in production.
import { validateDrop } from '../public/src/shared/fraud.js';
import { computeBadges, updateStreak, liveStreak, wardRisk } from '../public/src/shared/engagement.js';
import { findDuplicate, canTransition, OPEN_STATUSES } from '../public/src/shared/reports.js';
import { dayKey, mulberry32, clamp } from '../public/src/shared/util.js';
import { challengeProgress, weekKey, daysLeftInWeek, claimKind, redeemCode, redemptions } from '../public/src/shared/challenges.js';

const SPECIAL = ['ewaste', 'hazardous', 'domestic_hazardous'];

export class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}

export function createService({ store, rules, seed, random = Math.random }) {
  const itemOf = (id) => rules.items.find((i) => i.id === id);
  const lastDays = (n) => Array.from({ length: n }, (_, i) => dayKey(Date.now() - (n - 1 - i) * 864e5));

  async function seedIfEmpty() {
    if (await store.hasReports()) return;
    const now = Date.now();
    for (const r of seed.reports) {
      const created = now - r.hoursAgo * 3600e3;
      const updated = now - Math.max(1, r.hoursAgo - 4) * 3600e3;
      const history = [{ t: created, status: 'Submitted', by: 'citizen' }];
      if (r.status !== 'Submitted') history.push({ t: updated, status: r.status, by: 'authority' });
      await store.addReport({
        id: r.id, userId: 'seed', type: r.type, ward: r.ward, note: r.note, landmark: r.landmark,
        loc: { lat: r.lat, lng: r.lng }, photo: null, imageHash: null, status: r.status, assignee: r.assignee,
        adminNote: r.status === 'Resolved' ? 'Bin emptied and area cleaned.' : '', supporters: r.supporters, supportedBy: [],
        createdAt: created, updatedAt: updated, history,
      });
    }
    // Deterministic sample history so the dashboard has something to show on day one.
    const rows = [];
    for (let d = 13; d >= 0; d--) {
      const date = dayKey(now - d * 864e5);
      const dayNum = Math.floor(Date.parse(date) / 864e5);
      seed.wards.forEach((w, wi) => {
        const rnd = mulberry32(wi * 1009 + dayNum);
        const attempts = 18 + Math.floor(rnd() * 30);
        const rate = clamp(w.baseRate + (13 - d) * 0.003 + (rnd() - 0.5) * 0.06, 0.4, 0.98);
        rows.push({ date, ward: w.id, attempts, ok: Math.round(attempts * rate) });
      });
    }
    await store.setDaily(rows);
  }

  async function buildMe(userId) {
    const user = await store.ensureUser(userId, { ward: seed.wards[0].id });
    const [drops, quizDays, ledger, reports] = await Promise.all([
      store.userDrops(userId), store.quizAll(userId), store.ledger(userId), store.allReports(),
    ]);
    const ok = drops.filter((d) => d.ok);
    const perDay = {};
    ok.forEach((d) => { const k = dayKey(d.t); perDay[k] = (perDay[k] || 0) + d.pts; });
    const special = ok.filter((d) => SPECIAL.includes(itemOf(d.itemId)?.category)).length;
    const quizCorrect = quizDays.reduce((a, day) => a + Object.values(day).filter((x) => x.correct).length, 0);
    const myReports = reports.filter((r) => r.userId === userId).length;
    const streak = liveStreak(user.streak);
    return {
      id: user.id, name: user.name, ward: user.ward,
      points: ok.reduce((a, d) => a + d.pts, 0) + ledger.reduce((a, l) => a + l.pts, 0),
      todayPoints: perDay[dayKey(Date.now())] || 0,
      dailyCap: rules.engagement.dailyPointCap,
      streak: { count: streak, last: user.streak.last },
      badges: computeBadges({
        okDrops: ok.length, streak, specialDrops: special, quizCorrect, reports: myReports,
        capReached: Object.values(perDay).some((v) => v >= rules.engagement.dailyPointCap),
      }),
      counts: { drops: ok.length, reports: myReports, quizCorrect },
      redemptions: redemptions(userId, ledger),
    };
  }

  async function wardAgg(days) {
    const set = new Set(days);
    const rows = await store.dailyRows(days[0]);
    const map = new Map(seed.wards.map((w) => [w.id, { attempts: 0, ok: 0 }]));
    rows.forEach((r) => { if (set.has(r.date) && map.has(r.ward)) { const m = map.get(r.ward); m.attempts += r.attempts; m.ok += r.ok; } });
    return { map, rows: rows.filter((r) => set.has(r.date)) };
  }

  return {
    seedIfEmpty,
    getBins: async () => seed.bins,
    getWards: async () => seed.wards,
    getMe: buildMe,

    async updateProfile(userId, { name, ward } = {}) {
      const u = await store.ensureUser(userId, { ward: seed.wards[0].id });
      if (typeof name === 'string') u.name = name.trim().slice(0, 30);
      if (ward && seed.wards.some((w) => w.id === ward)) u.ward = ward;
      await store.saveUser(u);
      return buildMe(userId);
    },

    async getDrops(userId, limit = 8) {
      const d = await store.userDrops(userId);
      return d.slice(-Math.min(Math.max(Number(limit) || 8, 1), 50)).reverse();
    },

    async submitDrop(userId, { itemId, binId, imageHash = null, loc = null } = {}) {
      const now = Date.now();
      const item = itemOf(itemId);
      const bin = seed.bins.find((b) => b.id === binId);
      const user = await store.ensureUser(userId, { ward: seed.wards[0].id });
      const prior = await store.userDrops(userId);
      const history = prior.map((d) => ({ t: d.t, itemId: d.itemId, hash: d.hash, ok: d.ok, pts: d.pts }));
      const before = (await buildMe(userId)).badges;
      const cleanLoc = loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng) ? { lat: loc.lat, lng: loc.lng, accuracy: Number(loc.accuracy) || 0 } : null;
      const v = validateDrop({ now, item, bin, rules, history, imageHash, loc: cleanLoc });

      const spot = v.ok && random() < (rules.engagement.spotCheckRate || 0) ? 'pending' : null;
      await store.addDrop({
        id: crypto.randomUUID(), userId, t: now, itemId, binId, ward: bin ? bin.ward : user.ward,
        ok: v.ok, reasons: v.reasons, pts: v.points, hash: imageHash, distance: v.distance,
        spot: spot,
      });
      if (v.ok) { user.streak = updateStreak(user.streak, now); await store.saveUser(user); }
      if (item && bin) await store.bumpDaily(dayKey(now), bin.ward, !v.reasons.includes('wrong_bin'));

      const me = await buildMe(userId);
      return {
        ok: v.ok, reasons: v.reasons, points: v.points, distance: v.distance,
        expectedBin: item ? rules.categories[item.category].bin : null,
        actualBin: bin ? bin.color : null,
        streak: me.streak.count, newBadges: me.badges.filter((b) => !before.includes(b)), spotCheck: spot === 'pending', me,
      };
    },

    async getLeaderboard(userId) {
      const me = await buildMe(userId);
      const { map } = await wardAgg(lastDays(14));
      const wards = seed.wards.map((w) => {
        const a = map.get(w.id);
        return { id: w.id, name: w.name, points: w.basePoints + (w.id === me.ward ? me.points : 0), rate: a.attempts ? a.ok / a.attempts : null };
      }).sort((a, b) => b.points - a.points);
      const people = seed.people.map((p) => ({ name: p.name, ward: p.ward, points: p.points, me: false }))
        .concat([{ name: me.name || '', ward: me.ward, points: me.points, me: true }])
        .sort((a, b) => b.points - a.points);
      return { wards, people };
    },

    async getQuiz(userId) {
      const day = dayKey(Date.now());
      const n = rules.engagement.quizQuestionsPerDay;
      const start = (Math.floor(Date.parse(day) / 864e5) * n) % seed.quiz.length;
      const qs = Array.from({ length: n }, (_, i) => seed.quiz[(start + i) % seed.quiz.length]);
      return {
        day, perCorrect: rules.engagement.quizPointsPerCorrect,
        questions: qs.map((q) => ({ id: q.id, q: q.q, options: q.options })),
        answered: await store.quizDay(userId, day),
      };
    },

    async answerQuiz(userId, { qid, choice } = {}) {
      const day = dayKey(Date.now());
      const q = seed.quiz.find((x) => x.id === qid);
      if (!q) throw new HttpError(400, 'unknown_question');
      const prev = (await store.quizDay(userId, day))[qid];
      if (prev) return { correct: prev.correct, answer: q.answer, why: q.why, points: 0, me: await buildMe(userId) };
      const correct = choice === q.answer;
      await store.saveQuizAnswer(userId, day, qid, { choice, correct });
      const points = correct ? rules.engagement.quizPointsPerCorrect : 0;
      if (points) await store.addLedger({ userId, t: Date.now(), kind: 'quiz', pts: points });
      return { correct, answer: q.answer, why: q.why, points, me: await buildMe(userId) };
    },

    async listMyReports(userId) {
      return (await store.allReports()).filter((r) => r.userId === userId).sort((a, b) => b.createdAt - a.createdAt);
    },

    async submitReport(userId, { type, ward, note = '', photo = null, imageHash = null, loc = null, landmark = '' } = {}) {
      if (!['overflow', 'dumping'].includes(type)) throw new HttpError(400, 'bad_type');
      if (!seed.wards.some((w) => w.id === ward)) throw new HttpError(400, 'bad_ward');
      if (photo && String(photo).length > 1_500_000) throw new HttpError(413, 'photo_too_large');
      await store.ensureUser(userId, { ward: seed.wards[0].id });
      const now = Date.now();
      const existing = await store.allReports();
      const dup = findDuplicate(existing, { userId, type, ward, loc, landmark, imageHash }, now, rules);
      if (dup) {
        const ex = existing.find((r) => r.id === dup.id);
        if (ex && ex.userId !== userId && !ex.supportedBy.includes(userId)) {
          ex.supporters += 1; ex.supportedBy.push(userId);
          await store.saveReport(ex);
        }
        return { ok: true, duplicate: { id: dup.id, reason: dup.reason }, report: ex, points: 0, me: await buildMe(userId) };
      }
      const report = {
        id: await store.nextReportId(), userId, type, ward,
        note: String(note).slice(0, 400), landmark: String(landmark).slice(0, 80), loc, photo, imageHash,
        status: 'Submitted', assignee: null, adminNote: '', supporters: 1, supportedBy: [],
        createdAt: now, updatedAt: now, history: [{ t: now, status: 'Submitted', by: 'citizen' }],
      };
      await store.addReport(report);
      const today = dayKey(now);
      const awardedToday = (await store.ledger(userId)).filter((l) => l.kind === 'report' && dayKey(l.t) === today).length;
      let points = 0;
      if (awardedToday < rules.engagement.reportPointsPerDay) {
        points = rules.engagement.reportPoints;
        await store.addLedger({ userId, t: now, kind: 'report', pts: points });
      }
      return { ok: true, report, points, me: await buildMe(userId) };
    },

    async getChallenges(userId) {
      const now = Date.now();
      const wk = weekKey(now);
      const [drops, reports, ledger, daily] = await Promise.all([store.userDrops(userId), store.allReports(), store.ledger(userId), store.dailyRows(wk)]);
      const items = challengeProgress(seed.challenges, {
        now, userId, drops, reports, ledger,
        categoryOf: (id) => itemOf(id)?.category,
        campusOk: daily.filter((r) => r.date >= wk).reduce((a, r) => a + r.ok, 0),
      });
      return { week: wk, daysLeft: daysLeftInWeek(now), items };
    },

    async claimChallenge(userId, { id } = {}) {
      const { week, items } = await this.getChallenges(userId);
      const c = items.find((x) => x.id === id);
      if (!c) throw new HttpError(404, 'not_found');
      if (c.claimed) throw new HttpError(409, 'already_claimed');
      if (!c.claimable) throw new HttpError(409, 'not_complete');
      await store.addLedger({ userId, t: Date.now(), kind: claimKind(id, week), pts: c.bonus });
      return { ok: true, points: c.bonus, me: await buildMe(userId) };
    },

    async redeemReward(userId, { id } = {}) {
      const r = seed.partnerRewards.find((x) => x.id === id);
      if (!r) throw new HttpError(404, 'not_found');
      if ((await buildMe(userId)).points < r.cost) throw new HttpError(409, 'not_enough_points');
      const t = Date.now();
      await store.addLedger({ userId, t, kind: 'redeem:' + id, pts: -r.cost });
      return { ok: true, code: redeemCode(userId, t, id), me: await buildMe(userId) };
    },

    async adminListSpotChecks() {
      return (await store.allDrops(0))
        .filter((d) => d.spot)
        .map((d) => ({ id: d.id, t: d.t, itemId: d.itemId, binId: d.binId, ward: d.ward, pts: d.pts, spot: d.spot }))
        .sort((a, b) => b.t - a.t);
    },

    async adminSampleSpotCheck() {
      const pool = (await store.allDrops(Date.now() - 7 * 864e5)).filter((d) => d.ok && !d.spot);
      if (!pool.length) return { none: true };
      const d = pool[Math.floor(random() * pool.length)];
      await store.setDropSpot(d.id, 'pending');
      return { id: d.id };
    },

    async adminResolveSpotCheck(id, result) {
      const d = await store.getDrop(id);
      if (!d) throw new HttpError(404, 'not_found');
      if (d.spot !== 'pending') throw new HttpError(409, 'not_pending');
      if (result !== 'passed' && result !== 'failed') throw new HttpError(400, 'bad_result');
      await store.setDropSpot(id, result);
      if (result === 'failed' && d.pts) await store.addLedger({ userId: d.userId, t: Date.now(), kind: 'spot_fail:' + d.id, pts: -d.pts });
      return { ok: true };
    },

    async adminOverview() {
      const days = lastDays(14);
      const { map, rows } = await wardAgg(days);
      const reports = await store.allReports();
      const open = reports.filter((r) => OPEN_STATUSES.includes(r.status));
      const openByWard = {};
      open.forEach((r) => { openByWard[r.ward] = (openByWard[r.ward] || 0) + 1; });
      const wards = seed.wards.map((w) => {
        const a = map.get(w.id);
        const rate = a.attempts ? a.ok / a.attempts : null;
        const o = openByWard[w.id] || 0;
        return { id: w.id, name: w.name, lat: w.lat, lng: w.lng, attempts: a.attempts, rate, openReports: o, risk: wardRisk(rate, o) };
      });
      const trend = days.map((date) => {
        const r = rows.filter((x) => x.date === date);
        const attempts = r.reduce((s, x) => s + x.attempts, 0);
        const ok = r.reduce((s, x) => s + x.ok, 0);
        return { date, attempts, rate: attempts ? ok / attempts : null };
      });
      const total = wards.reduce((s, w) => s + w.attempts, 0);
      const totalOk = [...map.values()].reduce((s, a) => s + a.ok, 0);
      return {
        kpis: { rate: total ? totalOk / total : null, attemptsToday: trend[trend.length - 1].attempts, openReports: open.length },
        trend, wards,
        openReportPoints: open.filter((r) => r.loc).map((r) => ({ id: r.id, lat: r.loc.lat, lng: r.loc.lng })),
      };
    },

    async adminListReports({ status = '', ward = '', type = '', q = '' } = {}) {
      const needle = q.trim().toLowerCase();
      return (await store.allReports())
        .filter((r) => (!status || r.status === status) && (!ward || r.ward === ward) && (!type || r.type === type))
        .filter((r) => !needle || (r.id + ' ' + r.note + ' ' + r.landmark).toLowerCase().includes(needle))
        .sort((a, b) => b.createdAt - a.createdAt);
    },

    async adminUpdateReport(id, patch = {}) {
      const r = await store.getReport(id);
      if (!r) throw new HttpError(404, 'not_found');
      const now = Date.now();
      if (patch.assignee !== undefined) r.assignee = patch.assignee || null;
      let status = patch.status;
      if (!status && patch.assignee && r.status === 'Submitted') status = 'In Review';
      if (status && status !== r.status) {
        if (!canTransition(r.status, status)) throw new HttpError(409, 'bad_transition');
        r.status = status;
        r.history.push({ t: now, status, by: 'authority' });
      }
      if (patch.note !== undefined) r.adminNote = String(patch.note).slice(0, 300);
      r.updatedAt = now;
      await store.saveReport(r);
      return r;
    },
  };
}
