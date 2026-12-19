/* ============================================================
   П'ЯТНИЦЯ — синхронізація із Telegram-ботом
   Чати, пам'ять і режим флірту зберігаються в одному спільному
   сховищі на Worker "friday-telegram". Чат із ботом з'являється в
   списку чатів як «✈️ Telegram».
   Налаштування (URL Worker і ключ SYNC_KEY) вводяться в бічній
   панелі й зберігаються лише на цьому пристрої — у коді їх немає.
   Нічого в основному коді не переписано: функції лише обгорнуті.
   ============================================================ */
(function(){
  const C = window.FridayCore;
  if(!C){ console.warn('friday-sync: friday-core.js не підключено'); return; }

  const K_URL = 'friday_sync_url', K_KEY = 'friday_sync_key', K_META = 'friday_sync_meta';
  const read = (k, d) => { try{ const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; }catch(_e){ return d; } };
  const write = (k, v) => { try{ localStorage.setItem(k, JSON.stringify(v)); }catch(_e){} };
  const getStr = k => { try{ return localStorage.getItem(k) || ''; }catch(_e){ return ''; } };

  const meta = Object.assign({
    since: 0, offset: 0, firstDone: false,
    chats: {}, memUpdated: 0, flirtUpdated: 0,
    dirty: { chats: {}, mem: false, flirt: false },
    deleted: {}
  }, read(K_META, {}));
  meta.dirty = Object.assign({ chats: {}, mem: false, flirt: false }, meta.dirty);
  const saveMeta = () => write(K_META, meta);

  const baseUrl = () => getStr(K_URL).trim().replace(/\/+$/, '');
  const syncKey = () => getStr(K_KEY).trim();
  const enabled = () => !!(baseUrl() && syncKey());
  const now = () => Date.now() + (meta.offset || 0);

  let applying = false, busy = false, pushTimer = null;
  let statusEl = null;
  const setStatus = (txt, bad) => {
    if(!statusEl) return;
    statusEl.textContent = txt;
    statusEl.style.color = bad ? '#e07a7a' : 'var(--muted)';
  };
  const hhmm = () => new Date().toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });

  async function api(path, opts){
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 20000);
    try{
      const res = await fetch(baseUrl() + path, Object.assign({
        headers: Object.assign({ 'X-Sync-Key': syncKey() }, (opts && opts.body) ? { 'Content-Type': 'application/json' } : {}),
        signal: ctl.signal
      }, opts || {}));
      let data = {};
      try{ data = await res.json(); }catch(_e){}
      if(res.status === 401) throw new Error('невірний ключ');
      if(!res.ok) throw new Error(data.error || ('помилка ' + res.status));
      return data;
    }finally{ clearTimeout(to); }
  }

  // ---------- Позначки змін ----------
  function markChat(id){
    if(!enabled() || applying || !id) return;
    meta.chats[id] = now(); meta.dirty.chats[id] = true;
    delete meta.deleted[id];
    saveMeta(); schedulePush();
  }
  function markMem(){ if(!enabled() || applying) return; meta.memUpdated = now(); meta.dirty.mem = true; saveMeta(); schedulePush(); }
  function markFlirt(){ if(!enabled() || applying) return; meta.flirtUpdated = now(); meta.dirty.flirt = true; saveMeta(); schedulePush(); }
  function markDeleted(id){
    if(!enabled() || applying) return;
    meta.deleted[id] = now(); delete meta.chats[id]; delete meta.dirty.chats[id];
    saveMeta(); schedulePush();
  }
  function schedulePush(){ clearTimeout(pushTimer); pushTimer = setTimeout(() => sync().catch(() => {}), 3500); }

  // ---------- Обгортки існуючих функцій ----------
  function wrap(name, after, before){
    const orig = window[name];
    if(typeof orig !== 'function') return;
    window[name] = function(){
      if(before) try{ before.apply(this, arguments); }catch(_e){}
      const r = orig.apply(this, arguments);
      try{ after.apply(this, arguments); }catch(_e){}
      return r;
    };
  }
  wrap('persistCurrentChat', () => markChat(activeChatId));
  wrap('saveMemory', () => markMem());
  wrap('setFlirtMode', () => markFlirt());
  wrap('deleteChat', id => markDeleted(id));

  // ---------- Pull ----------
  const isBusyReplying = () => {
    const last = chatEl && chatEl.lastElementChild;
    return !!(last && last.textContent.trim() === '…');
  };

  function applyRemote(data){
    applying = true;
    let chatsChanged = false, activeChanged = false;
    try{
      if(typeof data.now === 'number') meta.offset = data.now - Date.now();

      // пам'ять
      if(data.memory){
        const remote = data.memory;
        if(!meta.firstDone){
          const merged = remote.items.slice();
          getMemory().forEach(f => { if(!merged.includes(f)) merged.push(f); });
          saveMemory(merged);
          meta.memUpdated = now(); meta.dirty.mem = merged.length !== remote.items.length || meta.dirty.mem;
        }else if(remote.updated > meta.memUpdated){
          saveMemory(remote.items.slice());
          meta.memUpdated = remote.updated; meta.dirty.mem = false;
        }
        if(typeof renderMemoryList === 'function') renderMemoryList();
      }else if(!meta.firstDone && getMemory().length){
        meta.memUpdated = now(); meta.dirty.mem = true;
      }

      // флірт
      if(data.flirt){
        if(!meta.firstDone || data.flirt.updated > meta.flirtUpdated){
          if(!meta.firstDone && !data.flirt.updated){
            meta.flirtUpdated = now(); meta.dirty.flirt = true;
          }else{
            setFlirtMode(!!data.flirt.value);
            meta.flirtUpdated = data.flirt.updated; meta.dirty.flirt = false;
            if(typeof flirtToggle !== 'undefined') flirtToggle.checked = getFlirtMode();
          }
        }
      }

      // видалені віддалено чати
      Object.keys(data.deleted || {}).forEach(id => {
        const ts = data.deleted[id].ts;
        const local = getChats().some(c => c.id === id);
        if(local && (meta.chats[id] || 0) <= ts){
          deleteChat(id);
          delete meta.chats[id]; delete meta.dirty.chats[id];
          chatsChanged = true;
        }
      });

      // чати
      Object.keys(data.chats || {}).forEach(id => {
        const r = data.chats[id];
        if(meta.deleted[id] && meta.deleted[id] >= r.updated) return;
        const known = meta.chats[id];
        if(known === undefined || r.updated > known){
          saveChatHistory(id, r.history || []);
          const list = getChats();
          const ex = list.find(c => c.id === id);
          if(ex) ex.title = r.title; else list.unshift({ id, title: r.title });
          saveChats(list);
          meta.chats[id] = r.updated; delete meta.dirty.chats[id];
          chatsChanged = true;
          if(id === activeChatId) activeChanged = true;
        }
      });

      // перший запуск: локальні чати, яких ще немає на сервері
      if(!meta.firstDone){
        getChats().forEach(c => {
          if(meta.chats[c.id] === undefined){
            meta.chats[c.id] = now(); meta.dirty.chats[c.id] = true;
          }
        });
      }

      if(chatsChanged){
        const list = getChats();
        if(!list.some(c => c.id === activeChatId) && list.length){
          activeChatId = list[0].id; write('friday_active_chat', activeChatId); activeChanged = true;
        }
        renderChatList();
      }
      if(activeChanged){
        history = getChatHistory(activeChatId);
        renderChatFromHistory();
      }
    }finally{ applying = false; }
  }

  // ---------- Push ----------
  function buildPush(){
    const body = {}; const sent = { chats: {}, mem: null, flirt: null, deleted: Object.assign({}, meta.deleted) };
    const ids = Object.keys(meta.dirty.chats).filter(id => meta.dirty.chats[id]);
    if(ids.length){
      body.chats = ids.map(id => {
        const c = getChats().find(x => x.id === id);
        sent.chats[id] = meta.chats[id];
        return { id, title: c ? c.title : 'Чат', updated: meta.chats[id], history: getChatHistory(id) };
      });
    }
    if(meta.dirty.mem){ body.memory = { items: getMemory(), updated: meta.memUpdated }; sent.mem = meta.memUpdated; }
    if(meta.dirty.flirt){ body.flirt = { value: getFlirtMode(), updated: meta.flirtUpdated }; sent.flirt = meta.flirtUpdated; }
    if(Object.keys(meta.deleted).length) body.deleted = Object.assign({}, meta.deleted);
    return { body, sent, empty: !body.chats && !body.memory && !body.flirt && !body.deleted };
  }
  function clearSent(sent){
    Object.keys(sent.chats).forEach(id => { if(meta.chats[id] === sent.chats[id]) delete meta.dirty.chats[id]; });
    if(sent.mem !== null && meta.memUpdated === sent.mem) meta.dirty.mem = false;
    if(sent.flirt !== null && meta.flirtUpdated === sent.flirt) meta.dirty.flirt = false;
    Object.keys(sent.deleted).forEach(id => { if(meta.deleted[id] === sent.deleted[id]) delete meta.deleted[id]; });
  }

  // ---------- Повна синхронізація ----------
  async function sync(manual){
    if(!enabled()){ setStatus('Не налаштовано'); return; }
    if(busy) return;
    busy = true; setStatus('Синхронізую…');
    try{
      if(!isBusyReplying()){
        const data = await api('/api/sync?since=' + (meta.firstDone ? meta.since : 0));
        applyRemote(data);
        meta.since = Math.max(0, (data.now || Date.now()) - 3000);
      }
      const { body, sent, empty } = buildPush();
      if(!empty){
        const r = await api('/api/sync', { method: 'POST', body: JSON.stringify(body) });
        clearSent(sent);
        if(r && r.now) meta.since = Math.min(meta.since, r.now - 3000);
      }
      meta.firstDone = true;
      saveMeta();
      setStatus('✓ Синхронізовано о ' + hhmm());
    }catch(e){
      setStatus('Помилка: ' + (e && e.name === 'AbortError' ? 'немає відповіді від Worker' : (e.message || e)), true);
      if(manual) throw e;
    }finally{ busy = false; saveMeta(); }
  }

  // ---------- Інтерфейс у бічній панелі ----------
  const panel = C.addSection('fxSync', 'Синхронізація з Telegram',
    'Один спільний мозок: чати, пам\'ять і режим флірту однакові в застосунку й у боті. Вказується один раз.');
  const urlIn = C.el('input', { type: 'url', placeholder: 'https://friday-telegram.….workers.dev', value: getStr(K_URL) });
  const keyIn = C.el('input', { type: 'password', placeholder: 'Ключ синхронізації (SYNC_KEY)', value: getStr(K_KEY), autocomplete: 'off' });
  [urlIn, keyIn].forEach(i => { i.style.cssText = 'width:100%;margin:4px 0;padding:9px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--text);font-size:13px;box-sizing:border-box'; });
  statusEl = C.el('div', { className: 'fx-note', textContent: enabled() ? 'Готово до синхронізації' : 'Не налаштовано' });
  const saveBtn = C.el('button', { className: 'fx-btn accent', textContent: 'Зберегти й синхронізувати' });
  const offBtn = C.el('button', { className: 'fx-btn danger', textContent: 'Вимкнути' });
  saveBtn.addEventListener('click', async () => {
    try{
      localStorage.setItem(K_URL, urlIn.value.trim());
      localStorage.setItem(K_KEY, keyIn.value.trim());
    }catch(_e){}
    meta.firstDone = false; meta.since = 0; saveMeta();
    try{ await sync(true); }catch(_e){}
  });
  offBtn.addEventListener('click', () => {
    if(!confirm('Вимкнути синхронізацію на цьому пристрої? Дані в боті не видаляться.')) return;
    try{ localStorage.removeItem(K_URL); localStorage.removeItem(K_KEY); }catch(_e){}
    urlIn.value = ''; keyIn.value = ''; setStatus('Вимкнено');
  });
  const row = C.el('div', { className: 'fx-row' }, saveBtn, offBtn);
  const syncNow = C.el('button', { className: 'fx-btn', textContent: '⟳ Синхронізувати зараз' });
  syncNow.addEventListener('click', () => sync(true).catch(() => {}));
  panel.list.append(urlIn, keyIn, row, C.el('div', { className: 'fx-row' }, syncNow), statusEl);

  window.FridaySync = { sync };

  // ---------- Запуск ----------
  setTimeout(() => sync().catch(() => {}), 1200);
  setInterval(() => { if(document.visibilityState === 'visible') sync().catch(() => {}); }, 45000);
  document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') sync().catch(() => {}); });
  window.addEventListener('online', () => sync().catch(() => {}));
})();
