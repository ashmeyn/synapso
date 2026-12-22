/* License of the adjacent official Supabase browser SDK (retained for inlined HTML distribution):
MIT License

Copyright (c) 2020 Supabase

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
/* Closed-release Supabase transport. No SDK client (or network) until explicit valid configuration. */
const SynAccountProvider = (() => {
  const PAGE = 200, MAX_ROWS = 10000;
  const DEFAULT_SITE = 'https://ashmeyn.github.io/synapso/';
  const messages = {
    invalid_email: 'Проверь адрес электронной почты.', invalid_code: 'Введи шесть цифр из письма.',
    invalid_otp: 'Код неверный или уже истёк. Запроси новый код.',
    rate_limit: 'Слишком много попыток. Подожди немного и попробуй снова.',
    signed_out: 'Для синхронизации войди в аккаунт.', cancelled: 'Действие отменено.',
    unavailable: 'Связь с аккаунтом недоступна. Локальные данные остаются на устройстве.',
    not_allowed: 'Аккаунт пока не допущен к синхронизации.',
    invalid_response: 'Не удалось надёжно проверить данные аккаунта.',
    too_many_records: 'Облачных записей больше, чем можно безопасно загрузить за раз.'
  };
  function fail(code) { const e = new Error(messages[code] || messages.unavailable); e.code = code; return e; }
  function mapError(error, operation) {
    const c = error && error.code, s = error && error.status;
    if (error && error.name === 'AbortError') return fail('cancelled');
    if (s === 429 || c === 'over_email_send_rate_limit' || c === 'over_request_rate_limit') return fail('rate_limit');
    if (operation === 'verify' && (c === 'otp_expired' || c === 'invalid_credentials' || s === 400 || s === 403)) return fail('invalid_otp');
    if (s === 401 || c === 'PGRST301' || c === 'session_not_found' || c === 'refresh_token_not_found') return fail('signed_out');
    if (s === 403 || c === '42501' || c === 'signup_disabled' || c === 'user_not_found') return fail('not_allowed');
    return fail('unavailable');
  }
  function allowedSite(config, location) {
    try {
      const site = new URL(config.siteOrigin || DEFAULT_SITE), actual = new URL(location.href || location);
      if (site.protocol !== 'https:' || site.username || site.password || site.search || site.hash || actual.origin !== site.origin) return false;
      // An origin-only value permits only the root document, not another app on a shared Pages host.
      const path = site.pathname.endsWith('/') ? site.pathname : site.pathname + '/';
      return actual.pathname === path || actual.pathname === path + 'index.html';
    } catch (_) { return false; }
  }
  function create(config, deps = {}) {
    const loc = deps.location || (typeof location !== 'undefined' ? location : null);
    const sdk = deps.sdk || (typeof supabase !== 'undefined' ? supabase : null);
    if (!config || config.enabled !== true || config.signup !== false ||
        typeof config.url !== 'string' || !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(config.url) ||
        typeof config.key !== 'string' || !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(config.key) ||
        !sdk || typeof sdk.createClient !== 'function' || !loc || !allowedSite(config, loc)) return null;
    let persisted = deps.storage;
    if (persisted === undefined) { try { persisted = sessionStorage; } catch (_) { persisted = null; } }
    const storageKey = 'synapso.account.session.v1.' + new URL(config.url).hostname;
    let client = null, adapter = null, generation = 0, authEpoch = 0, currentUser = null, verifying = false, pending = new Set(), storageBlocked = false;
    function removePersisted() { try { if (persisted) { persisted.removeItem(storageKey); persisted.removeItem(storageKey+'-code-verifier'); persisted.removeItem(storageKey+'-user'); } } catch (_) { storageBlocked = true; } }
    function instantiate() {
      const memory = new Map(), stamp = generation;
      // Do not share the SDK BroadcastChannel between independent tabs/account lifetimes.
      const instanceKey = storageKey + "." + globalThis.crypto.randomUUID();
      const allowedKeys = new Map([[instanceKey,storageKey],[instanceKey+"-code-verifier",storageKey+"-code-verifier"],[instanceKey+"-user",storageKey+"-user"]]);
      let detached = false;
      const storage = {
        getItem(key) {
          if (!allowedKeys.has(key)) return null;
          key = allowedKeys.get(key);
          if (memory.has(key)) return memory.get(key);
          if (detached || generation !== stamp || storageBlocked) return null;
          try { const val = persisted && persisted.getItem(key); return val == null ? null : val; } catch (_) { return null; }
        },
        setItem(key, value) {
          if (!allowedKeys.has(key) || detached || generation !== stamp) return;
          key = allowedKeys.get(key);
          memory.set(key, value);
          // Session tokens may be retained by the current tab only, never the entered OTP.
          try { if (persisted && !storageBlocked) persisted.setItem(key, value); } catch (_) {}
        },
        removeItem(key) {
          if (!allowedKeys.has(key) || detached || generation !== stamp) return;
          key = allowedKeys.get(key);
          memory.set(key, null);
          try { if (persisted) persisted.removeItem(key); } catch (_) {}
        }
      };
      adapter = { detach() { detached = true; memory.clear(); } };
      client = sdk.createClient(config.url, config.key, {auth: {
        storage, storageKey:instanceKey, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false,
        flowType: 'implicit'
      }});
      return client;
    }
    function active() { return client || instantiate(); }
    function guard(stamp) { if (stamp !== generation) throw fail('cancelled'); }
    function user(data) {
      const u = data && data.user;
      if (!u || typeof u.id !== 'string' || !u.id || typeof u.email !== 'string' || !u.email || u.is_anonymous === true) throw fail('invalid_response');
      return {id:u.id,email:u.email};
    }
    function emailAddress(email) { const v = typeof email === 'string' ? email.trim() : ''; if (!v || v.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw fail('invalid_email'); return v; }
    function resolveError(e, op) { return e && Object.prototype.hasOwnProperty.call(messages,e.code) ? e : mapError(e,op); }
    async function detach() {
      const old = client;
      ++generation; ++authEpoch;
      currentUser = null; verifying = false;
      if (adapter) adapter.detach(); removePersisted();
      client = null; adapter = null;
      pending.forEach(c => c.abort()); pending.clear();
      // Immediate local logout, independent of server availability. Old clients cannot restore tokens.
      if (old) { try { Promise.resolve(old.auth.stopAutoRefresh()).catch(()=>{}); } catch (_) {} }
    }
    async function session() {
      const stamp = generation, epoch = authEpoch;
      function checkSession() { guard(stamp); if (epoch !== authEpoch) throw fail('cancelled'); }
      if (verifying) throw fail('cancelled');
      try {
        const c = active(), result = await c.auth.getUser(); checkSession();
        if (result.error) {
          if (result.error.name === 'AuthSessionMissingError' || mapError(result.error).code === 'signed_out') { await detach(); return null; }
          throw mapError(result.error);
        }
        if (!result.data || !result.data.user) { await detach(); return null; }
        currentUser = user(result.data); return {...currentUser};
      } catch (e) { checkSession(); currentUser = null; throw resolveError(e); }
    }
    async function request(email) {
      const v = emailAddress(email), stamp = generation;
      if (currentUser || verifying) throw fail('cancelled');
      try { const result = await active().auth.signInWithOtp({email:v,options:{shouldCreateUser:false}}); guard(stamp); if (result.error) throw mapError(result.error); }
      catch (e) { guard(stamp); throw resolveError(e); }
    }
    async function verify(email, token) {
      const v = emailAddress(email); if (typeof token !== 'string' || !/^[0-9]{6}$/.test(token)) throw fail('invalid_code');
      if (currentUser || verifying) throw fail('cancelled');
      const stamp = generation; ++authEpoch; verifying = true;
      try {
        const c = active(), result = await c.auth.verifyOtp({email:v,token,type:'email'}); guard(stamp);
        if (result.error) throw mapError(result.error,'verify');
        const verified = await c.auth.getUser(); guard(stamp);
        if (verified.error) throw mapError(verified.error);
        const identity = user(verified.data);
        if (identity.email.toLowerCase() !== v.toLowerCase()) throw fail('invalid_response');
        currentUser = identity; return {...identity};
      } catch (e) { guard(stamp); const safe = resolveError(e,'verify'); if (safe.code !== 'invalid_otp' && safe.code !== 'rate_limit') await detach(); throw safe; }
      finally { if (stamp === generation) verifying = false; }
    }
    async function dataOperation(signal, run) {
      const stamp = generation, identity = currentUser && currentUser.id;
      if (!identity || verifying) throw fail('signed_out');
      const c = active(), ctrl = new AbortController(); pending.add(ctrl);
      function abort() { ctrl.abort(); }
      if (signal) { if (signal.aborted) abort(); else signal.addEventListener('abort',abort,{once:true}); }
      const assertActive = () => { guard(stamp); if (ctrl.signal.aborted || !currentUser || currentUser.id !== identity) throw fail('cancelled'); };
      try {
        assertActive();
        // Refresh/validate identity through the server before reading or writing records.
        const authResult = await c.auth.getUser(); assertActive();
        if (authResult.error) throw mapError(authResult.error);
        if (user(authResult.data).id !== identity) throw fail('signed_out');
        return await run(c,ctrl.signal,assertActive);
      } catch (e) { assertActive(); throw resolveError(e); }
      finally { if (signal) signal.removeEventListener('abort',abort); pending.delete(ctrl); }
    }
    async function list({signal} = {}) {
      return dataOperation(signal,async (c,stop,check) => {
        const access = await c.rpc('synapso_sync_access',{}).abortSignal(stop); check();
        if (access.error) throw mapError(access.error);
        if (access.data === false) throw fail('not_allowed');
        if (access.data !== true) throw fail('invalid_response');
        const records = [], ids = new Set(); let cursor = null, bytes = 0;
        // Always request until an empty page: PostgREST server caps may return fewer than PAGE.
        for (let pages=0; pages<=MAX_ROWS; pages++) {
          let query = c.from('synapso_sync_records').select('id,revision,value').order('id',{ascending:true}).limit(PAGE);
          if (cursor !== null) query = query.gt('id',cursor);
          const result = await query.abortSignal(stop); check();
          if (result.error) throw mapError(result.error);
          if (!Array.isArray(result.data) || result.data.length > PAGE) throw fail('invalid_response');
          if (!result.data.length) return records;
          for (const row of result.data) {
            if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id) || !Number.isSafeInteger(row.revision) || row.revision < 1 || !Object.hasOwn(row,'value')) throw fail('invalid_response');
            bytes += new TextEncoder().encode(JSON.stringify(row)).length;
            if (bytes > 32*1024*1024) throw fail('too_many_records');
            ids.add(row.id); records.push({id:row.id,revision:row.revision,value:row.value});
            if (records.length > MAX_ROWS) throw fail('too_many_records');
          }
          cursor = result.data[result.data.length-1].id;
        }
        throw fail('too_many_records');
      });
    }
    async function apply(input,{signal} = {}) {
      return dataOperation(signal,async (c,stop,check) => {
        if (!input || typeof input.id !== 'string' || !input.id || !Number.isInteger(input.revision) || input.revision < 0 || typeof input.operation !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.operation) || !Object.hasOwn(input,'value')) throw fail('invalid_response');
        const result = await c.rpc('synapso_sync_apply',{p_id:input.id,p_base_revision:input.revision,p_operation:input.operation,p_value:input.value}).abortSignal(stop); check();
        if (result.error) throw mapError(result.error);
        const row = result.data;
        if (!row || !['applied','conflict'].includes(row.status) || !Number.isInteger(row.revision) || row.revision < 0 || !Object.hasOwn(row,'value')) throw fail('invalid_response');
        return {status:row.status,revision:row.revision,value:row.value};
      });
    }
    return Object.freeze({session,request,verify,logout:detach,list,apply});
  }
  return Object.freeze({create});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = SynAccountProvider;
