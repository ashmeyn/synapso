/* A bounded local skill check. Raw fields stay in the form, never in the evidence record. */
(function(root){
  "use strict";
  const KEY="syn.skillEvidence.v1"; // deliberately outside pm.* (including older release exporters)
  const HOUR=3600000, CONDITIONS=new Set(["independent","assisted","unknown"]);
  const object=x=>x!==null && typeof x==="object" && !Array.isArray(x);
  function entriesOf(def){ return [...Object.values(def.skills).flatMap(s=>s.cases),def.oral]; }
  const timestamp=x=>Number.isSafeInteger(x) && x>0 && x<8e15;
  function cleanResult(x){
    return object(x) && timestamp(x.at) && typeof x.correct==="boolean" &&
      CONDITIONS.has(x.condition) ? {at:x.at,correct:x.correct,condition:x.condition} : null;
  }
  function read(def,value){
    const blank={version:def.version,cases:{}};
    if(value===null) return blank;
    if(!object(value) || value.version!==def.version || !object(value.cases)) return null;
    for(const {id} of entriesOf(def)){
      if(!Object.hasOwn(value.cases,id)) continue;
      const e=value.cases[id];
      if(!object(e)) return null;
      const row={help:e.help===true,unknown:e.unknown===true,issued:e.issued===true};
      for(const field of ["prediction","cause"]){
        if(!Object.hasOwn(e,field)) continue;
        const clean=cleanResult(e[field]);
        if(!clean) return null;
        row[field]=clean;
      }
      if(row.cause && (!row.prediction || row.cause.at<row.prediction.at)) return null;
      blank.cases[id]=row; // discard any unrecognised values, including raw answers
    }
    return blank;
  }
  function revise(def,value,id,action,at){
    const model=read(def,value);
    if(!model || !entriesOf(def).some(t=>t.id===id)) return null;
    const row=model.cases[id] ||= {help:false,unknown:false,issued:false};
    if(["help","unknown","issued"].includes(action.kind)){ row[action.kind]=true; return model; }
    if(!["prediction","cause"].includes(action.kind) || typeof action.correct!=="boolean" ||
       !timestamp(at)) return null;
    if(row[action.kind]) return model; // repeat clicks and reloads cannot replace the sealed first answer
    if(action.kind==="cause" && (!row.prediction || at<row.prediction.at)) return null;
    row[action.kind]={at,correct:action.correct,condition:row.help?"assisted":row.unknown?"unknown":"independent"};
    return model;
  }
  function proof(row){
    return !!row?.prediction?.correct && !!row.cause?.correct &&
      row.prediction.condition==="independent" && row.cause.condition==="independent";
  }
  function progress(def, topic, model){
    const {cases}=def.skills[topic], rows=model?.cases || {};
    const earned=cases.slice(0,-1).map(({id})=>rows[id]).filter(proof).map(x=>x.cause.at).sort((a,b)=>a-b);
    const late=rows[cases.at(-1).id], due=earned.length<2 ? null : earned[1]+def.pauseHours*HOUR;
    return {count:earned.length, due, retained:due!==null && proof(late) && late.prediction.at>=due};
  }
  function contract(example){
    return {kind:"fields",fields:example.outputs.map(([type,expected],i)=>({
      id:"out"+(i+1),type,expected,allowEmpty:type==="text"
    })).concat(example.type ? [{id:"swiftType",type:"text",expected:example.type[1]}] : [])};
  }
  // An arbitrary explanation is explicitly outside automatic evaluation, not an incorrect answer.
  const unverified="Текст своими словами не проверен. Сайт не может надёжно оценить свободное объяснение. Это не ошибка.";
  function mount({def, panel, display, el, esc, action, assess, storage, markVisible}){
    let active=false, failed=false;
    const volatile=new Map();
    const load=()=>{try{return read(def,JSON.parse(storage.getItem(KEY)));}catch{return null;}};
    function change(id,op){
      const base=load(), next=base && revise(def,base,id,op,Date.now());
      if(next){
        try{ storage.setItem(KEY,JSON.stringify(next)); return next; }
        catch(e){ /* the current form still works, but never claims a persisted proof */ }
      }
      if(op.kind==="help" || op.kind==="unknown") volatile.set(id,op.kind==="help"?"help":volatile.get(id)||"unknown");
      failed=true;
      return null;
    }
    const warn="Не удалось записать проверку на этом устройстве. Обычный прогресс и черновик не менялись.";
    const note=(id, text)=>{const target=el(id); if(target) target.textContent=text;};
    function stateText(topic,model){
      if(!model) return "Не удалось прочитать локальные отметки; новые доказательства не засчитаны.";
      if(topic==="oral") return model.cases[def.oral.id]?.prediction?.correct && model.cases[def.oral.id]?.cause?.correct
        ? "На одном примере подтверждена причина подстановки. Остальной текст не проверен."
        : "Свободный текст не оценивается. Можно проверить одну мысль на примере.";
      const p=progress(def,topic,model);
      const first=p.count>=2 ? "Есть "+(p.count===2?"два":"три")+" разных примера без подсказок в Synapso." :
        p.count===1 ? "Есть один верный пример без подсказок в Synapso; для подтверждения нужен ещё один." :
        "Пока нет подтверждённого примера без подсказок в Synapso.";
      if(p.retained) return first+" После паузы правило применено на другом примере.";
      if(!p.due) return first;
      const late=model.cases[def.skills[topic].cases.at(-1).id];
      if(late?.cause) return first+" После паузы пока нет подтверждения без разбора.";
      const date=new Intl.DateTimeFormat("ru",{dateStyle:"medium",timeStyle:"short"}).format(new Date(p.due));
      return first+(Date.now()>=p.due ? " Доступен отдельный пример после паузы." :
        " Отдельный пример после "+date+" по времени устройства.");
    }
    function available(topic,model){
      if(topic==="oral") return [def.oral];
      const examples=def.skills[topic].cases, candidate=progress(def,topic,model);
      return candidate.due!==null && Date.now()>=candidate.due ? [examples.at(-1),...examples.slice(0,-1)] : examples.slice(0,-1);
    }
    function open(topic,{exposure=()=>null, advance=()=>{}}={}){
      if(topic!=="oral" && !Object.hasOwn(def.skills,topic)) return;
      failed=false; active=true;
      const label=topic==="oral" ? "Одна мысль из твоего объяснения" : def.skills[topic].label;
      const first=topic==="oral" ? def.oral : def.skills[topic].cases[0];
      const finish=()=>{panel.close(); advance();};
      const currentExposure=example=>{
        const flag=volatile.get(example.id) || (example.id===first.id && topic!=="oral" ? exposure() : null);
        if(flag) change(example.id,{kind:flag});
      };
      const incomplete=(example,model)=>!model?.cases[example.id]?.cause && !model?.cases[example.id]?.help;
      function menu(){
        const model=load(), options=available(topic,model);
        display("ПРОВЕРКА НАВЫКА",label,
          `<p id="evidenceState" role="status">${esc(stateText(topic,model))}</p>
          <p>Проверяем ответы на разные примеры, а не просим оценить память. Отметки работают только здесь, на этом устройстве.</p>
          <div class="learn-actions">${options.map(x=>action("evidence-"+x.id,x.title)).join("")}
          ${action("evidenceAdvance","К следующей ступени",true)}</div>`);
        options.forEach(x=>{el("evidence-"+x.id).onclick=()=>show(x);});
        el("evidenceAdvance").onclick=finish;
      }
      function show(example){
        if(!available(topic,load()).some(x=>x.id===example.id)) return menu();
        currentExposure(example);
        change(example.id,{kind:"issued"});
        const initial=load()?.cases[example.id];
        const fields=contract(example);
        const labels=Object.fromEntries(fields.fields.map((f,i)=>[f.id,f.id==="swiftType"?"Тип "+example.type[0]:"Строка "+(i+1)]));
        const markup=fields.fields.map(f=>{
          const name="evidence-"+f.id;
          const control=f.type==="boolean" ?
            `<select id="${name}"><option value="">Не выбрано</option><option>true</option><option>false</option></select>` :
            `<input id="${name}" maxlength="80" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"${f.type==="integer"?' inputmode="numeric"':''}>`;
          return `<div class="ev-field"><label for="${name}">${esc(labels[f.id])}</label>${control}
            ${f.allowEmpty?`<label class="ev-check"><input id="${name}-empty" type="checkbox"> Печатается пустая строка</label>`:""}
            <small id="${name}-status"></small></div>`;
        }).join("");
        display("ПРОВЕРКА НАВЫКА",example.title,
          `${topic==="oral"?`<p>${esc(unverified)}</p>`:""}
          <p>Не запускай код. Укажи результат каждого print по порядку${example.type?" и тип "+esc(example.type[0]):""}.</p>
          <pre class="ev-code" tabindex="0" aria-label="Swift">${esc(example.code)}</pre>
          <form id="evidenceForm" class="ev-form" novalidate>${markup}
            <div class="learn-actions"><button type="submit" class="learn-primary">Проверить прогноз</button></div></form>
          <p id="evidenceResult" role="status" tabindex="-1"></p>
          <div id="evidenceCause" hidden>
            <form id="evidenceCauseForm"><fieldset><legend id="evidenceReasonHeading" tabindex="-1">${esc(example.reason.question)}</legend>
              ${example.reason.choices.map((x,i)=>`<label class="ev-check"><input type="radio" name="evidenceReason" value="${i}"> ${esc(x)}</label>`).join("")}</fieldset>
              <div class="learn-actions"><button type="submit" class="learn-primary">Проверить причину</button></div>
            </form>
            <p id="evidenceCauseStatus" role="status" tabindex="-1"></p>
          </div>
          <div id="evidenceKeyBox" hidden></div>
          <p id="evidenceState" role="status">${esc(stateText(topic,load()))}</p>
          <p class="ev-detail">Сохраняется только отметка проверки, не содержимое полей. Старые отметки не меняются.</p>
          <div class="learn-actions">
            ${action("evidenceKey","Показать разбор")}
            ${topic==="oral"?"":action("evidenceOther","Другой пример")}
            ${action("evidenceAdvance","К следующей ступени")}
          </div>`);
        const form=el("evidenceForm"), cause=el("evidenceCause"), causeForm=el("evidenceCauseForm");
        let matches=!!initial?.prediction?.correct, opened=false;
        if(matches){
          form.hidden=true; cause.hidden=false;
          note("evidenceResult","Прогноз уже совпал. Причина проверяется отдельно.");
        }
        if(initial?.cause?.correct){
          causeForm.hidden=true;
          note("evidenceCauseStatus","Причина в этом примере уже совпала.");
        }
        if(failed) note("evidenceState",warn);
        for(const f of fields.fields){
          const key="evidence-"+f.id, empty=el(key+"-empty");
          if(empty) empty.onchange=()=>{el(key).disabled=empty.checked;};
        }
        function save(op){
          currentExposure(example);
          const model=change(example.id,op);
          note("evidenceState",model && !failed ? stateText(topic,model):warn);
          markVisible(topic);
          return model;
        }
        form.onsubmit=e=>{
          e.preventDefault();
          if(opened || matches) return;
          const values={}, format=new Set();
          for(const f of fields.fields){
            const key="evidence-"+f.id, value=el(key).value;
            if(el(key+"-empty")?.checked) values[f.id]="";
            else if(value!=="") values[f.id]=value;
            // Literal integer console output cannot spell zero with a minus.
            if(f.type==="integer" && value==="-0") format.add(f.id);
          }
          const result=assess(fields,values);
          if(!result.fields){note("evidenceResult","Не удалось проверить этот прогноз. Можно продолжить.");return;}
          const need=result.fields.filter(x=>x.status==="missing" || x.status==="format-difference" || format.has(x.id));
          if(need.length){
            note("evidenceResult","Заполни или проверь формат: "+need.map(x=>labels[x.id]).join(", ")+". Это ещё не попытка.");
            return;
          }
          result.fields.forEach(x=>note("evidence-"+x.id+"-status",x.status==="matched"?"Совпало.":"Не совпало."));
          matches=result.status==="matched";
          const model=save({kind:"prediction",correct:matches}), first=model?.cases[example.id]?.prediction;
          const condition=first?.condition==="assisted"?" До ответа был открыт разбор или подсказка.":first?.condition==="unknown"?" Условия первой попытки неизвестны.":"";
          note("evidenceResult",(matches?"Прогноз совпал. Осталось проверить причину.":
            "Отмечено, какие поля отличаются. Можно исправить ответ или перейти дальше.")+condition);
          cause.hidden=!matches;
          if(matches){
            [...form.elements].forEach(field=>{field.disabled=true;});
            el("evidenceReasonHeading").focus({preventScroll:true});
          }
        };
        causeForm.onsubmit=e=>{
          e.preventDefault();
          if(opened || !matches) return;
          const selected=causeForm.querySelector('input:checked');
          if(!selected){note("evidenceCauseStatus","Сначала выбери причину.");return;}
          const correct=Number(selected.value)===example.reason.correct;
          const model=save({kind:"cause",correct}), first=model?.cases[example.id];
          const conditions=[first?.prediction?.condition,first?.cause?.condition];
          const qualifier=!model ? "" : conditions.includes("assisted") ? " Был открыт разбор или подсказка." :
            conditions.includes("unknown") ? " Условия первой попытки неизвестны." :
            proof(first) || topic==="oral" ? "" : " Исправление после обратной связи не считается новой самостоятельной попыткой.";
          note("evidenceCauseStatus",correct ? "Причина совпала для этого примера."+qualifier :
            "Причина пока не совпала. Проследи, из какого значения получился результат.");
          if(correct){
            causeForm.hidden=true;
            el("evidenceCauseStatus").focus({preventScroll:true});
          }
        };
        el("evidenceKey").onclick=()=>{
          if(opened)return;
          save({kind:"help"});
          opened=true;
          form.hidden=true;cause.hidden=true;
          const box=el("evidenceKeyBox"); box.hidden=false;
          const rows=example.outputs.map(([,v])=>v===""?"(печатается пустая строка)":String(v));
          if(example.type) rows.push("Тип "+example.type[0]+": "+example.type[1]);
          box.innerHTML=`<h3>Разбор</h3><pre>${esc(rows.join("\n"))}</pre><p>${esc(example.reason.why)}</p>`;
          el("evidenceKey").hidden=true;
          note("evidenceResult","Разбор открыт. Он не меняет уже отправленные ответы.");
          el("evidenceResult").focus({preventScroll:true});
        };
        if(topic!=="oral") el("evidenceOther").onclick=()=>{
          const model=load(), next=available(topic,model).find(x=>x.id!==example.id && incomplete(x,model) && !model?.cases[x.id]?.prediction);
          if(next) show(next); else menu();
        };
        el("evidenceAdvance").onclick=finish;
      }
      const model=load(), eligible=available(topic,model);
      const unfinished=eligible.find(x=>incomplete(x,model) && model?.cases[x.id]?.prediction?.correct);
      const next=eligible.find(x=>incomplete(x,model) && !model?.cases[x.id]?.prediction);
      if(topic==="oral") return show(first);
      if(unfinished || next) return show(unfinished || next);
      return menu();
    }
    panel.addEventListener("close",()=>{if(!panel.open) active=false;});
    return {
      open,stateText:topic=>stateText(topic,load()),
      notice:unverified,
      expose(topic,flag){ if(Object.hasOwn(def.skills,topic)) change(def.skills[topic].cases[0].id,{kind:flag}); },
      reference(topic){
        if(!Object.hasOwn(def.skills,topic)) return;
        const model=load(), cases=def.skills[topic].cases;
        // Only a reference opened after an example was issued counts. Reading before an attempt is preparation.
        for(const example of cases.concat(topic==="opt"?[def.oral]:[])){
          const row=model?.cases[example.id];
          if(row?.issued && !row.cause && !row.help) change(example.id,{kind:"help"});
        }
      },
      close(){if(active && panel.open) panel.close();}
    };
  }
  const api=Object.freeze({KEY,read,revise,proof,progress,contract,mount,unverified});
  if(typeof module!=="undefined" && module.exports)module.exports=api; else root.SynEvidence=api;
})(typeof self!=="undefined"?self:this);
