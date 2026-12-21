'use strict';
// Loopback only. Seed a disposable profile; opening settings must neither
// authenticate nor export a local-only preference as course progress.
const {Suite,launch,IPHONE,ROOT}=require('./lib'),http=require('http'),path=require('path'),fs=require('fs');
async function run(){
 const s=new Suite('settings-offline'),browser=await launch(),allow=new Set(['index.html','sw.js','manifest.webmanifest','apple-touch-icon.png','icon-192.png','icon-512.png','icon.svg']);
 const srv=http.createServer((req,res)=>{
   const base=new URL(req.url,'http://127.0.0.1').pathname,name=base==='/'?'index.html':base.slice(1);
   if(!allow.has(name)){res.writeHead(404);res.end();return;}
   res.setHeader('content-type',name.endsWith('.html')?'text/html; charset=utf-8':name.endsWith('.js')?'application/javascript':name.endsWith('.png')?'image/png':name.endsWith('.svg')?'image/svg+xml':'application/manifest+json');
   fs.createReadStream(path.join(ROOT,'dist',name)).pipe(res);
 });
 try{
   await new Promise((ok,no)=>srv.listen(0,'127.0.0.1',ok).once('error',no));const base='http://127.0.0.1:'+srv.address().port+'/';
   const cx=await browser.newContext({...IPHONE,viewport:{width:320,height:680},reducedMotion:'reduce'}),calls=[];
   await cx.route(/^https:\/\//,r=>{if(!/fonts\.g(oogleapis|static)\.com/.test(r.request().url()))calls.push(r.request().url());return r.abort();});
   const page=await cx.newPage();await page.goto(base+'#next');await page.locator('#plist .offline-info[data-offline-state=ready]').waitFor({timeout:20000});
   await page.evaluate(()=>localStorage.setItem('pm.steps.opt',JSON.stringify({s1:'part'})));
   await page.locator('#prefsList').click();await page.selectOption('#prefsPreset','archive');await page.locator('#volAmb').fill('0.39');
   await page.locator('[data-section=account]').click();
   await page.locator('#gistBtn').click();await s.check('the existing GitHub form is visible without a request',await page.locator('#gistToken').isVisible() && (await page.locator('#gistToken').inputValue())==='');await page.locator('#gistBtn').click();
   await page.evaluate(()=>{window.claude={use:async()=>({save:async f=>{window.__testExport=f;}})};});
   await page.locator('#exportBtn').click();const data=await page.evaluate(()=>JSON.parse(window.__testExport.data).data);
   await s.check('existing export retains the synthetic grade',JSON.parse(data['pm.steps.opt']).s1==='part');
   await s.check('audio and local Gist credentials are absent from exported progress',!['syn.soundscape','pm.volAmb','pm.volFx','pm.keysnd','pm.sfx','pm.gist'].some(k=>k in data));
   await page.locator('#prefsClose').click();await page.waitForTimeout(100);
   await cx.setOffline(true);await page.close();const reload=await cx.newPage();await reload.goto(base+'#next');
   await reload.locator('#prefsList').click();
   await s.check('cold offline start opens the same settings',await reload.locator('#settings').isVisible()&&await reload.locator('#prefsPreset').inputValue()==='archive'&&await reload.locator('#volAmb').inputValue()==='0.39');
   await reload.locator('#prefsPreview').click();await s.check('offline preview can be started without a login',await reload.locator('#prefsPreview').getAttribute('aria-pressed')==='true');
   await reload.locator('#prefsClose').click();
   await s.check('closing cancels preview; grade untouched',await reload.evaluate(()=>document.querySelector('#prefsPreview').getAttribute('aria-pressed')==='false'&&JSON.parse(localStorage.getItem('pm.steps.opt')).s1==='part'));
   await s.check('no Gist or auth calls',calls.length===0,calls);
   await cx.close();
 }catch(e){await s.check('loopback lifecycle',false,e.message);}
 finally{await browser.close();srv.closeAllConnections();await new Promise(ok=>srv.close(ok));}
 return s.result();
}
module.exports={run};
