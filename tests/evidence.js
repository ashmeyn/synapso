'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const { Suite, launch, openPage, IPHONE, DIST, OUT, dataFromBuild, docOverflow }=require('./lib');
const { IDX, phoneUi, desktopUi, inTopic, ls }=require('./ui');
const Evidence=require('../engine/evidence'), Assessment=require('../engine/assessment');
const DATA=dataFromBuild(), def=DATA.evidencePilot, {KEY}=Evidence;
const t0=new Date(2026,11,22,10,0).getTime(), H=3600000;
const opt=def.skills.opt.cases, coll=def.skills.coll.cases;

async function unit(s){
  const first=opt[0], spec=Evidence.contract(first);
  const a={out1:'Гость',out2:'',out3:'0',swiftType:'String'};
  const compare=answer=>Assessment.assess(spec,answer);
  await s.check('author fixtures source from two actual first steps, nine distinct cases',
    first.code===DATA.content.opt.steps[0].code && coll[0].code===DATA.content.coll.steps[0].code &&
    new Set(opt.concat(coll,def.oral).map(x=>x.id)).size===9);
  await s.check('exact fields including intentionally empty matches',compare(a).status==='matched');
  await s.check('correct print without type is not the whole result',
    compare({out1:a.out1,out2:a.out2,out3:a.out3}).fields.at(-1).status==='missing');
  await s.check('unanswered field is not an explicit empty print',
    compare({out1:a.out1,out3:a.out3,swiftType:a.swiftType}).fields[1].status==='missing');
  await s.check('«пустая строка», NBSP, extra space, casing and String? do not equal exact fields',
    ['пустая строка','\u00a0',' ','Гость','nil'].every(out2=>compare({...a,out2}).status!=='matched') &&
    ['string','String?','String '].every(swiftType=>compare({...a,swiftType}).status!=='matched'));
  await s.check('extra text in structured contract is not silently discarded',
    compare({...a,unasked:'текст'}).status==='format-difference');
  const op=(model,caseId,kind,at,correct=true)=>Evidence.revise(def,model,caseId,{kind,correct},at);
  let model=op(null,first.id,'prediction',t0);
  await s.check('correct outputs alone are never independent evidence',Evidence.progress(def,'opt',model).count===0);
  model=op(model,first.id,'cause',t0+1);
  model=op(model,first.id,'cause',t0+2,false);
  model=op(model,first.id,'help',t0+3);
  await s.check('same result is sealed once; a key after the answer does not retroactively revoke it',
    Evidence.progress(def,'opt',model).count===1 && model.cases[first.id].cause.correct && model.cases[first.id].help);
  const wrong=op(op(op(null,opt[1].id,'prediction',t0,false),opt[1].id,'prediction',t0+1,true),opt[1].id,'cause',t0+2);
  await s.check('a corrected first error does not become an independent confirmation',!Evidence.proof(wrong.cases[opt[1].id]));
  let aided=op(op(op(model,opt[1].id,'prediction',t0+3),opt[1].id,'help',t0+4),opt[1].id,'cause',t0+5);
  await s.check('help between correct prediction and reason blocks credit for the pair',
    Evidence.progress(def,'opt',aided).count===1 && aided.cases[opt[1].id].cause.condition==='assisted');
  let unknown=op(op(op(aided,opt[2].id,'unknown',t0+6),opt[2].id,'prediction',t0+7),opt[2].id,'cause',t0+8);
  await s.check('unknown conditions neither discredit exact values nor qualify',
    unknown.cases[opt[2].id].prediction.correct && unknown.cases[opt[2].id].cause.condition==='unknown' &&
    Evidence.progress(def,'opt',unknown).count===1);
  model=op(op(model,opt[1].id,'prediction',t0+10),opt[1].id,'cause',t0+11);
  const due=Evidence.progress(def,'opt',model).due;
  await s.check('two different complete independent cases schedule a later third',
    Evidence.progress(def,'opt',model).count===2 && due===t0+11+48*H);
  const full=(ref,at)=>op(op(model,ref,'prediction',at),ref,'cause',at+1);
  await s.check('a third—even if correct—does not confirm retention early',
    !Evidence.progress(def,'opt',full(opt[3].id,due-1)).retained);
  await s.check('only the separate delayed case counts after the observation interval',
    Evidence.progress(def,'opt',full(opt[3].id,due)).retained &&
    !Evidence.progress(def,'opt',full(opt[2].id,due)).retained);
  await s.check('oral clarification and another topic do not inflate Optional evidence',
    Evidence.progress(def,'opt',full(def.oral.id,due)).count===2 &&
    Evidence.progress(def,'coll',full(def.oral.id,due)).count===0);
  model.cases[first.id].raw='must not persist';
  await s.check('state drops arbitrary content, broken timestamps or unexpected schema never earn evidence',
    !JSON.stringify(Evidence.read(def,model)).includes('must not persist') &&
    !Evidence.read(def,{...model,version:2}) &&
    !Evidence.read(def,{...model,cases:{[first.id]:{cause:{correct:true,condition:'independent',at:t0}}}}));
}

const loc=(p,id)=>p.locator('#'+id);
async function enter(page,ui,tid,step=0){
  if(ui===phoneUi) {
    await ui.toList(page);
    const row=page.locator('#plist .pl-t[data-i="'+IDX[tid].i+'"]');
    const host=page.locator('#plist .pl-br').filter({has:page.locator('.pl-t[data-i="'+IDX[tid].i+'"]')}).locator('.pl-bh');
    if(await host.getAttribute('aria-expanded')!=='true') await host.tap();
    await row.tap();
    const fog=page.locator('#plist .pl-t[data-i="'+IDX[tid].i+'"] ~ .pl-ask .pl-any');
    if(await fog.isVisible())await fog.tap();
  } else await ui.open(page,tid);
  await loc(page,'tab-practice').click();
  await loc(page,'ans').waitFor();
  await page.locator('.rung[data-step="'+step+'"]').evaluate(x=>x.click());
  await loc(page,'evidencePractice').waitFor();
}
async function ready(page,ui){
  if(ui===phoneUi) await ui.ready(page);
  else if(await loc(page,'inStart').isVisible()) await ui.ready(page);
}
async function begin(page){
  await loc(page,'evidencePractice').click();
  await loc(page,'evidenceAdvance').waitFor();
}
async function forecast(page,c,{omitType=false,edit={}}={}){
  const fspec=Evidence.contract(c).fields;
  for(const f of fspec){
    if(f.id==='swiftType' && omitType) continue;
    const value=Object.hasOwn(edit,f.id)?edit[f.id]:f.expected;
    if(f.type==='boolean') await loc(page,'evidence-'+f.id).selectOption(String(value));
    else if(value==='') await loc(page,'evidence-'+f.id+'-empty').check();
    else {
      const blank=loc(page,'evidence-'+f.id+'-empty');
      if(await blank.count() && await blank.isChecked()) await blank.uncheck();
      await loc(page,'evidence-'+f.id).fill(String(value));
    }
  }
  await loc(page,'evidenceForm').getByRole('button',{name:'Проверить прогноз'}).click();
}
async function cause(page,c,pick=c.reason.correct){
  await page.locator('#evidenceCause input[value="'+pick+'"]').check();
  await loc(page,'evidenceCauseForm').getByRole('button',{name:'Проверить причину'}).click();
}
const phrase=(p,id)=>loc(p,id).textContent();

async function browserCases(s,browser){
  const {ctx,page,errors}=await openPage(browser,s,desktopUi.ctx,'#desktop',{noGL:true});
  page.setDefaultTimeout(7500);
  try{
    await page.clock.setFixedTime(t0);
    await ready(page,desktopUi); await enter(page,desktopUi,'opt');
    await begin(page);
    await s.check('desktop: explicit optional check, no Yes/No, cause and key closed',
      /имя в профиле/.test(await phrase(page,'learnTitle')) && !await loc(page,'evidenceCause').isVisible() &&
      !await loc(page,'evidenceKeyBox').isVisible() && await page.locator('#learn [data-a]').count()===0);
    await forecast(page,opt[0],{omitType:true});
    await s.check('desktop: journal s1 without the type is incomplete, not incorrect or credited',
      /Тип title.*ещё не попытка/.test(await phrase(page,'evidenceResult')) &&
      !(await ls(page,KEY)).cases[opt[0].id].prediction && !await loc(page,'evidenceCause').isVisible());
    await forecast(page,opt[0]);
    await s.check('desktop: correct lines and type unlock the separate cause; proof still zero',
      await loc(page,'evidenceCause').isVisible() && !Evidence.progress(def,'opt',await ls(page,KEY)).count);
    await cause(page,opt[0]);
    await s.check('desktop: a first clean proof does not rewrite grade, recall or historical scheduling',
      Evidence.progress(def,'opt',await ls(page,KEY)).count===1 &&
      await ls(page,'pm.grade.opt')===null && await ls(page,'pm.recall.opt')===null &&
      await ls(page,'pm.back')===null);
    if(process.env.SYNAPSO_EVIDENCE_SHOTS){
      fs.mkdirSync(OUT,{recursive:true});
      await page.screenshot({path:path.join(OUT,'evidence-desktop-verified.png')});
    }
    await loc(page,'evidenceKey').click();
    await s.check('desktop: review the key after submitting without undoing previous proof',
      await loc(page,'evidenceKeyBox').isVisible() && Evidence.progress(def,'opt',await ls(page,KEY)).count===1);
    await loc(page,'evidenceOther').click(); await forecast(page,opt[1]); await cause(page,opt[1]);
    let model=await ls(page,KEY);
    await s.check('desktop: a new Optional input and explanation add the second proof',
      Evidence.progress(def,'opt',model).count===2 && /Есть два разных/.test(await phrase(page,'evidenceState')) &&
      /Отдельный пример после/.test(await phrase(page,'evidenceState')));
    await loc(page,'evidenceOther').click(); await loc(page,'evidenceOther').click();
    await s.check('desktop: third-after-pause item is not exposed early',!await loc(page,'evidence-'+opt[3].id).count());
    // Modal close and focus must not leave the study surface or hide the pointer under the native dialog.
    await page.keyboard.press('Escape');
    await s.check('desktop: Escape returns to the same practice step without a rating',
      await inTopic(page) && (await page.locator('.rung.on').getAttribute('data-step'))==='0' &&
      !await loc(page,'learn').isVisible() && await loc(page,'evidencePractice').evaluate(x=>document.activeElement===x));
    await page.clock.setFixedTime(t0+49*H);
    await begin(page);
    if(await loc(page,'evidence-'+opt[3].id).isVisible())await loc(page,'evidence-'+opt[3].id).click();
    else{
      if(await phrase(page,'learnTitle')===opt[2].title) await loc(page,'evidenceOther').click();
    }
    await s.check('desktop: a new delayed example is offered after the observed pause',
      await phrase(page,'learnTitle')===opt[3].title);
    await forecast(page,opt[3]); await cause(page,opt[3]);
    model=await ls(page,KEY);
    await s.check('desktop: separate delayed case confirms only this skill',
      Evidence.progress(def,'opt',model).retained && /После паузы/.test(await phrase(page,'evidenceState')) &&
      !JSON.stringify(model).includes('[Черновик]'));
    await loc(page,'evidenceAdvance').click();
    await s.check('desktop: continue works from the pilot without touching the old grade',
      (await page.locator('.rung.on').getAttribute('data-step'))==='1' && await ls(page,'pm.grade.opt')===null);
    const privateExport=await page.evaluate(async key=>{
      const native=URL.createObjectURL, prevent=e=>{ if(e.target instanceof HTMLAnchorElement && e.target.download)e.preventDefault(); };
      let captured; URL.createObjectURL=function(b){ captured=b; return native.call(this,b); };
      document.addEventListener('click',prevent,true);
      try{
        document.getElementById('exportBtn').click();
        const text=await captured.text();
        return !Object.hasOwn(JSON.parse(text).data,key) && !text.includes('opt-brackets-v1');
      } finally {URL.createObjectURL=native;document.removeEventListener('click',prevent,true);}
    },KEY);
    await s.check('desktop: no learner input in pilot/export and no page errors',privateExport && !errors.length,errors);
  }catch(e){await s.check('desktop completes real entry',false,String(e.stack||e));}
  finally{await ctx.close();}
}

async function phoneCases(s,browser,hash){
  const {ctx,page,errors}=await openPage(browser,s,IPHONE,hash,{noGL:true});
  const tag=hash;
  page.setDefaultTimeout(8500);
  const draft='Своя попытка\nс пустой строкой и типом';
  try{
    await page.clock.setFixedTime(t0);
    await page.evaluate(text=>{
      localStorage.setItem('pm.ans.opt.s1',JSON.stringify(text));
      localStorage.setItem('pm.grade.opt',JSON.stringify({s3:'ok'}));
      localStorage.setItem('pm.autocheck','true');
    },draft);
    await ready(page,phoneUi); await enter(page,phoneUi,'opt');
    await s.check(tag+': old draft restored before the new pilot',await loc(page,'ans').inputValue()===draft);
    await begin(page); await forecast(page,opt[0],{edit:{out2:'пустая строка'}});
    await s.check(tag+': a phrase describing the blank is not the printed string',
      await phrase(page,'evidence-out2-status')==='Не совпало.' && !await loc(page,'evidenceCause').isVisible());
    await forecast(page,opt[0]);await cause(page,opt[0]);
    await s.check(tag+': correction does not turn old/unknown conditions and errors into independent proof',
      /Условия первой попытки неизвестны/.test(await phrase(page,'evidenceCauseStatus')) &&
      Evidence.progress(def,'opt',await ls(page,KEY)).count===0 &&
      await ls(page,'pm.ans.opt.s1')===draft);
    await loc(page,'evidenceOther').click();
    await forecast(page,opt[1]);
    await page.keyboard.press('Escape');
    await loc(page,'tab-theory').click(); await loc(page,'tab-practice').click();
    await loc(page,'ans').waitFor(); await begin(page);
    // The first variant with assistance is not offered as a fresh contender; explicitly open it from the choice list.
    for(let i=0;i<3 && await loc(page,'evidenceOther').isVisible() && await phrase(page,'learnTitle')!==opt[1].title;i++){
      await loc(page,'evidenceOther').click();
      if(await loc(page,'evidence-'+opt[1].id).isVisible()){
        await loc(page,'evidence-'+opt[1].id).click(); break;
      }
    }
    await cause(page,opt[1]);
    await s.check(tag+': opening theory during an issued attempt is known help, not silent independent credit',
      (await ls(page,KEY)).cases[opt[1].id].cause.condition==='assisted' &&
      !Evidence.progress(def,'opt',await ls(page,KEY)).count);
    await loc(page,'evidenceAdvance').click();
    await enter(page,phoneUi,'opt',4);
    await loc(page,'ans').fill('String? хранит строку и nil. nil это отсутствие значения.');
    await loc(page,'ans').evaluate(x=>x.blur());
    await loc(page,'showKey').evaluate(x=>x.click());
    await s.check(tag+': journal wording: no lexical «nil это» verdict, exactly one optional clarifier, Continue available',
      !await loc(page,'ack').count() && /Текст своими словами не проверен/.test(await phrase(page,'keyBox')) &&
      await loc(page,'evidenceAfterKey').count()===1 && await loc(page,'evidenceSkipGrade').isVisible());
    await loc(page,'evidenceAfterKey').click(); await forecast(page,def.oral); await cause(page,def.oral);
    await s.check(tag+': the oral example can check one rule but not free text or whole-topic mastery',
      /Остальной текст не проверен/.test(await phrase(page,'evidenceState')) &&
      (await ls(page,'pm.grade.opt')).s3==='ok' && !(await ls(page,'pm.grade.opt')).s5);
    await loc(page,'evidenceAdvance').click();
    await enter(page,phoneUi,'coll'); await begin(page);
    await forecast(page,coll[0],{edit:{out3:true}});
    await s.check(tag+': collections: incorrect membership is shown separately from correct counts',
      await phrase(page,'evidence-out1-status')==='Совпало.' && await phrase(page,'evidence-out3-status')==='Не совпало.');
    await forecast(page,coll[0]);await cause(page,coll[0]);
    await loc(page,'evidenceOther').click(); await forecast(page,coll[1]);await cause(page,coll[1]);
    await loc(page,'evidenceOther').click(); await forecast(page,coll[2]);await cause(page,coll[2]);
    await s.check(tag+': two new collection cases count, not the corrected first or other skills',
      Evidence.progress(def,'coll',await ls(page,KEY)).count===2 &&
      Evidence.progress(def,'opt',await ls(page,KEY)).count===0 && (await ls(page,'pm.grade.opt')).s3==='ok');
    if(process.env.SYNAPSO_EVIDENCE_SHOTS && hash==='#phone'){
      fs.mkdirSync(OUT,{recursive:true});
      await loc(page,'evidenceState').scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(OUT,'evidence-phone-verified.png')});
    }
    await page.setViewportSize({width:320,height:680});
    const over=await docOverflow(page), dp=await loc(page,'learn').evaluate(x=>({w:x.scrollWidth,c:x.clientWidth}));
    await s.check(tag+': narrow modal is usable with no horizontal scrolling or JS errors',
      over.sw<=over.cw+1 && dp.w<=dp.c+1 && !errors.length,{over,dp,errors});
  }catch(e){await s.check(tag+': real practice entry',false,String(e.stack||e));}
  finally{await ctx.close();}
}

async function offline(s,browser){
  const types={'index.html':'text/html','sw.js':'application/javascript','manifest.webmanifest':'application/manifest+json','icon.svg':'image/svg+xml','icon-192.png':'image/png','icon-512.png':'image/png','apple-touch-icon.png':'image/png'};
  const server=http.createServer((req,res)=>{
    const file=new URL(req.url,'http://127.0.0.1').pathname.replace(/^\/synapso\//,'')||'index.html';
    if(!Object.hasOwn(types,file)){res.writeHead(404);res.end();return;}
    res.writeHead(200,{'Content-Type':types[file],'Cache-Control':'no-store'});
    fs.createReadStream(path.join(path.dirname(DIST),file)).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/synapso/#phone';
  const ctx=await browser.newContext({...IPHONE,serviceWorkers:'allow'});
  await ctx.route(/fonts\.g(oogleapis|static)\.com/,r=>r.abort());
  let page=await ctx.newPage();s.page=page;
  const draft='Совершенно мой черновик\nсохраняется побайтно';
  const old={'pm.ans.opt.s1':draft,'pm.grade.opt':{s3:'ok'},'pm.steps.opt':{s3:'ok'},
    'syn.reviewPractice.v1':{drafts:{'s:opt:s1':draft},plans:{}}};
  const get=()=>page.evaluate(keys=>Object.fromEntries(keys.map(k=>[k,JSON.parse(localStorage.getItem(k))])),Object.keys(old));
  try{
    await page.goto(url);await ready(page,phoneUi);
    await page.waitForSelector('#plist .offline-info[data-offline-state="ready"]');
    await page.evaluate(data=>{
      for(const [k,v] of Object.entries(data)) localStorage.setItem(k,JSON.stringify(v));
    },old);
    await enter(page,phoneUi,'coll');await begin(page);
    await forecast(page,coll[0]);await cause(page,coll[0]);
    const before=await ls(page,KEY);
    await ctx.setOffline(true); await page.close();
    page=await ctx.newPage();s.page=page;
    const r=await page.goto(url);await ready(page,phoneUi);await enter(page,phoneUi,'coll');
    await s.check('cold offline navigation restores old drafts and the new local evidence without touching legacy data',
      r?.fromServiceWorker() && JSON.stringify(await get())===JSON.stringify(old) &&
      JSON.stringify(await ls(page,KEY))===JSON.stringify(before) &&
      /Есть один верный/.test(await phrase(page,'evidencePracticeStatus')));
    await begin(page);
    if(await phrase(page,'learnTitle')!==coll[1].title)throw Error('cold browser did not select fresh case');
    await page.evaluate(key=>{
      const native=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v){if(k===key)throw new DOMException('test only','QuotaExceededError');return native.call(this,k,v);};
    },KEY);
    await forecast(page,coll[1]);await cause(page,coll[1]);
    await s.check('write denial leaves the UI usable, does not claim saved evidence, and preserves both sorts of old drafts',
      /Не удалось записать/.test(await phrase(page,'evidenceState')) && await loc(page,'evidenceAdvance').isEnabled() &&
      !Evidence.progress(def,'coll',await ls(page,KEY)).due && JSON.stringify(await get())===JSON.stringify(old));
    await loc(page,'evidenceAdvance').click();
    await s.check('continue does not depend on network, writable evidence storage or self-rating',
      (await page.locator('.rung.on').getAttribute('data-step'))==='1');
  }catch(e){await s.check('offline: real app flow',false,String(e.stack||e));}
  finally{await ctx.close();await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});}
}

async function run(){
  const s=new Suite('evidence');
  await unit(s);
  const browser=await launch();
  try{
    await browserCases(s,browser);
    await phoneCases(s,browser,'#phone');
    await phoneCases(s,browser,'#next');
    await offline(s,browser);
  }finally{await browser.close();}
  return s.result();
}
module.exports={run};
