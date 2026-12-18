'use strict';
const { webkit } = require('playwright');
const fs = require('node:fs/promises');
const { Suite, launch, openPage, IPHONE, dataFromBuild } = require('./lib');
const read = (page, k) => page.evaluate(key=>JSON.parse(localStorage.getItem(key)||'{}'),k);
const mark = (item, part) => `intro.v2.${item.id}.${part}`;

async function run() {
  const data = dataFromBuild(), course = data.startV2, s = new Suite('fundamentals');
  const inWebKit=Boolean(process.env.SYNAPSO_WEBKIT), url=process.env.SYNAPSO_FUNDAMENTALS_URL;
  const browser = inWebKit ? await webkit.launch() : await launch();
  const settings = cfg => url ? {...cfg,ignoreHTTPSErrors:true} : cfg;
  const routes = {noGL:true,url};
  const check = (scope,label,ok,more) => s.check(scope+': '+label,ok,more);
  try {
    for (const phone of [true,false]) {
      const tag=phone?'phone':'desktop';
      const {ctx,page,errors} = await openPage(browser,s,settings(phone?IPHONE:{viewport:{width:1440,height:900}}),'',{...routes,route:true});
      try {
        page.setDefaultTimeout(7500);
        const l = selector=>page.locator(selector);
        const open = ()=>l((phone?'#plist':'#intro')+' [data-learn="start"]').click();
        const submit = id=>l(id+' button[type=submit]').click();
        const title = ()=>l('#learnTitle').textContent();
        const progress = ()=>read(page,'pm.learn');
        const close = ()=>page.keyboard.press('Escape');
        const geometry = ()=>page.evaluate(()=>{
          const box=document.querySelector('#learn').getBoundingClientRect();
          const html=document.documentElement;
          return {left:box.left,right:box.right,width:html.clientWidth,overflow:html.scrollWidth-html.clientWidth};
        });
        const fits = g=>g.left>=-1 && g.right<=g.width+1 && g.overflow<=1;
        await open();
        await check(tag,'clean profile enters revised lesson one',await title()===course.lessons[0].title && await l('#learnV2Output').isVisible());
        await check(tag,'dialog initially focuses the active title', await l('#learnTitle').evaluate(x=>document.activeElement===x));
        await check(tag,'checked question has no answer mounted before any attempt',!await l('#learnV2Key').isVisible() && (await l('#learnV2Answer').textContent())==='');
        const worked = l('.learn-v2-depth').first();
        await check(tag,'textbook detail is collapsed by default', await worked.getAttribute('open')===null);
        await worked.locator('summary').click();
        await check(tag,'workable detail opens without revealing the prediction key',await worked.locator('pre').first().isVisible() && !await l('#learnV2Key').isVisible());
        await submit('#learnV2Form');
        await check(tag,'blank submission counts nothing',!(await progress())[mark(course.lessons[0],'attempt')] && !await l('#learnV2Key').isVisible());
        await l('#learnV2Output').fill('Список\nесть места');
        await submit('#learnV2Form');
        await check(tag,'a wrong forecast records only an attempt and makes the key available',
          !!(await progress())[mark(course.lessons[0],'attempt')] && !(await progress())[mark(course.lessons[0],'matched')] &&
          await l('#learnV2Next').isDisabled() && await l('#learnV2Key').isVisible());
        await check(tag,'incorrect output does not silently print the key', (await l('#learnV2Answer').textContent())==='');
        await l('#learnV2Key').click();
        await check(tag,'key is visibly separate after the learner requests it', (await l('#learnV2Answer pre').textContent())===course.lessons[0].practice.output.join('\n') && !(await progress())[mark(course.lessons[0],'matched')]);
        await l('details').filter({has:l('#learnV2Why')}).locator('summary').click();
        await l('#learnV2Why').fill('Это мой разбор, не оценка');
        await l('details').filter({has:l('#learnV2Transfer')}).locator('summary').click();
        await l('#learnV2Transfer').fill('Перенос: новый порядок');
        const portrait=await geometry();
        await check(tag,'expanded textbook and form do not cause horizontal page overflow',fits(portrait),portrait);
        if (phone) {
          await page.setViewportSize({width:844,height:390});
          const landscape=await geometry();
          await check(tag,'landscape keeps modal within the layout viewport',fits(landscape),landscape);
          await check(tag,'rotation keeps owned response',await l('#learnV2Output').inputValue()==='Список\nесть места');
          await page.setViewportSize({width:320,height:568});
          const narrow=await geometry();
          await check(tag,'narrow viewport keeps modal and all controls reachable',fits(narrow) && await l('#learnV2Next').isVisible(),narrow);
          await page.setViewportSize(IPHONE.viewport);
          if (!inWebKit) {
            const devtools=await ctx.newCDPSession(page);
            await devtools.send('Emulation.setPageScaleFactor',{pageScaleFactor:1.35});
            await check(tag,'Chromium zoom preserves the live draft',await page.evaluate(()=>visualViewport.scale)>1.2 &&
              await l('#learnV2Output').inputValue()==='Список\nесть места');
            await devtools.send('Emulation.setPageScaleFactor',{pageScaleFactor:1});
            await devtools.detach();
          }
        } else {
          // Settings-level enlargement proxy, not a native browser pinch or an iPhone keyboard test.
          await l('#learn').evaluate(node=>node.style.fontSize='20px');
          await page.setViewportSize({width:720,height:540});
          const zoomGeometry=await geometry();
          await check(tag,'larger lesson text on a reduced viewport wraps within the modal',fits(zoomGeometry),zoomGeometry);
          await page.setViewportSize({width:1440,height:900});
        }
        await page.reload();
        await open();
        await check(tag,'reload retains own forecast, explanation and transfer note',
          await l('#learnV2Output').inputValue()==='Список\nесть места' && await l('#learnV2Why').inputValue()==='Это мой разбор, не оценка' && await l('#learnV2Transfer').inputValue()==='Перенос: новый порядок');
        await check(tag,'reload retains access but does not open the key automatically',await l('#learnV2Key').isVisible() && !await l('#learnV2Answer').isVisible());
        await l('#learnV2Output').fill(course.lessons[0].practice.output[0]);
        await l('#learnV2Output').press('End'); await l('#learnV2Output').press('Enter');
        await check(tag,'plain Enter is a newline, not a submit', !(await progress())[mark(course.lessons[0],'matched')]);
        await l('#learnV2Output').fill(course.lessons[0].practice.output.join('\n'));
        await l('#learnV2Output').press('Control+Enter');
        await check(tag,'modified Enter matches forecast, explicitly not reasoning',!!(await progress())[mark(course.lessons[0],'matched')] &&
          /Вывод совпал.*не проверял/.test(await l('#learnV2Feedback').textContent()));
        await close(); await open();
        await check(tag,'Continue resumes the first open lesson',await title()===course.lessons[1].title);
        await l('#learnV2Skip').click();
        await check(tag,'skip stays distinct from a match',await title()===course.lessons[2].title &&
          !!(await progress())[mark(course.lessons[1],'skipped')] && !(await progress())[mark(course.lessons[1],'matched')]);
        await close(); await open();
        await check(tag,'Continue passes a deliberately deferred lesson',await title()===course.lessons[2].title);
        await l('[data-v2-step="1"]').click();
        for (let i=1;i<course.lessons.length;i++) {
          const row=course.lessons[i];
          await check(tag,'lesson '+(i+1)+' in printed order',await title()===row.title);
          await l('#learnV2Output').fill(row.practice.output.join('\n'));
          await submit('#learnV2Form');
          const m=await progress();
          await check(tag,'matched '+row.id+' only in v2',!!m[mark(row,'matched')] && !m['intro.'+i]);
          if (i===9) await check(tag,'lesson ten uses earlier Optional work rather than a number-only badge',
            row.practice.setup.includes('displayName(for: booking)') && row.practice.setup.includes('String?'));
          await l('#learnV2Next').click();
        }
        const final=course.finale;
        await check(tag,'after lesson ten the library finale is still separate from Optional',await title()===final.title &&
          !await l('#learnV2FinalKey').isVisible() && (await l('#learnV2FinalAnswer').textContent())==='');
        await submit('#learnV2FinalForm');
        await check(tag,'empty solution does not unlock finale key',!(await progress())[mark(final,'attempt')]);
        const draft='struct Loan { let reader: String? }\n// мой набросок';
        await l('#learnV2FinalDraft').fill(draft);
        await l('details').filter({has:l('[data-v2-review]')}).locator('summary').click();
        await l('[data-v2-review="8"]').click();
        await check(tag,'finale map links to the real earlier Optional lesson',await title()===course.lessons[8].title);
        await l('#learnV2BackFinal').click();
        await check(tag,'reviewing a prerequisite does not overwrite the finale draft',await l('#learnV2FinalDraft').inputValue()===draft);
        await page.reload(); await open();
        await check(tag,'Continue resumes incomplete finale with its own code',await title()===final.title && await l('#learnV2FinalDraft').inputValue()===draft);
        await submit('#learnV2FinalForm');
        await page.waitForFunction(()=>document.querySelector('#learnV2FinalStatus').textContent.startsWith('Попытка сохранена'));
        await check(tag,'saving the finale records an attempt only',!!(await progress())[mark(final,'attempt')] &&
          !(await progress())[mark(final,'matched')] && /не запускался и не оценивался/.test(await l('#learnV2FinalStatus').textContent()));
        await l('#learnV2FinalKey').click();
        await check(tag,'finale key has one solution and three cases, no overwritten answer',await l('#learnV2FinalAnswer pre').count()===4 &&
          await l('#learnV2FinalDraft').inputValue()===draft);
        await l('#learnV2Optional').click();
        await check(tag,'bridge precedes the existing Optional warmup; no Optional credit yet',await title()==='Проверь себя на примере' &&
          await l('#learn').textContent().then(x=>x.includes('10/10')&&x.includes('?.count')&&x.includes('есть попытка')) &&
          await l('#learnTransfer').isDisabled() && !(await progress())['drill.opt']);
        await l('#learnInput').fill(data.guides.opt.answer);
        await l('#learn form').locator('button[type=submit]').click();
        await check(tag,'Optional warmup retains its own gate and no solo credit',!(await progress())['solo.opt'] && !!(await progress())['drill.opt'] && !await l('#learnTransfer').isDisabled());
        await l('#learnTransfer').click();
        await check(tag,'fresh Optional opens the exact independent parcel exercise',/Срок доставки посылки/.test(await l('#pane-practice .step-title').textContent()) &&
          !await page.evaluate(()=>localStorage.getItem('pm.recall.opt')));
        if (!phone) {
          const pending=page.waitForEvent('download');
          await page.evaluate(()=>document.getElementById('exportBtn').click());
          const file=await pending, snapshot=JSON.parse(await fs.readFile(await file.path(),'utf8'));
          await check(tag,'ordinary export preserves timestamps but never includes learner drafts',
            !Object.hasOwn(snapshot.data,'pm.studyDraft') && !!JSON.parse(snapshot.data['pm.learn'])[mark(final,'attempt')]);
        }
        await check(tag,'no browser exceptions',errors.length===0,errors);
      } finally { await ctx.close(); }
    }
    // Existing real-shaped marks, deferred step and one draft leave the choice with the learner.
    const {ctx,page,errors}=await openPage(browser,s,settings(IPHONE),'',routes);
    try {
      const oldMarks={'intro.0':177000001,'skip.intro.1':177000002,'drill.opt':177000003};
      const oldDraft={'intro.1':'свой сохранённый ответ','drill.opt':'7'};
      await page.evaluate(({m,d})=>{localStorage.setItem('pm.learn',JSON.stringify(m));localStorage.setItem('pm.studyDraft',JSON.stringify(d));},{m:oldMarks,d:oldDraft});
      await page.reload();
      const start = () => page.click('#plist [data-learn="start"]');
      await start();
      await check('upgrade','shows former count and two editions',await page.isVisible('#learnChooseNew') && await page.isVisible('#learnChooseOld') && /1\/10 зачтено/.test(await page.textContent('#learnBody')));
      await page.click('#learnChooseOld');
      await check('upgrade','return to genuinely old draft even if that lesson was once skipped',await page.textContent('#learnTitle')===data.start[1].title && await page.inputValue('#learnInput')===oldDraft['intro.1']);
      await page.click('#learnNewEdition');
      await check('upgrade','old output is never interpreted as a new answer',await page.textContent('#learnTitle')===course.lessons[0].title && await page.inputValue('#learnV2Output')==='');
      await page.fill('#learnV2Output','мой новый прогноз');
      await page.click('#learnV2Form button[type=submit]');
      const saved=await read(page,'pm.studyDraft'), m=await read(page,'pm.learn');
      await check('upgrade','legacy marks and drafts survive an independent v2 attempt',Object.entries(oldMarks).every(([k,v])=>m[k]===v) &&
        Object.entries(oldDraft).every(([k,v])=>saved[k]===v) && saved['intro.v2.console.draft']==='мой новый прогноз');
      await page.click('#learnV2Editions'); await page.click('#learnChooseOptional');
      await check('upgrade','existing learner can continue Optional without retaking',await page.isVisible('#learnTransfer') && !await page.isDisabled('#learnTransfer') && await page.inputValue('#learnInput')==='7');
      await check('upgrade','no migration browser exception',!errors.length,errors);
    } finally { await ctx.close(); }
    const skipProfile=await openPage(browser,s,settings(IPHONE),'',routes);
    try {
      const p=skipProfile.page;
      await p.evaluate(ids=>localStorage.setItem('pm.learn',JSON.stringify(Object.fromEntries(ids.map(id=>['intro.v2.'+id+'.matched',123456])))),course.lessons.map(row=>row.id));
      await p.reload(); await p.click('#plist [data-learn="start"]');
      await p.click('#learnV2Optional');
      const m=await read(p,'pm.learn');
      await check('skip-finale','may proceed without producing a false pass',!!m[mark(course.finale,'skipped')] &&
        !m[mark(course.finale,'attempt')] && !(await p.isVisible('#learnV2FinalAnswer')) && await p.isVisible('#learnTransfer'));
      await p.click('#learnReviewFinal');
      await check('skip-finale','can return without a key until a real attempt',await p.textContent('#learnTitle')===course.finale.title && !await p.isVisible('#learnV2FinalKey'));
      await p.evaluate(()=>{
        const set=Storage.prototype.setItem;
        Storage.prototype.setItem=function(key,value){
          if (key==='pm.learn' || key==='pm.studyDraft') throw new DOMException('test full storage','QuotaExceededError');
          return set.call(this,key,value);
        };
      });
      await p.fill('#learnV2FinalDraft','let attempt = 7');
      await p.click('#learnV2FinalForm button[type=submit]');
      await p.waitForFunction(()=>document.querySelector('#learnV2FinalStatus').textContent.includes('Не удалось сохранить'));
      await check('storage failure','keeps the visible attempt, offers a key and does not claim a save',
        /Скопируй своё решение/.test(await p.textContent('#learnV2FinalStatus')) && await p.isVisible('#learnV2FinalKey') &&
        await p.inputValue('#learnV2FinalDraft')==='let attempt = 7' && !(await read(p,'pm.learn'))[mark(course.finale,'attempt')]);

    } finally { await skipProfile.ctx.close(); }
  } finally { await browser.close(); }
  return s.result();
}
module.exports={run};
