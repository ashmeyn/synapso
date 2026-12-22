'use strict';
const fs=require('node:fs'),path=require('node:path');
const { Suite, launch, openPage, IPHONE, OUT, dataFromBuild, topicsFromBuild, docOverflow }=require('./lib');
const { IDX, phoneUi, desktopUi, inTopic }=require('./ui');
const Reading=require('../engine/reading');
const DATA=dataFromBuild(), cards=DATA.readingPilot, ids=Object.keys(cards);
const start=topicsFromBuild().slice(0,10).map(x=>x.id);
const draft='Мой обычный черновик\nвторая строка';
const seed={
  'pm.ans.opt.s1':draft, 'pm.grade.opt':{s2:'ok'}, 'pm.steps.opt':{s2:'ok'},
  'pm.learn':{'intro.0':1797875412000}, 'pm.studyDraft':{schema:1,items:{}},
  'syn.skillEvidence.v1':{version:1,cases:{'opt-title-v1':{issued:true}}},
  'syn.reviewPractice.v1':{plans:{},drafts:{'s:opt:s1':'Старый повтор'}}, 'syn.soundscape':'archive'
};
const loc=(p,id)=>p.locator('#'+id);
const block=p=>p.locator('#pane-theory [data-reading-topic]');
const saveable=p=>p.evaluate(ks=>Object.fromEntries(ks.map(k=>[k,localStorage.getItem(k)])),Object.keys(seed));
async function openTopic(page,ui,id) {
  if(ui===phoneUi) {
    await ui.toList(page);
    const i=IDX[id].i, row=page.locator('#plist .pl-t[data-i="'+i+'"]');
    const head=page.locator('#plist .pl-br').filter({has:page.locator('.pl-t[data-i="'+i+'"]')}).locator('.pl-bh');
    if(await head.getAttribute('aria-expanded')!=='true')await head.tap();
    await row.tap();
    const fog=page.locator('#plist .pl-t[data-i="'+i+'"] ~ .pl-ask .pl-any');
    if(await fog.isVisible())await fog.tap();
  } else await ui.open(page,id);
  await page.waitForSelector('#pane-theory:not([hidden])');
  if(await loc(page,'rootsSkip').isVisible())await loc(page,'rootsSkip').click();
}
const goPractice=async p=>{await loc(p,'tab-practice').click();await loc(p,'ans').waitFor();};
async function unit(s) {
  await s.check('the ten numbered topics match the current Karte, apart from the two mini-course inputs',
    JSON.stringify(ids)===JSON.stringify(start) && DATA.start.length===10 && DATA.startV2.lessons.length===10 &&
    Object.keys(DATA.content).length===80 && Reading.html('state',undefined,String,String)==='');
  await s.check('exactly 24 checked primary links, and 1–3 sources for every one of ten cards',
    Object.values(cards).flatMap(x=>x.sources).length===24 && Object.values(cards).every(x=>x.sources.length>=1&&x.sources.length<=3));
  for(const [id,v] of Object.entries(cards)) {
    const teaching=JSON.stringify(DATA.content[id].steps);
    await s.check(id+': worked Swift example deliberately differs from any exact Practice program or key',
      v.code.length>20 && !teaching.includes(JSON.stringify(v.code)) &&
      DATA.content[id].steps.every(item=>item.code!==v.code&&item.key!==v.code));
  }
}
async function browserCases(s,b,ui,hash=ui.hash,device=ui.ctx) {
  const {ctx,page,errors}=await openPage(b,s,device,hash,{noGL:true});
  const tag=ui.name+':'+hash;
  page.setDefaultTimeout(7500);
  try{
    await page.evaluate(value=>Object.entries(value).forEach(([k,v])=>localStorage.setItem(k,JSON.stringify(v))),seed);
    const original=JSON.stringify(await saveable(page));
    if(ui===phoneUi)await ui.ready(page);
    // Inspect the actual V2 intro in the same build, and close it without answering.
    const startEntry=ui===phoneUi?'#plist [data-learn="start"]':'#intro [data-learn="start"]';
    await page.locator(startEntry).click();await loc(page,'learnTitle').waitFor();
    await s.check(tag+': separate Swift intro does not gain a numbered reading block',await page.locator('#learn [data-reading-topic]').count()===0);
    await loc(page,'learnClose').click();
    if(ui===desktopUi)await ui.ready(page);
    for(const [i,id] of ids.entries()) {
      await openTopic(page,ui,id); const d=block(page), summary=d.locator('summary');
      await summary.waitFor();
      const nav=ui===phoneUi?await loc(page,'epN').textContent():await page.locator('#pane-theory .tb.locked').count();
      await s.check(tag+' '+id+': single collapsed disclosure in the first existing mission, not a new episode',
        await d.count()===1 && await d.getAttribute('data-reading-topic')===id &&
        !(await d.evaluate(x=>x.open)) && !await d.locator('.reading-body').isVisible() &&
        (ui!==phoneUi || await loc(page,'epDots').locator('button').count()===DATA.content[id].lesson.base.length+2));
      if(ui===desktopUi) {await summary.focus();await page.keyboard.press('Enter');}
      else await summary.tap();
      const c=cards[id], links=await d.locator('a').evaluateAll(nodes=>nodes.map(a=>[a.getAttribute('href'),a.target,a.rel,a.hreflang]));
      const navNow=ui===phoneUi?await loc(page,'epN').textContent():await page.locator('#pane-theory .tb.locked').count();
      await s.check(tag+' '+id+': visible original example, scoped external citations and intact navigation',
        await d.evaluate(x=>x.open) && await d.locator('.reading-code code').textContent()===c.code &&
        await d.locator('.reading-output code').textContent()===c.output.join('\n') &&
        await d.locator('.reading-body p').first().textContent()==='До. '+c.before &&
        links.length===c.sources.length &&
        links.every(([href,target,rel,language],j)=>href===c.sources[j].url&&target==='_blank'&&
          rel.split(' ').includes('noopener')&&rel.split(' ').includes('noreferrer')&&language==='en') && nav===navNow);
      if(process.env.SYNAPSO_READING_SHOTS && (i===0||i===8) && hash!=='#next'){
        fs.mkdirSync(OUT,{recursive:true});
        await summary.scrollIntoViewIfNeeded();
        await page.screenshot({path:path.join(OUT,'reading-'+ui.name+'-'+id+'.png')});
        if(i===0&&ui===phoneUi){
          await d.locator('.reading-code').evaluate(e=>e.scrollIntoView({block:'start'}));
          await page.screenshot({path:path.join(OUT,'reading-phone-example.png')});
          await d.locator('a').first().scrollIntoViewIfNeeded();
          await page.screenshot({path:path.join(OUT,'reading-phone-sources.png')});
        }
      }
      if(i===0) {
        const over=await docOverflow(page), width=await d.evaluate(x=>[x.scrollWidth,x.clientWidth]);
        await s.check(tag+': disclosure has no horizontal clipping',over.sw<=over.cw+1&&width[0]<=width[1]+1,{over,width});
      }
    }
    await openTopic(page,ui,'state');
    await s.check(tag+': topic #11 and the rest of the map are outside the pilot',!(await block(page).count()));
    await openTopic(page,ui,'opt');
    await page.evaluate(()=>localStorage.setItem('pm.strict','true'));
    await goPractice(page);
    await page.locator('.rung[data-step="0"]').evaluate(x=>x.click());
    await loc(page,'tab-theory').evaluate(x=>x.click());
    await s.check(tag+': strict Practice with an existing draft cannot open Theory or any of its links',
      await loc(page,'tab-theory').getAttribute('aria-disabled')==='true' &&
      await loc(page,'tab-practice').getAttribute('aria-selected')==='true' &&
      !await block(page).isVisible() && !await page.locator('#pane-practice [data-reading-topic]').count() &&
      await loc(page,'ans').inputValue()===draft);
    await page.reload();await ui.ready(page);
    await s.check(tag+': previous progress, answer/evidence and review drafts survive reopening without writes',
      JSON.stringify(await saveable(page))===original,await saveable(page));
    await s.check(tag+': no browser errors',errors.length===0,errors);
  }catch(e){await s.check(tag+': actual path is complete',false,String(e.stack||e));}
  finally{await ctx.close();}
}
async function run(){
  const s=new Suite('reading');await unit(s);
  const b=await launch();
  try{
    await browserCases(s,b,phoneUi);
    await browserCases(s,b,desktopUi);
    await browserCases(s,b,phoneUi,'#next',{...IPHONE,viewport:{width:320,height:680}});
  }finally{await b.close();}
  return s.result();
}
module.exports={run};
