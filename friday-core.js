/* ============================================================
   П'ЯТНИЦЯ — спільне ядро для генераторів (зображення / відео / музика)
   Підключається ПЕРШИМ. Нічого не змінює в основному коді, лише
   додає: щоденні лічильники, сховище медіа (IndexedDB), роутер
   команд, кнопку ✨ у рядку вводу та секції в бічній панелі.
   ============================================================ */
(function(){
  const C = window.FridayCore = {};

  // ---------- Налаштування ----------
  // Щоденні ліміти-лічильники (скидаються автоматично щодня о 00:00 за твоїм часом).
  C.LIMITS = { image: 40, video: 5, music: 10 };

  // Посилання на безкоштовні сервіси (змінюй тут, якщо адреса зміниться).
  C.LINKS = {
    video: [
      { name: 'Google Flow (≈50 кредитів/день)', url: 'https://labs.google/fx/tools/flow' },
      { name: 'Dreamina (≈120 кредитів/день)',   url: 'https://dreamina.capcut.com' },
      { name: 'Kling (щоденні кредити)',          url: 'https://klingai.com' }
    ],
    music: [
      { name: 'Suno (щоденні кредити)',     url: 'https://suno.com' },
      { name: 'Treblo (безлімітно)',        url: 'https://treblo.com' },
      { name: 'Udio (≈10 кредитів/день)',   url: 'https://www.udio.com' }
    ]
  };

  // ---------- Дрібні помічники ----------
  C.el = function(tag, props, ...kids){
    const e = document.createElement(tag);
    if(props) Object.assign(e, props);
    kids.flat().forEach(k => { if(k != null) e.append(k); });
    return e;
  };
  C.safeName = s => (String(s || 'friday').replace(/[\\/:*?"<>|\n\r]+/g, ' ').trim().slice(0, 60)) || 'friday';
  C.fmtDate = ts => new Date(ts).toLocaleString('uk-UA', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });

  C.download = function(data, filename){
    const isBlob = data instanceof Blob;
    const url = isBlob ? URL.createObjectURL(data) : data;
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    if(isBlob) setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  C.downloadText = (text, filename) =>
    C.download(new Blob(['\ufeff' + text], { type: 'text/plain;charset=utf-8' }), filename);

  C.copy = async function(text){
    try{ await navigator.clipboard.writeText(text); return true; }
    catch(_e){
      try{
        const t = document.createElement('textarea');
        t.value = text; document.body.appendChild(t); t.select();
        const ok = document.execCommand('copy'); t.remove(); return ok;
      }catch(_e2){ return false; }
    }
  };
  C.flash = function(btn, txt){
    const old = btn.textContent; btn.textContent = txt;
    setTimeout(() => { btn.textContent = old; }, 1400);
  };

  // ---------- Щоденні ліміти ----------
  const today = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  };
  const qKey = n => 'friday_quota_' + n + '_' + today();
  C.quotaUsed = n => { try{ return parseInt(localStorage.getItem(qKey(n)) || '0', 10) || 0; }catch(_e){ return 0; } };
  C.quotaLeft = n => Math.max(0, (C.LIMITS[n] || 0) - C.quotaUsed(n));
  C.quotaInc  = n => { try{ localStorage.setItem(qKey(n), String(C.quotaUsed(n) + 1)); }catch(_e){} };
  try{ // прибираємо лічильники за минулі дні
    Object.keys(localStorage).forEach(k => {
      if(k.startsWith('friday_quota_') && !k.endsWith('_' + today())) localStorage.removeItem(k);
    });
  }catch(_e){}

  // ---------- Сховище медіа (відео та музика) ----------
  const DB_NAME = 'friday_media_db', STORE = 'media';
  function openDB(){
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => {
        if(!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function tx(mode, fn){
    const db = await openDB();
    return new Promise((res, rej) => {
      const t = db.transaction(STORE, mode);
      const out = fn(t.objectStore(STORE));
      t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  }
  C.db = {
    put: rec => tx('readwrite', s => s.put(rec)),
    del: id  => tx('readwrite', s => s.delete(id)),
    all: async kind => {
      const list = await tx('readonly', s => s.getAll()) || [];
      return list.filter(r => r.kind === kind).sort((a, b) => b.ts - a.ts);
    }
  };

  // ---------- Запит до Gemini через твій Worker ----------
  C.askText = async function(system, user){
    if(typeof ENDPOINT === 'undefined') throw new Error('ENDPOINT не знайдено');
    const body = {
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }]
    };
    let lastErr;
    for(let a = 1; a <= 3; a++){
      try{
        const res = await fetch(ENDPOINT, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        });
        const data = await res.json();
        if(data.error){ lastErr = new Error(data.error.message || 'помилка API'); await new Promise(r => setTimeout(r, 1500 * a)); continue; }
        const t = (data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
        if(!t) throw new Error('порожня відповідь');
        return t;
      }catch(e){ lastErr = e; await new Promise(r => setTimeout(r, 1200 * a)); }
    }
    throw lastErr || new Error('не вдалося зв\'язатися з сервером');
  };

  // ---------- Повідомлення в чаті ----------
  C.say = function(text, speak){
    const d = (typeof addMsg === 'function') ? addMsg('model', text) : null;
    try{ if(speak && typeof voiceModeOn !== 'undefined' && voiceModeOn) speakPremium(text); }catch(_e){}
    return d;
  };
  C.sayNode = function(node){
    const d = document.createElement('div');
    d.className = 'msg model';
    d.appendChild(node);
    const chat = document.getElementById('chat');
    chat.appendChild(d); chat.scrollTop = chat.scrollHeight;
    return d;
  };
  C.userMsg = t => { if(typeof addMsg === 'function') addMsg('user', t); };

  // ---------- Бічна панель ----------
  C.addSection = function(id, title, hint){
    const aside = document.getElementById('sidebar');
    const sec = C.el('div', { className: 'sidebar-section collapsed', id: id + 'Section' });
    const h = C.el('h3', { className: 'collapsible', textContent: title });
    h.addEventListener('click', () => sec.classList.toggle('collapsed'));
    const hintEl = C.el('p', { className: 'sidebar-hint', textContent: hint });
    const list = C.el('div', { className: 'fx-list' });
    sec.append(h, hintEl, list);
    aside.appendChild(sec);
    return { sec, list };
  };

  // ---------- Роутер команд ----------
  const PREFIX = "^\\s*(?:п['’ʼ`]?ятниц[яюіе]\\s*[,.:!\\-–—]*\\s*)?";
  C.rx = body => new RegExp(PREFIX + body + "\\s*[:,\\-–—]*\\s*(.*)$", 'is');
  C.commands = [];
  C.register = cmd => C.commands.push(cmd);
  let pending = null;

  C.start = function(name){
    const cmd = C.commands.find(c => c.name === name);
    if(!cmd) return;
    pending = cmd;
    C.say(cmd.ask, true);
    const inp = document.getElementById('input'); if(inp) inp.focus();
    if(typeof closeSidebar === 'function'){ try{ closeSidebar(); }catch(_e){} }
  };

  function install(){
    if(typeof window.handleUserMessage !== 'function') return setTimeout(install, 200);
    const orig = window.handleUserMessage;
    window.handleUserMessage = async function(text){
      const t = String(text || '').trim();
      if(pending){
        C.userMsg(t);
        const p = pending; pending = null;
        if(/^(скасуй|скасувати|відміна|не треба|стоп|ні)\b/i.test(t)){ C.say('Добре, скасувала.'); return; }
        return p.run(t);
      }
      for(const c of C.commands){
        const m = t.match(c.re);
        if(m){
          C.userMsg(t);
          const desc = (m[m.length - 1] || '').trim();
          if(desc.length >= 2) return c.run(desc);
          pending = c; C.say(c.ask, true); return;
        }
      }
      return orig.apply(this, arguments);
    };
  }
  install();

  // ---------- Кнопка ✨ у рядку вводу ----------
  function mountMenu(){
    const footer = document.querySelector('footer');
    const input = document.getElementById('input');
    if(!footer || !input) return;
    const btn = C.el('button', { className: 'round', id: 'fxMenuBtn', title: 'Генератори', textContent: '✨' });
    const menu = C.el('div', { className: 'fx-menu', id: 'fxMenu' });
    footer.insertBefore(btn, input);
    document.body.appendChild(menu);

    const items = [
      ['image', '🎨 Зображення'],
      ['video', '🎬 Відео'],
      ['music', '🎵 Пісня']
    ];
    function fill(){
      menu.innerHTML = '';
      items.forEach(([k, label]) => {
        const b = C.el('button', { textContent: label + '  ·  ' + C.quotaLeft(k) + '/' + C.LIMITS[k] });
        b.addEventListener('click', () => { menu.classList.remove('open'); C.start(k); });
        menu.appendChild(b);
      });
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if(menu.classList.contains('open')){ menu.classList.remove('open'); return; }
      fill();
      const r = footer.getBoundingClientRect();
      menu.style.bottom = (window.innerHeight - r.top + 8) + 'px';
      menu.classList.add('open');
    });
    document.addEventListener('click', () => menu.classList.remove('open'));
  }

  // ---------- Стилі ----------
  const css = `
  .sidebar-section.collapsed .fx-list{display:none}
  .fx-menu{position:fixed;left:14px;z-index:60;display:none;flex-direction:column;gap:6px;
    background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:8px;
    box-shadow:0 8px 28px rgba(0,0,0,.45)}
  .fx-menu.open{display:flex}
  .fx-menu button{background:var(--panel-2,var(--panel));color:var(--text);border:1px solid var(--line);
    border-radius:10px;padding:10px 14px;font-size:14px;text-align:left;cursor:pointer;font-family:inherit}
  .fx-card{border:1px solid var(--line);border-radius:12px;padding:10px;margin:0 0 10px;
    background:var(--panel-2,var(--panel));font-size:13px;line-height:1.4;max-width:100%}
  .fx-card h4{margin:0 0 6px;font-size:14px;color:var(--accent)}
  .fx-meta{color:var(--muted);font-size:11px;margin-bottom:6px}
  .fx-label{color:var(--muted);font-size:11px;margin:8px 0 2px;display:flex;justify-content:space-between;align-items:center;gap:6px}
  .fx-box{background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px;
    white-space:pre-wrap;word-break:break-word;max-height:170px;overflow:auto;font-size:12.5px}
  .fx-row{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
  .fx-btn{background:var(--panel);color:var(--text);border:1px solid var(--line);border-radius:8px;
    padding:6px 9px;font-size:12px;cursor:pointer;font-family:inherit;text-decoration:none;display:inline-block}
  .fx-btn.accent{border-color:var(--accent-dim);color:var(--accent)}
  .fx-btn.danger{color:#e07a7a}
  .fx-card video,.fx-card audio{width:100%;margin-top:8px;border-radius:8px;max-height:220px}
  .fx-note{color:var(--muted);font-size:11px;margin-top:8px}
  .fx-lb-dl{position:absolute;bottom:22px;left:50%;transform:translateX(-50%);background:var(--panel);
    color:var(--accent);border:1px solid var(--accent-dim);border-radius:12px;padding:10px 18px;font-size:14px;cursor:pointer}
  `;
  document.head.appendChild(C.el('style', { textContent: css }));

  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountMenu);
  else mountMenu();
})();
