// LOCAL adapter: the whole backend lives in localStorage, seeded with realistic sample data.
// Works with zero setup. It exposes the same interface as rest.js, so the views never know the difference.
// Every "server rule" (fraud checks, duplicate detection, badges) comes from src/shared/, the same files the real backend runs.
import CONFIG from '../../config.js';
import { loadRules } from '../rules.js';
import { settings } from '../settings.js';
import { loadSeed } from '../data.js';
import { validateDrop } from '../shared/fraud.js';
import { computeBadges, updateStreak, liveStreak, wardRisk } from '../shared/engagement.js';
import { findDuplicate, canTransition, OPEN_STATUSES } from '../shared/reports.js';
import { dayKey, mulberry32, clamp } from '../shared/util.js';
import { challengeProgress, weekKey, daysLeftInWeek, claimKind, redeemCode, redemptions } from '../shared/challenges.js';

const KEY = 'sortright:v2';
const ADMIN_FLAG = 'sortright:admin';
const SPECIAL = ['ewaste', 'hazardous', 'domestic_hazardous'];

let db = null;
let seed = null;
let rules = null;

function httpError(status, code) {
  const e = new Error(code);
  e.status = status;
  return e;
}

const uid = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);

/* ---------- persistence ---------- */

function readStore() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const d = JSON.parse(raw);
      if (d && d.v === 2) return d;
    }
  } catch {
    /* corrupt or blocked storage */
  }
  return null;
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
    return true;
  } catch {
    // Storage full: drop the oldest photos until it fits.
    for (const r of db.reports) {
      if (!r.photo) continue;
      r.photo = null;
      try {
        localStorage.setItem(KEY, JSON.stringify(db));
        return true;
      } catch {
        /* keep trimming */
      }
    }
    return false;
  }
}

/* ---------- seed data ---------- */

function buildReports(now) {
  return seed.reports.map((r) => {
    const created = now - r.hoursAgo * 3600e3;
    const updated = now - Math.max(1, r.hoursAgo - 4) * 3600e3;
    const history = [{ t: created, status: 'Submitted', by: 'citizen' }];
    if (r.status !== 'Submitted') history.push({ t: updated, status: r.status, by: 'authority' });
    return {
      id: r.id,
      userId: 'seed',
      type: r.type,
      ward: r.ward,
      note: r.note,
      landmark: r.landmark,
      loc: { lat: r.lat, lng: r.lng },
      photo: null,
      imageHash: null,
      status: r.status,
      assignee: r.assignee,
      adminNote: r.status === 'Resolved' ? 'Bin emptied and area cleaned.' : '',
      supporters: r.supporters,
      supportedBy: [],
      createdAt: created,
      updatedAt: updated,
      history,
    };
  });
}

/** Make sure every ward has a row for each of the last 14 days (deterministic sample history). */
function ensureDaily() {
  const now = Date.now();
  const have = new Set(db.daily.map((r) => r.date + '|' + r.ward));
  for (let d = 13; d >= 0; d--) {
    const date = dayKey(now - d * 864e5);
    const dayNum = Math.floor(Date.parse(date) / 864e5);
    seed.wards.forEach((w, wi) => {
      if (have.has(date + '|' + w.id)) return;
      const rnd = mulberry32(wi * 1009 + dayNum);
      const attempts = 18 + Math.floor(rnd() * 30);
      const rate = clamp(w.baseRate + (13 - d) * 0.003 + (rnd() - 0.5) * 0.06, 0.4, 0.98);
      db.daily.push({ date, ward: w.id, attempts, ok: Math.round(attempts * rate) });
    });
  }
  const cutoff = dayKey(now - 30 * 864e5);
  db.daily = db.daily.filter((r) => r.date >= cutoff);
}

function build() {
  const now = Date.now();
  db = {
    v: 2,
    me: { id: 'u-' + uid().slice(0, 8), name: '', ward: seed.wards[0].id, streak: { count: 0, last: '' } },
    drops: [],
    ledger: [],
    quiz: {},
    reports: buildReports(now),
    daily: [],
    seq: 106,
  };
  ensureDaily();
  persist();
}

/* ---------- derived state ---------- */

function myStats() {
  const ok = db.drops.filter((d) => d.ok);
  const special = ok.filter((d) => SPECIAL.includes(rules.items.find((i) => i.id === d.itemId)?.category)).length;
  const quizCorrect = Object.values(db.quiz).reduce((a, day) => a + Object.values(day).filter((x) => x.correct).length, 0);
  const perDay = {};
  ok.forEach((d) => {
    const k = dayKey(d.t);
    perDay[k] = (perDay[k] || 0) + d.pts;
  });
  return {
    ok,
    special,
    quizCorrect,
    reports: db.reports.filter((r) => r.userId === db.me.id).length,
    capReached: Object.values(perDay).some((v) => v >= rules.engagement.dailyPointCap),
    todayPoints: perDay[dayKey(Date.now())] || 0,
  };
}

function buildMe() {
  const s = myStats();
  const streak = liveStreak(db.me.streak);
  const points = s.ok.reduce((a, d) => a + d.pts, 0) + db.ledger.reduce((a, l) => a + l.pts, 0);
  return {
    id: db.me.id,
    name: db.me.name,
    ward: db.me.ward,
    points,
    todayPoints: s.todayPoints,
    dailyCap: rules.engagement.dailyPointCap,
    streak: { count: streak, last: db.me.streak.last },
    badges: computeBadges({
      okDrops: s.ok.length,
      streak,
      specialDrops: s.special,
      quizCorrect: s.quizCorrect,
      reports: s.reports,
      capReached: s.capReached,
    }),
    counts: { drops: s.ok.length, reports: s.reports, quizCorrect: s.quizCorrect },
    redemptions: redemptions(db.me.id, db.ledger),
  };
}

function lastDays(n) {
  const now = Date.now();
  const out = [];
  for (let d = n - 1; d >= 0; d--) out.push(dayKey(now - d * 864e5));
  return out;
}

function wardAgg(days) {
  const set = new Set(days);
  const map = new Map(seed.wards.map((w) => [w.id, { attempts: 0, ok: 0 }]));
  db.daily.forEach((r) => {
    if (set.has(r.date) && map.has(r.ward)) {
      const m = map.get(r.ward);
      m.attempts += r.attempts;
      m.ok += r.ok;
    }
  });
  return map;
}

/* ---------- the adapter ---------- */

const api = {
  name: 'local',

  async init() {
    rules = await loadRules();
    seed = await loadSeed();
    db = readStore();
    if (!db) build();
    else ensureDaily();
    persist();
  },

  async getBins() {
    return seed.bins;
  },
  async getWards() {
    return seed.wards;
  },
  async getTips() {
    return seed.tips;
  },
  async getMe() {
    return buildMe();
  },

  async updateProfile({ name, ward }) {
    if (typeof name === 'string') db.me.name = name.trim().slice(0, 30);
    if (ward && seed.wards.some((w) => w.id === ward)) db.me.ward = ward;
    persist();
    return buildMe();
  },

  async getDrops(limit = 8) {
    return db.drops.slice(-limit).reverse();
  },

  /** Validate and record a drop. Anti-fraud rules run here (server-side in REST mode). */
  async submitDrop({ itemId, binId, imageHash = null, loc = null }) {
    const now = Date.now();
    const item = rules.items.find((i) => i.id === itemId);
    const bin = seed.bins.find((b) => b.id === binId);
    const history = db.drops.map((d) => ({ t: d.t, itemId: d.itemId, hash: d.hash, ok: d.ok, pts: d.pts }));
    const before = buildMe().badges;
    const v = validateDrop({ now, item, bin, rules, history, imageHash, loc });

    const rec = {
      id: uid(),
      t: now,
      itemId,
      binId,
      ward: bin ? bin.ward : db.me.ward,
      ok: v.ok,
      reasons: v.reasons,
      pts: v.points,
      hash: imageHash,
      distance: v.distance,
      spot: v.ok && Math.random() < (rules.engagement.spotCheckRate || 0) ? 'pending' : null,
    };
    db.drops.push(rec);
    if (v.ok) db.me.streak = updateStreak(db.me.streak, now);

    // Community statistics: count the attempt; "correct" means the right bin (fraud rejections are not segregation errors).
    if (item && bin) {
      const date = dayKey(now);
      let row = db.daily.find((r) => r.date === date && r.ward === bin.ward);
      if (!row) {
        row = { date, ward: bin.ward, attempts: 0, ok: 0 };
        db.daily.push(row);
      }
      row.attempts += 1;
      if (!v.reasons.includes('wrong_bin')) row.ok += 1;
    }
    persist();

    const me = buildMe();
    return {
      ok: v.ok,
      reasons: v.reasons,
      points: v.points,
      distance: v.distance,
      expectedBin: item ? rules.categories[item.category].bin : null,
      actualBin: bin ? bin.color : null,
      streak: me.streak.count,
      newBadges: me.badges.filter((b) => !before.includes(b)),
      spotCheck: rec.spot === 'pending',
      me,
    };
  },

  async getLeaderboard() {
    const me = buildMe();
    const agg = wardAgg(lastDays(14));
    const wards = seed.wards
      .map((w) => {
        const a = agg.get(w.id);
        return {
          id: w.id,
          name: w.name,
          points: w.basePoints + (w.id === db.me.ward ? me.points : 0),
          rate: a.attempts ? a.ok / a.attempts : null,
        };
      })
      .sort((a, b) => b.points - a.points);
    const people = seed.people
      .map((p) => ({ name: p.name, ward: p.ward, points: p.points, me: false }))
      .concat([{ name: me.name || '', ward: db.me.ward, points: me.points, me: true }])
      .sort((a, b) => b.points - a.points);
    return { wards, people };
  },

  /* ----- quiz ----- */
  async getQuiz() {
    const day = dayKey(Date.now());
    const n = rules.engagement.quizQuestionsPerDay;
    const bank = seed.quiz;
    const start = (Math.floor(Date.parse(day) / 864e5) * n) % bank.length;
    const qs = Array.from({ length: n }, (_, i) => bank[(start + i) % bank.length]);
    return {
      day,
      perCorrect: rules.engagement.quizPointsPerCorrect,
      questions: qs.map((q) => ({ id: q.id, q: q.q, options: q.options })),
      answered: db.quiz[day] || {},
    };
  },

  async answerQuiz({ qid, choice }) {
    const day = dayKey(Date.now());
    const q = seed.quiz.find((x) => x.id === qid);
    if (!q) throw new Error('unknown_question');
    db.quiz[day] = db.quiz[day] || {};
    const prev = db.quiz[day][qid];
    if (prev) return { correct: prev.correct, answer: q.answer, why: q.why, points: 0, me: buildMe() };
    const correct = choice === q.answer;
    db.quiz[day][qid] = { choice, correct };
    const pts = correct ? rules.engagement.quizPointsPerCorrect : 0;
    if (pts) db.ledger.push({ t: Date.now(), kind: 'quiz', pts });
    persist();
    return { correct, answer: q.answer, why: q.why, points: pts, me: buildMe() };
  },

  /* ----- citizen reports ----- */
  async listMyReports() {
    return db.reports.filter((r) => r.userId === db.me.id).sort((a, b) => b.createdAt - a.createdAt);
  },

  async submitReport({ type, ward, note = '', photo = null, imageHash = null, loc = null, landmark = '' }) {
    const now = Date.now();
    const cand = { userId: db.me.id, type, ward, loc, landmark, imageHash };
    const dup = findDuplicate(db.reports, cand, now, rules);
    if (dup) {
      const ex = db.reports.find((r) => r.id === dup.id);
      if (ex && ex.userId !== db.me.id && !ex.supportedBy.includes(db.me.id)) {
        ex.supporters += 1;
        ex.supportedBy.push(db.me.id);
        persist();
      }
      return { ok: true, duplicate: { id: dup.id, reason: dup.reason }, report: ex, points: 0, me: buildMe() };
    }
    const report = {
      id: 'R-' + db.seq++,
      userId: db.me.id,
      type,
      ward,
      note: String(note).slice(0, 400),
      landmark: String(landmark).slice(0, 80),
      loc,
      photo,
      imageHash,
      status: 'Submitted',
      assignee: null,
      adminNote: '',
      supporters: 1,
      supportedBy: [],
      createdAt: now,
      updatedAt: now,
      history: [{ t: now, status: 'Submitted', by: 'citizen' }],
    };
    db.reports.push(report);
    const today = dayKey(now);
    const awardedToday = db.ledger.filter((l) => l.kind === 'report' && dayKey(l.t) === today).length;
    let points = 0;
    if (awardedToday < rules.engagement.reportPointsPerDay) {
      points = rules.engagement.reportPoints;
      db.ledger.push({ t: now, kind: 'report', pts: points });
    }
    persist();
    return { ok: true, report, points, me: buildMe() };
  },

  /* ----- weekly challenges and partner rewards ----- */
  async getChallenges() {
    const now = Date.now();
    const wk = weekKey(now);
    const campusOk = db.daily.filter((r) => r.date >= wk).reduce((a, r) => a + r.ok, 0);
    const items = challengeProgress(seed.challenges, {
      now,
      userId: db.me.id,
      drops: db.drops,
      reports: db.reports,
      categoryOf: (id) => rules.items.find((i) => i.id === id)?.category,
      campusOk,
      ledger: db.ledger,
    });
    return { week: wk, daysLeft: daysLeftInWeek(now), items };
  },

  async claimChallenge({ id }) {
    const { week, items } = await api.getChallenges();
    const c = items.find((x) => x.id === id);
    if (!c) throw httpError(404, 'not_found');
    if (c.claimed) throw httpError(409, 'already_claimed');
    if (!c.claimable) throw httpError(409, 'not_complete');
    db.ledger.push({ t: Date.now(), kind: claimKind(id, week), pts: c.bonus });
    persist();
    return { ok: true, points: c.bonus, me: buildMe() };
  },

  async getPartnerRewards() {
    return seed.partnerRewards;
  },

  async redeemReward({ id }) {
    const r = seed.partnerRewards.find((x) => x.id === id);
    if (!r) throw httpError(404, 'not_found');
    if (buildMe().points < r.cost) throw httpError(409, 'not_enough_points');
    const t = Date.now();
    db.ledger.push({ t, kind: 'redeem:' + id, pts: -r.cost });
    persist();
    return { ok: true, code: redeemCode(db.me.id, t, id), me: buildMe() };
  },

  /* ----- spot checks (authority) ----- */
  async adminListSpotChecks() {
    return db.drops
      .filter((d) => d.spot)
      .map((d) => ({ id: d.id, t: d.t, itemId: d.itemId, binId: d.binId, ward: d.ward, pts: d.pts, spot: d.spot }))
      .sort((a, b) => b.t - a.t);
  },

  /** Pick a random verified drop from the last 7 days that has not been checked yet. */
  async adminSampleSpotCheck() {
    const pool = db.drops.filter((d) => d.ok && !d.spot && d.t > Date.now() - 7 * 864e5);
    if (!pool.length) return { none: true };
    const d = pool[Math.floor(Math.random() * pool.length)];
    d.spot = 'pending';
    persist();
    return { id: d.id };
  },

  async adminResolveSpotCheck(id, result) {
    const d = db.drops.find((x) => x.id === id);
    if (!d) throw httpError(404, 'not_found');
    if (d.spot !== 'pending') throw httpError(409, 'not_pending');
    if (result !== 'passed' && result !== 'failed') throw httpError(400, 'bad_result');
    d.spot = result;
    if (result === 'failed' && d.pts) db.ledger.push({ t: Date.now(), kind: 'spot_fail:' + d.id, pts: -d.pts });
    persist();
    return { ok: true };
  },

  /* ----- authority dashboard ----- */
  async adminLogin(pin) {
    if (String(pin) !== String(CONFIG.ADMIN_PIN)) {
      const e = new Error('bad_pin');
      e.status = 401;
      throw e;
    }
    sessionStorage.setItem(ADMIN_FLAG, '1');
    return { ok: true };
  },
  isAdminAuthed() {
    return sessionStorage.getItem(ADMIN_FLAG) === '1';
  },
  adminLogout() {
    sessionStorage.removeItem(ADMIN_FLAG);
  },

  async adminOverview() {
    const days = lastDays(14);
    const agg = wardAgg(days);
    const openByWard = {};
    db.reports.forEach((r) => {
      if (OPEN_STATUSES.includes(r.status)) openByWard[r.ward] = (openByWard[r.ward] || 0) + 1;
    });
    const wards = seed.wards.map((w) => {
      const a = agg.get(w.id);
      const rate = a.attempts ? a.ok / a.attempts : null;
      const open = openByWard[w.id] || 0;
      return { id: w.id, name: w.name, lat: w.lat, lng: w.lng, attempts: a.attempts, rate, openReports: open, risk: wardRisk(rate, open) };
    });
    const trend = days.map((date) => {
      const rows = db.daily.filter((r) => r.date === date);
      const attempts = rows.reduce((s, r) => s + r.attempts, 0);
      const ok = rows.reduce((s, r) => s + r.ok, 0);
      return { date, attempts, rate: attempts ? ok / attempts : null };
    });
    const total = wards.reduce((s, w) => s + w.attempts, 0);
    const totalOk = [...agg.values()].reduce((s, a) => s + a.ok, 0);
    return {
      kpis: {
        rate: total ? totalOk / total : null,
        attemptsToday: trend[trend.length - 1].attempts,
        openReports: Object.values(openByWard).reduce((a, b) => a + b, 0),
      },
      trend,
      wards,
      openReportPoints: db.reports.filter((r) => OPEN_STATUSES.includes(r.status) && r.loc).map((r) => ({ id: r.id, lat: r.loc.lat, lng: r.loc.lng })),
    };
  },

  async adminListReports({ status = '', ward = '', type = '', q = '' } = {}) {
    const needle = q.trim().toLowerCase();
    return db.reports
      .filter((r) => (!status || r.status === status) && (!ward || r.ward === ward) && (!type || r.type === type))
      .filter((r) => !needle || (r.id + ' ' + r.note + ' ' + r.landmark).toLowerCase().includes(needle))
      .sort((a, b) => b.createdAt - a.createdAt);
  },

  async adminUpdateReport(id, patch) {
    const r = db.reports.find((x) => x.id === id);
    if (!r) throw new Error('not_found');
    const now = Date.now();
    if (patch.assignee !== undefined) r.assignee = patch.assignee || null;
    let status = patch.status;
    if (!status && patch.assignee && r.status === 'Submitted') status = 'In Review';
    if (status && status !== r.status) {
      if (!canTransition(r.status, status)) throw new Error('bad_transition');
      r.status = status;
      r.history.push({ t: now, status, by: 'authority' });
    }
    if (patch.note !== undefined) r.adminNote = String(patch.note).slice(0, 300);
    r.updatedAt = now;
    persist();
    return r;
  },

  async analyzeImage({ image, mimeType }) {
    const url = CONFIG.ANALYZE_URL || '/api/analyze';
    let serverErr = null;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image, mimeType }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      serverErr = new Error(data.error || 'http_' + res.status);
      serverErr.status = res.status;
      serverErr.detail = data.detail || '';
    } catch {
      serverErr = new Error('network');
    }

    const key = (settings.get('geminiKey') || '').trim();
    if (!key) throw serverErr;

    // Optional browser-key fallback for personal/local testing when no server key is set
    const m = String(image || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
    const b64 = m ? m[2] : String(image || '');
    const mt = m ? m[1] : (mimeType || 'image/jpeg');
    const r = rules || (await loadRules());
    const itemList = r.items.map((i) => `${i.id} (${i.category}): ${i.name.en}`).join('; ');
    const prompt =
      'Classify the main waste item in this photo (including Nirma/detergent wrappers, cream tubes, perfume bottles, pens, boxes, chairs, food, electronics, hazardous items) as JSON with keys: itemName, itemNameHi, material (organic_food|paper_cardboard|rigid_plastic|mlp_wrapper_film|glass|metal|cosmetic_composite|ewaste|hazardous_chemical|bulky_furniture|mixed_other), condition (clean_dry|food_soiled_wet|liquid_left|broken_sharp|intact), wasteCategory (wet|dry|recyclable|ewaste|hazardous|domestic_hazardous), matchedItemId (closest id from list or empty string: ' +
      itemList +
      '), confidence (0..1), reasonEn, reasonHi, heatmapFocus, box_2d ([ymin,xmin,ymax,xmax] 0..1000), and optional itemsDetected array (up to 5 objects with same keys).';

    const gRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: mt, data: b64 } }] }],
          generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
        }),
      }
    );
    const gData = await gRes.json().catch(() => ({}));
    if (!gRes.ok) {
      const e = new Error(gData?.error?.status || 'gemini_error');
      e.detail = gData?.error?.message || `HTTP ${gRes.status}`;
      throw e;
    }
    const raw = JSON.parse(gData?.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
    const ids = new Set(r.items.map((i) => i.id));
    const catFb = { wet: 'material_wet_food', dry: 'material_dry_plastic', recyclable: 'material_dry_paper', ewaste: 'material_ewaste', hazardous: 'material_hazardous', domestic_hazardous: 'material_domestic_hazardous' };
    const norm = (it) => {
      let catKey = r.categories[it.wasteCategory] ? it.wasteCategory : 'dry';
      if (it.material === 'organic_food' || (it.material === 'paper_cardboard' && it.condition === 'food_soiled_wet')) catKey = 'wet';
      const matchedItemId = ids.has(it.matchedItemId) ? it.matchedItemId : ids.has(catFb[catKey]) ? catFb[catKey] : r.items[0].id;
      const itemObj = r.items.find((i) => i.id === matchedItemId);
      const effCat = itemObj ? itemObj.category : catKey;
      const bin = r.categories[effCat].bin;
      const box = Array.isArray(it.box_2d) && it.box_2d.length === 4 ? it.box_2d.map((n) => Math.max(0, Math.min(1000, Number(n) || 0))) : null;
      return {
        itemName: it.itemName || (itemObj ? itemObj.name.en : 'Scanned item'),
        itemNameHi: it.itemNameHi || (itemObj ? itemObj.name.hi : 'स्कैन की गई वस्तु'),
        material: it.material || 'mixed_other',
        condition: it.condition || 'clean_dry',
        wasteCategory: effCat,
        bin,
        binHex: r.bins[bin].hex,
        points: itemObj ? itemObj.points : 10,
        matchedItemId,
        confidence: Number(it.confidence) || 0.85,
        reasonEn: it.reasonEn || (itemObj ? itemObj.reason.en : ''),
        reasonHi: it.reasonHi || (itemObj ? itemObj.reason.hi : ''),
        heatmapFocus: it.heatmapFocus || '',
        box_2d: box,
      };
    };
    const primary = norm(raw);
    const extra = Array.isArray(raw.itemsDetected) ? raw.itemsDetected.slice(0, 5).map(norm) : [];
    primary.itemsDetected = extra.length ? extra : [primary];
    return { ok: true, result: primary };
  },

  async reset() {
    db = null;
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
    build();
  },
};

export default api;
