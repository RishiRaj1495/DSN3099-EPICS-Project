// "Pick item from list": searchable, grouped by category. Every scan can end here so users are never stuck.
import { t, L } from '../i18n.js';
import { esc, openSheet } from '../ui.js';
import { getRules, searchItems, catName } from '../rules.js';

export function openPicker({ onPick }) {
  const rules = getRules();
  openSheet(t('pick.title'), (body, sheet) => {
    body.innerHTML = `
      <input type="search" id="q" placeholder="${esc(t('pick.search'))}" aria-label="${esc(t('pick.title'))}" autocomplete="off">
      <div id="list" class="picker-group"></div>`;
    const q = body.querySelector('#q');
    const list = body.querySelector('#list');

    const draw = () => {
      const items = searchItems(q.value);
      if (!items.length) {
        list.innerHTML = `<p class="sub" style="padding:16px 0">${esc(t('pick.empty'))}</p>`;
        return;
      }
      list.innerHTML = Object.keys(rules.categories)
        .map((cat) => {
          const rows = items.filter((i) => i.category === cat);
          if (!rows.length) return '';
          const hex = rules.bins[rules.categories[cat].bin].hex;
          return (
            `<h3>${esc(catName(cat))}</h3>` +
            rows
              .map(
                (i) =>
                  `<button type="button" class="pick-item" data-id="${esc(i.id)}" style="--bin:${esc(hex)}">
                     <span class="sw" aria-hidden="true"></span><span>${esc(L(i.name))}</span>
                   </button>`
              )
              .join('')
          );
        })
        .join('');
    };

    q.addEventListener('input', draw);
    list.addEventListener('click', (e) => {
      const btn = e.target.closest('.pick-item');
      if (!btn) return;
      sheet.close();
      onPick(btn.dataset.id);
    });
    draw();
    if (matchMedia('(pointer: fine)').matches) q.focus();
  });
}

