'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {webkit} = require('playwright');
const {Suite,ROOT,launch,openPage,dataFromBuild} = require('./lib');
const {IDX,phoneUi,desktopUi,ls} = require('./ui');
const A = require('../engine/assessment.js'), C = require('../engine/check.js');
const BASE = "c948c7625fbd37a162429f7dbd314895cf034f50";
const proof = (answer, lines, policy="v2Console") => A.assess({kind:"stdout",lines,policy},answer);
const publicStatus = (v, s, note) => v.status === s && (!note || v.reason === note) &&
  !Object.keys(v).some(k=>k==="expected"||k==="answer"||k==="reference");

function oldOptional(answer, check) {
  if (!check || check.self || check.needAll || !Array.isArray(check.outs) || check.outs.length !== 1) return null;
  const expected = check.outs[0];
  if (!Array.isArray(expected) || !expected.length || expected.some(line => typeof line !== 'string')) return null;
  const raw = typeof answer === 'string' ? answer.replace(/\r\n/g, '\n') : '';
  if (!raw) return {v:'empty'};
  const lines = raw.split('\n');
  if (lines.length === expected.length + 1 && lines[lines.length-1] === '') lines.pop();
  if (lines.length !== expected.length) return {v:'count', count:expected.length};
  const mismatch = lines.findIndex((line,i)=>line!==expected[i]);
  return mismatch < 0 ? {v:'ok'} : {v:'line',line:mismatch+1};
}

async function pure(s, data) {
  const cases = [
    ["strict fixture can match","Лев\nМира",["Лев","Мира"],"matched","exact"],
    ["V2 CRLF is transport","Лев\r\nМира\r\n",["Лев","Мира"],"matched","exact"],
    ["V2 historically also accepts bare CR","Лев\rМира\r",["Лев","Мира"],"matched","exact"],
    ["V2 one terminal Enter allowed","Лев\nМира\n",["Лев","Мира"],"matched","exact"],
    ["V2 two terminal Enters not allowed","Лев\nМира\n\n",["Лев","Мира"],"different","line-count"],
    ["one accidental inner blank gets format feedback","Лев\n\nМира",["Лев","Мира"],"format-difference","one-extra-blank",2],
    ["same diagnosis alongside one terminal Enter","Лев\n  \nМира\n",["Лев","Мира"],"format-difference","one-extra-blank",2],
    ["do not invoke format diagnosis for intended blank","Лев\n\n\nМира",["Лев","","Мира"],"different","line-count"],
    ["intended blank is preserved","Лев\n\nМира",["Лев","","Мира"],"matched","exact"],
    ["required blank cannot be dropped","Лев\nМира",["Лев","","Мира"],"different","line-count"],
    ["extra nonempty line never ignored","Лев\nЛишнее\nМира",["Лев","Мира"],"different","line-count"],
    ["literal spaces not normalized","A  B",["A B"],"different","line-content",1],
    ["NBSP not normalized","A\u00a0B",["A B"],"different","line-content",1],
    ["case and Ё are exact","ёж",["Ёж"],"different","line-content",1],
    ["Ё and Е are different","Еж",["Ёж"],"different","line-content",1],
    ["Unicode normalization not global","Е\u0308ж",["Ёж"],"different","line-content",1],
    ["extra punctuation is material","Да.",["Да"],"different","line-content",1],
    ["order stays significant","Мира\nЛев",["Лев","Мира"],"different","line-content",1],
    ["ASCII trailing whitespace remains strict","Мира ",["Мира"],"different","line-content",1],
    ["leading indentation remains strict"," Мира",["Мира"],"different","line-content",1],
    ["invalid contract is not a wrong answer","anything",[],"unavailable","fixture"],
    ["no text was submitted","",["Лев"],"missing","no-input"],
  ];
  for (const [label,answer,lines,status,reason,no] of cases) {
    const r=proof(answer,lines);
    await s.check(label,publicStatus(r,status,reason) && (no ? r.line===no : !Object.hasOwn(r,"line")),r);
  }
  await s.check("strict literal policy doesn't strip a final separator",proof("A\n",["A"],"strict").status==="different");
  await s.check("unknown policy does not fall back to loose matching",proof("A",["A"],"invented").status==="unavailable");
  await s.check("Optional visibly different contract: bare CR not CRLF",proof("A\rB",["A","B"],"optionalConsole").status==="different");

  const n=expected=>({kind:"scalar",type:"integer",expected});
  await s.check("typed integer 0 isn't absence",A.assess(n(0),"0").status==="matched");
  await s.check("typed integer never coerces empty, nil, comma or decimal",
    ["","nil","0,0","0.0","0e0","-","00","9007199254740993"].every(x=>A.assess(n(0),x).status!=="matched"));
  await s.check("trim is permission per field; it won't turn NBSP into ordinary transport",
    A.assess(n(3)," 3 ").status==="format-difference" &&
    A.assess({...n(3),edgeSpace:"ascii-edge"}," 3 ").status==="matched" &&
    A.assess({...n(3),edgeSpace:"ascii-edge"}," \u00a03 ").status==="format-difference");
  await s.check("boolean false isn't empty and spelling is declared",
    A.assess({kind:"scalar",type:"boolean",expected:false},"false").status==="matched" &&
    A.assess({kind:"scalar",type:"boolean",expected:false},"False").status==="format-difference");
  await s.check("deliberately empty field requires an explicit policy",
    A.assess({kind:"scalar",type:"text",expected:""},"").status==="missing" &&
    A.assess({kind:"scalar",type:"text",expected:"",allowEmpty:true},"").status==="matched");
  const schema={kind:"fields",fields:[{id:"visibleTitle", type:"text", expected:"Новый"},
                                    {id:"count", type:"integer",expected:0}]};
  const partial=A.assess(schema,{visibleTitle:"Старый",count:"0"});
  await s.check("named result separates correct and wrong fields without returning an oracle",
    partial.status==="partial" && partial.fields.map(x=>x.status).join(",")==="different,matched" &&
    !JSON.stringify(partial).includes("Новый"));
  await s.check("missing field is explicitly incomplete, not coerced",
    A.assess(schema,{count:"0"}).fields[0].status==="missing");
  await s.check("same typed values match regardless of field insertion order",
    A.assess(schema,{count:"0",visibleTitle:"Новый"}).status==="matched");
  await s.check("unknown and repeated field IDs never pass",
    A.assess(schema,{count:"0",visibleTitle:"Новый",junk:"x"}).status==="format-difference" &&
    A.assess({...schema,fields:[...schema.fields,schema.fields[0]]},{}).status==="unavailable");
  await s.check("unsupported runtime is not a wrong answer and no learner code is executed",
    A.assess({kind:"behavior"},"print(123)").status==="unavailable");
  await s.check("analysis and manual check never manufacture a machine verdict",
    A.assess({kind:"manual"},"well-written").status==="self-check" &&
    A.assess({kind:"analysis"},"well-written").status==="self-check");

  for (const row of data.startV2.lessons) {
    const fixture=row.practice.output, exact=fixture.join("\n");
    await s.check("V2 "+row.id+": original accepted forms preserved",
      proof(exact,fixture).status==="matched" &&
      proof(exact.replace(/\n/g,"\r\n")+"\r\n",fixture).status==="matched");
    await s.check("V2 "+row.id+": changed literal is not accepted",
      proof("◇"+exact,fixture).status!=="matched");
  }
  const opts = [null, {}, {self:"manual",outs:[["one"]]}, {needAll:true,outs:[["one"]]},
    {outs:[["Гость","","0"]]},{outs:[["A","B"]]},{outs:[[""]]},{outs:[["A\r"]]},
    {outs:[["A\nB"]]},{outs:[["A"],["B"]]},{outs:[[]]},{outs:[[false]]}];
  const answers = [null, "", "A", "A\n", "A\r\n", "A\r\r\n", "A\r", "A\nB\n", "A\r\nB", "\n",
    "Гость\n\n0","Гость\n0","Гость\n\n\n0","Гость\n\n0\n", "гость\n\n0"," A"];
  let failures=[];
  for(const opt of opts) for(const answer of answers){
    try {assert.deepEqual(C.checkOutputOnly(answer,opt),oldOptional(answer,opt));}
    catch(e){failures.push(e.message);}
  }
  await s.check("Optional exact-output back-compat "+opts.length*answers.length+" pairs",!failures.length,failures.slice(0,4));

  const catalog=spawnSync("python3",["-B","scripts/assessment_inventory.py","--ref",BASE],
                          {cwd:ROOT,encoding:"utf8",maxBuffer:6*1024*1024});
  await s.check("registry is reproducible with canonical builder",catalog.status===0,catalog.stderr);
  if (catalog.status!==0) return;
  const inv=JSON.parse(catalog.stdout);
  const core=inv.rows.filter(r=>r.family==="step"||r.family==="bank");
  await s.check("all 80×7, 304 bank, both editions and additions are unique",
    inv.row_count===1217 && core.length===864 && inv.totals.step===560 && inv.totals.bank===304 &&
    inv.totals["intro-v1"]===10 && inv.totals["intro-v2"]===10 && inv.totals["intro-v2-final"]===1 &&
    new Set(inv.rows.map(x=>x.id)).size===1217 && inv.id_duplicates.length===0 &&
    inv.core_exact_payload_duplicate_groups.length===0 && Object.keys(inv.branches).length===8);
  await s.check("registry sources, obligations, and negative cases are explicit with no key fields",
    inv.rows.every(r=>fs.existsSync(path.join(ROOT,r.source.path)) && r.source.line>0 &&
      r.source.permalink.includes(BASE) && Array.isArray(r.current_fields) &&
      r.negative_cases.length && r.review.length && !("key" in r) && !("output" in r) && !r.grading_installed));
  const numbered=Object.entries(data.content).flatMap(([tid,x])=>x.steps.map(row=>({id:"step/"+tid+"/"+row.id,row,inBank:false})));
  const bank=data.bank.map(row=>({id:"bank/"+row.id,row,inBank:true}));
  const all=[...numbered,...bank], rows = new Map(core.map(row=>[row.id,row]));
  await s.check("all 864 authored tasks map to the live gate policy; 80 plus 50 forecasts",
    all.every(x=>A.forecastDraft(x.row,x.inBank)===rows.get(x.id)?.safe_gate_migration) &&
    numbered.filter(x=>A.forecastDraft(x.row,false)).length===80 && bank.filter(x=>A.forecastDraft(x.row,true)).length===50);
  await s.check("all 16 legacy forecast presentations are explicitly typed for display",
    all.filter(x=>x.row.check?.outs).length===16 &&
    all.filter(x=>x.row.check?.outs).every(x=>Object.hasOwn(A.LEGACY_SURFACES,x.id)) &&
    Object.keys(A.LEGACY_SURFACES).length===16);
}

const samples = ["func","state","urls","arpool","actor","pw","layout","feature"];
const shortKnown = ["pw","layout","frame","hit","coreanim"];
async function openPracticeTopic(page, ui, id) {
  if (ui===desktopUi) return ui.open(page,id);
  await ui.toList(page);
  const rowSel='.pl-t[data-i="'+IDX[id].i+'"]';
  const row=page.locator('#plist '+rowSel);
  const label=page.locator('#plist .pl-br').filter({has:page.locator(rowSel)}).locator('.pl-bh');
  if (await label.getAttribute('aria-expanded')!=='true') await label.tap();
  await row.tap();
  const anyway=page.locator('#plist .pl-t[data-i="'+IDX[id].i+'"] ~ .pl-ask .pl-any');
  if (await anyway.isVisible()) await anyway.tap();
  await page.waitForSelector('#tab-theory[aria-selected="true"]');
}
async function browserCases(s,data) {
  const browser=process.env.SYNAPSO_WEBKIT ? await webkit.launch() : await launch();
  try {
    for(const ui of [phoneUi,desktopUi]) {
      const {ctx,page,errors}=await openPage(browser,s,ui.ctx,ui.hash,{noGL:true});
      const l=sel=>page.locator(sel), tag=ui.name, ck=(name,ok,more)=>s.check(tag+" "+name,ok,more);
      try {
        page.setDefaultTimeout(7500);
        if (ui===phoneUi) await ui.ready(page);
        // Actual beginner entry point, not a localStorage seed. Navigate to the lesson named in the audit.
        await l((tag==="phone"?"#plist":"#intro")+' [data-learn="start"]').click();
        await l('[data-v2-step="7"]').click();
        const active=data.startV2.lessons[7], id=part=>"intro.v2."+active.id+"."+part;
        const expected=active.practice.output, vals=[...expected]; vals.splice(1,0,"");
        const progress=async()=>await ls(page,"pm.learn")||{};
        const enter=async v=>{
          await l("#learnV2Output").fill(v);
          await l("#learnV2Form button[type=submit]").click();
          return (await l("#learnV2Feedback").textContent()).trim();
        };
        let f=await enter(vals.join("\n"));
        await ck("V08 teaches how to remove the extra blank without being credited",
          /строка 2 лишняя.*Остальной вывод совпал/.test(f) && !!(await progress())[id("attempt")] &&
          !(await progress())[id("matched")] && await l("#learnV2Next").isDisabled() &&
          (await l("#learnV2Answer").textContent())==="" && !f.includes(expected[0]),f);
        f=await enter(expected.join("\n"));
        const mark=(await progress())[id("matched")];
        await ck("V08 corrected forecast is credited only as output",!!mark &&
          /Вывод совпал.*не проверял/.test(f) && !await l("#learnV2Next").isDisabled(),f);
        await l("#learnV2Output").fill(vals.join("\n"));
        await ck("a fresh draft doesn't inherit current success; prior mark retained",
          /ещё не сравнивался/.test(await l("#learnV2Feedback").textContent()) && (await progress())[id("matched")]===mark);
        const recover=await enter(vals.join("\n"));
        await ck("a later formatting error cannot erase prior evidence",/строка 2 лишняя/.test(recover) && (await progress())[id("matched")]===mark);
        await page.keyboard.press("Escape");
        if (ui===desktopUi) await ui.ready(page);
        // Compare blank/nonblank gate plus no inferred grade in one topic per branch.
        for(const tid of new Set([...samples,...shortKnown])) {
          await openPracticeTopic(page,ui,tid);
          await l("#tab-practice").evaluate(x=>x.click());
          await l('.rung[data-step="0"]').evaluate(x=>x.click());
          const past=await ls(page,"pm.grade."+tid);
          const title=data.content[tid].steps[0];
          const candidate=shortKnown.includes(tid) ? title.key.split('\n\n')[0] : "1";
          let enabled=false, start=await l("#showKey").isDisabled() && /прогноз/.test(await l("#gate").textContent());
          await l("#ans").fill(candidate);
          enabled=!(await l("#showKey").isDisabled());
          await l("#ans").evaluate(x=>x.blur());
          if(enabled) await l("#showKey").evaluate(x=>x.click());
          await ck(tid+" opens self-check with its short forecast, never credits it",
            start && enabled && await l("#noBtn").count()===1 &&
            JSON.stringify(await ls(page,"pm.grade."+tid))===JSON.stringify(past));
        }
        // Scope label for a screen prediction: not claimed to be Swift runtime or explanation.
        await page.evaluate(()=>localStorage.setItem("pm.autocheck","true"));
        await openPracticeTopic(page,ui,"state"); await l("#tab-practice").evaluate(x=>x.click()); await l('.rung[data-step="0"]').evaluate(x=>x.click());
        await l("#ans").fill(data.content.state.steps[0].check.outs[0].join("\n"));
        await l("#ans").evaluate(x=>x.blur());
        await l("#showKey").evaluate(x=>x.click());
        const a=await l("#ack").textContent();
        await ck("SwiftUI sample labels screen fields separately; no runtime claim",
          a.includes("Значения на экране совпали") && a.includes("интерфейс не запускался") &&
          a.includes("Пояснение") && !a.includes("Вывод совпал"),a);
        await ck("no page errors",errors.length===0,errors);
      } catch(error) {await ck("completed browser path",false,String(error)); await s.shot(tag+"-completion");}
      finally {await ctx.close();}
    }
  } finally {await browser.close();}
}

async function run(){
  const s=new Suite('assessment'), data=dataFromBuild();
  await pure(s,data);
  if (!process.env.SYNAPSO_ASSESSMENT_UNIT_ONLY) await browserCases(s,data);
  return s.result();
}
module.exports={run};
if(require.main===module) run().then(r=>{ console.log(r); process.exitCode=r.failed.length?1:0; },
  e=>{console.error(e);process.exitCode=1;});
