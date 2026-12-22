/* The document's cursor cannot paint over a native dialog. In settings only,
 * use a decoration in that same top layer. The native pointer is hidden only
 * on the exact element for which this decoration is visible. */
const SynPointer=(()=>{
  let style='synapso';
  try{if(localStorage.getItem('syn.cursor')==='native')style='native';}catch(e){}
  const fine=window.matchMedia('(any-pointer: fine)');
  const enabled=()=>style==='synapso' && fine.matches;
  function set(value){
    const val=value==='native'?'native':'synapso';
    if(val===style)return;
    style=val;try{localStorage.setItem('syn.cursor',val);}catch(e){}
    document.dispatchEvent(new Event('syn:cursor-style'));
  }
  function mount(dialog,chooser){
    chooser.value=style;
    chooser.addEventListener('change',()=>set(chooser.value));
    if(document.documentElement.classList.contains('phone'))return;
    const sprite=document.createElement('span');
    sprite.className='prefs-pointer';sprite.hidden=true;sprite.setAttribute('aria-hidden','true');
    sprite.innerHTML='<i></i><i></i><i></i><i></i><b></b>';
    dialog.append(sprite);
    let sample=null,current=null,down=false;
    const native='select, textarea, input:not([type=range]), [contenteditable], [disabled], .note, section p, [data-native-pointer]';
    function clear(){
      if(current){current.removeAttribute('data-prefs-pointer-hit');current=null;}
      sprite.hidden=true;
    }
    function forget(){sample=null;down=false;clear();}
    function draw(){
      if(!sample || !dialog.open || !enabled()){clear();return;}
      const {x,y}=sample,box=dialog.getBoundingClientRect();
      if(x<=box.left||x>=box.right||y<=box.top||y>=box.bottom){clear();return;}
      const hit=document.elementFromPoint(x,y);
      if(!hit||!dialog.contains(hit)||hit.closest(native)){clear();return;}
      const ctl=hit.closest('button:not(:disabled),a[href]'),r=ctl?.getBoundingClientRect();
      const surround=Boolean(r && r.width<=240 && r.height<=60 &&
        r.left>box.left+3&&r.right<box.right-3&&r.top>box.top+3&&r.bottom<box.bottom-3);
      let cw=28,ch=28,ox=x,oy=y;
      if(surround){cw=r.width+8;ch=r.height+8;ox=r.left+r.width/2;oy=r.top+r.height/2;}
      if(current!==hit){clear();current=hit;hit.setAttribute('data-prefs-pointer-hit','');}
      sprite.style.width=cw+'px';sprite.style.height=ch+'px';
      sprite.style.transform='translate3d('+(ox-cw/2)+'px,'+(oy-ch/2)+'px,0) scale('+(down?.91:1)+')';
      sprite.classList.toggle('aim',Boolean(ctl) || hit.matches('input[type=range]'));
      sprite.hidden=false;
    }
    function point(e){
      if(e.pointerType!=='mouse'){forget();return;}
      sample={x:e.clientX,y:e.clientY};draw();
    }
    document.addEventListener('pointermove',point,{capture:true,passive:true});
    document.addEventListener('pointerover',point,{capture:true,passive:true});
    document.addEventListener('pointerdown',e=>{down=e.button===0;point(e);},{capture:true,passive:true});
    document.addEventListener('pointerup',e=>{down=false;point(e);},{capture:true,passive:true});
    document.addEventListener('pointercancel',forget,{capture:true,passive:true});
    document.documentElement.addEventListener('pointerleave',forget,{passive:true});
    dialog.addEventListener('scroll',draw,{capture:true,passive:true});
    dialog.addEventListener('click',draw);
    window.addEventListener('resize',draw);
    window.addEventListener('blur',forget);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)forget();});
    document.addEventListener('syn:cursor-style',draw);
    fine.addEventListener?.('change',draw);
    new MutationObserver(draw).observe(dialog,{attributes:true,attributeFilter:['open']});
  }
  return {enabled,mount};
})();
