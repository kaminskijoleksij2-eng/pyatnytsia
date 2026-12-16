/* ============================================================
   П'ЯТНИЦЯ — пісні
   Команда: "П'ятниця, створи пісню". Вона пише три окремі частини:
   1) назву, 2) промпт звучання й виконавця (для Suno/Treblo/Udio),
   3) текст пісні. Усе можна копіювати та завантажувати на пристрій.
   Готовий трек із сервісу додається кнопкою 📎 і з'являється в
   панелі «Музика» (прослуховування, завантаження, видалення).
   ============================================================ */
(function(){
  const C = window.FridayCore;
  if(!C){ console.warn('gen-music: friday-core.js не підключено'); return; }

  const SYSTEM =
    'Ти авторка пісень. За описом користувача створи ОРИГІНАЛЬНУ пісню (не копіюй чужі тексти). ' +
    'Поверни СУВОРО у форматі:\n' +
    'НАЗВА: назва пісні\n' +
    'СТИЛЬ: англомовний промпт звучання для генератора музики, до 190 символів: жанр, темп (BPM), настрій, ' +
    'інструменти, тип вокалу та манера виконавця (наприклад "female airy vocal" / "male raspy baritone")\n' +
    'ТЕКСТ:\n' +
    'текст пісні з тегами структури в квадратних дужках англійською ([Intro], [Verse 1], [Pre-Chorus], [Chorus], [Verse 2], [Bridge], [Outro]). ' +
    'Мова тексту — та, яку просить користувач; якщо не вказано — українська. ' +
    'Без жодних інших пояснень до чи після.';

  function parse(raw, fallback){
    const title = (/НАЗВА:\s*(.+)/i.exec(raw) || [])[1];
    const style = (/СТИЛЬ:\s*(.+)/i.exec(raw) || [])[1];
    const lyrics = (/ТЕКСТ:\s*([\s\S]+)/i.exec(raw) || [])[1];
    return {
      title: (title || fallback || 'Пісня').replace(/^["«»\s]+|["«»\s]+$/g, '').slice(0, 80),
      style: (style || '').trim(),
      lyrics: (lyrics || raw).trim()
    };
  }

  function block(label, text, btnLabel){
    const head = C.el('div', { className: 'fx-label' }, label);
    const b = C.el('button', { className: 'fx-btn', textContent: btnLabel || '📋 Копіювати' });
    b.addEventListener('click', async () => { C.flash(b, (await C.copy(text)) ? '✓ Скопійовано' : '✗'); });
    head.appendChild(b);
    return [head, C.el('div', { className: 'fx-box', textContent: text })];
  }

  function fullText(rec){
    return 'НАЗВА: ' + rec.title + '\n\nПРОМПТ ЗВУЧАННЯ:\n' + rec.style + '\n\nТЕКСТ:\n' + rec.lyrics + '\n';
  }

  function buildCard(rec){
    const card = C.el('div', { className: 'fx-card' });
    card.dataset.fxid = rec.id;
    card.append(
      C.el('h4', { textContent: '🎵 ' + rec.title }),
      C.el('div', { className: 'fx-meta', textContent: C.fmtDate(rec.ts) })
    );
    card.append(...block('Назва', rec.title));
    if(rec.style) card.append(...block('Промпт звучання та виконавець', rec.style));
    card.append(...block('Текст пісні', rec.lyrics));

    if(rec.blob){
      const a = C.el('audio', { controls: true, preload: 'metadata' });
      a.src = URL.createObjectURL(rec.blob);
      card.appendChild(a);
    }

    const row = C.el('div', { className: 'fx-row' });
    const dlAll = C.el('button', { className: 'fx-btn accent', textContent: '⬇ Усе (.txt)' });
    dlAll.addEventListener('click', () => C.downloadText(fullText(rec), C.safeName(rec.title) + '.txt'));
    const dlLy = C.el('button', { className: 'fx-btn', textContent: '⬇ Текст' });
    dlLy.addEventListener('click', () => C.downloadText(rec.title + '\n\n' + rec.lyrics + '\n', C.safeName(rec.title) + '-lyrics.txt'));
    row.append(dlAll, dlLy);

    if(rec.blob){
      const dlA = C.el('button', { className: 'fx-btn', textContent: '⬇ Трек' });
      dlA.addEventListener('click', () => {
        const ext = (rec.fileName && rec.fileName.includes('.')) ? rec.fileName.split('.').pop() : 'mp3';
        C.download(rec.blob, C.safeName(rec.title) + '.' + ext);
      });
      row.appendChild(dlA);
    }

    const file = C.el('input', { type: 'file', accept: 'audio/*', style: 'display:none' });
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0]; if(!f) return;
      rec.blob = f; rec.mime = f.type; rec.fileName = f.name;
      await C.db.put(rec); refresh(rec);
    });
    const attach = C.el('button', { className: 'fx-btn accent', textContent: rec.blob ? '📎 Замінити трек' : '📎 Додати трек' });
    attach.addEventListener('click', () => file.click());
    const del = C.el('button', { className: 'fx-btn danger', textContent: '✕ Видалити' });
    del.addEventListener('click', async () => {
      if(!confirm('Видалити цю пісню назавжди? Дію не можна скасувати.')) return;
      await C.db.del(rec.id); removeEverywhere(rec.id); renderPanel();
    });
    row.append(attach, file, del);
    card.appendChild(row);

    const links = C.el('div', { className: 'fx-row' });
    C.LINKS.music.forEach(l => links.appendChild(C.el('a', { className: 'fx-btn', href: l.url, target: '_blank', rel: 'noopener', textContent: '↗ ' + l.name })));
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

  const panel = C.addSection('fxMusic', 'Музика', 'Скажи "П\'ятниця, створи пісню" — отримаєш назву, промпт звучання й текст. Готові треки додавай кнопкою 📎.');
  async function renderPanel(){
    const list = await C.db.all('music');
    panel.list.innerHTML = '';
    if(!list.length){ panel.list.appendChild(C.el('div', { className: 'memory-empty', textContent: 'Поки порожньо' })); return; }
    list.forEach(r => panel.list.appendChild(buildCard(r)));
  }

  async function generate(desc){
    if(C.quotaLeft('music') <= 0){
      C.say('Денний ліміт пісень вичерпано (' + C.LIMITS.music + '). Завтра він оновиться.', true);
      return;
    }
    const wait = C.say('Пишу пісню… 🎵');
    try{
      const raw = await C.askText(SYSTEM, desc);
      const { title, style, lyrics } = parse(raw, desc.slice(0, 40));
      const rec = { id: 'mus' + Date.now(), kind: 'music', title, style, lyrics, desc, blob: null, ts: Date.now() };
      await C.db.put(rec);
      C.quotaInc('music');
      if(wait) wait.remove();
      C.sayNode(buildCard(rec));
      C.say('Готово. Залишилось сьогодні: ' + C.quotaLeft('music') + '/' + C.LIMITS.music +
            '. Встав промпт і текст у сервіс, а готовий трек додай кнопкою 📎.');
      renderPanel();
    }catch(e){
      if(wait) wait.textContent = 'Не вдалося написати пісню: ' + e.message;
    }
  }

  C.register({
    name: 'music',
    re: C.rx("(?:генеруй|згенеруй|створи|напиши|зроби|склади|нагенеруй)\\s+(?:мені\\s+)?(?:нову\\s+)?(?:пісню|пісня|музику|трек|композицію|мелодію)"),
    ask: 'Про що пісня? Опиши тему, настрій, жанр, мову й який голос або виконавець потрібен.',
    run: generate
  });

  renderPanel();
})();
