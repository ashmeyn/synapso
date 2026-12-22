/* Keep short Swift expressions whole. Break longer ones only at safe syntax boundaries. */
function readerSyntaxBreaks(value){
  const points=[];let quoted='',escape=false;
  for(let i=0;i<value.length;i++){
    const c=value[i];
    if(quoted){
      if(escape){escape=false;continue;}
      if(c==="\\"){escape=true;continue;}
      if(c===quoted)quoted="";
      continue;
    }
    if(c==='"'||c==="'"){quoted=c;continue;}
    if(c==="," && /\s/.test(value[i+1]||""))points.push(i+1);
    else if(c===" " && /^(?:=|\+=|\?\?) /.test(value.slice(i+1)))points.push(i);
  }
  if(!points.length && /^[\w]+\.[\w]+\.[\w(]+/.test(value)){
    points.push(value.lastIndexOf("."));
  }
  return points.filter((p,i)=>p>0&&p<value.length&&points.indexOf(p)===i);
}
function decorateReaderInline(root){
  for(const node of root.querySelectorAll("p code,li code,td code,th code")){
    if(node.classList.contains("reader-inline") || node.closest("pre"))continue;
    const value=node.textContent;
    node.classList.add("reader-inline");
    const isLong=value.length>=30;
    if(!isLong)continue;
    const inTable=!!node.closest("td,th");
    const cuts=readerSyntaxBreaks(value);
    if(!cuts.length){
      if(inTable){node.classList.add("reader-inline-table");continue;}
      const frame=document.createElement("span");
      frame.className="reader-expression-line";
      const sibling=node.nextSibling;
      const punctuation=sibling?.nodeType===3?sibling.data.match(/^[,.;:!?…]+/)?.[0]:null;
      node.before(frame);frame.append(node);
      if(punctuation){sibling.data=sibling.data.slice(punctuation.length);frame.append(punctuation);}
      if(value.length>34)frame.tabIndex=0;
      continue;
    }
    node.classList.add("reader-inline-flow");
    let from=0;const segments=[];
    for(const to of [...cuts,value.length]){
      if(from>0)segments.push(document.createElement("wbr"));
      const part=document.createElement("span");part.className="reader-inline-unit";
      part.textContent=value.slice(from,to);
      segments.push(part);from=to;
    }
    node.replaceChildren(...segments);
  }
}

/* Topic 2: one continuous reading view. Its local reading position is separate from course progress. */
function collectionsReadingLink(id){
  return id === "coll" ? '<button class="reading-launch" type="button" data-reading-topic="coll" aria-haspopup="dialog" aria-controls="collections-reader"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 5c-2-2-5-2-8-1v14c3-1 6-1 8 1 2-2 5-2 8-1V4c-3-1-6-1-8 1zm0 0v14" stroke-linejoin="round"/></svg><span><b>Разобраться подробнее</b><small>Глава 2 · режим чтения</small></span><i aria-hidden="true">→</i></button>' : "";
}
function collectionsReadingHTML(items,esc,hl,heading){
  return items.map(n=>{
    switch(n.t){
      case "p": return "<p>"+n.html+"</p>";
      case "heading": {
        const id=heading?.({...n,rank:4});
        return '<h4'+(id?' id="'+id+'" tabindex="-1"':'')+'>'+n.title+'</h4>';
      }
      case "section": {
        const h=n.rank===2?"h2":n.rank===3?"h3":"h4", id=heading?.(n);
        return '<section class="reader-part" data-reader-rank="'+n.rank+'"'+(n.title.startsWith("Попробовать самому")?' data-reader-try':'')+
          '><'+h+(id?' id="'+id+'" tabindex="-1"':'')+'>'+n.title+'</'+h+'>'+collectionsReadingHTML(n.body,esc,hl,heading)+'</section>';
      }
      case "swift": return '<pre class="lcode" tabindex="0" aria-label="Фрагмент Swift"><code>'+hl(n.text)+'</code></pre>';
      case "text": return '<pre class="reading-output" aria-label="Вывод примера">'+esc(n.text)+'</pre>';
      case "list": {
        const tag=n.start?"ol":"ul";
        return '<'+tag+(n.start?' start="'+n.start+'"':'')+'>'+n.items.map(x=>'<li>'+x+'</li>').join("")+'</'+tag+'>';
      }
      case "table": {
        const wide=n.head.length===3 && n.rows.some(r=>r.slice(1).every(s=>s.length>35));
        return '<div class="reading-table"'+(wide?' data-reader-wide':'')+' role="region" aria-label="Таблица примера" tabindex="0"><table><thead><tr>'+
          n.head.map(s=>'<th scope="col">'+s+'</th>').join("")+'</tr></thead><tbody>'+
          n.rows.map(row=>'<tr>'+row.map(s=>'<td>'+s+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>';
      }
      case "review": return '<div class="reading-review"><button class="reader-btn reader-check" type="button" data-reading-review="'+n.key+'" aria-expanded="false" aria-controls="reading-answer-'+n.key+'">Сверить после попытки</button><div class="reading-answer" id="reading-answer-'+n.key+'" hidden></div></div>';
      default: return "";
    }
  }).join("");
}
/* A display-only bookmark; not a pm.* key, not exported, and never opens a reader by itself. */
const COLLECTIONS_READER_POS="syn.reader-position.coll.v1";
function collectionsReaderPosition(){
  try{
    const p=JSON.parse(localStorage.getItem(COLLECTIONS_READER_POS)||"null");
    if(p?.version!==1 || typeof p.anchor!=="string" || p.anchor.length>110 ||
      (p.anchor!=="reader-title" && !p.anchor.startsWith("coll-reader-"))) return null;
    if(!Number.isFinite(p.top)||p.top<0||p.top>1000000||!Number.isFinite(p.offset)||p.offset< -500||
      !Number.isFinite(p.span)||p.span<1||p.span>1000000||p.offset>p.span) return null;
    return {version:1,anchor:p.anchor,offset:p.offset,span:p.span,top:p.top};
  }catch(_){ return null; }
}
let collectionsReadingClose;
function closeCollectionsReading(restoreFocus=false){ collectionsReadingClose?.(restoreFocus); }
function initCollectionsReading(pane,{content,canRead,goPractice,esc,hl}){
  const view=document.getElementById("collections-reader");
  if(!view || !content?.chapter?.length) return;
  const app=document.querySelector(".app"), article=view.querySelector("article"), scroller=view.querySelector(".reader-scroll");
  const toc=view.querySelector(".reader-toc"), toggle=view.querySelector("#reader-toc-toggle"), back=view.querySelector("#reader-back");
  const location=view.querySelector(".reader-location"), meter=view.querySelector(".reader-meter");
  const rail=view.querySelector(".reader-rail"), nextHead=view.querySelector("#reader-next-heading"), restore=view.querySelector(".reader-return-position");
  const desktop=matchMedia("(min-width:1000px)");
  const parts=["Основы","Углубление","Связь с курсом","Самопроверка","Источники"];
  const subsections=[
    [/^1\. Разложи/,"Сначала условие"],[/^2\. Array:/,"Array"],[/^3\. Dictionary:/,"Dictionary"],[/^4\. Set:/,"Set"],
    [/^5\. Собери/,"Собрать решение"],[/^6\. Пробный/,"Пробная копия"],[/^Самостоятельное задание:/,"Недавние файлы"]
  ];
  const quickLabels=new Set(["Array","Dictionary","Set"]);
  const practice='<button class="reader-btn reader-practice" type="button" data-reading-practice>К обычной практике <span aria-hidden="true">→</span></button>';
  const entry='button[data-reading-topic="coll"]';
  const jump=(id,label,cls='reader-index-link')=>'<button class="'+cls+'" type="button" data-reader-jump="'+id+'">'+label+'</button>';
  let saved=collectionsReaderPosition(), lastLayout=null, peek=null, peekBookmark=null, peekAdopted=false, intendedTop=null, realScrollUntil=0;
  let opener, wasInert=false, waypoints=[], headings=[], title, frame=0, saveTimer=0, width=0, marker="";
  const maxScroll=()=>Math.max(0,scroller.scrollHeight-scroller.clientHeight);
  const number=val=>Math.max(0,Math.min(maxScroll(),val));
  const contentY=(node,top=scroller.getBoundingClientRect().top,y=scroller.scrollTop)=>y+node.getBoundingClientRect().top-top;

  function setToc(show, focusToggle=false){
    toc.hidden=!show; toggle.setAttribute("aria-expanded",String(show));
    if(show) toc.scrollTop=0;
    if(focusToggle) (desktop.matches?(nextHead.disabled?back:nextHead):toggle).focus({preventScroll:true});
  }
  function capture(){
    const y=scroller.scrollTop, root=scroller.getBoundingClientRect().top;
    const stops=[title,...headings];
    let index=0, start=contentY(title,root,y);
    for(let i=1;i<stops.length;i++){
      const n=contentY(stops[i],root,y);
      if(n>y+18) break;
      index=i;start=n;
    }
    const end=stops[index+1]?contentY(stops[index+1],root,y):scroller.scrollHeight;
    return {version:1,anchor:stops[index].id,offset:Math.round(y-start),span:Math.max(1,Math.round(end-start)),top:Math.round(y)};
  }
  function fromPosition(p){
    if(!p || p.top===0) return 0;
    const stops=[title,...headings], index=stops.findIndex(n=>n.id===p.anchor);
    if(index<0) return 0; // Invalid or removed anchor must not bring the reader to an arbitrary place.
    const start=contentY(stops[index]);
    const end=stops[index+1]?contentY(stops[index+1]):scroller.scrollHeight;
    const span=Math.max(1,end-start);
    const offset=p.offset<=0 || Math.abs(span-p.span)<3 ? p.offset : (p.offset/p.span)*span;
    return number(start+offset);
  }
  function move(top){
    intendedTop=number(top);realScrollUntil=0;scroller.scrollTop=intendedTop;
    lastLayout=capture();schedule();
  }
  function storePosition(p){
    const value=JSON.stringify(p);
    if(value===JSON.stringify(saved))return;
    saved=p; // Store denial/quota still leaves a usable bookmark in this open tab.
    try{localStorage.setItem(COLLECTIONS_READER_POS,value);}catch(_){}
  }
  function persist(){
    if(saveTimer){clearTimeout(saveTimer);saveTimer=0;}
    if(view.hidden || !canRead())return;
    // A ToC/next-heading tour isn't a new reading place until there is deliberate scrolling there.
    storePosition(peek && !peekAdopted ? (peekBookmark||peek) : capture());
  }
  function queuePosition(){
    clearTimeout(saveTimer);
    saveTimer=setTimeout(persist,180);
  }
  function realScroll(){ realScrollUntil=performance.now()+1200; }
  function didScroll(){
    schedule();
    const actual=scroller.scrollTop;
    const fromControl=intendedTop!==null && Math.abs(actual-intendedTop)<2;
    if(!fromControl){
      intendedTop=null;
      if(peek && performance.now()<realScrollUntil)peekAdopted=true;
    }
    if(!fromControl && (!peek || peekAdopted))queuePosition();
  }
  function nextHeading(){
    const y=scroller.scrollTop, root=scroller.getBoundingClientRect().top;
    return headings.find(n=>{
      const t=contentY(n,root,y);
      return t>y+48 && number(t-15)>y+4;
    });
  }
  function sync(){
    frame=0;
    if(view.hidden) return;
    const rect=scroller.getBoundingClientRect();
    let part=null;
    for(const n of waypoints){
      if(n.node.getBoundingClientRect().top<=rect.top+48) part=n;
      else break;
    }
    const label=part?.crumb || part?.label || "Глава 02";
    nextHead.disabled=!nextHeading();
    if(location.textContent!==label){location.textContent=label;location.title=label;}
    const active=part?.id || "reader-title";
    if(active!==marker){
      marker=active;
      for(const k of view.querySelectorAll(":is(.reader-toc,.reader-rail) .reader-index-link")){
        if(k.dataset.readerJump===active) k.setAttribute("aria-current","location");
        else k.removeAttribute("aria-current");
      }
    }
    lastLayout=capture();
    meter.style.transform="scaleX("+Math.max(0,Math.min(1,scroller.scrollTop/Math.max(1,maxScroll())))+")";
  }
  function schedule(){ if(!view.hidden && !frame) frame=requestAnimationFrame(sync); }
  function jumpTo(id){
    const target=[title,...headings].find(n=>n.id===id);
    if(!target) return;
    setToc(false);
    const top=id==="reader-title"?0:number(contentY(target)-15);
    if(Math.abs(top-scroller.scrollTop)>30){
      if(!peek || peekAdopted) peekBookmark=capture();
      if(!peek){peek=peekBookmark;restore.hidden=false;}
      peekAdopted=false;
      storePosition(peekBookmark);
    }
    move(top);
    target.focus({preventScroll:true});
  }
  function open(button){
    if(!view.hidden || !canRead()) return;
    const groups=[], slots=[], quick=[], useIds=new Map();
    const chapter=collectionsReadingHTML(content.chapter,esc,hl,n=>{
      const slug=n.title.replace(/<[^>]+>/g,"").normalize("NFKC").toLowerCase().replace(/[^a-zа-яё0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,80)||"раздел";
      const i=useIds.get(slug)||0;
      useIds.set(slug,i+1);
      const id="coll-reader-"+slug+(i?"-"+(i+1):"");
      if(n.rank===2){
        const index=groups.length, label=parts[index] || n.title;
        const g={id,label,children:[]};
        groups.push(g);slots.push(g);
      }else if(n.rank===3){
        const sub=subsections.find(([rx])=>rx.test(n.title));
        if(sub){
          const label=sub[1],g=groups[groups.length-1],s={id,label,crumb:(g?.label||"Глава 02")+" · "+label};
          g?.children.push(s);slots.push(s);
          if(quickLabels.has(label))quick.push(s);
        }
      }
      return id;
    });
    const mainLinks=quick.map(g=>jump(g.id,g.label,"reader-shortcut")).join('<span aria-hidden="true">→</span>');
    article.innerHTML='<header class="reader-intro"><div class="reader-eyebrow"><i aria-hidden="true"></i> ГЛАВА 02 <span>·</span> УГЛУБЛЁННАЯ ТЕОРИЯ</div><h1 id="reader-title" tabindex="-1">Array, Dictionary и Set</h1></header>'+
      '<nav class="reader-way-start" aria-label="Быстрые переходы">'+mainLinks+'</nav>'+
      chapter+'<footer class="reader-end">'+practice+'</footer>';
    decorateReaderInline(article);
    const outline=jump("reader-title","Начало главы")+
      groups.map((g,i)=>jump(g.id,(i<3?'<span class="reader-number">0'+(i+1)+'</span>':"")+g.label)+
        g.children.map(s=>jump(s.id,s.label,"reader-index-link reader-way-sub")).join("")).join("");
    toc.innerHTML='<div class="reader-toc-inner"><div class="reader-sheet-head"><span>Оглавление</span><button class="reader-btn" type="button" data-reader-close-toc aria-label="Закрыть оглавление">×</button></div>'+
      outline+'<div class="reader-toc-end">'+practice+'</div></div>';
    rail.innerHTML='<p class="reader-toc-caption">СОДЕРЖАНИЕ · ГЛАВА 02</p>'+outline+'<div class="reader-toc-end">'+practice+'</div>';
    waypoints=slots.map(g=>({...g,node:document.getElementById(g.id)}));
    headings=[...article.querySelectorAll("h2[id],h3[id],h4[id]")];
    title=article.querySelector("#reader-title");
    peek=null;peekBookmark=null;peekAdopted=false;restore.hidden=true;
    marker="";opener=button;wasInert=app.inert;
    app.inert=true;view.hidden=false;setToc(false);width=scroller.clientWidth;
    move(fromPosition(saved));
    (scroller.scrollTop>0?scroller:title).focus({preventScroll:true});
  }
  function close(restoreFocus){
    if(view.hidden) return;
    persist();
    if(frame){ cancelAnimationFrame(frame);frame=0; }
    view.hidden=true;setToc(false);article.replaceChildren();toc.replaceChildren();rail.replaceChildren();
    waypoints=[];headings=[];title=null;peek=null;peekBookmark=null;peekAdopted=false;restore.hidden=true;lastLayout=null;
    app.inert=wasInert;
    if(restoreFocus && opener?.isConnected && !pane.hidden) opener.focus({preventScroll:true});
    opener=null;
  }
  collectionsReadingClose=close;
  pane.addEventListener("click",e=>{
    const button=e.target.closest?.(entry);
    if(button) open(button);
  });
  back.addEventListener("click",()=>close(true));
  toggle.addEventListener("click",()=>{ if(canRead()&&!desktop.matches) setToc(toc.hidden); });
  scroller.addEventListener("scroll",didScroll,{passive:true});
  for(const name of ["wheel","touchmove","pointerdown"])scroller.addEventListener(name,realScroll,{passive:true});
  window.addEventListener("resize",()=>{
    if(view.hidden)return;
    const w=scroller.clientWidth;
    if(Math.abs(w-width)>2 && lastLayout)move(fromPosition(lastLayout));
    width=w;schedule();
  });
  window.addEventListener("pagehide",persist);
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden")persist();});
  desktop.addEventListener("change",()=>{if(!view.hidden) setToc(false,!toc.hidden);});
  nextHead.addEventListener("click",()=>{
    if(!canRead())return;
    const target=nextHeading();
    if(target)jumpTo(target.id);
  });
  restore.addEventListener("click",()=>{
    if(!peek || !canRead())return;
    const top=fromPosition(peek);
    peek=null;peekBookmark=null;peekAdopted=false;restore.hidden=true;setToc(false);
    move(top);scroller.focus({preventScroll:true});persist();
  });
  view.addEventListener("focusin",e=>{
    if(!toc.hidden && !toc.contains(e.target) && !toggle.contains(e.target)) setToc(false);
  });
  view.addEventListener("click",e=>{
    if(!canRead()){ close(false);return; }
    if(e.target.closest?.("[data-reading-practice]")){
      close(false);goPractice();return;
    }
    if(e.target.closest?.("[data-reader-close-toc]")){ setToc(false,true);return; }
    const q=e.target.closest?.("[data-reader-jump]");
    if(q){ jumpTo(q.dataset.readerJump);return; }
    if(!toc.hidden && !toc.contains(e.target) && !toggle.contains(e.target))setToc(false);
    const button=e.target.closest?.("[data-reading-review]");
    if(!button)return;
    const answer=button.nextElementSibling,show=answer.hidden;
    answer.hidden=!show;
    answer.innerHTML=show?collectionsReadingHTML(content.reviews[button.dataset.readingReview],esc,hl):"";
    if(show)decorateReaderInline(answer);
    button.setAttribute("aria-expanded",String(show));
    button.textContent=show?"Скрыть разбор":"Сверить после попытки";
    schedule();
  });
  document.addEventListener("keydown",e=>{
    if(view.hidden || document.querySelector("dialog[open]"))return;
    if(scroller.contains(e.target) && ["ArrowUp","ArrowDown","PageUp","PageDown","Home","End"," "].includes(e.key))realScroll();
    if(e.key==="Escape"){
      e.preventDefault();e.stopImmediatePropagation();
      if(toc.hidden)close(true);else setToc(false,true);
    }
    if(e.key==="Tab"){
      const stops=[...view.querySelectorAll('button:not(:disabled),a[href],[tabindex="0"]')].filter(n=>n.getClientRects().length);
      const first=stops[0],last=stops[stops.length-1],active=document.activeElement;
      if((!view.contains(active)) || (e.shiftKey?active===first:active===last)){
        e.preventDefault();(e.shiftKey?last:first)?.focus();
      }
    }
  },true);
}
