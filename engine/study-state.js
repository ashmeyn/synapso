'use strict';
/* The guided route's marks and local drafts. No API, account or upload.
   localStorage stays backward-compatible; IndexedDB holds a per-field recovery copy. */
function createLocalStudyState({readLegacy, writeLegacy, reportLoss}) {
  const kinds = {marks:'pm.learn', drafts:'pm.studyDraft'};
  const validKey = key => typeof key === 'string' && /^[a-zA-Z0-9._-]{1,120}$/.test(key) && key !== '__proto__';
  const validValue = (kind,v) => kind === 'marks' ? Number.isFinite(v) && v > 0 : typeof v === 'string' && v.length <= 1000;
  const empty = () => Object.create(null);
  const keysOf = o => Object.keys(o);
  function clean(kind, object) {
    const out=empty();
    if (object && typeof object==='object' && !Array.isArray(object)) {
      for (const [k,v] of Object.entries(object)) if (validKey(k) && validValue(kind,v)) out[k]=v;
    }
    return out;
  }
  function read(kind) {
    try {
      const raw=readLegacy(kinds[kind]), v=JSON.parse(raw === null ? '{}' : raw);
      if (!v || typeof v!=='object' || Array.isArray(v)) throw Error('Invalid local study state');
      return {ok:true, values:clean(kind,v)};
    } catch (_) { return {ok:false, values:empty()}; }
  }
  const last = {marks:read('marks').values, drafts:read('drafts').values};
  const state = {marks:clean('marks',last.marks), drafts:clean('drafts',last.drafts)};
  const touched = new Set();
  let initializing=true, replaceMarksAtBoot=false;
  const entryId = (kind,key) => kind + ':' + key;
  function apply(kind,key,value) { if (value==null) delete state[kind][key]; else state[kind][key]=value; }
  function checkLegacy(kind) {
    const observed=read(kind);
    if (!observed.ok) return false;
    const before=last[kind], next=observed.values;
    // Keep recoverable values when the older store has not changed; apply explicit import or new edits.
    for (const key of new Set([...keysOf(before),...keysOf(next)])) {
      if (before[key] !== next[key]) apply(kind,key,next[key]);
    }
    last[kind]=next;
    return true;
  }
  function currentRow(kind,key) {
    return {id:entryId(kind,key), kind, key, value:state[kind][key]??null, legacy:last[kind][key]??null};
  }
  function connect() {
    return new Promise(resolve => {
      // file:// storage guarantees differ across browsers. Leave the existing standalone behavior alone.
      if (location.protocol==='file:') return resolve(null);
      let req;
      try { req=indexedDB.open('synapso-local-study',1); }
      catch (_) { resolve(null); return; }
      let settled=false;
      const finish = db => {
        if (settled) { if (db) db.close(); return; }
        settled=true; clearTimeout(timer); resolve(db);
      };
      const timer=setTimeout(()=>finish(null),2500);
      req.onupgradeneeded=()=>{ if (!req.result.objectStoreNames.contains('fields')) req.result.createObjectStore('fields',{keyPath:'id'}); };
      req.onsuccess=()=>{ const db=req.result; db.onversionchange=()=>db.close(); finish(db); };
      req.onerror=()=>finish(null);
      req.onblocked=()=>finish(null);
    });
  }
  function rehydrate(db) {
    if (!db) return null;
    return new Promise((resolve,reject) => {
      const tx=db.transaction('fields','readwrite'), store=tx.objectStore('fields'), request=store.getAll();
      tx.oncomplete=()=>resolve(db);
      tx.onabort=()=>reject(tx.error || Error('Study recovery aborted'));
      request.onsuccess=()=> {
        const readable={marks:checkLegacy('marks'),drafts:checkLegacy('drafts')};
        const observed={marks:new Set(keysOf(state.marks)),drafts:new Set(keysOf(state.drafts))};
        for (const row of request.result) {
          if (!row || typeof row!=='object' || !Object.hasOwn(kinds,row.kind) || !validKey(row.key) || row.id!==entryId(row.kind,row.key) ||
            !(row.value===null || validValue(row.kind,row.value)) || touched.has(row.id)) continue;
          const {kind,key}=row;
          // If localStorage changed after the recorded write, it is the newer edit. A deletion stays deleted.
          if (!(kind==='marks' && replaceMarksAtBoot) &&
            (!readable[kind] || (last[kind][key]??null)===row.legacy)) apply(kind,key,row.value);
          observed[kind].add(key);
        }
        // Copy old values on the first visit without deleting or rewriting any localStorage key.
        for (const kind of keysOf(kinds)) for (const key of observed[kind]) {
          if (!touched.has(entryId(kind,key))) store.put(currentRow(kind,key));
        }
      };
    });
  }
  const ready=connect().then(db=>Promise.resolve(rehydrate(db)).catch(()=>{ if (db) db.close(); return null; })).then(db=>{
    initializing=false; touched.clear(); return db;
  });
  function mirror(rows, localWorked, kind) {
    if (!rows.length) return;
    ready.then(db => {
      if (!db) return false;
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('fields','readwrite'), objectStore=tx.objectStore('fields');
        tx.oncomplete=()=>resolve(true);
        tx.onabort=()=>reject(tx.error || Error('Study save aborted'));
        for (const row of rows) objectStore.put(row);
      });
    }).catch(()=>false).then(saved=>{ if (!saved && !localWorked) reportLoss(kinds[kind]); });
  }
  return {
    ready:ready.then(()=>undefined),
    get(kind) { checkLegacy(kind); return {...state[kind]}; },
    set(kind,key,value) {
      if (!Object.hasOwn(kinds,kind) || !validKey(key) || !(value===null || validValue(kind,value))) return;
      if (initializing) touched.add(entryId(kind,key));
      const hadLocal=checkLegacy(kind);
      apply(kind,key,value);
      let localWorked=false;
      // Do not replace malformed/unreadable legacy data to prepare the recovery copy.
      if (hadLocal) try {
        writeLegacy(kinds[kind],{...state[kind]});
        last[kind]=clean(kind,state[kind]);
        localWorked=true;
      } catch (_) {}
      mirror([currentRow(kind,key)],localWorked,kind);
    },
    replaceMarksFromLegacy() {
      const readBack=read('marks');
      if (!readBack.ok) return;
      if (initializing) replaceMarksAtBoot=true;
      const all=new Set([...keysOf(state.marks),...keysOf(readBack.values)]);
      state.marks=readBack.values;
      last.marks=clean('marks',state.marks);
      if (initializing) for (const key of all) touched.add(entryId('marks',key));
      mirror([...all].map(key=>currentRow('marks',key)),true,'marks');
    }
  };
}
