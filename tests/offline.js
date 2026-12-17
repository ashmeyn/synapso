'use strict';
const fs = require('fs'), http = require('http'), path = require('path'), {createHash}=require('node:crypto');
const { Suite, launch, openPage, IPHONE, DIST } = require('./lib');
const {runInNewContext}=require('node:vm');
// Wait for the app's own database, then inspect only the synthetic fixtures in this browser context.
function hasField({id,value}) {
  return new Promise(resolve => {
    const req=indexedDB.open('synapso-local-study',1);
    req.onupgradeneeded=()=>req.transaction.abort();
    req.onerror=()=>resolve(false);
    req.onsuccess=()=>{
      const db=req.result;
      if(!db.objectStoreNames.contains('fields')) { db.close(); resolve(false); return; }
      const q=db.transaction('fields','readonly').objectStore('fields').get(id);
      q.onsuccess=()=>{ resolve(value===':timestamp:' ? typeof q.result?.value==='number' : q.result?.value===value); db.close(); };
      q.onerror=()=>{db.close();resolve(false);};
    };
  });
}
const MIME = {'index.html':'text/html; charset=utf-8','sw.js':'application/javascript',
  'manifest.webmanifest':'application/manifest+json','icon.svg':'image/svg+xml',
  'icon-192.png':'image/png','icon-512.png':'image/png','apple-touch-icon.png':'image/png'};

const state = (page, selector, name) => page.waitForFunction(
  ({selector,name}) => document.querySelector(selector)?.dataset.offlineState===name,
  {selector,name},{timeout:15000});
const offlineView = mobile => (mobile?'#plist':'#intro')+' .offline-info';

// Chromium may omit fragments in navigation requests. Exercise the actual built fetch
// handler with the URLs WebKit handles, without relying on the emulated browser's URL shape.
async function fragmentRouting(s, worker) {
  const handlers={}, scope='https://fixture.invalid/synapso/', network=[], keys=[];
  runInNewContext(worker,{
    URL, Response,
    self:{registration:{scope},addEventListener:(type,fn)=>{handlers[type]=fn;}},
    caches:{match:async url=>{keys.push(url);return new Response('public shell');}},
    fetch:async request=>{network.push(request.url);throw Error('offline fixture');}
  });
  const dispatch = (url,method='GET',mode='navigate')=>{
    let response;
    handlers.fetch({request:{url,method,mode},respondWith:pending=>{response=pending;}});
    return response;
  };
  for (const suffix of ['#phone','index.html#next']) {
    const wanted=scope+suffix, pending=dispatch(wanted);
    const ok=pending && await (await pending).text()==='public shell';
    await s.check(suffix+' uses the canonical cached app shell and sends the original request online',
      ok && keys.at(-1)===scope+'index.html' && network.at(-1)===wanted);
  }
  for (const [label,target,method,mode] of [
    ['query',scope+'?fixture=not-for-cache#phone'],
    ['non-shell path',scope+'private#phone'],
    ['another origin','https://other.invalid/synapso/#phone'],
    ['POST',scope+'#phone','POST'],
    ['a non-navigation GET',scope+'#phone','GET','cors']
  ]) await s.check(label+' with a fragment is not served as the shell',dispatch(target,method,mode)===undefined);
}

async function run() {
  const s=new Suite('offline'), browser=await launch();
  const sum=text=>createHash('sha256').update(text).digest('hex');
  const currentPage=fs.readFileSync(DIST,'utf8'), currentWorker=fs.readFileSync(path.join(path.dirname(DIST),'sw.js'),'utf8');
  await fragmentRouting(s,currentWorker);
  const build=currentWorker.match(/const build = '([a-f0-9]{20})';/)[1];
  const previousBuild=sum('older test fixture:'+build).slice(0,20);
  const oldPage=currentPage.replace(build,previousBuild);
  const oldFiles={'index.html':oldPage,
    'sw.js':currentWorker.replace(build,previousBuild).replace(sum(currentPage),sum(oldPage))};
  let badManifest=false, manifestGate, holdManifest, manifestRequested=false, unavailable=false, previous=false;
  const server=http.createServer(async (req,res)=>{
    const u=new URL(req.url,'http://127.0.0.1'), under=u.pathname.startsWith('/synapso/');
    const file=under ? u.pathname.slice('/synapso/'.length) || 'index.html' : '';
    if (unavailable && file==='index.html') { res.writeHead(503); res.end('temporary failure'); }
    else if (Object.hasOwn(MIME,file)) {
      res.writeHead(200,{'Content-Type':MIME[file], 'Cache-Control':'no-store'});
      const asset=path.join(path.dirname(DIST),file);
      if (previous && Object.hasOwn(oldFiles,file)) res.end(oldFiles[file]);
      else if (badManifest && file==='manifest.webmanifest') {
        manifestRequested=true;
        if (manifestGate) await manifestGate;
        // A valid but byte-different manifest from another release (the HTML still matches).
        res.end(fs.readFileSync(asset,'utf8')+' ');
      } else fs.createReadStream(asset).pipe(res);
    } else if (u.pathname==='/synapso/test-progress') {
      res.writeHead(200,{'Content-Type':'application/json'}); res.end('{"fixture":"not a static cache entry"}');
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise((ok,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',ok)});
  const url='http://127.0.0.1:'+server.address().port+'/synapso/';
  try {
    for(const mobile of [true,false]){
      const tag=mobile?'phone':'desktop';
      const ctx=await browser.newContext(mobile?IPHONE:{viewport:{width:1440,height:900}});
      await ctx.route(/fonts\.g(oogleapis|static)\.com/, r=>r.abort());
      let page=await ctx.newPage(); s.page=page;
      await page.goto(url);
      await page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:15000});
      await s.check(tag+': page is controlled within the app path',
        (await page.evaluate(async ()=>(await navigator.serviceWorker.ready).scope))===url);
      const view=offlineView(mobile);
      await state(page,view,'ready');
      await s.check(tag+': active build makes the cache-ready status visible',
        await page.isVisible(view+' [role="status"]') &&
        (await page.textContent(view+' [role="status"]'))==='Офлайн-копия готова в этом браузере.');
      const entry=(mobile?'#plist':'#intro')+' [data-learn="start"]';
      await page.click(entry); await page.fill('#learnInput','Начали');
      await page.evaluate(()=>fetch('test-progress').then(r=>r.json()));
      const keys=await page.evaluate(async ()=>{
        const names=await caches.keys();
        const c=await caches.open(names.find(name=>name.startsWith('synapso-shell:')));
        return (await c.keys()).map(x=>new URL(x.url).pathname.split('/').pop()).sort();
      });
      await s.check(tag+': offline cache contains public static files only',
        JSON.stringify(keys)===JSON.stringify(Object.keys(MIME).filter(x=>x!=='sw.js').sort()),keys);
      if (!mobile) {
        unavailable=true;
        try {
          const content=await page.reload();
          await state(page,view,'ready');
          await s.check('HTTP 503 uses the activated offline copy',content?.status()===200 && content.fromServiceWorker());
        } finally { unavailable=false; }
      }
      await ctx.setOffline(true);
      await page.close();
      page=await ctx.newPage(); s.page=page;
      const decorated=url+(mobile?'#phone':'index.html#next');
      const response=await page.goto(decorated);
      await state(page,view,'ready');
      await s.check(tag+': cold launch of the verified version is served by its worker',response?.fromServiceWorker());
      await s.check(tag+': the offline page keeps its address and chosen mode',
        page.url()===decorated && await page.evaluate(mode=>document.documentElement.classList.contains(mode),mobile?'phone':'next'));
      await page.click(entry);
      await s.check(tag+': cold restart offline restores the earlier intro draft',
        (await page.inputValue('#learnInput'))==='Начали');
      await page.fill('#learnInput','Привет'); await page.press('#learnInput','Enter');
      await s.check(tag+': next lesson works and grades locally without a network',
        !await page.isDisabled('#learnMore') &&
        await page.evaluate(()=>!!JSON.parse(localStorage.getItem('pm.learn'))['intro.0']));
      const noCopy=await page.evaluate(()=>fetch('test-progress').then(()=>false,()=>true));
      await s.check(tag+': user data endpoint is not served from the offline cache',noCopy);
      await ctx.close();
    }

    // A real worker install on this origin, with one public file delayed then intentionally mismatched.
    const fault=await browser.newContext(IPHONE);
    await fault.route(/fonts\.g(oogleapis|static)\.com/,r=>r.abort());
    const broken=await fault.newPage(), phoneStatus=offlineView(true); s.page=broken;
    badManifest=true;
    manifestGate=new Promise(resolve=>{holdManifest=resolve;});
    try {
      await broken.goto(url,{waitUntil:'domcontentloaded'});
      await state(broken,phoneStatus,'checking');
      await s.check('initial load never promises offline before the required asset arrives',
        !await broken.evaluate(()=>!!navigator.serviceWorker.controller) && !await broken.isVisible(phoneStatus+' button'));
      holdManifest();
      await state(broken,phoneStatus,'unavailable');
      await s.check('wrong non-HTML asset does not leave a ready cache or an activated worker',
        manifestRequested && await broken.evaluate(async ()=>!navigator.serviceWorker.controller &&
          !(await caches.keys()).some(name=>name.startsWith('synapso-shell:'))) &&
          await broken.isVisible(phoneStatus+' button'));
    } finally { holdManifest(); badManifest=false; manifestGate=undefined; }
    await broken.click(phoneStatus+' button');
    await state(broken,phoneStatus,'ready');
    await s.check('retry can install the correct build after the first install was rejected',
      await broken.evaluate(()=>navigator.serviceWorker.controller?.state==='activated'));
    await broken.click('#plist [data-learn="start"]');
    await broken.fill('#learnInput','черновик при потере кэша');
    await broken.click('#learnClose');
    await broken.evaluate(async ()=>{
      const name=(await caches.keys()).find(k=>k.startsWith('synapso-shell:'));
      await (await caches.open(name)).delete(new URL('icon-192.png',location.href));
    });
    await broken.reload();
    await state(broken,phoneStatus,'unavailable');
    await s.check('missing cache asset revokes readiness even when the correct worker is active',
      await broken.evaluate(()=>navigator.serviceWorker.controller?.state==='activated') && await broken.isVisible(phoneStatus+' button'));
    await broken.click(phoneStatus+' button');
    await state(broken,phoneStatus,'ready');
    await broken.click('#plist [data-learn="start"]');
    await s.check('same-version repair repopulates the cache without touching the learner draft',
      await broken.inputValue('#learnInput')==='черновик при потере кэша');
    await fault.close();

    // A previous release stays active in a second window during a rolling update.
    const update=await browser.newContext(IPHONE), phone=offlineView(true);
    await update.route(/fonts\.g(oogleapis|static)\.com/,r=>r.abort());
    try {
      previous=true;
      const before=await update.newPage(); s.page=before;
      await before.goto(url);
      await state(before,phone,'ready');
      previous=false;
      const newer=await update.newPage(); s.page=newer;
      await newer.goto(url);
      await state(newer,phone,'waiting');
      await s.check('the new build does not claim ready using the older controlling worker',
        await newer.evaluate(async expected=>{
          const registration=await navigator.serviceWorker.getRegistration();
          const keys=await caches.keys();
          return registration?.waiting?.state==='installed' && !!navigator.serviceWorker.controller &&
            expected.every(build=>keys.some(name=>name.endsWith(':'+build)));
        },[previousBuild,build]));
      await before.close(); await newer.close();
      const reopened=await update.newPage(); s.page=reopened;
      await reopened.goto(url);
      await state(reopened,phone,'ready');
      await s.check('when old windows close, the new build reports ready and the outdated copy is retired',
        await reopened.evaluate(async ({build,previousBuild})=>{
          const keys=await caches.keys();
          return keys.some(k=>k.endsWith(':'+build)) && !keys.some(k=>k.endsWith(':'+previousBuild));
        },{build,previousBuild}));
    } finally { previous=false; await update.close(); }

    // First run with existing progress from the old build, not a clean account.
    const ctx=await browser.newContext(IPHONE);
    await ctx.route(/fonts\.g(oogleapis|static)\.com/,r=>r.abort());
    await ctx.addInitScript(()=>{
      if (!localStorage.getItem('test.seeded')) {
        localStorage.setItem('test.seeded','1');
        localStorage.setItem('pm.learn',JSON.stringify({'intro.0':42,'seen.legacy':43}));
        localStorage.setItem('pm.studyDraft',JSON.stringify({'intro.1':'старый черновик'}));
        localStorage.setItem('pm.old.fixture','"нетронутый ключ"');
      }
    });
    let page=await ctx.newPage(); s.page=page;
    await page.goto(url);
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:15000});
    await page.waitForFunction(hasField,{id:'drafts:intro.1',value:'старый черновик'});
    await page.click('#plist [data-learn="start"]');
    await s.check('legacy first step and draft migrate without changing old keys',
      await page.textContent('#learnTitle')==='Дать значению имя' &&
      await page.inputValue('#learnInput')==='старый черновик' &&
      await page.evaluate(()=>localStorage.getItem('pm.learn')==='{"intro.0":42,"seen.legacy":43}' &&
        localStorage.getItem('pm.old.fixture')==='"нетронутый ключ"'));
    await page.click('#learnClose');
    await page.locator('#importFile').setInputFiles({
      name:'legacy-fixture.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({app:'put-k-middle',v:1,data:{'pm.learn':'{"intro.1":777}'}}))
    });
    await page.waitForSelector('#impYes',{state:'attached'});
    await page.evaluate(()=>document.getElementById('impYes').click());
    await page.waitForFunction(hasField,{id:'marks:intro.1',value:777});
    await page.evaluate(()=>document.getElementById('impUndo').click());
    await page.waitForFunction(hasField,{id:'marks:intro.1',value:null});
    await page.reload();
    await page.click('#plist [data-learn="start"]');
    await s.check('undo of a legacy import is durable; the recovery copy does not restore the undone grade',
      await page.textContent('#learnTitle')==='Дать значению имя' &&
      await page.inputValue('#learnInput')==='старый черновик');
    const quota=()=>{
      const set=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v){
        if (this===localStorage && ['pm.learn','pm.studyDraft'].includes(k)) throw new DOMException('fixture','QuotaExceededError');
        return set.call(this,k,v);
      };
    };
    await page.evaluate(quota);
    await ctx.addInitScript(quota);
    await page.fill('#learnInput','7'); await page.press('#learnInput','Enter');
    await page.click('#learnMore');
    await page.fill('#learnInput','новый черновик без localStorage');
    await page.waitForFunction(hasField,{id:'marks:intro.1',value:':timestamp:'});
    await page.waitForFunction(hasField,{id:'drafts:intro.1',value:null});
    await page.waitForFunction(hasField,{id:'drafts:intro.2',value:'новый черновик без localStorage'});
    await s.check('quota error: prior storage is untouched and no false loss banner appears',
      await page.evaluate(()=>localStorage.getItem('pm.studyDraft')==='{"intro.1":"старый черновик"}') && !await page.isVisible('#saveWarn'));
    await ctx.setOffline(true);
    await page.close();
    page=await ctx.newPage(); s.page=page;
    await page.goto(url);
    await page.waitForFunction(()=>/3\/10/.test(document.querySelector('#plist [data-learn="start"]')?.textContent||''));
    await page.click('#plist [data-learn="start"]');
    await s.check('IndexedDB restores a grade and the next draft with a cold offline opening',
      await page.textContent('#learnTitle')==='Понять тип' &&
      await page.inputValue('#learnInput')==='новый черновик без localStorage');
    await page.click('#learn [data-i="1"]');
    await s.check('a cleared draft does not resurrect from stale localStorage', await page.inputValue('#learnInput')==='');
    await ctx.close();

    const available=await browser.newContext(IPHONE);
    await available.addInitScript(()=>{
      Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('fixture','SecurityError')}});
    });
    const fallback=await available.newPage();s.page=fallback;
    await fallback.goto(url);
    await fallback.click('#plist [data-learn="start"]');
    await fallback.fill('#learnInput','работает без IndexedDB');
    await fallback.reload(); await fallback.click('#plist [data-learn="start"]');
    await s.check('localStorage fallback preserves a draft when IndexedDB is blocked',
      await fallback.inputValue('#learnInput')==='работает без IndexedDB');
    await fallback.evaluate(quota);
    await fallback.fill('#learnInput','несохранённая правка');
    await s.check('failure of both stores warns instead of silently claiming success',
      (await fallback.textContent('#saveWarn')).includes('ПРОГРЕСС НЕ СОХРАНЯЕТСЯ.'));
    await available.close();

    const local=await openPage(browser,s,IPHONE,'#phone',{noGL:true});
    await local.ctx.addInitScript(()=>{
      window.testIdbRequests=0;
      Object.defineProperty(window,'indexedDB',{get(){window.testIdbRequests++; throw Error('file fixture');}});
    });
    await local.page.reload();
    await local.page.click('#plist [data-learn="start"]');
    await local.page.fill('#learnInput','обычный скачанный HTML');
    await local.page.reload(); await local.page.click('#plist [data-learn="start"]');
    await s.check('file:// uses the existing local fallback without invoking IndexedDB',
      await local.page.inputValue('#learnInput')==='обычный скачанный HTML' &&
      await local.page.evaluate(()=>window.testIdbRequests===0 && !document.querySelector('.offline-info')) && local.errors.length===0);
    await local.ctx.close();
  } finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
  return s.result();
}
module.exports={run};
