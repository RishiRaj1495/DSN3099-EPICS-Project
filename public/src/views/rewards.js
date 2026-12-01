// Engagement layer: points, streak, badges, ward/people leaderboard and recent drops.
import { api } from '../services/index.js';
import { getRules, itemById, binKeyFor } from '../rules.js';
import { t, L } from '../i18n.js';
import { esc, icon, pct, timeAgo, toast } from '../ui.js';
import { BADGE_IDS } from '../shared/engagement.js';

let tab = 'wards';

export async function render(root) {
  const [me, allDrops, lb, ch, partners] = await Promise.all([api.getMe(), api.getDrops(50), api.getLeaderboard(), api.getChallenges(), api.getPartnerRewards()]);
  const drops = allDrops.slice(0, 6);
  const rules = getRules();
  const todayPct = Math.min(100, Math.round((me.todayPoints / me.dailyCap) * 100));
  const wardRank = lb.wards.findIndex((w) => w.id === me.ward) + 1;

  const okDrops = allDrops.filter((d) => d.ok);
  const counts = { wet: 0, dry: 0, special: 0 };
  okDrops.forEach((d) => {
    const it = itemById(d.itemId);
    const b = it ? binKeyFor(it) : 'blue';
    if (b === 'green') counts.wet++;
    else if (b === 'blue') counts.dry++;
    else counts.special++;
  });
  const totalOk = Math.max(1, okDrops.length);
  const divertedKg = (me.counts.drops * 0.18).toFixed(1);
  const co2Kg = (me.counts.drops * 0.35).toFixed(1);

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
                <div class="small sub">${esc(timeAgo(d.t))}${d.ok ? '' : ' · ' + esc(t('rew.failed'))}${d.spot ? ' · ' + esc(t('rew.spot.' + d.spot)) : ''}</div></div>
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

      <div class="card stack">
        <div class="row spread">
          <h2>${esc(t('rew.impact'))}</h2>
          <span class="small sub">${esc(t('rew.diverted', { kg: divertedKg }))} · ${esc(t('rew.co2', { kg: co2Kg }))}</span>
        </div>
        ${[
          { label: t('rew.binWet'), n: counts.wet, hex: rules.bins.green.hex },
          { label: t('rew.binDry'), n: counts.dry, hex: rules.bins.blue.hex },
          { label: t('rew.binSpecial'), n: counts.special, hex: rules.bins.red.hex },
        ]
          .map(
            (b) => `<div style="font-size:13px"><div class="row spread"><span>${esc(b.label)}</span><b>${b.n}</b></div>
              <div class="bar" style="margin-top:4px"><i style="width:${okDrops.length ? Math.round((b.n / totalOk) * 100) : 0}%;background:${esc(b.hex)}"></i></div></div>`
          )
          .join('')}
      </div>

      <a class="card tint" href="#/learn" style="display:block;color:inherit;text-decoration:none">
        <strong>${esc(t('rew.quizCta', { n: rules.engagement.quizPointsPerCorrect * rules.engagement.quizQuestionsPerDay }))}</strong>
      </a>


      <div class="card stack">
        <div class="row spread"><h2>${esc(t('rew.challenges'))}</h2><span class="small sub">${esc(t('rew.daysLeft', { n: ch.daysLeft }))}</span></div>
        ${ch.items
          .map(
            (c) => `<div class="stack" style="gap:6px">
              <div class="row spread">
                <div class="grow"><strong>${esc(L(c.name))}</strong>${c.scope === 'community' ? ` <span class="tag low">${esc(t('rew.community'))}</span>` : ''}
                  <div class="small sub">${esc(L(c.desc))}</div></div>
                ${c.claimable ? `<button class="btn small" type="button" data-claim="${esc(c.id)}">${esc(t('rew.claim'))} ${esc(t('rew.bonus', { n: c.bonus }))}</button>`
                  : c.claimed ? `<span class="small" style="font-weight:650;color:var(--accent)">${esc(t('rew.claimed'))}</span>`
                  : `<span class="small sub">${esc(t('rew.bonus', { n: c.bonus }))}</span>`}
              </div>
              <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${c.target}" aria-valuenow="${c.progress}"><i style="width:${Math.round((c.progress / c.target) * 100)}%"></i></div>
              <div class="small sub">${c.progress} / ${c.target}</div>
            </div>`
          )
          .join('')}
      </div>

      <div class="card stack">
        <h2>${esc(t('rew.partners'))}</h2>
        <div class="list">
          ${partners
            .map(
              (p) => `<div class="list-row">
                <div class="grow"><strong>${esc(L(p.name))}</strong><div class="small sub">${esc(p.partner)} · ${esc(t('rew.cost', { n: p.cost }))}</div></div>
                <button class="btn small ghost" type="button" data-redeem="${esc(p.id)}" ${me.points < p.cost ? 'disabled' : ''}>${esc(t('rew.redeem'))}</button>
              </div>`
            )
            .join('')}
        </div>
        ${me.redemptions && me.redemptions.length
          ? `<h3 style="margin-top:8px">${esc(t('rew.vouchers'))}</h3>
             <div class="list">${me.redemptions
               .map((v) => {
                 const p = partners.find((x) => x.id === v.id);
                 return `<div class="list-row"><div class="grow"><strong>${esc(p ? L(p.name) : v.id)}</strong><div class="small sub">${esc(timeAgo(v.t))}</div></div><code style="font-weight:700">${esc(v.code)}</code></div>`;
               })
               .join('')}</div>
             <p class="small sub">${esc(t('rew.voucherHelp'))}</p>`
          : ''}
      </div>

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

  const act = async (fn, okMsg) => {
    try {
      const res = await fn();
      toast(okMsg(res));
      render(root);
    } catch (e) {
      toast(e.message === 'not_enough_points' ? t('rew.notEnough') : t('err.generic'));
    }
  };
  root.querySelectorAll('[data-claim]').forEach((b) =>
    b.addEventListener('click', () => act(() => api.claimChallenge({ id: b.dataset.claim }), (res) => t('rew.claimedMsg', { n: res.points })))
  );
  root.querySelectorAll('[data-redeem]').forEach((b) =>
    b.addEventListener('click', () => act(() => api.redeemReward({ id: b.dataset.redeem }), (res) => t('rew.redeemedMsg', { code: res.code })))
  );
  root.querySelectorAll('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      tab = b.dataset.tab;
      render(root);
    })
  );
}

