'use strict';
/* The guided route's marks and local drafts. No API, account or upload.
   localStorage stays backward-compatible; IndexedDB holds a per-field recovery copy. */
function createLocalStudyState({readLegacy, writeLegacy, reportLoss, dbName='synapso-local-study', onSaved=()=>{}}) {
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
  let initializing=true;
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
  function currentRow(kind,key,value=state[kind][key]??null) {
    return {id:entryId(kind,key), kind, key, value, legacy:last[kind][key]??null};
  }
  function persistLegacy(kind, readable, values=state[kind]) {
    // Don't overwrite malformed or unreadable older data during recovery.
    if (!readable) return false;
    try {
      writeLegacy(kinds[kind],{...values});
      last[kind]=clean(kind,values);
      return true;
    } catch (_) { return false; }
  }
  function connect() {
    return new Promise(resolve => {
      // file:// storage guarantees differ across browsers. Leave the existing standalone behavior alone.
      if (location.protocol==='file:') return resolve(null);
      let req;
      try { req=indexedDB.open(dbName,1); }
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
        try {
          const readable={marks:checkLegacy('marks'),drafts:checkLegacy('drafts')};
          const observed={marks:new Set(keysOf(state.marks)),drafts:new Set(keysOf(state.drafts))};
          for (const row of request.result) {
            if (!row || typeof row!=='object' || !Object.hasOwn(kinds,row.kind) || !validKey(row.key) || row.id!==entryId(row.kind,row.key) ||
                !(row.value===null || validValue(row.kind,row.value)) || touched.has(row.id)) continue;
            const {kind,key}=row;
            // Keep the recovery copy if a readable (possibly stale) localStorage hasn't changed.
            if (!readable[kind] || (last[kind][key]??null)===row.legacy) apply(kind,key,row.value);
            observed[kind].add(key);
          }
          // Copy legacy values on first visit, without rewriting localStorage.
          for (const kind of keysOf(kinds)) for (const key of observed[kind]) {
            if (!touched.has(entryId(kind,key))) store.put(currentRow(kind,key));
          }
        } catch (_) { tx.abort(); }
      };
    });
  }
  const ready=connect().then(db=>Promise.resolve(rehydrate(db)).catch(()=>{ if (db) db.close(); return null; })).then(db=>{
    initializing=false; touched.clear(); return db;
  });
  async function putRows(rows, strict=false) {
    const db=await ready;
    if (!db || !rows.length) return false;
    return new Promise(resolve=>{
      let tx;
      try {
        try { tx=strict ? db.transaction('fields','readwrite',{durability:'strict'}) : db.transaction('fields','readwrite'); }
        catch (error) {
          if (!strict || error.name!=='TypeError') throw error;
          tx=db.transaction('fields','readwrite');
        }
        tx.oncomplete=()=>resolve(true);
        tx.onabort=()=>resolve(false);
        const objectStore=tx.objectStore('fields');
        for (const row of rows) objectStore.put(row);
      } catch (_) {
        // A synchronous error on the second put does not automatically undo the first one.
        if (tx) try {
          tx.abort();
          // abort() requests rollback; the transaction's abort event confirms it.
          return;
        } catch (_) {}
        resolve(false);
      }
    });
  }
  async function persistFinalAttempt(draftKey,value,markKey) {
    if (!validKey(draftKey) || !validValue('drafts',value) || !validKey(markKey)) return {saved:false,draftSaved:false};
    await ready;
    checkLegacy('marks');
    checkLegacy('drafts');
    apply('drafts',draftKey,value);
    const stamp=state.marks[markKey]||Date.now();
    const rows=[currentRow('drafts',draftKey,value),currentRow('marks',markKey,stamp)];
    const paired=await putRows(rows,true);
    const readDrafts=checkLegacy('drafts'), readMarks=checkLegacy('marks');
    const sameDraft=state.drafts[draftKey]===value;
    if (paired) {
      // The exact pair is committed. Mirror into the older storage if it is still writable.
      if (sameDraft) persistLegacy('drafts',readDrafts);
      apply('marks',markKey,state.marks[markKey]||stamp);
      // Do not write a legacy mark on its own if the draft isn't there.
      if (last.drafts[draftKey]===value) persistLegacy('marks',readMarks);
      onSaved();
      return {saved:true,draftSaved:true};
    }
    // localStorage has no transaction across keys. Confirm the draft first; never leave
    // a new legacy mark pointing to a draft we couldn't write to the same storage.
    const draftInLegacy=sameDraft && readDrafts && (last.drafts[draftKey]===value || persistLegacy('drafts',true));
    const markInLegacy=draftInLegacy && persistLegacy('marks',readMarks,{...state.marks,[markKey]:stamp});
    if (markInLegacy) {
      apply('marks',markKey,stamp);
      onSaved();
      return {saved:true,draftSaved:true};
    }
    // A standalone draft can still be useful even if the whole attempt could not be saved.
    const draftSaved=draftInLegacy || (sameDraft && await putRows([currentRow('drafts',draftKey,value)],true));
    if(draftSaved)onSaved();
    reportLoss(draftSaved?kinds.marks:kinds.drafts);
    return {saved:false,draftSaved};
  }
  // The account bridge reads committed storage, not optimistic UI buffers or a Gist snapshot.
  async function snapshotConfirmed() {
    const db=await ready;
    // A readable but stale legacy mirror is not proof that the account's IndexedDB-only pair disappeared.
    if(!db&&dbName!=='synapso-local-study')throw Error('Confirmed account study storage unavailable');
    const disk=db?await new Promise((resolve,reject)=>{
      try{
        const tx=db.transaction('fields','readonly'), q=tx.objectStore('fields').getAll();
        tx.oncomplete=()=>resolve(q.result);
        tx.onabort=()=>reject(Error('Study storage unavailable'));
      }catch(e){reject(e);}
    }):[];
    const legacy={marks:read('marks'),drafts:read('drafts')};
    if(!db&&Object.values(legacy).some(v=>!v.ok))throw Error('Study storage unavailable');
    const snapshot={marks:clean('marks',legacy.marks.values),drafts:clean('drafts',legacy.drafts.values)};
    for(const row of disk) {
      if(!row||!Object.hasOwn(kinds,row.kind)||!validKey(row.key)||row.id!==entryId(row.kind,row.key)||
         !(row.value===null||validValue(row.kind,row.value)))continue;
      if(!legacy[row.kind].ok||(legacy[row.kind].values[row.key]??null)===row.legacy){
        if(row.value===null)delete snapshot[row.kind][row.key];else snapshot[row.kind][row.key]=row.value;
      }
    }
    return snapshot;
  }
  async function replaceConfirmed(bundle) {
    // Called only for an account before opening an editor. The guest DB is never passed here.
    if(dbName==='synapso-local-study'||!await ready) return false;
    const next={marks:clean('marks',bundle.marks),drafts:clean('drafts',bundle.drafts)}, before=await snapshotConfirmed(), rows=[];
    for(const kind of keysOf(kinds)){
      checkLegacy(kind);
      for(const key of new Set([...keysOf(before[kind]),...keysOf(next[kind]),...keysOf(last[kind])])){
        rows.push(currentRow(kind,key,next[kind][key]??null));
      }
    }
    if(rows.length&&!await putRows(rows,true))return false;
    for(const kind of keysOf(kinds))state[kind]=next[kind];
    return true;
  }
  return {
    ready:ready.then(()=>undefined), snapshotConfirmed, replaceConfirmed,
    get(kind) { checkLegacy(kind); return {...state[kind]}; },
    set(kind,key,value) {
      if (!Object.hasOwn(kinds,kind) || !validKey(key) || !(value===null || validValue(kind,value))) return Promise.resolve(false);
      if (initializing) touched.add(entryId(kind,key));
      const hadLocal=checkLegacy(kind);
      apply(kind,key,value);
      const localWorked=persistLegacy(kind,hadLocal);
      const recovery=putRows([currentRow(kind,key)]).then(saved=>{
        if (!saved && !localWorked) reportLoss(kinds[kind]);
        if(saved&&!localWorked)onSaved();
        return saved || localWorked;
      });
      if(localWorked)onSaved();
      return localWorked ? Promise.resolve(true) : recovery;
    },
    persistFinalAttempt,
    reloadMarksFromLegacy() {
      const before=last.marks;
      if (!checkLegacy('marks')) return;
      // An import/undo affects only keys whose legacy values actually changed. It must
      // not discard a newer mark already recovered from IndexedDB for an unrelated key.
      const all=[...new Set([...keysOf(before),...keysOf(last.marks)])].filter(key=>before[key]!==last.marks[key]);
      if (initializing) for (const key of all) touched.add(entryId('marks',key));
      putRows(all.map(key=>currentRow('marks',key)));
    }
  };
}
