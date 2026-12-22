'use strict';
// Explicit fixture build: real UI, lock, IndexedDB and SW on loopback; no external mail or provider.
const {Suite,launch,IPHONE,ROOT,DIST,dataFromBuild}=require('./lib');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const A='12345678-1000-4000-8100-000000000001', B='12345678-1000-4000-8100-000000000002';
const mailA='one@synapso.test', mailB='other@synapso.test';
const stanza='let value  = "ёж"\n\n// мой учебный черновик\n';
const finalDraft='#learnV2FinalDraft',finalStatus='#learnV2FinalStatus';
const click=(p,s)=>p.locator(s).click({timeout:8000});
const until=(p,s,pattern)=>p.waitForFunction(({s,pattern})=>new RegExp(pattern).test(document.querySelector(s)?.textContent||''),{s,pattern},{timeout:13000});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(f,ms=12000){for(let i=0;i<ms/50;i++){if(await f())return true;await sleep(50);}return false;}
const fixtureProvider=`const SynAccountProvider={
  create(config){
    if(!config.enabled||location.hostname!=='127.0.0.1')return null;
    const slot='synthetic.account-test'; let owner=sessionStorage.getItem(slot);
    const user=id=>({id,email:id==='${A}'?'${mailA}':'${mailB}'});
    const fail=(k)=>{const e=Error('fixture '+k);e.code=k;return e;};
    const call=async(kind,body,signal)=>{
      if(!owner)throw fail('signed_out');
      const r=await fetch('./__account_fixture/'+kind,{method:body?'POST':'GET',headers:{'x-test-account':owner,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal});
      if(!r.ok)throw fail('unavailable');return r.json();
    };
    return {
      async session(){if(owner&&!navigator.onLine)throw fail('unavailable');return owner?user(owner):null;},
      async request(email){if(![ '${mailA}', '${mailB}' ].includes(email))throw fail('not_allowed');},
      async verify(email,token){if(token!=='012345')throw fail('invalid_otp');owner=email==='${mailA}'?'${A}':'${B}';sessionStorage.setItem(slot,owner);return user(owner);},
      async logout(){owner=null;sessionStorage.removeItem(slot);},
      list({signal}={}){return call('list',null,signal);}, apply(body,{signal}={}){return call('apply',body,signal);}
    };
  }
};`;
function fixture(){
 const html=fs.readFileSync(DIST,'utf8'), dist=path.dirname(DIST);
 const provider=fs.readFileSync(path.join(ROOT,'engine/account-provider.js'),'utf8'), config=fs.readFileSync(path.join(ROOT,'engine/account-config.js'),'utf8');
 if(!html.includes(provider)||!html.includes(config))throw Error('Fixture requires exact built source');
 const enabled=Buffer.from(html.replace(provider,fixtureProvider).replace(config,config.replace('enabled:false','enabled:true')));
 const digest=(data)=>crypto.createHash('sha256').update(data).digest('hex');
 const worker=fs.readFileSync(path.join(dist,'sw.js'),'utf8').replace(digest(html),digest(enabled));
 const own=new Map([[A,new Map()],[B,new Map()]]), receipts=new Map(), messages=[], flags={dropStudy:true};
 const allow=new Set(['index.html','sw.js','manifest.webmanifest','apple-touch-icon.png','icon-192.png','icon-512.png','icon.svg']);
 const server=http.createServer(async(req,res)=>{
   const pathname=new URL(req.url,'http://127.0.0.1').pathname;
   if(pathname.startsWith('/__account_fixture/')){
     const owner=req.headers['x-test-account'], table=own.get(owner);
     if(!table){res.writeHead(401).end();return;}
     res.setHeader('content-type','application/json');res.setHeader('cache-control','no-store');
     if(pathname.endsWith('/list')){messages.push({owner,kind:'list'});res.end(JSON.stringify([...table.values()]));return;}
     const chunks=[];for await(const chunk of req)chunks.push(chunk);
     const body=JSON.parse(Buffer.concat(chunks).toString());
     messages.push({owner,kind:'apply',id:body.id});
     const receipt=owner+':'+body.operation;
     if(receipts.has(receipt)){res.end(JSON.stringify(receipts.get(receipt)));return;}
     const prev=table.get(body.id)||{id:body.id,revision:0,value:null};
     const result=prev.revision!==body.revision?{status:'conflict',revision:prev.revision,value:prev.value}:
       {status:'applied',revision:prev.revision+1,value:body.value};
     if(result.status==='applied')table.set(body.id,{id:body.id,revision:result.revision,value:result.value});
     receipts.set(receipt,result);
     if(flags.dropStudy&&body.id==='study:bundle'&&Object.values(body.value?.drafts??{}).includes(stanza)){
       flags.dropStudy=false;
       res.writeHead(503).end(); // persisted, but the client cannot treat a lost response as success.
     }else res.end(JSON.stringify(result));
     return;
   }
   const name=pathname==='/'?'index.html':pathname.slice(1);
   if(!allow.has(name)){res.writeHead(404).end();return;}
   res.setHeader('content-type',name.endsWith('.html')?'text/html; charset=utf-8':name.endsWith('.js')?'application/javascript':name.endsWith('.png')?'image/png':name.endsWith('.svg')?'image/svg+xml':'application/manifest+json');
   if(name==='index.html'){res.end(enabled);return;}if(name==='sw.js'){res.end(worker);return;}
   fs.createReadStream(path.join(dist,name)).pipe(res);
 });
 return {server,own,messages,flags};
}
async function run(){
 const s=new Suite('account-ui'), browser=await launch(), {server,own,messages}=fixture();
 const course=dataFromBuild().startV2;
 const mark='intro.v2.'+course.finale.id+'.attempt', draft='intro.v2.'+course.finale.id+'.draft';
 const reached=Object.fromEntries(course.lessons.map((row,i)=>['intro.v2.'+row.id+'.matched',40+i]));
 const errors=[], external=[];
 try {
   await new Promise((ok,no)=>server.listen(0,'127.0.0.1',ok).once('error',no));
   const url='http://127.0.0.1:'+server.address().port+'/';
   async function profile(phone,seed=false){
     const cx=await browser.newContext({...phone?IPHONE:{},viewport:{width:phone?320:1350,height:850},reducedMotion:'reduce'});
     cx.on('page',p=>p.on('pageerror',e=>errors.push(String(e))));
     await cx.route(/^https?:\/\//,r=>{
       const u=r.request().url();
       if(u.startsWith(url))return r.continue();
       if(!/fonts\.g(oogleapis|static)\.com/.test(u))external.push(u);
       return r.abort();
     });
     await cx.addInitScript(({prefix,seed,reached,draft})=>{
       if(location.hostname!=='127.0.0.1')return;
       const get=HTMLCanvasElement.prototype.getContext;
       HTMLCanvasElement.prototype.getContext=function(t,...a){return /webgl/i.test(t)?null:get.call(this,t,...a);};
       const set=Storage.prototype.setItem;
       if(seed&&!localStorage.getItem('fixture_seed')){
         set.call(localStorage,'fixture_seed','true');
         set.call(localStorage,'pm.learn',JSON.stringify({'intro.0':42}));
         set.call(localStorage,'pm.steps.opt',JSON.stringify({s2:'part'}));
         set.call(localStorage,'pm.studyDraft',JSON.stringify({'intro.1':'старый гостевой черновик'}));
         set.call(localStorage,prefix+'pm.learn',JSON.stringify(reached));
         set.call(localStorage,prefix+'pm.studyDraft',JSON.stringify({'intro.v2.edition':'new'}));
       }
       if(seed)Storage.prototype.setItem=function(k,v){
         if(this===localStorage&&[prefix+'pm.learn',prefix+'pm.studyDraft'].includes(k))
           throw new DOMException('fixture write refusal','QuotaExceededError');
         return set.call(this,k,v);
       };
     },{prefix:'synapso.account-data.v1:'+A+':',seed,reached,draft});
     return cx;
   }
   let cxA=await profile(true,true), pA=await cxA.newPage(), cxB=await profile(false), pB=await cxB.newPage();
   const open=async(p)=>{
     await p.locator('#learn').waitFor({state:'attached'});
     if(await p.locator('#settings').isVisible()){await click(p,'[data-section=account]');return;}
     const target=await p.evaluate(()=>{
       if(document.querySelector('#learn')?.open)return '#learn [data-prefs]';
       if(document.querySelector('#main')?.classList.contains('is-topic'))return '#prefsTopic';
       if(document.documentElement.classList.contains('phone'))return '#prefsList';
       return document.querySelector('.app.intro-on')?'#prefsIntro':'#prefsMap';
     });
     await click(p,target);
     await click(p,'[data-section=account]');
   };
   async function navigate(p,action){
     const next=p.waitForEvent('framenavigated',{predicate:f=>f===p.mainFrame(),timeout:10000});
     await Promise.all([next,action()]);await p.waitForLoadState('domcontentloaded');
     await p.locator('#learn').waitFor({state:'attached'});
   }
   const close=async p=>{await click(p,'#prefsClose');await p.locator('#settings').waitFor({state:'hidden'});await sleep(120);};
   async function login(p,email,negative=false){
     await open(p);await p.locator('#prefsCloudEmail').fill(email);await click(p,'#prefsCloudMail button');
     await p.locator('#prefsCloudCode').waitFor();
     if(negative){
       await p.locator('#prefsCloudCode').fill('012344');await click(p,'#prefsCloudOtp button');
       await until(p,'#prefsCloudNotice','неверный');
       await s.check('wrong code stays signed out and code field is emptied', !(await p.locator('#prefsCloudCode').inputValue())&&await p.locator('#prefsCloudLogout').count()===0);
     }
     await p.locator('#prefsCloudCode').fill('012345');await navigate(p,()=>click(p,'#prefsCloudOtp button'));
     await open(p);
     await p.locator('#prefsCloudLogout').waitFor();
   }
   async function finale(p,phone){
     if(await p.locator('#settings').isVisible())await close(p);
     if(!await p.locator('#learn').isVisible()){
       const entry=(phone?'#plist':'#intro')+' [data-learn="start"]';
       if(await p.locator('#main.is-topic').count()){
         // The existing route intentionally restores Optional after a reload; its public warm-up links back to the mini-finale.
         await click(p,'#tab-theory');
         await click(p,'#pane-theory [data-study-route]');
       } else if(await p.locator(entry).isVisible())await click(p,entry);
       else {
         await p.goto(url+(new URL(p.url()).pathname==='/'?'index.html':'')+(phone?'#phone':'#next'));
         await p.locator('#learn').waitFor({state:'attached'});
         if(await p.locator('#settings').isVisible())await close(p);
         await click(p,entry);
       }
     }
     if(await p.locator(finalDraft).isVisible())return;
     await click(p,'#learnReviewFinal');
     await p.locator(finalDraft).waitFor();
   }
   async function submit(p,text){
     await p.locator(finalDraft).fill(text);await click(p,'#learnV2FinalForm button[type=submit]');
     await until(p,finalStatus,'Попытка сохранена');
   }
   async function readIDB(p){
     return p.evaluate(async ({owner,mark,draft})=>{
       const db=await new Promise((resolve,reject)=>{
         const q=indexedDB.open('synapso-local-study:account:'+owner,1);
         q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);
       });
       const rows=await new Promise((resolve,reject)=>{
         const q=db.transaction('fields').objectStore('fields').getAll();
         q.onsuccess=()=>resolve(q.result); q.onerror=()=>reject(q.error);
       });
       db.close();return {mark:rows.find(x=>x.id==='marks:'+mark)?.value,draft:rows.find(x=>x.id==='drafts:'+draft)?.value};
     },{owner:A,mark,draft});
   }
   s.page=pA;
   await pA.goto(url+'#phone');await pA.locator('#plist .offline-info[data-offline-state=ready]').waitFor({timeout:15000});
   await open(pA);
   await s.check('guest has no requests and keeps existing local progress',messages.length===0&&await pA.evaluate(()=>JSON.parse(localStorage.getItem('pm.learn'))['intro.0']===42));
   await s.check('320px sign-in fits settings',await pA.locator('.prefs-scroll').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
   await login(pA,mailA,true);
   await s.check('credentials do not implicitly carry progress, closed sync on first login',messages.length===0&&await pA.locator('#prefsCloudEnable').isVisible());
   await click(pA,'#prefsCloudImport');await until(pA,'#prefsCloudImportSummary','скопировать записей: 1');
   await s.check('guest transfer preview skips a conflicting atomic intro bundle and sends nothing',messages.length===0&&/недоступные записи: [1-9]/.test(await pA.locator('#prefsCloudImportSummary').innerText()));
   await navigate(pA,()=>click(pA,'#prefsCloudImportConfirm'));await open(pA);
   await s.check('explicit transfer only populates account copy, original guest stays',messages.length===0&&await pA.evaluate(owner=>localStorage.getItem('pm.steps.opt')===localStorage.getItem('synapso.account-data.v1:'+owner+':pm.steps.opt'),A));
   await click(pA,'#prefsCloudEnable');await until(pA,'#prefsCloudSyncState','Синхронизировано|подтверждено');
   await finale(pA,true);
   await cxA.setOffline(true);
   await submit(pA,stanza);
   const fields=await readIDB(pA);
   await s.check('real finale commits exact two-part IndexedDB-only result',fields.draft===stanza&&!!fields.mark&&await pA.evaluate(({owner,mark,draft})=>{
       const p='synapso.account-data.v1:'+owner+':';
       return !JSON.parse(localStorage.getItem(p+'pm.learn'))[mark]&&!JSON.parse(localStorage.getItem(p+'pm.studyDraft'))[draft];
   },{owner:A,mark,draft}));
   await pA.close();pA=await cxA.newPage();s.page=pA;
   const visit=await pA.goto(url+'#phone');
   await open(pA);
   await s.check('cold offline visit uses the public SW and fails closed to guest without carrying the account into a new tab',visit.fromServiceWorker()&&await pA.locator('#prefsCloudMail').isVisible());
   await s.check('exact mark and multiline draft survive offline close in account IndexedDB',JSON.stringify(await readIDB(pA))===JSON.stringify(fields));
   await cxA.setOffline(false);
   await login(pA,mailA);
   await click(pA,'#prefsCloudSyncNow');
   await s.check('A delivers exact draft+attempt as one atomic cloud row',await poll(()=>own.get(A).get('study:bundle')?.value?.drafts[draft]===stanza)&&own.get(A).get('study:bundle').value.marks[mark]===fields.mark);
   await click(pA,'#prefsCloudSyncNow');
   await until(pA,'#prefsCloudSyncState','Синхронизировано');
   const r1=own.get(A).get('study:bundle').revision;
   await click(pA,'#prefsCloudSyncNow');
   await until(pA,'#prefsCloudSyncState','Синхронизировано');
   await s.check('a lost apply response/retry does not create another revision',own.get(A).get('study:bundle').revision===r1);
   s.page=pB;
   await pB.goto(url+'#next');await login(pB,mailA);
   await click(pB,'#prefsCloudEnable');await pB.locator('#prefsCloudApply').waitFor({timeout:14000});
   await navigate(pB,()=>click(pB,'#prefsCloudApply'));
   await finale(pB,false);
   await s.check('clean B gets exact multiline text, same timestamp, no added grade',await pB.locator(finalDraft).inputValue()===stanza&&(await readIDB(pB)).mark===fields.mark&&await pB.locator(finalStatus).innerText()==='Есть своя попытка. Сайт её не проверял.');
   await finale(pA,true);
   await cxA.setOffline(true);await cxB.setOffline(true);
   const aEdit=stanza+'// версия A\n', bEdit=stanza+'// версия B\n';
   await submit(pA,aEdit);await submit(pB,bEdit);
   await cxA.setOffline(false);await open(pA);await click(pA,'#prefsCloudSyncNow');
   await s.check('first reconnect persists A revision without waiting for B',await poll(()=>own.get(A).get('study:bundle')?.value?.drafts[draft]===aEdit));
   await cxB.setOffline(false);await open(pB);await click(pB,'#prefsCloudSyncNow');
   await pB.locator('#prefsCloudVersions > details summary').first().waitFor({timeout:13000});
   await click(pB,'#prefsCloudVersions > details summary');
   await s.check('simultaneous different drafts display both, and preserve the editor', (await pB.locator('#prefsCloudVersions').innerText()).includes('версия A')&&(await pB.locator('#prefsCloudVersions').innerText()).includes('версия B')&&await pB.locator(finalDraft).inputValue()===bEdit);
   await navigate(pB,()=>pB.getByRole('button',{name:'Открыть облачную версию',exact:true}).click());
   await finale(pB,false);
   await open(pB);
   await s.check('explicit resolution keeps an archive and applies next to, not on top of, a running editor',
     await pB.locator(finalDraft).inputValue()===aEdit&&/Сохранённые варианты/.test(await pB.locator('#prefsCloudVersions').innerText()));
   await cxB.setOffline(true);
   await navigate(pB,()=>click(pB,'#prefsCloudLogout'));
   await open(pB);
   await s.check('offline logout returns guest and leaves cloud data outside the guest UI',await pB.locator('#prefsCloudMail').isVisible()&&await pB.evaluate(()=>localStorage.getItem('pm.studyDraft'))===null);
   await cxB.setOffline(false);await login(pB,mailB);
   await click(pB,'#prefsCloudEnable');await until(pB,'#prefsCloudSyncState','Синхронизировано');
   const isolated={keys:[...own.get(B).keys()],versions:await pB.locator('#prefsCloudVersions').innerText(),theme:await pB.evaluate(()=>localStorage.getItem('syn.theme'))};
   await s.check('second account cannot see either version, retains separate settings',!isolated.keys.length&&!isolated.versions.includes('версия')&&isolated.theme==='next',isolated);
   await s.check('mail/OTP never leave fixture; cache contains only public files',!external.length&&!errors.length&&await pB.evaluate(async()=>{
       const cachesFound=await caches.keys(), lists=await Promise.all(cachesFound.map(async k=>(await (await caches.open(k)).keys()).map(r=>r.url)));
       return lists.every(list=>list.every(u=>!u.includes('__account_fixture')));
   }),{external,errors});
   await cxA.close();await cxB.close();
 } catch(e){await s.check('account fixture lifecycle',false,e.stack||e.message);}
 finally{await browser.close();server.closeAllConnections();if(server.listening)await new Promise(ok=>server.close(ok));}
 return s.result();
}
module.exports={run};
