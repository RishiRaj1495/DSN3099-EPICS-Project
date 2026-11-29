// Learning & accessibility: daily tip, 3-question daily quiz, searchable "where does it go?" and a bin guide.
// Every block has a Listen button (speechSynthesis) and works in English or Hindi.
import { api } from '../services/index.js';
import { getRules, searchItems, guidance, binName, catName } from '../rules.js';
import { t, L, getLang } from '../i18n.js';
import { esc, icon, binPill, toast } from '../ui.js';
import { speak } from '../voice.js';
import { dayKey } from '../shared/util.js';

let tipOffset = 0;
let feedback = null; // result of the question just answered
let root = null;
let tips = [];

function say(text) {
  const ok = speak(text, getLang());
  if (!ok && getLang() === 'hi') toast(t('set.noHindiVoice'));
}

export async function render(r) {
  root = r;
  tips = await api.getTips();
  const rules = getRules();

  root.innerHTML = `
    <section class="stack">
      <h1>${esc(t('learn.title'))}</h1>

      <div class="card tint stack" id="tipCard"></div>

      <div class="card stack" id="quizCard"></div>

      <div class="card stack">
        <h2>${esc(t('learn.where'))}</h2>
        <input type="search" id="q" placeholder="${esc(t('learn.whereHint'))}" aria-label="${esc(t('learn.where'))}" autocomplete="off">
        <div id="found" class="list"></div>
      </div>

      <div class="card stack">
        <h2>${esc(t('learn.bins'))}</h2>
        ${Object.keys(rules.bins)
          .map((key) => {
            const cats = Object.entries(rules.categories).filter(([, c]) => c.bin === key);
            if (!cats.length) return '';
            return `<details>
              <summary style="min-height:44px;display:flex;align-items:center;cursor:pointer">${binPill(rules.bins[key].hex, binName(key))}</summary>
              <div class="stack" style="padding:6px 0 12px">
                ${cats
                  .map(
                    ([ck]) =>
                      `<p><strong>${esc(catName(ck))}</strong><br><span class="small sub">${esc(
                        rules.items
                          .filter((i) => i.category === ck)
                          .map((i) => L(i.name))
                          .join(', ')
                      )}</span></p>`
                  )
                  .join('')}
              </div>
            </details>`;
          })
          .join('')}
      </div>
    </section>`;

  paintTip();
  await paintQuiz();

  const q = root.querySelector('#q');
  const found = root.querySelector('#found');
  q.addEventListener('input', () => {
    const v = q.value.trim();
    if (!v) {
      found.innerHTML = '';
      return;
    }
    const items = searchItems(v).slice(0, 8);
    found.innerHTML = items.length
      ? items
          .map((i) => {
            const g = guidance(i.id);
            return `<div class="stack" style="padding:12px 0">
              <div class="row spread"><strong>${esc(g.name)}</strong>${binPill(g.hex, g.binName)}</div>
              <p class="small sub">${esc(g.reason)}</p></div>`;
          })
          .join('')
      : `<p class="sub" style="padding:12px 0">${esc(t('pick.empty'))}</p>`;
  });
}

/* ---------- tip of the day ---------- */
function paintTip() {
  const day = Math.floor(Date.parse(dayKey(Date.now())) / 864e5);
  const tip = L(tips[(day + tipOffset) % tips.length]);
  const card = root.querySelector('#tipCard');
  card.innerHTML = `
    <h2>${esc(t('learn.tip'))}</h2>
    <p style="font-size:17px">${esc(tip)}</p>
    <div class="row">
      <button class="btn small ghost" id="tipListen" type="button">${icon('speaker', 18)}<span>${esc(t('common.listen'))}</span></button>
      <button class="btn small ghost" id="tipNext" type="button">${esc(t('learn.nextTip'))}</button>
    </div>`;
  card.querySelector('#tipListen').addEventListener('click', () => say(tip));
  card.querySelector('#tipNext').addEventListener('click', () => {
    tipOffset += 1;
    paintTip();
  });
}

/* ---------- daily quiz ---------- */
async function paintQuiz() {
  const quiz = await api.getQuiz();
  const card = root.querySelector('#quizCard');
  const total = quiz.questions.length;
  let idx = feedback ? quiz.questions.findIndex((q) => q.id === feedback.qid) : quiz.questions.findIndex((q) => !quiz.answered[q.id]);

  if (idx === -1) {
    const right = Object.values(quiz.answered).filter((a) => a.correct).length;
    card.innerHTML = `<h2>${esc(t('learn.quiz'))}</h2><p>${esc(t('learn.done', { n: right, total }))}</p>`;
    return;
  }

  const q = quiz.questions[idx];
  const text = L(q.q);
  card.innerHTML = `
    <div class="row spread">
      <h2>${esc(t('learn.quiz'))}</h2>
      <span class="small sub">${esc(t('learn.question', { i: idx + 1, total }))}</span>
    </div>
    <p style="font-size:17px;font-weight:600">${esc(text)}</p>
    <div id="opts">
      ${q.options
        .map((o, i) => {
          let cls = '';
          if (feedback) {
            if (i === feedback.answer) cls = 'right';
            else if (i === feedback.choice) cls = 'wrong';
          }
          return `<button type="button" class="opt ${cls}" data-i="${i}" ${feedback ? 'disabled' : ''}>${esc(L(o))}</button>`;
        })
        .join('')}
    </div>
    <div id="fb" aria-live="polite"></div>
    <div class="row">
      <button class="btn small ghost" id="qListen" type="button">${icon('speaker', 18)}<span>${esc(t('common.listen'))}</span></button>
    </div>`;

  card.querySelector('#qListen').addEventListener('click', () => say(text + '. ' + q.options.map((o) => L(o)).join('. ')));

  if (feedback) {
    const last = idx === total - 1;
    card.querySelector('#fb').innerHTML = `
      <div class="stack" style="margin-top:12px">
        <p><strong>${esc(feedback.correct ? t('learn.correct', { n: feedback.points }) : t('learn.wrong'))}</strong></p>
        ${feedback.correct ? '' : `<p class="small">${esc(t('learn.answerWas', { a: L(q.options[feedback.answer]) }))}</p>`}
        <p class="small sub">${esc(L(feedback.why))}</p>
        <button class="btn small" id="nextQ" type="button">${esc(last ? t('common.done') : t('learn.nextQ'))}</button>
      </div>`;
    card.querySelector('#nextQ').addEventListener('click', async () => {
      feedback = null;
      await paintQuiz();
    });
    return;
  }

  card.querySelectorAll('.opt').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const choice = Number(btn.dataset.i);
      card.querySelectorAll('.opt').forEach((b) => (b.disabled = true));
      try {
        const res = await api.answerQuiz({ qid: q.id, choice });
        feedback = { qid: q.id, choice, ...res };
        await paintQuiz();
      } catch (e) {
        console.warn(e);
        toast(t('err.generic'));
        card.querySelectorAll('.opt').forEach((b) => (b.disabled = false));
      }
    })
  );
}

