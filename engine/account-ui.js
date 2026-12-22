/* Account controls live inside the existing "Прогресс" settings tab. */
const SynAccountUI = (() => {
  'use strict';
  function mount(session,workspace) {
    if(!session?.provider)return;
    const host=document.getElementById('prefsCloudAccount'), provider=session.provider;
    if(!host)return;
    host.hidden=false;
    document.getElementById('prefsCloudClosed').hidden=true;
    const make=(tag,text)=>{const e=document.createElement(tag);if(text)e.textContent=text;return e;};
    const makeButton=(id,text,fn)=>{
      const b=make('button',text);b.id=id;b.type='button';b.className='fontbtn';b.onclick=fn;return b;
    };
    function reload(){location.reload();}
    function switchProfile(){
      // Hide the old editor before navigation; it is never reused in another owner's UI.
      document.body.inert=true; document.body.setAttribute('aria-busy','true'); reload();
    }
    const notice=make('p');
    notice.setAttribute('role','status');notice.id='prefsCloudNotice';
    if(!workspace){
      let mailing='', lastRequest=0, busy=false;
      host.innerHTML='<form id="prefsCloudMail" class="prefs-cloud-form" novalidate><label for="prefsCloudEmail">Электронная почта</label><input id="prefsCloudEmail" type="email" autocomplete="email" maxlength="254" spellcheck="false"><button class="fontbtn" type="submit">Получить код</button></form>'+
        '<form id="prefsCloudOtp" class="prefs-cloud-form" hidden novalidate><label for="prefsCloudCode">Шесть цифр из письма</label><input id="prefsCloudCode" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" spellcheck="false"><button class="fontbtn" type="submit">Войти</button></form>';
      host.prepend(make('p','Вход по коду доступен приглашённым участникам. Ничего из гостевого режима не переносится без твоего выбора.'));
      const mail=host.querySelector('#prefsCloudMail'), code=host.querySelector('#prefsCloudOtp'),
        address=host.querySelector('#prefsCloudEmail'), token=host.querySelector('#prefsCloudCode');
      host.append(notice);
      const extras=make('div');extras.className='prefs-actions';
      const resend=makeButton('prefsCloudResend','Отправить новый код',()=>deliver());
      const change=makeButton('prefsCloudChange','Другой адрес',()=>{mailing='';lastRequest=0;mail.hidden=false;code.hidden=true;extras.hidden=true;token.value='';notice.textContent='';address.focus();});
      extras.append(resend,change);extras.hidden=true;host.append(extras);
      if(session.notice) {
        notice.textContent=session.notice;
        const restart=makeButton('prefsCloudRetryEntry','Проверить вход снова',reload);
        const clear=makeButton('prefsCloudDropSession','Сбросить вход в этой вкладке',async()=>{await provider.logout();reload();});
        host.append(restart,clear);
      }
      function setBusy(v){
        busy=v;
        for(const button of [mail.querySelector('button'),code.querySelector('button'),resend,change])button.disabled=v;
      }
      async function deliver(){
        if(busy)return;
        if(mailing && Date.now()-lastRequest<60000){notice.textContent='Новый код можно запросить через минуту после предыдущего.';return;}
        const email=mailing||address.value.trim();
        setBusy(true);
        try {
          await provider.request(email);
          mailing=email;lastRequest=Date.now();code.hidden=false;mail.hidden=true;extras.hidden=false;
          token.value='';token.focus();
          notice.textContent='Если адрес допущен, письмо с кодом придёт на него. Проверь также папку «Спам».';
        } catch(e) {
          notice.textContent=e?.code==='invalid_email'?'Проверь адрес электронной почты.':
            e?.code==='rate_limit'?'Слишком много попыток. Подожди и попробуй снова.':
            e?.code==='not_allowed'?'Если адрес допущен, письмо с кодом придёт на него.':
            'Не удалось запросить код. Проверь связь и попробуй снова.';
        } finally {setBusy(false);}
      }
      mail.onsubmit=e=>{e.preventDefault();deliver();};
      code.onsubmit=async e=>{
        e.preventDefault();if(busy)return;
        const input=token.value.trim();
        if(!/^[0-9]{6}$/.test(input)){notice.textContent='Введи ровно шесть цифр из письма.';token.focus();return;}
        token.value='';setBusy(true);
        try{await provider.verify(mailing,input);switchProfile();}
        catch(e){
          notice.textContent=e?.code==='invalid_otp'?'Код неверный или уже истёк. Попробуй ещё раз или запроси новый.':
            e?.code==='rate_limit'?'Слишком много попыток. Подожди и попробуй снова.':
            'Не удалось подтвердить вход. Проверь связь и попробуй снова.';
          token.focus();
        }finally{setBusy(false);}
      };
      return;
    }
    // Old Gist credentials/import belong to the guest context. Explicit local export remains available.
    document.getElementById('prefsCloudLegacy').hidden=true;
    document.getElementById('importBtn').hidden=true;
    const who=make('p','Ты вошёл: '+session.owner.email);
    const explanation=make('p','Облако хранит отметки, черновики и очередь перепроверки. Звук, курсор, режимы подсказок, журнал разборов и GitHub Gist остаются в браузере. После закрытия вкладки может потребоваться код снова.');
    const syncStatus=make('p');syncStatus.id='prefsCloudSyncState';syncStatus.setAttribute('role','status');
    const actions=make('div');actions.className='prefs-actions';
    let busy=false, preview=null, conflictSignature='';
    const sync=makeButton('prefsCloudEnable','Включить синхронизацию',()=>action(async()=>{await workspace.enable();}));
    const now=makeButton('prefsCloudSyncNow','Проверить обновления',()=>action(()=>workspace.sync()));
    const stop=makeButton('prefsCloudPause','Приостановить на этом устройстве',()=>action(()=>workspace.pause()));
    const importButton=makeButton('prefsCloudImport','Посмотреть перенос из гостя',()=>action(async()=>{
      preview=await workspace.previewGuest();
      importSummary.textContent='Можно скопировать записей: '+preview.copy.length+'. Не трогаем действующие или недоступные записи: '+preview.skipped+'. Гостевая копия останется здесь.';
      importConfirm.hidden=!preview.copy.length;
    }));
    const applyAll=makeButton('prefsCloudApply','Открыть обновления',()=>action(async()=>{
      const ids=workspace.status().incoming;
      if(ids.length&&await workspace.decide(ids,'remote'))switchProfile();
    }));
    const logout=makeButton('prefsCloudLogout','Выйти на этом устройстве',()=>action(async()=>{
      workspace.close();
      await provider.logout();
      switchProfile();
    }));
    actions.append(sync,now,stop,applyAll,importButton,logout);
    const importSummary=make('p');importSummary.id='prefsCloudImportSummary';importSummary.setAttribute('role','status');
    const importConfirm=makeButton('prefsCloudImportConfirm','Скопировать в аккаунт',()=>action(async()=>{
      if(preview&&await workspace.transfer(preview.copy))switchProfile();
    }));importConfirm.hidden=true;
    const conflicts=make('div');conflicts.id='prefsCloudVersions';
    host.append(who,explanation,syncStatus,actions,importSummary,importConfirm,conflicts,notice);
    async function action(fn){
      if(busy)return;
      busy=true;notice.textContent='';paint();
      try{await fn();}catch(_){notice.textContent='Не удалось подтвердить действие. Оригиналы не заменены; попробуй позже.';}
      finally{busy=false;paint();}
    }
    function text(v){
      if(v===null)return 'Пусто · запись удалена или ещё не создана';
      return typeof v==='string'?v:JSON.stringify(v,null,2);
    }
    function version(root,headline,value){
      const label=make('p',headline), pre=make('pre');
      pre.textContent=text(value);pre.tabIndex=0;
      root.append(label,pre);
    }
    function recordLabel(id){
      if(id==='study:bundle')return 'Основы Swift: отметки и черновики';
      if(id==='review:queue')return 'Перепроверка';
      if(id.startsWith('pm.ans.')||id.startsWith('pm.redo.')||id.startsWith('pm.bankAns.')||id.startsWith('pm.rans.')||id.startsWith('pm.outAns.'))return 'Черновик '+id.split('.').slice(2).join(' · ');
      return 'Прогресс '+id.split('.').slice(1).join(' · ');
    }
    function showVersions(s){
      const shape=JSON.stringify([s.conflicts,s.archive]);
      if(shape===conflictSignature)return;
      conflictSignature=shape;conflicts.replaceChildren();
      for(const row of s.conflicts) {
        const d=make('details');d.append(make('summary','Две версии: '+recordLabel(row.id)));
        version(d,'На этом устройстве',row.local);version(d,'В облаке',row.other);
        const choice=make('div');choice.className='prefs-actions';
        for(const [kind,label] of [['local','Оставить эту версию'],['remote','Открыть облачную версию']]){
          choice.append(makeButton('prefsCloudChoice-'+kind+'-'+row.id,label,()=>action(async()=>{
            if(await workspace.decide([row.id],kind,true))switchProfile();
          })));
        }
        d.append(choice);conflicts.append(d);
      }
      if(s.archive.length){
        const bin=make('details');bin.append(make('summary','Сохранённые варианты на этом устройстве: '+s.archive.length));
        for(const row of s.archive) {
          const d=make('details');d.append(make('summary',recordLabel(row.id)));
          version(d,'Было на устройстве',row.local);version(d,'Было в облаке',row.other);bin.append(d);
        }
        conflicts.append(bin);
      }
    }
    function paint(){
      const s=workspace.status();
      let line='На устройстве · синхронизация выключена';
      if(!s.ready)line='Локальное хранилище аккаунта недоступно';
      else if(s.enabled && !s.online)line='Ждёт сети · синхронизация продолжится при подключении';
      else if(s.enabled && s.error)line='На устройстве · обновление не подтверждено';
      else if(s.enabled && (s.conflicts.length||s.incoming.length))line='Есть изменения · сравни версии или открой обновления';
      else if(s.enabled && (s.waiting||s.running||!s.verified))line='Проверяем синхронизацию…';
      else if(s.enabled)line='Синхронизировано · новых изменений нет';
      syncStatus.textContent=line+(s.error?' '+s.error:'')+
        (s.transferSkipped?' Пропущено при переносе: '+s.transferSkipped+'. Гостевой оригинал сохранён.':'');
      sync.hidden=s.enabled;now.hidden=stop.hidden=!s.enabled;applyAll.hidden=!s.incoming.length;
      for(const b of [sync,now,stop,importButton,importConfirm,applyAll])b.disabled=busy||!s.ready;
      logout.disabled=busy;showVersions(s);
    }
    document.addEventListener('syn:account-state',paint);
    paint();
  }
  return {mount};
})();
