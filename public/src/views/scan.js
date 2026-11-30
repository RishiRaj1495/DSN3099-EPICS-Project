// AR Waste Scanner: live camera or uploaded photo -> on-device model -> overlay with bin colour,
// category and a one-line reason. Low confidence or no match always falls back to quick-pick / full list.
import CONFIG from '../../config.js';
import { api } from '../services/index.js';
import { getRules, guidance, binKeyFor, binName, catName, searchItems } from '../rules.js';
import { loadDetector } from '../model.js';
import { openStream, closeStream, cameraMessageKey, supportsTorch, setTorch } from '../camera.js';
import { dHash } from '../hash.js';
import { settings } from '../settings.js';
import { t, L, getLang } from '../i18n.js';
import { esc, icon, binPill, openSheet, toast } from '../ui.js';
import { speak, stopSpeaking } from '../voice.js';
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
let quickFilter = 'all';

const newState = () => ({
  running: false,
  mode: 'idle', // 'idle' | 'live' | 'upload'
  facingMode: 'environment',
  torchOn: false,
  modelFailed: false,
  cand: null,
  manualLock: 0,
  startedAt: 0,
  lastRun: 0,
  busy: false,
  hintShown: false,
  last: null,
  aiItems: null,
  aiIdx: 0,
  raf: 0,
  destroyed: false,
});

export async function render(root) {
  S = newState();
  const rules = getRules();
  const binKeys = Object.keys(rules.bins);
  root.innerHTML = `
    <section class="scan-shell">
      <div class="stage" id="stage" role="region" aria-label="${esc(t('scan.stageLabel'))}">
        <video id="cam" playsinline muted hidden></video>
        <img id="shot" alt="" hidden>
        <canvas id="ov"></canvas>
        <div class="reticle" aria-hidden="true"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i></div>
        <div class="stage-hud">
          <p class="status-pill" id="status" role="status" aria-live="polite"></p>
          <div class="row" style="gap:6px;pointer-events:auto">
            <button type="button" class="hud-icon-btn" id="torchBtn" hidden aria-pressed="false" aria-label="${esc(t('scan.torch'))}" title="${esc(t('scan.torch'))}">${icon('flash', 16)}</button>
            <button type="button" class="hud-icon-btn" id="flipBtn" hidden aria-label="${esc(t('scan.flipCam'))}" title="${esc(t('scan.flipCam'))}">${icon('flip', 16)}</button>
            <button type="button" class="ai-scan-btn" id="aiBtn" hidden>${esc(t('scan.aiScan'))}</button>
            <button type="button" class="cam-stop-btn" id="stopBtn" hidden>${esc(t('scan.stop'))}</button>
          </div>
        </div>
        <div class="idle" id="idle">
          <div class="idle-inner">
            <div class="idle-cta">
              <button class="btn cam-hero" id="camBtn" type="button">${icon('camera', 20)}<span>${esc(t('scan.start'))}</span></button>
              <input id="file" type="file" accept="image/*" class="sr-only">
              <label class="btn ghost" for="file" style="border-radius:999px">${icon('upload', 18)}<span>${esc(t('scan.upload'))}</span></label>
            </div>
            <p class="idle-sub">${esc(t('scan.idle'))}</p>
            <div class="bin-legend" id="binLegend">
              ${binKeys
                .map(
                  (k) =>
                    `<button type="button" class="guide-pill" data-guide="${esc(k)}"><i class="dot" style="background:${esc(rules.bins[k].hex)}"></i><span>${esc(binName(k))}</span></button>`
                )
                .join('')}
            </div>
          </div>
        </div>
      </div>

      <div id="hint"></div>

      <div class="quick-tray">
        <div class="tray-head">
          <span class="label" style="margin:0">${esc(t('scan.quickPick'))}</span>
          <div class="row" style="gap:6px">
            <button type="button" class="guide-link-btn" id="guideBtn">${esc(t('scan.binGuide'))}</button>
            <button type="button" class="guide-link-btn" id="pickBtn">${esc(t('scan.fullList'))}</button>
          </div>
        </div>
        <div class="search-row">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          <input type="search" id="quickSearch" placeholder="${esc(t('scan.searchPh'))}" aria-label="${esc(t('scan.pick'))}" autocomplete="off">
          <button type="button" class="clear-search" id="clearSearch" aria-label="${esc(t('common.close'))}">×</button>
        </div>
        <div class="filter-strip" id="filterStrip" role="group" aria-label="${esc(t('scan.binGuide'))}">
          <button type="button" class="fchip" data-bin="all" aria-pressed="${quickFilter === 'all'}">${esc(t('common.all'))}</button>
          ${binKeys
            .map(
              (k) =>
                `<button type="button" class="fchip" data-bin="${esc(k)}" aria-pressed="${quickFilter === k}"><i class="dot" style="background:${esc(rules.bins[k].hex)}"></i><span>${esc(binName(k))}</span></button>`
            )
            .join('')}
        </div>
        <div class="item-rail" id="quickRail"></div>
      </div>

      <div id="result"></div>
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
    torchBtn: root.querySelector('#torchBtn'),
    flipBtn: root.querySelector('#flipBtn'),
    aiBtn: root.querySelector('#aiBtn'),
    stopBtn: root.querySelector('#stopBtn'),
    file: root.querySelector('#file'),
    pickBtn: root.querySelector('#pickBtn'),
    quickSearch: root.querySelector('#quickSearch'),
    clearSearch: root.querySelector('#clearSearch'),
    quickRail: root.querySelector('#quickRail'),
    filterStrip: root.querySelector('#filterStrip'),
  };

  el.camBtn.addEventListener('click', () => startCamera());
  el.flipBtn.addEventListener('click', async () => {
    if (!S || !S.running) return;
    S.facingMode = S.facingMode === 'environment' ? 'user' : 'environment';
    stopCamera();
    await startCamera();
  });
  el.torchBtn.addEventListener('click', async () => {
    if (!S || !S.running) return;
    const next = !S.torchOn;
    if (await setTorch(el.cam, next)) {
      S.torchOn = next;
      el.torchBtn.setAttribute('aria-pressed', String(next));
      el.torchBtn.classList.toggle('on', next);
    }
  });
  el.aiBtn.addEventListener('click', () => runAiDeepScan());
  el.stopBtn.addEventListener('click', () => {
    stopCamera();
    clearUpload();
  });
  el.pickBtn.addEventListener('click', openManualPicker);
  root.querySelector('#guideBtn').addEventListener('click', () => openBinGuide(quickFilter === 'all' ? binKeys[0] : quickFilter));
  root.querySelector('#binLegend').addEventListener('click', (e) => {
    const b = e.target.closest('[data-guide]');
    if (b) openBinGuide(b.dataset.guide);
  });
  el.quickSearch.addEventListener('input', () => renderQuickRail());
  el.clearSearch.addEventListener('click', () => {
    el.quickSearch.value = '';
    renderQuickRail();
    el.quickSearch.focus();
  });
  el.filterStrip.addEventListener('click', (e) => {
    const b = e.target.closest('.fchip');
    if (!b) return;
    quickFilter = b.dataset.bin;
    el.filterStrip.querySelectorAll('.fchip').forEach((c) => c.setAttribute('aria-pressed', String(c === b)));
    renderQuickRail();
  });
  el.quickRail.addEventListener('click', (e) => {
    const b = e.target.closest('.item-pill');
    if (!b) return;
    pickItemById(b.dataset.id);
  });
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
  renderQuickRail();
  renderResult();
  updateActions();
}

export function destroy() {
  if (!S) return;
  S.destroyed = true;
  S.running = false;
  stopSpeaking();
  cancelAnimationFrame(S.raf);
  if (el.cam) closeStream(el.cam);
  if (resizeObs) resizeObs.disconnect();
  resizeObs = null;
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
}

/* ---------- helpers ---------- */

const status = (msg) => {
  if (!el.status) return;
  if (!msg) {
    el.status.innerHTML = '';
    return;
  }
  el.status.innerHTML = (S && S.running ? '<i class="live-dot"></i>' : '') + `<span>${esc(msg)}</span>`;
};

function sizeCanvas() {
  if (!el.stage || !el.ov) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  const r = el.stage.getBoundingClientRect();
  el.ov.width = Math.max(1, Math.round(r.width * dpr));
  el.ov.height = Math.max(1, Math.round(r.height * dpr));
  draw();
}

function updateActions() {
  const active = !!(S && (S.running || S.mode === 'upload'));
  if (el.stopBtn) el.stopBtn.hidden = !active;
  if (el.aiBtn) el.aiBtn.hidden = !active;
  if (el.flipBtn) el.flipBtn.hidden = !(S && S.running);
  if (el.torchBtn) {
    const hasTorch = !!(S && S.running && supportsTorch(el.cam));
    el.torchBtn.hidden = !hasTorch;
    if (!hasTorch && S) {
      S.torchOn = false;
      el.torchBtn.classList.remove('on');
      el.torchBtn.setAttribute('aria-pressed', 'false');
    }
  }
}

function captureFrameDataUrl() {
  const src = S && S.mode === 'upload' && !el.shot.hidden ? el.shot : el.cam;
  const sw = src === el.cam ? el.cam.videoWidth : el.shot.naturalWidth;
  const sh = src === el.cam ? el.cam.videoHeight : el.shot.naturalHeight;
  if (!sw || !sh) return null;
  const k = Math.min(1, 640 / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw * k));
  c.height = Math.max(1, Math.round(sh * k));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.78);
}

async function runAiDeepScan() {
  if (!S || S.aiBusy) return;
  const image = captureFrameDataUrl();
  if (!image) return;
  S.aiBusy = true;
  if (el.aiBtn) el.aiBtn.disabled = true;
  status(t('scan.aiBusy'));
  try {
    const { result } = await api.analyzeImage({ image, mimeType: 'image/jpeg' });
    if (S.destroyed) return;
    S.manualLock = Date.now() + 15000;
    setAiResult(result);
    status('');
  } catch (e) {
    if (S.destroyed) return;
    const msg =
      e.message === 'gemini_not_configured'
        ? t('scan.aiNoKey')
        : e.detail
          ? e.detail
          : `${t('scan.aiFail')} (${e.message})`;
    status('');
    toast(msg, 5200);
  } finally {
    if (S) S.aiBusy = false;
    if (el.aiBtn) el.aiBtn.disabled = false;
  }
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
    await openStream(el.cam, { facingMode: S.facingMode });
  } catch (e) {
    status(t(cameraMessageKey(e.code)));
    return;
  }
  el.cam.hidden = false;
  el.shot.hidden = true;
  el.idle.hidden = true;
  el.stage.classList.add('live');
  if (el.cam.videoWidth) sizeCanvas();
  else el.cam.addEventListener('loadedmetadata', sizeCanvas, { once: true });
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
  if (el.shot.hidden) {
    el.idle.hidden = false;
    el.stage.classList.remove('live');
  }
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
  if (!el.shot) return;
  el.shot.hidden = true;
  el.shot.removeAttribute('src');
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
  if (S && !S.running) {
    S.mode = 'idle';
    if (el.idle) el.idle.hidden = false;
    if (el.stage) el.stage.classList.remove('live');
    S.last = null;
    status('');
    draw();
    updateActions();
  }
}

function onFile(file) {
  if (S.running) stopCamera();
  clearUpload();
  S.last = null;
  objectUrl = URL.createObjectURL(file);
  el.shot.onload = async () => {
    S.mode = 'upload';
    el.idle.hidden = true;
    el.stage.classList.add('live');
    sizeCanvas();
    updateActions();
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
  const canAi = !!(S && (S.running || S.mode === 'upload'));
  el.hint.innerHTML = `
    <div class="card warn row spread">
      <p class="small" style="flex:1;min-width:160px">${esc(message)}</p>
      <div class="row" style="gap:6px">
        ${canAi ? `<button class="btn small" id="hintAi" type="button">${esc(t('scan.aiScan'))}</button>` : ''}
        <button class="btn small ghost" id="hintPick" type="button">${icon('list', 16)}<span>${esc(t('scan.fullList'))}</span></button>
      </div>
    </div>`;
  const hintAi = el.hint.querySelector('#hintAi');
  if (hintAi) hintAi.addEventListener('click', () => runAiDeepScan());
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

function pickItemById(id) {
  S.manualLock = Date.now() + 10000;
  S.last = null;
  draw();
  setResult(id, { score: 1, source: 'manual', label: '' });
}

function renderQuickRail() {
  if (!el.quickRail) return;
  const rules = getRules();
  const q = el.quickSearch ? el.quickSearch.value.trim() : '';
  if (el.clearSearch) el.clearSearch.classList.toggle('show', q.length > 0);
  const curId = session.pending && session.pending.itemId;
  const base = q ? searchItems(q) : rules.items;
  const items = base.filter((it) => quickFilter === 'all' || binKeyFor(it) === quickFilter);
  el.quickRail.innerHTML = items.length
    ? items
        .map((it) => {
          const hex = rules.bins[binKeyFor(it)].hex;
          return `<button type="button" class="item-pill ${curId === it.id ? 'active' : ''}" data-id="${esc(it.id)}"><i class="dot" style="background:${esc(hex)}"></i><span>${esc(L(it.name))}</span></button>`;
        })
        .join('')
    : `<span class="small sub" style="padding:8px 4px">${esc(t('scan.noMatchSearch'))}</span>`;
}

function openBinGuide(initialBin) {
  const rules = getRules();
  const binKeys = Object.keys(rules.bins);
  let active = rules.bins[initialBin] ? initialBin : binKeys[0];
  openSheet(t('scan.binGuide'), (body, sheet) => {
    const drawGuide = () => {
      const bin = rules.bins[active];
      const cats = Object.entries(rules.categories).filter(([, c]) => c.bin === active);
      const items = rules.items.filter((it) => binKeyFor(it) === active);
      body.innerHTML = `
        <p class="small sub" style="margin-bottom:10px">${esc(t('scan.guideSub'))}</p>
        <div class="guide-tabs" role="tablist">
          ${binKeys
            .map((k) => {
              const sel = k === active;
              return `<button type="button" class="guide-tab" data-gtab="${esc(k)}" aria-selected="${sel}" style="${sel ? `background:${esc(rules.bins[k].hex)};color:#fff;border-color:transparent` : ''}">${esc(binName(k))}</button>`;
            })
            .join('')}
        </div>
        <div class="stack">
          <div>${binPill(bin.hex, `${binName(active)} · ${cats.map(([ck]) => catName(ck)).join(', ')}`)}</div>
          <p class="label" style="margin:6px 0 0">${esc(t('scan.guideItems'))}</p>
          <div class="guide-items">
            ${items
              .map(
                (it) =>
                  `<button type="button" class="pick-item" data-pick="${esc(it.id)}" style="--bin:${esc(bin.hex)}">
                     <span class="sw" aria-hidden="true"></span>
                     <span class="grow"><strong>${esc(L(it.name))}</strong><br><span class="small sub">${esc(L(it.reason))}</span></span>
                   </button>`
              )
              .join('')}
          </div>
        </div>`;
      body.querySelectorAll('[data-gtab]').forEach((b) =>
        b.addEventListener('click', () => {
          active = b.dataset.gtab;
          drawGuide();
        })
      );
      body.querySelectorAll('[data-pick]').forEach((b) =>
        b.addEventListener('click', () => {
          sheet.close();
          pickItemById(b.dataset.pick);
        })
      );
    };
    drawGuide();
  });
}

function openManualPicker() {
  openPicker({
    onPick: pickItemById,
  });
}

/* ---------- result ---------- */

function setAiResult(ai, idx = 0) {
  const list = Array.isArray(ai.itemsDetected) && ai.itemsDetected.length ? ai.itemsDetected : [ai];
  const chosen = list[idx] || list[0];
  S.aiItems = list;
  S.aiIdx = idx;
  const g = guidance(chosen.matchedItemId);
  if (!g) return;
  const src = S && S.mode === 'upload' && !el.shot.hidden ? el.shot : el.cam;
  const hash = src ? dHash(src) : null;
  session.pending = {
    itemId: chosen.matchedItemId,
    hash,
    score: chosen.confidence || 0.9,
    source: 'ai',
    label: chosen.itemName,
    ai: { ...chosen, itemsDetected: list },
    t: Date.now(),
  };
  el.hint.innerHTML = '';
  renderQuickRail();
  renderResult();
  updateActions();
  draw();
  if (settings.get('voice')) {
    const hi = getLang() === 'hi';
    speakGuidance({
      ...g,
      name: hi ? chosen.itemNameHi : chosen.itemName,
      reason: hi ? chosen.reasonHi : chosen.reasonEn,
    });
  }
}

function setResult(itemId, { score, source, label }) {
  S.aiItems = null;
  S.aiIdx = 0;
  const g = guidance(itemId);
  if (!g) return;
  let hash = null;
  if (source === 'camera') hash = dHash(el.cam);
  else if (source === 'upload') hash = dHash(el.shot);
  session.pending = { itemId, hash, score, source, label: label || '', t: Date.now() };
  el.hint.innerHTML = '';
  renderQuickRail();
  renderResult();
  updateActions();
  if (settings.get('voice')) speakGuidance(g);
}

function renderResult() {
  const p = session.pending;
  if (!p) {
    el.result.innerHTML = '';
    if (el.stage) el.stage.classList.remove('has-bin');
    return;
  }
  const g = guidance(p.itemId);
  const ai = p.ai || null;
  const hi = getLang() === 'hi';
  const displayName = ai ? (hi ? ai.itemNameHi : ai.itemName) : g.name;
  const displayReason = ai ? (hi ? ai.reasonHi : ai.reasonEn) : g.reason;
  if (el.stage) {
    el.stage.classList.add('has-bin');
    el.stage.style.setProperty('--bin', g.hex);
  }
  const src =
    p.source === 'ai'
      ? t('scan.srcAi', { pct: Math.round((ai.confidence || 0.9) * 100) })
      : p.source === 'camera'
        ? t('scan.srcCamera', { label: p.label || g.name })
        : p.source === 'upload'
          ? t('scan.srcUpload', { label: p.label || g.name })
          : t('scan.srcManual');
  const voiceOn = !!settings.get('voice');
  const matTags = ai
    ? `<div class="mat-chips">
         <span class="tag">${esc(t('scan.mat.' + ai.material))}</span>
         <span class="tag">${esc(t('scan.cond.' + ai.condition))}</span>
         ${ai.heatmapFocus ? `<span class="tag">${esc(ai.heatmapFocus)}</span>` : ''}
       </div>`
    : '';
  const multiList = ai && ai.itemsDetected && ai.itemsDetected.length > 1 ? ai.itemsDetected : null;
  const multiHtml = multiList
    ? `<div class="multi-box">
         <p class="small sub" style="margin-bottom:6px">${esc(t('scan.multiFound', { n: multiList.length }))}</p>
         <div class="multi-pills">
           ${multiList
             .map(
               (it, i) =>
                 `<button type="button" class="multi-pill ${i === (S ? S.aiIdx : 0) ? 'active' : ''}" data-aidx="${i}"><i class="dot" style="background:${esc(it.binHex)}"></i><span>${esc(hi ? it.itemNameHi : it.itemName)}</span></button>`
             )
             .join('')}
         </div>
       </div>`
    : '';
  el.result.innerHTML = `
    <article class="verdict-sheet" style="--bin:${esc(g.hex)}" aria-live="polite">
      <div class="verdict-top">
        <div>
          <p class="small sub">${esc(src)}</p>
          <h2 class="verdict-title">${esc(displayName)}</h2>
        </div>
        <div class="sheet-btns">
          <button class="icon-circle" id="listenBtn" type="button" aria-label="${esc(t('common.listen'))}" title="${esc(t('common.listen'))}">${icon('speaker', 18)}</button>
          <button class="icon-circle" id="closeResult" type="button" aria-label="${esc(t('common.close'))}">×</button>
        </div>
      </div>
      ${multiHtml}
      <div class="row" style="gap:8px">
        ${binPill(g.hex, `${g.binName} · ${g.category}`)}
        <button class="voice-toggle" id="autoVoiceBtn" type="button" aria-pressed="${voiceOn}">${esc(t(voiceOn ? 'scan.autoVoiceOn' : 'scan.autoVoiceOff'))}</button>
      </div>
      ${matTags}
      <p class="reason">${esc(displayReason)}</p>
      <p class="small sub" style="margin-top:4px">${esc(t('scan.earn', { n: g.points }))}</p>
      <div class="verdict-actions">
        <a class="btn" href="#/bins" id="dropBtn">${esc(t('scan.drop'))}</a>
        <button class="btn ghost" id="notRight" type="button">${esc(t('scan.fullList'))}</button>
      </div>
    </article>`;
  el.result.querySelectorAll('[data-aidx]').forEach((b) =>
    b.addEventListener('click', () => {
      if (ai) setAiResult(ai, Number(b.dataset.aidx));
    })
  );
  el.result.querySelector('#listenBtn').addEventListener('click', () => speakGuidance({ ...g, name: displayName, reason: displayReason }));
  el.result.querySelector('#closeResult').addEventListener('click', () => {
    stopSpeaking();
    S.manualLock = Date.now() + 3000;
    S.aiItems = null;
    session.pending = null;
    renderQuickRail();
    renderResult();
    draw();
  });
  el.result.querySelector('#autoVoiceBtn').addEventListener('click', (e) => {
    const next = !settings.get('voice');
    settings.set({ voice: next });
    e.currentTarget.setAttribute('aria-pressed', String(next));
    e.currentTarget.textContent = t(next ? 'scan.autoVoiceOn' : 'scan.autoVoiceOff');
    if (next) speakGuidance(g);
    else stopSpeaking();
  });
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

function drawBoxWithPanel(ctx, { x, y, w, h, hex, title, subtitle, cw, ch, highlight = true }) {
  rr(ctx, x, y, w, h, 12 * dpr);
  ctx.lineWidth = (highlight ? 8 : 5) * dpr;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.stroke();
  ctx.lineWidth = (highlight ? 4 : 2.5) * dpr;
  ctx.strokeStyle = hex;
  ctx.stroke();

  const pad = 9 * dpr;
  const fs = 12.5 * dpr;
  const lh = 17 * dpr;
  const panelW = Math.min(cw - 16 * dpr, Math.max(w, 190 * dpr));
  ctx.font = `700 ${fs}px ${FONT}`;
  const titleLines = wrap(ctx, title, panelW - pad * 2, 2);
  ctx.font = `500 ${fs}px ${FONT}`;
  const subLines = subtitle ? wrap(ctx, subtitle, panelW - pad * 2, 2) : [];
  const panelH = pad * 2 + lh * (titleLines.length + subLines.length);
  const px = Math.min(Math.max(x, 8 * dpr), cw - panelW - 8 * dpr);
  let py = y + h + 8 * dpr;
  if (py + panelH > ch - 4 * dpr) py = y - panelH - 8 * dpr;
  if (py < 4 * dpr) py = Math.max(4 * dpr, y + 8 * dpr);

  ctx.fillStyle = hex;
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
  subLines.forEach((ln) => {
    ctx.fillText(ln, px + pad, ty);
    ty += lh;
  });
}

function draw() {
  if (!el.ov) return;
  const ctx = el.ov.getContext('2d');
  ctx.clearRect(0, 0, el.ov.width, el.ov.height);
  const live = S.mode === 'live';
  const sw = live ? el.cam.videoWidth : el.shot.naturalWidth;
  const sh = live ? el.cam.videoHeight : el.shot.naturalHeight;
  if (!sw || !sh) return;

  const cw = el.ov.width;
  const ch = el.ov.height;
  const s = live ? Math.max(cw / sw, ch / sh) : Math.min(cw / sw, ch / sh);
  const ox = (cw - sw * s) / 2;
  const oy = (ch - sh * s) / 2;

  if (S && S.aiItems && S.aiItems.length) {
    const hi = getLang() === 'hi';
    S.aiItems.forEach((it, idx) => {
      if (!it.box_2d) return;
      const [ymin, xmin, ymax, xmax] = it.box_2d;
      const x = ox + (xmin / 1000) * sw * s;
      const y = oy + (ymin / 1000) * sh * s;
      const w = ((xmax - xmin) / 1000) * sw * s;
      const h = ((ymax - ymin) / 1000) * sh * s;
      if (w < 8 || h < 8) return;
      const g = guidance(it.matchedItemId);
      drawBoxWithPanel(ctx, {
        x, y, w, h,
        hex: it.binHex || (g && g.hex) || '#1b7a49',
        title: `${hi ? it.itemNameHi : it.itemName}${g ? ' · ' + g.binName : ''}`,
        subtitle: '',
        cw, ch,
        highlight: idx === S.aiIdx,
      });
    });
    return;
  }

  const L_cur = S && S.last;
  if (!L_cur) return;
  if (S.mode === 'live' && performance.now() - L_cur.t > 1500) return;
  const g = guidance(L_cur.itemId);
  if (!g) return;

  const b = L_cur.bbox || [sw * 0.15, sh * 0.15, sw * 0.7, sh * 0.7];
  drawBoxWithPanel(ctx, {
    x: ox + b[0] * s,
    y: oy + b[1] * s,
    w: b[2] * s,
    h: b[3] * s,
    hex: g.hex,
    title: `${g.category} · ${g.binName}`,
    subtitle: g.reason,
    cw, ch,
  });
}
