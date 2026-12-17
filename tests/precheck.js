'use strict';
const { Suite, launch, openPage, IPHONE, dataFromBuild } = require('./lib');
const C = require('../engine/check');

async function run() {
  const s = new Suite('precheck'), d = dataFromBuild();
  const step = d.content.opt.steps[0], bank = d.bank.find(x => x.id === 'opt-b1');
  const parcel = d.bank.find(x => x.id === 'opt-b2'), [ifLet,map] = parcel.check.accept;
  const noReturn = ifLet.replace('    return ', '    ');
  const changedLiteral = ifLet.replace('Срок уточняется', 'Срок  уточняется');
  const wrap = body => 'func deliveryText(for parcel: Parcel) -> String {\n'+body+'\n}';
  const strictCases = [
    ['canonical guarded function', C.keyCode(parcel.key), true],
    ['verified branching body', ifLet, true],
    ['verified branching function with CRLF and different indentation',
      wrap(ifLet).replace(/^ +/gm, '\t').replace(/\n/g, '\r\n'), true],
    ['verified single-expression body', map, true],
    ['verified single-expression function', wrap(map), true],
    ['missing return in an if statement is not implicit return', noReturn, false],
    ['missing return is rejected with a full function too', wrap(noReturn), false],
    ['two spaces in a string literal are different', changedLiteral, false],
    ['a space inside the interpolated literal is different', map.replace('Осталось ', 'Осталось  '), false],
    ['a different correct expression needs another verified reference',
      'switch parcel.daysLeft { case .some(let n): return "Осталось \\(n) дн."; case .none: return "Срок уточняется" }', false],
  ];
  for (const [label,code,right] of strictCases) {
    const verdict = C.verdict(code,parcel);
    await s.check(label, (verdict?.v==='ok')===right, verdict);
  }
  for (const [label, raw, expected, v] of [
    ['exact with internal blank', 'Гость\n\n0', step.check, 'ok'],
    ['copied CRLF with final terminator', 'Гость\r\n\r\n0\r\n', step.check, 'ok'],
    ['missing blank', 'Гость\n0', step.check, 'count'],
    ['a space is not a blank', 'Гость\n \n0', step.check, 'line'],
    ['extra nonempty line', 'Гость\n\n0\nещё', step.check, 'count'],
    ['extra blank line', 'Гость\n\n0\n\n', step.check, 'count'],
    ['prefix is not enough', 'Гость\n\n0 false', step.check, 'line'],
    ['case matters', 'гость\n\n0', step.check, 'line'],
    ['blank input', '', step.check, 'empty'],
    ['actual bank task', bank.check.outs[0].join('\n'), bank.check, 'ok'],
  ]) await s.check(label, C.checkOutputOnly(raw, expected).v === v);
  await s.check('non-deterministic tasks excluded', C.checkOutputOnly('a', {outs:[['a'], ['b']]}) === null);
  await s.check('self assessment excluded', C.checkOutputOnly('a', {self:true,outs:[['a']]}) === null);
  await s.check('failure does not reveal the expected value', JSON.stringify(C.checkOutputOnly('Гость\nnil\n0', step.check)) === '{"v":"line","line":2}');

  const browser = await launch();
  try {
    for (const mobile of [true,false]) {
      const tag = mobile ? 'phone' : 'desktop';
      const {ctx,page,errors} = await openPage(browser, s, mobile ? IPHONE : {viewport:{width:1440,height:900}}, '', {noGL:true});
      page.setDefaultTimeout(6000);
      await page.evaluate(() => {
        const m={};
        for(let i=0;i<10;i++) m['intro.'+i]=1;
        m['drill.opt']=1;
        localStorage.setItem('pm.learn',JSON.stringify(m));
      });
      await page.reload();
      const entry=page.locator((mobile?'#plist':'#intro')+' [data-learn="start"]');
      await entry.click(); await page.click('#learnPractice');
      await page.waitForSelector('#learnPrecheck');
      await page.click('#learnPrecheck');
      await page.fill('#learnPreAnswer','Гость\nnil\n0');
      await page.fill('#learnPreWhy','сомнение между nil и пустой строкой');
      await page.click('#learnPreForm button[type=submit]');
      await s.check(tag+': wrong output gets a targeted prompt without the solution',
        /^Проверь строку 2/.test(await page.textContent('#learnPreResult')) && !(await page.isVisible('#okBtn')));
      await page.click('#learnPreBack'); await page.click('#learnPrecheck');
      await s.check(tag+': both fields return without changing the existing answer',
        await page.inputValue('#learnPreAnswer')==='Гость\nnil\n0' &&
        (await page.inputValue('#learnPreWhy')).includes('сомнение') && await page.inputValue('#ans')==='');
      await page.fill('#learnPreAnswer','Гость\n\n0');
      await page.fill('#learnPreWhy','неверное объяснение: nil всегда равно пустой строке');
      await page.click('#learnPreForm button[type=submit]');
      await s.check(tag+': correct output does not approve the wrong reasoning',
        /Вывод совпал.*Пояснение не проверено/.test(await page.textContent('#learnPreResult')) && !(await page.isVisible('#okBtn')));
      await page.click('#learnPreCopy');
      await s.check(tag+': copying restores both fields with the empty line preserved',
        (await page.inputValue('#ans')).startsWith('Гость\n\n0\n\nневерное') && !(await page.isVisible('#okBtn')));
      await page.locator('#learnCheck').evaluate(button=>button.click());
      await page.locator('#showKey').evaluate(button=>{
        if (button.disabled) throw Error('Expected stdout to satisfy the answer gate');
        button.click();
      });
      await s.check(tag+': after the key, a matched stdout is not labelled a correct explanation',
        (await page.textContent('#ack .ack-h b'))==='Вывод совпал' &&
        /Пояснение.*не проверяет/.test(await page.textContent('#ack .ack-f')) &&
        await page.evaluate(()=>!localStorage.getItem('pm.grade.opt')));
      await page.click('#winClose');
      const resume=page.locator((mobile?'#plist':'.nav')+' [data-learn="start"]');
      await resume.click(); await page.click('#learnTransfer');
      await page.click('#learnPrecheck');
      await page.fill('#learnPreAnswer','return "Осталось 0 дн."');
      await page.click('#learnPreForm button[type=submit]');
      await s.check(tag+': uncertain code does not become a positive verdict',
        /Не могу подтвердить|знакомая ошибка/.test(await page.textContent('#learnPreResult')));
      for (const [label,code] of [['missing return',noReturn],['changed string spaces',changedLiteral]]) {
        await page.fill('#learnPreAnswer',code);
        await page.click('#learnPreForm button[type=submit]');
        await s.check(tag+': pre-key feedback never confirms '+label,
          /^Не могу подтвердить/.test(await page.textContent('#learnPreResult')) && !await page.isVisible('#okBtn'));
      }
      await page.fill('#learnPreAnswer',ifLet);
      await page.click('#learnPreForm button[type=submit]');
      await s.check(tag+': verified alternative reports comparison, not code execution',
        /Совпало с проверенным вариантом.*Код не запускался/.test(await page.textContent('#learnPreResult')));
      await page.click('#learnPreCopy');
      await s.check(tag+': feedback-assisted task no longer claims a fresh attempt',
        /разбором/.test(await page.textContent('#learnStatus')));
      await page.evaluate(()=>document.getElementById('strictBtn').click());
      await s.check(tag+': strict mode hides pre-key feedback', !await page.isVisible('#learnPrecheck'));
      await page.fill('#ans',noReturn);
      if (mobile) await page.tap('#skb button[data-k="key"]');
      else await page.click('#showKey');
      await page.waitForSelector('#ack',{state:'visible'});
      const verdict=await page.getAttribute('#ack','data-v');
      await s.check(tag+': showing the key still does not confirm the wrong code',
        verdict!==null && verdict!=='ok' && await page.evaluate(()=>!localStorage.getItem('pm.bank.opt-b2')),verdict);
      await s.check(tag+': flow has no page errors', errors.length===0, errors);
      await ctx.close();
    }
  } finally { await browser.close(); }
  return s.result();
}
module.exports = {run};
