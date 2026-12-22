/* Guided study runs independently of the memory and review schedule.
   A guide only receives the assignment, never its solution. */
function createStudy({data, state, esc, openFirst, openBank, openPractice, prerequisites, strictOn}) {
  const panel = document.createElement('dialog');
  panel.id = 'learn';
  panel.setAttribute('aria-labelledby', 'learnTitle');
  panel.innerHTML = `<header class="win-h learn-head"><b id="learnTag"></b>
    <span class="win-ctl"><button type="button" class="prefs-entry" aria-label="Настройки" title="Настройки" data-prefs aria-haspopup="dialog" aria-controls="settings"><span class="prefs-sr">Настройки</span></button><button id="learnClose" type="button" aria-label="Закрыть">×</button></span></header>
    <div id="learnBody"></div>`;
  document.body.appendChild(panel);
  const el = id => panel.querySelector('#' + id);
  const body = el('learnBody');
  el('learnClose').onclick = () => panel.close();
  panel.addEventListener('keydown', e => e.stopPropagation());
  panel.addEventListener('click', e => { if (e.target === panel) panel.close(); });
  const marks = () => state.get('marks');
  // A local draft is not a grade. Keep it out of export and Gist.
  const draftOf = key => state.get('drafts')[key] || '';
  const saveDraft = (key,value) => state.set('drafts',key,value ? value.slice(0,1000) : null);
  function bindDraft(input, key, initial='', afterEdit=()=>{}) {
    const read = () => draftOf(key) || initial;
    input.value = read();
    let edited = false;
    state.ready.then(()=>{
      if (edited || !input.isConnected) return;
      const recovered = read();
      if (input.value!==recovered) {
        input.value=recovered;
        afterEdit();
      }
    });
    input.addEventListener('input',()=>{
      edited=true;
      saveDraft(key,input.value);
      afterEdit();
    });
  }
  let hydrated=false;
  state.ready.then(()=>{ hydrated=true; refresh(); });
  const introState = (m = marks()) => ({
    count: data.start.filter((_, i) => m['intro.' + i]).length,
    next: data.start.findIndex((_, i) => !m['intro.' + i] && !m['skip.intro.' + i])
  });
  function record(key) {
    const previous=marks()[key];
    const saved=state.set('marks',key,previous||Date.now());
    if (!previous) refresh();
    return saved;
  }
  async function saveFinalAttempt(draftKey,value,markKey) {
    const result=await state.persistFinalAttempt(draftKey,value,markKey);
    refresh();
    return result;
  }
  function display(tag, title, html) {
    el('learnTag').textContent = tag;
    body.innerHTML = `<h2 tabindex="-1" id="learnTitle">${esc(title)}</h2>` + html;
    if (!panel.open) panel.showModal();
    el('learnTitle').focus({preventScroll: true});
    panel.scrollTop = 0;
  }
  const action = (id, label, primary = false) =>
    `<button type="button" id="${id}" class="${primary ? 'learn-primary' : ''}">${esc(label)}</button>`;
  const evidence = SynEvidence.mount({def:data.evidencePilot,panel,display,el,esc,action,assess:SynAssessment.assess,
    storage:{getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value)},
    markVisible(topic){
      const label=document.getElementById('evidencePracticeStatus');
      if(label?.dataset.topic===topic) label.textContent=evidence.stateText(topic);
    }
  });
  const edition = () => draftOf('intro.v2.edition');
  const hasLegacy = (m=marks()) => data.start.some((_,i) => m['intro.'+i] || m['skip.intro.'+i] || draftOf('intro.'+i));
  const prefersLegacy = (m=marks()) => edition()==='legacy' || (edition()!=='new' && hasLegacy(m) && !v2.touched(m));
  const openOptional = () => route(openFirst());
  const v2 = createFundamentals({definition:data.startV2,panel,display,el,action,esc,marks,draftOf,bindDraft,record,saveFinalAttempt,
    onEdit:refresh,openOptional,hasLegacy,openEditions:chooseEdition});
  function chooseEdition() {
    const old = introState(), kept = data.start.filter((_,i)=>Boolean(draftOf('intro.'+i))).length;
    display('ОСНОВЫ SWIFT · ВЫБОР РЕДАКЦИИ','Как продолжить основы?',
      `<p>В прежней редакции: ${old.count}/${data.start.length} зачтено · черновиков: ${kept}.</p>
       <p>В новой редакции другие задания, поэтому прежние отметки не становятся новыми зачётами. Твои прежние ответы остаются доступны.</p>
       <div class="learn-actions">${action('learnChooseNew','Открыть новый учебник',true)}
       ${action('learnChooseOld','Вернуться к прежней редакции')}${action('learnChooseOptional','К Optional без повторения основ')}</div>`);
    el('learnChooseNew').onclick = () => selectEdition('new',v2.open);
    el('learnChooseOld').onclick = () => selectEdition('legacy',()=>{
      const saved = data.start.findIndex((_,i)=>Boolean(draftOf('intro.'+i)));
      start(saved >= 0 ? saved : Math.max(0,introState().next));
    });
    el('learnChooseOptional').onclick = () => selectEdition('legacy',openOptional);
  }
  function selectEdition(name, onOpen) {
    saveDraft('intro.v2.edition',name);
    refresh();
    onOpen();
  }
  const norm = a => a.trim().replace(/[«»“”„]/g, '"').replace(/\r/g, '').replace(/−/g, '-').replace(/^(\d+),(\d+)$/, '$1.$2');
  function exercise(mount, item, onPass, draftKey) {
    const code = item.example.includes('\n');
    mount.innerHTML = `<div class="learn-example">${code ? '<pre>' + esc(item.example) + '</pre>' : esc(item.example)}</div>
      <form><label for="learnInput">${esc(item.prompt || (code ? 'Что получится? Введи одно значение.' : 'Твой короткий ответ'))}</label>
      <div class="learn-actions"><input autocorrect="off" autocomplete="off" autocapitalize="off" spellcheck="false" id="learnInput" maxlength="1000" required aria-describedby="learnFeedback">
      <button type="submit">Проверить</button></div></form>
      <p role="status" id="learnFeedback"></p>
      ${action('learnExplain', 'Показать разбор примера')}`;
    const input = el('learnInput');
    if (draftKey) bindDraft(input,draftKey,'',draftKey==='intro.0' ? refresh : undefined);
    const explanation = () => {
      el('learnFeedback').textContent = item.answer + ' — ' + item.why;
      el('learnExplain').hidden = true;
    };
    el('learnExplain').onclick = explanation;
    mount.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const value = norm(input.value);
      const insensitive = /^(да|нет|true|false|nil)$/.test(item.answer);
      if ((insensitive ? value.toLowerCase() : value) !== item.answer) {
        el('learnFeedback').textContent = 'Попробуй ещё раз. ' + item.retry;
        el('learnExplain').hidden = false;
        return;
      }
      explanation();
      el('learnFeedback').textContent = 'Верно. ' + item.why;
      if (draftKey) saveDraft(draftKey, '');
      onPass();
    };
  }
  const earlierOptional = (m=marks()) => !edition() && !hasLegacy(m) && !v2.touched(m) && (m['drill.opt'] || m['solo.opt']);
  function continueRoute() {
    if (earlierOptional()) return openOptional();
    if (edition()==='legacy') return continueLegacy();
    if (edition()==='new' || v2.touched() || !hasLegacy()) return v2.open();
    chooseEdition();
  }
  function continueLegacy() {
    const {next} = introState();
    if (next >= 0) return start(next);
    openOptional();
  }
  function start(index) {
    const all = data.start, m = marks(), item = all[index];
    const key = 'intro.' + index, done = !!m[key], last = index === all.length - 1;
    const dotsHtml = all.map((x, i) => {
      const cls = m['intro.' + i] ? 'done' : m['skip.intro.' + i] ? 'skipped' : '';
      const state = cls === 'done' ? ', выполнено' : cls === 'skipped' ? ', пропущено' : '';
      return `<button type="button" data-i="${i}" title="${esc(x.title)}" aria-label="${i+1}. ${esc(x.title)}${state}" aria-current="${i === index ? 'step' : 'false'}" class="${cls}">${i+1}</button>`;
    }).join('');
    display('ПРЕЖНЯЯ РЕДАКЦИЯ · ' + (index + 1) + ' / ' + all.length, item.title,
      `<div class="learn-dots">${dotsHtml}</div>
      <p>${esc(item.text)}</p><div id="learnTry"></div>
      <p id="learnStepStatus" role="status">${done ? 'Выполнено' : m['skip.' + key] ? 'Ранее пропущено' : 'Пока без зачёта'}</p>
      <div class="learn-actions">${index ? action('learnPrev', '← Назад') : ''}
      ${!done ? action('learnSkip', 'Пропустить пока') : ''}
      ${action('learnMore', last ? 'Дальше по маршруту →' : 'Дальше →', true)}</div>${action('learnNewEdition','К новому учебнику')}`);
    el('learnNewEdition').onclick = () => selectEdition('new',v2.open);
    const dots = panel.querySelectorAll('[data-i]'), more = el('learnMore'), skip = el('learnSkip');
    const onward = () => {
      if (!last) return start(index + 1);
      continueLegacy();
    };
    dots.forEach((b, i) => b.onclick = () => start(i));
    if (index) el('learnPrev').onclick = () => start(index - 1);
    more.disabled = !done;
    more.onclick = onward;
    if (skip) skip.onclick = () => {
      record('skip.' + key);
      onward();
    };
    exercise(el('learnTry'), item, () => {
      record(key);
      dots[index].classList.remove('skipped');
      dots[index].classList.add('done');
      dots[index].setAttribute('aria-label', (index + 1) + '. ' + item.title + ', выполнено');
      el('learnStepStatus').textContent = 'Выполнено';
      more.disabled = false;
      if (skip) skip.hidden = true;
    }, key);
  }
  function refresh() {
    const m = marks(), {next} = introState(m);
    let label = '';
    if (!edition() && hasLegacy(m) && !v2.touched(m)) label = 'Продолжить · выбрать редакцию';
    else if (edition()==='legacy') {
      if (next >= 0) label = 'Продолжить · прежние основы ' + (next + 1) + '/' + data.start.length;
    } else if (!earlierOptional(m)) label = v2.describe();
    if (!label) label = m['solo.opt'] ? 'Маршрут Optional · результат' :
      m['drill.opt'] ? 'Продолжить · новая задача Optional' : 'Продолжить · разминка Optional';
    document.querySelectorAll('[data-learn="start"]').forEach(b => { b.textContent = label; });
  }
  const modes = {
    'Предскажи вывод': ['Начни с первого значения. После каждого изменения обновляй запись на бумаге. На каждом print добавляй строку вывода.', 'До строки ___ → операция ___ → стало ___ → вывод ___'],
    'Найди ошибку': ['Назови ожидаемое поведение. Найди один вход, на котором программа расходится с ним. Исправь первую причину и повтори запуск.', 'Вход ___ → ожидание ___ → факт ___ → первая неверная строка ___'],
    'Устно': ['Объясни правило одним предложением. Покажи его на примере и назови последствие нарушения.', 'Это ___ . Нужно, потому что ___ . Если убрать, произойдёт ___ .'],
    'Допиши': ['Сначала определи тип результата. Проверь, какие данные уже есть в заготовке и чего не хватает для одного обычного случая. Затем проверь крайний случай.', 'Вход ___ → проверка ___ → действие ___ → результат ___'],
    'Перепиши': ['Выпиши, какое поведение должно сохраниться. Раздели изменяемые данные и действия, затем сравни результаты двух вариантов на одном входе.', 'Сохраняю ___ → меняю ___ → проверяю на ___']
  };
  const types = ['Предскажи вывод', 'Допиши', 'Допиши', 'Найди ошибку', 'Устно', 'Перепиши', 'Допиши'];
  function guide(topic, task, bank, step) {
    const g = data.guides[topic.id];
    const transfer = !bank && step === 5;
    const type = !bank ? types[step] :
      /^Предскажи/.test(task.type) ? 'Предскажи вывод' :
      /^(Найди|Код-ревью|Диагностика|Проверь)/.test(task.type) ? 'Найди ошибку' :
      /^(Планирование|Сдача|Тест-кейсы|Разбор)/.test(task.type) ? 'Устно' : task.type;
    const [plan, frame] = modes[type] || modes['Допиши'];
    const advice = bank ? plan : transfer ? g.transfer : g.steps[step] || plan;
    const blocks = [
      ['С чего начать', '<p>' + esc(bank ? task.hint : g.question) + '</p>'],
      ['План решения', '<p>' + esc(advice) + '</p>'],
      ['Похожий пример по теме', '<div id="learnTry"></div>'],
      ['Каркас для черновика', '<p>Подставь свои значения вместо пропусков. Это ориентир, его можно изменить под условие.</p><pre>' +
        esc(transfer ? g.frame : frame) + '</pre>']
    ];
    display('ПРАКТИКА · ' + topic.title, task.title,
      `<details><summary>Посмотреть условие</summary><p>${esc(task.prompt)}</p>${task.code ? '<pre>'+esc(task.code)+'</pre>' : ''}</details>
       <div id="learnSteps"></div><div class="learn-actions">${action('learnReturn','К решению')}${action('learnMore','Дальше',true)}</div>`);
    let next = 0;
    function more() {
      const [title, content] = blocks[next++];
      el('learnSteps').insertAdjacentHTML('beforeend', `<section><h3 tabindex="-1">${next} / 4 · ${title}</h3>${content}</section>`);
      if (next === 3) exercise(el('learnTry'), g, () => record('drill.'+topic.id));
      const b = el('learnMore');
      if (next === blocks.length) b.hidden = true;
      else b.textContent = blocks[next][0] + ' →';
      if (next > 1) {
        const heading = el('learnSteps').lastElementChild.firstElementChild;
        heading.focus({preventScroll:true});
        heading.scrollIntoView({block:'start'});
      }
    }
    el('learnMore').onclick = more;
    el('learnReturn').onclick = () => panel.close();
    more();
  }
  function project(t) {
    const p = data.projects[t.b];
    return `<details class="learn-project"><summary>Мини-проект ветки · ${esc(p.title)}</summary>
      <p>${esc(p.brief)}</p><ol>${p.steps.map(s => '<li>'+esc(s)+'</li>').join('')}</ol>
      <p>Проверь в Playground или Xcode. Затем повтори на других данных без образца.</p></details>`;
  }
  function route(t) {
    if (!hydrated) { state.ready.then(()=>route(t)); return; }
    const g = data.guides[t.id], m = marks();
    const optional = t.id === 'opt';
    const legacy = prefersLegacy(m), intro = legacy ? introState(m) : v2.state(m);
    const lessonCount = legacy ? data.start.length : data.startV2.lessons.length;
    const label = legacy ? 'Прежние основы' : 'Новые основы · совпадения вывода';
    const finalStatus = intro.attempted ? ' · Мини-финал: есть попытка' : intro.skipped ? ' · Мини-финал отложен' : '';
    const previous = prerequisites(t.id);
    const review = previous.length ? `<details><summary>Что пригодится из прошлых тем · ${previous.length}</summary>
      ${previous.map(p => `<p><b>${esc(p.title)}</b> · ${p.status === 'done' ? 'зачтено' : 'повтори'}<br>
      ${esc(data.guides[p.id].question)}<br>${esc(p.sub)}</p>`).join('')}</details>` : '';
    display('МАРШРУТ · ' + t.title, 'Проверь себя на примере',
      `${optional ? `<p class="learn-path">${label}: ${intro.count}/${lessonCount}${finalStatus} · Разминка: <span id="learnWarmStatus">${m['drill.opt'] ? 'выполнена' : 'впереди'}</span> · Новая задача: ${m['solo.opt'] ? 'решена без подсказок (самооценка)' : 'впереди'}</p>` : ''}
       ${review}${optional ? v2.optionalIntro() : ''}<p>${esc(g.question)}</p><div id="learnTry"></div>
       ${optional ? `<div class="learn-actions">${action('learnTransfer', m['solo.opt'] ? 'К новой задаче →' : 'Попробовать новую задачу →', true)}</div>
       <p>Попробуй решить без подсказок. Если пока трудно, вернись к шагам практики. Разминка и разбор не заменяют самостоятельную попытку.</p>` : ''}
       <h3>Как пройти тему</h3>
       <ol><li>Разбери пример урока. Перед запуском предскажи результат.</li>
       <li>Ступени 1–4. Разбери код, допиши своё решение, найди ошибку.</li>
       <li>На пятой объясни правило, на шестой примени к другому условию.</li>
       <li>На седьмой восстанови решение без помощи и ответь на три вопроса «Выгрузки».</li></ol>
       <div class="learn-actions">${action('learnRead','К уроку')}${action('learnPractice','К практике →',true)}</div>
       <h3>Мой прогресс</h3>
       <p>По памяти · ${t.legacy ? 'перенесено из старого курса' : t.status === 'done' ? 'зачтено' : 'в работе'}<br>
       Применил сам · ${m['solo.'+t.id] ? 'да' : 'пока нет'}</p>
       <p>Самооценка. Для отметки «Применил сам» реши новую задачу банка с первой попытки без подсказок, открой ключ для сверки и выбери «Вспомнил».</p>
       ${project(t)}<div class="learn-actions">${action('learnBasics', intro.next >= 0 ? 'К основам Swift' : 'Повторить основы Swift')}
       ${optional && !legacy ? action('learnReviewFinal','К мини-финалу основ') : ''}
       ${hasLegacy(m) ? action('learnChooseEdition','Выбрать редакцию') : ''}${action('learnBank','К банку задач →')}</div>`);
    const transfer = el('learnTransfer');
    if (transfer) {
      transfer.disabled = !m['drill.opt'] && !m['solo.opt'];
      transfer.onclick = () => { panel.close(); openBank(true); };
    }
    exercise(el('learnTry'), g, () => {
      record('drill.' + t.id);
      if (transfer) { transfer.disabled = false; el('learnWarmStatus').textContent = 'выполнена'; }
    }, optional ? 'drill.opt' : null);
    el('learnRead').onclick = () => panel.close();
    el('learnPractice').onclick = () => { panel.close(); openPractice(); };
    el('learnBasics').onclick = () => {
      if (!legacy) return v2.review();
      const m = marks(), firstMissing = data.start.findIndex((_, i) => !m['intro.' + i]);
      start(firstMissing < 0 ? 0 : firstMissing);
    };
    if (el('learnReviewFinal')) el('learnReviewFinal').onclick = v2.finale;
    if (el('learnChooseEdition')) el('learnChooseEdition').onclick = chooseEdition;
    el('learnBank').onclick = () => { panel.close(); openBank(); };
  }
  const preKey = task => 'pre.optional.' + task.id;
  const followupKey = task => preKey(task)+'.transfer.'+task.optionalFollowup.id;
  function hasPilotDraft(task) {
    if (!task.optionalFollowup) return false;
    const base=preKey(task), variant=followupKey(task);
    return [base, base+'.why', variant, variant+'.why', variant+'.rule'].some(key=>draftOf(key).trim());
  }
  const joinPreAnswer = (value, why) => value + (why.trim() ? '\n\n' + why : '');
  const feedback = (v, why, msgs=[]) => ({v, why, msgs, qs:[]});

  // The three pilot screens compare explicitly separated data, not a guess about prose.
  function pilotVerdict(task, answer) {
    if (!task.optionalFollowup) return null;
    const ch = task.check;
    if (SynCheck.kindOf(ch) === 'code') {
      const exact = SynCheck.verdict(answer, task);
      return exact?.v === 'ok' ? exact : feedback('unsure', 'pilot-code',
        ['Код не запускался. Совпадение с проверенным вариантом не подтверждено; это не отметка об ошибке.']);
    }
    const key = preKey(task), value = draftOf(key), why = draftOf(key + '.why');
    const separated = value !== '' && joinPreAnswer(value, why) === answer;
    const raw = separated ? value : answer;
    const check = SynCheck.checkOutputOnly(raw, ch);
    if (check?.v === 'ok') return feedback('ok', 'outs');
    const known = (ch.wrong || []).find(w => SynCheck.checkOutputOnly(raw, {outs:[w.out]})?.v === 'ok');
    if (known) return feedback('no', 'wrong', [known.msg]);
    if (separated && check?.v === 'line') return feedback('no', 'line',
      ['Строка '+check.line+' отличается от точного вывода. Пояснение не проверено.']);
    if (separated && check?.v === 'count') return feedback('no', 'count',
      ['Число строк в отдельном поле вывода не совпало. Пояснение не проверено.']);
    return feedback('unsure', 'pilot-output',
      ['Не удалось точно сопоставить строки. Для точной сверки введи вывод и пояснение в отдельных полях; свой черновик можно оставить как есть.']);
  }

  function precheck(task, mode, currentAnswer, onAssist, onUse) {
    if (!hydrated) { state.ready.then(()=>precheck(task,mode,currentAnswer,onAssist,onUse)); return; }
    const output = mode === 'predict', key = preKey(task);
    const primary = output ? 'Вывод программы' : 'Твоё исправление';
    display('ПРОВЕРКА ДО КЛЮЧА · OPTIONAL', task.title,
      `<details><summary>Посмотреть условие</summary><p>${esc(task.prompt)}</p>${task.code ? '<pre>'+esc(task.code)+'</pre>' : ''}</details>
       <p>${output ? 'Введи строки вывода по порядку, без нумерации. Если программа печатает пустую строку, оставь её пустой.' :
        'Вставь код. Сравню его с проверенными вариантами: отступы могут отличаться. Код не запускается, ключ остаётся закрытым.'}</p>
       <form id="learnPreForm" class="learn-pilot-form">
         <label for="learnPreAnswer">${primary}</label><textarea id="learnPreAnswer" rows="4" maxlength="1000" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"></textarea>
         ${output ? '<label for="learnPreWhy">Почему так? (для твоей сверки)</label><textarea id="learnPreWhy" rows="3" maxlength="1000" spellcheck="false"></textarea>' : ''}
         <div class="learn-actions"><button type="submit" class="learn-primary">Проверить попытку</button>
         ${action('learnPreCopy', currentAnswer.trim() ? 'Заменить черновик этими полями' : 'Перенести в черновик')}</div>
       </form>
       <p id="learnPreResult" class="learn-pilot-status" role="status"></p>
       <p>${output ? 'Пояснение сайт не оценивает. ' : ''}Проверка даёт обратную связь, не ставит зачёт и не считается попыткой без помощи.</p>
       <div class="learn-actions">${action('learnPreVariant','Попробовать другие данные →')}${action('learnPreBack','Вернуться без замены')}</div>`);
    const value = el('learnPreAnswer'), why = el('learnPreWhy'), note = el('learnPreResult'), variant = el('learnPreVariant');
    const canCopy = () => el('learnPreCopy').disabled = !value.value.trim() && !(why && why.value.trim());
    const edit = () => { note.textContent = ''; canCopy(); };
    bindDraft(value, key, output ? '' : currentAnswer.slice(0,1000), edit);
    if (why) bindDraft(why, key + '.why', '', edit);
    canCopy();
    variant.hidden = !draftOf(key + '.checked');
    variant.onclick = () => optionalFollowup(task, () => precheck(task,mode,currentAnswer,onAssist,onUse));
    el('learnPreBack').onclick = () => panel.close();
    el('learnPreCopy').onclick = () => {
      onUse(joinPreAnswer(value.value, why?.value || ''));
      panel.close();
    };
    el('learnPreForm').onsubmit = e => {
      e.preventDefault();
      if (!value.value.trim()) { note.textContent = 'Сначала введи свой ответ.'; return; }
      // Even successful feedback changes the conditions of a first unaided bank attempt.
      onAssist();
      saveDraft(key + '.checked','1');
      variant.hidden = false;
      if (output) {
        const res = SynCheck.checkOutputOnly(value.value, task.check);
        if (!res) note.textContent = 'Для этой задачи такой проверки пока нет.';
        else if (res.v === 'ok') note.textContent = 'Вывод совпал. Пояснение не проверено; ключ остаётся закрытым.';
        else if (res.v === 'count') note.textContent = 'Не совпало число строк. Запиши по одной строке на каждый print, включая пустые строки.';
        else note.textContent = 'Проверь строку ' + res.line + ': проследи, какое значение дошло до этого print.';
      } else {
        const res = pilotVerdict(task,value.value);
        note.textContent = res?.v === 'ok'
          ? 'Совпало с проверенным вариантом. Код не запускался; ключ остаётся закрытым.'
          : 'Не могу подтвердить этот вариант. Код не запускался; другое правильное решение возможно. Проверь свой код на посылке с прогнозом и без него.';
      }
    };
  }

  function optionalFollowup(task, back) {
    const row = task.optionalFollowup, key = followupKey(task);
    display('НОВЫЕ ДАННЫЕ · OPTIONAL',row.title,
      `<p>Предскажи вывод этого примера, не запуская его. Запиши строки по порядку; пустая строка остаётся пустой.</p>
       <pre>${esc(row.code)}</pre>
       <form id="learnVariantForm" class="learn-pilot-form">
         <label for="learnVariantAnswer">Прогноз на новых данных</label>
         <textarea id="learnVariantAnswer" rows="4" maxlength="1000" spellcheck="false" aria-describedby="learnVariantResult"></textarea>
         <label for="learnVariantWhy">Как ты рассуждал? (необязательно)</label>
         <textarea id="learnVariantWhy" rows="3" maxlength="1000" spellcheck="false"></textarea>
         <div class="learn-actions"><button type="submit" class="learn-primary">Проверить прогноз</button></div>
       </form>
       <p id="learnVariantResult" class="learn-pilot-status" role="status"></p>
       <section id="learnVariantRule" hidden aria-labelledby="learnVariantRuleTitle">
         <h3 id="learnVariantRuleTitle">Отдельно проверь правило</h3>
         <p id="learnVariantRuleQuestion">${esc(row.rule.question)}</p>
         <div class="learn-rule-picks" role="group" aria-labelledby="learnVariantRuleQuestion">
           ${row.rule.choices.map((choice,i)=>`<button type="button" data-choice="${i}" aria-pressed="false">${esc(choice)}</button>`).join('')}
         </div>
         <div class="learn-actions">${action('learnRuleCheck','Проверить правило')}</div>
         <p id="learnRuleResult" class="learn-pilot-status" role="status"></p>
       </section>
       <p>Проверяются один новый прогноз и один вопрос о правиле. Пояснение остаётся твоей заметкой; зачёт курса не меняется.</p>
       <div class="learn-actions">${action('learnVariantBack','← К первой попытке')}${action('learnVariantSkip','Не сейчас')}</div>`);
    const value=el('learnVariantAnswer'), note=el('learnVariantResult'), rule=el('learnVariantRule'), ruleNote=el('learnRuleResult');
    const rubric={outs:[row.output]};
    function updateRuleVisibility() {
      rule.hidden=!(draftOf(key+'.matched') && SynCheck.checkOutputOnly(value.value,rubric)?.v==='ok');
      if (rule.hidden) ruleNote.textContent='';
    }
    bindDraft(value,key,'',()=>{note.textContent='';updateRuleVisibility();});
    bindDraft(el('learnVariantWhy'),key+'.why');
    el('learnVariantBack').onclick=back;
    el('learnVariantSkip').onclick=()=>panel.close();
    updateRuleVisibility();
    const choices=[...rule.querySelectorAll('[data-choice]')], checkRule=el('learnRuleCheck');
    let choice=draftOf(key+'.rule');
    function showChoice() {
      checkRule.disabled=!choices.some(button=>button.dataset.choice===choice);
      choices.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.choice===choice)));
    }
    showChoice();
    choices.forEach(button=>{button.onclick=()=>{
      choice=button.dataset.choice;
      saveDraft(key+'.rule',choice);
      showChoice();
      ruleNote.textContent='';
    };});
    checkRule.onclick=()=>{
      if (!choice || rule.hidden) return;
      ruleNote.textContent=Number(choice)===row.rule.correct ? 'Правило в этом случае совпало. '+row.rule.why :
        'Ответ о правиле не совпал. Вернись к значениям в коде и попробуй снова.';
    };
    el('learnVariantForm').onsubmit=e=>{
      e.preventDefault();
      const result=SynCheck.checkOutputOnly(value.value,rubric);
      if (result?.v==='empty' || !value.value.trim()) {note.textContent='Сначала запиши свой прогноз.';return;}
      if (!result) {note.textContent='Не удалось сравнить этот прогноз.';return;}
      saveDraft(key+'.matched',result.v==='ok'?'1':'');
      // The rule question itself can disclose a line of output, so leave a wrong forecast retry unprompted.
      updateRuleVisibility();
      note.textContent=result.v==='ok' ? 'Прогноз на новых данных совпал. Пояснение не проверено.' :
        result.v==='count' ? 'Не совпало число строк. Запиши результат каждого print; пустые строки тоже считаются.' :
        'Проверь строку '+result.line+'. Можно исправить прогноз и сравнить ещё раз.';
    };
  }
  document.addEventListener('click', e => {
    if (e.target.closest('[data-learn="start"]')) {
      if (hydrated) continueRoute();
      else state.ready.then(continueRoute);
    }
  });
  const fresh = (id, stats) => !(stats.ok || stats.no || stats.last || marks()['seen.'+id]);
  return {start, refresh, project, route, fresh, record, marks, precheck, pilotVerdict, hasPilotDraft, evidence,
    reloadMarks:state.reloadMarksFromLegacy,
    hint(topic, task, bank, step) {
      if (strictOn()) return;
      if (bank) record('seen.'+task.id);
      guide(topic, task, bank, step);
    }
  };
}
