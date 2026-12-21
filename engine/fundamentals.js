/* The second edition has stable lesson IDs. Its checks and local notes never read v1 keys. */
function createFundamentals({definition, panel, display, el, action, esc, marks, draftOf, bindDraft, record, saveFinalAttempt,
  onEdit, openOptional, hasLegacy, openEditions}) {
  const {lessons, finale: ending, optionalBridge: bridge} = definition;
  const key = (item, part) => `intro.v2.${item.id}.${part}`;
  const finalKey = part => key(ending, part);
  const prose = value => esc(value).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  const paragraphs = texts => texts.map(text => `<p>${prose(text)}</p>`).join('');
  const pre = text => `<pre tabindex="0">${esc(text)}</pre>`;
  const setup = value => value ? `<details><summary>Код, на который опирается пример</summary>${pre(value)}</details>` : '';
  const field = (id, label, rows) => `<label for="${id}">${label}</label>
    <textarea id="${id}" rows="${rows}" maxlength="1000" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"></textarea>`;
  const editionButton = () => hasLegacy() ? action('learnV2Editions','Выбрать редакцию') : '';
  function bindEditionButton() {
    const button = el('learnV2Editions');
    if (button) button.onclick = openEditions;
  }
  function state(m = marks()) {
    const count = lessons.filter(item => m[key(item, 'matched')]).length;
    const next = lessons.findIndex(item => !m[key(item, 'matched')] && !m[key(item, 'skipped')]);
    const attempted = Boolean(m[finalKey('attempt')]);
    const skipped = Boolean(m[finalKey('skipped')]);
    return {count, next, attempted, skipped};
  }
  function touched(m = marks()) {
    return lessons.some(item => m[key(item,'attempt')] || m[key(item,'matched')] || m[key(item,'skipped')] ||
      ['draft','why','transfer'].some(part => draftOf(key(item,part)))) ||
      m[finalKey('attempt')] || m[finalKey('skipped')] || ['draft','forecast'].some(part => draftOf(finalKey(part)));
  }
  function forecastMessage(result) {
    if (result.reason === 'one-extra-blank')
      return 'В твоём ответе строка ' + result.line + ' лишняя: она пустая. Остальной вывод совпал. Убери её и сравни ещё раз.';
    if (result.reason === 'line-count')
      return 'Не совпало число строк. Проверь, не пропустил ли ты строку и нет ли лишней.';
    if (result.reason === 'line-content')
      return 'Проверь строку ' + result.line + ' в своём ответе: проследи, что выводит команда на этом шаге.';
    return 'Не удалось сравнить этот прогноз. Твой ответ остался в поле.';
  }
  function readAttemptKey(button, answerBox, canRead, html) {
    button.onclick = () => {
      if (!canRead()) return;
      if (answerBox.hidden) {
        answerBox.innerHTML = html();
        answerBox.hidden = false;
        button.textContent = 'Скрыть ключ';
      } else {
        answerBox.hidden = true;
        answerBox.textContent = '';
        button.textContent = 'Свериться с ключом';
      }
      button.setAttribute('aria-expanded', String(!answerBox.hidden));
    };
  }
  function connectDraft(id, storage, options = {}) {
    const node = el(id);
    bindDraft(node, storage, '', () => {
      if (options.edited) options.edited();
      if (options.updateEntry) onEdit();
    });
    return node;
  }
  function submitKeyboard(form, input) {
    input.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
      e.preventDefault();
      form.requestSubmit();
    });
  }
  function step(index, fromFinal = false) {
    const item = lessons[index], m = marks();
    const attempt = key(item,'attempt'), matched = key(item,'matched'), skipped = key(item,'skipped');
    const wasMatched = Boolean(m[matched]);
    const nav = lessons.map((row,i) => {
      const checked = Boolean(m[key(row,'matched')]), overlooked = Boolean(m[key(row,'skipped')]);
      const kind = checked ? 'done' : overlooked ? 'skipped' : '';
      const label = (i+1) + '. ' + row.title + (checked ? ', вывод совпадал' : overlooked ? ', отложено' : '');
      return `<button type="button" data-v2-step="${i}" class="${kind}" aria-current="${index===i ? 'step' : 'false'}" aria-label="${esc(label)}">${i+1}</button>`;
    }).join('');
    display(`ОСНОВЫ SWIFT · ${index+1}/${lessons.length}`, item.title,
      `<nav class="learn-dots" aria-label="Новый маршрут: уроки">${nav}</nav>
       <p>${prose(item.short)}</p>
       <details class="learn-v2-depth"><summary>Почему так · учебниковый разбор</summary>
         ${paragraphs(item.worked.before)}${setup(item.worked.setup)}${pre(item.worked.code)}${paragraphs(item.worked.after)}
       </details>
       <h3>Твоя попытка</h3><p>${prose(item.practice.prompt)}</p>
       ${setup(item.practice.setup)}${pre(item.practice.code)}
       <form id="learnV2Form" class="learn-v2-form">
         ${field('learnV2Output','Прогноз: вывод по строкам',3)}
         <details><summary>Записать своё объяснение (необязательно)</summary>
           ${field('learnV2Why','Почему код так работает? Чего он не делает?',3)}</details>
         <div class="learn-actions"><button type="submit" class="learn-primary">Сравнить вывод</button></div>
       </form>
       <p id="learnV2Feedback" role="status">${wasMatched ? 'Ранее вывод совпал. Объяснение не проверялось.' : m[skipped] ? 'Урок отложен; попытку можно сделать сейчас.' : 'Сайт сравнивает только вывод, не запускает код и не оценивает объяснение.'}</p>
       <button type="button" id="learnV2Key" aria-controls="learnV2Answer" aria-expanded="false" ${m[attempt] ? '' : 'hidden'}>Свериться с ключом</button>
       <section id="learnV2Answer" hidden aria-label="Ключ к прогнозу"></section>
       <details class="learn-v2-depth"><summary>Перенос · измени условие</summary><p>${prose(item.transfer)}</p>
         ${field('learnV2Transfer','Твой вариант или заметка (не оценивается)',3)}</details>
       <p class="learn-v2-next"><strong>Дальше.</strong> ${prose(item.next)}</p>
       <div class="learn-actions">
         ${index ? action('learnV2Prev','← Назад') : ''}
         ${fromFinal ? action('learnV2BackFinal','Вернуться к итогу') : ''}
         ${wasMatched ? '' : action('learnV2Skip','Отложить урок')}
         ${action('learnV2Next', index < lessons.length-1 ? 'Дальше →' : 'К итогу основ →',true)}
       </div>${editionButton()}`);
    const feedback = el('learnV2Feedback'), form = el('learnV2Form'), more = el('learnV2Next');
    const answer = connectDraft('learnV2Output',key(item,'draft'), {updateEntry:index===0, edited() {
      feedback.textContent = marks()[matched] ? 'Ранее вывод совпал. Этот вариант ещё не сравнивался.' : '';
    }});
    connectDraft('learnV2Why',key(item,'why'));
    connectDraft('learnV2Transfer',key(item,'transfer'));
    const keyButton = el('learnV2Key');
    readAttemptKey(keyButton,el('learnV2Answer'),()=>marks()[attempt],()=>pre(item.practice.output.join('\n'))+paragraphs([item.practice.why]));
    submitKeyboard(form,answer);
    more.disabled = !wasMatched;
    const onward = () => {
      if (index < lessons.length-1) return step(index+1,fromFinal);
      const {next} = state();
      return next>=0 ? step(next,fromFinal) : finale();
    };
    more.onclick = onward;
    const skip = el('learnV2Skip');
    if (skip) skip.onclick = () => { record(skipped); onward(); };
    if (index) el('learnV2Prev').onclick = () => step(index-1,fromFinal);
    if (fromFinal) el('learnV2BackFinal').onclick = finale;
    panel.querySelectorAll('[data-v2-step]').forEach(button => button.onclick = () => step(Number(button.dataset.v2Step),fromFinal));
    bindEditionButton();
    form.onsubmit = e => {
      e.preventDefault();
      if (!answer.value.trim()) { feedback.textContent='Сначала запиши свой прогноз.'; return; }
      record(attempt);
      keyButton.hidden = false;
      const outcome = SynAssessment.assess({kind:'stdout', lines:item.practice.output, policy:'v2Console'}, answer.value);
      if (outcome.status !== 'matched') {
        feedback.textContent = forecastMessage(outcome);
        return;
      }
      const saved = record(matched);
      const checkedText='Вывод совпал. Объяснение и перенос сайт не проверял.';
      const submitted=answer.value;
      feedback.textContent=checkedText;
      saved.then(confirmed=>{
        if (!confirmed && form.isConnected && answer.value===submitted && feedback.textContent===checkedText) {
          feedback.textContent+=' Устройство не подтвердило сохранение отметки.';
        }
      });
      more.disabled = false;
      if (skip) skip.hidden = true;
      const dot = panel.querySelector(`[data-v2-step="${index}"]`);
      dot.classList.remove('skipped');
      dot.classList.add('done');
      dot.setAttribute('aria-label',(index+1)+'. '+item.title+', вывод совпадал');
    };
  }
  function finale() {
    const m=marks(), attempt = finalKey('attempt');
    const map = ending.links.map(row=>{
      const index=lessons.findIndex(lesson=>lesson.id===row.lesson);
      return `<li><button type="button" data-v2-review="${index}">Урок ${index+1} · ${esc(row.label)}</button></li>`;
    }).join('');
    display('ОСНОВЫ SWIFT · МИНИ-ФИНАЛ', ending.title,
      `<p>${prose(ending.short)}</p>
       <details class="learn-v2-depth"><summary>Где учились нужным приёмам</summary><ol>${map}</ol></details>
       <h3>Твоя попытка</h3><p>${prose(ending.task)}</p>
       <details class="learn-v2-depth"><summary>Перенос · измени входные данные</summary><p>${prose(ending.transfer)}</p></details>
       <form id="learnV2FinalForm" class="learn-v2-form">
         <details><summary>Выписать ожидаемый вывод</summary>${field('learnV2FinalForecast','Прогноз перед запуском (не оценивается)',3)}</details>
         ${field('learnV2FinalDraft','Твоё решение (сохраняется на этом устройстве)',7)}
         <div class="learn-actions"><button type="submit" class="learn-primary">Сохранить попытку</button></div>
       </form>
       <p id="learnV2FinalStatus" role="status">${m[attempt] ? 'Есть своя попытка. Сайт её не проверял.' :
          m[finalKey('skipped')] ? 'Мини-финал отложен. К нему можно вернуться.' : 'Попытка и проверенное решение не одно и то же: сайт не запускает код.'}</p>
       <button type="button" id="learnV2FinalKey" aria-controls="learnV2FinalAnswer" aria-expanded="false" ${m[attempt] ? '' : 'hidden'}>Свериться с ключом</button>
       <section id="learnV2FinalAnswer" hidden aria-label="Вариант решения для сверки"></section>
       <details class="learn-v2-depth"><summary>Что означает итог основ</summary><p>${prose(ending.next)}</p></details>
       <div class="learn-actions">
         ${action('learnV2FinalBack','← К уроку 10')}
         ${action('learnV2Optional',m[attempt] ? 'К разминке Optional →' : 'К Optional без мини-финала',true)}
       </div>${editionButton()}`);
    const form=el('learnV2FinalForm'), status=el('learnV2FinalStatus'), keyButton=el('learnV2FinalKey');
    const go=el('learnV2Optional'), draft=connectDraft('learnV2FinalDraft',finalKey('draft'));
    const submit=form.querySelector('button[type=submit]');
    let saving=false, attemptedHere=false;
    const forecast=connectDraft('learnV2FinalForecast',finalKey('forecast'));
    submitKeyboard(form,draft);
    readAttemptKey(keyButton,el('learnV2FinalAnswer'),()=>attemptedHere || marks()[attempt],()=>`<h3>Один рабочий вариант</h3>${pre(ending.code)}
      ${ending.cases.map(item=>`<h3>${esc(item.label)}</h3>${pre(item.output.join('\n'))}`).join('')}
      <p>Другой код может дать тот же результат. Сверь три входа и объясни, когда работает цикл и когда появляется запасное имя.</p>`);
    form.onsubmit = async e => {
      e.preventDefault();
      if (saving) return;
      if (!draft.value.trim()) { status.textContent='Сначала запиши своё решение. Можно вернуться позже.'; return; }
      saving=true; submit.disabled=go.disabled=draft.readOnly=forecast.readOnly=true;
      status.textContent='Сохраняем черновик и отметку о попытке…';
      let result={saved:false,draftSaved:false};
      try { result=await saveFinalAttempt(finalKey('draft'),draft.value,attempt); } catch (_) {}
      if (!form.isConnected) return;
      saving=false; submit.disabled=go.disabled=draft.readOnly=forecast.readOnly=false;
      attemptedHere=true; keyButton.hidden=false;
      if (result.saved) {
        status.textContent='Попытка сохранена на этом устройстве. Код не запускался и не оценивался.';
        go.textContent='К разминке Optional →';
      } else {
        status.textContent=result.draftSaved ?
          'Черновик сохранён, но отметку о попытке сохранить не удалось. Можно повторить. Код не запускался.' :
          'Не удалось сохранить черновик и отметку. Скопируй своё решение перед закрытием. Код не запускался.';
      }
    };
    panel.querySelectorAll('[data-v2-review]').forEach(b=>b.onclick=()=>step(Number(b.dataset.v2Review),true));
    el('learnV2FinalBack').onclick=()=>step(lessons.length-1,true);
    go.onclick=()=>{ if (!marks()[attempt]) record(finalKey('skipped')); openOptional(); };
    bindEditionButton();
  }
  function open() {
    const {next,attempted,skipped} = state();
    if (next>=0) return step(next);
    if (!attempted && !skipped) return finale();
    openOptional();
  }
  function describe() {
    const {next,count,attempted,skipped}=state();
    if (next>=0) return !next && !count && !touched() ? 'Начать с нуля · Swift' : `Продолжить · Swift ${next+1}/${lessons.length}`;
    return attempted || skipped ? '' : 'Продолжить · мини-финал основ';
  }
  return {open, state, touched, describe, finale,
    review(){ const {next}=state(); step(Math.max(0,next)); },
    optionalIntro(){return `<section class="learn-v2-depth"><p>${prose(bridge.short)}</p>
       <details><summary>Как читается ?.count</summary>${pre(bridge.code)}<p>${prose(bridge.why)}</p></details></section>`;}
  };
}
