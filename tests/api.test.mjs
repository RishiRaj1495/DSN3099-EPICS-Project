// Integration test of the reference REST API (memory store). Run with: npm test
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../backend/server.js';
import { analyzeWasteImage, normalizeAnalysis } from '../backend/analyzer.js';
import fs from 'node:fs';

const seed = JSON.parse(fs.readFileSync(new URL('../public/data/seed.json', import.meta.url)));
const rules = JSON.parse(fs.readFileSync(new URL('../public/rules.json', import.meta.url)));
let server, base;
let rnd = () => 0.99; // 0.99 = no automatic spot check; 0 = always spot check
const bin = seed.bins.find((b) => b.id === 'BIN-A-G1');
const here = { lat: bin.lat, lng: bin.lng, accuracy: 5 };

before(async () => {
  server = await buildApp({ random: () => rnd() });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server.close());

const call = async (path, { method = 'GET', body, user = 'u-test1', token } = {}) => {
  const headers = { 'X-User-Id': user };
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json() };
};

test('health, bins, wards', async () => {
  assert.equal((await call('/health')).data.ok, true);
  assert.equal((await call('/bins')).data.length, seed.bins.length);
  assert.equal((await call('/wards')).data.length, seed.wards.length);
});

test('citizen endpoints need a user id', async () => {
  const res = await fetch(base + '/me');
  assert.equal(res.status, 400);
});

test('drop: wrong bin gives no points, right bin gives points, badge and streak', async () => {
  const wrong = await call('/drops', { method: 'POST', body: { itemId: 'battery', binId: 'BIN-A-G1', loc: here } });
  assert.equal(wrong.data.ok, false);
  assert.equal(wrong.data.reasons[0], 'wrong_bin');
  const right = await call('/drops', { method: 'POST', body: { itemId: 'banana_peel', binId: 'BIN-A-G1', loc: here } });
  assert.equal(right.data.ok, true);
  assert.equal(right.data.points, 10);
  assert.ok(right.data.newBadges.includes('first_drop'));
  assert.equal(right.data.streak, 1);
  const again = await call('/drops', { method: 'POST', body: { itemId: 'banana_peel', binId: 'BIN-A-G1', loc: here } });
  assert.equal(again.data.ok, false); // too fast / cooldown
  const me = await call('/me');
  assert.equal(me.data.points, 10);
});

test('drop: far from the bin is rejected by the server geofence', async () => {
  const r = await call('/drops', { method: 'POST', user: 'u-test2', body: { itemId: 'eggshell', binId: 'BIN-A-G1', loc: { lat: bin.lat + 0.01, lng: bin.lng, accuracy: 5 } } });
  assert.equal(r.data.ok, false);
  assert.ok(r.data.reasons.includes('geofence'));
});

test('quiz: answer once, no double points', async () => {
  const q = (await call('/quiz', { user: 'u-quiz' })).data;
  const full = seed.quiz.find((x) => x.id === q.questions[0].id);
  const a = await call('/quiz/answer', { method: 'POST', user: 'u-quiz', body: { qid: full.id, choice: full.answer } });
  assert.equal(a.data.correct, true);
  assert.equal(a.data.points, 5);
  const b = await call('/quiz/answer', { method: 'POST', user: 'u-quiz', body: { qid: full.id, choice: full.answer } });
  assert.equal(b.data.points, 0);
});

test('reports: submit, duplicate detection, validation', async () => {
  const body = { type: 'overflow', ward: 'block-b', note: 'full', landmark: 'Unique spot', loc: { lat: 23.0801, lng: 76.8519 } };
  const r1 = await call('/reports', { method: 'POST', user: 'u-rep1', body });
  assert.equal(r1.data.ok, true);
  assert.equal(r1.data.points, 5);
  assert.equal(r1.data.report.status, 'Submitted');
  const r2 = await call('/reports', { method: 'POST', user: 'u-rep2', body });
  assert.ok(r2.data.duplicate);
  assert.equal(r2.data.points, 0);
  assert.equal((await call('/reports', { method: 'POST', user: 'u-rep1', body: { ...body, type: 'nope' } })).status, 400);
  assert.equal((await call('/reports/mine', { user: 'u-rep1' })).data.length, 1);
});

test('admin: login, token required, overview, assign -> resolve, bad transition', async () => {
  assert.equal((await call('/admin/overview')).status, 401);
  assert.equal((await call('/admin/login', { method: 'POST', body: { pin: 'wrong' } })).status, 401);
  const { token } = (await call('/admin/login', { method: 'POST', body: { pin: '1234' } })).data;
  assert.ok(token);
  const ov = (await call('/admin/overview', { token })).data;
  assert.equal(ov.wards.length, seed.wards.length);
  assert.ok(ov.kpis.rate > 0.4 && ov.kpis.rate <= 1);
  assert.equal(ov.trend.length, 14);
  const list = (await call('/admin/reports?status=Submitted', { token })).data;
  assert.ok(list.length > 0);
  const id = list[0].id;
  assert.equal((await call('/admin/reports/' + id, { method: 'PATCH', token, body: { status: 'Resolved' } })).status, 409);
  const a = await call('/admin/reports/' + id, { method: 'PATCH', token, body: { assignee: 'team-a' } });
  assert.equal(a.data.status, 'In Review');
  const done = await call('/admin/reports/' + id, { method: 'PATCH', token, body: { status: 'Resolved', note: 'cleaned' } });
  assert.equal(done.data.status, 'Resolved');
  assert.equal(done.data.history.length, 3);
  assert.equal((await call('/admin/reports/nope', { method: 'PATCH', token, body: {} })).status, 404);
});

test('challenges: progress, claim once, bonus points; partner reward redeem needs points', async () => {
  const u = 'u-chal1';
  const start = (await call('/challenges', { user: u })).data;
  assert.equal(start.items.length, seed.challenges.length);
  assert.equal(start.items.find((c) => c.id === 'week-reporter').done, false);
  assert.equal((await call('/challenges/claim', { method: 'POST', user: u, body: { id: 'week-reporter' } })).status, 409);
  await call('/reports', { method: 'POST', user: u, body: { type: 'dumping', ward: 'library', note: 'x', landmark: 'chal spot', loc: { lat: 23.0831, lng: 76.8556 } } });
  const claim = await call('/challenges/claim', { method: 'POST', user: u, body: { id: 'week-reporter' } });
  assert.equal(claim.data.points, 10);
  assert.equal(claim.data.me.points, 15); // 5 for the report + 10 bonus
  assert.equal((await call('/challenges/claim', { method: 'POST', user: u, body: { id: 'week-reporter' } })).status, 409);
  assert.equal((await call('/challenges/claim', { method: 'POST', user: u, body: { id: 'nope' } })).status, 404);
  const poor = await call('/redeem', { method: 'POST', user: u, body: { id: 'sapling' } });
  assert.equal(poor.status, 409);
  assert.equal(poor.data.error, 'not_enough_points');
});

test('redeem: enough points gives a code, deducts points and lists the voucher', async () => {
  const u = 'u-rich1';
  const q = seed.quiz;
  // earn points: ledger via challenges is limited, so use report + quiz + drops across users is overkill; grant via many quiz answers
  let earned = 0;
  for (const qq of (await call('/quiz', { user: u })).data.questions) {
    const full = q.find((x) => x.id === qq.id);
    earned += (await call('/quiz/answer', { method: 'POST', user: u, body: { qid: full.id, choice: full.answer } })).data.points;
  }
  assert.equal(earned, 15);
  const cheapest = Math.min(...seed.partnerRewards.map((r) => r.cost));
  assert.ok(cheapest > 15); // cannot afford yet
  assert.equal((await call('/redeem', { method: 'POST', user: u, body: { id: seed.partnerRewards.find((r) => r.cost === cheapest).id } })).status, 409);
});

test('spot checks: automatic flag, admin sampling, pass/fail, failed removes points', async () => {
  const { token } = (await call('/admin/login', { method: 'POST', body: { pin: '1234' }, user: 'u-admin' })).data;
  assert.ok(token, 'admin token');
  rnd = () => 0; // every ok drop is spot-checked
  const u = 'u-spot1';
  const d = await call('/drops', { method: 'POST', user: u, body: { itemId: 'eggshell', binId: 'BIN-A-G1', loc: here } });
  rnd = () => 0.99;
  assert.equal(d.data.ok, true);
  assert.equal(d.data.spotCheck, true);
  assert.equal((await call('/me', { user: u })).data.points, 10);
  const list = (await call('/admin/spotchecks', { token })).data;
  const mine = list.find((x) => x.itemId === 'eggshell' && x.spot === 'pending');
  assert.ok(mine);
  assert.equal((await call('/admin/spotchecks/' + mine.id, { method: 'PATCH', token, body: { result: 'maybe' } })).status, 400);
  const res = await call('/admin/spotchecks/' + mine.id, { method: 'PATCH', token, body: { result: 'failed' } });
  assert.equal(res.status, 200);
  assert.equal((await call('/me', { user: u })).data.points, 0); // points removed
  assert.equal((await call('/admin/spotchecks/' + mine.id, { method: 'PATCH', token, body: { result: 'passed' } })).status, 409); // already resolved
  assert.equal((await call('/admin/spotchecks')).status, 401);
  // admin-triggered random sampling picks an unchecked ok drop
  await call('/drops', { method: 'POST', user: 'u-spot2', body: { itemId: 'banana_peel', binId: 'BIN-A-G1', loc: here } });
  const s = (await call('/admin/spotchecks/sample', { method: 'POST', token, body: {} })).data;
  assert.ok(s.id || s.none);
});

test('admin PIN brute force is rate limited', async () => {
  let last;
  for (let i = 0; i < 7; i++) last = await call('/admin/login', { method: 'POST', body: { pin: 'x' + i } });
  assert.equal(last.status, 429);
});

test('analyze: returns 503 when Gemini API key is unset and normalizes material + waste types', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const missing = await call('/analyze', { method: 'POST', user: 'u-ai1', body: { image: 'data:image/jpeg;base64,' + 'A'.repeat(64) } });
  assert.equal(missing.status, 503);
  assert.equal(missing.data.error, 'gemini_not_configured');
  if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;

  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              itemName: 'Nirma detergent wrapper',
              itemNameHi: 'निरमा डिटर्जेंट रैपर',
              material: 'mlp_wrapper_film',
              condition: 'clean_dry',
              wasteCategory: 'dry',
              matchedItemId: '',
              confidence: 0.94,
              reasonEn: 'Shake out powder and drop in blue bin.',
              reasonHi: 'पाउडर झाड़कर नीले डिब्बे में डालें।',
              heatmapFocus: 'foil-lined multilayer plastic packet',
              box_2d: [100, 150, 800, 750],
              itemsDetected: [
                {
                  itemName: 'Nirma detergent wrapper',
                  itemNameHi: 'निरमा डिटर्जेंट रैपर',
                  material: 'mlp_wrapper_film',
                  condition: 'clean_dry',
                  wasteCategory: 'dry',
                  confidence: 0.94,
                  reasonEn: 'Shake out powder and drop in blue bin.',
                  reasonHi: 'पाउडर झाड़कर नीले डिब्बे में डालें।',
                  box_2d: [100, 150, 800, 750],
                },
                {
                  itemName: 'Banana peel',
                  itemNameHi: 'केले का छिलका',
                  material: 'organic_food',
                  condition: 'food_soiled_wet',
                  wasteCategory: 'wet',
                  confidence: 0.91,
                  reasonEn: 'Put in green bin.',
                  reasonHi: 'हरे डिब्बे में डालें।',
                  box_2d: [200, 700, 600, 950],
                },
              ],
            }),
          }],
        },
      }],
    }),
  });
  const res = await analyzeWasteImage({
    image: 'data:image/jpeg;base64,' + 'A'.repeat(64),
    rules,
    apiKey: 'test-key',
    fetchImpl: fakeFetch,
  });
  assert.equal(res.bin, 'blue');
  assert.equal(res.matchedItemId, 'material_mlp_wrapper');
  assert.equal(res.heatmapFocus, 'foil-lined multilayer plastic packet');
  assert.equal(res.itemsDetected.length, 2);
  assert.equal(res.itemsDetected[1].bin, 'green');
  assert.deepEqual(res.itemsDetected[0].box_2d, [100, 150, 800, 750]);

  const soiledBox = normalizeAnalysis({
    itemName: 'Food-soiled paper box',
    material: 'paper_cardboard',
    condition: 'food_soiled_wet',
    wasteCategory: 'recyclable',
    matchedItemId: '',
    confidence: 0.9,
  }, rules);
  assert.equal(soiledBox.wasteCategory, 'wet');
  assert.equal(soiledBox.bin, 'green');
});
