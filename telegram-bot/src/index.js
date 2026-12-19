/* ============================================================
   П'ЯТНИЦЯ у Telegram — Cloudflare Worker
   Лише для власника (OWNER_ID). Усі ключі — у секретах Worker.
   Уміє: розмова (Gemini), фото й голосові на вході, пам'ять,
   режим флірту, зображення (FLUX), складання промптів для відео
   і текстів пісень.
   ============================================================ */

const SYSTEM_BASE = `Ти — П'ятниця, персональний ШІ-асистент українця на ім'я Олексій.
Говори виключно українською мовою, у жіночому граматичному роді (як асистентка), природно і по-людськи, без зайвої формальності.
Ти відповідаєш у Telegram: стисло й по суті, без markdown-розмітки, без списків, без зірочок. Кілька речень, максимум.
Якщо питання потребує розгорнутої відповіді — можеш відповісти довше, але без "води".
Якщо користувач просить щось запам'ятати ("запам'ятай...") — коротко підтверди, що зберегла це, природною фразою.`;

const SYSTEM_FLIRT = `Зараз увімкнено режим флірту. У цьому режимі ти поводишся як приваблива, впевнена в собі й грайлива співрозмовниця: відверто фліртуєш, робиш сміливі компліменти, трохи дражниш і підколюєш, тримаєш легку інтригу й тепле романтичне напруження в розмові. Використовуй ніжні звертання, грайливий тон, легку іронію.
При цьому це романтичний флірт і кокетство, а не сексуальний контент: без відвертих описів статевої активності чи оголеного тіла. Якщо розмова тягнеться в бік явно сексуального — м'яко переведи в грайливий, але пристойний тон.`;

const SYSTEM_SONG =
  'Ти авторка пісень. За описом користувача створи ОРИГІНАЛЬНУ пісню (не копіюй чужі тексти). Поверни СУВОРО у форматі:\n' +
  'НАЗВА: назва пісні\n' +
  'СТИЛЬ: англомовний промпт звучання для генератора музики, до 190 символів: жанр, темп (BPM), настрій, інструменти, тип вокалу та манера виконавця\n' +
  'ТЕКСТ:\n' +
  'текст пісні з тегами структури в квадратних дужках англійською ([Intro], [Verse 1], [Chorus], [Bridge], [Outro]). Мова тексту — та, яку просить користувач; якщо не вказано — українська. Без жодних інших пояснень.';

const SYSTEM_VIDEO =
  'Ти допомагаєш робити промпти для генераторів відео (Veo/Flow, Kling, Dreamina). Поверни СУВОРО у форматі:\n' +
  'НАЗВА: коротка назва українською (до 5 слів)\n' +
  'ПРОМПТ: один англомовний промпт, 40–90 слів: суб\'єкт, дія, локація, стиль, рух камери, світло, настрій, тривалість 5–8 секунд.\n' +
  'Без жодних інших рядків.';

const PREFIX = "^\\s*(?:п['’ʼ`]?ятниц[яюіе]\\s*[,.:!\\-–—]*\\s*)?";
const rx = body => new RegExp(PREFIX + body + "\\s*[:,\\-–—]*\\s*(.*)$", 'is');
const RX_IMAGE = rx("(?:(?:генеруй|згенеруй|створи|зроби|нагенеруй)\\s+(?:мені\\s+)?(?:нове\\s+)?(?:зображення|картинку|малюнок|фото|арт)|намалюй(?:\\s+мені)?)");
const RX_VIDEO = rx("(?:генеруй|згенеруй|створи|зроби|нагенеруй)\\s+(?:мені\\s+)?(?:нове\\s+)?(?:відео|відос|ролик|кліп|анімацію)");
const RX_MUSIC = rx("(?:генеруй|згенеруй|створи|напиши|зроби|склади|нагенеруй)\\s+(?:мені\\s+)?(?:нову\\s+)?(?:пісню|пісня|музику|трек|композицію|мелодію)");

const HISTORY_LIMIT = 24;   // повідомлень в історії розмови
const MEMORY_LIMIT = 100;   // фактів у пам'яті
const MAX_FILE_BYTES = 10 * 1024 * 1024;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/setup') return setup(url, env);
    if (url.pathname === '/api/sync') return syncApi(request, env, url);
    if (request.method !== 'POST') return new Response('Friday bot is alive');
    if (!env.WEBHOOK_SECRET || request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.WEBHOOK_SECRET) {
      return new Response('forbidden', { status: 403 });
    }
    let update;
    try { update = await request.json(); } catch (_e) { return new Response('bad request', { status: 400 }); }
    ctx.waitUntil(handleUpdate(update, env).catch(e => console.error('handleUpdate', e && e.stack || e)));
    return new Response('ok');
  }
};

// ---------- Налаштування вебхука: відкрий /setup?key=WEBHOOK_SECRET ----------
async function setup(url, env) {
  if (!env.WEBHOOK_SECRET || url.searchParams.get('key') !== env.WEBHOOK_SECRET) {
    return new Response('forbidden', { status: 403 });
  }
  if (!env.TELEGRAM_BOT_TOKEN) return new Response('Немає секрету TELEGRAM_BOT_TOKEN', { status: 500 });
  const hook = await tg(env, 'setWebhook', {
    url: url.origin + '/',
    secret_token: env.WEBHOOK_SECRET,
    allowed_updates: ['message'],
    drop_pending_updates: true
  });
  const cmds = await tg(env, 'setMyCommands', {
    commands: [
      { command: 'start', description: 'Привітання' },
      { command: 'help', description: 'Що я вмію' },
      { command: 'image', description: 'Намалювати зображення' },
      { command: 'song', description: 'Текст, назва й промпт для пісні' },
      { command: 'video', description: 'Промпт для відео' },
      { command: 'memory', description: 'Що я пам\'ятаю' },
      { command: 'flirt', description: 'Режим флірту on/off' },
      { command: 'reset', description: 'Почати розмову заново' }
    ]
  });
  return new Response(JSON.stringify({ setWebhook: hook, setMyCommands: cmds }, null, 2),
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

// ---------- Telegram API ----------
async function tg(env, method, payload) {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload || {})
  });
  return r.json().catch(() => ({ ok: false }));
}
function splitText(text, n = 3900) {
  const out = []; let rest = String(text || '').trim();
  while (rest.length > n) {
    let cut = rest.lastIndexOf('\n', n);
    if (cut < n * 0.5) cut = rest.lastIndexOf(' ', n);
    if (cut < n * 0.5) cut = n;
    out.push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out.length ? out : ['…'];
}
async function send(env, chatId, text) {
  for (const part of splitText(text)) await tg(env, 'sendMessage', { chat_id: chatId, text: part });
}
const typing = (env, chatId) => tg(env, 'sendChatAction', { chat_id: chatId, action: 'typing' });

async function sendPhotoB64(env, chatId, b64, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  if (caption) form.append('caption', caption.slice(0, 1000));
  form.append('photo', new Blob([b64ToBytes(b64)], { type: 'image/jpeg' }), 'friday.jpg');
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendPhoto`, { method: 'POST', body: form });
  return r.json().catch(() => ({ ok: false }));
}

async function downloadFile(env, fileId) {
  const info = await tg(env, 'getFile', { file_id: fileId });
  if (!info.ok || !info.result || !info.result.file_path) throw new Error('Не вдалося отримати файл з Telegram');
  if (info.result.file_size && info.result.file_size > MAX_FILE_BYTES) throw new Error('Файл завеликий (понад 10 МБ)');
  const r = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${info.result.file_path}`);
  if (!r.ok) throw new Error('Не вдалося завантажити файл');
  const buf = await r.arrayBuffer();
  if (buf.byteLength > MAX_FILE_BYTES) throw new Error('Файл завеликий (понад 10 МБ)');
  return bytesToB64(buf);
}

// ---------- Допоміжне ----------
function b64ToBytes(b64) {
  const bin = atob(b64); const a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return a;
}
function bytesToB64(buf) {
  const bytes = new Uint8Array(buf); let s = ''; const ch = 0x8000;
  for (let i = 0; i < bytes.length; i += ch) s += String.fromCharCode.apply(null, bytes.subarray(i, i + ch));
  return btoa(s);
}
async function kvGet(env, key, def) {
  try { const v = await env.FRIDAY_KV.get(key, 'json'); return v == null ? def : v; } catch (_e) { return def; }
}
const kvPut = (env, key, val, opts) => env.FRIDAY_KV.put(key, JSON.stringify(val), opts);

// ---------- Спільне сховище (бот + веб-застосунок) ----------
// Один ключ 'friday': { memory:{items,updated,rev}, flirt:{value,updated,rev},
//   chats:{id:{id,title,updated,rev,history}}, deleted:{id:{ts,rev}} }
// updated — час змісту (для вибору новішого), rev — час запису на сервері (для вибірки "що змінилось").
const TG_CHAT_ID = 'telegram';
const TG_CHAT_TITLE = '✈️ Telegram';
const CHAT_MESSAGES_LIMIT = 600;
const STORE_MAX_BYTES = 20 * 1024 * 1024;

async function loadStore(env) {
  const s = (await kvGet(env, 'friday', null)) || {};
  s.memory = s.memory || { items: [], updated: 0, rev: 0 };
  s.flirt = s.flirt || { value: false, updated: 0, rev: 0 };
  s.chats = s.chats || {};
  s.deleted = s.deleted || {};
  return s;
}
async function mutate(env, fn) {
  const s = await loadStore(env);
  const out = await fn(s);
  const json = JSON.stringify(s);
  if (json.length > STORE_MAX_BYTES) throw new Error('Сховище переповнене — видали старі чати');
  await env.FRIDAY_KV.put('friday', json);
  return out;
}
function tgChat(s) {
  let c = s.chats[TG_CHAT_ID];
  const del = s.deleted[TG_CHAT_ID];
  if (!c || (del && del.ts >= c.updated)) {
    c = s.chats[TG_CHAT_ID] = { id: TG_CHAT_ID, title: TG_CHAT_TITLE, updated: 0, rev: 0, history: [] };
  }
  return c;
}
function touchTg(s, c) {
  const now = Date.now();
  c.updated = now; c.rev = now;
  if (c.history.length > CHAT_MESSAGES_LIMIT) c.history = c.history.slice(-CHAT_MESSAGES_LIMIT);
  delete s.deleted[TG_CHAT_ID];
}
// Записати обмін у спільний чат "Telegram", щоб він був видимий і в застосунку
async function logTurn(env, userText, modelText) {
  await mutate(env, s => {
    const c = tgChat(s);
    c.history.push({ role: 'user', parts: [{ text: userText }] });
    c.history.push({ role: 'model', parts: [{ text: modelText }] });
    touchTg(s, c);
  });
}

// ---------- API синхронізації для веб-застосунку ----------
function corsFor(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allow = env.ALLOWED_ORIGIN ? (origin === env.ALLOWED_ORIGIN ? origin : env.ALLOWED_ORIGIN) : '*';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Sync-Key',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}
function jsonRes(obj, status, cors) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors || {}) });
}
function safeEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const cleanHistory = h => (Array.isArray(h) ? h : []).slice(-CHAT_MESSAGES_LIMIT).map(t => ({
  role: t && t.role === 'user' ? 'user' : 'model',
  parts: [{ text: String(((t && t.parts) || []).map(p => (p && p.text) || '').join('')).slice(0, 20000) }]
}));
const cleanItems = a => (Array.isArray(a) ? a : []).map(x => String(x).trim().slice(0, 500)).filter(Boolean).slice(0, 200);

async function syncApi(request, env, url) {
  const cors = corsFor(request, env);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (!env.SYNC_KEY || !safeEqual(request.headers.get('X-Sync-Key') || '', env.SYNC_KEY)) {
    return jsonRes({ error: 'unauthorized' }, 401, cors);
  }
  if (!env.FRIDAY_KV) return jsonRes({ error: 'KV не підключено' }, 500, cors);

  if (request.method === 'GET') {
    const since = Number(url.searchParams.get('since')) || 0;
    const s = await loadStore(env);
    const out = { now: Date.now(), memory: null, flirt: null, chats: {}, deleted: {} };
    if (s.memory.rev > since) out.memory = s.memory;
    if (s.flirt.rev > since) out.flirt = s.flirt;
    for (const id of Object.keys(s.chats)) if (s.chats[id].rev > since) out.chats[id] = s.chats[id];
    for (const id of Object.keys(s.deleted)) if (s.deleted[id].rev > since) out.deleted[id] = s.deleted[id];
    return jsonRes(out, 200, cors);
  }

  if (request.method === 'POST') {
    let body;
    try { body = await request.json(); } catch (_e) { return jsonRes({ error: 'bad json' }, 400, cors); }
    const now = Date.now();
    try {
      await mutate(env, s => {
        if (body.memory && Array.isArray(body.memory.items) && Number(body.memory.updated) >= s.memory.updated) {
          s.memory = { items: cleanItems(body.memory.items), updated: Number(body.memory.updated), rev: now };
        }
        if (body.flirt && Number(body.flirt.updated) >= s.flirt.updated) {
          s.flirt = { value: !!body.flirt.value, updated: Number(body.flirt.updated), rev: now };
        }
        for (const c of (Array.isArray(body.chats) ? body.chats : [])) {
          const id = String((c && c.id) || '').slice(0, 60);
          const upd = Number(c && c.updated);
          if (!id || !upd) continue;
          const ex = s.chats[id], del = s.deleted[id];
          if (ex && ex.updated > upd) continue;
          if (del && del.ts > upd) continue;
          s.chats[id] = { id, title: String(c.title || 'Чат').slice(0, 80), updated: upd, rev: now, history: cleanHistory(c.history) };
          delete s.deleted[id];
        }
        const dels = body.deleted && typeof body.deleted === 'object' ? body.deleted : {};
        for (const id of Object.keys(dels)) {
          const ts = Number(dels[id]); if (!ts) continue;
          if (!s.chats[id] || s.chats[id].updated <= ts) { delete s.chats[id]; s.deleted[id] = { ts, rev: now }; }
        }
      });
    } catch (e) { return jsonRes({ error: e.message || String(e) }, 500, cors); }
    return jsonRes({ ok: true, now }, 200, cors);
  }
  return jsonRes({ error: 'method not allowed' }, 405, cors);
}

// ---------- Gemini ----------
async function gemini(env, contents, system) {
  if (!env.GEMINI_API_KEY) throw new Error('Немає секрету GEMINI_API_KEY');
  const models = [env.GEMINI_MODEL || 'gemini-3.5-flash-lite'];
  if (env.GEMINI_FALLBACK_MODEL) models.push(env.GEMINI_FALLBACK_MODEL);
  let lastMsg = '';
  for (const model of models) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({ system_instruction: { parts: [{ text: system }] }, contents })
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok) {
      const t = ((data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [])
        .map(p => p.text || '').join('').trim();
      if (t) return t;
      if (data.promptFeedback && data.promptFeedback.blockReason) return 'Цю тему я не можу підтримати. Спробуймо щось інше.';
      throw new Error('порожня відповідь від Gemini');
    }
    lastMsg = (data.error && data.error.message) || ('Gemini ' + r.status);
    if (r.status === 429 || r.status === 404 || r.status >= 500 || /no longer available/i.test(lastMsg)) continue; // пробуємо запасну модель
    throw new Error(lastMsg);
  }
  throw new Error('Ліміт Gemini на зараз вичерпано. ' + lastMsg);
}

async function buildSystem(env) {
  const store = await loadStore(env);
  let s = SYSTEM_BASE;
  if (store.flirt.value) s += '\n\n' + SYSTEM_FLIRT;
  const mem = store.memory.items;
  if (mem.length) {
    s += `\n\nОсь що ти вже знаєш про Олексія з попередніх розмов (враховуй це природно, не перераховуй список вголос):\n` +
         mem.map(f => '- ' + f).join('\n');
  }
  return s;
}

// ---------- Обробка повідомлень ----------
async function handleUpdate(u, env) {
  const m = u.message;
  if (!m || !m.chat || m.chat.type !== 'private') return;
  const chatId = m.chat.id;
  const fromId = m.from && m.from.id;
  const text = (m.text || m.caption || '').trim();

  // Режим прив'язки: поки немає OWNER_ID, бот лише називає ID відправника
  if (!env.OWNER_ID) {
    await send(env, chatId, `Твій Telegram ID: ${fromId}\nДодай його в Cloudflare як секрет OWNER_ID — і я відповідатиму лише тобі.`);
    return;
  }
  if (String(fromId) !== String(env.OWNER_ID)) return; // чужих ігноруємо мовчки

  if (!env.TELEGRAM_BOT_TOKEN) return;
  const cmd = /^\/(\w+)(?:@\w+)?\s*([\s\S]*)$/.exec(text);

  if (cmd) {
    const name = cmd[1].toLowerCase(), arg = cmd[2].trim();
    switch (name) {
      case 'start':
        return send(env, chatId, 'Привіт, Олексію! Я П\'ятниця. Пиши мені тут будь-коли — текстом, голосовим чи фото. Команди: /help');
      case 'help':
        return send(env, chatId,
          'Я вмію:\n' +
          '• просто розмовляти (текст, голосові, фото)\n' +
          '• "запам\'ятай ..." — зберегти факт; /memory — список; /forget N або /forget all\n' +
          '• "намалюй ..." або /image — зображення\n' +
          '• "створи пісню ..." або /song — назва, промпт звучання й текст\n' +
          '• "створи відео ..." або /video — промпт для відеогенератора\n' +
          '• /flirt on|off — режим флірту\n' +
          '• /reset — почати розмову заново');
      case 'reset':
        await mutate(env, st => { const c = tgChat(st); c.history = []; touchTg(st, c); });
        return send(env, chatId, 'Добре, почали з чистого аркуша. Пам\'ять про тебе я зберегла.');
      case 'memory': return showMemory(env, chatId);
      case 'forget': return forget(env, chatId, arg);
      case 'flirt': return setFlirt(env, chatId, arg);
      case 'remember': case 'zapamyataj':
        return arg ? remember(env, chatId, arg) : send(env, chatId, 'Напиши: /remember що саме запам\'ятати');
      case 'image': case 'img': return runKind(env, chatId, 'image', arg);
      case 'song': case 'music': return runKind(env, chatId, 'music', arg);
      case 'video': return runKind(env, chatId, 'video', arg);
      default: return send(env, chatId, 'Не знаю такої команди. Спробуй /help');
    }
  }

  // Очікуємо опис після команди без тексту
  const pend = await kvGet(env, `pending:${chatId}`, null);
  if (pend && text && !m.voice && !m.photo) {
    await env.FRIDAY_KV.delete(`pending:${chatId}`);
    if (/^(скасуй|скасувати|відміна|не треба|стоп)\b/i.test(text)) return send(env, chatId, 'Добре, скасувала.');
    return runKind(env, chatId, pend, text);
  }

  // Природні команди
  let mt;
  if ((mt = text.match(RX_IMAGE))) return runKind(env, chatId, 'image', (mt[mt.length - 1] || '').trim());
  if ((mt = text.match(RX_VIDEO))) return runKind(env, chatId, 'video', (mt[mt.length - 1] || '').trim());
  if ((mt = text.match(RX_MUSIC))) return runKind(env, chatId, 'music', (mt[mt.length - 1] || '').trim());
  const rem = text.match(/запам['’ʼ]?ятай(?:,)?\s+(.+)/is);
  if (rem && !m.voice && !m.photo) {
    await remember(env, chatId, rem[1].trim(), true);
  }

  return chat(env, chatId, m, text, !!rem);
}

async function chat(env, chatId, m, text, alreadyRemembered) {
  await typing(env, chatId);
  const parts = [];
  let stored;
  try {
    if (m.photo && m.photo.length) {
      const b64 = await downloadFile(env, m.photo[m.photo.length - 1].file_id);
      parts.push({ inline_data: { mime_type: 'image/jpeg', data: b64 } });
      parts.push({ text: text || 'Подивись на це зображення й коротко опиши або відповідай за контекстом.' });
      stored = '[фото] ' + (text || '');
    } else if (m.voice || m.audio) {
      const media = m.voice || m.audio;
      const b64 = await downloadFile(env, media.file_id);
      parts.push({ inline_data: { mime_type: media.mime_type || 'audio/ogg', data: b64 } });
      parts.push({ text: 'Це голосове повідомлення від Олексія. Зрозумій, що він каже, і відповідай по суті.' });
      stored = '[голосове повідомлення]';
    } else if (text) {
      parts.push({ text });
      stored = text;
    } else {
      return send(env, chatId, 'Я поки розумію текст, голосові та фото.');
    }

    const st = await loadStore(env);
    let hist = ((st.chats[TG_CHAT_ID] && st.chats[TG_CHAT_ID].history) || []).slice(-HISTORY_LIMIT);
    while (hist.length && hist[0].role !== 'user') hist = hist.slice(1);
    const system = await buildSystem(env);
    const reply = await gemini(env, [...hist, { role: 'user', parts }], system);
    await send(env, chatId, reply);
    await logTurn(env, stored, reply);
  } catch (e) {
    await send(env, chatId, 'Щось пішло не так: ' + (e && e.message ? e.message : e));
  }
}

// ---------- Пам'ять ----------
async function remember(env, chatId, fact, silent) {
  await mutate(env, st => {
    const now = Date.now();
    if (!st.memory.items.includes(fact)) st.memory.items.push(fact);
    st.memory.items = st.memory.items.slice(-MEMORY_LIMIT);
    st.memory.updated = now; st.memory.rev = now;
  });
  if (!silent) await send(env, chatId, 'Запам\'ятала.');
}
async function showMemory(env, chatId) {
  const { memory } = await loadStore(env);
  if (!memory.items.length) return send(env, chatId, 'Поки що я нічого не запам\'ятала.');
  return send(env, chatId, memory.items.map((f, i) => `${i + 1}. ${f}`).join('\n') + '\n\nВидалити: /forget N або /forget all');
}
async function forget(env, chatId, arg) {
  const st = await loadStore(env);
  const items = st.memory.items;
  if (/^all$/i.test(arg)) {
    await mutate(env, x => { const now = Date.now(); x.memory = { items: [], updated: now, rev: now }; });
    return send(env, chatId, 'Усе забула.');
  }
  const n = parseInt(arg, 10);
  if (!n || n < 1 || n > items.length) return send(env, chatId, 'Вкажи номер зі списку /memory або "all".');
  const gone = items[n - 1];
  await mutate(env, x => { const now = Date.now(); x.memory.items.splice(n - 1, 1); x.memory.updated = now; x.memory.rev = now; });
  return send(env, chatId, 'Забула: ' + gone);
}
async function setFlirt(env, chatId, arg) {
  const on = /^(on|так|1|увімк)/i.test(arg), off = /^(off|ні|0|вимк)/i.test(arg);
  if (!on && !off) {
    const { flirt } = await loadStore(env);
    return send(env, chatId, 'Режим флірту зараз: ' + (flirt.value ? 'увімкнено' : 'вимкнено') + '. Змінити: /flirt on або /flirt off');
  }
  await mutate(env, st => { const now = Date.now(); st.flirt = { value: on, updated: now, rev: now }; });
  return send(env, chatId, on ? 'Режим флірту увімкнено 😉' : 'Режим флірту вимкнено.');
}

// ---------- Зображення / відео / пісні ----------
async function runKind(env, chatId, kind, desc) {
  if (!desc || desc.length < 2) {
    await kvPut(env, `pending:${chatId}`, kind, { expirationTtl: 600 });
    const ask = {
      image: 'Опиши, що намалювати: сюжет, стиль, настрій, кольори.',
      video: 'Опиши відео: що відбувається, де, настрій, стиль.',
      music: 'Про що пісня? Тема, настрій, жанр, мова й який голос або виконавець потрібен.'
    }[kind];
    return send(env, chatId, ask + ' (або напиши "скасуй")');
  }
  try {
    await typing(env, chatId);
    if (kind === 'image') return makeImage(env, chatId, desc);
    if (kind === 'video') return makeVideo(env, chatId, desc);
    if (kind === 'music') return makeSong(env, chatId, desc);
  } catch (e) {
    await send(env, chatId, 'Не вдалося: ' + (e && e.message ? e.message : e));
  }
}

async function makeImage(env, chatId, desc) {
  if (!env.AI) throw new Error('Не підключено Workers AI (binding AI)');
  let prompt = desc;
  try {
    const t = await gemini(env, [{ role: 'user', parts: [{ text: desc }] }],
      'Ти готуєш промпти для генератора зображень. Поверни ЛИШЕ один англомовний промпт (до 60 слів): збережи зміст опису, додай доречні деталі стилю, світла й композиції. Без лапок і пояснень.');
    prompt = t.replace(/^["'`\s]+|["'`\s]+$/g, '').slice(0, 700) || desc;
  } catch (_e) { /* залишаємо оригінальний опис */ }
  let out;
  try { out = await env.AI.run('@cf/black-forest-labs/flux-1-schnell', { prompt, steps: 6 }); }
  catch (e) { throw new Error('Генератор зображень недоступний або добовий ліміт вичерпано (' + (e && e.message || e) + ')'); }
  if (!out || !out.image) throw new Error('Генератор не повернув зображення');
  const r = await sendPhotoB64(env, chatId, out.image, desc);
  if (!r.ok) throw new Error('Telegram не прийняв зображення');
  await logTurn(env, 'Намалюй: ' + desc, '[зображення надіслано в Telegram] ' + desc);
}

function field(raw, label) { const r = new RegExp(label + ':\\s*(.+)', 'i').exec(raw); return r ? r[1].trim() : ''; }

async function makeVideo(env, chatId, desc) {
  const raw = await gemini(env, [{ role: 'user', parts: [{ text: desc }] }], SYSTEM_VIDEO);
  const title = field(raw, 'НАЗВА') || desc.slice(0, 40);
  const p = /ПРОМПТ:\s*([\s\S]+)/i.exec(raw);
  await send(env, chatId, '🎬 ' + title);
  await send(env, chatId, (p ? p[1] : raw).trim());
  await send(env, chatId, 'Встав промпт у Google Flow, Dreamina або Kling — вони дають безкоштовні щоденні кредити.');
  await logTurn(env, 'Створи відео: ' + desc, '🎬 ' + title + '\n\n' + (p ? p[1] : raw).trim());
}

async function makeSong(env, chatId, desc) {
  const raw = await gemini(env, [{ role: 'user', parts: [{ text: desc }] }], SYSTEM_SONG);
  const title = field(raw, 'НАЗВА') || desc.slice(0, 40);
  const style = field(raw, 'СТИЛЬ');
  const l = /ТЕКСТ:\s*([\s\S]+)/i.exec(raw);
  await send(env, chatId, '🎵 Назва: ' + title);
  if (style) await send(env, chatId, 'Промпт звучання й виконавець:\n' + style);
  await send(env, chatId, 'Текст пісні:\n' + (l ? l[1] : raw).trim());
  await logTurn(env, 'Створи пісню: ' + desc,
    '🎵 ' + title + (style ? '\n\nПромпт звучання: ' + style : '') + '\n\nТекст пісні:\n' + (l ? l[1] : raw).trim());
}
