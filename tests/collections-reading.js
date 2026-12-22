'use strict';
const fs=require('node:fs'),path=require('node:path');
const { Suite, launch, openPage, IPHONE, OUT, docOverflow }=require('./lib');
const { IDX, phoneUi, desktopUi }=require('./ui');

const entry='[data-reading-topic=coll]', draft='Мой обычный черновик\nвторая строка';
const seed={'pm.ans.coll.s2':draft,'pm.grade.coll':{s1:'ok'},'pm.steps.coll':{s1:'ok'},'syn.soundscape':'archive'};
const snapshot=page=>page.evaluate(ks=>Object.fromEntries(ks.map(k=>[k,localStorage.getItem(k)])),Object.keys(seed));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

async function openTopic(page, mobile, id){
  if(mobile){
    await phoneUi.toList(page);
    const i=IDX[id].i, row=page.locator('#plist .pl-t[data-i="'+i+'"]');
    const head=page.locator('#plist .pl-br').filter({has:page.locator('.pl-t[data-i="'+i+'"]')}).locator('.pl-bh');
    if(await head.getAttribute('aria-expanded')!=='true')await head.tap();
    await row.tap();
    const fog=page.locator('#plist .pl-t[data-i="'+i+'"] ~ .pl-ask .pl-any');
    if(await fog.isVisible())await fog.tap();
  } else await desktopUi.open(page,id);
  await page.waitForSelector('#pane-theory:not([hidden])');
  if(await page.locator('#rootsSkip').isVisible())await page.locator('#rootsSkip').click();
}
const goPractice=async p=>{await p.locator('#tab-practice').click();await p.locator('#ans').waitFor();};
async function reveal(drawer){
  await drawer.locator(':scope > summary').click();
  await drawer.locator('h3').first().waitFor();
}
async function shot(page,tag,kind,loc){
  if(!process.env.SYNAPSO_COLLECTIONS_SHOTS)return;
  fs.mkdirSync(OUT,{recursive:true});
  if(loc) await loc.evaluate(e=>e.scrollIntoView({block:'start'}));
  await page.screenshot({path:path.join(OUT,'collections-'+tag+'-'+kind+'.png')});
}
async function browserCases(s,b,tag,ctxOptions,hash,mobile){
  const {ctx,page,errors}=await openPage(b,s,{...ctxOptions,reducedMotion:'reduce'},hash,{noGL:true});
  page.setDefaultTimeout(7500);
  const c=(n,ok,more)=>s.check(tag+': '+n,ok,more);
  try{
    await page.evaluate(value=>Object.entries(value).forEach(([k,v])=>localStorage.setItem(k,JSON.stringify(v))),seed);
    const original=await snapshot(page);
    await (mobile?phoneUi:desktopUi).ready(page);
    await openTopic(page,mobile,'coll');
    const d=page.locator('#pane-theory '+entry), summary=d.locator(':scope > summary');
    const title=page.locator('.mission .m-k');
    const nav=mobile?await page.locator('#epN').textContent():await page.locator('#pane-theory .tb.locked').count();
    await c('one collapsed entry in the existing mission, no chapter or answer mounted',
      await d.count()===1 && await title.textContent()==='ОПЕРАЦИЯ 02 · СТАТЬИ НА ВЕЧЕР' &&
      await summary.isVisible() && (await summary.boundingBox()).height>=44 &&
      !(await d.evaluate(e=>e.open)) && !(await d.locator('.reading-section,.reading-answer').count()));
    if(tag==='phone-390-next'||tag==='desk-classic')await shot(page,tag,'entry',summary);
    if(mobile)await reveal(d);
    else {await summary.focus();await page.keyboard.press('Enter');await d.locator('h3').first().waitFor();}
    const levels=d.locator('.reading-body > details[data-reading-level="2"]');
    await c('three levels, separate transfer and sources, no existing navigation advancement',
      await levels.count()===5 && (await levels.locator(':scope > summary').allTextContents()).slice(0,3).every((x,i)=>x.startsWith('Уровень '+(i+1))) &&
      await levels.evaluateAll(xs=>xs.every(x=>!x.open)) &&
      nav===(mobile?await page.locator('#epN').textContent():await page.locator('#pane-theory .tb.locked').count()));
    const main=levels.first();
    await main.locator(':scope > summary').click();
    const sub=main.locator(':scope > .reading-section-body > details');
    await c('six sequential approachable sections; main concepts are not a single text wall',
      await sub.count()===6 && (await sub.locator(':scope > summary').allTextContents()).some(t=>t.includes('Array')));
    const byId=['array','dictionary','set'];
    for(let i=0;i<byId.length;i++){
      const section=sub.nth(i+1);
      const lessonTitle=section.locator(':scope > summary');
      await lessonTitle.click();
      const p=section.locator('details').filter({has:page.locator('[data-reading-review='+byId[i]+']')});
      const pTitle=p.locator(':scope > summary'), review=p.locator('[data-reading-review]'), answer=p.locator('.reading-answer');
      await pTitle.click();
      const steps=(await p.locator('ol > li').allTextContents()).map(x=>x.trim());
      await c(byId[i]+' has four escalating short attempts and no visible or mounted key',
        steps.length===4 && steps.every((x,j)=>x.startsWith(['Предскажи','Измени одну строку','Дополни','Напиши сам'][j])) &&
        await review.isVisible() && await review.getAttribute('aria-expanded')==='false' &&
        await answer.textContent()==='' && !await answer.isVisible());
      if((tag==='phone-390-next'||tag==='phone-320-classic')&&i===0)await shot(page,tag,'try',pTitle);
      await review.click();
      await c(byId[i]+' reveals only its own optional worked check after explicit action',
        await review.getAttribute('aria-expanded')==='true' && await answer.isVisible() &&
        await answer.locator('.lcode').count()===1 && await d.locator('.reading-answer:not([hidden])').count()===1);
      await review.click();
      await c(byId[i]+' folding the answer removes it, not just hiding the control',
        await answer.textContent()==='' && await review.getAttribute('aria-expanded')==='false');
      await lessonTitle.click();
    }
    const a=sub.nth(1);
    await a.locator(':scope > summary').click();
    const tab=a.locator('table').filter({hasText:'Заменить на G'});
    const over=await docOverflow(page), width=await d.evaluate(x=>[x.scrollWidth,x.clientWidth]);
    await c('array before-and-after table, real highlighted code, no page/disclosure overflow',
      await tab.isVisible() && await a.locator('.lcode .t-kw').count()>0 &&
      over.sw<=over.cw+1 && width[0]<=width[1]+1,{over,width});
    if(tag==='desk-classic'||tag==='phone-390-next')await shot(page,tag,'visual',tab);
    const final=levels.nth(3);
    await final.locator(':scope > summary').click();
    const transfer=final.locator('details').filter({hasText:'Недавние файлы'});
    await transfer.locator(':scope > summary').click();
    await c('independent file transfer study keeps both original checks closed',
      /Пустая история/.test(await transfer.innerText()) && await transfer.locator('.reading-answer').textContent()==='' &&
      await final.locator('.reading-answer:not([hidden])').count()===0);
    const sources=levels.nth(4);
    await sources.locator(':scope > summary').click();
    const links=await sources.locator('a').evaluateAll(nodes=>nodes.map(a=>[a.href,a.target,a.rel]));
    await c('direct original sources are safely linked, including the Swift method anchor',
      links.length===15 && links.some(([h])=>h.endsWith('/set/contains(_:)')) &&
      links.every(([h,t,r])=>h.startsWith('https://')&&t==='_blank'&&r.includes('noopener')),links.length);
    await d.locator('[data-reading-practice]').last().click();
    await page.locator('#ans').waitFor();
    await c('return uses the existing exercise and restores exact step and multiline draft',
      await page.locator('.rung[data-step="1"]').evaluate(e=>e.classList.contains('on')) &&
      await page.locator('#ans').inputValue()===draft && same(original,await snapshot(page)) &&
      !(await d.locator('.reading-section,.reading-answer').count()));
    await page.evaluate(()=>localStorage.setItem('pm.strict','true'));
    await page.locator('#ans').fill(draft+' ');
    if(mobile)await page.locator('[data-s=done]:visible,[data-k=done]:visible').first().tap();
    await page.locator('#tab-theory').dispatchEvent('click');
    await page.locator('#tab-practice').focus();
    await page.keyboard.press('ArrowLeft');
    await c('without hints, an in-progress answer locks Theory and Cheat, including the new chapter',
      await page.locator('#tab-theory').getAttribute('aria-disabled')==='true' &&
      await page.locator('#tab-cheat').getAttribute('aria-disabled')==='true' &&
      await page.locator('#tab-practice').getAttribute('aria-selected')==='true' &&
      await page.locator('#ans').inputValue()===draft+' ' && !await d.isVisible() && !await page.locator('.reading-answer').count());
    // Re-enter two other numbered topics as a guard against bringing across the rest of draft #45.
    await openTopic(page,mobile,'opt');
    await c('other topics still have no new chapter',!(await page.locator('[data-reading-topic]').count()));
    await openTopic(page,mobile,'coll');
    await c('ordinary theory + original episode navigation still works',await summary.isVisible() && !(await d.evaluate(x=>x.open)));
    if(mobile){
      const dots=page.locator('#epDots button'); await dots.last().click();
      await page.locator('#toDeep').click();
      await c('original ГЛУБЖЕ remains a distinct episode',await page.locator('#ep').getAttribute('class')==='ep bonus'&&
        !(await page.locator('[data-reading-topic]').count()));
    }
    await c('no uncaught browser errors',errors.length===0,errors);
  }catch(e){await c('actual path is complete',false,String(e.stack||e));}
  finally{await ctx.close();}
}
async function run(){
  const s=new Suite('collections-reading'), b=await launch();
  try{
    const shotOnly=process.env.SYNAPSO_COLLECTIONS_SHOTS_ONLY;
    for(const [w,h] of [[320,680],[390,844]]){
      for(const [theme,hash] of [['classic','#phone'],['next','#next']]){
        const tag='phone-'+w+'-'+theme;
        if(!shotOnly||['phone-320-classic','phone-390-next'].includes(tag)){
          await browserCases(s,b,tag,{...IPHONE,viewport:{width:w,height:h}},hash,true);
        }
      }
    }
    await browserCases(s,b,'desk-classic',desktopUi.ctx,'#desktop',false);
    if(!shotOnly)await browserCases(s,b,'desk-next',desktopUi.ctx,'#next',false);
  }finally{await b.close();}
  return s.result();
}
module.exports={run,openTopic,goPractice,reveal,snapshot,entry,draft,seed};
