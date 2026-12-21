'use strict';
// Local fixtures only: no credentials, writes to remote services, or real learner data.
const {Suite,launch,IPHONE,URL}=require('./lib');
const path=require('path'),fs=require('fs');
const snooze = ms => new Promise(r=>setTimeout(r,ms));
async function run(){
 const s=new Suite('settings'),br=await launch(),shots=process.env.SYN_PREFS_SHOTS;
 if(shots)fs.mkdirSync(shots,{recursive:true});
 try {
 for(const [width,theme] of [[1440,'classic'],[1440,'next'],[390,'next'],[320,'classic'],[320,'next']]){
   const phone=width<500, tag=width+' '+theme, check=(what,ok,detail)=>s.check(tag+' '+what,ok,detail);
   const cx=await br.newContext({...phone?IPHONE:{},viewport:{width,height:phone?800:900},reducedMotion:'reduce'});
   const blocked=[];await cx.route(/^https?:\/\//,r=>{if(!/fonts\.g(oogleapis|static)\.com/.test(r.request().url()) && !r.request().url().startsWith('http://127.0.0.1:'))blocked.push(r.request().url());
     return r.request().url().startsWith('http://127.0.0.1:')?r.continue():r.abort();});
   await cx.addInitScript(()=>{
     const native=window.AudioContext||window.webkitAudioContext;
     window.__aud=[];if(native)window.AudioContext=class extends native{
       constructor(...a){super(...a);this.testMeter=this.createAnalyser();this.testMeter.fftSize=2048;window.__aud.push(this);}
       createGain(){const n=super.createGain();if(this.testMeter&&!this.testMaster){this.testMaster=n;n.connect(this.testMeter);}return n;}
     };
     const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,...a){return /webgl/i.test(t)?null:get.call(this,t,...a);};
   });
   const p=await cx.newPage(),errors=[];s.page=p;p.on('pageerror',e=>errors.push(String(e)));
   const url=process.env.SYN_PREFS_URL||URL,click=sel=>p.locator(sel).click({timeout:3800}),
     visible=sel=>p.locator(sel).isVisible(),read=sel=>p.locator(sel).innerText(),
     waitD=on=>p.locator('#settings').waitFor({state:on?'visible':'hidden',timeout:4500}),
     shut=async()=>{await p.keyboard.press('Escape');await waitD(false);await snooze(100);},
     shot=async n=>{if(shots) await p.screenshot({path:path.join(shots,n+'.png')});};
   try{
    await p.goto(url+'#'+theme);await p.waitForTimeout(500);
    if(!phone){await click('#prefsIntro');await waitD(true);await shut();
      await click('#intro [data-learn="start"]');await click('#learn [data-prefs]');await waitD(true);await shut();
      await check('initial course stays open when settings close',await visible('#learn'));await click('#learnClose');await click('#inStart');}
    const map=phone?'#prefsList':'#prefsMap';await p.locator(map).waitFor();
    await check('visible labelled map entry', (await read(map)).trim()==='Настройки');
    const before=await p.evaluate(()=>Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.startsWith('pm.'))));
    await click(map);await waitD(true);
    await check('opens native modal and starts silent',await p.evaluate(()=>document.querySelector('#settings').matches(':modal')&&document.activeElement.id==='prefsTitle'&&window.__aud.length===0));
    const pos=await p.evaluate(()=>{const d=document.getElementById('settings'),r=d.getBoundingClientRect();return [r.left,r.right,document.documentElement.clientWidth,d.scrollWidth,d.clientWidth,document.querySelector('.prefs-scroll').scrollWidth];});
    await check('dialog fits without sideways scroll',pos[0]>=0&&pos[1]<=width+1&&pos[3]<=pos[4]+1&&pos[5]<=pos[4]+1,pos);
    await p.selectOption('#prefsPreset','archive');await check('choosing preset does not turn audio on',await p.evaluate(()=>window.__aud.length===0&&document.querySelector('#sfxBtn').getAttribute('aria-pressed')==='false'));
    if(shots&&width===1440&&theme==='next') await shot('02-Настройки-звука');
    await click('[data-section=account]');await check('email status truthful, no email/code fields', (await read('#prefs-account')).includes('только в закрытом тесте')&& !(await p.locator('#settings input[type=email], #settings [autocomplete="one-time-code"]').count()));
    if(shots&&width===390)await shot('04-Аккаунт-телефон');
    await click('[data-section=learning]');await check('same original practice and design controls',await p.locator('#prefsLearning #themeBtn,#prefsLearning #strictBtn,#prefsLearning #ackBtn').count()===3);
    await shut();
    await check('escaping map modal returns to exact trigger and not to lesson',await p.evaluate(id=>document.activeElement.id===id&&!document.querySelector('.main').classList.contains('is-topic'),map.slice(1)));
    await check('browsing settings creates no progress change',await p.evaluate(prev=>JSON.stringify(prev)===JSON.stringify(Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.startsWith('pm.')))),before));
    if(shots&&width===1440&&theme==='classic')await shot('01-Карта-настройки');
    if(shots&&width===390)await shot('05-Карта-телефон');
    // Real entry into the intro dialog; open another modal on top, close only that one.
    if(phone){
      await click('#plist [data-learn="start"]');
      await click('#learn [data-prefs]');await waitD(true);await shut();
      await check('Swift с нуля stays on its original dialog',await visible('#learn') && await p.evaluate(()=>document.activeElement.matches('#learn [data-prefs]')));
      await click('#learnClose');
    }
    if(phone){await click('#plist .pl-t[data-i="0"]');}
    else{await p.keyboard.press('Control+k');await p.fill('#palInput','Optional');await click('#palList button[data-i="0"]:not(.gl)');}
    await p.locator('#main.is-topic').waitFor();await p.waitForTimeout(400);
    if(await visible('#skipType'))await click('#skipType');
    for(const tab of ['theory','cheat','tasks','practice']){
      await click('#tab-'+tab);await click('#prefsTopic');await waitD(true);
      await shut();await check(tab+': same topic/tab after Escape',await p.locator('#tab-'+tab).getAttribute('aria-selected')==='true'&&await p.locator('#main').evaluate(el=>el.classList.contains('is-topic')));
    }
    const ans=p.locator('#ans');await ans.fill('let draft = "Свой ответ"');await ans.evaluate(el=>el.setSelectionRange(4,9));
    if(shots&&width===1440&&theme==='next')await shot('03-Optional-настройки');
    if(shots&&width===390)await shot('06-Редактор-телефон');
    const trigger=await visible('#prefsTopic')?'#prefsTopic':'.prefs-ed:visible';
    await click(trigger);await waitD(true);await click('[data-section=account]');
    await p.goBack();await waitD(false);
    await check('Back leaves answer, exact selection, assignment and focus intact',await ans.evaluate(el=>el.value.includes('Свой ответ')&&el.selectionStart===4&&el.selectionEnd===9&&el===document.activeElement)&&await p.locator('#tab-practice').getAttribute('aria-selected')==='true');
    // Test sound in a real browser, not a mock engine. Controls remain configurable with the master off.
    await click((await visible('#prefsTopic'))?'#prefsTopic':'.prefs-ed:visible');await waitD(true);
    await click('#prefsPreview');await p.waitForFunction(()=>window.__aud.length===1 && window.__aud[0].state==='running');
    await check('local preview works while master remains off',await p.locator('#prefsPreview').getAttribute('aria-pressed')==='true' && !(await p.evaluate(()=>localStorage.getItem('pm.sfx'))));
    if(width===1440&&theme==='classic'){
      await p.waitForFunction(()=>document.querySelector('#prefsPreview').getAttribute('aria-pressed')==='false',null,{timeout:12000});
      await check('preview stops at ten seconds',await p.evaluate(()=>window.__aud[0].state==='suspended'));
    }else{await click('#prefsPreview');}
    await click('#sfxBtn');await p.waitForFunction(()=>window.__aud[0].state==='running');
    await p.locator('#volFx').fill('0');await p.locator('#volAmb').fill('0.33');await p.selectOption('#prefsKeys','off');
    await check('ambient and effects persist independently',await p.evaluate(()=>localStorage.getItem('pm.volAmb')==='0.33'&&localStorage.getItem('pm.volFx')==='0'&&localStorage.getItem('pm.keysnd')==='off'&&document.querySelector('#keySnd').textContent.includes('ВЫКЛ')));
    if(width===1440&&theme==='classic'){
      const rms=()=>p.evaluate(()=>{const a=window.__aud[0].testMeter,b=new Float32Array(a.fftSize);a.getFloatTimeDomainData(b);return Math.sqrt(b.reduce((sum,v)=>sum+v*v,0)/b.length);});
      await p.waitForTimeout(380);
      await check('real audio: rain remains audible with effects at zero',(await rms())>.001);
      await p.selectOption('#prefsPreset','off');await shut();await click('#keySnd');await p.waitForTimeout(160);
      await check('real audio: typing including reverb stays muted when effects and background are zero',(await rms())<.0002,await rms());
      await click('#prefsTopic');await waitD(true);await p.locator('#volFx').fill('0.8');await p.selectOption('#prefsKeys','off');
      await shut();await click('#keySnd');await p.waitForTimeout(125);
      await check('real audio: the typing control can sound without ambience',(await rms())>.0005,await rms());
      await click('#prefsTopic');await waitD(true);await p.locator('#volFx').fill('0');await p.selectOption('#prefsPreset','archive');
      // Synthetic page lifecycle event verifies the same low-level suspend path as pagehide.
      await p.evaluate(()=>dispatchEvent(new PageTransitionEvent('pagehide')));await p.waitForFunction(()=>window.__aud[0].state==='suspended');
      await check('pagehide suspends the real audio context',await p.evaluate(()=>window.__aud[0].state==='suspended'));
    }
    await p.reload();await p.waitForTimeout(180);await check('saved settings never autoplay on reload',await p.evaluate(()=>window.__aud.length===0&&localStorage.getItem('syn.soundscape')==='archive'&&localStorage.getItem('pm.volFx')==='0'));
    await check('no third-party requests from settings',blocked.length===0,blocked);
    await check('no JavaScript errors',errors.length===0,errors);
   }catch(e){await s.check(tag+' scenario',false,e.message);if(shots) await shot('FAIL-'+width+'-'+theme);}
   await cx.close();
 }
 }finally{await br.close();}
 return s.result();
}
module.exports={run};
