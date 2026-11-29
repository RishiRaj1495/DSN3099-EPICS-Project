// Integration test of the reference REST API (memory store). Run with: npm test
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../backend/server.js';
import fs from 'node:fs';

const seed = JSON.parse(fs.readFileSync(new URL('../public/data/seed.json', import.meta.url)));
let server, base;
const bin = seed.bins.find((b) => b.id === 'BIN-A-G1');
const here = { lat: bin.lat, lng: bin.lng, accuracy: 5 };

before(async () => {
  server = await buildApp();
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

test('admin PIN brute force is rate limited', async () => {
  let last;
  for (let i = 0; i < 7; i++) last = await call('/admin/login', { method: 'POST', body: { pin: 'x' + i } });
  assert.equal(last.status, 429);
});
