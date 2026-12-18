'use strict';
const fs = require('fs'), http = require('http'), https = require('https'), os = require('node:os'), path = require('path');
const { createHash, X509Certificate } = require('node:crypto');
const { chromium, webkit } = require('playwright');
const { Suite, launch, openPage, IPHONE, DIST, OUT, dataFromBuild } = require('./lib');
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

const inWebKit=Boolean(process.env.SYNAPSO_WEBKIT), tlsDir=process.env.SYNAPSO_OFFLINE_TLS_DIR;
const NET_PANEL = mobile => mobile ? '#plist' : '#intro';
const entryButton = mobile => NET_PANEL(mobile)+' [data-learn="start"]';
const state = (page, selector, name) => page.waitForFunction(
  ({selector,name}) => document.querySelector(selector)?.dataset.offlineState===name,
  {selector,name},{timeout:15000});
const offlineView = mobile => NET_PANEL(mobile)+' .offline-info';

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
  const dispatch = (url,method='GET',mode='navigate',headers=new Headers())=>{
    let response;
    handlers.fetch({request:{url,method,mode,headers},respondWith:pending=>{response=pending;}});
    return response;
  };
  for (const suffix of ['#phone','index.html#next']) {
    const wanted=scope+suffix, pending=dispatch(wanted);
    const ok=pending && await (await pending).text()==='public shell';
    await s.check(suffix+' uses the canonical cached app shell and sends the original request online',
      ok && keys.at(-1)===scope+'index.html' && network.at(-1)===wanted);
  }
  for (const [label,target,method,mode,headers] of [
    ['query',scope+'?fixture=not-for-cache#phone'],
    ['non-shell path',scope+'private#phone'],
    ['another origin','https://other.invalid/synapso/#phone'],
    ['POST',scope+'#phone','POST'],
    ['a non-navigation GET',scope+'#phone','GET','cors'],
    ['authorization',scope+'#phone','GET','navigate',new Headers({Authorization:'Bearer fixture-only'})]
  ]) await s.check(label+' with a fragment is not served as the shell',dispatch(target,method,mode,headers)===undefined);
}

async function run() {
  const s=new Suite('offline');
  const cert=tlsDir ? fs.readFileSync(path.join(tlsDir,'test-only.pem')) : null;
  const tls=cert ? {cert,key:fs.readFileSync(path.join(tlsDir,'test-only.key'))} : null;
  // Trust only the synthetic local certificate, never turn off TLS validation for a real site.
  const spki=tls && createHash('sha256').update(new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})).digest('base64');
  const args=spki ? ['--ignore-certificate-errors-spki-list='+spki] : [];
  const browser=inWebKit ? await webkit.launch() :
    (tls ? await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args}) : await launch());
  const contextOptions = cfg => ({...cfg,...(tls&&inWebKit ? {ignoreHTTPSErrors:true} : {})});
  const newContext = opts => browser.newContext(contextOptions(opts));
  const sum=text=>createHash('sha256').update(text).digest('hex');
  const currentPage=fs.readFileSync(DIST,'utf8'), currentWorker=fs.readFileSync(path.join(path.dirname(DIST),'sw.js'),'utf8');
  await fragmentRouting(s,currentWorker);
  const build=currentWorker.match(/const build = '([a-f0-9]{20})';/)[1];
  const previousBuild=sum('older test fixture:'+build).slice(0,20);
  const oldPage=currentPage.replace(build,previousBuild);
  const oldFiles={'index.html':oldPage,
    'sw.js':currentWorker.replace(build,previousBuild).replace(sum(currentPage),sum(oldPage))};
  let badManifest=false, manifestGate, holdManifest, manifestRequested=false, unavailable=false, previous=false;
  const exactPrevious=process.env.SYNAPSO_OFFLINE_PREVIOUS_HTML &&
    fs.readFileSync(process.env.SYNAPSO_OFFLINE_PREVIOUS_HTML);
  let hits=0, serveExactPrevious=false;
  const serve=async (req,res)=>{
    hits++;
    const u=new URL(req.url,'http://127.0.0.1'), under=u.pathname.startsWith('/synapso/');
    const file=under ? u.pathname.slice('/synapso/'.length) || 'index.html' : '';
    if (serveExactPrevious && file==='index.html') {
      res.writeHead(200,{'Content-Type':MIME[file],'Cache-Control':'no-store'}); res.end(exactPrevious);
    } else if (serveExactPrevious && file==='sw.js') { res.writeHead(404); res.end(); }
    else if (unavailable && file==='index.html') { res.writeHead(503); res.end('temporary failure'); }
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
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify({fixture:'not a static cache entry',authorized:req.headers.authorization==='Bearer fixture-only'}));
    } else { res.writeHead(404); res.end(); }
  };
  const server=tls ? https.createServer(tls,serve) : http.createServer(serve);
  const listen = port => new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve();});
  });
  await listen(0);
  const port=server.address().port, url=(tls?'https':'http')+'://127.0.0.1:'+port+'/synapso/';
  async function network(enabled) {
    if (enabled === server.listening) return;
    if (enabled) await listen(port);
    else await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
  }
  try {
    for(const mobile of [true,false]){
      const tag=mobile?'phone':'desktop';
      const ctx=await newContext(mobile?IPHONE:{viewport:{width:1440,height:900}});
      await ctx.route(/fonts\.g(oogleapis|static)\.com/, r=>r.abort());
      await ctx.addInitScript(preferLegacy);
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
      await s.check(tag+': online authorized fixture uses the network, not the public copy',
        (await page.evaluate(()=>fetch('test-progress',{headers:{Authorization:'Bearer fixture-only'}}).then(r=>r.json()))).authorized);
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
      await network(false);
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
      const noCopy=await page.evaluate(()=>fetch('test-progress',{headers:{Authorization:'Bearer fixture-only'}}).then(()=>false,()=>true));
      await s.check(tag+': user data endpoint is not served from the offline cache',noCopy);
      await ctx.close();
      await network(true);
    }

    // A real worker install on this origin, with one public file delayed then intentionally mismatched.
    const fault=await newContext(IPHONE);
    await fault.route(/fonts\.g(oogleapis|static)\.com/,r=>r.abort());
    await fault.addInitScript(preferLegacy);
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
    const update=await newContext(IPHONE), phone=offlineView(true);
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
    const ctx=await newContext(IPHONE);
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
    await page.click(entryButton(true));
    await s.check('pre-v2 progress offers an edition choice instead of becoming v2 credit',
      await page.isVisible('#learnChooseOld') && await page.isVisible('#learnChooseNew'));
    await page.click('#learnChooseOld');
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
      await page.evaluate(()=>JSON.parse(localStorage.getItem('pm.studyDraft'))['intro.1']==='старый черновик') && !await page.isVisible('#saveWarn'));
    await network(false);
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
    await network(true);

    const available=await newContext(IPHONE);
    await available.route(/fonts\.g(oogleapis|static)\.com/,r=>r.abort());
    await available.addInitScript(preferLegacy);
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
    await local.ctx.addInitScript(preferLegacy);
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
    if (exactPrevious) {
      await actualUpgrade(s,{url,newContext,build,expectedHtml:sum(currentPage),phase:before=>{serveExactPrevious=before;}});
    }
    await finaleFaults(s,{newContext,url});
    await coldFinale(s,{url,contextOptions,args,network,hits:()=>hits});
  } finally { await browser.close(); await network(false); }
  return s.result();
}
// These screens specifically exercise the old edition; the primary v2 entry is exercised below.
function preferLegacy() {
  if (!localStorage.getItem('pm.studyDraft')) localStorage.setItem('pm.studyDraft','{"intro.v2.edition":"legacy"}');
}
// Optional local release acceptance: old deployed HTML → candidate on exactly the same origin.
async function actualUpgrade(s,{url,newContext,build,expectedHtml,phase}) {
  const ctx=await newContext(IPHONE), errors=[];
  try {
    await ctx.route(/fonts\.g(oogleapis|static)\.com/,r=>r.abort());
    await ctx.addInitScript(preferLegacy);
    phase(true);
    let page=await ctx.newPage(); s.page=page;
    page.on('pageerror',error=>errors.push(String(error)));
    await page.goto(url+'#phone');
    await page.click(entryButton(true));
    await page.fill('#learnInput',dataFromBuild().start[0].answer);
    await page.press('#learnInput','Enter');
    await page.click('#learnMore');
    const oldDraft='мой прежний черновик до обновления';
    await page.fill('#learnInput',oldDraft);
    const raw=await page.evaluate(()=>({
      mark:localStorage.getItem('pm.learn'), draft:localStorage.getItem('pm.studyDraft'),
      worker:!!navigator.serviceWorker.controller
    }));
    await s.check('exact previous public release writes the old mark and draft through the real UI',
      !raw.worker && !!JSON.parse(raw.mark)['intro.0'] && JSON.parse(raw.draft)['intro.1']===oldDraft);
    await page.close();
    phase(false);
    page=await ctx.newPage(); s.page=page;
    page.on('pageerror',error=>errors.push(String(error)));
    await page.goto(url+'#phone');
    await state(page,offlineView(true),'ready');
    await page.click(entryButton(true));
    const digests=await page.evaluate(async ()=>{
      const names=(await caches.keys()).filter(name=>name.startsWith('synapso-shell:'));
      const response=await caches.match(new URL('index.html',location.href),{cacheName:names[0]});
      return {names,hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await response.arrayBuffer())),
        b=>b.toString(16).padStart(2,'0')).join('')};
    });
    await s.check('same-origin true production upgrade preserves original values and builds the exact offline shell',
      digests.names.length===1 && digests.names[0].endsWith(':'+build) && digests.hash===expectedHtml &&
      await page.inputValue('#learnInput')===oldDraft &&
      await page.evaluate(snapshot=>snapshot.mark===localStorage.getItem('pm.learn') &&
        snapshot.draft===localStorage.getItem('pm.studyDraft'),raw) && !errors.length,errors);
  } finally { phase(false); await ctx.close(); }
}

const finalForm='#learnV2FinalForm', finalDraft='#learnV2FinalDraft', finalStatus='#learnV2FinalStatus';
const newDraft='struct Loan { let reader: String? }\n// решение: ёж,  два пробела\nprint("Готово")\n';
const laterDraft=newDraft+'// дописано офлайн\n';
function finalKeys() {
  const {startV2:course}=dataFromBuild();
  return {
    title:course.finale.title,
    markKey:'intro.v2.'+course.finale.id+'.attempt',
    draftKey:'intro.v2.'+course.finale.id+'.draft',
    reached:Object.fromEntries(course.lessons.map((row,i)=>['intro.v2.'+row.id+'.matched',40+i]))
  };
}
async function seedFinale(ctx,{reached,draftKey},blocked=[],dbFault=null) {
  await ctx.route(/fonts\.g(oogleapis|static)\.com/,r=>r.abort());
  await ctx.addInitScript(({reached,draftKey,blocked,dbFault})=>{
    // New persistent-context windows begin on an opaque about:blank document.
    if (location.hostname!=='127.0.0.1') return;
    if (!localStorage.getItem('test.v2.seeded')) {
      localStorage.setItem('test.v2.seeded','1');
      localStorage.setItem('pm.learn',JSON.stringify({...reached,'intro.0':42}));
      localStorage.setItem('pm.studyDraft',JSON.stringify({'intro.v2.edition':'new','intro.1':'черновик первой редакции',[draftKey]:'предыдущий черновик'}));
    }
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value) {
      if (this===localStorage && blocked.includes(key)) throw new DOMException('synthetic quota','QuotaExceededError');
      return set.call(this,key,value);
    };
    if (dbFault==='unavailable') {
      Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('fixture','SecurityError');}});
    }
  },{reached,draftKey,blocked,dbFault});
}
async function openFinale(page,url,mobile,wantAttempt=false) {
  const response=await page.goto(url);
  await page.click(entryButton(mobile));
  if (wantAttempt) {
    await page.waitForSelector('#learnReviewFinal');
    await page.click('#learnReviewFinal');
  }
  await page.waitForSelector(finalDraft);
  return response;
}
const waitFinal = (page,text) => page.waitForFunction(
  ({sel,text})=>document.querySelector(sel)?.textContent.startsWith(text),{sel:finalStatus,text},{timeout:10000});
const legacyPair = (page,{markKey,draftKey})=>page.evaluate(({markKey,draftKey})=>({
  mark:JSON.parse(localStorage.getItem('pm.learn'))[markKey]||null,
  draft:JSON.parse(localStorage.getItem('pm.studyDraft'))[draftKey]
}),{markKey,draftKey});
const submitFinal = page => page.click(finalForm+' button[type=submit]');
async function shot(page,name) {
  if (!process.env.SYNAPSO_OFFLINE_EVIDENCE) return;
  fs.mkdirSync(OUT,{recursive:true});
  await page.locator(finalStatus).evaluate(status=>status.scrollIntoView({block:'end'}));
  await page.locator('#learn').screenshot({path:path.join(OUT,'offline-finale-'+name+'.png')});
}
async function finaleFaults(s,{newContext,url}) {
  const keys=finalKeys(), failBoth=['pm.learn','pm.studyDraft'];
  for (const [label,blocked,dbFault,expectDraft] of [
    ['both stores unavailable',failBoth,'unavailable',false],
    ['partial: mark fails independently (abort two-row transaction)', ['pm.learn'],'mark',true],
    ['partial: draft fails independently and mark store would work',['pm.studyDraft'],'draft',false],
    ['fallback: IndexedDB unavailable, localStorage pair works',[],'unavailable',true]
  ]) {
    const localOnly=blocked.length===0, ctx=await newContext(IPHONE), errors=[];
    try {
      await seedFinale(ctx,keys,blocked,dbFault);
      const page=await ctx.newPage(); s.page=page;
      page.on('pageerror',error=>errors.push(String(error)));
      await openFinale(page,url+'#phone',true);
      if (dbFault!=='unavailable') {
        await page.evaluate(({dbFault,draftKey,markKey,value})=>{
          const put=IDBObjectStore.prototype.put, id=dbFault==='mark'?'marks:'+markKey:'drafts:'+draftKey;
          IDBObjectStore.prototype.put=function(row,...args) {
            if (row.id===id && (dbFault==='mark' || row.value===value)) {
              const tx=this.transaction;
              if (dbFault==='mark') {
                // Real rollback, but hold the adapter's abort notification until the test checks pending.
                const onAbort=tx.onabort;
                tx.onabort=event=>{
                  window.releaseFixtureAbort=()=>{
                    window.testSaveAborted=true;
                    onAbort.call(tx,event);
                  };
                };
              } else tx.addEventListener('abort',()=>{window.testSaveAborted=true;},{once:true});
              throw new DOMException('synthetic partial save','QuotaExceededError');
            }
            return put.call(this,row,...args);
          };
        },{dbFault,markKey:keys.markKey,draftKey:keys.draftKey,value:newDraft});
      }
      await page.fill(finalDraft,newDraft);
      await submitFinal(page);
      if (dbFault==='mark') {
        await page.waitForFunction(()=>typeof window.releaseFixtureAbort==='function');
        await s.check(label+': final status waits for abort confirmation',
          (await page.textContent(finalStatus)).startsWith('Сохраняем'));
        await page.evaluate(()=>window.releaseFixtureAbort());
      }
      const notice=localOnly?'Попытка сохранена':expectDraft?'Черновик сохранён, но отметку':'Не удалось сохранить черновик';
      await waitFinal(page,notice);
      await s.check(label+': truthful status, draft remains editable, key is distinct',
        await page.inputValue(finalDraft)===newDraft &&
        (await page.textContent(finalStatus)).startsWith(notice) &&
        await page.isVisible('#learnV2FinalKey') && !await page.isDisabled(finalForm+' button[type=submit]'));
      if (dbFault==='mark' || dbFault==='draft') await s.check(label+': failed write aborted the IndexedDB transaction',
        await page.evaluate(()=>window.testSaveAborted===true) &&
        !await page.evaluate(hasField,{id:'marks:'+keys.markKey,value:':timestamp:'}));
      const old=await legacyPair(page,keys);
      await s.check(label+': legacy only claims the attempt if both fields are stored',
        Boolean(old.mark)===localOnly && old.draft===(expectDraft?newDraft:'предыдущий черновик'),old);
      if (!expectDraft && dbFault==='unavailable') await shot(page,'failure');
      await page.close();
      const reopened=await ctx.newPage(); s.page=reopened;
      reopened.on('pageerror',error=>errors.push(String(error)));
      await openFinale(reopened,url+'#phone',true,localOnly);
      await s.check(label+': next visit semantics match the confirmation',
        await reopened.inputValue(finalDraft)===(expectDraft?newDraft:'предыдущий черновик') &&
        await reopened.isVisible('#learnV2FinalKey')===localOnly && !errors.length,errors);
    } finally { await ctx.close(); }
  }
}

async function coldFinale(s,{url,contextOptions,args,network,hits}) {
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'synapso-offline-'));
  const keys=finalKeys(), engine=inWebKit?webkit:chromium, mobile=inWebKit, errors=[];
  const opts=mobile?IPHONE:{viewport:{width:1280,height:940}};
  const decorate=mobile?'#phone':'index.html#next';
  const launch=()=>engine.launchPersistentContext(profile,contextOptions({
    ...opts,...(!inWebKit ? {executablePath:process.env.CHROMIUM_PATH,args} : {})
  }));
  let ctx;
  async function start() {
    ctx=await launch();
    await seedFinale(ctx,keys,['pm.learn','pm.studyDraft']);
    ctx.on('page',page=>page.on('pageerror',error=>errors.push(String(error))));
    return ctx.newPage();
  }
  try {
    let page=await start(); s.page=page;
    await openFinale(page,url+decorate,mobile);
    const view=offlineView(mobile);
    await state(page,view,'ready');
    await page.fill(finalDraft,newDraft);
    await page.waitForFunction(hasField,{id:'drafts:'+keys.draftKey,value:newDraft});
    await page.evaluate(markId=>{
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(row,...args) {
        const request=put.call(this,row,...args);
        if (row.id===markId && !window.testMarkPutSucceeded) {
          this.transaction.addEventListener('complete',()=>{window.testPairCommitted=true;},{once:true});
          request.addEventListener('success',()=>{
            window.testMarkPutSucceeded=true;
            const deadline=Date.now()+10000;
            const waitForTest=()=>{
              if (!window.testReleasePair && Date.now()<deadline) this.get(markId).onsuccess=waitForTest;
            };
            waitForTest();
          },{once:true});
        }
        return request;
      };
    },'marks:'+keys.markKey);
    await submitFinal(page);
    await page.waitForFunction(()=>window.testMarkPutSucceeded);
    await s.check('v2: a successful put is not a committed attempt',
      (await page.textContent(finalStatus)).startsWith('Сохраняем') &&
      await page.isDisabled(finalForm+' button[type=submit]') &&
      await page.inputValue(finalDraft)===newDraft &&
      !await page.evaluate(()=>window.testPairCommitted===true));
    await shot(page,'pending');
    await page.evaluate(()=>{window.testReleasePair=true;});
    await waitFinal(page,'Попытка сохранена');
    await page.waitForFunction(hasField,{id:'marks:'+keys.markKey,value:':timestamp:'});
    await s.check('v2 with localStorage quota: confirm only after IndexedDB committed both values; no claim of grading',
      await page.evaluate(()=>window.testPairCommitted===true) &&
      /не запускался и не оценивался/.test(await page.textContent(finalStatus)) &&
      await page.evaluate(hasField,{id:'drafts:'+keys.draftKey,value:newDraft}) &&
      !await page.isVisible('#saveWarn'));
    const ls=await legacyPair(page,keys);
    await s.check('v2: legacy storage still reads correctly but has not accepted any new value',
      ls.mark===null && ls.draft==='предыдущий черновик',ls);
    await shot(page,'saved');
    await ctx.close(); ctx=null;
    const before=hits();
    await network(false);
    page=await start(); s.page=page;
    const offline=await openFinale(page,url+decorate,mobile,true);
    await state(page,view,'ready');
    await s.check('v2: whole persistent browser closed and restarted offline at original mode URL',
      offline?.fromServiceWorker() && page.url()===url+decorate && hits()===before &&
      await page.evaluate(mode=>window.isSecureContext && !!navigator.serviceWorker.controller &&
        document.documentElement.classList.contains(mode),mobile?'phone':'next'));
    await s.check('v2: exact multi-line solution and attempt mark recovered from IndexedDB with stale readable localStorage',
      await page.inputValue(finalDraft)===newDraft && await page.isVisible('#learnV2FinalKey') &&
      (await page.textContent(finalStatus)).startsWith('Есть своя попытка') && !(await legacyPair(page,keys)).mark);
    await shot(page,'restored');
    await page.fill(finalDraft,laterDraft);
    await page.waitForFunction(hasField,{id:'drafts:'+keys.draftKey,value:laterDraft});
    await s.check('v2: the confidential endpoint does not load through the offline shell',
      await page.evaluate(()=>fetch('test-progress',{headers:{Authorization:'Bearer fixture-only'}}).then(()=>false,()=>true)));
    await network(true);
    await page.close();
    page=await ctx.newPage(); s.page=page;
    await openFinale(page,url+decorate,mobile,true);
    await s.check('v2: coming back online does not overwrite the latest offline draft or the attempt',
      await page.inputValue(finalDraft)===laterDraft && !!await page.evaluate(hasField,{id:'marks:'+keys.markKey,value:':timestamp:'}) &&
      hits()>before && !errors.length,errors);
  } finally {
    await network(true);
    if(ctx) await ctx.close();
    fs.rmSync(profile,{recursive:true,force:true});
  }
}
module.exports={run};
