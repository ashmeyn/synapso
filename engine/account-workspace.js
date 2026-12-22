/* One verified owner per study workspace. A local file/guest configuration creates no provider. */
const SynAccountWorkspace = (() => {
  'use strict';
  const S=SynAccountState;
  function native(which='localStorage') {
    // Access the browser's getter on demand; an embedded or restricted browser can refuse it.
    return {
      get length(){return globalThis[which].length;}, key:i=>globalThis[which].key(i),
      getItem:k=>globalThis[which].getItem(k), setItem:(k,v)=>globalThis[which].setItem(k,v),
      removeItem:k=>globalThis[which].removeItem(k)
    };
  }
  function acquire(id) {
    if(!navigator.locks?.request) return Promise.resolve(null);
    return new Promise(resolve=>{
      let release;
      const untilClose=new Promise(r=>{release=r;});
      navigator.locks.request('synapso-study:'+id,{ifAvailable:true},lock=>{
        resolve(lock?release:null);
        return lock?untilClose:undefined;
      }).catch(()=>resolve(null));
    });
  }
  function withDeadline(p,ms=3800) {
    let t;
    return Promise.race([p,new Promise((_,reject)=>{t=setTimeout(()=>reject(Error('Account verification unavailable')),ms);})])
      .finally(()=>clearTimeout(t));
  }
  async function boot(config) {
    const provider=SynAccountProvider.create(config);
    if(!provider)return {provider:null};
    const result={provider};
    try {
      const current=await withDeadline(provider.session());
      if(!current)return result;
      if(!S.uid(current.id))throw Error('Invalid account identifier');
      const release=await acquire(current.id);
      if(!release)return {...result,notice:'Этот аккаунт уже открыт в другой вкладке или браузер не умеет безопасно разделять учебные вкладки. Здесь открыт гостевой режим.'};
      return {...result,owner:current,release};
    } catch (_) {
      return {...result,notice:'Не удалось подтвердить вход. Сейчас открыт гостевой режим. Данные аккаунта на этом устройстве не удалены.'};
    }
  }
  function create(session,study,storage,guestStudyFactory) {
    const vault=S.journal(session.owner.id);
    let state, running=null, timer, period, dead=false, ready=false, changedDuringRun=false, error='', migrating=false, verified=false;
    const controller=new AbortController(), uuid=()=>crypto.randomUUID();
    const update=()=>document.dispatchEvent(new Event('syn:account-state'));
    const snapshot=()=>S.collect(storage,()=>study.snapshotConfirmed());
    const apply=(id,v)=>S.applyRow(storage,(value)=>study.replaceConfirmed(value),id,v);
    function save(v) { if(dead)return Promise.reject(Error('Account closed')); return vault.save(v); }
    function status(){
      const entries=Object.entries(state?.entries??{});
      return {
        ready,enabled:!!state?.enabled,
        waiting:entries.filter(([,e])=>e.pending).length,
        conflicts:entries.filter(([,e])=>e.conflict).map(([id,e])=>({id,local:e.conflict.local,other:e.conflict.remote.value})),
        incoming:entries.filter(([,e])=>e.incoming&&!e.conflict).map(([id])=>id),
        archive:(state?.archive??[]).slice(), transferSkipped:state?.transferSkipped??0,
        running:!!running, verified, error, online:navigator.onLine!==false
      };
    }
    async function prepare(){
      try {
        state=S.rawRecord(await vault.load());
        if(!state)throw Error('Account storage format unavailable');
        migrating=true;
        const initial=await snapshot();
        const choices=Object.entries(state.entries).filter(([,e])=>e.choice || (e.incoming&&!e.conflict));
        for(const [id,e] of choices) {
          if(initial.blocked.has(id))continue;
          if(!e.choice){S.choose(state,id,'remote');await save(state);}
          await S.finishChoice(state,id,{current:initial.rows.get(id)??null,apply,uuid,save});
        }
        if(state.import) {
          let count=0;
          const before=await snapshot();
          for(const [id,value] of state.import){
            const existing=before.rows.get(id)??null;
            if(before.blocked.has(id)||(!S.equal(existing,value)&&(existing!==null||state.entries[id]?.remote.revision>0))){
              count++;continue; // Guest originals remain, no overwriting evidence.
            }
            if(!S.equal(existing,value))await apply(id,value);
          }
          state.transferSkipped=count;delete state.import;await save(state);
        }
        ready=true;
      } catch(_) {
        error='Не удалось подтвердить локальные данные аккаунта. Ничего не отправлено. Статус можно проверить после перезагрузки.';
      } finally {migrating=false;update();}
    }
    async function turn() {
      if(!ready||!state.enabled||dead||migrating)return;
      error='';
      let view=await snapshot();
      if(dead)return;
      S.capture(state,view,uuid);
      await save(state); // no requests carrying content before the outbox commit
      if(view.blocked.size)error='Некоторые записи не удалось прочитать или они слишком большие. Эти данные не отправлены.';
      if(navigator.onLine===false)return;
      const rows=await session.provider.list({signal:controller.signal});
      if(dead||migrating||!state.enabled)return;
      // The learner may have typed while the download was running.
      view=await snapshot();
      if(dead)return;
      S.capture(state,view,uuid);
      for(const row of rows)S.receive(state,row);
      verified=true;
      await save(state);
      const pending=Object.entries(state.entries).filter(([id,e])=>e.pending&&!view.blocked.has(id)).slice(0,40);
      for(const [id,e] of pending){
        if(dead||migrating||!state.enabled)return;
        const sent=e.pending;
        const result=await session.provider.apply({id,...sent},{signal:controller.signal});
        if(dead)return;
        S.settle(state,id,sent,result);
        await save(state);
      }
    }
    function sync(){
      if(dead||!ready||!state?.enabled||migrating||running)return running||Promise.resolve();
      running=turn().catch(e=>{
        if(dead)return;
        error=e?.code==='signed_out' ? 'Нужно заново подтвердить вход. Локальные данные и очередь остаются на устройстве.' :
          e?.code==='not_allowed' ? 'Аккаунт пока не допущен к синхронизации. Данные остаются на устройстве.' :
          'Не удалось подтвердить синхронизацию. Локальная работа не удалена; попробуй позже.';
      }).finally(()=>{
        running=null;update();
        if(changedDuringRun){changedDuringRun=false;schedule(250);}
      });
      update();return running;
    }
    function schedule(delay=600){
      if(dead||migrating||!ready||!state?.enabled)return;
      if(running){changedDuringRun=true;return;}
      clearTimeout(timer);
      timer=setTimeout(()=>sync(),delay);
    }
    function begin(){
      window.addEventListener('online',reconnect);
      window.addEventListener('offline',update);
      document.addEventListener('visibilitychange',wake);
      window.addEventListener('pageshow',wake);
      period=setInterval(wake,25000);
      schedule(50);
    }
    const reconnect=()=>{update();schedule(50);};
    const wake=()=>{if(!document.hidden)schedule(50);};
    async function enable(){
      if(!ready||dead||migrating)return false;
      const before=state.enabled;
      state.enabled=true;
      try{await save(state);schedule(0);update();return true;}catch(_){state.enabled=before;throw Error('Cannot save consent');}
    }
    async function pause(){
      if(!ready||dead)return false;
      migrating=true;
      try{
        if(running)await running;
        state.enabled=false;await save(state);update();return true;
      }finally{migrating=false;}
    }
    async function decide(ids,choice,includeConflict=false) {
      if(!ready||dead||migrating)return false;
      migrating=true;
      try {
        if(running)await running;
        const view=await snapshot();
        S.capture(state,view,uuid);
        for(const id of ids){
          if(view.blocked.has(id))throw Error('Unconfirmed local data');
          const e=state.entries[id];
          if(e?.incoming||(includeConflict&&e?.conflict))S.choose(state,id,choice);
        }
        await save(state);
        return true;
      }finally{migrating=false;}
    }
    async function previewGuest(){
      let guest=guestStudyFactory();
      const [old,here]=await Promise.all([S.collect(native(),()=>guest.snapshotConfirmed()),snapshot()]);
      const copy=[];
      for(const [id,v] of old.rows)if(v!==null && !here.rows.has(id) && !here.blocked.has(id) && !state.entries[id]?.remote.revision)copy.push([id,v]);
      return {copy,skipped:old.rows.size-copy.length+old.blocked.size};
    }
    async function transfer(copy) {
      if(!ready||dead||migrating||!copy.length)return false;
      migrating=true;
      try {
        if(running)await running;
        const latest=await previewGuest();
        // Confirm only the exact preview, not any file or draft written afterward in a guest tab.
        if(!S.equal(latest.copy,copy))throw Error('Guest preview changed');
        state.import=copy;
        await save(state);
        return true;
      }finally{migrating=false;}
    }
    function close(){
      dead=true;controller.abort();clearTimeout(timer);clearInterval(period);
      window.removeEventListener('online',reconnect);
      window.removeEventListener('offline',update);
      document.removeEventListener('visibilitychange',wake);
      window.removeEventListener('pageshow',wake);
      // The lock is held until navigation closes this document; no account writes cross profiles.
      vault.close();
    }
    return {prepare,begin,schedule,status,sync,enable,pause,decide,previewGuest,transfer,close};
  }
  return {native,boot,create};
})();
