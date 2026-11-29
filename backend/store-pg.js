// PostgreSQL store. Needs `npm install` inside backend/ (installs `pg`) and DATABASE_URL.
// Same interface as store-memory.js, so service.js does not care which one it gets.
import { readFileSync } from 'node:fs';

const num = (v) => (v == null ? v : Number(v));
const rowToDrop = (d) => ({
  id: d.id, userId: d.user_id, t: num(d.t), itemId: d.item_id, binId: d.bin_id, ward: d.ward, ok: d.ok,
  reasons: d.reasons, pts: d.pts, hash: d.hash, distance: d.distance, spot: d.spot,
});
const rowToReport = (r) => ({
  id: r.id, userId: r.user_id, type: r.type, ward: r.ward, note: r.note, landmark: r.landmark,
  loc: r.loc, photo: r.photo, imageHash: r.image_hash, status: r.status, assignee: r.assignee,
  adminNote: r.admin_note, supporters: r.supporters, supportedBy: r.supported_by,
  createdAt: num(r.created_at), updatedAt: num(r.updated_at), history: r.history,
});

export async function createPgStore(databaseUrl) {
  let pg;
  try {
    pg = (await import('pg')).default;
  } catch {
    throw new Error('Postgres store needs the "pg" package: run `npm install` in backend/.');
  }
  const pool = new pg.Pool({ connectionString: databaseUrl, ssl: process.env.PGSSL === '1' ? { rejectUnauthorized: false } : undefined });
  const q = (text, params) => pool.query(text, params);

  return {
    name: 'postgres',
    async init() {
      await q(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    },
    async ensureUser(id, defaults) {
      await q('INSERT INTO users (id, ward) VALUES ($1,$2) ON CONFLICT (id) DO NOTHING', [id, defaults.ward]);
      const { rows } = await q('SELECT * FROM users WHERE id=$1', [id]);
      const u = rows[0];
      return { id: u.id, name: u.name, ward: u.ward, streak: { count: u.streak_count, last: u.streak_last } };
    },
    async saveUser(u) {
      await q('UPDATE users SET name=$2, ward=$3, streak_count=$4, streak_last=$5 WHERE id=$1', [u.id, u.name, u.ward, u.streak.count, u.streak.last]);
    },
    async userDrops(userId) {
      const { rows } = await q('SELECT * FROM drops WHERE user_id=$1 ORDER BY t', [userId]);
      return rows.map(rowToDrop);
    },
    async allDrops(sinceT = 0) {
      const { rows } = await q('SELECT * FROM drops WHERE t >= $1 ORDER BY t', [sinceT]);
      return rows.map(rowToDrop);
    },
    async getDrop(id) {
      const { rows } = await q('SELECT * FROM drops WHERE id=$1', [id]);
      return rows[0] ? rowToDrop(rows[0]) : undefined;
    },
    async setDropSpot(id, spot) {
      await q('UPDATE drops SET spot=$2 WHERE id=$1', [id, spot]);
    },
    async addDrop(d) {
      await q('INSERT INTO drops (id,user_id,t,item_id,bin_id,ward,ok,reasons,pts,hash,distance,spot) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
        [d.id, d.userId, d.t, d.itemId, d.binId, d.ward, d.ok, JSON.stringify(d.reasons), d.pts, d.hash, d.distance == null ? null : Math.round(d.distance), d.spot || null]);
    },
    async allReports() {
      const { rows } = await q('SELECT * FROM reports ORDER BY created_at DESC');
      return rows.map(rowToReport);
    },
    async getReport(id) {
      const { rows } = await q('SELECT * FROM reports WHERE id=$1', [id]);
      return rows[0] ? rowToReport(rows[0]) : undefined;
    },
    async addReport(r) {
      await q(`INSERT INTO reports (id,user_id,type,ward,note,landmark,loc,photo,image_hash,status,assignee,admin_note,supporters,supported_by,created_at,updated_at,history)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [r.id, r.userId, r.type, r.ward, r.note, r.landmark, JSON.stringify(r.loc), r.photo, r.imageHash, r.status, r.assignee, r.adminNote, r.supporters, JSON.stringify(r.supportedBy), r.createdAt, r.updatedAt, JSON.stringify(r.history)]);
    },
    async saveReport(r) {
      await q('UPDATE reports SET status=$2, assignee=$3, admin_note=$4, supporters=$5, supported_by=$6, updated_at=$7, history=$8 WHERE id=$1',
        [r.id, r.status, r.assignee, r.adminNote, r.supporters, JSON.stringify(r.supportedBy), r.updatedAt, JSON.stringify(r.history)]);
    },
    async nextReportId() {
      const { rows } = await q("SELECT nextval('report_seq') AS n");
      return 'R-' + rows[0].n;
    },
    async bumpDaily(date, ward, ok) {
      await q('INSERT INTO daily_stats (date,ward,attempts,ok) VALUES ($1,$2,1,$3) ON CONFLICT (date,ward) DO UPDATE SET attempts=daily_stats.attempts+1, ok=daily_stats.ok+$3',
        [date, ward, ok ? 1 : 0]);
    },
    async setDaily(rows) {
      for (const r of rows) await q('INSERT INTO daily_stats (date,ward,attempts,ok) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [r.date, r.ward, r.attempts, r.ok]);
    },
    async dailyRows(since) {
      const { rows } = await q('SELECT date, ward, attempts, ok FROM daily_stats WHERE date >= $1', [since]);
      return rows;
    },
    async quizDay(userId, day) {
      const { rows } = await q('SELECT qid, choice, correct FROM quiz_answers WHERE user_id=$1 AND day=$2', [userId, day]);
      return Object.fromEntries(rows.map((r) => [r.qid, { choice: r.choice, correct: r.correct }]));
    },
    async quizAll(userId) {
      const { rows } = await q('SELECT day, qid, choice, correct FROM quiz_answers WHERE user_id=$1', [userId]);
      const days = {};
      rows.forEach((r) => ((days[r.day] ||= {})[r.qid] = { choice: r.choice, correct: r.correct }));
      return Object.values(days);
    },
    async saveQuizAnswer(userId, day, qid, a) {
      await q('INSERT INTO quiz_answers (user_id,day,qid,choice,correct) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [userId, day, qid, a.choice, a.correct]);
    },
    async ledger(userId) {
      const { rows } = await q('SELECT t, kind, pts FROM ledger WHERE user_id=$1', [userId]);
      return rows.map((r) => ({ t: num(r.t), kind: r.kind, pts: r.pts }));
    },
    async addLedger(l) {
      await q('INSERT INTO ledger (user_id,t,kind,pts) VALUES ($1,$2,$3,$4)', [l.userId, l.t, l.kind, l.pts]);
    },
    async hasReports() {
      const { rows } = await q('SELECT 1 FROM reports LIMIT 1');
      return rows.length > 0;
    },
  };
}
