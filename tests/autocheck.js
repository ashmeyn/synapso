// Autocheck in the page (pilot 15.11): setting «Автопроверка», the verdict card and what it does to the self-grade.
// Phone 390×844 and desktop 1440×900, classic and html.next. Off by default: without the setting nothing changes.
'use strict';
const { Suite, launch, openPage, rafRate, docOverflow } = require('./lib');
const { phoneUi, desktopUi, seed, ls } = require('./ui');

const KEY3 = 'guard let id else { return nil }\nreturn "/users/\\(id)"';
const A = {   // answers to opt, step 3 «Ранний выход» (index 2)
  ok: 'guard let userId = id else { return nil }\nreturn "/users/\\(userId)"',   // own name, long form — a verified variant
  no: 'return "/users/\\(id!)"',
  miss: 'guard let id else { return nil }\nreturn "users"',
  near: 'guard let id else { return nil }\nreturn "/user/\\(id)"',
};

async function scenario(s, b, ui, theme) {
  const tag = `${ui.name}/${theme}`;
  const { ctx, page, errors } = await openPage(b, s, ui.ctx, ui.hash);
  const js = (fn, arg) => page.evaluate(fn, arg);
  await js(t => { localStorage.clear(); localStorage.setItem('syn.theme', t); }, theme); await page.reload(); await ui.ready(page);
  await s.check(`${tag}: the theme is the one under test`, await js(() => document.documentElement.classList.contains('next')) === (theme === 'next'));
  const wipe = () => js(() => { for (const k of Object.keys(localStorage)) if (/^pm\.(seen|grade|steps|ans|redo|rans|recall|back|err|bank|bankAns|chk)\b/.test(k)) localStorage.removeItem(k); });
  const step = async (id, k, answer, how, pre) => { await wipe(); if (pre) await js(pre); await ui.open(page, id);
    await js(() => document.getElementById('tab-practice').click()); await page.waitForTimeout(350);
    await js(k => document.querySelector(`.rung[data-step="${k}"]`).click(), k); await page.waitForTimeout(250);
    if (answer != null) { await page.fill('#ans', answer); await page.waitForTimeout(80); }
    await js(h => { document.getElementById('ans').blur(); document.getElementById(h).click(); }, how || 'showKey'); await page.waitForTimeout(450); };
  const card = () => js(() => { const a = document.getElementById('ack'), d = id => { const b = document.getElementById(id); return b ? b.disabled : null; };
    return { v: a ? a.dataset.v : null, why: a ? a.dataset.why : null, text: a ? a.innerText : '', n: document.querySelectorAll('#ack').length, qs: a ? a.querySelectorAll('.ack-q').length : 0,
      ok: d('okBtn'), part: d('partBtn'), no: d('noBtn'), lock: (document.getElementById('ackLock') || {}).textContent || '' }; });
  const answer = (i, a) => js(([i, a]) => document.querySelector(`.ack-q[data-q="${i}"] [data-a="${a}"]`).click(), [i, a]);
  const press = id => js(id => document.getElementById(id).click(), id);

  // --- off by default: the page behaves as before
  await s.check(`${tag}: the setting is off by default`, await ls(page, 'pm.autocheck') == null && /ВЫКЛ/.test(await js(() => document.getElementById('ackBtn').textContent)));
  await step('opt', 2, A.no);
  let c = await card();
  await s.check(`${tag}: off — no verdict card, the grade buttons are open`, c.v === null && c.ok === false && c.part === false && c.no === false, c);
  await press('okBtn'); await page.waitForTimeout(250);
  await s.check(`${tag}: off — «ВСПОМНИЛ» is recorded as before`, ((await ls(page, 'pm.grade.opt')) || {}).s3 === 'ok');
  await s.check(`${tag}: off — nothing is written to the journal`, await js(() => localStorage.getItem('pm.chk.opt')) === null);

  // --- on
  await js(() => document.getElementById('ackBtn').click());
  await s.check(`${tag}: the settings button turns it on and says so`, await ls(page, 'pm.autocheck') === true && /АВТОПРОВЕРКА: ВКЛ/.test(await js(() => document.getElementById('ackBtn').textContent)));

  await step('opt', 2, A.ok); c = await card();
  await s.check(`${tag}: a verified written variant is labelled without claiming run, all grades open`, c.v === 'ok' && c.n === 1 && /Совпало с проверенным вариантом/.test(c.text) && /код не запускался/.test(c.text) && c.ok === false && c.part === false, c);
  await s.check(`${tag}: the static code match reminds that the explanation is not judged`, /Пояснение/.test(c.text), c.text);
  await s.check(`${tag}: the card fits the screen`, (o => o.sw <= o.cw + 1)(await docOverflow(page)) && await js(() => { const r = document.getElementById('ack').getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 1 && r.width > 200; }));
  await press('okBtn'); await page.waitForTimeout(250);
  await s.check(`${tag}: after «верно» the grade is still the learner's press`, ((await ls(page, 'pm.grade.opt')) || {}).s3 === 'ok');
  let j = (await ls(page, 'pm.chk.opt')) || [];
  await s.check(`${tag}: journal — one entry with the verdict, the grade and the answer`, j.length === 1 && j[0].ref === 's3' && j[0].v === 'ok' && j[0].why === 'exact' && j[0].self === 'ok' && /userId/.test(j[0].ans) && j[0].at > 1e12 && !('disp' in j[0]) && !('q' in j[0]), j);

  await step('opt', 2, A.no); c = await card();
  await s.check(`${tag}: a known mistake → «НЕВЕРНО» with the mentor's note`, c.v === 'no' && /Force unwrap/.test(c.text), c);
  await s.check(`${tag}: «неверно» closes «ВСПОМНИЛ» and leaves the other two`, c.ok === true && c.part === false && c.no === false && /закрыто/.test(c.lock), c);
  await press('okBtn'); await page.waitForTimeout(200);   // a scripted click on a disabled button, and the guard inside mark()
  await js(() => { const b = document.getElementById('okBtn'); b.disabled = false; b.click(); }); await page.waitForTimeout(250);
  await s.check(`${tag}: a closed «ВСПОМНИЛ» cannot be forced`, !((await ls(page, 'pm.grade.opt')) || {}).s3 && await js(() => !!document.getElementById('ack')));
  await press('ackDispute'); c = await card();
  await s.check(`${tag}: «ПРОВЕРКА ОШИБЛАСЬ» opens the grade and says the dispute is logged`, c.ok === false && /Спор записан/.test(c.lock), c);
  await press('ackDispute'); c = await card();
  await s.check(`${tag}: the dispute can be taken back`, c.ok === true, c);
  await press('partBtn'); await page.waitForTimeout(250);
  await s.check(`${tag}: «ЧАСТИЧНО» after «неверно» is recorded`, ((await ls(page, 'pm.grade.opt')) || {}).s3 === 'part');
  j = (await ls(page, 'pm.chk.opt')) || [];
  await s.check(`${tag}: journal — «неверно», graded «частично», the withdrawn dispute is not counted`, j.length === 1 && j[0].v === 'no' && j[0].why === 'not' && j[0].self === 'part' && !j[0].disp, j);
  // a dispute that stands; the local journal is damaged and over the cap before the grade
  await step('opt', 2, A.no, null, () => localStorage.setItem('pm.chk.opt', '{"not":"a list"}'));
  await press('ackDispute'); await press('okBtn'); await page.waitForTimeout(250);
  j = (await ls(page, 'pm.chk.opt')) || [];
  await s.check(`${tag}: journal — a dispute is marked, «ВСПОМНИЛ» after it is the learner's`, Array.isArray(j) && j.length === 1 && j[0].disp === 1 && j[0].self === 'ok' && ((await ls(page, 'pm.grade.opt')) || {}).s3 === 'ok', j);
  await step('opt', 2, A.ok, null, () => localStorage.setItem('pm.chk.opt', JSON.stringify(Array.from({ length: 45 }, (x, i) => i % 9 === 0 ? 'junk' : { at: 1000 + i, ref: 's1', v: 'ok', why: 'outs', self: 'ok', ans: '' }))));
  await press('okBtn'); await page.waitForTimeout(250);
  j = (await ls(page, 'pm.chk.opt')) || [];
  await s.check(`${tag}: journal — capped at 40, junk entries dropped, the new one first`, j.length === 40 && j[0].ref === 's3' && j.every(x => x && typeof x === 'object'), j.length);

  await step('opt', 2, A.miss); c = await card();
  await s.check(`${tag}: a missing sign → «ПРОВЕРЬ» with a question, not a sentence`, c.v === 'check' && c.qs >= 1 && /\?/.test(c.text) && !/НЕВЕРНО/.test(c.text), c);
  await s.check(`${tag}: no grade before the questions are answered`, c.ok === true && c.part === true && c.no === true && /Ответь/.test(c.lock), c);
  await js(() => { ['okBtn', 'partBtn', 'noBtn'].forEach(id => { const b = document.getElementById(id); b.disabled = false; b.click(); }); }); await page.waitForTimeout(250);
  await s.check(`${tag}: unanswered questions cannot be skipped`, !((await ls(page, 'pm.grade.opt')) || {}).s3 && await js(() => !!document.getElementById('ack')));
  for (let i = 0; i < c.qs; i++) await answer(i, 'yes'); c = await card();
  await s.check(`${tag}: «да, это есть» on every question opens all grades`, c.ok === false && c.part === false && /Оценка за тобой/.test(c.lock), c);
  await answer(0, 'no'); c = await card();
  await s.check(`${tag}: «нет» closes «ВСПОМНИЛ» and shows why it matters`, c.ok === true && c.part === false && await js(() => { const w = document.querySelector('.ack-q[data-q="0"] .ack-why'); return !w.hidden && w.textContent.trim().length > 10; }), c);
  await press('noBtn'); await page.waitForTimeout(250);
  await s.check(`${tag}: the grade after the questions is recorded`, ((await ls(page, 'pm.grade.opt')) || {}).s3 === 'no');
  j = (await ls(page, 'pm.chk.opt')) || [];
  await s.check(`${tag}: journal — the answers to the questions are kept`, j.length === 1 && j[0].v === 'check' && j[0].why === 'miss' && /^n[y]*$/.test(j[0].q) && j[0].q.length === c.qs && j[0].self === 'no', j);

  await step('opt', 2, A.near); c = await card();
  await s.check(`${tag}: one token away from the key → a pointed question`, c.v === 'check' && c.why === 'near' && /«\/user\/»|user/.test(c.text) && /Это меняет смысл\?/.test(c.text), c);
  await answer(0, 'yes'); c = await card();
  await s.check(`${tag}: «да, меняет» closes «ВСПОМНИЛ»`, c.ok === true && c.no === false, c);

  await step('opt', 0, 'Гость\nГость\n5'); c = await card();
  await s.check(`${tag}: a known wrong output → «НЕВЕРНО» names the misconception`, c.v === 'no' && /пуст/i.test(c.text) && c.ok === true, c);
  await step('opt', 0, 'Гость\n\n0'); c = await card();
  await s.check(`${tag}: matched output is labelled «Вывод совпал», with a separate explanation note`,
    c.v === 'ok' && /Вывод совпал/.test(c.text) && /Пояснение.*не проверяет/.test(c.text), c);
  await step('opt', 0, 'Гость\n\n0\nпустая строка это не nil, поэтому она остаётся'); c = await card();
  await s.check(tag + ': pilot does not guess whether extra text is stdout or an explanation',
    c.v === 'unsure' && /отдельных полях/.test(c.text), c);

  await step('opt', 4, 'nil это когда значения нет, поэтому нужно проверять'); c = await card();
  await s.check(`${tag}: the Optional oral pilot does not mistake «nil это» for a contradiction`,
    c.v===null && c.qs===0 && await page.locator('#keyBox').getByText(/Текст своими словами не проверен/).isVisible(),c);
  await press('evidenceSkipGrade');
  await s.check(`${tag}: the theory answer can continue without an old grade or journal entry`,
    !((await ls(page,'pm.grade.opt'))||{}).s5 && !(await ls(page,'pm.chk.opt')) &&
    await page.locator('.rung.on').getAttribute('data-step')==='5');

  await step('opt', 2, null, 'dunno'); c = await card();
  await s.check(`${tag}: «не знаю — покажи» gets no verdict`, c.v === null, c);
  await s.check(`${tag}: «не знаю» writes nothing to the journal`, await js(() => localStorage.getItem('pm.chk.opt')) === null);
  await step('coll', 1, 'let numbers = [1, 2, 3]\nprint(numbers.count)'); c = await card();
  await s.check(`${tag}: a topic without rubrics gets no verdict and open grades`, c.v === null && c.ok === false, c);
  // a bank task of a pilot topic
  await wipe(); await ui.open(page, 'opt'); await js(() => document.getElementById('tab-practice').click()); await page.waitForTimeout(350);
  await js(() => document.getElementById('bankRung').click()); await page.waitForTimeout(300);
  await page.fill('#ans', 'guard let days = parcel.daysLeft else { return "нет" }'); await js(() => { document.getElementById('ans').blur(); document.getElementById('showKey').click(); }); await page.waitForTimeout(450);
  c = await card();
  await s.check(`${tag}: a bank task with a rubric gets a verdict`, c.v !== null, c);
  if (c.v === 'check') for (let i = 0; i < c.qs; i++) await answer(i, 'no');
  await press('noBtn'); await page.waitForTimeout(300);
  j = (await ls(page, 'pm.chk.opt')) || [];
  await s.check(`${tag}: journal — a bank task is logged under its own id`, j.length === 1 && /^opt-b\d$/.test(j[0].ref) && j[0].self === 'no', j);
  // --- the journal as one file
  await js(() => { localStorage.setItem('pm.chk.weak', JSON.stringify([{ at: 5, ref: 's4', v: 'no', why: 'not', self: 'ok', disp: 1, ans: 'unowned' }, 'junk']));
    localStorage.setItem('pm.chk.state', '"damaged"'); document.getElementById('settings').open = true; document.getElementById('settings').dispatchEvent(new Event('toggle')); });
  const lab = await js(() => { const x = document.getElementById('ackExport'); return { text: x.textContent, hidden: x.hidden }; });
  await s.check(`${tag}: the settings show «ЖУРНАЛ ПРОВЕРОК» with the number of entries`, !lab.hidden && /ЖУРНАЛ ПРОВЕРОК ↓ · 2/.test(lab.text), lab);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), js(() => document.getElementById('ackExport').click())]);
  const file = JSON.parse(require('fs').readFileSync(await dl.path(), 'utf8'));
  await s.check(`${tag}: one press saves synapso-check-<date>.json`, /^synapso-check-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()) && file.app === 'synapso-check' && file.v === 1, dl.suggestedFilename());
  await s.check(`${tag}: the file has every valid entry, newest first, with topic, task title and kind`, file.entries.length === 2 && file.entries[0].topic === 'opt' && file.entries[1].topic === 'weak'
    && file.entries[1].kind === 'code' && file.entries[1].title.length > 3 && file.entries[1].ans === 'unowned' && file.entries[0].at > file.entries[1].at, file.entries.map(e => [e.topic, e.ref, e.kind, e.title]));
  await s.check(`${tag}: the summary counts verdicts, disputes and «неверно, но вспомнил»`, file.summary.entries === 2 && file.summary.disputed === 1 && file.summary.noButGradedOk === 1 && file.summary.no >= 1, file.summary);
  await s.check(`${tag}: the export does not change the journal`, (await ls(page, 'pm.chk.weak')).length === 2 && /СОХРАНЁН/.test(await js(() => document.getElementById('importNote').textContent)));
  await js(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('pm.chk.')) localStorage.removeItem(k); document.getElementById('ackExport').click(); });
  await page.waitForTimeout(200);
  await s.check(`${tag}: an empty journal says so and saves nothing`, /ЖУРНАЛ ПРОВЕРОК ПУСТ/.test(await js(() => document.getElementById('importNote').textContent)));
  await js(() => { document.getElementById('ackBtn').click(); });
  await s.check(`${tag}: setting off and nothing logged — the journal button is hidden`, await js(() => document.getElementById('ackExport').hidden) === true && await ls(page, 'pm.autocheck') === false);
  await js(() => { document.getElementById('ackBtn').click(); document.getElementById('settings').open = false; });
  if (ui.name === 'phone') await s.check(`${tag}: no animation loop after a verdict`, (await rafRate(page, 1500)) === 0, await rafRate(page, 500));
  await s.check(`${tag}: no page errors`, errors.length === 0, errors.slice(0, 3));
  await s.shot(`autocheck-${ui.name}-${theme}`);
  await ctx.close();
}

async function run() {
  const s = new Suite('autocheck');
  const b = await launch();
  try { for (const ui of [phoneUi, desktopUi]) for (const theme of ['classic', 'next']) await scenario(s, b, ui, theme); }
  finally { await b.close(); }
  return { name: s.name, passed: s.passed, failed: s.failed, warnings: s.warnings };
}
module.exports = { run };
