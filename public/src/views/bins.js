// Guided Disposal & Bin QR Check: nearest bins, geofence status, scan a bin's QR (camera or typed code) to confirm a drop.
import { api } from '../services/index.js';
import { getRules, guidance, binName, catName } from '../rules.js';
import { settings } from '../settings.js';
import { currentLocation } from '../loc.js';
import { parseBinCode } from '../qr.js';
import { haversine } from '../shared/util.js';
import { t, L } from '../i18n.js';
import { esc, icon, binPill, toast } from '../ui.js';
import { session } from '../session.js';
import { openQrScanner } from './qrdialog.js';

let bins = [];
let wards = [];
let loc = null;
let locNote = '';
let root = null;
let alive = false;

const wardName = (id) => L((wards.find((w) => w.id === id) || {}).name);

export async function render(r) {
  root = r;
  alive = true;
  [bins, wards] = await Promise.all([api.getBins(), api.getWards()]);
  loc = null;
  locNote = t('bins.locating');
  paint();
  locate();
}

export function destroy() {
  alive = false;
}

async function locate() {
  loc = await currentLocation(bins);
  if (!alive) return;
  if (!loc) locNote = t('bins.locFail');
  else if (loc.simulated) {
    const id = settings.get('demoBin');
    const b = bins.find((x) => x.id === id);
    locNote = id === 'far' || !b ? t('bins.locDemoFar') : t('bins.locDemo', { bin: `${binName(b.color)}, ${L(b.name)}` });
  } else locNote = t('bins.locReal', { m: Math.round(loc.accuracy || 0) });
  paintList();
}

function acceptsText(color) {
  const rules = getRules();
  return Object.entries(rules.categories)
    .filter(([, c]) => c.bin === color)
    .map(([k]) => catName(k))
    .join(', ');
}

function paint() {
  const p = session.pending;
  const g = p ? guidance(p.itemId) : null;
  const samples = ['green', 'blue', 'red', 'purple'].map((c) => bins.find((b) => b.color === c)).filter(Boolean);

  root.innerHTML = `
    <section class="stack">
      <div>
        <h1>${esc(t('bins.title'))}</h1>
        <p class="sub">${esc(t('bins.sub'))}</p>
      </div>

      ${
        g
          ? `<div class="card hero" style="--bin:${esc(g.hex)}">
               <p class="small sub">${esc(t('bins.pending', { item: g.name }))}</p>
               <div style="margin-top:8px">${binPill(g.hex, t('bins.pendingBin', { bin: g.binName }))}</div>
             </div>`
          : `<div class="card tint"><p>${esc(t('bins.pendingNone'))}</p>
               <a class="btn small" style="margin-top:10px" href="#/scan">${esc(t('nav.scan'))}</a></div>`
      }

      <button class="btn block" id="scanQr" type="button">${icon('scan')}<span>${esc(t('bins.scanQr'))}</span></button>

      <form class="card stack" id="codeForm" autocomplete="off">
        <div>
          <label for="code">${esc(t('bins.orEnter'))}</label>
          <div class="row" style="flex-wrap:nowrap">
            <input type="text" id="code" placeholder="${esc(t('bins.codePlaceholder'))}" aria-label="${esc(t('bins.codeLabel'))}" autocapitalize="characters" spellcheck="false">
            <button class="btn ghost" type="submit">${esc(t('bins.check'))}</button>
          </div>
        </div>
        <div>
          <p class="small sub" style="margin-bottom:8px">${esc(t('bins.samples'))}</p>
          <div class="row">
            ${samples.map((b) => `<button type="button" class="btn small ghost" data-code="${esc(b.id)}">${esc(b.id)}</button>`).join('')}
          </div>
        </div>
      </form>

      <div id="outcome" aria-live="polite"></div>

      <section class="stack">
        <h2 id="listTitle"></h2>
        <p class="small sub" id="locNote" role="status"></p>
        <div class="card list" id="binList"></div>
      </section>
    </section>`;

  root.querySelector('#scanQr').addEventListener('click', () => openQrScanner({ onCode: handleCode }));
  root.querySelector('#codeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = root.querySelector('#code').value;
    if (v.trim()) handleCode(v);
  });
  root.querySelectorAll('[data-code]').forEach((b) => b.addEventListener('click', () => handleCode(b.dataset.code)));
  paintList();
}

function paintList() {
  if (!alive || !root) return;
  const p = session.pending;
  const g = p ? guidance(p.itemId) : null;
  const rows = bins
    .map((b) => ({ b, d: loc ? Math.round(haversine(loc, b)) : null, match: g ? b.color === g.binKey : false }))
    .sort((a, b) => {
      if (a.match !== b.match) return a.match ? -1 : 1;
      if (a.d != null && b.d != null) return a.d - b.d;
      return 0;
    });
  root.querySelector('#listTitle').textContent = loc ? t('bins.near') : t('bins.all');
  root.querySelector('#locNote').textContent = locNote;
  const rules = getRules();
  root.querySelector('#binList').innerHTML = rows
    .map(({ b, d, match }) => {
      const hex = rules.bins[b.color].hex;
      return `
        <div class="list-row">
          <span class="swatch" style="--bin:${esc(hex)}" aria-hidden="true"></span>
          <div class="grow">
            <strong>${esc(binName(b.color))}</strong> · ${esc(L(b.name))}
            <div class="small sub">${esc(wardName(b.ward))} · ${esc(t('bins.accepts', { cats: acceptsText(b.color) }))}</div>
            ${match ? `<div class="small" style="color:var(--accent);font-weight:650">${esc(t('bins.match'))}</div>` : ''}
          </div>
          ${d != null ? `<span class="small sub" style="white-space:nowrap">${esc(t('bins.away', { m: d }))}</span>` : ''}
        </div>`;
    })
    .join('');
}

function setOutcome(html) {
  const o = root && root.querySelector('#outcome');
  if (o) {
    o.innerHTML = html;
    o.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

function tipFor(res) {
  const r = res.reasons[0];
  return t('fraud.' + r, {
    expected: res.expectedBin ? binName(res.expectedBin) : '',
    actual: res.actualBin ? binName(res.actualBin) : '',
    m: res.distance ?? '',
    cap: res.me ? res.me.dailyCap : '',
  });
}

async function handleCode(text) {
  const bin = parseBinCode(text, bins);
  if (!bin) {
    toast(t('bins.unknownCode'));
    return;
  }
  const here = await currentLocation(bins);
  loc = here || loc;
  paintList();
  const lp = here ? { lat: here.lat, lng: here.lng, accuracy: here.accuracy } : null;
  const pending = session.pending;

  // Just looking up a bin (no item waiting): show where it is and whether the user is in range.
  if (!pending) {
    const d = lp ? Math.round(haversine(lp, bin)) : null;
    const inRange = d != null && d <= (bin.radius ?? getRules().engagement.geofenceMeters);
    const hex = getRules().bins[bin.color].hex;
    setOutcome(`
      <div class="card hero stack" style="--bin:${esc(hex)}">
        ${binPill(hex, binName(bin.color))}
        <p><strong>${esc(L(bin.name))}</strong> · ${esc(wardName(bin.ward))}</p>
        <p class="small sub">${esc(t('bins.accepts', { cats: acceptsText(bin.color) }))}</p>
        <p class="small">${esc(d == null ? '' : inRange ? t('bins.inRange') : t('bins.outRange', { m: d }))}</p>
      </div>`);
    return;
  }

  let res;
  try {
    res = await api.submitDrop({ itemId: pending.itemId, binId: bin.id, imageHash: pending.hash, loc: lp });
  } catch (e) {
    console.warn(e);
    toast(t('fraud.server'));
    return;
  }

  if (res.ok) {
    session.pending = null;
    const names = res.newBadges.map((id) => t('badge.' + id));
    const html = `
      <div class="card tint stack">
        <h2>${icon('check', 22)} ${esc(t('drop.success'))}</h2>
        <p><strong>${esc(t('drop.earned', { n: res.points }))}</strong>${res.streak ? ' · ' + esc(t('drop.streak', { n: res.streak })) : ''}</p>
        ${names.map((n) => `<p class="small">${esc(t('drop.newBadge', { name: n }))}</p>`).join('')}
        ${res.spotCheck ? `<p class="small sub">${esc(t('drop.spot'))}</p>` : ''}
        <div class="row">
          <a class="btn" href="#/scan">${esc(t('drop.another'))}</a>
          <a class="btn ghost" href="#/rewards">${esc(t('drop.viewRewards'))}</a>
        </div>
      </div>`;
    paint(); // repaints the whole view, so show the card after it
    setOutcome(html);
  } else {
    setOutcome(`
      <div class="card bad stack">
        <h2>${esc(t('drop.failTitle'))}</h2>
        <p>${esc(tipFor(res))}</p>
        <div class="row">
          <button class="btn" id="retry" type="button">${esc(t('drop.retry'))}</button>
          <a class="btn ghost" href="#/scan">${esc(t('drop.another'))}</a>
        </div>
      </div>`);
    const retry = root.querySelector('#retry');
    if (retry) retry.addEventListener('click', () => root.querySelector('#code').focus());
  }
}
