// Engagement layer: points, streak, badges, ward/people leaderboard and recent drops.
import { api } from '../services/index.js';
import { getRules, itemById } from '../rules.js';
import { t, L } from '../i18n.js';
import { esc, icon, pct, timeAgo } from '../ui.js';
import { BADGE_IDS } from '../shared/engagement.js';

let tab = 'wards';

export async function render(root) {
  const [me, drops, lb] = await Promise.all([api.getMe(), api.getDrops(6), api.getLeaderboard()]);
  const rules = getRules();
  const todayPct = Math.min(100, Math.round((me.todayPoints / me.dailyCap) * 100));
  const wardRank = lb.wards.findIndex((w) => w.id === me.ward) + 1;

  const rows =
    tab === 'wards'
      ? lb.wards
          .map(
            (w, i) =>
              `<div class="lb ${w.id === me.ward ? 'me' : ''}">
                 <span>${i + 1}. ${esc(L(w.name))} <span class="small sub">${w.rate == null ? '' : esc(t('rew.rate', { n: pct(w.rate).replace('%', '') }))}</span></span>
                 <b>${w.points}</b>
               </div>`
          )
          .join('')
      : lb.people
          .map(
            (p, i) =>
              `<div class="lb ${p.me ? 'me' : ''}">
                 <span>${i + 1}. ${esc(p.me ? p.name || t('common.you') : p.name)}</span><b>${p.points}</b>
               </div>`
          )
          .join('');

  const recent = drops.length
    ? drops
        .map((d) => {
          const it = itemById(d.itemId);
          return `<div class="list-row">
              <div class="grow"><strong>${esc(it ? L(it.name) : d.itemId)}</strong>
                <div class="small sub">${esc(timeAgo(d.t))}${d.ok ? '' : ' · ' + esc(t('rew.failed'))}</div></div>
              <b>${d.ok ? '+' + d.pts : '–'}</b>
            </div>`;
        })
        .join('')
    : `<p class="sub">${esc(t('rew.noDrops'))}</p>`;

  root.innerHTML = `
    <section class="stack">
      <h1>${esc(t('rew.title'))}</h1>

      <div class="grid3">
        <div class="card stat"><b>${me.points}</b><span>${esc(t('rew.points'))}</span></div>
        <div class="card stat"><b>${icon('flame', 22)} ${me.streak.count}</b><span>${esc(t('rew.streak'))}</span></div>
        <div class="card stat"><b>${me.counts.drops}</b><span>${esc(t('rew.drops'))}</span></div>
      </div>

      <div class="card stack">
        <p class="small"><strong>${esc(t('rew.today', { n: me.todayPoints, cap: me.dailyCap }))}</strong></p>
        <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${me.dailyCap}" aria-valuenow="${me.todayPoints}"><i style="width:${todayPct}%"></i></div>
      </div>

      <a class="card tint" href="#/learn" style="display:block;color:inherit;text-decoration:none">
        <strong>${esc(t('rew.quizCta', { n: rules.engagement.quizPointsPerCorrect * rules.engagement.quizQuestionsPerDay }))}</strong>
      </a>

      <div class="card stack">
        <h2>${esc(t('rew.badges'))}</h2>
        <div class="badge-grid">
          ${BADGE_IDS.map((id) => {
            const on = me.badges.includes(id);
            return `<div class="badge ${on ? 'on' : ''}"><b>${esc(t('badge.' + id))}</b><span>${esc(t('badge.' + id + '.d'))}</span>
                    <div class="small" style="margin-top:6px;font-weight:650;color:${on ? 'var(--accent)' : 'var(--muted)'}">${esc(on ? t('rew.earned') : t('rew.locked'))}</div></div>`;
          }).join('')}
        </div>
      </div>

      <div class="card stack">
        <div class="row spread">
          <h2>${esc(t('rew.leaderboard'))}</h2>
          <div class="seg" role="group" aria-label="${esc(t('rew.leaderboard'))}">
            <button type="button" data-tab="wards" aria-pressed="${tab === 'wards'}">${esc(t('rew.tabWards'))}</button>
            <button type="button" data-tab="people" aria-pressed="${tab === 'people'}">${esc(t('rew.tabPeople'))}</button>
          </div>
        </div>
        ${wardRank ? `<p class="small sub">${esc(t('rew.rank', { n: wardRank }))}</p>` : ''}
        <div>${rows}</div>
        <p class="small sub">${esc(t('rew.demoNote'))}</p>
      </div>

      <div class="card stack">
        <h2>${esc(t('rew.recent'))}</h2>
        <div class="list">${recent}</div>
      </div>
    </section>`;

  root.querySelectorAll('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      tab = b.dataset.tab;
      render(root);
    })
  );
}

