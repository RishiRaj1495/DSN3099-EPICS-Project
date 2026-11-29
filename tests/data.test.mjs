// Integrity tests: rules.json, seed data, translations, service-worker shell list.
// They catch the classic config mistakes (an item pointing at a missing bin, a missing Hindi string...).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STRINGS, LANGS } from '../public/src/strings.js';
import { BADGE_IDS } from '../public/src/shared/engagement.js';
import { REASONS } from '../public/src/shared/fraud.js';
import { STATUSES } from '../public/src/shared/reports.js';

const pub = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const rules = JSON.parse(fs.readFileSync(path.join(pub, 'rules.json')));
const seed = JSON.parse(fs.readFileSync(path.join(pub, 'data/seed.json')));

test('rules.json: bins, categories and items are consistent', () => {
  for (const [k, b] of Object.entries(rules.bins)) {
    assert.match(b.hex, /^#[0-9a-f]{6}$/i, `bin ${k} hex`);
    assert.ok(b.name.en && b.name.hi, `bin ${k} names`);
  }
  for (const [k, c] of Object.entries(rules.categories)) {
    assert.ok(rules.bins[c.bin], `category ${k} -> bin ${c.bin}`);
    assert.ok(c.name.en && c.name.hi, `category ${k} names`);
  }
  const ids = new Set();
  for (const i of rules.items) {
    assert.ok(!ids.has(i.id), `duplicate item id ${i.id}`);
    ids.add(i.id);
    assert.ok(rules.categories[i.category], `item ${i.id} category ${i.category}`);
    assert.ok(i.points > 0, `item ${i.id} points`);
    assert.ok(i.name.en && i.name.hi && i.reason.en && i.reason.hi, `item ${i.id} translations`);
  }
  for (const [label, id] of Object.entries(rules.classMap)) assert.ok(ids.has(id), `classMap ${label} -> ${id}`);
  for (const [label, id] of Object.entries(rules.labelMap)) assert.ok(ids.has(id), `labelMap ${label} -> ${id}`);
});

test('rules.json: every one of the six required categories is present with items', () => {
  for (const c of ['wet', 'dry', 'recyclable', 'ewaste', 'hazardous', 'domestic_hazardous']) {
    assert.ok(rules.items.some((i) => i.category === c), `no items in ${c}`);
  }
  assert.ok(rules.items.some((i) => i.id === 'pizza_box_greasy' && /Greasy pizza box: wet\/soiled waste/.test(i.reason.en)));
});

test('seed.json: bins reference real wards and bin colours; every colour has a bin; quiz answers are valid', () => {
  const wards = new Set(seed.wards.map((w) => w.id));
  for (const b of seed.bins) {
    assert.ok(wards.has(b.ward), `bin ${b.id} ward`);
    assert.ok(rules.bins[b.color], `bin ${b.id} colour`);
    assert.ok(b.name.en && b.name.hi);
  }
  assert.equal(new Set(seed.bins.map((b) => b.id)).size, seed.bins.length, 'duplicate bin ids');
  for (const colour of Object.keys(rules.bins)) assert.ok(seed.bins.some((b) => b.color === colour), `no sample bin for ${colour}`);
  for (const q of seed.quiz) {
    assert.ok(q.answer >= 0 && q.answer < q.options.length, `quiz ${q.id} answer`);
    assert.ok(q.q.en && q.q.hi && q.why.en && q.why.hi);
    q.options.forEach((o) => assert.ok(o.en && o.hi));
  }
  assert.ok(seed.quiz.length >= rules.engagement.quizQuestionsPerDay);
  seed.tips.forEach((tp) => assert.ok(tp.en && tp.hi));
  for (const r of seed.reports) {
    assert.ok(wards.has(r.ward));
    assert.ok(STATUSES.includes(r.status));
  }
});

test('translations: English and Hindi have identical keys, no empty values, same placeholders', () => {
  assert.deepEqual(LANGS, ['en', 'hi']);
  const en = Object.keys(STRINGS.en).sort();
  const hi = Object.keys(STRINGS.hi).sort();
  assert.deepEqual(hi, en, 'key mismatch between en and hi');
  const ph = (s) => (s.match(/%\{\w+\}/g) || []).sort().join(',');
  for (const k of en) {
    assert.ok(STRINGS.en[k].trim() && STRINGS.hi[k].trim(), `empty string for ${k}`);
    assert.equal(ph(STRINGS.hi[k]), ph(STRINGS.en[k]), `placeholder mismatch in ${k}`);
  }
});

test('translations: every t(\'key\') used in the source exists, including dynamic key families', () => {
  const used = new Set();
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else if (f.name.endsWith('.js')) {
        const src = fs.readFileSync(p, 'utf8');
        for (const m of src.matchAll(/\bt\(\s*'([\w.\-]+)'\s*[,)]/g)) used.add(m[1]);
      }
    }
  };
  walk(path.join(pub, 'src'));
  for (const k of used) assert.ok(k in STRINGS.en, `missing string: ${k}`);
  // dynamic families built with string concatenation
  const dyn = [
    ...BADGE_IDS.flatMap((b) => ['badge.' + b, 'badge.' + b + '.d']),
    ...REASONS.map((r) => 'fraud.' + r),
    ...STATUSES.map((s) => 'status.' + s),
    'rep.type.overflow', 'rep.type.dumping',
    'adm.team.team-a', 'adm.team.team-b', 'adm.team.team-c',
    'adm.risk.high', 'adm.risk.medium', 'adm.risk.low',
    'nav.scan', 'nav.bins', 'nav.rewards', 'nav.learn', 'nav.report',
  ];
  for (const k of dyn) assert.ok(k in STRINGS.en, `missing dynamic string: ${k}`);
});

test('service worker precaches every app file (so offline start works)', () => {
  const sw = fs.readFileSync(path.join(pub, 'sw.js'), 'utf8');
  const shellSrc = sw.slice(sw.indexOf('const SHELL = ['), sw.indexOf('];', sw.indexOf('const SHELL = [')));
  const listed = new Set([...shellSrc.matchAll(/'([^']+)'/g)].map((m) => m[1]).slice(0));
  const files = [];
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) walk(p);
      else files.push(path.relative(pub, p).split(path.sep).join('/'));
    }
  };
  walk(pub);
  const skip = new Set(['sw.js', 'print-qr.html', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png']);
  for (const f of files) if (!skip.has(f)) assert.ok(listed.has(f), `sw.js SHELL is missing ${f}`);
  for (const l of listed) if (l !== './') assert.ok(files.includes(l), `sw.js lists a file that does not exist: ${l}`);
});

test('manifest.json is installable (name, start_url, 192 and 512 icons that exist)', () => {
  const m = JSON.parse(fs.readFileSync(path.join(pub, 'manifest.json')));
  assert.ok(m.name && m.short_name && m.start_url && m.display === 'standalone');
  for (const size of ['192x192', '512x512']) {
    const icon = m.icons.find((i) => i.sizes === size && i.type === 'image/png');
    assert.ok(icon, `no ${size} icon`);
    assert.ok(fs.existsSync(path.join(pub, icon.src)), `${icon.src} missing`);
  }
});

test('seed.json: challenges and partner rewards are well-formed', () => {
  const metrics = ['ok_drops', 'special_drops', 'reports', 'campus_ok'];
  const ids = new Set();
  for (const c of seed.challenges) {
    assert.ok(!ids.has(c.id)); ids.add(c.id);
    assert.ok(metrics.includes(c.metric), `challenge ${c.id} metric`);
    assert.ok(['personal', 'community'].includes(c.scope));
    assert.ok(c.target > 0 && c.bonus > 0);
    assert.ok(c.name.en && c.name.hi && c.desc.en && c.desc.hi);
  }
  assert.ok(seed.challenges.some((c) => c.scope === 'community'));
  for (const r of seed.partnerRewards) {
    assert.ok(r.id && r.partner && r.cost > 0 && r.name.en && r.name.hi);
  }
  assert.ok(rules.engagement.spotCheckRate > 0 && rules.engagement.spotCheckRate < 1);
});
