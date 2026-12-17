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
      const { ctx, page, errors } = await openPage(browser, s, phone ? IPHONE : {viewport:{width:1440,height:900}}, '', { noGL:true });
      page.setDefaultTimeout(5000);
      const click = sel => page.click(sel);
      const progress = () => page.evaluate(() => JSON.parse(localStorage.getItem('pm.learn') || '{}'));
      const openStart = () => click((phone ? '#plist' : '#intro')+' [data-learn="start"]');
      await openStart();
      await page.fill('#learnInput','xyz');
      await click('#learn form button');
      await s.check(tag+': wrong answer leaves introduction incomplete', !Object.keys(await progress()).length);
      await s.check(tag+': incorrect answer gives a specific hint', (await page.textContent('#learnFeedback')).includes(data.start[0].retry));
      for (const [i, task] of data.start.entries()) {
        await page.fill('#learnInput',task.answer);
        await page.press('#learnInput','Enter');
        await s.check(tag+': step '+i+' verified', !!(await progress())['intro.'+i]);
        if (i===0) {
          await page.keyboard.press('Escape');
          await openStart();
          await s.check(tag+': resumes at first missing answer', (await page.textContent('#learnTitle'))===data.start[1].title);
        } else await click('#learnMore');
      }
      await page.waitForSelector('#main.is-topic');
      await page.waitForTimeout(500);
      await s.check(tag+': intro does not award Optional', await page.evaluate(()=>!localStorage.getItem('pm.recall.opt')));
      await click('[data-study-route]');
      await page.fill('#learnInput',data.guides.opt.answer);
      await click('#learn form button');
      await s.check(tag+': warmup is separate from task grades', !!(await progress())['drill.opt']);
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
      await s.check(tag+': no browser errors', !errors.length, errors);
      await ctx.close();
    }
  } finally { await browser.close(); }
  return s.result();
}
module.exports = {run};
