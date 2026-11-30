// Reference REST API for SortRight. Zero framework: Node's http module.
//   npm run api            (from the project root)  or  node backend/server.js
// Env: PORT (3000), ADMIN_PIN (1234), ADMIN_SECRET (token signing key), DATABASE_URL (use Postgres), CORS_ORIGIN (*)
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createService, HttpError } from './service.js';
import { createMemoryStore } from './store-memory.js';
import { analyzeWasteImage, loadEnvFiles } from './analyzer.js';

loadEnvFiles(fileURLToPath(new URL('..', import.meta.url)));

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PIN = String(process.env.ADMIN_PIN || '1234');
const SECRET = process.env.ADMIN_SECRET || crypto.randomBytes(32).toString('hex'); // random per boot unless set
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';
const TOKEN_TTL_MS = 8 * 3600e3;
const readJson = (rel) => JSON.parse(fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'));

export async function buildApp({ store, random, analyzer } = {}) {
  const rules = readJson('../public/rules.json');
  const seed = readJson('../public/data/seed.json');
  const runAnalyze = analyzer || analyzeWasteImage;
  if (!store) {
    if (process.env.DATABASE_URL) store = await (await import('./store-pg.js')).createPgStore(process.env.DATABASE_URL);
    else store = createMemoryStore();
  }
  await store.init();
  const svc = createService({ store, rules, seed, random });
  await svc.seedIfEmpty();

  const sign = (payload) => {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return body + '.' + crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  };
  const verify = (tok) => {
    const [body, sig] = String(tok || '').split('.');
    if (!body || !sig) return false;
    const exp = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
    if (sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) return false;
    try { return JSON.parse(Buffer.from(body, 'base64url').toString()).exp > Date.now(); } catch { return false; }
  };

  // Brute-force guard for the admin PIN: 5 misses per IP per minute.
  const misses = new Map();
  const tooMany = (ip) => (misses.get(ip) || []).filter((t) => t > Date.now() - 60e3).length >= 5;
  const miss = (ip) => misses.set(ip, [...(misses.get(ip) || []).filter((t) => t > Date.now() - 60e3), Date.now()]);

  const send = (res, status, data) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': CORS_ORIGIN,
      'Access-Control-Allow-Headers': 'Content-Type, X-User-Id, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    });
    res.end(JSON.stringify(data));
  };
  const body = (req) => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 3_000_000) { reject(new HttpError(413, 'too_large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { reject(new HttpError(400, 'bad_json')); } });
    req.on('error', reject);
  });

  const handler = async (req, res) => {
    if (req.method === 'OPTIONS') return send(res, 204, {});
    try {
      const url = new URL(req.url, 'http://x');
      const path = url.pathname.replace(/^\/api/, '').replace(/\/$/, '') || '/';
      const m = req.method;
      const uid = String(req.headers['x-user-id'] || '').slice(0, 64);
      const needUser = () => { if (!/^[\w-]{3,64}$/.test(uid)) throw new HttpError(400, 'missing_user'); return uid; };
      const needAdmin = () => {
        const tok = String(req.headers.authorization || '').replace(/^Bearer /, '');
        if (!verify(tok)) throw new HttpError(401, 'unauthorized');
      };

      if (m === 'GET' && path === '/health') return send(res, 200, { ok: true, store: store.name });
      if (m === 'GET' && path === '/bins') return send(res, 200, await svc.getBins());
      if (m === 'GET' && path === '/wards') return send(res, 200, await svc.getWards());
      if (m === 'GET' && path === '/me') return send(res, 200, await svc.getMe(needUser()));
      if (m === 'PATCH' && path === '/me') return send(res, 200, await svc.updateProfile(needUser(), await body(req)));
      if (m === 'GET' && path === '/drops') return send(res, 200, await svc.getDrops(needUser(), url.searchParams.get('limit')));
      if (m === 'POST' && path === '/drops') return send(res, 200, await svc.submitDrop(needUser(), await body(req)));
      if (m === 'GET' && path === '/leaderboard') return send(res, 200, await svc.getLeaderboard(needUser()));
      if (m === 'GET' && path === '/quiz') return send(res, 200, await svc.getQuiz(needUser()));
      if (m === 'POST' && path === '/quiz/answer') return send(res, 200, await svc.answerQuiz(needUser(), await body(req)));
      if (m === 'POST' && path === '/analyze') {
        needUser();
        const { image, mimeType } = await body(req);
        const result = await runAnalyze({ image, mimeType, rules });
        return send(res, 200, { ok: true, result });
      }
      if (m === 'GET' && path === '/challenges') return send(res, 200, await svc.getChallenges(needUser()));
      if (m === 'POST' && path === '/challenges/claim') return send(res, 200, await svc.claimChallenge(needUser(), await body(req)));
      if (m === 'POST' && path === '/redeem') return send(res, 200, await svc.redeemReward(needUser(), await body(req)));
      if (m === 'GET' && path === '/reports/mine') return send(res, 200, await svc.listMyReports(needUser()));
      if (m === 'POST' && path === '/reports') return send(res, 200, await svc.submitReport(needUser(), await body(req)));

      if (m === 'POST' && path === '/admin/login') {
        const ip = req.socket.remoteAddress || '?';
        if (tooMany(ip)) throw new HttpError(429, 'too_many_attempts');
        const { pin } = await body(req);
        const a = Buffer.from(String(pin ?? '')), b = Buffer.from(ADMIN_PIN);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { miss(ip); throw new HttpError(401, 'bad_pin'); }
        return send(res, 200, { token: sign({ exp: Date.now() + TOKEN_TTL_MS }) });
      }
      if (m === 'GET' && path === '/admin/overview') { needAdmin(); return send(res, 200, await svc.adminOverview()); }
      if (m === 'GET' && path === '/admin/reports') {
        needAdmin();
        return send(res, 200, await svc.adminListReports(Object.fromEntries(url.searchParams)));
      }
      if (m === 'GET' && path === '/admin/spotchecks') { needAdmin(); return send(res, 200, await svc.adminListSpotChecks()); }
      if (m === 'POST' && path === '/admin/spotchecks/sample') { needAdmin(); return send(res, 200, await svc.adminSampleSpotCheck()); }
      const sm = path.match(/^\/admin\/spotchecks\/([^/]+)$/);
      if (m === 'PATCH' && sm) { needAdmin(); return send(res, 200, await svc.adminResolveSpotCheck(decodeURIComponent(sm[1]), (await body(req)).result)); }
      const pm = path.match(/^\/admin\/reports\/([^/]+)$/);
      if (m === 'PATCH' && pm) { needAdmin(); return send(res, 200, await svc.adminUpdateReport(decodeURIComponent(pm[1]), await body(req))); }

      throw new HttpError(404, 'not_found');
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...(e.detail ? { detail: e.detail } : {}) });
      console.error(e);
      send(res, 500, { error: 'server_error' });
    }
  };
  return http.createServer(handler);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (ADMIN_PIN === '1234') console.warn('WARNING: using the default ADMIN_PIN. Set ADMIN_PIN and ADMIN_SECRET before deploying.');
  const server = await buildApp();
  server.listen(PORT, () => console.log(`SortRight API on http://localhost:${PORT}/api  (store: ${process.env.DATABASE_URL ? 'postgres' : 'memory'})`));
}
