/* ============================================================
   П'ЯТНИЦЯ — генератор зображень
   Команда: "П'ятниця, генеруй зображення" (або "намалюй ...").
   Джерело 1: Cloudflare Workers AI (FLUX) через твій Worker —
              безкоштовна добова квота (код Worker: worker-image-snippet.js).
   Джерело 2 (запасне): Pollinations — без ключа, може бути нестабільним.
   Результат іде в існуючу Галерею (вона вже вміє видаляти).
   ============================================================ */
(function(){
  const C = window.FridayCore;
  if(!C){ console.warn('gen-image: friday-core.js не підключено'); return; }

  const TRANSLATE_PROMPT = true; // переклад/покращення опису англійською (FLUX краще розуміє англійську)

  async function toEnglish(desc){
    if(!TRANSLATE_PROMPT) return desc;
    try{
      const t = await C.askText(
        'Ти готуєш промпти для генератора зображень. Поверни ЛИШЕ один англомовний промпт ' +
        '(до 60 слів): збережи зміст опису, додай доречні деталі стилю, світла й композиції. ' +
        'Без лапок, без пояснень.', desc);
      return t.replace(/^["'`\s]+|["'`\s]+$/g, '').slice(0, 700) || desc;
    }catch(_e){ return desc; }
  }

  async function viaWorker(prompt){
    const res = await fetch(ENDPOINT, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'image', prompt, steps: 6 })
    });
    const data = await res.json();
    if(data.error) throw new Error(typeof data.error === 'string' ? data.error : (data.error.message || 'помилка Worker'));
    if(!data.image) throw new Error('Worker не повернув зображення (додай код з worker-image-snippet.js)');
    return data.image.startsWith('data:') ? data.image : 'data:image/jpeg;base64,' + data.image;
  }

  async function viaPollinations(prompt){
    const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) +
                '?width=768&height=768&nologo=true&seed=' + Date.now();
    const res = await fetch(url);
    if(!res.ok) throw new Error('Pollinations ' + res.status);
    const blob = await res.blob();
    if(!blob.type.startsWith('image/')) throw new Error('відповідь не є зображенням');
    return await new Promise((ok, no) => {
      const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob);
    });
  }

  async function generate(desc){
    if(C.quotaLeft('image') <= 0){
      C.say('Денний ліміт зображень вичерпано (' + C.LIMITS.image + '). Завтра він оновиться.', true);
      return;
    }
    const wait = C.say('Малюю… 🎨');
    try{
      const prompt = await toEnglish(desc);
      const errs = [];
      let dataUrl = null;
      try{ dataUrl = await viaWorker(prompt); }catch(e){ errs.push('Worker: ' + e.message); }
      if(!dataUrl){ try{ dataUrl = await viaPollinations(prompt); }catch(e){ errs.push('Pollinations: ' + e.message); } }
      if(!dataUrl) throw new Error(errs.join(' | '));

      C.quotaInc('image');
      if(wait) wait.remove();
      addImageMsg(dataUrl, 'Готово! Залишилось сьогодні: ' + C.quotaLeft('image') + '/' + C.LIMITS.image);
      saveImageToGallery(dataUrl, desc);
    }catch(e){
      if(wait) wait.textContent = 'Не вдалося створити зображення: ' + e.message;
    }
  }

  C.register({
    name: 'image',
    re: C.rx("(?:(?:генеруй|згенеруй|створи|зроби|нагенеруй)\\s+(?:мені\\s+)?(?:нове\\s+)?(?:зображення|картинку|малюнок|фото|арт)|намалюй(?:\\s+мені)?)"),
    ask: 'Опиши, що намалювати: сюжет, стиль, настрій, кольори.',
    run: generate
  });

  // Кнопка "Завантажити" у повноекранному перегляді галереї
  function mountDownload(){
    const lb = document.getElementById('lightbox');
    const img = document.getElementById('lightboxImg');
    if(!lb || !img || document.getElementById('fxLbDownload')) return;
    const b = C.el('button', { id: 'fxLbDownload', className: 'fx-lb-dl', textContent: '⬇ Завантажити' });
    b.addEventListener('click', e => {
      e.stopPropagation();
      if(!img.src) return;
      const m = /^data:image\/(\w+)/.exec(img.src);
      const ext = m ? (m[1] === 'jpeg' ? 'jpg' : m[1]) : 'png';
      C.download(img.src, 'friday-' + Date.now() + '.' + ext);
    });
    lb.appendChild(b);
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountDownload);
  else mountDownload();
})();
