/* Practice review plans. The existing miss records stay in pm.back; this module never grades an answer. */
(function(root){
  "use strict";
  const token = value => typeof value==="string" && /^[a-z0-9][a-z0-9._-]{0,95}$/i.test(value);
  function idOf(item) {
    if(!item || !token(item.t) || !token(item.ref)) return null;
    if(item.k==="s") return "s:"+item.t+":"+item.ref;
    if(item.k==="b") return "b:"+item.ref; // One bank exercise can appear under multiple topics.
    return null;
  }
  const time = value => Number.isFinite(value) && value>=0;
  const object = value => value && typeof value==="object" && !Array.isArray(value) ? value : {};
  const labels = Object.freeze({
    no:"После «Нет» или «Не знаю»",
    partial:"Ответ был частичным",
    aided:"Была подсказка, проверка или опора на ключ",
    reinforce:"«Вспомнил» · для закрепления"
  });
  const cleanId = value => typeof value==="string" && /^(s:[a-z0-9._-]{1,96}:[a-z0-9._-]{1,96}|b:[a-z0-9._-]{1,96})$/i.test(value);
  function read(value) {
    const src=object(value), plans=Object.create(null), drafts=Object.create(null), aided=Object.create(null);
    for(const [id,p] of Object.entries(object(src.plans))) {
      if(id===idOf(p) && time(p.at) && time(p.next) && Object.hasOwn(labels,p.reason)) plans[id]=p;
    }
    for(const [id,text] of Object.entries(object(src.drafts))) {
      if(cleanId(id) && typeof text==="string" && text.length<=4000) drafts[id]=text;
    }
    for(const [id,flag] of Object.entries(object(src.aided))) {
      if(cleanId(id) && flag===true) aided[id]=true;
    }
    return {plans,drafts,aided};
  }
  function gradeReason(grade, helped) {
    if(grade==="no") return "no";
    if(grade==="part") return "partial";
    return grade==="ok" ? (helped===true ? "aided" : "reinforce") : null;
  }
  function delay(reason) { return reason==="reinforce" ? 3 : 1; }
  function latestBack(back, available=()=>true) {
    const seen=new Map();
    for(const [key,e] of Object.entries(object(back))) {
      const id=idOf(e);
      if(!id || !time(e.at) || !time(e.next) || !available(e)) continue;
      const prev=seen.get(id);
      // A newer occurrence (even closed) wins so an old alias cannot return on the next visit.
      const progress=e=>(e.done?100:0)+(Number.isFinite(e.ok)?e.ok:0);
      if(!prev || e.at>prev.at || (e.at===prev.at && progress(e)>progress(prev)))
        seen.set(id,{...e,id,key,source:"back",reason:"no"});
    }
    return seen;
  }
  function rows(back, local, available=()=>true) {
    const out=latestBack(back,available);
    for(const [id,p] of Object.entries(read(local).plans)) {
      const old=out.get(id);
      if(available(p) && (!old || (old.done && p.at>old.done)))
        out.set(id,{...p,id,source:"local"});
    }
    return [...out.values()].filter(e=>!e.done).sort((a,b)=>a.next-b.next || b.at-a.at || a.id.localeCompare(b.id));
  }
  const api=Object.freeze({idOf,read,labels,gradeReason,delay,latestBack,rows});
  if(typeof module!=="undefined" && module.exports)module.exports=api; else root.SynReview=api;
})(typeof self!=="undefined"?self:this);
