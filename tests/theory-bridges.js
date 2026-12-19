'use strict';
const { webkit } = require('playwright');
const { Suite, launch, openPage, IPHONE, docOverflow } = require('./lib');
const { IDX, phoneUi, desktopUi } = require('./ui');

const TOPICS = [
  { id: 'uilife', heading: 'Почему экран может подождать, не зависая', later: 'onAppear — это не init',
    sample: 'enum SummaryError:', use: 'summary = try? await', key: 'Сверка: описание эпизода' },
  { id: 'feature', heading: 'Один склад, один владелец изменений', later: 'Два обновления — два уровня защиты',
    sample: 'actor StockDesk', use: 'actor ControlledSupplyRemote', key: 'Сверка: последняя упаковка' },
];

async function openPhone(page, id) {
  if (await page.isVisible('#winClose')) await page.tap('#winClose');
  const row = `.pl-t[data-i="${IDX[id].i}"]`;
  const branch = page.locator('#plist .pl-br').filter({ has: page.locator(row) }).locator('.pl-bh');
  if (await branch.getAttribute('aria-expanded') !== 'true') await branch.tap();
  await page.locator('#plist '+row).tap();
  const anyway = page.locator('#plist '+row+' ~ .pl-ask .pl-any');
  if (await anyway.isVisible()) await anyway.tap();
  await page.waitForSelector('#tab-theory[aria-selected="true"]');
}

async function run() {
  const s = new Suite('theoryBridges');
  const browser = process.env.SYNAPSO_WEBKIT ? await webkit.launch() : await launch();
  const saved = { 'pm.learn': '{"intro.v2.missing-name.matched":177000001}',
    'pm.studyDraft': '{"intro.v2.library.draft":"мой черновик"}' };
  try {
    for (const ui of [phoneUi, desktopUi]) {
      const phone = ui === phoneUi;
      const { ctx, page, errors } = await openPage(browser, s, { ...ui.ctx, reducedMotion: 'reduce' }, ui.hash, { noGL: true });
      const check = (label, condition, detail) => s.check(ui.name+' '+label, condition, detail);
      try {
        await ui.ready(page);
        await page.evaluate(map => { for (const [k,v] of Object.entries(map)) localStorage.setItem(k,v); }, saved);
        for (const t of TOPICS) {
          if (phone) await openPhone(page, t.id); else await ui.open(page, t.id);
          if (await page.isVisible('#rootsSkip')) await page.click('#rootsSkip');
          const core = phone ? '#epTrack > .ep-card' : '#pane-theory .theory > .tb:not(.deep)';
          const cards = page.locator(core);
          const headings = await cards.evaluateAll(els => els.map(el => el.querySelector('h3')?.textContent || ''));
          const here = headings.findIndex(h => h.endsWith(t.heading)), end = headings.findIndex(h => h.endsWith(t.later));
          const firstUse = await cards.evaluateAll((els, use) => els.findIndex(el => [...el.querySelectorAll('pre code')].some(c => c.textContent.includes(use))), t.use);
          if (!await check(t.id+' teaches the new concept before the first dependent code', here>=0 && end>here && firstUse===end, {here,end,firstUse})) continue;
          const advance = phone ? '#epNext' : '#tMore';
          for (let k=0;k<here;k++) await page.click(advance);
          if (phone) await page.waitForSelector(`#epDots [data-k="${here}"][aria-current="step"]`);
          const bridge = cards.nth(here);
          await check(t.id+' learner can reach the displayed example by advancing the actual lesson',
            !await bridge.evaluate(el=>el.classList.contains('locked')) && await bridge.locator('code',{hasText:t.sample}).isVisible());
          if (t.id==='uilife') {
            const firstAwait = await cards.evaluateAll(els => els.findIndex(el=>[...el.querySelectorAll('pre code')].some(c=>c.textContent.includes('try? await'))));
            await check('the first standalone try? await is in its own teaching card', firstAwait===here, {here,firstAwait});
            const blocks = bridge.locator('pre.lcode > code');
            const standalone = blocks.filter({hasText:'print(text ?? "Нет описания")'});
            const shown = await standalone.count()===1;
            await check('the runnable snippet is a separate highlighted code block, not inline prose',
              await blocks.count()===2 && shown && await standalone.locator('.t-kw').count()>0 &&
              await bridge.locator('p code',{hasText:'print('}).count()===0);
            if (phone && shown) {
              await check('runnable snippet stays on episode 07 / 12', await page.textContent('#epN')==='07 / 12');
              await page.setViewportSize({width:320,height:IPHONE.viewport.height});
              await page.waitForFunction(()=>document.documentElement.clientWidth===320);
              const codeBox = await standalone.evaluate(el=>({
                width:el.parentElement.clientWidth,scroll:el.parentElement.scrollWidth,
                lines:el.textContent.split('\n').map(line=>line.length),
              }));
              await check('four short code lines fit in the viewport at 320 CSS px',
                codeBox.width>0 && codeBox.scroll<=codeBox.width+1 && codeBox.lines.length===4 && codeBox.lines.every(n=>n<=30),codeBox);
              await page.setViewportSize(IPHONE.viewport);
              await page.waitForFunction(w=>document.documentElement.clientWidth===w,IPHONE.viewport.width);
            }
          }
          const geo = await docOverflow(page);
          await check(t.id+' does not cause page-level horizontal overflow', geo.sw<=geo.cw+1, geo);
          const key = page.locator('#pane-theory h3',{hasText:t.key});
          await check(t.id+' transfer key is not visible in the base path', !await key.isVisible());
          await ui.revealTheory(page);
          await page.click('#toDeep');
          if (!phone) await page.click('#tMore'); // first reveal is the bonus divider on desktop
          await check(t.id+' learner can deliberately open the separate transfer key', await key.isVisible());
          await page.click('#tab-practice');
          await page.click('#pane-practice .rung[data-step="2"]');
          const prompt = await page.locator('#pane-practice .prompt').textContent();
          await check(t.id+' practice step three points back to its bridge', prompt.includes(t.heading));
        }
        await check('reading and opening exercises leaves old progress and drafts byte-for-byte unchanged',
          await page.evaluate(map=>Object.entries(map).every(([k,v])=>localStorage.getItem(k)===v),saved));
        await check('no page errors', errors.length===0, errors);
      } catch (e) { await check('lesson flow ran', false, e.message); }
      finally { await ctx.close(); }
    }
  } finally { await browser.close(); }
  return s.result();
}
module.exports = {run};
