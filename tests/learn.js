'use strict';
const { Suite, launch, openPage, IPHONE, dataFromBuild, topicsFromBuild } = require('./lib');

async function run() {
  const s = new Suite('learn'), data = dataFromBuild(), topics = topicsFromBuild();
  await s.check('each topic has a transfer plan and a separate exercise',
    topics.length === Object.keys(data.guides).length && topics.every(t => {
      const row = data.guides[t.id];
      return row && row.steps.length === 4 && row.steps.every(Boolean) && row.frame.includes('___') && row.transfer && row.example && row.retry && row.why && row.answer;
    }));
  await s.check('ten lessons and eight branch projects', data.start.length === 10 && data.projects.length === 8);
  await s.check('bank questions cover every task', data.bank.every(t => t.hint && t.hint.length > 10));
  const browser = await launch();
  try {
    for (const phone of [true, false]) {
      const tag = phone ? 'phone' : 'desktop';
      const { ctx, page, errors } = await openPage(browser, s, phone ? IPHONE : {viewport:{width:1440,height:900}}, '', { noGL:true, route:true });
      page.setDefaultTimeout(5000);
      const click = sel => page.click(sel);
      const progress = () => page.evaluate(() => JSON.parse(localStorage.getItem('pm.learn') || '{}'));
      const openStart = () => click((phone ? '#plist' : '#intro')+' [data-learn="start"]');
      // This suite exercises the retained v1 path and the existing Optional checks.
      // A genuine old draft exposes the edition chooser; fresh v2 is tested separately.
      await page.evaluate(() => localStorage.setItem('pm.studyDraft',JSON.stringify({'intro.0':'старый черновик'})));
      await page.reload();
      await openStart();
      await click('#learnChooseOld');
      await s.check(tag+': archived first print keeps its old draft', (await page.inputValue('#learnInput'))==='старый черновик');
      await s.check(tag+': one entry starts at the first print',
        (await page.textContent('#learnTitle'))===data.start[0].title);
      await page.fill('#learnInput','xyz');
      await click('#learn form button');
      await s.check(tag+': wrong answer leaves introduction incomplete', !Object.keys(await progress()).length);
      await s.check(tag+': incorrect answer gives a specific hint', (await page.textContent('#learnFeedback')).includes(data.start[0].retry));
      await s.check(tag+': wrong answer cannot be counted as a pass', await page.isDisabled('#learnMore'));
      await page.reload();
      await openStart();
      await s.check(tag+': local intro draft survives reload', (await page.inputValue('#learnInput'))==='xyz');
      for (const [i, task] of data.start.entries()) {
        await page.fill('#learnInput',task.answer);
        await page.press('#learnInput','Enter');
        await s.check(tag+': step '+i+' verified', !!(await progress())['intro.'+i]);
        if (i===0) {
          await page.keyboard.press('Escape');
          await openStart();
          await s.check(tag+': resumes at first missing answer', (await page.textContent('#learnTitle'))===data.start[1].title);
          await click('#learnSkip');
          const m=await progress();
          await s.check(tag+': skipped intro is visibly distinct and is not passed',
            !!m['skip.intro.1'] && !m['intro.1'] && await page.isVisible('#learn .skipped[data-i="1"]'));
          await page.keyboard.press('Escape');
          await openStart();
          await s.check(tag+': resumes past a deliberately skipped step', (await page.textContent('#learnTitle'))===data.start[2].title);
          await click('#learn [data-i="1"]');
        } else await click('#learnMore');
      }
      await page.waitForSelector('#main.is-topic');
      await s.check(tag+': completing intro opens Optional warmup directly',
        (await page.textContent('#learnTitle'))==='Проверь себя на примере' && /10\/10/.test(await page.textContent('.learn-path')));
      await s.check(tag+': intro does not award Optional', await page.evaluate(()=>!localStorage.getItem('pm.recall.opt')));
      await s.check(tag+': transfer is not offered before warmup', await page.isDisabled('#learnTransfer'));
      await page.fill('#learnInput','9');
      await click('#learn form button');
      await s.check(tag+': wrong warmup preserves answer and does not award practice',
        (await page.inputValue('#learnInput'))==='9' && !(await progress())['drill.opt'] && await page.isDisabled('#learnTransfer'));
      await click('#learnClose');
      await page.waitForSelector('[data-study-route]');
      await click('[data-study-route]');
      await s.check(tag+': warmup draft is retained when closing the route', (await page.inputValue('#learnInput'))==='9');
      await page.fill('#learnInput',data.guides.opt.answer);
      await click('#learn form button');
      await s.check(tag+': warmup is separate from task grades',
        !!(await progress())['drill.opt'] && !(await progress())['solo.opt'] && !await page.isDisabled('#learnTransfer'));
      await click('#learnPractice');
      await page.waitForSelector('#learnHint');
      await click('#learnHint');
      await click('#learnMore');
      await s.check(tag+': plan matches the active task', (await page.textContent('#learnSteps')).includes(data.guides.opt.steps[0]));
      await click('#learnReturn');
      await click('#learnCheck');
      await s.check(tag+': enables feedback from within the exercise', await page.getAttribute('#learnCheck','aria-pressed')==='true');
      await click('#learnCheck');
      await click('#tab-theory');
      await click('[data-study-route]');
      await click('#learnBank');
      const n = data.bank.filter(x=>x.topics.includes('opt')).length;
      const titles = new Set();
      for(let j=0;j<n;j++){
        await page.evaluate(()=>document.getElementById('skipType').click());
        titles.add(await page.textContent('#pane-practice .step-title'));
        await page.evaluate(()=>document.getElementById('bankNext').click());
      }
      await s.check(tag+': every bank task is reachable', titles.size===n);
      await click('#learnHint');
      await s.check(tag+': specific question for the first bank task', (await page.textContent('#learnSteps')).includes(data.bank.find(x=>x.id==='opt-b1').hint));
      await click('#learnMore');
      await click('#learnMore');
      await click('#learnMore');
      await s.check(tag+': all four levels without the key',
        (await page.locator('#learnSteps section').count())===4 && !await page.$('#okBtn'));
      await click('#learnReturn');
      async function grade(text) {
        await page.fill('#ans',text);
        await page.evaluate(()=>{ document.getElementById('ans').blur(); document.getElementById('showKey').click(); });
        await page.waitForSelector('#okBtn',{state:'attached'});
        await page.evaluate(()=>document.getElementById('okBtn').click());
      }
      await grade('250 false\n-1 false\n-1 false\n0 true');
      await s.check(tag+': a hint disqualifies this bank attempt', !(await progress())['solo.opt']);
      await grade('guard let days = parcel.daysLeft else { return "нет" }');
      await s.check(tag+': fresh unassisted self-grade recorded', !!(await progress())['solo.opt']);
      const step = k => click('#pane-practice .rung[data-step="'+k+'"]');
      await step(6);
      await s.check(tag+': step 7 is blind', !await page.$('#learnHint'));
      await step(0);
      await page.fill('#ans','Гость\n\n0');
      await s.check(tag+': short output accepted without filler', !await page.isDisabled('#showKey'));
      await page.evaluate(()=>document.getElementById('ans').blur());
      await click('#learnHint');
      await page.keyboard.press('Escape');
      await s.check(tag+': escape keeps topic and draft', await page.isVisible('#main.is-topic') && await page.inputValue('#ans')==='Гость\n\n0');
      await page.evaluate(()=>document.getElementById('strictBtn').click());
      await s.check(tag+': strict mode removes hints', !await page.isVisible('#learnHint'));
      await click('#tab-tasks');
      await page.waitForSelector('#pane-tasks .learn-project');
      await s.check(tag+': project is available', await page.isVisible('#pane-tasks .learn-project'));
      // Enter via «Продолжить» in a clean browser with the basics and warmup complete, but no bank grade.
      await page.evaluate(() => {
        const m=JSON.parse(localStorage.getItem('pm.learn'));
        for (const key of Object.keys(m)) if (key.startsWith('seen.') || key==='solo.opt') delete m[key];
        localStorage.setItem('pm.learn',JSON.stringify(m));
        for (const id of ['opt-b1','opt-b2','opt-b3']) {
          localStorage.removeItem('pm.bank.'+id);
          localStorage.removeItem('pm.bankAns.'+id);
        }
        localStorage.removeItem('pm.strict');
      });
      // Restart the app after the fixture change; startup derives the entry label from saved progress.
      await click('#winClose');
      await page.reload();
      const entry=page.locator((phone?'#plist':'#intro')+' [data-learn="start"]');
      const resume=page.locator((phone?'#plist':'.nav')+' [data-learn="start"]');
      await s.check(tag+': entry resumes at Optional after the tenth step', /Продолжить · новая задача Optional/.test(await entry.textContent()));
      await entry.click();
      await click('#learnTransfer');
      const taskTitle=async () => page.textContent('#pane-practice .step-title');
      await s.check(tag+': guided entry picks a new code problem, not the warmup', (await taskTitle()).includes('Срок доставки посылки'));
      const partial='if let days = parcel.daysLeft {';
      await page.fill('#ans',partial);
      await page.evaluate(()=>document.getElementById('ans').blur());
      await click('#learnHint');
      await s.check(tag+': first hint is a question, not the solution or a credit',
        (await page.locator('#learnSteps section').count())===1 &&
        /\?$/.test((await page.locator('#learnSteps p').first().textContent()).trim()) &&
        !/guard let|Срок уточняется/.test(await page.locator('#learnSteps p').first().textContent()) &&
        !(await progress())['solo.opt']);
      await click('#learnReturn');
      await page.evaluate(()=>document.getElementById('skipType')?.click());
      await s.check(tag+': hint returns to the pupil’s own draft', (await page.inputValue('#ans'))===partial);
      await click('#winClose');
      await resume.click();
      await click('#learnTransfer');
      await s.check(tag+': Continue resumes the same assisted draft', (await taskTitle()).includes('Срок доставки посылки') &&
        await page.inputValue('#ans')===partial && (await page.textContent('#learnStatus')).includes('с разбором'));
      await page.reload();
      await page.waitForSelector('#main.is-topic');
      // Do not sample the temporarily mounted editor while the restored topic is still fading in.
      await page.waitForFunction(()=>{
        const pane=document.getElementById('pane-practice'), topic=document.getElementById('topic');
        return !pane.hidden && Number(getComputedStyle(topic).opacity)>=0.99 &&
          pane.querySelector('.step-title')?.textContent.includes('Срок доставки посылки');
      });
      const restored=await page.evaluate(()=>({
        title:document.querySelector('#pane-practice .step-title').textContent,
        answer:document.getElementById('ans').value,
        stored:JSON.parse(localStorage.getItem('pm.bankAns.opt-b2')||'null')
      }));
      await s.check(tag+': routed Optional draft survives reload', restored.title.includes('Срок доставки посылки') &&
        restored.answer===partial && restored.stored===partial,restored);
      await grade(data.bank.find(x=>x.id==='opt-b2').check.accept[0]);
      await s.check(tag+': assisted Optional does not count as a first solo attempt', !(await progress())['solo.opt']);
      await click('#winClose');
      await resume.click(); await click('#learnTransfer');
      await s.check(tag+': a different task remains available for an independent attempt',
        !(await taskTitle()).includes('Срок доставки посылки'));
      await grade(data.bank.find(x=>x.id==='opt-b1').check.outs[0].join('\n'));
      await s.check(tag+': independent first answer records an explicit self-assessment',
        !!(await progress())['solo.opt'] && /самооценка/.test(await page.textContent('#learnStatus')) &&
        !(await page.evaluate(()=>localStorage.getItem('pm.recall.opt'))));
      await s.check(tag+': no browser errors', !errors.length, errors);
      await ctx.close();
    }
  } finally { await browser.close(); }
  return s.result();
}
module.exports = {run};
