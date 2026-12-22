'use strict';
const fs=require('node:fs'),path=require('node:path');
const { Suite, launch, openPage, IPHONE, OUT, docOverflow }=require('./lib');
const { IDX, phoneUi, desktopUi }=require('./ui');

const entry='[data-reading-topic=coll]', draft='Мой обычный черновик\nвторая строка';
const seed={'pm.ans.coll.s2':draft,'pm.grade.coll':{s1:'ok'},'pm.steps.coll':{s1:'ok'},'pm.seen.coll':{s1:true},
  'syn.soundscape':'archive','pm.volAmb':0.43,'syn.cursor':'native'};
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
const tap=(loc,phone)=>phone?loc.tap():loc.click();
async function shot(page,tag,kind){
  if(!process.env.SYNAPSO_COLLECTIONS_SHOTS)return;
  fs.mkdirSync(OUT,{recursive:true});
  await page.screenshot({path:path.join(OUT,'collections-'+tag+'-'+kind+'.png'),animations:'disabled'});
}
const route=page=>page.evaluate(()=>({url:location.href,count:history.length,at:sessionStorage.getItem("syn.at")}));
const lesson=page=>page.evaluate(()=>({
  ep:document.getElementById("epN")?.textContent,
  track:document.getElementById("epTrack")?.scrollLeft,
  mission:document.querySelector("#pane-theory .ep-card.mission")?.scrollTop,
  win:document.getElementById("winBody").scrollTop,
  hidden:document.querySelectorAll("#pane-theory .tb.locked").length
}));
async function jump(page, label, name, mobile){
  const toggle=page.locator('#reader-toc-toggle'), toc=page.locator('#reader-toc');
  const menu=mobile?toc:page.locator('.reader-rail');
  if(mobile)await tap(toggle,true);
  await tap(menu.getByRole('button',{name:label,exact:true}),mobile);
  const target=page.getByRole('heading',{name,exact:true});
  const [head,view]=await Promise.all([target.boundingBox(),page.locator('.reader-scroll').boundingBox()]);
  return {ok:!await toc.isVisible() && head.y>=view.y && head.y<view.y+105 &&
    await target.evaluate(n=>document.activeElement===n),head,view};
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
    const start=page.locator('#pane-theory '+entry), view=page.locator('#collections-reader'), article=view.locator('article');
    const title=page.locator('.mission .m-k');
    const currentRoute=await route(page);
    await c('one 44px entry in the ordinary mission, no reader text or answer mounted',
      await start.count()===1 && await title.textContent()==='ОПЕРАЦИЯ 02 · СТАТЬИ НА ВЕЧЕР' &&
      await start.isVisible() && (await start.boundingBox()).height>=44 &&
      !await view.isVisible() && !(await article.locator('.reader-part,.reading-answer').count()));
    // Scroll the entry into view before recording the position a real reader would leave behind.
    await start.scrollIntoViewIfNeeded();
    const episode=await lesson(page);
    if(mobile)await start.tap();
    else {await start.focus();await page.keyboard.press('Enter');}
    const h1=article.getByRole('heading',{name:'Array, Dictionary и Set',level:1});
    await h1.waitFor();
    await c('opening is a reading surface with the old app inert; not a new lesson, route or progress event',
      await view.isVisible() && await page.locator('.app').evaluate(e=>e.inert) &&
      same(currentRoute,await route(page)) && same(original,await snapshot(page)));
    const major=article.locator(':scope > section[data-reader-rank="2"]'), h2=major.locator(':scope > h2');
    const num=(await h2.allTextContents());
    await c('three levels, separate transfer and sources share one continuous article',
      await major.count()===5 && num.slice(0,3).every((x,i)=>x.startsWith('Уровень '+(i+1))) &&
      await h2.evaluateAll(xs=>xs.every(x=>x.getClientRects().length)) && !(await article.locator('details').count()));
    await c('three direct collection links and a complete outline on the correct device layout',
      await article.locator('.reader-way-start [data-reader-jump]').count()===3 &&
      await view.locator('.reader-rail [data-reader-jump]').count()>=10 && await view.locator('.reader-rail').isVisible()!==mobile &&
      await article.getByRole('button',{name:'К обычной практике'}).count()===1);
    const main=major.first(), sub=main.locator(':scope > section[data-reader-rank="3"]');
    await c('beginner level retains six sequential sections',
      await sub.count()===6 && (await sub.locator(':scope > h3').allTextContents()).some(t=>t.includes('Array')));
    const scroll=page.locator('.reader-scroll'), screen=page.viewportSize();
    const [barBox,screenBox]=await Promise.all([view.locator('.reader-bar').boundingBox(),scroll.boundingBox()]);
    const navBox=await page.locator(mobile?'#reader-toc-toggle':'#reader-next-heading').boundingBox();
    await c('one scroll surface uses the screen, with a 44px back and navigation control',
      screenBox.height>=screen.height-65 && barBox.height<=59 &&
      (await page.locator('#reader-back').boundingBox()).height>=44 &&
      navBox?.height>=44,{barBox,screenBox,screen,navBox});
    if(tag==='phone-390-next'||tag==='desk-classic')await shot(page,tag,'overview');
    await scroll.evaluate(n=>{n.scrollTop=551;});
    const oldY=await scroll.evaluate(n=>n.scrollTop);
    const k=await jump(page,'Dictionary','3. Dictionary: ищем цену по коду',mobile);
    await c('outline jumps to a real heading with focus, no hash, history or route mutation',k.ok && same(currentRoute,await route(page)),k);
    const fromDictionary=await scroll.evaluate(n=>n.scrollTop);
    await tap(view.getByRole('button',{name:'Следующий заголовок',exact:true}),mobile);
    await c('next heading is a real anchor, preserving the previous point of the uninterrupted text',
      await scroll.evaluate(n=>n.scrollTop)>fromDictionary+30 && await view.getByRole('button',{name:'К месту чтения',exact:true}).isVisible());
    await tap(view.getByRole('button',{name:'К месту чтения',exact:true}),mobile);
    await c('two exploratory jumps return exactly to the first point, not just the preceding heading',
      Math.abs(await scroll.evaluate(n=>n.scrollTop)-oldY)<=2 && !await view.getByRole('button',{name:'К месту чтения',exact:true}).isVisible() &&
      same(currentRoute,await route(page)));
    const h=page.getByRole('heading',{name:'3. Dictionary: ищем цену по коду',exact:true});
    await h.focus();await page.keyboard.press('Enter');
    await c('Enter inside the chapter does not advance the old lesson',
      same(episode,await lesson(page)));
    const toggle=page.locator('#reader-toc-toggle'), toc=page.locator('#reader-toc');
    if(mobile){
      await tap(toggle,mobile);
      const phoneContents=await toc.boundingBox();
      await c('mobile contents is a bottom sheet with a 44px close button',
        phoneContents.y>45&&phoneContents.y+phoneContents.height<=screen.height+1&&
        (await toc.getByRole('button',{name:'Закрыть оглавление'}).boundingBox()).height>=44,phoneContents);
      await toc.getByRole('button',{name:'К обычной практике'}).focus();
      await page.keyboard.press('Tab');
      await c('tabbing out of contents closes it before focus goes under the panel',
        !await toc.isVisible() && await scroll.evaluate(e=>document.activeElement===e));
      await tap(toggle,mobile);await page.keyboard.press('Escape');
      await c('Escape closes sheet first and keeps reader open, focus returns to contents toggle',
        !await toc.isVisible() && await view.isVisible() &&
        await toggle.evaluate(e=>document.activeElement===e));
    }else{
      const rail=view.locator('.reader-rail');
      await jump(page,'Dictionary','3. Dictionary: ищем цену по коду',false);
      const active=rail.locator('[aria-current=location]').filter({hasText:'Dictionary'});
      await active.waitFor();
      await c('desktop contents remains alongside the text and follows its current section',
        !await toggle.isVisible()&&await active.isVisible(),await active.textContent());
    }
    const byId=['array','dictionary','set'];
    for(let i=0;i<byId.length;i++){
      const section=sub.nth(i+1);
      const p=section.locator('[data-reader-try]').filter({has:page.locator('[data-reading-review='+byId[i]+']')});
      const review=p.locator('[data-reading-review]'), answer=p.locator('.reading-answer');
      const steps=(await p.locator('ol > li').allTextContents()).map(x=>x.trim());
      await c(byId[i]+' has four continuous escalating attempts and no visible or mounted key',
        steps.length===4 && steps.every((x,j)=>x.startsWith(['Предскажи','Измени одну строку','Дополни','Напиши сам'][j])) &&
        await review.isVisible() && await review.getAttribute('aria-expanded')==='false' &&
        await answer.textContent()==='' && !await answer.isVisible());
      await tap(review,mobile);
      await c(byId[i]+' explicit review reveals just one extra answer, without grading',
        await review.getAttribute('aria-expanded')==='true' && await answer.isVisible() &&
        await answer.locator('.lcode').count()===1 && await article.locator('.reading-answer:not([hidden])').count()===1 &&
        same(original,await snapshot(page)));
      await tap(review,mobile);
      await c(byId[i]+' closing the key unmounts its content',
        await answer.textContent()==='' && await review.getAttribute('aria-expanded')==='false');
    }
    const a=sub.nth(1);
    const realCode=await a.locator('p code').evaluateAll(nodes=>Object.fromEntries(nodes.filter(x=>['history.count','firstIndex(of: "K")','history.indices.contains(index)'].includes(x.textContent)).map(x=>[x.textContent,{
      wrap:getComputedStyle(x).whiteSpace, atoms:x.querySelectorAll('.reader-inline-unit').length, rects:x.getClientRects().length
    }])));
    await c('short Swift property and method stay whole; the long expression has syntax-aware wrap points, unchanged text',
      realCode['history.count']?.wrap==='nowrap'&&realCode['firstIndex(of: "K")']?.wrap==='nowrap'&&
      (realCode['history.indices.contains(index)']?.atoms||0)>1,realCode);
    const tab=a.locator('table').filter({hasText:'Заменить на G'});
    const over=await docOverflow(page), width=await scroll.evaluate(x=>[x.scrollWidth,x.clientWidth]);
    await c('index table, before/after table and highlighted code fit without page-level x overflow',
      await tab.isVisible() && await a.locator('.lcode .t-kw').count()>0 &&
      over.sw<=over.cw+1 && width[0]<=width[1]+1,{over,width});
    const stacks=await article.locator('.lcode,.reading-table').evaluateAll(nodes=>nodes.reduce((acc,x)=>{
      const show=x.scrollWidth>x.clientWidth+2;
      if(show){x.scrollLeft=31;acc[x.matches('.lcode')?'code':'table']+=+(x.scrollLeft>0);x.scrollLeft=0;}
      return acc;
    },{code:0,table:0}));
    if(mobile)await c('very long code scrolls only within its own block; dense table locally at 320px',
      stacks.code>0 && (screen.width!==320 || stacks.table>0) && await page.evaluate(()=>window.scrollX===0),stacks);
    const final=major.nth(3);
    const transfer=final.getByRole('heading',{name:'Самостоятельное задание: «Недавние файлы»',exact:true});
    await c('independent file task and seven questions remain in flow, both answer keys hidden and unmounted',
      await transfer.isVisible() && /Пустая история/.test(await final.innerText()) && await final.locator('.reading-answer').count()===2 &&
      (await final.locator('.reading-answer').allTextContents()).every(x=>!x) &&
      await final.locator('.reading-answer:not([hidden])').count()===0);
    const sources=major.nth(4);
    const links=await sources.locator('a').evaluateAll(nodes=>nodes.map(a=>[a.href,a.target,a.rel]));
    await c('direct original sources stay as the same 15 safe links',
      links.length===15 && links.some(([h])=>h.endsWith('/set/contains(_:)')) &&
      links.every(([h,t,r])=>h.startsWith('https://')&&t==='_blank'&&r.includes('noopener')),links.length);
    if(tag==='phone-430-next'){
      await view.evaluate(v=>{
        v.style.setProperty('--reader-safe-top','54px');v.style.setProperty('--reader-safe-bottom','35px');
        v.style.setProperty('--reader-safe-left','32px');v.style.setProperty('--reader-safe-right','38px');
      });
      await page.setViewportSize({width:430,height:448});
      const safe=await jump(page,'Set','4. Set: храним отметку, а не историю нажатий',true);
      const geometry=await view.evaluate(v=>({h:v.getBoundingClientRect().height,top:v.querySelector('.reader-scroll').getBoundingClientRect().top,
        gutter:getComputedStyle(v.querySelector('article')).paddingLeft,bottom:getComputedStyle(v.querySelector('article')).paddingBottom,
        overflow:v.scrollWidth-v.clientWidth}));
      await c('simulated safe-area and short dynamic viewport keep ToC target and text reachable',
        safe.ok&&Math.abs(geometry.h-448)<1&&geometry.top>=104&&parseFloat(geometry.gutter)>=42&&parseFloat(geometry.bottom)>=67&&geometry.overflow<=1,
        {safe,geometry});
      await shot(page,tag,'short-safe-area');
      await page.setViewportSize(screen);await view.evaluate(n=>n.removeAttribute('style'));
    }
    const footer=article.getByRole('button',{name:'К обычной практике'});
    const goBack=view.locator('.reader-return-position:visible');
    await (await goBack.count()?goBack:footer).focus();await page.keyboard.press('Tab');
    await c('keyboard cycle never leaks to the hidden app behind the reader',
      await page.locator('#reader-back').evaluate(e=>document.activeElement===e));
    await page.keyboard.press('Escape');
    await c('closing returns to the same episode, scroll and entry focus and unloads all reader text',
      !await view.isVisible() && await article.textContent()==='' && !await page.locator('.app').evaluate(e=>e.inert) &&
      await start.evaluate(x=>document.activeElement===x) && same(episode,await lesson(page)));
    if(tag==='phone-390-next'){
      await page.locator('#prefsTopic').tap();
      await page.locator('#prefsTab-account').tap();
      const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#exportBtn').tap()]);
      const data=JSON.parse(fs.readFileSync(await download.path(),'utf8')).data;
      await page.locator('#prefsClose').tap();
      await c('actual progress download contains course progress, but never the private reading bookmark',
        await page.evaluate(()=>!!localStorage.getItem('syn.reader-position.coll.v1')) &&
          Object.hasOwn(data,'pm.grade.coll') && !Object.hasOwn(data,'syn.reader-position.coll.v1'));
    }
    await tap(start,mobile);
    const ix=await jump(page,'Недавние файлы','Самостоятельное задание: «Недавние файлы»',mobile);
    await c('separate task is one direct jump from open contents without opening an answer',ix.ok &&
      !(await article.locator('.reading-answer:not([hidden])').count()),ix);
    await tap(article.getByRole('button',{name:'К обычной практике'}),mobile);
    await page.locator('#ans').waitFor();
    await c('return uses existing practice and restores exact step and multiline draft',
      await page.locator('.rung[data-step="1"]').evaluate(e=>e.classList.contains('on')) &&
      await page.locator('#ans').inputValue()===draft && same(original,await snapshot(page)) &&
      !await view.isVisible() && !(await article.locator('.reader-part,.reading-answer').count()));
    await page.evaluate(()=>localStorage.setItem('pm.strict','true'));
    await page.locator('#ans').fill(draft+' ');
    if(mobile)await page.locator('[data-s=done]:visible,[data-k=done]:visible').first().tap();
    await page.locator('#tab-theory').dispatchEvent('click');
    await page.locator('#tab-practice').focus();await page.keyboard.press('ArrowLeft');
    await start.dispatchEvent('click');
    await c('without hints, an in-progress answer blocks both old tabs, even if the hidden entry receives a click',
      await page.locator('#tab-theory').getAttribute('aria-disabled')==='true' &&
      await page.locator('#tab-cheat').getAttribute('aria-disabled')==='true' &&
      await page.locator('#tab-practice').getAttribute('aria-selected')==='true' &&
      await page.locator('#ans').inputValue()===draft+' ' && !await view.isVisible() && !await article.locator('.reading-answer').count());
    // Re-enter two topics as a guard against bringing across the remainder of draft #45.
    await openTopic(page,mobile,'opt');
    await c('other topics still have no entry to this chapter',!(await page.locator(entry).count()));
    await openTopic(page,mobile,'coll');
    await c('ordinary theory and episode navigation are still separate',await start.isVisible() && !await view.isVisible());
    if(mobile){
      const dots=page.locator('#epDots button');await dots.last().tap();
      await page.locator('#toDeep').tap();
      await c('original ГЛУБЖЕ remains a distinct episode',await page.locator('#ep').getAttribute('class')==='ep bonus'&&
        !(await page.locator(entry).count()));
    }
    await c('no uncaught browser errors',errors.length===0,errors);
  }catch(e){await c('actual path is complete',false,String(e.stack||e));}
  finally{await ctx.close();}
}
async function bookmarkCases(s,b){
  const key='syn.reader-position.coll.v1';
  const {ctx,page,errors}=await openPage(b,s,{...IPHONE,reducedMotion:'reduce'},'#next',{noGL:true,route:true});
  page.setDefaultTimeout(7500);
  const c=(n,ok,more)=>s.check('bookmark: '+n,ok,more);
  const start=page.locator('#pane-theory '+entry);
  const view=page.locator('#collections-reader'), scroll=view.locator('.reader-scroll');
  const reopen=async()=>{
    await page.reload();
    await start.waitFor();
    await c('reload alone never opens the chapter, even with a bookmark',!await view.isVisible());
    await start.tap();
    await view.getByRole('heading',{name:'Array, Dictionary и Set',exact:true,level:1}).waitFor();
  };
  const top=()=>scroll.evaluate(e=>e.scrollTop);
  const last=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)||'null'),key);
  try{
    await page.evaluate(value=>Object.entries(value).forEach(([k,v])=>localStorage.setItem(k,JSON.stringify(v))),seed);
    const ordinary=await snapshot(page);
    await phoneUi.ready(page);await openTopic(page,true,'coll');await start.tap();
    const h=view.getByRole('heading',{name:'Почему первая позиция — ноль',exact:true});
    const firstAt=await h.evaluate(node=>{
      const sc=node.closest('.reader-scroll');
      sc.scrollTop+=node.getBoundingClientRect().top-sc.getBoundingClientRect().top+115;
      return sc.scrollTop;
    });
    await page.waitForFunction(k=>JSON.parse(localStorage.getItem(k)||'null')?.offset>=100,key);
    const before=await last(),headingId=await h.getAttribute('id');
    await c('stores a stable chapter anchor and reading offset, not lesson data',before.anchor===headingId&&before.version===1,before);
    await jump(page,'Dictionary','3. Dictionary: ищем цену по коду',true);
    await page.keyboard.press('Escape');
    await c('closing after a peek without scrolling does not replace the reading bookmark',same(await last(),before));
    await reopen();
    await c('normal entry after reload resumes the same text within two pixels',Math.abs(await top()-firstAt)<=2,
      {got:await top(),firstAt});
    await page.setViewportSize({width:320,height:680});
    await page.waitForFunction(()=>document.querySelector('.reader-scroll').clientWidth===320);
    await h.evaluate(n=>n.getBoundingClientRect().top); // flush the new document layout
    await page.keyboard.press('Escape');
    const narrower=await last();
    await c('narrower width still preserves the semantic heading',narrower.anchor===headingId,narrower);
    await reopen();
    await c('in a narrower viewport, the saved relative offset is applied to the same section',
      await h.evaluate(n=>{const y=n.getBoundingClientRect().top,t=n.closest('.reader-scroll').getBoundingClientRect().top;return y<t-50&&y>t-300;}));
    await jump(page,'Dictionary','3. Dictionary: ищем цену по коду',true);
    const target=await top();
    // A real wheel gesture adopts the new place; the exploratory return control still works.
    await page.mouse.move(225,380);await page.mouse.wheel(0,200);
    await page.waitForFunction(y=>document.querySelector('.reader-scroll').scrollTop>y+100,target);
    await page.waitForFunction((k)=>JSON.parse(localStorage.getItem(k)||'null')?.anchor.includes('dictionary'),key);
    const moved=await last();
    await c('a deliberate scroll may adopt a jumped-to section',moved.top>target+100,moved);
    await view.getByRole('button',{name:'К месту чтения',exact:true}).tap();
    await c('explicit return restores the original anchor even after reading ahead', (await last()).anchor===headingId);
    await page.keyboard.press('Escape');
    await page.evaluate(k=>localStorage.setItem(k,'{"version":1,"anchor":"coll-reader-obsolete","offset":759,"span":3051,"top":65499}'),key);
    await reopen();
    await c('unknown saved anchor safely falls back to the beginning',await top()===0);
    await page.keyboard.press('Escape');
    await ctx.addInitScript(k=>{
      const orig=Storage.prototype.setItem;
      Storage.prototype.setItem=function(name,val){if(name===k)throw new DOMException('QA denied storage','QuotaExceededError');return orig.call(this,name,val);};
    },key);
    await reopen();
    await scroll.evaluate(n=>{n.scrollTop=710;}); await page.keyboard.press('Escape');
    await start.tap();await view.getByRole('heading',{name:'Array, Dictionary и Set',level:1}).waitFor();
    await c('failed writes do not break reading; an in-tab fallback still preserves the point',
      Math.abs(await top()-710)<=2);
    await c('ordinary course progress and preferences remain exact; no browser errors',
      same(ordinary,await snapshot(page))&&errors.length===0,errors);
  }catch(e){await c('actual bookmark path is complete',false,String(e.stack||e));}
  finally{await ctx.close();}
}
async function run(){
  const s=new Suite('collections-reading'), b=await launch();
  try{
    const shotOnly=process.env.SYNAPSO_COLLECTIONS_SHOTS_ONLY;
    for(const [w,h] of [[320,680],[390,844],[430,932]]){
      for(const [theme,hash] of [['classic','#phone'],['next','#next']]){
        const tag='phone-'+w+'-'+theme;
        if(!shotOnly||['phone-320-classic','phone-390-next'].includes(tag)){
          await browserCases(s,b,tag,{...IPHONE,viewport:{width:w,height:h}},hash,true);
        }
      }
    }
    await browserCases(s,b,'desk-classic',desktopUi.ctx,'#desktop',false);
    if(!shotOnly){
      await browserCases(s,b,'desk-next',desktopUi.ctx,'#next',false);
      await bookmarkCases(s,b);
    }
  }finally{await b.close();}
  return s.result();
}
module.exports={run};
