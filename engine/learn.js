/* Guided study runs independently of the memory and review schedule.
   A guide only receives the assignment, never its solution. */
function createStudy({data, store, esc, openFirst, openBank, openPractice, prerequisites, strictOn}) {
  const panel = document.createElement('dialog');
  panel.id = 'learn';
  panel.setAttribute('aria-labelledby', 'learnTitle');
  panel.innerHTML = `<div class="learn-head"><span id="learnTag"></span>
    <button id="learnClose" type="button" aria-label="Закрыть">×</button></div>
    <div id="learnBody"></div>`;
  document.body.appendChild(panel);
  const el = id => panel.querySelector('#' + id);
  const body = el('learnBody');
  el('learnClose').onclick = () => panel.close();
  panel.addEventListener('keydown', e => e.stopPropagation());
  panel.addEventListener('click', e => { if (e.target === panel) panel.close(); });
  const marks = () => store.get('pm.learn', {});
  function record(key) {
    const m = marks();
    if (!m[key]) store.set('pm.learn', {...m, [key]: Date.now()});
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
  const norm = a => a.trim().replace(/[«»“”„]/g, '"').replace(/\r/g, '').replace(/−/g, '-').replace(/^(\d+),(\d+)$/, '$1.$2');
  function exercise(mount, item, onPass) {
    const code = item.example.includes('\n');
    mount.innerHTML = `<div class="learn-example">${code ? '<pre>' + esc(item.example) + '</pre>' : esc(item.example)}</div>
      <form><label for="learnInput">${esc(item.prompt || (code ? 'Что получится? Введи одно значение.' : 'Твой короткий ответ'))}</label>
      <div class="learn-actions"><input autocorrect="off" autocomplete="off" autocapitalize="off" spellcheck="false" id="learnInput" required>
      <button type="submit">Проверить</button></div></form>
      <p role="status" id="learnFeedback"></p>
      ${action('learnExplain', 'Показать разбор примера')}`;
    const explanation = () => {
      el('learnFeedback').textContent = item.answer + ' — ' + item.why;
      el('learnExplain').hidden = true;
    };
    el('learnExplain').onclick = explanation;
    mount.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const value = norm(el('learnInput').value);
      const insensitive = /^(да|нет|true|false|nil)$/.test(item.answer);
      if ((insensitive ? value.toLowerCase() : value) !== item.answer) {
        el('learnFeedback').textContent = code ? 'Попробуй ещё раз. Пройди строки сверху вниз, записывая, что меняется. Проверь регистр и пробелы.' :
          'Пока не совпало. Проверь начальное значение и последний шаг. Можно открыть разбор.';
        el('learnExplain').hidden = false;
        return;
      }
      explanation();
      el('learnFeedback').textContent = 'Верно. ' + item.why;
      onPass();
    };
  }
  function start(index) {
    const all = data.start, m = marks();
    if (index == null) index = Math.max(0, all.findIndex((_, i) => !m['intro.' + i]));
    const item = all[index], last = index === all.length - 1;
    display('SWIFT С НУЛЯ · ' + (index + 1) + ' / ' + all.length, item.title,
      `<div class="learn-dots">${all.map((x, i) => `<button type="button" data-i="${i}" title="${esc(x.title)}"
        aria-label="${i+1}. ${esc(x.title)}${m['intro.'+i] ? ', выполнено' : ''}" aria-current="${i === index ? 'step' : 'false'}"
        class="${m['intro.'+i] ? 'done' : ''}">${i+1}</button>`).join('')}</div>
      <p>${esc(item.text)}</p><div id="learnTry"></div>
      <div class="learn-actions">${index ? action('learnPrev', '← Назад') : ''}
      ${action('learnMore', last ? 'К теме Optional →' : 'Дальше →', true)}</div>`);
    const dots = panel.querySelectorAll('[data-i]');
    dots.forEach((b, i) => b.onclick = () => start(i));
    if (index) el('learnPrev').onclick = () => start(index - 1);
    el('learnMore').onclick = () => {
      if (!last) return start(index + 1);
      panel.close();
      openFirst();
    };
    exercise(el('learnTry'), item, () => {
      record('intro.' + index);
      dots[index].classList.add('done');
      refresh();
    });
  }
  function refresh() {
    const m = marks(), n = data.start.filter((_,i) => m['intro.'+i]).length;
    document.querySelectorAll('[data-learn="start"]').forEach(b => {
      b.textContent = 'Swift с нуля · ' + n + '/' + data.start.length;
    });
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
    const g = data.guides[t.id], m = marks();
    const previous = prerequisites(t.id);
    const review = previous.length ? `<details><summary>Что пригодится из прошлых тем · ${previous.length}</summary>
      ${previous.map(p => `<p><b>${esc(p.title)}</b> · ${p.status === 'done' ? 'зачтено' : 'повтори'}<br>
      ${esc(data.guides[p.id].question)}<br>${esc(p.sub)}</p>`).join('')}</details>` : '';
    display('МАРШРУТ · ' + t.title, 'Проверь себя на примере',
      `${review}<p>${esc(g.question)}</p><div id="learnTry"></div>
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
       ${project(t)}<div class="learn-actions">${action('learnBasics','Swift с нуля')}${action('learnBank','К банку задач →')}</div>`);
    exercise(el('learnTry'), g, () => record('drill.'+t.id));
    el('learnRead').onclick = () => panel.close();
    el('learnPractice').onclick = () => { panel.close(); openPractice(); };
    el('learnBasics').onclick = () => start();
    el('learnBank').onclick = () => { panel.close(); openBank(); };
  }
  document.addEventListener('click', e => {
    if (e.target.closest('[data-learn="start"]')) start();
  });
  const fresh = (id, stats) => !(stats.ok || stats.no || stats.last || marks()['seen.'+id]);
  return {start, refresh, project, route, fresh, record, marks,
    hint(topic, task, bank, step) {
      if (strictOn()) return;
      if (bank) record('seen.'+task.id);
      guide(topic, task, bank, step);
    }
  };
}
