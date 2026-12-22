'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const S=require('../engine/account-state');
const A='12345678-1000-4000-8100-000000000001', B='12345678-1000-4000-8100-000000000002';
const id='pm.ans.opt.s2', pair='study:bundle';
const noop=()=>{};
function memory(){
  const m=new Map();return {get length(){return m.size;},key:i=>[...m.keys()][i]??null,
    getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};
}
const marksDrafts={marks:{'intro.v2.demo.attempt':1234},drafts:{'intro.v2.demo.draft':'строка  1\nстрока 2\n'}};
const snapshot=(map={},blocked=[])=>({rows:new Map(Object.entries(map)),blocked:new Set(blocked)});
const issue=()=>{let n=0;return ()=>String(++n);};

test('separate account, guest, route, evidence and Gist; only allowlisted device preferences shared',()=>{
 const n=memory(), a=S.scopeStorage(n,A),b=S.scopeStorage(n,B);
 for(const key of [id,'syn.skillEvidence.v1','syn.reviewPractice.v1','syn.at','pm.gist','bk.last']){
   n.setItem(key,'guest');a.setItem(key,'A');b.setItem(key,'B');
   assert.deepEqual([n.getItem(key),a.getItem(key),b.getItem(key)],['guest','A','B']);
 }
 a.setItem('pm.strict','true');assert.equal(b.getItem('pm.strict'),'true');
 assert.deepEqual([...Array(b.length)].map((_,i)=>b.key(i)).sort(),[id,'syn.skillEvidence.v1','syn.reviewPractice.v1','syn.at','pm.gist','bk.last','pm.strict'].sort());
 assert.throws(()=>S.scopeStorage(n,'bad'));
});

test('export to cloud is a typed allowlist, including confirmed study and review but not credentials or notes',async()=>{
 const n=memory();
 for(const key of ['pm.gist','pm.chk.opt','pm.err.opt','pm.honest','pm.strict','pm.bank.some','syn.skillEvidence.v1','bk.last','syn.soundscape','pm.studyDraft'])
   n.setItem(key,JSON.stringify('should not leave this device'));
 n.setItem('pm.steps.opt',JSON.stringify({s1:'ok'}));n.setItem(id,JSON.stringify('  keep\n\n'));
 n.setItem('syn.reviewPractice.v1',JSON.stringify({plans:{},drafts:{'s:opt:s2':'text'},aided:{}}));
 const v=await S.collect(n,async()=>marksDrafts);
 assert.deepEqual([...v.rows.keys()].sort(),[id,'pm.steps.opt',pair,'review:queue'].sort());
 assert.equal(v.rows.get(id),'  keep\n\n');
 assert.equal(v.rows.get(pair).drafts['intro.v2.demo.draft'],marksDrafts.drafts['intro.v2.demo.draft']);
 assert.equal(v.rows.get('review:queue').drafts['s:opt:s2'],'text');
});

test('malformed or oversized records and unavailable confirmed IndexedDB do not become tombstones',async()=>{
 const n=memory(), state=S.fresh(), uuid=issue();
 S.capture(state,snapshot({[id]:'saved',[pair]:marksDrafts}),uuid);
 n.setItem(id,JSON.stringify('ы'.repeat(150000)));
 const v=await S.collect(n,async()=>{throw Error('locked');});
 S.capture(state,v,uuid);
 assert.deepEqual(v.blocked,new Set([id,pair]));
 assert.equal(state.entries[id].pending.value,'saved');
 assert.equal(state.entries[pair].pending.value.marks['intro.v2.demo.attempt'],1234);
 assert.equal(S.checkValue('pm.steps.opt',JSON.parse('{"__proto__":{"bad":true}}')),false);
});

test('outbox retry keeps exact operation, text, base revision, and does not invent a score',()=>{
 const state=S.fresh(), uuid=issue();
 S.capture(state,snapshot({[id]:'var value  = 1\n\n'}),uuid);
 const before=state.entries[id].pending, reopened=JSON.parse(JSON.stringify(state));
 S.capture(reopened,snapshot({[id]:before.value}),uuid);
 assert.deepEqual(reopened.entries[id].pending,before);
 S.settle(reopened,id,before,{status:'applied',revision:1,value:before.value});
 assert.equal(reopened.entries[id].pending,undefined);
 assert.equal(reopened.entries[id].remote.value,before.value);
 assert.deepEqual(Object.keys(reopened.entries),[id]);
});

test('CAS conflict preserves both choices; only explicit resolution archives and re-bases',async()=>{
 const state=S.fresh(), uuid=issue(), saves=[];
 S.receive(state,{id,revision:1,value:'shared'});
 S.choose(state,id,'remote');
 await S.finishChoice(state,id,{current:null,apply:noop,uuid,save:async v=>saves.push(v)});
 S.capture(state,snapshot({[id]:'typed here'}),uuid);
 const pending=state.entries[id].pending;
 S.settle(state,id,pending,{status:'conflict',revision:2,value:'typed there'});
 assert.deepEqual(state.entries[id].conflict,{local:'typed here',remote:{revision:2,value:'typed there'}});
 S.choose(state,id,'local');
 await S.finishChoice(state,id,{current:'typed here',apply:()=>assert.fail('never replace local choice'),uuid,save:async()=>{}});
 assert.equal(state.archive[0].other,'typed there');assert.equal(state.archive[0].local,'typed here');
 assert.equal(state.entries[id].pending.revision,2);assert.notEqual(state.entries[id].pending.operation,pending.operation);
});

test('incoming cloud data are staged; an edit after confirmation is not overwritten',async()=>{
 const state=S.fresh(), uuid=issue();
 S.receive(state,{id,revision:1,value:'from other device'});
 S.choose(state,id,'remote');
 await S.finishChoice(state,id,{current:'still editing',apply:()=>assert.fail('must not replace editor'),uuid,save:async()=>{}});
 assert.equal(state.entries[id].conflict.local,'still editing');
 assert.equal(state.entries[id].conflict.remote.value,'from other device');
});

test('empty answer and tombstone are distinct, and old results cannot restore a deleted answer',()=>{
 const state=S.fresh(), uuid=issue();
 S.capture(state,snapshot({[id]:''}),uuid);
 assert.equal(state.entries[id].pending.value,'');
 S.settle(state,id,state.entries[id].pending,{status:'applied',revision:1,value:''});
 S.capture(state,snapshot(),uuid);
 assert.equal(state.entries[id].pending.value,null);
 S.settle(state,id,state.entries[id].pending,{status:'applied',revision:2,value:null});
 S.receive(state,{id,revision:1,value:''});
 assert.equal(state.entries[id].remote.value,null);
 assert.notEqual(S.equal(null,''),true);
});

test('server JSONB key order ignored, but meaningful spaces and array order are exact',()=>{
 assert.ok(S.equal({a:[1,2],b:{s:'a  b'}},{b:{s:'a  b'},a:[1,2]}));
 assert.equal(S.equal({a:[2,1],b:{s:'a  b'}},{b:{s:'a  b'},a:[1,2]}),false);
 assert.equal(S.equal({b:{s:'a b'}},{b:{s:'a  b'}}),false);
});

test('the study result is one atom, and a failed replacement remains explicitly staged',async()=>{
 const state=S.fresh(), uuid=issue(), disk=memory();
 S.receive(state,{id:pair,revision:1,value:marksDrafts});S.choose(state,pair,'remote');
 let protectedPair;
 await assert.rejects(S.finishChoice(state,pair,{current:null,apply:(k,v)=>S.applyRow(disk,async()=>false,k,v),uuid,save:async()=>{}}));
 assert.ok(state.entries[pair].choice);
 await S.finishChoice(state,pair,{current:null,apply:(k,v)=>S.applyRow(disk,async v=>{protectedPair=v;return true;},k,v),uuid,save:async()=>{}});
 assert.deepEqual(protectedPair,marksDrafts);
 assert.equal(state.entries[pair].choice,undefined);
});
