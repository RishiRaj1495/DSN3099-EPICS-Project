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

function renderChrome() {
  const other = getLang() === 'hi' ? 'en' : 'hi';
  $('#topbar').innerHTML = `
    <div class="brand"><span class="brand-mark" aria-hidden="true"></span>${esc(t('app.name'))}</div>
    <span class="offline-chip" id="offline" ${navigator.onLine ? 'hidden' : ''}>${esc(t('top.offline'))}</span>
    <button class="chip-btn" id="langBtn" type="button" lang="${other}" aria-label="${esc(t('top.langLabel'))}">${esc(t('top.langToggle'))}</button>
    <button class="icon-btn" id="setBtn" type="button" aria-label="${esc(t('top.settings'))}">${icon('gear')}</button>`;
  $('#tabs').setAttribute('aria-label', t('nav.label'));
  $('#tabs').innerHTML =
    '<div class="inner">' +
    TABS.map((n) => `<a href="#/${n}" data-tab="${n}">${icon(n)}<span>${esc(t('nav.' + n))}</span></a>`).join('') +
    '</div>';
  $('#langBtn').addEventListener('click', () => settings.set({ lang: getLang() === 'hi' ? 'en' : 'hi' }));
  $('#setBtn').addEventListener('click', openSettings);
  markActiveTab();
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
  if (focus) {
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
  settings.subscribe((patch) => {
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
