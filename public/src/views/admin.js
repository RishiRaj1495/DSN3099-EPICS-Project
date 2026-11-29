// Authority dashboard (#/admin): overall + area-wise segregation, hotspot map (Leaflet with an offline fallback),
// and a report queue where admins filter, assign, review, resolve or reject citizen reports.
import { api } from '../services/index.js';
import { loadScript, loadStyle } from '../loader.js';
import { t, L, getLang } from '../i18n.js';
import { esc, pct, timeAgo, toast } from '../ui.js';
import { itemById } from '../rules.js';

const LEAFLET_CSS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
const LEAFLET_JS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
const RISK_COLOR = { high: '#c62f2f', medium: '#d98a00', low: '#1b8a4b' };
const TEAMS = ['team-a', 'team-b', 'team-c'];
const STATUS_LIST = ['Submitted', 'In Review', 'Resolved', 'Rejected'];

let root = null;
let filters = { status: '', ward: '', type: '', q: '' };
let overview = null;
let map = null;
let searchTimer = 0;
let alive = false;

export async function render(r) {
  root = r;
  alive = true;
  if (!api.isAdminAuthed()) return renderLogin();
  return renderDash();
}

export function destroy() {
  alive = false;
  clearTimeout(searchTimer);
  if (map) {
    map.remove();
    map = null;
  }
}

/* ---------- sign-in ---------- */

function renderLogin() {
  root.innerHTML = `
    <section class="stack" style="max-width:420px;margin:0 auto">
      <h1>${esc(t('adm.pinTitle'))}</h1>
      <form class="card stack" id="f" autocomplete="off">
        <div>
          <label for="pin">${esc(t('adm.pin'))}</label>
          <input type="password" id="pin" inputmode="numeric" autocomplete="off">
        </div>
        ${api.name === 'local' ? `<p class="small sub">${esc(t('adm.pinHint', { pin: '1234' }))}</p>` : ''}
        <p class="small" id="err" role="alert" style="color:var(--bad)"></p>
        <div class="row">
          <button class="btn" type="submit">${esc(t('adm.login'))}</button>
          <a class="btn ghost" href="#/scan">${esc(t('adm.back'))}</a>
        </div>
      </form>
    </section>`;
  root.querySelector('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.adminLogin(root.querySelector('#pin').value);
      renderDash();
    } catch (err) {
      root.querySelector('#err').textContent = err.status === 401 || err.message === 'bad_pin' ? t('adm.wrongPin') : t('fraud.server');
    }
  });
}

/* ---------- dashboard ---------- */

async function renderDash() {
  root.innerHTML = `
    <section class="stack">
      <div class="row spread">
        <h1>${esc(t('adm.title'))}</h1>
        <div class="row">
          <a class="btn ghost small" href="#/scan">${esc(t('adm.back'))}</a>
          <button class="btn ghost small" id="logout" type="button">${esc(t('adm.logout'))}</button>
        </div>
      </div>
      ${api.name === 'local' ? `<p class="small sub">${esc(t('adm.demoData'))}</p>` : ''}

      <div class="kpis" id="kpis"></div>

      <div class="card stack">
        <div><h2>${esc(t('adm.trend'))}</h2><p class="small sub">${esc(t('adm.trendDesc'))}</p></div>
        <div id="trend"></div>
      </div>

      <div class="admin-cols">
        <div class="card stack"><h2>${esc(t('adm.areas'))}</h2><div id="areas" style="overflow-x:auto"></div></div>
        <div class="card stack">
          <h2>${esc(t('adm.map'))}</h2>
          <div class="map-box" id="map" role="img" aria-label="${esc(t('adm.map'))}"></div>
          <p class="small sub" id="mapNote">${esc(t('adm.mapHelp'))}</p>
        </div>
      </div>

      <div class="card stack">
        <div class="row spread">
          <div><h2>${esc(t('adm.spot'))}</h2><p class="small sub">${esc(t('adm.spotDesc'))}</p></div>
          <button class="btn ghost small" id="spotSample" type="button">${esc(t('adm.spotSample'))}</button>
        </div>
        <div id="spots" class="list"></div>
      </div>

      <div class="card stack">
        <div class="row spread">
          <h2>${esc(t('adm.queue'))}</h2>
          <button class="btn ghost small" id="csv" type="button">${esc(t('adm.export'))}</button>
        </div>
        <div class="filters" id="filters"></div>
        <div id="queue" class="stack"></div>
      </div>
    </section>`;

  root.querySelector('#logout').addEventListener('click', () => {
    api.adminLogout();
    renderLogin();
  });
  root.querySelector('#csv').addEventListener('click', exportCsv);
  root.querySelector('#spotSample').addEventListener('click', async () => {
    try {
      const r = await api.adminSampleSpotCheck();
      if (r.none) toast(t('adm.spotNone'));
      await paintSpots();
    } catch (e) {
      console.warn(e);
      toast(t('err.generic'));
    }
  });
  root.querySelector('#spots').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-spot]');
    if (!b) return;
    try {
      await api.adminResolveSpotCheck(b.dataset.id, b.dataset.spot);
      await paintSpots();
    } catch (err) {
      console.warn(err);
      toast(t('err.generic'));
    }
  });
  await paintSpots();
  await buildFilters();
  await refresh();
}

async function paintSpots() {
  const box = root && root.querySelector('#spots');
  if (!box) return;
  const rows = await api.adminListSpotChecks();
  box.innerHTML = rows.length
    ? rows
        .slice(0, 8)
        .map((d) => {
          const it = itemById(d.itemId);
          return `<div class="list-row">
            <div class="grow"><strong>${esc(it ? L(it.name) : d.itemId)}</strong>
              <div class="small sub">${esc(d.binId)} · ${esc(timeAgo(d.t))} · +${d.pts} · <span class="tag ${d.spot === 'failed' ? 'high' : d.spot === 'passed' ? 'low' : 'medium'}">${esc(t('adm.spot.' + d.spot))}</span></div></div>
            ${d.spot === 'pending'
              ? `<button class="btn small" type="button" data-spot="passed" data-id="${esc(d.id)}">${esc(t('adm.spotPass'))}</button>
                 <button class="btn small danger" type="button" data-spot="failed" data-id="${esc(d.id)}">${esc(t('adm.spotFail'))}</button>`
              : ''}
          </div>`;
        })
        .join('')
    : `<p class="small sub">${esc(t('adm.spotEmpty'))}</p>`;
}

async function buildFilters() {
  const wards = await api.getWards();
  const box = root.querySelector('#filters');
  box.innerHTML = `
    <div><label for="fStatus">${esc(t('adm.filterStatus'))}</label>
      <select id="fStatus"><option value="">${esc(t('common.all'))}</option>
        ${STATUS_LIST.map((s) => `<option value="${esc(s)}" ${filters.status === s ? 'selected' : ''}>${esc(t('status.' + s))}</option>`).join('')}</select></div>
    <div><label for="fWard">${esc(t('adm.filterWard'))}</label>
      <select id="fWard"><option value="">${esc(t('common.all'))}</option>
        ${wards.map((w) => `<option value="${esc(w.id)}" ${filters.ward === w.id ? 'selected' : ''}>${esc(L(w.name))}</option>`).join('')}</select></div>
    <div><label for="fType">${esc(t('adm.filterType'))}</label>
      <select id="fType"><option value="">${esc(t('common.all'))}</option>
        <option value="overflow" ${filters.type === 'overflow' ? 'selected' : ''}>${esc(t('rep.type.overflow'))}</option>
        <option value="dumping" ${filters.type === 'dumping' ? 'selected' : ''}>${esc(t('rep.type.dumping'))}</option></select></div>
    <div><label for="fQ">${esc(t('adm.search'))}</label><input type="search" id="fQ" value="${esc(filters.q)}"></div>`;
  const sel = (id, key) => box.querySelector(id).addEventListener('change', (e) => {
    filters[key] = e.target.value;
    paintQueue();
  });
  sel('#fStatus', 'status');
  sel('#fWard', 'ward');
  sel('#fType', 'type');
  box.querySelector('#fQ').addEventListener('input', (e) => {
    filters.q = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(paintQueue, 250);
  });
}

async function refresh() {
  overview = await api.adminOverview();
  if (!alive) return;
  paintKpis();
  paintTrend();
  paintAreas();
  await paintMap();
  await paintQueue();
}

/* ---------- KPIs, trend, areas ---------- */

function paintKpis() {
  const k = overview.kpis;
  root.querySelector('#kpis').innerHTML = `
    <div class="card stat"><b>${pct(k.rate)}</b><span>${esc(t('adm.rate'))} · ${esc(t('adm.last14'))}</span></div>
    <div class="card stat"><b>${k.attemptsToday}</b><span>${esc(t('adm.attemptsToday'))}</span></div>
    <div class="card stat"><b>${k.openReports}</b><span>${esc(t('adm.open'))}</span></div>`;
}

const shortDate = (iso) =>
  new Date(iso + 'T00:00:00').toLocaleDateString(getLang() === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short' });

function paintTrend() {
  const trend = overview.trend;
  const box = root.querySelector('#trend');
  const vals = trend.map((d) => d.rate).filter((v) => v != null);
  if (vals.length < 2) {
    box.innerHTML = `<p class="sub">${esc(t('adm.noData'))}</p>`;
    return;
  }
  const W = 640, H = 220, pl = 46, pr = 18, pt = 16, pb = 30;
  let hi = Math.min(1, Math.ceil((Math.max(...vals) + 0.02) * 10) / 10);
  let lo = Math.max(0, Math.floor((Math.min(...vals) - 0.05) * 10) / 10);
  if (hi - lo < 0.2) lo = Math.max(0, hi - 0.2);
  const x = (i) => pl + (i * (W - pl - pr)) / (trend.length - 1);
  const y = (v) => pt + (1 - (v - lo) / (hi - lo)) * (H - pt - pb);
  const ticks = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * i) / 3);
  let d = '';
  trend.forEach((p, i) => {
    if (p.rate != null) d += (d ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(p.rate).toFixed(1);
  });
  const lastIdx = trend.map((p) => p.rate).lastIndexOf(vals[vals.length - 1]);
  const label = (i) => shortDate(trend[i].date);
  const mid = Math.floor((trend.length - 1) / 2);

  box.innerHTML = `
    <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('adm.trend'))}: ${esc(pct(vals[0]))} → ${esc(pct(vals[vals.length - 1]))}">
      ${ticks.map((v) => `<line class="grid" x1="${pl}" x2="${W - pr}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="axis" x="${pl - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${Math.round(v * 100)}%</text>`).join('')}
      <path class="line" d="${d}"/>
      ${trend.map((p, i) => (p.rate == null ? '' : `<circle class="pt" cx="${x(i).toFixed(1)}" cy="${y(p.rate).toFixed(1)}" r="4"/><circle class="hit" cx="${x(i).toFixed(1)}" cy="${y(p.rate).toFixed(1)}" r="12"><title>${esc(label(i))}: ${esc(pct(p.rate))} · ${p.attempts}</title></circle>`)).join('')}
      <text class="val" x="${x(lastIdx).toFixed(1)}" y="${(y(vals[vals.length - 1]) - 10).toFixed(1)}" text-anchor="end">${esc(pct(vals[vals.length - 1]))}</text>
      <text class="axis" x="${x(0)}" y="${H - 8}" text-anchor="start">${esc(label(0))}</text>
      <text class="axis" x="${x(mid)}" y="${H - 8}" text-anchor="middle">${esc(label(mid))}</text>
      <text class="axis" x="${x(trend.length - 1)}" y="${H - 8}" text-anchor="end">${esc(label(trend.length - 1))}</text>
    </svg>
    <details style="margin-top:8px"><summary class="small" style="cursor:pointer;min-height:36px">${esc(t('adm.colRate'))} · ${esc(t('adm.colDrops'))}</summary>
      <table class="data"><thead><tr><th>${esc(t('adm.last14'))}</th><th class="num">${esc(t('adm.colRate'))}</th><th class="num">${esc(t('adm.colDrops'))}</th></tr></thead>
      <tbody>${trend.map((p) => `<tr><td>${esc(shortDate(p.date))}</td><td class="num">${esc(pct(p.rate))}</td><td class="num">${p.attempts}</td></tr>`).join('')}</tbody></table>
    </details>`;
}

function paintAreas() {
  const rows = overview.wards.slice().sort((a, b) => (a.rate ?? 2) - (b.rate ?? 2));
  root.querySelector('#areas').innerHTML = `
    <table class="data">
      <thead><tr><th>${esc(t('adm.colArea'))}</th><th class="num">${esc(t('adm.colRate'))}</th><th class="num">${esc(t('adm.colDrops'))}</th><th class="num">${esc(t('adm.colOpen'))}</th><th>${esc(t('adm.colRisk'))}</th></tr></thead>
      <tbody>${rows
        .map(
          (w) => `<tr>
            <td><strong>${esc(L(w.name))}</strong></td>
            <td class="num">${esc(pct(w.rate))}<div class="bar" style="margin-top:4px;min-width:60px"><i style="width:${w.rate == null ? 0 : Math.round(w.rate * 100)}%"></i></div></td>
            <td class="num">${w.attempts}</td>
            <td class="num">${w.openReports}</td>
            <td><span class="tag ${esc(w.risk)}">${esc(t('adm.risk.' + w.risk))}</span></td>
          </tr>`
        )
        .join('')}</tbody>
    </table>`;
}

/* ---------- hotspot map ---------- */

async function paintMap() {
  const box = root.querySelector('#map');
  if (map) {
    map.remove();
    map = null;
  }
  box.innerHTML = '';
  let ok = true;
  try {
    await loadStyle(LEAFLET_CSS);
    await loadScript(LEAFLET_JS);
    ok = !!window.L;
  } catch {
    ok = false;
  }
  if (!alive) return;
  if (!ok) return fallbackMap(box);

  const Lf = window.L;
  const pts = overview.wards.map((w) => [w.lat, w.lng]);
  map = Lf.map(box, { scrollWheelZoom: false }).setView(pts[0], 17);
  const tiles = Lf.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap contributors',
  }).addTo(map);
  let warned = false;
  tiles.on('tileerror', () => {
    if (warned) return;
    warned = true;
    root.querySelector('#mapNote').textContent = t('adm.mapOffline');
  });
  overview.wards.forEach((w) => {
    const c = RISK_COLOR[w.risk];
    Lf.circleMarker([w.lat, w.lng], { radius: w.risk === 'high' ? 22 : w.risk === 'medium' ? 18 : 14, color: c, weight: 2, fillColor: c, fillOpacity: 0.45 })
      .bindTooltip(`${L(w.name)}: ${pct(w.rate)} · ${t('adm.colOpen')} ${w.openReports}`)
      .addTo(map);
  });
  (overview.openReportPoints || []).forEach((p) => {
    Lf.circleMarker([p.lat, p.lng], { radius: 5, color: '#101418', weight: 2, fillColor: '#101418', fillOpacity: 1 }).bindTooltip(p.id).addTo(map);
  });
  map.fitBounds(Lf.latLngBounds(pts).pad(0.4));
  setTimeout(() => map && map.invalidateSize(), 60);
}

/** Simple SVG map used when Leaflet cannot load (offline): same markers, no tiles. */
function fallbackMap(box) {
  root.querySelector('#mapNote').textContent = t('adm.mapOffline');
  const ws = overview.wards;
  const lats = ws.map((w) => w.lat);
  const lngs = ws.map((w) => w.lng);
  const W = 600, H = 340, pad = 50;
  const minLat = Math.min(...lats), maxLat = Math.max(...lats), minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const px = (lng) => pad + ((lng - minLng) / (maxLng - minLng || 1)) * (W - pad * 2);
  const py = (lat) => H - pad - ((lat - minLat) / (maxLat - minLat || 1)) * (H - pad * 2);
  box.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:100%" role="img" aria-label="${esc(t('adm.map'))}">
      ${[1, 2, 3].map((i) => `<line class="grid" x1="${(W / 4) * i}" x2="${(W / 4) * i}" y1="0" y2="${H}"/><line class="grid" y1="${(H / 4) * i}" y2="${(H / 4) * i}" x1="0" x2="${W}"/>`).join('')}
      ${ws.map((w) => `<circle cx="${px(w.lng).toFixed(1)}" cy="${py(w.lat).toFixed(1)}" r="${w.risk === 'high' ? 24 : w.risk === 'medium' ? 19 : 15}" fill="${RISK_COLOR[w.risk]}" fill-opacity="0.45" stroke="${RISK_COLOR[w.risk]}" stroke-width="2"><title>${esc(L(w.name))}: ${esc(pct(w.rate))}</title></circle>
        <text class="axis" x="${px(w.lng).toFixed(1)}" y="${(py(w.lat) + 40).toFixed(1)}" text-anchor="middle">${esc(L(w.name))}</text>`).join('')}
      ${(overview.openReportPoints || []).map((p) => `<circle cx="${px(p.lng).toFixed(1)}" cy="${py(p.lat).toFixed(1)}" r="5" fill="#101418"><title>${esc(p.id)}</title></circle>`).join('')}
    </svg>`;
}

/* ---------- report queue ---------- */

let queueData = [];

const safeSrc = (s) => (typeof s === 'string' && (/^data:image\/(jpeg|png|webp);base64,/.test(s) || /^https:\/\//.test(s)) ? s : '');

async function paintQueue() {
  if (!alive) return;
  const wards = await api.getWards();
  queueData = await api.adminListReports(filters);
  if (!alive) return;
  const wardName = (id) => L((wards.find((w) => w.id === id) || {}).name);
  const box = root.querySelector('#queue');
  if (!queueData.length) {
    box.innerHTML = `<p class="sub">${esc(t('adm.noReports'))}</p>`;
    return;
  }
  box.innerHTML = queueData
    .map((r) => {
      const src = safeSrc(r.photo);
      const open = r.status === 'Submitted' || r.status === 'In Review';
      return `<article class="card report-card" data-id="${esc(r.id)}">
        ${src ? `<img class="thumb" src="${esc(src)}" alt="">` : `<div class="thumb" style="display:grid;place-items:center;font-size:11px;text-align:center;color:var(--muted)">${esc(t('adm.noPhoto'))}</div>`}
        <div class="stack">
          <div class="row spread">
            <strong>${esc(r.id)} · ${esc(t('rep.type.' + r.type))} · ${esc(wardName(r.ward))}</strong>
            <span class="tag ${esc(r.status.replace(' ', '-'))}">${esc(t('status.' + r.status))}</span>
          </div>
          ${r.note ? `<p>${esc(r.note)}</p>` : ''}
          <p class="small sub">${esc(r.landmark || '')}${r.landmark ? ' · ' : ''}${r.loc ? esc(r.loc.lat.toFixed(5) + ', ' + r.loc.lng.toFixed(5)) : esc(t('adm.noLoc'))} · ${esc(timeAgo(r.createdAt))} · ${esc(t('rep.supporters', { n: r.supporters }))}</p>
          ${r.adminNote ? `<p class="small">${esc(t('rep.note', { note: r.adminNote }))}</p>` : ''}
          ${
            open
              ? `<div class="row">
                  <div><label class="small" for="as-${esc(r.id)}">${esc(t('adm.assign'))}</label>
                    <select id="as-${esc(r.id)}" data-assign="${esc(r.id)}">
                      <option value="">${esc(t('adm.unassigned'))}</option>
                      ${TEAMS.map((tm) => `<option value="${tm}" ${r.assignee === tm ? 'selected' : ''}>${esc(t('adm.team.' + tm))}</option>`).join('')}
                    </select></div>
                </div>
                ${r.status === 'In Review' ? `<input type="text" data-note="${esc(r.id)}" placeholder="${esc(t('adm.notePrompt'))}" aria-label="${esc(t('adm.notePrompt'))}" maxlength="300">` : ''}
                <div class="row">
                  ${r.status === 'Submitted' ? `<button class="btn small" data-act="review" data-id="${esc(r.id)}" type="button">${esc(t('adm.markReview'))}</button>` : ''}
                  ${r.status === 'In Review' ? `<button class="btn small" data-act="resolve" data-id="${esc(r.id)}" type="button">${esc(t('adm.resolve'))}</button>` : ''}
                  <button class="btn small danger" data-act="reject" data-id="${esc(r.id)}" type="button">${esc(t('adm.reject'))}</button>
                </div>`
              : r.assignee
                ? `<p class="small sub">${esc(t('rep.assignedTo', { team: t('adm.team.' + r.assignee) }))}</p>`
                : ''
          }
        </div>
      </article>`;
    })
    .join('');

  box.onclick = async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.dataset.id;
    const patch =
      btn.dataset.act === 'review'
        ? { status: 'In Review' }
        : btn.dataset.act === 'reject'
          ? { status: 'Rejected' }
          : { status: 'Resolved', note: (box.querySelector(`[data-note="${CSS.escape(id)}"]`) || {}).value || '' };
    await update(id, patch);
  };
  box.onchange = async (e) => {
    const sel = e.target.closest('[data-assign]');
    if (sel) await update(sel.dataset.assign, { assignee: sel.value });
  };
}

async function update(id, patch) {
  try {
    await api.adminUpdateReport(id, patch);
    await refresh();
  } catch (e) {
    console.warn(e);
    toast(t('err.generic'));
  }
}

function exportCsv() {
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const head = ['id', 'type', 'ward', 'status', 'assignee', 'created', 'landmark', 'lat', 'lng', 'supporters', 'note'];
  const lines = queueData.map((r) =>
    [r.id, r.type, r.ward, r.status, r.assignee || '', new Date(r.createdAt).toISOString(), r.landmark || '', r.loc ? r.loc.lat : '', r.loc ? r.loc.lng : '', r.supporters, r.note || '']
      .map(q)
      .join(',')
  );
  const blob = new Blob([[head.join(',')].concat(lines).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'sortright-reports.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

