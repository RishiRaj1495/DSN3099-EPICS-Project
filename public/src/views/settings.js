// Dedicated Settings page: appearance (theme, large text, language), voice, demo mode, profile, install, admin link, reset.
import { api } from '../services/index.js';
import CONFIG from '../../config.js';
import { settings } from '../settings.js';
import { t, L, getLang } from '../i18n.js';
import { esc, toast } from '../ui.js';
import { binName } from '../rules.js';

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export async function render(root) {
  const [wards, bins, me] = await Promise.all([api.getWards(), api.getBins(), api.getMe()]);
  const theme = settings.get('theme') || 'light';
  const large = !!settings.get('largeText');
  const demo = !!settings.get('demo');
  const canInstall = !!window.__installPrompt;

  root.innerHTML = `
    <section class="stack">
      <h1>${esc(t('set.title'))}</h1>

      <div class="card stack">
        <h2>${esc(t('set.appearance'))}</h2>

        <div class="field">
          <span class="label">${esc(t('set.theme'))}</span>
          <div class="seg" role="group" aria-label="${esc(t('set.theme'))}">
            <button type="button" data-theme="light" aria-pressed="${theme === 'light'}">${esc(t('set.themeLight'))}</button>
            <button type="button" data-theme="dark" aria-pressed="${theme === 'dark'}">${esc(t('set.themeDark'))}</button>
            <button type="button" data-theme="system" aria-pressed="${theme === 'system'}">${esc(t('set.themeAuto'))}</button>
          </div>
        </div>

        <label class="switch">
          <span><strong>${esc(t('set.largeText'))}</strong><br><span class="small sub">${esc(t('set.largeTextHelp'))}</span></span>
          <input type="checkbox" id="largeText" ${large ? 'checked' : ''}>
        </label>

        <div class="field" style="margin-top:4px">
          <span class="label">${esc(t('set.language'))}</span>
          <div class="seg" role="group" aria-label="${esc(t('set.language'))}">
            <button type="button" data-lang="en" lang="en" aria-pressed="${getLang() === 'en'}">English</button>
            <button type="button" data-lang="hi" lang="hi" aria-pressed="${getLang() === 'hi'}">हिन्दी</button>
          </div>
        </div>
      </div>

      <div class="card stack">
        <h2>${esc(t('set.prefs'))}</h2>

        <label class="switch">
          <span><strong>${esc(t('set.voice'))}</strong><br><span class="small sub">${esc(t('set.voiceHelp'))}</span></span>
          <input type="checkbox" id="voice" ${settings.get('voice') ? 'checked' : ''}>
        </label>

        <label class="switch">
          <span><strong>${esc(t('set.demo'))}</strong><br><span class="small sub">${esc(t('set.demoHelp'))}</span></span>
          <input type="checkbox" id="demo" ${demo ? 'checked' : ''}>
        </label>

        <div class="field" id="demoLocBox" ${demo ? '' : 'hidden'}>
          <label for="demoLoc">${esc(t('set.demoLoc'))}</label>
          <select id="demoLoc">
            ${bins
              .map((b) => `<option value="${esc(b.id)}" ${settings.get('demoBin') === b.id ? 'selected' : ''}>${esc(binName(b.color))} · ${esc(L(b.name))} (${esc(b.id)})</option>`)
              .join('')}
            <option value="far" ${settings.get('demoBin') === 'far' ? 'selected' : ''}>${esc(t('set.far'))}</option>
          </select>
        </div>
      </div>

      <div class="card stack">
        <h2>${esc(t('set.profile'))}</h2>
        <div class="field" style="margin-top:0">
          <label for="ward">${esc(t('set.ward'))}</label>
          <select id="ward">
            ${wards.map((w) => `<option value="${esc(w.id)}" ${w.id === me.ward ? 'selected' : ''}>${esc(L(w.name))}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="name">${esc(t('set.name'))}</label>
          <input type="text" id="name" maxlength="30" value="${esc(me.name)}" placeholder="${esc(t('common.you'))}">
        </div>
      </div>

      <div class="card stack">
        <h2>${esc(t('set.aiTitle'))}</h2>
        <div class="field" style="margin-top:0">
          <label for="geminiKey">${esc(t('set.geminiKey'))}</label>
          <input type="password" id="geminiKey" autocomplete="off" value="${esc(settings.get('geminiKey') || '')}" placeholder="${esc(t('set.geminiKeyPh'))}">
          <p class="small sub" style="margin-top:6px">${esc(t('set.geminiKeyHelp'))}</p>
        </div>
      </div>

      <div class="card stack">
        ${canInstall ? `<button class="btn ghost block" id="install" type="button">${esc(t('set.install'))}</button>` : ''}
        ${!canInstall && isIos() && !isStandalone() ? `<p class="small sub">${esc(t('set.installIos'))}</p>` : ''}
        <a class="btn ghost block" href="#/admin">${esc(t('set.admin'))}</a>
        ${api.name === 'local' ? `<button class="btn danger block" id="reset" type="button">${esc(t('set.reset'))}</button>` : ''}
        <p class="small sub">${esc(t('set.about', { v: CONFIG.APP_VERSION }))}</p>
      </div>
    </section>`;

  const q = (s) => root.querySelector(s);

  root.querySelectorAll('[data-theme]').forEach((b) =>
    b.addEventListener('click', () => {
      settings.set({ theme: b.dataset.theme });
      root.querySelectorAll('[data-theme]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    })
  );
  q('#largeText').addEventListener('change', (e) => settings.set({ largeText: e.target.checked }));
  root.querySelectorAll('[data-lang]').forEach((b) =>
    b.addEventListener('click', () => settings.set({ lang: b.dataset.lang }))
  );
  q('#voice').addEventListener('change', (e) => settings.set({ voice: e.target.checked }));
  q('#demo').addEventListener('change', (e) => {
    settings.set({ demo: e.target.checked });
    q('#demoLocBox').hidden = !e.target.checked;
  });
  q('#demoLoc').addEventListener('change', (e) => settings.set({ demoBin: e.target.value }));
  q('#ward').addEventListener('change', (e) => api.updateProfile({ ward: e.target.value }));
  q('#name').addEventListener('change', (e) => api.updateProfile({ name: e.target.value }));
  q('#geminiKey').addEventListener('change', (e) => settings.set({ geminiKey: e.target.value.trim() }));

  const install = q('#install');
  if (install)
    install.addEventListener('click', async () => {
      const p = window.__installPrompt;
      window.__installPrompt = null;
      if (p) {
        p.prompt();
        await p.userChoice.catch(() => {});
      }
      install.hidden = true;
    });

  const reset = q('#reset');
  if (reset)
    reset.addEventListener('click', async () => {
      if (!confirm(t('set.resetConfirm'))) return;
      await api.reset();
      toast('✓');
      location.hash = '#/scan';
      location.reload();
    });
}
