// AR Waste Scanner: live camera or uploaded photo -> on-device model -> overlay with bin colour,
// category and a one-line reason. Low confidence or no match always falls back to "Pick item from list".
import CONFIG from '../../config.js';
import { getRules, guidance } from '../rules.js';
import { loadDetector } from '../model.js';
import { openStream, closeStream, cameraMessageKey } from '../camera.js';
import { dHash } from '../hash.js';
import { settings } from '../settings.js';
import { t, getLang } from '../i18n.js';
import { esc, icon, binPill, toast } from '../ui.js';
import { speak } from '../voice.js';
import { session } from '../session.js';
import { openPicker } from './picker.js';

const FONT = 'Inter, "Noto Sans Devanagari", system-ui, sans-serif';

// The detector is expensive to load, so keep it for the whole visit.
let detector = null;
let detectorPromise = null;

let el = {};
let S = null;
let objectUrl = null;
let dpr = 1;
let resizeObs = null;

const newState = () => ({
  running: false,
  mode: 'idle', // 'idle' | 'live' | 'upload'
  modelFailed: false,
  cand: null,
  manualLock: 0,
  startedAt: 0,
  lastRun: 0,
  busy: false,
  hintShown: false,
  last: null,
  raf: 0,
  destroyed: false,
});

export async function render(root) {
  S = newState();
  root.innerHTML = `
    <section class="stack">
      <div>
        <h1>${esc(t('scan.title'))}</h1>
        <p class="sub">${esc(t('scan.sub'))}</p>
      </div>
      <div class="stage" id="stage" role="region" aria-label="${esc(t('scan.stageLabel'))}">
        <video id="cam" playsinline muted hidden></video>
        <img id="shot" alt="" hidden>
        <canvas id="ov"></canvas>
        <div class="idle" id="idle">${esc(t('scan.idle'))}</div>
      </div>
      <p class="small sub" id="status" role="status" aria-live="polite"></p>
      <div id="hint"></div>
      <div id="result"></div>
      <div class="row" id="actions">
        <button class="btn" id="camBtn" type="button">${icon('camera')}<span id="camLabel">${esc(t('scan.start'))}</span></button>
        <input id="file" type="file" accept="image/*" class="sr-only">
        <label class="btn ghost" for="file">${icon('upload')}<span>${esc(t('scan.upload'))}</span></label>
        <button class="btn ghost" id="pickBtn" type="button">${icon('list')}<span>${esc(t('scan.pick'))}</span></button>
      </div>
    </section>`;

  el = {
    stage: root.querySelector('#stage'),
    cam: root.querySelector('#cam'),
    shot: root.querySelector('#shot'),
    ov: root.querySelector('#ov'),
    idle: root.querySelector('#idle'),
    status: root.querySelector('#status'),
    hint: root.querySelector('#hint'),
    result: root.querySelector('#result'),
    camBtn: root.querySelector('#camBtn'),
    camLabel: root.querySelector('#camLabel'),
    file: root.querySelector('#file'),
    pickBtn: root.querySelector('#pickBtn'),
  };

  el.camBtn.addEventListener('click', () => (S.running ? stopCamera() : startCamera()));
  el.pickBtn.addEventListener('click', openManualPicker);
  el.file.addEventListener('change', () => {
    const f = el.file.files && el.file.files[0];
    el.file.value = '';
    if (f) onFile(f);
  });
  if (window.ResizeObserver) {
    resizeObs = new ResizeObserver(sizeCanvas);
    resizeObs.observe(el.stage);
  }
  sizeCanvas();
  renderResult();
  updateActions();
}

export function destroy() {
  if (!S) return;
  S.destroyed = true;
  cancelAnimationFrame(S.raf);
  if (el.cam) closeStream(el.cam);
  if (resizeObs) resizeObs.disconnect();
  resizeObs = null;
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
}

/* ---------- helpers ---------- */

const status = (msg) => {
  if (el.status) el.status.textContent = msg || '';
};

function sizeCanvas() {
  if (!el.stage || !el.ov) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  const r = el.stage.getBoundingClientRect();
  el.ov.width = Math.max(1, Math.round(r.width * dpr));
  el.ov.height = Math.max(1, Math.round(r.height * dpr));
  draw();
}

function setStageRatio(w, h) {
  if (w && h) el.stage.style.aspectRatio = `${w} / ${h}`;
  sizeCanvas();
}

function updateActions() {
  el.camLabel.textContent = S.running ? t('scan.stop') : t('scan.start');
  el.camBtn.classList.toggle('ghost', !!session.pending);
}

function speakGuidance(g) {
  const text = `${g.name}. ${g.category}. ${t('scan.goesIn', { bin: g.binName })}. ${g.reason}`;
  const ok = speak(text, getLang());
  if (!ok && getLang() === 'hi') toast(t('set.noHindiVoice'));
}

/* ---------- model ---------- */

async function ensureDetector() {
  if (detector) return true;
  if (S.modelFailed) return false;
  status(t('scan.loadingModel'));
  try {
    detectorPromise = detectorPromise || loadDetector(CONFIG.MODEL);
    detector = await detectorPromise;
    return true;
  } catch (e) {
    console.warn('Model failed to load', e);
    detectorPromise = null;
    S.modelFailed = true;
    return false;
  }
}

/* ---------- camera ---------- */

async function startCamera() {
  clearUpload();
  try {
    await openStream(el.cam);
  } catch (e) {
    status(t(cameraMessageKey(e.code)));
    return;
  }
  el.cam.hidden = false;
  el.shot.hidden = true;
  el.idle.hidden = true;
  const ratio = () => setStageRatio(el.cam.videoWidth, el.cam.videoHeight);
  if (el.cam.videoWidth) ratio();
  else el.cam.addEventListener('loadedmetadata', ratio, { once: true });
  S.running = true;
  S.mode = 'live';
  S.startedAt = performance.now();
  S.hintShown = false;
  S.modelFailed = false;
  updateActions();

  const ok = await ensureDetector();
  if (!S.running || S.destroyed) return;
  if (!ok) {
    stopCamera();
    status(t('scan.modelFail'));
    showPickHint(t('scan.modelFail'));
    return;
  }
  status(t('scan.aim'));
  loop();
}

function stopCamera() {
  if (!S) return;
  S.running = false;
  S.mode = el.shot && !el.shot.hidden ? 'upload' : 'idle';
  cancelAnimationFrame(S.raf);
  closeStream(el.cam);
  el.cam.hidden = true;
  if (el.shot.hidden) el.idle.hidden = false;
  S.last = null;
  status('');
  draw();
  updateActions();
}

function loop() {
  if (!S.running || S.destroyed) return;
  const now = performance.now();
  const rules = getRules();
  if (!S.busy && now - S.lastRun > rules.detection.intervalMs && el.cam.readyState >= 2) {
    S.busy = true;
    S.lastRun = now;
    detector
      .detect(el.cam)
      .then((preds) => S.running && handle(preds, true))
      .catch((e) => console.warn('detect failed', e))
      .finally(() => {
        S.busy = false;
      });
  }
  draw();
  S.raf = requestAnimationFrame(loop);
}

/* ---------- upload ---------- */

function clearUpload() {
  el.shot.hidden = true;
  el.shot.removeAttribute('src');
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
}

function onFile(file) {
  if (S.running) stopCamera();
  clearUpload();
  S.last = null;
  objectUrl = URL.createObjectURL(file);
  el.shot.onload = async () => {
    S.mode = 'upload';
    setStageRatio(el.shot.naturalWidth, el.shot.naturalHeight);
    el.idle.hidden = true;
    status(t('scan.analysing'));
    const ok = await ensureDetector();
    if (!ok) {
      status(t('scan.modelFail'));
      showPickHint(t('scan.modelFail'));
      return;
    }
    try {
      const preds = await detector.detect(el.shot);
      const best = handle(preds, false);
      status(best ? '' : t('scan.noMatchPhoto'));
      if (!best) showPickHint(t('scan.noMatchPhoto'));
      draw();
    } catch (e) {
      console.warn(e);
      status(t('err.generic'));
    }
  };
  el.shot.src = objectUrl;
  el.shot.hidden = false;
  el.cam.hidden = true;
}

/* ---------- detection handling ---------- */

function handle(preds, live) {
  const d = getRules().detection;
  const sw = live ? el.cam.videoWidth : el.shot.naturalWidth;
  const sh = live ? el.cam.videoHeight : el.shot.naturalHeight;
  let best = null;
  let bestRank = 0;
  for (const p of preds) {
    if (!p.itemId || p.score < d.minScore) continue;
    const area = p.bbox && sw && sh ? (p.bbox[2] * p.bbox[3]) / (sw * sh) : 0.5;
    const rank = p.score * (0.5 + Math.min(area, 0.6));
    if (rank > bestRank) {
      bestRank = rank;
      best = p;
    }
  }
  if (!best) {
    S.last = live ? S.last : null;
    if (live) maybeHint();
    return null;
  }
  S.last = { itemId: best.itemId, bbox: best.bbox, score: best.score, t: performance.now() };
  if (Date.now() < S.manualLock) return best;

  const pendingId = session.pending && session.pending.itemId;
  if (best.score >= d.confirmScore) {
    S.cand = S.cand && S.cand.itemId === best.itemId ? { itemId: best.itemId, n: S.cand.n + 1 } : { itemId: best.itemId, n: 1 };
    if (S.cand.n >= (live ? d.stableFrames : 1) && pendingId !== best.itemId) {
      setResult(best.itemId, { score: best.score, source: live ? 'camera' : 'upload', label: best.label });
    }
  } else {
    S.cand = null;
    if (pendingId !== best.itemId) showUncertain(best, live ? 'camera' : 'upload');
  }
  return best;
}

function maybeHint() {
  const d = getRules().detection;
  if (S.hintShown || session.pending) return;
  if (performance.now() - S.startedAt > d.noMatchHintMs) {
    S.hintShown = true;
    showPickHint(t('scan.noMatch'));
  }
}

function showPickHint(message) {
  el.hint.innerHTML = `
    <div class="card warn stack">
      <p>${esc(message)}</p>
      <button class="btn small" id="hintPick" type="button">${icon('list', 18)}<span>${esc(t('scan.pick'))}</span></button>
    </div>`;
  el.hint.querySelector('#hintPick').addEventListener('click', openManualPicker);
}

function showUncertain(best, source) {
  const g = guidance(best.itemId);
  el.hint.innerHTML = `
    <div class="card warn stack">
      <p><strong>${esc(t('scan.notSure', { item: g.name }))}</strong></p>
      <div class="row">
        <button class="btn small" id="yesBtn" type="button">${esc(t('scan.confirmYes'))}</button>
        <button class="btn small ghost" id="noBtn" type="button">${esc(t('scan.pick'))}</button>
      </div>
    </div>`;
  el.hint.querySelector('#yesBtn').addEventListener('click', () => {
    S.manualLock = Date.now() + 10000;
    setResult(best.itemId, { score: best.score, source, label: best.label });
  });
  el.hint.querySelector('#noBtn').addEventListener('click', openManualPicker);
}

function openManualPicker() {
  openPicker({
    onPick: (id) => {
      S.manualLock = Date.now() + 10000;
      S.last = null;
      draw();
      setResult(id, { score: 1, source: 'manual', label: '' });
    },
  });
}

/* ---------- result ---------- */

function setResult(itemId, { score, source, label }) {
  const g = guidance(itemId);
  if (!g) return;
  let hash = null;
  if (source === 'camera') hash = dHash(el.cam);
  else if (source === 'upload') hash = dHash(el.shot);
  session.pending = { itemId, hash, score, source, label: label || '', t: Date.now() };
  el.hint.innerHTML = '';
  renderResult();
  updateActions();
  if (settings.get('voice')) speakGuidance(g);
}

function renderResult() {
  const p = session.pending;
  if (!p) {
    el.result.innerHTML = '';
    return;
  }
  const g = guidance(p.itemId);
  const src =
    p.source === 'camera'
      ? t('scan.srcCamera', { label: p.label || g.name })
      : p.source === 'upload'
        ? t('scan.srcUpload', { label: p.label || g.name })
        : t('scan.srcManual');
  el.result.innerHTML = `
    <article class="card result hero" style="--bin:${esc(g.hex)}" aria-live="polite">
      <p class="small sub">${esc(src)}</p>
      <h2>${esc(g.name)}</h2>
      ${binPill(g.hex, `${g.binName} · ${g.category}`)}
      <p class="reason">${esc(g.reason)}</p>
      <p class="small sub" style="margin-top:8px">${esc(t('scan.earn', { n: g.points }))}</p>
      <div class="row" style="margin-top:14px">
        <a class="btn" href="#/bins" id="dropBtn">${esc(t('scan.drop'))}</a>
        <button class="btn ghost" id="listenBtn" type="button">${icon('speaker', 18)}<span>${esc(t('common.listen'))}</span></button>
      </div>
      <button class="link" id="notRight" type="button">${esc(t('scan.notRight'))}</button>
    </article>`;
  el.result.querySelector('#listenBtn').addEventListener('click', () => speakGuidance(g));
  el.result.querySelector('#notRight').addEventListener('click', openManualPicker);
}

/* ---------- overlay drawing ---------- */

function wrap(ctx, text, maxW, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width <= maxW || !line) line = test;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/\s*\S*$/, '') + '…';
    return kept;
  }
  return lines;
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function draw() {
  if (!el.ov) return;
  const ctx = el.ov.getContext('2d');
  ctx.clearRect(0, 0, el.ov.width, el.ov.height);
  const L = S && S.last;
  if (!L) return;
  if (S.mode === 'live' && performance.now() - L.t > 1500) return;
  const live = S.mode === 'live';
  const sw = live ? el.cam.videoWidth : el.shot.naturalWidth;
  const sh = live ? el.cam.videoHeight : el.shot.naturalHeight;
  if (!sw || !sh) return;
  const g = guidance(L.itemId);
  if (!g) return;

  const cw = el.ov.width;
  const ch = el.ov.height;
  const s = Math.min(cw / sw, ch / sh);
  const ox = (cw - sw * s) / 2;
  const oy = (ch - sh * s) / 2;
  const b = L.bbox || [sw * 0.15, sh * 0.15, sw * 0.7, sh * 0.7];
  const x = ox + b[0] * s;
  const y = oy + b[1] * s;
  const w = b[2] * s;
  const h = b[3] * s;

  // Box: white halo + bin colour, so it reads on any background.
  rr(ctx, x, y, w, h, 12 * dpr);
  ctx.lineWidth = 8 * dpr;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.stroke();
  ctx.lineWidth = 4 * dpr;
  ctx.strokeStyle = g.hex;
  ctx.stroke();

  // Info panel: category + bin on the first line, the one-line reason below.
  const pad = 10 * dpr;
  const fs = 13 * dpr;
  const lh = 18 * dpr;
  const panelW = Math.min(cw - 16 * dpr, Math.max(w, 230 * dpr));
  ctx.font = `600 ${fs}px ${FONT}`;
  const title = `${g.category} · ${g.binName}`;
  const titleLines = wrap(ctx, title, panelW - pad * 2, 2);
  ctx.font = `500 ${fs}px ${FONT}`;
  const reasonLines = wrap(ctx, g.reason, panelW - pad * 2, 2);
  const panelH = pad * 2 + lh * (titleLines.length + reasonLines.length);
  const px = Math.min(Math.max(x, 8 * dpr), cw - panelW - 8 * dpr);
  let py = y + h + 8 * dpr;
  if (py + panelH > ch - 4 * dpr) py = y - panelH - 8 * dpr;
  if (py < 4 * dpr) py = Math.max(4 * dpr, y + 8 * dpr);

  ctx.fillStyle = g.hex;
  rr(ctx, px, py, panelW, panelH, 10 * dpr);
  ctx.fill();
  ctx.lineWidth = 2 * dpr;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  let ty = py + pad + lh / 2;
  ctx.font = `700 ${fs}px ${FONT}`;
  titleLines.forEach((ln) => {
    ctx.fillText(ln, px + pad, ty);
    ty += lh;
  });
  ctx.font = `500 ${fs}px ${FONT}`;
  reasonLines.forEach((ln) => {
    ctx.fillText(ln, px + pad, ty);
    ty += lh;
  });
}
