'use strict';
const { webkit } = require('playwright');
const { Suite, launch, openPage, IPHONE } = require('./lib');

async function run(){
  const s=new Suite('cursor'), inWebKit=Boolean(process.env.SYNAPSO_WEBKIT);
  const browser=inWebKit ? await webkit.launch() : await launch();
  const url=process.env.SYNAPSO_CURSOR_URL, opts={noGL:true,url};
  const desktop={viewport:{width:1440,height:900},reducedMotion:'reduce'};
  const settings=cfg=>url?{...cfg,ignoreHTTPSErrors:true}:cfg;
  const styleCursor=(page,sel)=>page.locator(sel).first().evaluate(node=>getComputedStyle(node).cursor);
  const custom=page=>page.evaluate(()=>{
    const cur=document.querySelector('#cur');
    return document.documentElement.classList.contains('cursor-custom') && Boolean(cur?.classList.contains('on')) &&
      getComputedStyle(cur).display!=='none' && getComputedStyle(cur).opacity==='1';
  });
  const hidden=page=>page.evaluate(()=>!document.documentElement.classList.contains('cursor-custom') &&
    !document.querySelector('#cur')?.classList.contains('on'));
  const moved=async(page,sel)=>{
    const item=page.locator(sel).first();
    await item.scrollIntoViewIfNeeded();
    const b=await item.boundingBox();
    if(!b)throw Error('Invisible target: '+sel);
    await page.mouse.move(b.x+b.width/2,b.y+b.height/2);
    return b;
  };
  const active=page=>page.waitForFunction(()=>document.documentElement.classList.contains('cursor-custom'),null,{timeout:3500});
  const inactive=page=>page.waitForFunction(()=>!document.documentElement.classList.contains('cursor-custom'),null,{timeout:3500});
  try{
    for(const theme of ['classic','next']){
      const {ctx,page,errors}=await openPage(browser,s,settings(desktop),'#'+theme,opts);
      try{
        page.setDefaultTimeout(7500);
        const check=(name,value,detail)=>s.check(theme+': '+name,value,detail);
        const entry='#intro [data-learn="start"]';
        await check('native arrow before any mouse tracking',await hidden(page) && (await styleCursor(page,'body'))!=='none');
        await moved(page,entry); await active(page);
        await check('branded pointer appears on desktop controls',await custom(page) && await styleCursor(page,entry)==='none');
        await page.locator(entry).click();await page.locator('#learnTitle').filter({hasText:'Первая строка Swift'}).waitFor();await inactive(page);
        await check('opening the native modal removes the decorative pointer immediately',await hidden(page) &&
          await page.locator('#learn').evaluate(node=>node.matches(':modal')));
        for(const [name,sel,want] of [['heading','#learnTitle','auto'],['close','#learnClose','pointer'],
          ['disclosure','#learn .learn-v2-depth summary','pointer'],['editor','#learnV2Output','text'],['code','#learnBody pre:visible','text']]){
          await moved(page,sel);await inactive(page);
          const got=await styleCursor(page,sel);
          await check('native '+want+' cursor in '+name, got===want && await hidden(page),got);
        }
        await check('window frame, title, editor and action inherit the active site theme',await page.evaluate(theme=>{
          const s=n=>getComputedStyle(document.querySelector(n)), a=s('#learn'), h=s('#learn .win-h'), ref=s('#topic .win-h'),
            title=s('#learnTitle'), t=s('#tTitle'), ed=s('#learnV2Output'), term=s('.pal-in input'), cta=s('#learnV2Form [type=submit]');
          return h.borderBottomColor===ref.borderBottomColor && a.borderColor===ref.borderBottomColor && a.borderRadius==='0px' &&
            title.fontFamily===t.fontFamily && ed.fontFamily===term.fontFamily && cta.color==='rgb(3, 20, 23)' &&
            (theme==='classic' ? cta.clipPath.startsWith('polygon(') : cta.clipPath==='none');
        },theme));
        await page.locator('#learnV2Output').fill('черновик курсора');
        await page.keyboard.press('Escape');await page.locator('#learn').waitFor({state:'hidden'});
        await check('closing with Escape never leaves both pointers hidden',await page.evaluate(()=>{
          const hit=document.elementFromPoint(innerWidth/2,innerHeight/2), cur=document.getElementById('cur');
          return getComputedStyle(hit).cursor!=='none' || (cur.classList.contains('on') && getComputedStyle(cur).display!=='none');
        }));
        await moved(page,entry);await active(page);
        await check('mouse movement restores only the branded pointer',await custom(page) && await styleCursor(page,entry)==='none');
        await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await inactive(page);
        await check('leaving window drops stale pointer and pressed state',await hidden(page) && await styleCursor(page,entry)==='pointer');
        await page.mouse.move(72,78);await moved(page,entry);await active(page);
        await page.locator(entry).dispatchEvent('pointermove',{pointerType:'pen'});await inactive(page);
        await check('pen or touch does not leave a second decorative pointer',await hidden(page) && await styleCursor(page,entry)==='pointer');
        await page.locator(entry).click();await check('cursor changes do not discard a learner draft',await page.inputValue('#learnV2Output')==='черновик курсора');
        await page.locator('#learnClose').click();await page.locator('#learn').waitFor({state:'hidden'});
        await page.locator('#inStart').click();await page.keyboard.press('Control+k');
        await page.locator('#palInput').fill('Optional');await moved(page,'#palInput');await inactive(page);
        await check('search outside the lesson uses its native text cursor',await styleCursor(page,'#palInput')==='text' && await hidden(page));
        await page.locator('#palList button[data-i="0"]:not([data-tab])').click();
        await page.locator('#tab-practice').click();await page.locator('#ans').waitFor({state:'visible'});await moved(page,'#ans');await inactive(page);
        await check('topic editor outside the lesson also uses the native text cursor',await styleCursor(page,'#ans')==='text' && await hidden(page));
        await check('no desktop browser errors',errors.length===0,errors);
      }finally{await ctx.close();}
    }
    const mobile=await openPage(browser,s,settings({...IPHONE,reducedMotion:'reduce'}),'#next',opts);
    try{
      const {page,errors}=mobile;await page.locator('#plist [data-learn="start"]').tap();
      await s.check('phone: NEXT dialog keeps touch targets and has no decorative pointer',await page.evaluate(()=>{
        const panel=document.querySelector('#learn'), close=document.querySelector('#learnClose'), editor=document.querySelector('#learnV2Output');
        const box=panel.getBoundingClientRect();return panel.open && close.getBoundingClientRect().height>=44 &&
          parseFloat(getComputedStyle(editor).fontSize)>=16 && box.left>=0 && box.right<=document.documentElement.clientWidth+1 &&
          !document.querySelector('#cur') && !document.documentElement.classList.contains('cursor-custom');
      }));
      await s.check('phone: no browser errors',errors.length===0,errors);
    }finally{await mobile.ctx.close();}
  }finally{await browser.close();}
  return s.result();
}
module.exports={run};
