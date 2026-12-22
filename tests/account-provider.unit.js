const assert = require('node:assert/strict');
const {test} = require('node:test');
const Provider = require('../engine/account-provider');
const config = {enabled:true,url:'https://abcdefghijklmnopqrst.supabase.co',key:'sb_publishable_fake-test-key',signup:false};
const user={id:'a',email:'one@example.invalid'}, location='https://ashmeyn.github.io/synapso/index.html#phone';
const record={id:'pm.known',revision:1,value:{done:true}};
const ok=(data)=>({data,error:null});
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise};}
function mock(opts={}){
  const calls=[], store=new Map(), clients=[];
  const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  const sdk={createClient(url,key,options){
    const auth={getUser:async()=>opts.getUser?opts.getUser():ok({user}), signInWithOtp:async(params)=>{calls.push(['otp',params]);return opts.request?opts.request():ok({});}, verifyOtp:async(params)=>{calls.push(['verify',params]);return opts.verify?opts.verify(options.auth):ok({user});}, stopAutoRefresh(){calls.push(['stop']);}};
    function query(){let cursor;const q={select(s){calls.push(['select',s]);return q;},order(s,o){calls.push(['order',s,o]);return q;},limit(n){calls.push(['limit',n]);return q;},gt(k,v){cursor=v;calls.push(['gt',k,v]);return q;},abortSignal(s){calls.push(['signal',s]);return opts.list?opts.list(cursor,s):Promise.resolve(ok(cursor?[]:[record]));}};return q;}
    const client={auth,from(table){calls.push(['from',table]);return query();},rpc(name,args){calls.push(['rpc',name,args]);return {abortSignal(s){if(name==='synapso_sync_access')return opts.access?opts.access(s):Promise.resolve(ok(true));return opts.apply?opts.apply(s):Promise.resolve(ok({status:'applied',revision:2,value:args.p_value}));}};}};
    clients.push({client,options});return client;
  }};
  return {calls,store,clients,deps:{sdk,storage,location},provider:()=>Provider.create(config,{sdk,storage,location})};
}
const op={id:'pm.known',revision:1,operation:'12345678-1234-1234-1234-123456789abc',value:{done:false}};
test('closed default and exact site/project/publishable key restrictions',async()=>{
  const m=mock();for(const c of [{...config,enabled:false},{...config,signup:true},{...config,signup:undefined},{...config,key:'sb_secret_nope'},{...config,url:config.url+'/auth/v1'},{...config,url:config.url+'.invalid'}])assert.equal(Provider.create(c,m.deps),null);
  for(const href of ['file:///synapso/index.html','https://ashmeyn.github.io/else/','https://evil.invalid/synapso/','https://ashmeyn.github.io/synapso/child/','http://ashmeyn.github.io/synapso/'])assert.equal(Provider.create(config,{...m.deps,location:href}),null);
  assert.ok(m.provider());assert.equal(m.clients.length,0);
});
test('OTP validation, closed signup, leading zero, getUser verifies returned identity',async()=>{
 const m=mock(),p=m.provider();await assert.rejects(p.request('no-email'),{code:'invalid_email'});await assert.rejects(p.verify(user.email,'12345'),{code:'invalid_code'});await assert.rejects(p.verify(user.email,'１２３４５６'),{code:'invalid_code'});assert.equal(m.clients.length,0);
 await p.request(' '+user.email+' ');assert.deepEqual(m.calls[0],['otp',{email:user.email,options:{shouldCreateUser:false}}]);assert.deepEqual(await p.verify(user.email,'012345'),user);assert.deepEqual(m.calls[1],['verify',{email:user.email,token:'012345',type:'email'}]);
 assert.equal(m.clients[0].options.auth.detectSessionInUrl,false);assert.equal(m.clients[0].options.auth.autoRefreshToken,false);assert.equal(m.store.size,0);
});
test('session missing vs unavailable vs rejected',async()=>{
 let result={error:{name:'AuthSessionMissingError'}};const m=mock({getUser:()=>result}),p=m.provider();assert.equal(await p.session(),null);
 result={error:{name:'AuthRetryableFetchError',message:'raw-secret'}};await assert.rejects(p.session(),e=>e.code==='unavailable'&&!e.message.includes('raw-secret'));
 result={error:{status:401,code:'session_not_found'}};assert.equal(await p.session(),null);
 result=ok({user});assert.deepEqual(await p.session(),user);
});
test('safe verify errors and email mismatch',async()=>{
 const m=mock({verify:()=>({error:{code:'otp_expired',message:'raw-token'}})}),p=m.provider();await assert.rejects(p.verify(user.email,'000001'),e=>e.code==='invalid_otp'&&!e.message.includes('raw-token'));
 const n=mock(),q=n.provider();await assert.rejects(q.verify('different@example.invalid','000001'),{code:'invalid_response'});await assert.rejects(q.list(),{code:'signed_out'});
});
test('keyset reads short page then empty, RPC exact contract',async()=>{
 let page=0;const m=mock({list:(cursor)=>{if(page++===0)return ok([record]);if(page===2){assert.equal(cursor,'pm.known');return ok([{id:'pm.skip',revision:2,value:null}]);}assert.equal(cursor,'pm.skip');return ok([]);}}),p=m.provider();await assert.rejects(p.list(),{code:'signed_out'});await p.session();const rows=await p.list();assert.equal(rows.length,2);assert.equal(rows[1].value,null);assert.deepEqual(await p.apply(op),{status:'applied',revision:2,value:op.value});assert.deepEqual(m.calls.find(v=>v[0]==='rpc'&&v[1]==='synapso_sync_apply'),['rpc','synapso_sync_apply',{p_id:op.id,p_base_revision:1,p_operation:op.operation,p_value:op.value}]);
});
test('invalid/duplicate pages and abort never return partial results',async()=>{
 const m=mock({list:()=>ok([record])}),p=m.provider();await p.session();await assert.rejects(p.list(),{code:'invalid_response'});const c=new AbortController();c.abort();await assert.rejects(p.list({signal:c.signal}),{code:'cancelled'});
});
test('logout cancels late verify and blocks stale storage writes',async()=>{
 const d=deferred();const m=mock({verify:async auth=>{await d.promise;auth.storage.setItem(auth.storageKey,'stale-token');return ok({user});}}),p=m.provider();const pending=p.verify(user.email,'000001');await p.logout();d.resolve();await assert.rejects(pending,{code:'cancelled'});assert.equal(m.store.size,0);await assert.rejects(p.list(),{code:'signed_out'});await p.session();assert.notEqual(m.clients[0].options.auth.storageKey,m.clients[1].options.auth.storageKey);
});
test('logout aborts old request and cannot deliver stale data',async()=>{
 const d=deferred(),started=deferred();let signal;const m=mock({apply:s=>{signal=s;started.resolve();return d.promise;}}),p=m.provider();await p.session();const pending=p.apply(op);await started.promise;await p.logout();assert.equal(signal.aborted,true);d.resolve(ok({status:'applied',revision:2,value:op.value}));await assert.rejects(pending,{code:'cancelled'});
});
test('server and transport faults sanitized, no false results',async()=>{
 const m=mock({request:()=>({error:{status:429,message:'raw'}}),list:()=>({error:{message:'private network data'}}),apply:()=>({error:{code:'42501',message:'internal details'}})}),p=m.provider();await assert.rejects(p.request(user.email),{code:'rate_limit'});await p.session();await assert.rejects(p.list(),e=>e.code==='unavailable'&&!e.message.includes('private'));await assert.rejects(p.apply(op),e=>e.code==='not_allowed'&&!e.message.includes('internal'));
});

test('pinned real SDK HTTP contract with entirely synthetic fetch',async()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const calls=[];
 const fakeUser={id:'11111111-1111-4111-8111-111111111111',email:user.email,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
 const encoded=(v)=>Buffer.from(JSON.stringify(v)).toString('base64url');
 const token=encoded({alg:'HS256',typ:'JWT'})+'.'+encoded({sub:fakeUser.id,exp:Math.floor(Date.now()/1000)+3600,role:'authenticated'})+'.not-real';
 const result=(v)=>new Response(JSON.stringify(v),{status:200,headers:{'Content-Type':'application/json'}});
 const fetch=async (input,init={})=>{
   const u=new URL(String(input)),h=new Headers(init.headers),body=init.body?JSON.parse(init.body):null;
   assert.equal(u.origin,config.url);calls.push({path:u.pathname,method:init.method,query:u.searchParams,body,authorization:h.get('authorization')});
   if(u.pathname==='/auth/v1/otp')return result({});
   if(u.pathname==='/auth/v1/verify')return result({access_token:token,token_type:'bearer',expires_in:3600,refresh_token:'synthetic-refresh',user:fakeUser});
   if(u.pathname==='/auth/v1/user')return result(fakeUser);
   if(u.pathname==='/rest/v1/rpc/synapso_sync_access')return result(true);
   if(u.pathname==='/rest/v1/synapso_sync_records')return result(u.searchParams.has('id')?[]:[record]);
   if(u.pathname==='/rest/v1/rpc/synapso_sync_apply')return result({status:'conflict',revision:1,value:record.value});
   throw new Error('Unplanned synthetic SDK call');
 };
 // CI uses Node 20 where a global WebSocket is not available by default.
 // This browser fixture tests Auth + PostgREST HTTP only and must never connect to Realtime.
 class ForbiddenSocket { constructor(){assert.fail('The HTTP-only account adapter requested a WebSocket');} }
 const ctx={console,URL,URLSearchParams,Headers,Response,Request,fetch,WebSocket:ForbiddenSocket,crypto,TextEncoder,TextDecoder,AbortController,setTimeout,clearTimeout,setInterval,clearInterval,atob,btoa};
 ctx.globalThis=ctx;
 vm.runInNewContext(fs.readFileSync(require.resolve('../engine/vendor/supabase-2.121.0.js'),'utf8'),ctx);
 const p=Provider.create(config,{sdk:ctx.supabase,location,storage:null});
 await p.request(user.email);await p.verify(user.email,'012345');
 assert.equal(calls.find(x=>x.path.endsWith('/otp')).body.create_user,false);
 assert.equal(calls.find(x=>x.path.endsWith('/verify')).body.token,'012345');
 assert.equal(calls.find(x=>x.path.endsWith('/user')).authorization,'Bearer '+token);
 assert.equal((await p.list()).length,1);
 assert.ok(calls.findIndex(x=>x.path.endsWith('/synapso_sync_access'))<calls.findIndex(x=>x.path.endsWith('/synapso_sync_records')));
 assert.deepEqual(calls.find(x=>x.path.endsWith('/synapso_sync_access')).body,{});
 assert.equal(calls.find(x=>x.path.endsWith('/synapso_sync_records')).query.get('select'),'id,revision,value');
 assert.equal(calls.filter(x=>x.path.endsWith('/synapso_sync_records')).length,2);
 assert.equal((await p.apply(op)).status,'conflict');
 assert.deepEqual(calls.find(x=>x.path.endsWith('/synapso_sync_apply')).body,{p_id:op.id,p_base_revision:1,p_operation:op.operation,p_value:op.value});
 await p.logout();await assert.rejects(p.list(),{code:'signed_out'});
});

test('pending restore cannot detach a newer verification',async()=>{
 const restore=deferred();let count=0;
 const m=mock({getUser:()=>++count===1?restore.promise:ok({user})}),p=m.provider();
 const stale=p.session();await p.verify(user.email,'000001');restore.resolve({error:{name:'AuthSessionMissingError'}});
 await assert.rejects(stale,{code:'cancelled'});assert.deepEqual(await p.list(),[record]);
});


test('closed membership denial cannot masquerade as an empty cloud snapshot',async()=>{
 for(const [response,code] of [[ok(false),'not_allowed'],[ok(null),'invalid_response'],[{error:{code:'42501'}},'not_allowed'],[{error:{message:'unavailable private details'}},'unavailable']]){
  const m=mock({access:()=>response}),p=m.provider();await p.session();await assert.rejects(p.list(),{code});assert.ok(!m.calls.some(x=>x[0]==='from'));
 }
 const m=mock({list:()=>ok([])}),p=m.provider();await p.session();assert.deepEqual(await p.list(),[]);assert.ok(m.calls.some(x=>x[0]==='from'));
});
