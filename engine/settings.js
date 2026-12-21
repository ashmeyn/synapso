/* One native modal above the current screen (also above the introductory dialog).
 * Open/close never navigates the lesson or rebuilds an editor. */
const SynSettings=(()=>{
  function install(sfx,label){
    const $=id=>document.getElementById(id), d=$('settings'), sc=d.querySelector('.prefs-scroll');
    for(const id of ['themeBtn','strictBtn','ackBtn','ackExport']){
      const el=$(id);if(el)$('prefsLearning').append(el);
    }
    const names={
      map:'Низкие звуки карты меняются по мере прохождения тем. Внутри задания фон становится тише.',
      archive:'Два слоя мягкого дождя то усиливаются, то затихают. Вдали слышен ровный гул, изредка падают отдельные капли.',
      off:'Фон выключен. Клавиши и звуки интерфейса настраиваются отдельно.'
    };
    function sync(){
      label();
      $('prefsPowerState').textContent=sfx.on?'Включён':'Выключен';
      $('prefsPreset').value=sfx.preset;$('prefsKeys').value=sfx.keyProf;
      $('prefsDescription').textContent=names[sfx.preset];
      for(const [slider,output,value] of [['volAmb','prefsAmbOut',sfx.volAmb],['volFx','prefsFxOut',sfx.volFx]]){
        $(slider).value=value;$(output).textContent=Math.round(value*100)+'%';
        $(slider).setAttribute('aria-valuetext',Math.round(value*100)+' процентов');
      }
      const preview=$('prefsPreview');
      preview.disabled=sfx.preset==='off'||sfx.volAmb===0;
      preview.setAttribute('aria-pressed',String(sfx.previewing));
      preview.textContent=sfx.previewing?'Остановить пример':'Послушать 10 секунд';
      $('prefsAudioStatus').textContent=sfx.error||(sfx.previewing?'Играет пример. Общая настройка звука не меняется.':'');
    }
    document.addEventListener('syn:sound-state',sync);sync();
    $('prefsPreview').onclick=()=>sfx.preview();
    $('prefsPreset').onchange=e=>sfx.setPreset(e.target.value);
    $('prefsKeys').onchange=e=>sfx.setKeyProf(e.target.value);
    const sections=['sound','account','learning'];
    function paint(id){
      d.querySelectorAll('[data-section]').forEach(b=>b.dataset.section===id?b.setAttribute('aria-current','true'):b.removeAttribute('aria-current'));
    }
    sc.addEventListener('scroll',()=>{
      const top=sc.getBoundingClientRect().top+25;
      const last=sc.scrollTop>0 && Math.ceil(sc.scrollTop+sc.clientHeight)>=sc.scrollHeight-2;
      paint(last?'learning':sections.filter(id=>$('prefs-'+id).getBoundingClientRect().top<top).pop()||'sound');
    },{passive:true});
    d.querySelectorAll('[data-section]').forEach(b=>b.onclick=()=>{
      const id=b.dataset.section, h=$('prefs-'+id).querySelector('h3');
      h.focus({preventScroll:true});h.scrollIntoView({block:'start'});paint(id);
    });
    let focus=null,selection=null,origin=null,trigger=null,closing=false;
    const editing=el=>!!(el && (el.matches('textarea,input:not([type]),input[type=text],input[type=search]') || el.isContentEditable));
    const capture=el=>{
      focus=el;selection=null;
      if(editing(el) && typeof el.selectionStart==='number')selection=[el.selectionStart,el.selectionEnd,el.selectionDirection];
    };
    document.addEventListener('pointerdown',e=>{
      const b=e.target.closest?.('[data-prefs]');if(!b)return;
      origin=b; capture(editing(document.activeElement)?document.activeElement:b);
    },true);
    function open(b,push=true){
      if(d.open||closing)return;
      trigger=b; if(!origin || origin!==b)capture(b||document.activeElement);origin=null;
      if(push){try{if(!history.state?.synPrefs)history.pushState({...history.state,synPrefs:1},'');}catch(e){}}
      sync();d.showModal();sc.scrollTop=0;paint('sound');$('prefsTitle').focus({preventScroll:true});
    }
    function done(){
      sfx.endPreview();
      const f=focus?.isConnected && focus.getClientRects().length?focus:trigger;
      if(f?.isConnected){f.focus({preventScroll:true});if(f===focus && selection && f.setSelectionRange)f.setSelectionRange(...selection);}
      origin=focus=selection=trigger=null;
    }
    function close(){
      if(!d.open)return;
      d.close();done();
      if(history.state?.synPrefs){
        closing=true;
        try{history.back();}catch(e){try{const {synPrefs,...rest}=history.state;history.replaceState(rest,'');}catch(_){}closing=false;}
        // Sandboxed documents may have a replaced/disabled history.
        setTimeout(()=>{closing=false;},500);
      }
    }
    document.addEventListener('click',e=>{const b=e.target.closest?.('[data-prefs]');if(b){e.preventDefault();open(b);}});
    $('prefsClose').onclick=close;
    // Native Escape must not propagate into the underlying run/topic/intro handlers.
    d.addEventListener('keydown',e=>e.stopPropagation());
    d.addEventListener('cancel',e=>{e.preventDefault();close();});
    d.addEventListener('click',e=>{if(e.target!==d)return;const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();});
    window.addEventListener('popstate',e=>{
      closing=false;
      if(d.open && !e.state?.synPrefs){e.stopImmediatePropagation();d.close();done();}
      else if(!d.open && e.state?.synPrefs){e.stopImmediatePropagation();open(document.activeElement,false);}
    },true);
    window.addEventListener('pageshow',()=>{if(history.state?.synPrefs && !d.open)open(document.activeElement,false);});
  }
  return {install};
})();
