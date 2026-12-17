'use strict';
const fs = require('fs'), http = require('http'), path = require('path');
const { Suite, launch, openPage, IPHONE, DIST } = require('./lib');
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

async function run() {
  const s=new Suite('offline'), browser=await launch();
  const server=http.createServer((req,res)=>{
    const u=new URL(req.url,'http://127.0.0.1'), under=u.pathname.startsWith('/synapso/');
    const file=under ? u.pathname.slice('/synapso/'.length) || 'index.html' : '';
    if (Object.hasOwn(MIME,file)) {
      res.writeHead(200,{'Content-Type':MIME[file]});
      fs.createReadStream(path.join(path.dirname(DIST),file)).pipe(res);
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
      await ctx.setOffline(true);
      await page.close();
      page=await ctx.newPage(); s.page=page;
      await page.goto(url);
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
      await local.page.evaluate(()=>window.testIdbRequests===0) && local.errors.length===0);
    await local.ctx.close();
  } finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
  return s.result();
}
module.exports={run};
