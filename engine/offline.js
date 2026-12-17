/* Included only in the published Pages build, after the learning UI. */
(() => {
  'use strict';
  if (!(location.protocol === 'https:' ||
      (location.protocol === 'http:' && ['localhost','127.0.0.1'].includes(location.hostname)))) return;
  const build = '__SYN_CACHE_VERSION__';
  const sw = navigator.serviceWorker;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const captions = {
    checking: 'Готовим офлайн-копию. Пока оставь страницу открытой.',
    ready: standalone ? 'Офлайн-копия готова в этом приложении.' : 'Офлайн-копия готова в этом браузере.',
    waiting: 'Новая копия загружена. Закрой все окна Synapso и открой снова со связью.',
    unavailable: 'Офлайн-копия не готова. Проверь связь и повтори.',
    unsupported: 'Офлайн-запуск недоступен в этом браузере.'
  };
  const views = Array.from(document.querySelectorAll('[data-learn="start"]'), anchor => {
    const row = document.createElement('div'), label = document.createElement('span'), button = document.createElement('button');
    row.className = 'offline-info';
    label.setAttribute('role','status');
    button.type = 'button'; button.textContent = 'Повторить'; button.hidden = true;
    button.addEventListener('click', retry);
    row.append(label,button);
    anchor.after(row);
    return {row,label,button};
  });
  function paint(status) {
    for (const {row,label,button} of views) {
      if (row.dataset.offlineState === status) continue;
      row.dataset.offlineState = status;
      label.textContent = captions[status];
      button.hidden = status !== 'unavailable';
    }
  }
  if (!sw || typeof MessageChannel !== 'function') { paint('unsupported'); return; }
  paint('checking');
  let registration, epoch = 0, pending, busy = true;
  const seen = new WeakSet();
  function watch(worker) {
    if (!worker || seen.has(worker)) return;
    seen.add(worker);
    worker.addEventListener('statechange', schedule);
  }
  function bind(reg) {
    if (registration !== reg) reg.addEventListener('updatefound', schedule);
    registration = reg;
    schedule();
  }
  function schedule() {
    watch(registration?.installing); watch(registration?.waiting); watch(sw.controller);
    const current = ++epoch;
    clearTimeout(pending);
    if (!busy) pending = setTimeout(() => inspect(current), 40);
  }
  function ask(worker, type, timeout = 2500) {
    if (!worker) return Promise.resolve(null);
    return new Promise(resolve => {
      const {port1,port2} = new MessageChannel();
      const finish = reply => { clearTimeout(timer); port1.close(); port2.close(); resolve(reply); };
      const timer = setTimeout(() => finish(null), timeout);
      port1.onmessage = event => finish(event.data);
      try { worker.postMessage({type,build},[port2]); }
      catch (_) { finish(null); }
    });
  }
  const matches = data => data?.build === build && data.complete === true;
  async function inspect(current) {
    const controller = sw.controller;
    const activeStatus = controller?.state === 'activated' ? await ask(controller,'synapso:offline-status') : null;
    if (current !== epoch) return;
    if (controller === sw.controller && matches(activeStatus)) { paint('ready'); return; }
    const waiting = registration?.waiting;
    const waitingStatus = waiting ? await ask(waiting,'synapso:offline-status') : null;
    if (current !== epoch) return;
    if (waiting === registration?.waiting && matches(waitingStatus)) { paint('waiting'); return; }
    paint(registration?.installing || controller?.state === 'activating' ? 'checking' : 'unavailable');
  }
  async function openWorker() {
    return sw.register('./sw.js',{updateViaCache:'none'}).then(bind);
  }
  async function retry() {
    if (busy) return;
    busy = true; ++epoch; paint('checking');
    try {
      await openWorker();
      const status = await ask(sw.controller,'synapso:offline-repair',15000);
      if (!matches(status) && registration.active && !registration.installing && !registration.waiting) await registration.update();
    } catch (_) {}
    finally { busy = false; schedule(); }
  }
  sw.addEventListener('controllerchange', schedule);
  window.addEventListener('pageshow', schedule);
  window.addEventListener('online', schedule);
  window.addEventListener('offline', schedule);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  openWorker().catch(() => {}).finally(() => { busy = false; schedule(); });
})();
