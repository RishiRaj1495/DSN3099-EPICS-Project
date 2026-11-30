// App shell: top bar, bottom tabs, hash router, service worker.
import CONFIG from '../config.js';
import { loadRules } from './rules.js';
import { api } from './services/index.js';
import { settings } from './settings.js';
import { t, applyLang, getLang } from './i18n.js';
import { $, $$, esc, icon } from './ui.js';
import * as scan from './views/scan.js';
import * as bins from './views/bins.js';
import * as rewards from './views/rewards.js';
import * as learn from './views/learn.js';
import * as report from './views/report.js';
import * as admin from './views/admin.js';
import { openSettings } from './views/settings.js';

const ROUTES = { scan, bins, rewards, learn, report, admin };
const TABS = ['scan', 'bins', 'rewards', 'learn', 'report'];
let current = null;

const routeName = () => {
  const n = location.hash.replace(/^#\/?/, '').split(/[?/]/)[0] || 'scan';
  return ROUTES[n] ? n : 'scan';
};

function applyTextSize() {
  document.documentElement.classList.toggle('large-text', !!settings.get('largeText'));
}

async function refreshHud() {
  const pill = $('#hudStats');
  if (!pill) return;
  try {
    const me = await api.getMe();
    pill.textContent = t('top.pointsPill', { pts: me.points || 0, days: me.streak?.count || 0 });
    pill.hidden = false;
  } catch {
    pill.hidden = true;
  }
}

function renderChrome() {
  const other = getLang() === 'hi' ? 'en' : 'hi';
  const large = !!settings.get('largeText');
  $('#topbar').innerHTML = `
    <div class="brand">
      <span class="brand-mark" aria-hidden="true">
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none">
          <path d="M5 19C4 11 9 5.5 20 4.5C21 15 15.5 19.8 5 19Z" fill="#fff"/>
          <path d="M5 19C9.5 15 13 11.5 17.5 7.5" stroke="#1b7a49" stroke-width="2.1" stroke-linecap="round"/>
        </svg>
      </span>
      <span class="brand-text"><strong>${esc(t('app.name'))}</strong><span>${esc(t('app.sub'))}</span></span>
    </div>
    <span class="offline-chip" id="offline" ${navigator.onLine ? 'hidden' : ''}>${esc(t('top.offline'))}</span>
    <a class="hud-stats" id="hudStats" href="#/rewards" hidden></a>
    <button class="chip-btn text-btn ${large ? 'on' : ''}" id="textSizeBtn" type="button" aria-pressed="${large}" aria-label="${esc(t('top.largeText'))}" title="${esc(t('top.largeText'))}">A+</button>
    <button class="chip-btn" id="langBtn" type="button" lang="${other}" aria-label="${esc(t('top.langLabel'))}">${esc(t('top.langToggle'))}</button>
    <button class="icon-btn" id="setBtn" type="button" aria-label="${esc(t('top.settings'))}">${icon('gear')}</button>`;
  $('#tabs').setAttribute('aria-label', t('nav.label'));
  $('#tabs').innerHTML =
    '<div class="inner">' +
    TABS.map((n) => `<a href="#/${n}" data-tab="${n}">${icon(n)}<span>${esc(t('nav.' + n))}</span></a>`).join('') +
    '</div>';
  $('#textSizeBtn').addEventListener('click', () => settings.set({ largeText: !settings.get('largeText') }));
  $('#langBtn').addEventListener('click', () => settings.set({ lang: getLang() === 'hi' ? 'en' : 'hi' }));
  $('#setBtn').addEventListener('click', openSettings);
  markActiveTab();
  refreshHud();
}

function markActiveTab() {
  const name = routeName();
  $$('#tabs a').forEach((a) => {
    if (a.dataset.tab === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

async function show({ focus = true } = {}) {
  const name = routeName();
  if (current && current.destroy) {
    try {
      current.destroy();
    } catch (e) {
      console.warn(e);
    }
  }
  current = ROUTES[name];
  document.body.dataset.route = name;
  const root = $('#view');
  root.innerHTML = '';
  try {
    await current.render(root);
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="card bad">${esc(t('err.render'))}</div>`;
  }
  markActiveTab();
  refreshHud();
  if (focus) {
    root.scrollTop = 0;
    window.scrollTo(0, 0);
    const h = root.querySelector('h1');
    if (h) {
      h.setAttribute('tabindex', '-1');
      h.focus({ preventScroll: true });
    }
  }
}

function fatal(message) {
  $('#view').innerHTML = `<div class="card bad stack"><p>${esc(message)}</p><button class="btn" id="retry">${esc(t('common.retry'))}</button></div>`;
  $('#retry').addEventListener('click', () => location.reload());
}

async function boot() {
  applyTextSize();
  applyLang();
  renderChrome();
  try {
    await loadRules();
    await api.init();
  } catch (e) {
    console.error(e);
    fatal(CONFIG.BACKEND === 'rest' ? `${t('fraud.server')} (${CONFIG.REST_BASE_URL})` : t('err.generic'));
    return;
  }
  refreshHud();
  settings.subscribe((patch) => {
    if ('largeText' in patch) {
      applyTextSize();
      const btn = $('#textSizeBtn');
      if (btn) {
        const on = !!settings.get('largeText');
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', String(on));
      }
    }
    if (!('lang' in patch)) return;
    applyLang();
    renderChrome();
    show({ focus: false });
  });
  window.addEventListener('hashchange', () => show());
  window.addEventListener('online', () => ($('#offline') && ($('#offline').hidden = true)));
  window.addEventListener('offline', () => ($('#offline') && ($('#offline').hidden = false)));
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    window.__installPrompt = e;
  });
  await show();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker not registered', e));
  }
}

boot();
