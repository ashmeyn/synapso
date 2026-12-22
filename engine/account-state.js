/* Client-side account data boundary. No provider, network or access tokens. */
const SynAccountState = (() => {
  'use strict';
  const uid = v => typeof v === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
  const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const own = (o,k) => Object.hasOwn(o,k);
  const copy = v => JSON.parse(JSON.stringify(v));
  const LIMIT = 256 * 1024;
  const device = new Set(['pm.font','pm.codefont','pm.sfx','pm.volAmb','pm.volFx','pm.keysnd','pm.split',
    'pm.lastExport','pm.kbd','pm.mapHint','pm.strict','pm.autocheck','syn.theme','syn.cursor','syn.soundscape']);
  const localReview = 'syn.reviewPractice.v1';
  const boundary = k => device.has(k) ? 'device' : 'profile';
  const prefix = owner => {
    if (!uid(owner)) throw Error('Invalid account scope');
    return 'synapso.account-data.v1:' + owner.toLowerCase() + ':';
  };
  function scopeStorage(native,owner,onChange=()=>{}) {
    const p = prefix(owner);
    const stored = k => boundary(k)==='device' ? k : p+k;
    function keys() {
      const out=[];
      for(let i=0;i<native.length;i++){
        const key=native.key(i);
        if (key?.startsWith(p)) out.push(key.slice(p.length));
        else if (device.has(key)) out.push(key);
      }
      return out;
    }
    return Object.freeze({
      get length(){return keys().length;},
      key(i){return keys()[i]??null;},
      keys,
      getItem(k){return native.getItem(stored(k));},
      setItem(k,v){const s=stored(k); if(native.getItem(s)===String(v))return; native.setItem(s,v); if(k===localReview||typeOf(k))onChange();},
      removeItem(k){const s=stored(k); if(native.getItem(s)===null)return; native.removeItem(s); if(k===localReview||typeOf(k))onChange();}
    });
  }
  function typeOf(id) {
    if (typeof id!=='string' || id.length>132) return null;
    if (id==='study:bundle'||id==='review:queue') return 'object';
    if (/^pm\.(known|skip|imported|legacy)$/.test(id)) return 'object';
    if (/^pm\.(grade|steps|recall|out|roots|seen|srs)\.[a-z0-9_-]{1,48}$/.test(id)) return 'object';
    if (/^pm\.(doneAt|rootsSkip)\.[a-z0-9_-]{1,48}$/.test(id)) return 'number';
    if (/^pm\.(ans|redo)\.[a-z0-9_-]{1,48}\.[a-zA-Z0-9_-]{1,72}$/.test(id)) return 'string';
    if (/^pm\.rans\.[a-z0-9_-]{1,48}$/.test(id)||/^pm\.bankAns\.[a-zA-Z0-9._-]{1,120}$/.test(id)) return 'string';
    if (id==='pm.runs'||/^pm\.outAns\.[a-z0-9_-]{1,48}$/.test(id)) return 'array';
    return null;
  }
  function size(v){return new TextEncoder().encode(JSON.stringify(v)).length;}
  function supportedJson(v,depth=0){
    if(depth>32)return false;
    if(v===null||typeof v==='string'||typeof v==='boolean')return true;
    if(typeof v==='number')return Number.isFinite(v);
    if(Array.isArray(v))return v.every(x=>supportedJson(x,depth+1));
    return object(v)&&Object.entries(v).every(([k,x])=>!['__proto__','constructor','prototype'].includes(k)&&supportedJson(x,depth+1));
  }
  function checkValue(id,v,{limit=true}={}) {
    const type=typeOf(id);
    if (!type) return false;
    if (v===null) return true;
    if (type==='object'?!object(v):type==='array'?!Array.isArray(v):typeof v!==type) return false;
    if(type==='number' && !Number.isFinite(v))return false;
    if(id==='study:bundle' && (
      !object(v.marks)||!object(v.drafts)||Object.keys(v).some(k=>k!=='marks'&&k!=='drafts')||
      Object.entries(v.marks).some(([k,x])=>!studyKey(k)||!Number.isFinite(x)||x<=0)||
      Object.entries(v.drafts).some(([k,x])=>!studyKey(k)||typeof x!=='string'||x.length>1000)))return false;
    if(id==='review:queue' && (
      ['plans','drafts','aided','misses'].some(k=>!object(v[k]))||Object.keys(v).length!==4))return false;
    return supportedJson(v)&&(!limit||size(v)<=LIMIT);
  }
  const studyKey = k => /^[a-zA-Z0-9._-]{1,120}$/.test(k) && k!=='__proto__';
  const emptyBundle = () => ({marks:Object.create(null),drafts:Object.create(null)});
  // Object key order can change on a JSONB round trip; array order and exact text cannot.
  function equal(a,b) {
    if(a===b)return true;
    if(Array.isArray(a))return Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>equal(v,b[i]));
    if(!object(a)||!object(b))return false;
    const ak=Object.keys(a),bk=Object.keys(b);
    return ak.length===bk.length&&ak.every(k=>own(b,k)&&equal(a[k],b[k]));
  }
  const notEmpty = o => Object.keys(o).length>0;
  function collectKeys(storage) {
    if(storage.keys)return storage.keys();
    const out=[];
    for(let i=0;i<storage.length;i++)out.push(storage.key(i));
    return out;
  }
  function parse(storage,key,defaultValue){
    const raw=storage.getItem(key);
    return raw===null?defaultValue:JSON.parse(raw);
  }
  // Choose only documented keys; never enumerate/import a generic progress snapshot.
  // Invalid/oversized keys are blocked, not converted to deletions.
  async function collect(storage, readStudy) {
    const rows=new Map(), blocked=new Set();
    function take(id,v) { if(!checkValue(id,v))blocked.add(id); else rows.set(id,v); }
    for (const id of collectKeys(storage)) {
      if (!typeOf(id) || !id.startsWith('pm.')) continue;
      try {
        const value=parse(storage,id,null);
        // The existing app creates an empty legacy-migration map on each fresh profile.
        // No learner state exists until it actually contains a historical entry.
        if(id==='pm.legacy'&&object(value)&&!notEmpty(value))continue;
        take(id,value);
      } catch (_) { blocked.add(id); }
    }
    try {
      const d=await readStudy();
      if(!d||!object(d.marks)||!object(d.drafts))throw Error('Study copy unavailable');
      if(notEmpty(d.marks)||notEmpty(d.drafts))take('study:bundle',d);
    } catch (_) { blocked.add('study:bundle'); }
    try {
      const r=parse(storage,localReview,{plans:{},drafts:{},aided:{}}), misses=parse(storage,'pm.back',{});
      if(!object(r)||!object(misses))throw Error('Review unavailable');
      if(notEmpty(r)||notEmpty(misses)){
        const q={plans:r.plans??{},drafts:r.drafts??{},aided:r.aided??{},misses};
        if(Object.values(q).some(v=>object(v)&&notEmpty(v)))take('review:queue',q);
        else if(Object.values(q).some(v=>!object(v)))blocked.add('review:queue');
      }
    } catch (_) { blocked.add('review:queue'); }
    return {rows,blocked};
  }
  async function applyRow(storage,replaceStudy,id,v) {
    if(!checkValue(id,v))throw Error('Unsupported account record');
    if(id==='study:bundle') { if(!(await replaceStudy(v??emptyBundle())))throw Error('Study pair was not written'); return; }
    if(id==='review:queue'){
      // Prepare both before touching either. A failed second write never claims a complete apply.
      const keys=[localReview,'pm.back'], before=keys.map(k=>storage.getItem(k));
      const put=(k,x)=>x===null?storage.removeItem(k):storage.setItem(k,x);
      try {
        put(keys[0],v===null?null:JSON.stringify({plans:v.plans,drafts:v.drafts,aided:v.aided}));
        put(keys[1],v===null?null:JSON.stringify(v.misses));
      } catch(error) {
        try{for(let i=0;i<keys.length;i++)put(keys[i],before[i]);}catch(_){}
        throw error;
      }
      return;
    }
    if(v===null)storage.removeItem(id); else storage.setItem(id,JSON.stringify(v));
  }
  function journal(owner,dbFactory=indexedDB){
    if(!uid(owner))throw Error('Invalid account');
    let ready;
    const open=()=>ready??=(new Promise((resolve,reject)=>{
      const req=dbFactory.open('synapso-account-journal-v1',1);
      const timeout=setTimeout(()=>reject(Error('Account storage unavailable')),2300);
      req.onupgradeneeded=()=>req.result.createObjectStore('accounts');
      req.onerror=req.onblocked=()=>{clearTimeout(timeout);reject(Error('Account storage unavailable'));};
      req.onsuccess=()=>{clearTimeout(timeout);req.result.onversionchange=()=>req.result.close();resolve(req.result);};
    }));
    async function run(mode,work){
      const db=await open();
      return new Promise((resolve,reject)=>{
        let tx;
        try{
          try{ tx=db.transaction('accounts',mode,mode==='readwrite'?{durability:'strict'}:undefined); }
          catch(e){if(e.name!=='TypeError')throw e;tx=db.transaction('accounts',mode);}
          const rq=work(tx.objectStore('accounts'));
          tx.oncomplete=()=>resolve(rq.result);
          tx.onabort=()=>reject(Error('Account storage not confirmed'));
        } catch(e){if(tx)try{tx.abort();}catch(_){}reject(e);}
      });
    }
    return Object.freeze({
      load:()=>run('readonly',s=>s.get(owner)).then(v=>v??fresh()),
      save:v=>run('readwrite',s=>s.put(v,owner)),
      close:()=>ready?.then(db=>db.close()).catch(()=>{})
    });
  }
  const fresh = () => ({version:1, enabled:false, entries:Object.create(null), archive:[]});
  const emptyRecord = () => ({seen:null, remote:{revision:0,value:null}});
  function rawRecord(v) {
    return v && v.version===1 && object(v.entries) && Array.isArray(v.archive) && typeof v.enabled==='boolean' ? v : null;
  }
  function entry(state,id) { return own(state.entries,id) ? state.entries[id] : (state.entries[id]=emptyRecord()); }
  function enqueue(e,v,uuid) {
    e.pending={revision:e.remote.revision,value:copy(v),operation:uuid()};
  }
  function capture(state,snapshot,uuid) {
    const {rows,blocked}=snapshot;
    const ids=new Set([...Object.keys(state.entries),...rows.keys()]);
    for(const id of ids){
      if(!typeOf(id)||blocked.has(id))continue;
      const v=rows.get(id)??null, e=entry(state,id);
      if(equal(e.seen,v))continue;
      e.seen=copy(v);
      if(e.incoming||e.conflict||e.choice) {
        e.conflict={local:copy(v),remote:e.remote};
        delete e.incoming;
        continue;
      }
      if(equal(e.remote.value,v))delete e.pending;
      else enqueue(e,v,uuid);
    }
  }
  function receive(state,row) {
    if(!checkValue(row?.id,row?.value)||!Number.isInteger(row.revision)||row.revision<=0)throw Error('Invalid remote state');
    const e=entry(state,row.id);
    if(row.revision<e.remote.revision)return;
    if(row.revision===e.remote.revision){
      if(!equal(row.value,e.remote.value))throw Error('Revision changed');
      return;
    }
    const remote={revision:row.revision,value:copy(row.value)};
    e.remote=remote;
    if (equal(e.seen,row.value)) {
      delete e.pending; delete e.incoming; delete e.conflict;
    } else if (e.pending||e.conflict) {
      // The local edit was authored against an older value. Keep both; do not silently rebase.
      e.conflict={local:copy(e.seen),remote}; delete e.pending; delete e.incoming;
    } else {
      e.incoming=remote;
    }
  }
  function settle(state,id,sent,result){
    if(!result||!['applied','conflict'].includes(result.status)||!Number.isInteger(result.revision)||result.revision<0||
       !checkValue(id,result.value)|| (result.status==='applied'&&(!equal(sent.value,result.value)||result.revision!==sent.revision+1)))
      throw Error('Unexpected account response');
    const e=entry(state,id);
    if(e.pending?.operation!==sent.operation)return;
    if(result.revision<e.remote.revision)throw Error('Stale account response');
    if(result.status==='applied'){
      e.remote={revision:result.revision,value:copy(result.value)};
      delete e.pending; return;
    }
    if(result.revision>0)receive(state,{id,revision:result.revision,value:result.value});
    else if(result.revision===0&&e.remote.revision!==0)throw Error('Account record unavailable');
    if(e.pending){e.conflict={local:copy(e.seen),remote:e.remote};delete e.pending;}
  }
  // Persist the user's decision before changing local data. Boot replays it once, never auto-applies to an open editor.
  function choose(state,id,kind) {
    const e=state.entries[id];
    if(!e||!typeOf(id)||!['local','remote'].includes(kind)||(!e.conflict&&!e.incoming))throw Error('No record to choose');
    e.choice = {kind, before:copy(e.seen), remote:copy(e.remote), conflict:!!e.conflict};
  }
  async function finishChoice(state,id,{current,apply,uuid,save}){
    const e=state.entries[id], plan=e?.choice;
    if(!plan)return;
    // Keep an edit made after the confirmation; never overwrite it on another tab's or browser's behalf.
    if(!equal(current,plan.before) && !(plan.kind==='remote'&&equal(current,plan.remote.value))){
      e.seen=copy(current);e.conflict={local:copy(current),remote:e.remote};
      delete e.choice;delete e.pending;delete e.incoming;await save(state);return;
    }
    if(plan.remote.revision!==e.remote.revision)throw Error('Account update changed before applying');
    if(plan.conflict){
      const exists=state.archive.some(a=>a.id===id&&a.revision===plan.remote.revision&&equal(a.local,plan.before));
      if(!exists){
        state.archive.push({id,revision:plan.remote.revision,local:plan.before,other:plan.remote.value});
        await save(state);
      }
    }
    if(plan.kind==='remote'){
      if(!equal(current,plan.remote.value))await apply(id,plan.remote.value);
      e.seen=copy(plan.remote.value);delete e.pending;
    } else {
      e.seen=copy(current);
      if(!equal(current,e.remote.value))enqueue(e,current,uuid); else delete e.pending;
    }
    delete e.incoming;delete e.conflict;delete e.choice;
    await save(state);
  }
  return Object.freeze({uid,scopeStorage,typeOf,checkValue,equal,collect,applyRow,journal,fresh,rawRecord,capture,receive,settle,choose,finishChoice,emptyBundle});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SynAccountState;
