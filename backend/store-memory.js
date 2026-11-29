// In-memory store: zero setup, data is lost on restart. Same interface as store-pg.js.
export function createMemoryStore() {
  const users = new Map();
  const drops = []; // {userId, ...}
  const reports = [];
  const daily = new Map(); // date|ward -> {date,ward,attempts,ok}
  const quiz = new Map(); // userId|day -> {qid:{choice,correct}}
  const ledger = [];
  let seq = 106;
  const clone = (x) => (x == null ? x : structuredClone(x));

  return {
    name: 'memory',
    async init() {},
    async ensureUser(id, defaults) {
      if (!users.has(id)) users.set(id, { id, name: '', ward: defaults.ward, streak: { count: 0, last: '' } });
      return clone(users.get(id));
    },
    async saveUser(u) { users.set(u.id, clone(u)); },
    async userDrops(userId) { return drops.filter((d) => d.userId === userId).map(clone); },
    async addDrop(d) { drops.push(clone(d)); },
    async allDrops(sinceT = 0) { return drops.filter((d) => d.t >= sinceT).map(clone); },
    async getDrop(id) { return clone(drops.find((d) => d.id === id)); },
    async setDropSpot(id, spot) { const d = drops.find((x) => x.id === id); if (d) d.spot = spot; },
    async allReports() { return reports.map(clone); },
    async getReport(id) { return clone(reports.find((r) => r.id === id)); },
    async addReport(r) { reports.push(clone(r)); },
    async saveReport(r) {
      const i = reports.findIndex((x) => x.id === r.id);
      if (i >= 0) reports[i] = clone(r);
    },
    async nextReportId() { return 'R-' + seq++; },
    async bumpDaily(date, ward, ok) {
      const k = date + '|' + ward;
      const row = daily.get(k) || { date, ward, attempts: 0, ok: 0 };
      row.attempts += 1;
      if (ok) row.ok += 1;
      daily.set(k, row);
    },
    async setDaily(rows) { rows.forEach((r) => { const k = r.date + '|' + r.ward; if (!daily.has(k)) daily.set(k, { ...r }); }); },
    async dailyRows(sinceDate) { return [...daily.values()].filter((r) => r.date >= sinceDate).map(clone); },
    async quizDay(userId, day) { return clone(quiz.get(userId + '|' + day) || {}); },
    async quizAll(userId) { return [...quiz.entries()].filter(([k]) => k.startsWith(userId + '|')).map(([, v]) => clone(v)); },
    async saveQuizAnswer(userId, day, qid, ans) {
      const k = userId + '|' + day;
      quiz.set(k, { ...(quiz.get(k) || {}), [qid]: ans });
    },
    async ledger(userId) { return ledger.filter((l) => l.userId === userId).map(clone); },
    async addLedger(l) { ledger.push(clone(l)); },
    async hasReports() { return reports.length > 0; },
  };
}
