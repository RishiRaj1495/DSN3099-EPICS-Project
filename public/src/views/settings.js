// Settings sheet: language, voice, demo mode + simulated position, profile, install, admin link, reset.
import { api } from '../services/index.js';
import CONFIG from '../../config.js';
import { settings } from '../settings.js';
import { t, L, getLang } from '../i18n.js';
import { esc, openSheet, toast } from '../ui.js';
import { binName } from '../rules.js';

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export async function openSettings() {
  const [wards, bins, me] = await Promise.all([api.getWards(), api.getBins(), api.getMe()]);

  const sheet = openSheet(t('set.title'), (body) => {
    const demo = settings.get('demo');
    const canInstall = !!window.__installPrompt;
    body.innerHTML = `
      <div class="stack">
        <div class="field">
          <span class="label">${esc(t('set.language'))}</span>
          <div class="seg" role="group" aria-label="${esc(t('set.language'))}">
            <button type="button" data-lang="en" lang="en" aria-pressed="${getLang() === 'en'}">English</button>
            <button type="button" data-lang="hi" lang="hi" aria-pressed="${getLang() === 'hi'}">हिन्दी</button>
          </div>
        </div>

        <label class="switch"><span><strong>${esc(t('set.voice'))}</strong><br><span class="small sub">${esc(t('set.voiceHelp'))}</span></span>
          <input type="checkbox" id="voice" ${settings.get('voice') ? 'checked' : ''}></label>

        <label class="switch"><span><strong>${esc(t('set.demo'))}</strong><br><span class="small sub">${esc(t('set.demoHelp'))}</span></span>
          <input type="checkbox" id="demo" ${demo ? 'checked' : ''}></label>

        <div class="field" id="demoLocBox" ${demo ? '' : 'hidden'}>
          <label for="demoLoc">${esc(t('set.demoLoc'))}</label>
          <select id="demoLoc">
            ${bins
              .map((b) => `<option value="${esc(b.id)}" ${settings.get('demoBin') === b.id ? 'selected' : ''}>${esc(binName(b.color))} · ${esc(L(b.name))} (${esc(b.id)})</option>`)
              .join('')}
            <option value="far" ${settings.get('demoBin') === 'far' ? 'selected' : ''}>${esc(t('set.far'))}</option>
          </select>
        </div>

        <div class="field">
          <label for="ward">${esc(t('set.ward'))}</label>
          <select id="ward">
            ${wards.map((w) => `<option value="${esc(w.id)}" ${w.id === me.ward ? 'selected' : ''}>${esc(L(w.name))}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="name">${esc(t('set.name'))}</label>
          <input type="text" id="name" maxlength="30" value="${esc(me.name)}" placeholder="${esc(t('common.you'))}">
        </div>

        ${canInstall ? `<button class="btn ghost block" id="install" type="button">${esc(t('set.install'))}</button>` : ''}
        ${!canInstall && isIos() && !isStandalone() ? `<p class="small sub">${esc(t('set.installIos'))}</p>` : ''}

        <a class="btn ghost block" href="#/admin" id="adminLink">${esc(t('set.admin'))}</a>
        ${api.name === 'local' ? `<button class="btn danger block" id="reset" type="button">${esc(t('set.reset'))}</button>` : ''}
        <p class="small sub">${esc(t('set.about', { v: CONFIG.APP_VERSION }))}</p>
      </div>`;

    const $ = (s) => body.querySelector(s);

    body.querySelectorAll('[data-lang]').forEach((b) =>
      b.addEventListener('click', () => {
        settings.set({ lang: b.dataset.lang });
        sheet.close();
        openSettings();
      })
    );
    $('#voice').addEventListener('change', (e) => settings.set({ voice: e.target.checked }));
    $('#demo').addEventListener('change', (e) => {
      settings.set({ demo: e.target.checked });
      $('#demoLocBox').hidden = !e.target.checked;
    });
    $('#demoLoc').addEventListener('change', (e) => settings.set({ demoBin: e.target.value }));
    $('#ward').addEventListener('change', (e) => api.updateProfile({ ward: e.target.value }));
    $('#name').addEventListener('change', (e) => api.updateProfile({ name: e.target.value }));
    $('#adminLink').addEventListener('click', () => sheet.close());
    const install = $('#install');
    if (install)
      install.addEventListener('click', async () => {
        const p = window.__installPrompt;
        window.__installPrompt = null;
        if (p) {
          p.prompt();
          await p.userChoice.catch(() => {});
        }
        sheet.close();
      });
    const reset = $('#reset');
    if (reset)
      reset.addEventListener('click', async () => {
        if (!confirm(t('set.resetConfirm'))) return;
        await api.reset();
        sheet.close();
        toast('✓');
        location.hash = '#/scan';
        location.reload();
      });
  });
}
