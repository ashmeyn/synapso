'use strict';
const fs = require('node:fs/promises');
const { webkit } = require('playwright');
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

  const inWebKit=Boolean(process.env.SYNAPSO_WEBKIT);
  const browser = inWebKit ? await webkit.launch() : await launch();
  try {
    for (const mobile of [true,false]) {
      const tag = mobile ? 'phone' : 'desktop';
      const {ctx,page,errors} = await openPage(browser, s, mobile ? IPHONE : {viewport:{width:1440,height:900}}, '', {noGL:true});
      page.setDefaultTimeout(7500);
      const entry=page.locator((mobile?'#plist':'#intro')+' [data-learn="start"]');
      const read=key=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)||'{}'),key);
      if (mobile) {
        const previous=await page.evaluate(() => {
          const m={};
          for(let i=0;i<10;i++) m['intro.'+i]=1;
          m['drill.opt']=1;
          localStorage.setItem('pm.learn',JSON.stringify(m));
          localStorage.setItem('pm.studyDraft',JSON.stringify({'intro.8':'Мой старый черновик'}));
          return m;
        });
        await page.reload(); await entry.click();
        await s.check(tag+': old progress opens the real edition chooser',await page.isVisible('#learnChooseOptional'));
        await page.click('#learnChooseOptional');
        await s.check(tag+': continuing preserves old marks and answers',JSON.stringify(await read('pm.learn'))===JSON.stringify(previous) &&
          (await read('pm.studyDraft'))['intro.8']==='Мой старый черновик');
      } else {
        await entry.click();
        for (const lesson of d.startV2.lessons) {
          await page.locator('#learnTitle').filter({hasText:lesson.title}).waitFor();
          await page.fill('#learnV2Output',lesson.practice.output.join('\n'));
          await page.click('#learnV2Form button[type=submit]');
          await page.click('#learnV2Next');
        }
        await page.fill('#learnV2FinalDraft','// Моя первая попытка мини-финала');
        await page.click('#learnV2FinalForm button[type=submit]');
        await page.click('#learnV2Optional');
        await s.check(tag+': real beginner path reaches Optional after the v2 mini-finale',/10\/10.+есть попытка/.test(await page.textContent('#learn .learn-path')) &&
          !(await read('pm.learn'))['drill.opt'] && await page.isDisabled('#learnTransfer'));
        await page.fill('#learnInput',d.guides.opt.answer);
        await page.click('#learnTry button[type=submit]');
        await s.check(tag+': warmup still has its own mark, not a solo grade',!!(await read('pm.learn'))['drill.opt'] && !(await read('pm.learn'))['solo.opt']);
      }
      const variant = async (item, badOutput) => {
        const before=await read('pm.learn');
        await page.click('#learnPreVariant');
        const row=item.optionalFollowup;
        await s.check(tag+': '+item.id+' first transfer loads different code, no result or rule hint yet',
          await page.textContent('#learnTitle')===row.title && await page.textContent('#learnBody pre')===row.code &&
          await page.textContent('#learnVariantResult')==='' && !await page.isVisible('#learnVariantRule'));
        await page.fill('#learnVariantAnswer',badOutput);
        await page.fill('#learnVariantWhy','Мой отдельный набросок о новых данных');
        await page.click('#learnVariantForm button[type=submit]');
        await s.check(tag+': '+item.id+' wrong transfer gets a line to revisit, not a rule question disclosing the key',
          /^Проверь строку/.test(await page.textContent('#learnVariantResult')) && !await page.isVisible('#learnVariantRule') &&
          await page.textContent('#learnRuleResult')==='' && !await page.isVisible('#okBtn'));
        await page.fill('#learnVariantAnswer',row.output.join('\n'));
        await page.click('#learnVariantForm button[type=submit]');
        await page.locator('#learnVariantRule [data-choice]').nth((row.rule.correct+1)%3).click();
        await page.click('#learnRuleCheck');
        await s.check(tag+': '+item.id+' a wrong rule choice stays independent of a matched forecast',
          /^Ответ о правиле не совпал/.test(await page.textContent('#learnRuleResult')) &&
          /^Прогноз на новых данных совпал/.test(await page.textContent('#learnVariantResult')));
        await page.locator('#learnVariantRule [data-choice]').nth(row.rule.correct).click();
        await page.click('#learnRuleCheck');
        await s.check(tag+': '+item.id+' retry confirms only this forecast and rule, never the note or progress',
          /Прогноз на новых данных совпал.*Пояснение не проверено/.test(await page.textContent('#learnVariantResult')) &&
          /^Правило в этом случае совпало\./.test(await page.textContent('#learnRuleResult')) &&
          JSON.stringify(await read('pm.learn'))===JSON.stringify(before));
        await page.click('#learnVariantSkip');
        await page.click('#learnPrecheck'); await page.click('#learnPreVariant');
        await s.check(tag+': '+item.id+' skipping keeps the separate draft and role selection',
          await page.inputValue('#learnVariantAnswer')===row.output.join('\n') &&
          await page.inputValue('#learnVariantWhy')==='Мой отдельный набросок о новых данных' &&
          await page.locator('#learnVariantRule [data-choice]').nth(row.rule.correct).getAttribute('aria-pressed')==='true' &&
          await page.textContent('#learnVariantResult')==='' && JSON.stringify(await read('pm.learn'))===JSON.stringify(before));
        await page.fill('#learnVariantAnswer',badOutput);
        await s.check(tag+': '+item.id+' editing a validated forecast hides the rule until it matches again',
          !await page.isVisible('#learnVariantRule') && await page.textContent('#learnVariantResult')==='');
        await page.fill('#learnVariantAnswer',row.output.join('\n'));
        await page.click('#learnVariantForm button[type=submit]');
        await page.click('#learnVariantBack');
      };
      await page.click('#learnPractice');
      await page.click('#learnPrecheck');
      await s.check(tag+': first practice begins without the extra result or key',!await page.isVisible('#learnPreVariant') && !await page.isVisible('#okBtn'));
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
      await variant(step,'Никто\nЛена\n4');
      await page.click('#learnPreCopy');
      await s.check(tag+': copying restores both original fields with the empty line preserved',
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
      await page.locator('.rung[data-step="0"]').click();
      await page.click('#learnPrecheck'); await page.click('#learnPreVariant');
      await s.check(tag+': visible repeat restores the transfer draft rather than crediting it',
        await page.inputValue('#learnVariantAnswer')===step.optionalFollowup.output.join('\n') &&
        await page.evaluate(()=>!localStorage.getItem('pm.grade.opt')));
      await page.click('#learnVariantSkip');
      await page.click('#winClose');
      const resume=page.locator((mobile?'#plist':'.nav')+' [data-learn="start"]');
      await resume.click();
      if (await page.isVisible('#learnV2Optional')) await page.click('#learnV2Optional');
      await page.click('#learnTransfer');
      await page.locator('.step-title').filter({hasText:parcel.title}).waitFor();
      await page.click('#learnPrecheck');
      await page.fill('#learnPreAnswer',ifLet);
      await page.click('#learnPreForm button[type=submit]');
      await s.check(tag+': successful feedback also makes the bank attempt assisted, not solved',
        /Совпало с проверенным вариантом.*Код не запускался/.test(await page.textContent('#learnPreResult')) &&
        /разбором/.test(await page.textContent('#learnStatus')) && !(await read('pm.learn'))['solo.opt'] &&
        !Object.keys(await read('pm.bank.opt-b2')).length);
      await page.click('#learnPreBack'); await page.click('#winClose');
      await resume.click();
      if (await page.isVisible('#learnV2Optional')) await page.click('#learnV2Optional');
      await page.click('#learnTransfer');
      await page.locator('.step-title').filter({hasText:parcel.title}).waitFor();
      await page.click('#learnPrecheck');
      await s.check(tag+': Continue resumes an unfinished pilot draft even if nothing was copied to the editor',
        await page.inputValue('#learnPreAnswer')===ifLet && await page.inputValue('#ans')==='');
      for (const [label,code] of [['valid unfamiliar switch',strictCases[9][1]],['missing return',noReturn],['changed string spaces',changedLiteral]]) {
        await page.fill('#learnPreAnswer',code);
        await page.click('#learnPreForm button[type=submit]');
        await s.check(tag+': pre-key stays uncertain for '+label,
          /^Не могу подтвердить/.test(await page.textContent('#learnPreResult')) && !await page.isVisible('#okBtn'));
      }
      await variant(parcel,'Дни: 0\nДни: 0');
      await page.fill('#learnPreAnswer',map);
      await page.click('#learnPreForm button[type=submit]');
      await s.check(tag+': accepts a distinct verified single-expression alternative',
        /Совпало с проверенным вариантом/.test(await page.textContent('#learnPreResult')));
      await page.click('#learnPreCopy');
      await page.locator('#bankPrev').click();
      await page.locator('.step-title').filter({hasText:bank.title}).waitFor();
      await page.click('#learnPrecheck'); await page.fill('#learnPreAnswer',bank.check.outs[0].join('\n'));
      await page.click('#learnPreForm button[type=submit]');
      await variant(bank,'0 true\n7 false\n12 false');
      await page.click('#learnPreBack'); await page.click('#bankNext');
      await page.locator('.step-title').filter({hasText:parcel.title}).waitFor();
      await page.evaluate(()=>document.getElementById('strictBtn').click());
      await s.check(tag+': strict mode hides pre-key feedback', !await page.isVisible('#learnPrecheck'));
      await page.fill('#ans',noReturn);
      if (mobile) await page.tap('#skb button[data-k="key"]');
      else await page.click('#showKey');
      await page.waitForSelector('#ack',{state:'visible'});
      const verdict=await page.getAttribute('#ack','data-v');
      await s.check(tag+': after the key unmatched code has neither automatic approval nor an error label',
        verdict==='unsure' && await page.evaluate(()=>!localStorage.getItem('pm.bank.opt-b2')),verdict);

      const marksBeforeReload = await read('pm.learn'), draftsBeforeReload = await read('pm.studyDraft');
      await page.evaluate(()=>localStorage.removeItem('pm.strict'));
      await page.reload(); await entry.click();
      if (await page.isVisible('#learnV2Optional')) await page.click('#learnV2Optional');
      await page.click('#learnTransfer');
      await page.locator('.step-title').filter({hasText:parcel.title}).waitFor();
      await page.click('#learnPrecheck'); await page.click('#learnPreVariant');
      await s.check(tag+': full reload restores the pilot draft without changing existing marks or other drafts',
        await page.inputValue('#learnVariantAnswer')===parcel.optionalFollowup.output.join('\n') &&
        await page.inputValue('#learnVariantWhy')==='Мой отдельный набросок о новых данных' &&
        JSON.stringify(await read('pm.learn'))===JSON.stringify(marksBeforeReload) &&
        JSON.stringify(await read('pm.studyDraft'))===JSON.stringify(draftsBeforeReload));
      await page.click('#learnVariantSkip');
      if (!mobile && !inWebKit) {
        const pending=page.waitForEvent('download');
        await page.evaluate(()=>document.getElementById('exportBtn').click());
        const file=await pending, snapshot=JSON.parse(await fs.readFile(await file.path(),'utf8'));
        await s.check(tag+': ordinary export does not leak the separate forecast or explanation',
          !Object.hasOwn(snapshot.data,'pm.studyDraft') && !JSON.stringify(snapshot.data).includes('Мой отдельный набросок о новых данных'));
      }
      await s.check(tag+': flow has no page errors', errors.length===0, errors);
      await ctx.close();
    }
  } finally { await browser.close(); }
  return s.result();
}
module.exports = {run};
