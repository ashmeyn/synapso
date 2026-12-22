'use strict';
// Keeps prior UI, offline and cursor suites unchanged. These checks cover what
// is new: quiet entry targets, actual dialog reticle and local preference.
const {Suite,launch,openPage,IPHONE}=require('./lib');

async function run(){
 const s=new Suite('settings-refine'), br=await launch();
 const check=(name,ok,more)=>s.check(name,ok,more);
 try{
 for(const [w,look] of [[1440,'classic'],[1440,'next'],[390,'classic'],[390,'next'],[320,'classic'],[320,'next']]){
   const phone=w<500, tag=w+' '+look;
   const opts={...phone?IPHONE:{},viewport:{width:w,height:phone?800:900},reducedMotion:'reduce'};
   const {ctx,page,errors}=await openPage(br,s,opts,'#'+look,{noGL:true});
   const l=sel=>page.locator(sel), modal=l('#settings');
   const add=(what,ok,extra)=>check(tag+' '+what,ok,extra);
   try{
    if(!phone)await l('#inStart').click();
    const gear=phone?'#prefsList':'#prefsMap';await l(gear).waitFor();await l(gear).click({trial:true});
    const measured=await l(gear).evaluate(el=>{
      const r=el.getBoundingClientRect(),g=getComputedStyle(el,'::before');
      const overlap=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
      const others=[...document.querySelectorAll('.navlist button,#navMore')].map(e=>e.getBoundingClientRect()).filter(b=>b.height>0);
      return {x:r.x,w:r.width,h:r.height,right:r.right,glyph:parseFloat(g.width),asset:g.maskImage!=='none',
        label:el.getAttribute('aria-label'),title:el.getAttribute('title'),
        pointer:document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest('button')===el,
        separated:!others.some(b=>overlap(r,b)),
        smallLabel:el.querySelector('.prefs-sr').getBoundingClientRect().width<=1,
        besideLearning:el.closest('.pl-top')!==null};
    });
    await add('17px glyph, real 44px target and no nav overlap',measured.w===44&&measured.h===44&&measured.glyph===17&&measured.x>=0&&measured.right<=w+1&&measured.pointer&&measured.asset&&measured.smallLabel&&measured.separated&&!measured.besideLearning,measured);
    await add('icon has a visible-focus target and accessible name',measured.label==='Настройки'&&measured.title==='Настройки');
    if(phone)await l(gear).tap();else await l(gear).click();
    await modal.waitFor();
    await add('one focused modal, with only one visible settings panel',await page.evaluate(()=>document.querySelector('#settings').matches(':modal')&&document.activeElement.id==='prefsTitle'&&document.querySelectorAll('#settings [role=tabpanel]:not([hidden])').length===1));
    await add('published sound choices are unchanged; no experimental tracks',await l('#prefsPreset').evaluate(el=>[...el.options].map(o=>o.value).join(','))==='map,archive,off');
    await l('#prefsTab-sound').focus();await page.keyboard.press('ArrowRight');
    await add('keyboard arrows choose the next section',await l('#prefsTab-learning').getAttribute('aria-selected')==='true'&&await l('#prefs-learning').isVisible());
    await page.keyboard.press('End');
    await add('end selects actual progress section, no email control',await l('#prefsTab-account').getAttribute('aria-selected')==='true'&&await l('#prefs-account').isVisible() && await l('#settings input[type=email]').count()===0);
    if(phone){
      await add('no custom pointer on touch, even when stored as Synapso',await l('#settings .prefs-pointer').count()===0);
      await l('#prefsClose').tap();await modal.waitFor({state:'hidden'});
      const scroll=await l('#plist').evaluate(el=>{el.scrollTop=180;return el.scrollTop;});
      await l(gear).tap();await modal.waitFor();await l('#prefsClose').tap();await modal.waitFor({state:'hidden'});
      await add('closing settings leaves the scrolled mobile map in place',scroll>0&&await l('#plist').evaluate(el=>el.scrollTop)===scroll);
      await l('#plist .pl-t[data-i="0"]').tap();await l('#tab-practice').tap();await l('#ans').fill('Локальный проверочный ответ');
      const edit=l('.prefs-ed:visible');await edit.waitFor();const r=await edit.boundingBox();
      await add('keyboard still exposes the 44px settings target',r.width>=44&&r.height>=44&&r.x+r.width<=w+1,r);
      await edit.tap();await modal.waitFor();await l('#prefsClose').tap();await modal.waitFor({state:'hidden'});
      await add('answer unchanged after closing from the full keyboard',await l('#ans').inputValue()==='Локальный проверочный ответ'&&await l('#tab-practice').getAttribute('aria-selected')==='true');
    }else{
      const mouseTo=async sel=>{const el=l(sel);await el.scrollIntoViewIfNeeded();const r=await el.boundingBox();const x=r.x+r.width/2,y=r.y+r.height/2;await page.mouse.move(x,y);return {x,y};};
      const probe=pos=>page.evaluate(({x,y})=>{
        const d=document.getElementById('settings'), g=d.querySelector('.prefs-pointer'), h=document.elementFromPoint(x,y), cur=document.getElementById('cur');
        return {shown:!g.hidden&&getComputedStyle(g).display!=='none',scoped:g.parentElement===d&&g.getAttribute('aria-hidden')==='true'&&getComputedStyle(g).pointerEvents==='none',
          sheet:d.open&&d.matches(':modal'),native:getComputedStyle(h).cursor,world:getComputedStyle(cur).display!=='none'&&cur.classList.contains('on')};
      },pos);
      await l('#prefsTab-sound').click();
      let pos=await mouseTo('#prefsPreview');await page.waitForTimeout(330);
      let v=await probe(pos);await add('hover holds one branded cursor in top layer over a button',v.shown&&v.scoped&&v.sheet&&v.native==='none'&&!v.world,v);
      pos=await mouseTo('#prefsDescription');v=await probe(pos);await add('readable text retains its native I-beam',!v.shown&&v.native==='text'&&!v.world,v);
      pos=await mouseTo('#prefsPreset');v=await probe(pos);await add('native select can own its system pointer',!v.shown&&v.native!=='none'&&!v.world,v);
      pos=await mouseTo('#volAmb');v=await probe(pos);const original=await l('#volAmb').inputValue();
      await page.mouse.down();await page.mouse.move(pos.x+28,pos.y,{steps:5});await page.mouse.up();
      await add('sliders keep one local reticle and drag changes the value',v.shown&&v.native==='none'&&await l('#volAmb').inputValue()!==original,v);
      await l('#prefsTab-account').click();await l('#gistBtn').click();
      pos=await mouseTo('#gistToken');v=await probe(pos);
      await add('text entry uses the system caret even in the custom mode',!v.shown&&v.native==='text'&&!v.world,v);
      await l('#prefsTab-learning').click();await l('#prefsCursor').selectOption('native');
      pos=await mouseTo('#prefsClose');v=await probe(pos);
      await add('selecting ordinary cursor takes effect while settings remains open',!v.shown&&v.native!=='none'&&!v.world&&await page.evaluate(()=>localStorage.getItem('syn.cursor'))==='native',v);
      await l('#prefsClose').click();await modal.waitFor({state:'hidden'});
      await mouseTo(gear);await add('ordinary cursor applies to the map immediately',await page.evaluate(()=>!document.documentElement.classList.contains('cursor-custom')&&getComputedStyle(document.getElementById('prefsMap')).cursor!=='none'));
      await page.reload();await l('#prefsIntro').click();await l('#prefsTab-learning').click();
      await add('ordinary cursor survives reload',await l('#prefsCursor').inputValue()==='native');
      await l('#prefsCursor').selectOption('synapso');pos=await mouseTo('#prefsClose');v=await probe(pos);
      await add('switch back restores a single modal reticle',v.shown&&v.native==='none'&&!v.world,v);
      await l('#prefsClose').click();await modal.waitFor({state:'hidden'});
      await l('#intro [data-learn=start]').click();await l('#learnV2Output').fill('локальный черновик');
      await l('#learnV2Output').evaluate(el=>el.setSelectionRange(2,7));
      await l('#learn [data-prefs]').click();await modal.waitFor();
      pos=await mouseTo('#prefsClose');v=await probe(pos);
      await add('reticle belongs to settings on top of the introductory lesson',v.shown&&v.scoped&&await l('#learn').isVisible());
      await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});
      const back=await l('#learnV2Output').evaluate(el=>({sel:[el.selectionStart,el.selectionEnd],focus:el===document.activeElement,value:el.value,cursor:getComputedStyle(el).cursor}));
      await add('closing nested settings restores caret, focus, draft and original native editing',!(await modal.isVisible())&&await l('#learn').isVisible()&&back.value==='локальный черновик'&&back.focus&&back.sel.join(',')==='2,7'&&back.cursor==='text',back);
      await l('#learnClose').click();await l('#learn').waitFor({state:'hidden'});
      await l('#inStart').click();await page.keyboard.press('Control+k');await l('#palInput').fill('Optional');
      await l('#palList button[data-i="0"]:not(.gl)').click();await l('#tab-practice').click();
      const ans=l('#ans');
      const type=async()=>{
        await ans.fill('let x = 1');await ans.press('End');await ans.press('ArrowLeft');await ans.press('ArrowRight');
        await page.keyboard.type(' + 2');return ans.inputValue();
      };
      const baseline=await type();await page.keyboard.press('Control+z');
      const nativeUndo=await ans.inputValue(),typed=await type();
      await l('#prefsTopic').click();await modal.waitFor();await l('#prefsClose').click();await modal.waitFor({state:'hidden'});
      await page.keyboard.press('Control+z');
      await add('opening settings preserves the same undo operation as without a modal',typed==='let x = 1 + 2'&&baseline===typed&&nativeUndo!==typed&&await ans.inputValue()===nativeUndo,{withoutModal:nativeUndo,afterModal:await ans.inputValue()});
    }
    await add('no browser errors',errors.length===0,errors);
   }catch(e){await add('scenario completes',false,String(e.message));}
   finally{await ctx.close();}
 }
 }finally{await br.close();}
 return s.result();
}
module.exports={run};
