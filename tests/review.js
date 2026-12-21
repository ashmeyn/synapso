'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const { Suite, launch, openPage, IPHONE, DIST, OUT, dataFromBuild, docOverflow }=require('./lib');
const { IDX, phoneUi, desktopUi }=require('./ui');
const Review=require('../engine/review');
const REVIEW_STORAGE='syn.reviewPractice.v1';
const DATA=dataFromBuild(), t0=new Date(2026,11,21,15,0).getTime(), DAY=86400000;
const read=(page,key)=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)||'{}'),key);
const loc=(page,id)=>page.locator('#'+id);
const taskRow=(page,id)=>page.locator('[data-review-item="'+id+'"]');
const click=(page,id)=>loc(page,id).evaluate(x=>x.click());
const input=(page,id,text)=>loc(page,id).fill(text);
const prepare=async(page,ui)=>{
  if(ui===phoneUi) await ui.ready(page);
  else if(await loc(page,'inStart').isVisible()) await ui.ready(page);
};
async function topic(page,ui,id) {
  if(ui===desktopUi) await ui.open(page,id);
  else {
    await ui.toList(page);
    const row=page.locator('#plist .pl-t[data-i="'+IDX[id].i+'"]');
    // Keep a fallback for branch wrapper markup: activate the real list button and fog confirmation.
    const host=page.locator('#plist .pl-br').filter({has:page.locator('.pl-t[data-i="'+IDX[id].i+'"]')}).locator('.pl-bh');
    if(await host.getAttribute('aria-expanded')!=='true') await host.tap();
    await row.tap();
    const fog=page.locator('#plist .pl-t[data-i="'+IDX[id].i+'"] ~ .pl-ask .pl-any');
    if(await fog.isVisible()) await fog.tap();
  }
  await loc(page,'tab-practice').click();
  await page.waitForSelector('#pane-practice:not([hidden]) #ans');
}
async function step(page,i){
  await page.locator('.rung[data-step="'+i+'"]').evaluate(x=>x.click());
  await page.waitForSelector('#ans');
}
async function practiceKey(page,text='Собственная попытка: проверяю код по строкам.'){
  await input(page,'ans',text); await loc(page,'ans').evaluate(x=>x.blur());
  await click(page,'showKey');
  await page.waitForSelector('#okBtn');
}
const queue=async(page,src='reviewPracticeLink')=>{
  await loc(page,src).click(); await page.waitForSelector('#reviewListTitle');
};
const exercise=async(page,id)=>{
  await taskRow(page,id).getByRole('button').click();
  await page.waitForSelector('#reviewQuestion');
};
const review=async(page,value='Мой новый ответ',grade='reviewOk')=>{
  await input(page,'reviewAnswer',value); await loc(page,'reviewShow').click();
  await loc(page,grade).click(); await page.waitForSelector('#reviewListTitle');
};
async function unit(s){
  const one={k:'b',t:'opt',ref:'shared',at:10,next:20,ok:0};
  const fresh={...one,t:'func',at:11,next:30,done:25};
  await s.check('bank identity follows exercise, not context or prompt',Review.idOf(one)===Review.idOf(fresh));
  const all=Object.entries(DATA.content).flatMap(([t,c])=>c.steps.map(x=>Review.idOf({k:'s',t,ref:x.id})))
    .concat(DATA.bank.map(x=>Review.idOf({k:'b',t:x.topics[0],ref:x.id})));
  await s.check('every numbered step and bank task has a valid distinct stable ID',
    all.length===864 && all.every(Boolean) && new Set(all).size===all.length);
  await s.check('a closed recent bank attempt suppresses an old alias without migration',Review.rows({old:one,fresh},{}).length===0);
  await s.check('a later reinforcement can follow a closed miss',Review.rows({old:one,fresh},
    {plans:{'b:shared':{...fresh,done:undefined,reason:'reinforce',at:26}}})[0]?.source==='local');
  await s.check('existing active miss takes priority over a local plan',Review.rows({old:one},
    {plans:{'b:shared':{...fresh,done:undefined,reason:'reinforce'}}})[0]?.source==='back');
  await s.check('distinct grade semantics',Review.gradeReason('ok',false)==='reinforce' &&
    Review.gradeReason('ok',true)==='aided' && Review.gradeReason('part',true)==='partial' &&
    Review.gradeReason('no',false)==='no' && !Review.gradeReason('bad',false));
  await s.check('invalid persisted rows/draft do not appear',!Review.rows({bad:{k:'s',t:'opt',ref:'s1',at:'tomorrow',next:1}},
    {plans:{'s:opt:s1':{k:'s',t:'other',ref:'s1',at:1,next:2,reason:'no'}}}).length &&
    !Object.keys(Review.read({drafts:{wrong:'text','s:opt:s1':'x'.repeat(4001)}}).drafts).length);
}
async function practice(s,browser,ui,hash=ui.hash) {
  const {ctx,page,errors}=await openPage(browser,s,ui.ctx,hash,{noGL:ui===phoneUi});
  const tag=ui.name+(hash.includes('next')?'-next':'');
  page.setDefaultTimeout(9000);
  try {
    await page.clock.setFixedTime(t0);
    await prepare(page,ui);
    await queue(page,'reviewBtn');
    await s.check(tag+': clean map opens empty review list',/нечего/.test(await loc(page,'reviewListTitle').textContent()));
    await page.keyboard.press('Escape');
    await s.check(tag+': escape restores focus to map control',await loc(page,'reviewBtn').evaluate(e=>e===document.activeElement));
    await topic(page,ui,'opt');
    // New short prediction, normal key-after-attempt, honest independent self-assessment.
    await step(page,0); await practiceKey(page,'Гость');
    await s.check(tag+': checking a key after writing does not select assistance',!(await loc(page,'reviewAid').isChecked()));
    await click(page,'okBtn');
    await step(page,1);
    // «Не знаю» twice, no duplicate record.
    await loc(page,'dunno').evaluate(x=>{x.click();x.click();});
    await step(page,2);
    await click(page,'learnHint');
    await page.waitForSelector('#learn[open]');
    await click(page,'learnClose');
    await practiceKey(page); await click(page,'okBtn');
    await step(page,3); await practiceKey(page); await click(page,'partBtn');
    await step(page,5); await practiceKey(page);
    await loc(page,'reviewAid').check(); await click(page,'okBtn');
    await step(page,4);
    await practiceKey(page,'Это моя попытка и объяснение причины своими словами.');
    await click(page,'noBtn');
    await s.check(tag+': explicit «Нет» uses the old miss queue too',
      (await read(page,'pm.back'))['s:opt:s5']?.ok===0 && (await read(page,'pm.grade.opt')).s5==='no');
    if(ui===phoneUi){
      await click(page,'bankRung');
      const title=await page.locator('#pane-practice .step-title').textContent();
      const b=DATA.bank.find(x=>x.title===title&&x.topics.includes('opt'));
      if(!b)throw Error('bank task was not identified: '+title);
      await practiceKey(page,'Это моя попытка и объяснение причины своими словами.');
      await loc(page,'reviewAid').check(); await click(page,'okBtn');
      await s.check(tag+': declaring help on a fresh bank task records a review, not independent application',
        (await read(page,REVIEW_STORAGE)).plans['b:'+b.id]?.reason==='aided' &&
        !(await read(page,'pm.learn'))['solo.opt'] && (await read(page,'pm.bank.'+b.id)).ok===1);

      const cross=DATA.bank.find(b=>b.topics.length>1&&b.topics.every(t=>DATA.content[t]));
      if(cross) await page.evaluate(({cross,t0})=>{
        const back=JSON.parse(localStorage.getItem('pm.back')||'{}');
        cross.topics.slice(0,2).forEach((t,i)=>{
          const ref=cross.id;
          back['b:'+t+':'+ref]={t,k:'b',ref,at:t0+i,next:t0+86400000,eq:'Историческая запись',ok:0};
        });
        localStorage.setItem('pm.back',JSON.stringify(back));
      },{cross,t0});
    }
    const model=await read(page,REVIEW_STORAGE), errorStore=await read(page,'pm.back'), oldMarks=await read(page,'pm.grade.opt');
    await s.check(tag+': no reuses old miss; three distinct local outcomes',errorStore['s:opt:s2']?.ok===0 &&
      model.plans['s:opt:s1']?.reason==='reinforce' && model.plans['s:opt:s3']?.reason==='aided' &&
      model.plans['s:opt:s4']?.reason==='partial' && model.plans['s:opt:s6']?.reason==='aided' &&
      !model.plans['s:opt:s2'] && !model.aided['s:opt:s3'],model);
    await s.check(tag+': regular self-grades retain original meaning',oldMarks.s1==='ok'&&oldMarks.s2==='no'&&
      oldMarks.s3==='ok'&&oldMarks.s4==='part'&&oldMarks.s6==='ok',oldMarks);
    await queue(page);
    await s.check(tag+': unambiguous reasons in review list, not error on success',
      /для закрепления/.test(await taskRow(page,'s:opt:s1').textContent()) &&
      /Не знаю/.test(await taskRow(page,'s:opt:s2').textContent()) &&
      /частичным/.test(await taskRow(page,'s:opt:s4').textContent()) &&
      /подсказка/.test(await taskRow(page,'s:opt:s3').textContent()));
    if(ui===phoneUi){
      const cross=DATA.bank.find(b=>b.topics.length>1&&b.topics.every(t=>DATA.content[t]));
      if(cross) await s.check(tag+': historic bank aliases are not duplicated',await taskRow(page,'b:'+cross.id).count()===1);
    }
    await s.check(tag+': early access and exact original before the key',
      /можно открыть раньше/.test(await taskRow(page,'s:opt:s1').textContent()));
    if(process.env.SYNAPSO_REVIEW_SHOTS) {
      fs.mkdirSync(OUT,{recursive:true});
      await page.screenshot({path:path.join(OUT,'review-'+tag+'.png')});
    }
    await exercise(page,'s:opt:s1');
    if(process.env.SYNAPSO_REVIEW_SHOTS && ui===phoneUi && !hash.includes('next'))
      await page.screenshot({path:path.join(OUT,'review-phone-task.png')});
    const original=DATA.content.opt.steps[0];
    await s.check(tag+': real task prompt and closed key',await page.locator('#runBody .run-a').textContent()===original.prompt &&
      await loc(page,'reviewShow').isDisabled() && await loc(page,'reviewKey').textContent()==='');
    const draft='Своя запись по памяти\nстрока 2é';
    await input(page,'reviewAnswer',draft);
    // Integration with the already shipped settings: the native dialog closes before the review layer.
    await page.locator('#run [data-prefs]').click();
    await loc(page,'settings').waitFor({state:'visible'});
    await loc(page,'prefsPreset').selectOption('archive');
    await page.keyboard.press('Escape');
    await loc(page,'settings').waitFor({state:'hidden'});
    await s.check(tag+': settings in review keep the review layer and its draft',
      await loc(page,'run').isVisible() && await loc(page,'reviewAnswer').inputValue()===draft &&
      await loc(page,'prefsPreset').inputValue()==='archive');
    const backup=await page.evaluate(async key=>{
      const native=URL.createObjectURL, prevent=e=>{ if(e.target instanceof HTMLAnchorElement && e.target.download)e.preventDefault(); };
      let captured; URL.createObjectURL=function(b){ captured=b; return native.call(this,b); };
      document.addEventListener('click',prevent,true);
      try {
        document.getElementById('exportBtn').click();
        const text=await captured.text(), saved=JSON.parse(text).data;
        const state=JSON.parse(localStorage.getItem(key)||'{}');
        // Older tabs also export everything under pm.* except their own device-key list.
        return !!saved['pm.back'] && !!state.drafts['s:opt:s1'] && !key.startsWith('pm.') &&
          !Object.hasOwn(saved,key) && !text.includes('Своя запись по памяти');
      } finally { URL.createObjectURL=native; document.removeEventListener('click',prevent,true); }
    },REVIEW_STORAGE);
    await s.check(tag+': saved review draft stays out of backup even with an older pm.* selector',backup);
    await page.reload(); await prepare(page,ui); await queue(page,'reviewBtn'); await exercise(page,'s:opt:s1');
    await s.check(tag+': draft preserved after reload; key hidden again',await loc(page,'reviewAnswer').inputValue()===draft &&
      await loc(page,'reviewKey').textContent()==='');
    const prior=model.plans['s:opt:s1'].next;
    await review(page,draft);
    await s.check(tag+': early successful review does not move scheduled reinforcement or grade',
      (await read(page,REVIEW_STORAGE)).plans['s:opt:s1'].next===prior &&
      JSON.stringify(await read(page,'pm.grade.opt'))===JSON.stringify(oldMarks));
    await page.clock.setFixedTime(t0+4*DAY);
    await exercise(page,'s:opt:s1'); await review(page);
    await s.check(tag+': independent due review removes just the plan',!(await read(page,REVIEW_STORAGE)).plans['s:opt:s1'] &&
      (await read(page,REVIEW_STORAGE)).plans['s:opt:s4'].reason==='partial' &&
      JSON.stringify(await read(page,'pm.grade.opt'))===JSON.stringify(oldMarks));
    const ov=await docOverflow(page);
    await s.check(tag+': no page overflow or JavaScript errors',ov.sw<=ov.cw+1&&errors.length===0,{ov,errors});

  } catch(e){await s.check(tag+': no exceptions',false,String(e.stack||e));}
  finally{await ctx.close();}
}
async function offline(s,browser) {
  const assets={'index.html':'text/html','sw.js':'application/javascript','manifest.webmanifest':'application/manifest+json','icon.svg':'image/svg+xml','icon-192.png':'image/png','icon-512.png':'image/png','apple-touch-icon.png':'image/png'};
  const server=http.createServer((req,res)=>{
    const u=new URL(req.url,'http://127.0.0.1'), f=u.pathname==='/synapso/'?'index.html':u.pathname.replace(/^\/synapso\//,'');
    if(!Object.hasOwn(assets,f)){res.writeHead(404);res.end();return;}
    res.writeHead(200,{'Content-Type':assets[f],'Cache-Control':'no-store'});
    fs.createReadStream(path.join(path.dirname(DIST),f)).pipe(res);
  });
  const ctx=await browser.newContext({...IPHONE,serviceWorkers:'allow'});
  await ctx.route(/fonts\.g(oogleapis|static)\.com/,r=>r.abort());
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/synapso/#phone';
  const down=async()=>{if(server.listening)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});};
  let page=await ctx.newPage();s.page=page;
  try {
    await page.goto(url); await phoneUi.ready(page);
    await page.waitForSelector('#plist .offline-info[data-offline-state="ready"]');
    await topic(page,phoneUi,'opt');await step(page,0);await click(page,'dunno');
    await queue(page);await exercise(page,'s:opt:s1');
    const draft='Без сети\nточный черновик';
    await input(page,'reviewAnswer',draft);
    await down(); await page.close();
    page=await ctx.newPage();s.page=page;
    const r=await page.goto(url);await phoneUi.ready(page);
    await queue(page,'reviewBtn');await exercise(page,'s:opt:s1');
    await s.check('cold offline tab opens the same original and restores exact draft',
      r?.fromServiceWorker()&&await loc(page,'reviewAnswer').inputValue()===draft &&
      await loc(page,'reviewKey').textContent()==='');
    await loc(page,'reviewDunno').click();
    await s.check('offline «Не знаю» requeues without rewriting historical grade',
      /Перепроверка записана/.test(await loc(page,'reviewDraftStatus').textContent()) &&
      (await read(page,'pm.grade.opt')).s1==='no' && (await read(page,'pm.back'))['s:opt:s1'].ok===0);
  }catch(e){await s.check('offline: no exceptions',false,String(e.stack||e));}
  finally{await ctx.close();await down();}
}
async function run(){
  const s=new Suite('review');await unit(s);
  const browser=await launch();
  try{
    await practice(s,browser,phoneUi);
    await practice(s,browser,desktopUi);
    if(process.env.SYNAPSO_REVIEW_NEXT)await practice(s,browser,phoneUi,'#next');
    await offline(s,browser);
  }finally{await browser.close();}
  return s.result();
}
module.exports={run};
