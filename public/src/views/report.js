// Citizen reporting: overflowing bin / illegal dumping, with photo, location (GPS or manual landmark),
// anti-duplicate checks and status tracking (Submitted -> In Review -> Resolved).
import { api } from '../services/index.js';
import { currentLocation } from '../loc.js';
import { dHash } from '../hash.js';
import { t, L } from '../i18n.js';
import { esc, toast, timeAgo } from '../ui.js';

let form = { photo: null, hash: null, loc: null, locNote: '' };

function readPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 640 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const hash = dHash(img);
      URL.revokeObjectURL(url);
      resolve({ data: c.toDataURL('image/jpeg', 0.6), hash });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('bad image'));
    };
    img.src = url;
  });
}

export async function render(root) {
  const [wards, bins, me, mine] = await Promise.all([api.getWards(), api.getBins(), api.getMe(), api.listMyReports()]);
  const steps = ['Submitted', 'In Review', 'Resolved'];

  root.innerHTML = `
    <section class="stack">
      <div>
        <h1>${esc(t('rep.title'))}</h1>
        <p class="sub">${esc(t('rep.sub'))}</p>
      </div>

      <form class="card" id="form" autocomplete="off">
        <div class="field">
          <label for="type">${esc(t('rep.type'))}</label>
          <select id="type">
            <option value="overflow">${esc(t('rep.type.overflow'))}</option>
            <option value="dumping">${esc(t('rep.type.dumping'))}</option>
          </select>
        </div>
        <div class="field">
          <label for="ward">${esc(t('rep.ward'))}</label>
          <select id="ward">
            ${wards.map((w) => `<option value="${esc(w.id)}" ${w.id === me.ward ? 'selected' : ''}>${esc(L(w.name))}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="note">${esc(t('rep.details'))}</label>
          <textarea id="note" maxlength="400" placeholder="${esc(t('rep.detailsPh'))}"></textarea>
        </div>
        <div class="field">
          <span class="label">${esc(t('rep.photo'))}</span>
          <div class="row">
            <input type="file" id="photo" accept="image/*" class="sr-only">
            <label for="photo" class="btn ghost" id="photoBtn">${esc(form.photo ? t('rep.photoChange') : t('rep.photoAdd'))}</label>
            <img class="thumb" id="preview" alt="" ${form.photo ? `src="${esc(form.photo)}"` : 'hidden'}>
          </div>
        </div>
        <div class="field">
          <span class="label">${esc(t('rep.loc'))}</span>
          <div class="row">
            <button class="btn ghost" type="button" id="locBtn">${esc(t('rep.locUse'))}</button>
            <span class="small sub" id="locNote" role="status">${esc(form.locNote)}</span>
          </div>
        </div>
        <div class="field">
          <label for="landmark">${esc(t('rep.landmark'))}</label>
          <input type="text" id="landmark" maxlength="80" placeholder="${esc(t('rep.landmarkPh'))}">
        </div>
        <p class="small" id="msg" role="status" style="color:var(--bad);margin-top:12px"></p>
        <div class="row" style="margin-top:8px">
          <button class="btn" type="submit" id="submit">${esc(t('rep.submit'))}</button>
        </div>
      </form>

      <section class="stack">
        <h2>${esc(t('rep.mine'))}</h2>
        ${
          mine.length
            ? mine
                .map((r) => {
                  const idx = steps.indexOf(r.status);
                  const team = r.assignee ? t('adm.team.' + r.assignee) : '';
                  return `<article class="card stack">
                    <div class="row spread">
                      <strong>${esc(r.id)} · ${esc(t('rep.type.' + r.type))}</strong>
                      <span class="tag ${esc(r.status.replace(' ', '-'))}">${esc(t('status.' + r.status))}</span>
                    </div>
                    <div class="steps" aria-hidden="true">${steps.map((_, i) => `<i class="${idx >= i ? 'on' : ''}"></i>`).join('')}</div>
                    ${r.note ? `<p>${esc(r.note)}</p>` : ''}
                    ${r.landmark ? `<p class="small sub">${esc(r.landmark)}</p>` : ''}
                    ${team ? `<p class="small sub">${esc(t('rep.assignedTo', { team }))}</p>` : ''}
                    ${r.adminNote ? `<p class="small">${esc(t('rep.note', { note: r.adminNote }))}</p>` : ''}
                    <p class="small sub">${esc(t('rep.supporters', { n: r.supporters }))} · ${esc(t('rep.updated', { when: timeAgo(r.updatedAt) }))}</p>
                    ${r.photo && /^data:image\//.test(r.photo) ? `<img class="thumb" src="${esc(r.photo)}" alt="">` : ''}
                  </article>`;
                })
                .join('')
            : `<p class="sub">${esc(t('rep.none'))}</p>`
        }
      </section>
    </section>`;

  const $ = (s) => root.querySelector(s);

  $('#photo').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const { data, hash } = await readPhoto(f);
      form.photo = data;
      form.hash = hash;
      $('#preview').src = data;
      $('#preview').hidden = false;
      $('#photoBtn').textContent = t('rep.photoChange');
    } catch {
      toast(t('err.generic'));
    }
  });

  $('#locBtn').addEventListener('click', async () => {
    $('#locNote').textContent = t('bins.locating');
    const loc = await currentLocation(bins);
    if (loc) {
      form.loc = { lat: +loc.lat.toFixed(6), lng: +loc.lng.toFixed(6) };
      form.locNote = loc.simulated ? t('rep.locDemo') : t('rep.locOk', { m: Math.round(loc.accuracy || 0) });
    } else {
      form.loc = null;
      form.locNote = t('rep.locFail');
      $('#landmark').focus();
    }
    $('#locNote').textContent = form.locNote;
  });

  $('#form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const note = $('#note').value.trim();
    const landmark = $('#landmark').value.trim();
    if (!(form.photo || note) || !(form.loc || landmark)) {
      $('#msg').textContent = t('rep.need');
      return;
    }
    $('#msg').textContent = '';
    const btn = $('#submit');
    btn.disabled = true;
    btn.textContent = t('rep.sending');
    try {
      const res = await api.submitReport({
        type: $('#type').value,
        ward: $('#ward').value,
        note,
        landmark,
        photo: form.photo,
        imageHash: form.hash,
        loc: form.loc,
      });
      if (res.duplicate) {
        toast(t(res.duplicate.reason === 'same_photo' ? 'rep.dupPhoto' : 'rep.dup', { id: res.duplicate.id }));
      } else {
        toast(t('rep.sent', { id: res.report.id }) + (res.points ? ' ' + t('rep.sentPts', { n: res.points }) : ''), 5000);
      }
      form = { photo: null, hash: null, loc: null, locNote: '' };
      await render(root);
    } catch (err) {
      console.warn(err);
      toast(t('err.generic'));
      btn.disabled = false;
      btn.textContent = t('rep.submit');
    }
  });
}
