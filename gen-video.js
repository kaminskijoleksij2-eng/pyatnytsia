/* ============================================================
   П'ЯТНИЦЯ — відео
   Команда: "П'ятниця, генеруй відео". Ти описуєш — вона складає
   назву та готовий промпт для відеогенератора. Безкоштовних
   офіційних API з добовим лімітом для відео немає, тому:
   1) копіюєш промпт, 2) генеруєш у Flow / Dreamina / Kling,
   3) завантажуєш готовий ролик сюди кнопкою 📎 — він з'явиться
   в панелі «Відео» (перегляд, завантаження, видалення).
   ============================================================ */
(function(){
  const C = window.FridayCore;
  if(!C){ console.warn('gen-video: friday-core.js не підключено'); return; }

  const SYSTEM =
    'Ти допомагаєш робити промпти для генераторів відео (Veo/Flow, Kling, Dreamina). ' +
    'За описом користувача поверни СУВОРО у форматі:\n' +
    'НАЗВА: короткa назва українською (до 5 слів)\n' +
    'ПРОМПТ: один англомовний промпт, 40–90 слів: суб\'єкт, дія, локація, стиль, рух камери, світло, настрій, тривалість 5–8 секунд.\n' +
    'Без жодних інших рядків і пояснень.';

  function parse(text, fallbackTitle){
    const title = (/НАЗВА:\s*(.+)/i.exec(text) || [])[1];
    const prompt = (/ПРОМПТ:\s*([\s\S]+)/i.exec(text) || [])[1];
    return {
      title: (title || fallbackTitle || 'Відео').trim().slice(0, 80),
      prompt: (prompt || text).trim()
    };
  }

  function buildCard(rec){
    const card = C.el('div', { className: 'fx-card' });
    card.dataset.fxid = rec.id;
    card.append(
      C.el('h4', { textContent: '🎬 ' + rec.title }),
      C.el('div', { className: 'fx-meta', textContent: C.fmtDate(rec.ts) })
    );

    const label = C.el('div', { className: 'fx-label' }, 'Промпт для генератора');
    const cp = C.el('button', { className: 'fx-btn', textContent: '📋 Копіювати' });
    cp.addEventListener('click', async () => { C.flash(cp, (await C.copy(rec.prompt)) ? '✓ Скопійовано' : '✗'); });
    label.appendChild(cp);
    card.append(label, C.el('div', { className: 'fx-box', textContent: rec.prompt }));

    if(rec.blob){
      const v = C.el('video', { controls: true, preload: 'metadata', playsInline: true });
      v.src = URL.createObjectURL(rec.blob);
      card.appendChild(v);
    }else{
      card.appendChild(C.el('div', { className: 'fx-note', textContent: 'Файлу ще немає. Згенеруй відео в сервісі й додай його кнопкою 📎.' }));
    }

    const row = C.el('div', { className: 'fx-row' });
    const file = C.el('input', { type: 'file', accept: 'video/*', style: 'display:none' });
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0]; if(!f) return;
      rec.blob = f; rec.mime = f.type; rec.fileName = f.name;
      await C.db.put(rec); refresh(rec);
    });
    const attach = C.el('button', { className: 'fx-btn accent', textContent: rec.blob ? '📎 Замінити відео' : '📎 Додати відео' });
    attach.addEventListener('click', () => file.click());
    row.append(attach, file);

    if(rec.blob){
      const dl = C.el('button', { className: 'fx-btn', textContent: '⬇ Відео' });
      dl.addEventListener('click', () => {
        const ext = (rec.fileName && rec.fileName.includes('.')) ? rec.fileName.split('.').pop() : 'mp4';
        C.download(rec.blob, C.safeName(rec.title) + '.' + ext);
      });
      row.appendChild(dl);
    }
    const dlTxt = C.el('button', { className: 'fx-btn', textContent: '⬇ Промпт' });
    dlTxt.addEventListener('click', () => C.downloadText(rec.title + '\n\n' + rec.prompt, C.safeName(rec.title) + '-prompt.txt'));
    const del = C.el('button', { className: 'fx-btn danger', textContent: '✕ Видалити' });
    del.addEventListener('click', async () => {
      if(!confirm('Видалити це відео назавжди? Дію не можна скасувати.')) return;
      await C.db.del(rec.id); removeEverywhere(rec.id); renderPanel();
    });
    row.append(dlTxt, del);
    card.appendChild(row);

    const links = C.el('div', { className: 'fx-row' });
    C.LINKS.video.forEach(l => links.appendChild(C.el('a', { className: 'fx-btn', href: l.url, target: '_blank', rel: 'noopener', textContent: '↗ ' + l.name })));
    card.appendChild(links);
    return card;
  }

  function refresh(rec){
    document.querySelectorAll('[data-fxid="' + rec.id + '"]').forEach(old => old.replaceWith(buildCard(rec)));
  }
  function removeEverywhere(id){
    document.querySelectorAll('[data-fxid="' + id + '"]').forEach(n => {
      if(n.closest('#sidebar')) n.remove();
      else (n.closest('.msg') || n).remove();
    });
  }

  const panel = C.addSection('fxVideo', 'Відео', 'Скажи "П\'ятниця, генеруй відео" — вона складе промпт. Готові ролики додавай кнопкою 📎.');
  async function renderPanel(){
    const list = await C.db.all('video');
    panel.list.innerHTML = '';
    if(!list.length){ panel.list.appendChild(C.el('div', { className: 'memory-empty', textContent: 'Поки порожньо' })); return; }
    list.forEach(r => panel.list.appendChild(buildCard(r)));
  }

  async function generate(desc){
    if(C.quotaLeft('video') <= 0){
      C.say('Денний ліміт відео вичерпано (' + C.LIMITS.video + '). Завтра він оновиться.', true);
      return;
    }
    const wait = C.say('Складаю промпт для відео… 🎬');
    try{
      const raw = await C.askText(SYSTEM, desc);
      const { title, prompt } = parse(raw, desc.slice(0, 40));
      const rec = { id: 'vid' + Date.now(), kind: 'video', title, prompt, desc, blob: null, ts: Date.now() };
      await C.db.put(rec);
      C.quotaInc('video');
      if(wait) wait.remove();
      C.sayNode(buildCard(rec));
      C.say('Промпт готовий. Залишилось сьогодні: ' + C.quotaLeft('video') + '/' + C.LIMITS.video +
            '. Згенеруй відео в одному з сервісів і додай файл кнопкою 📎.');
      renderPanel();
    }catch(e){
      if(wait) wait.textContent = 'Не вдалося скласти промпт: ' + e.message;
    }
  }

  C.register({
    name: 'video',
    re: C.rx("(?:генеруй|згенеруй|створи|зроби|нагенеруй)\\s+(?:мені\\s+)?(?:нове\\s+)?(?:відео|відос|ролик|кліп|анімацію)"),
    ask: 'Опиши відео: що відбувається, де, настрій, стиль, тривалість.',
    run: generate
  });

  renderPanel();
})();
