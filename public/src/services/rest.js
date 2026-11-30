// REST adapter: same interface as local.js, but every call goes to a server (see /backend).
// Set BACKEND: 'rest' and REST_BASE_URL in config.js to use it.
//
// Auth model in this reference implementation:
//   citizens -> an anonymous per-device id sent as X-User-Id (swap for real login / JWT in production)
//   admins   -> POST /admin/login {pin} returns a signed token, sent as Authorization: Bearer <token>
import CONFIG from '../../config.js';
import { loadRules } from '../rules.js';
import { loadSeed } from '../data.js';

const base = () => CONFIG.REST_BASE_URL.replace(/\/$/, '');
const UID_KEY = 'sortright:uid';
const TOKEN_KEY = 'sortright:admintoken';

function userId() {
  let id = null;
  try {
    id = localStorage.getItem(UID_KEY);
  } catch {
    /* ignore */
  }
  if (!id) {
    id = 'u-' + (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
    try {
      localStorage.setItem(UID_KEY, id);
    } catch {
      /* ignore */
    }
  }
  return id;
}

async function call(path, { method = 'GET', body, admin = false } = {}) {
  const headers = { 'X-User-Id': userId() };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (admin) {
    const tok = sessionStorage.getItem(TOKEN_KEY);
    if (tok) headers.Authorization = 'Bearer ' + tok;
  }
  let res;
  try {
    res = await fetch(base() + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    const err = new Error('network');
    err.code = 'network';
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'http_' + res.status);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

const qs = (o) => {
  const p = new URLSearchParams();
  Object.entries(o || {}).forEach(([k, v]) => v && p.set(k, v));
  const s = p.toString();
  return s ? '?' + s : '';
};

const api = {
  name: 'rest',

  async init() {
    await loadRules(); // the server reads the same rules.json; the client uses it for names, colours and reasons
    await call('/health');
  },

  getBins: () => call('/bins'),
  getWards: () => call('/wards'),
  async getTips() {
    return (await loadSeed()).tips;
  },
  getMe: () => call('/me'),
  updateProfile: (p) => call('/me', { method: 'PATCH', body: p }),
  getDrops: (limit = 8) => call('/drops?limit=' + limit),
  submitDrop: (p) => call('/drops', { method: 'POST', body: p }),
  getLeaderboard: () => call('/leaderboard'),
  getQuiz: () => call('/quiz'),
  answerQuiz: (p) => call('/quiz/answer', { method: 'POST', body: p }),
  getChallenges: () => call('/challenges'),
  claimChallenge: (p) => call('/challenges/claim', { method: 'POST', body: p }),
  async getPartnerRewards() {
    return (await loadSeed()).partnerRewards;
  },
  redeemReward: (p) => call('/redeem', { method: 'POST', body: p }),
  listMyReports: () => call('/reports/mine'),
  submitReport: (p) => call('/reports', { method: 'POST', body: p }),
  analyzeImage: (p) => call('/analyze', { method: 'POST', body: p }),

  async adminLogin(pin) {
    const { token } = await call('/admin/login', { method: 'POST', body: { pin } });
    sessionStorage.setItem(TOKEN_KEY, token);
    return { ok: true };
  },
  isAdminAuthed: () => !!sessionStorage.getItem(TOKEN_KEY),
  adminLogout: () => sessionStorage.removeItem(TOKEN_KEY),
  adminOverview: () => call('/admin/overview', { admin: true }),
  adminListSpotChecks: () => call('/admin/spotchecks', { admin: true }),
  adminSampleSpotCheck: () => call('/admin/spotchecks/sample', { method: 'POST', body: {}, admin: true }),
  adminResolveSpotCheck: (id, result) => call('/admin/spotchecks/' + encodeURIComponent(id), { method: 'PATCH', body: { result }, admin: true }),
  adminListReports: (f) => call('/admin/reports' + qs(f), { admin: true }),
  adminUpdateReport: (id, patch) => call('/admin/reports/' + encodeURIComponent(id), { method: 'PATCH', body: patch, admin: true }),

  async reset() {
    /* the server owns the data in REST mode */
  },
};

export default api;
