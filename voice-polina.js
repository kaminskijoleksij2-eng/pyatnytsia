// Патч для П'ятниці: (1) голос Поліна в голосовому чаті, (2) виправлення генерації картинок.
// Підключається одним рядком у index.html: <script src="voice-polina.js"></script>

const TTS_VOICE = 'uk-UA-PolinaNeural';

// Маркер у шапці: якщо бачиш цей текст — файл підключився
try { statusLine.textContent = 'голос Поліна підключений ✓'; } catch (_e) {}

function playPolina(audio) {
  return new Promise((resolve, reject) => {
    currentVoiceAudio = audio;
    audio.onended = resolve;
    audio.onerror = () => reject(new Error('помилка відтворення'));
    audio.play().catch(reject);
  });
}

speakPremium = async function (text) {
  setFaceState('speaking');
  voiceStatus.textContent = 'говорю...';
  voiceTranscript.textContent = '';
  let url = null;
  try {
    const clean = text
      .replace(/[*_#`]/g, '')
      .replace(/\p{Extended_Pictographic}/gu, '')
      .trim();
    if (!clean) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    const res = await fetch(ENDPOINT + '/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: clean, voice: TTS_VOICE }),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('TTS ' + res.status + ' ' + (await res.text()).slice(0, 80));
    const blob = await res.blob();
    if (!blob.size) throw new Error('порожнє аудіо');
    url = URL.createObjectURL(blob);
    await playPolina(new Audio(url));
  } catch (err) {
    console.error('Поліна недоступна, перехід на системний голос:', err);
    voiceStatus.textContent = 'Поліна не відповіла: ' + (err.message || err);
    await speakFallbackSystem(text);
  } finally {
    if (url) URL.revokeObjectURL(url);
    currentVoiceAudio = null;
    if (voiceModeOn) {
      setFaceState('idle');
      voiceStatus.textContent = 'Натисни мікрофон, щоб говорити';
    }
  }
};

// Виправлення помилки "Tainted canvases may not be exported":
// замість малювання на canvas забираємо картинку як файл; якщо не вийшло — зберігаємо її посилання.
generateImage = async function (prompt) {
  const thinkingDiv = addMsg('model', 'Малюю...');
  try {
    if (!window.puter || !window.puter.ai || !window.puter.ai.txt2img) {
      throw new Error('бібліотека Puter ще не завантажилась — перевір інтернет і спробуй ще раз за кілька секунд');
    }
    const imgEl = await puter.ai.txt2img(prompt, { model: PUTER_IMAGE_MODEL });
    if (!imgEl.complete || !imgEl.naturalWidth) {
      await new Promise((resolve, reject) => {
        imgEl.onload = resolve;
        imgEl.onerror = () => reject(new Error('не вдалося завантажити готове зображення'));
      });
    }
    let dataUrl;
    try {
      const r = await fetch(imgEl.src);
      const b = await r.blob();
      dataUrl = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = reject;
        fr.readAsDataURL(b);
      });
    } catch (_e) {
      dataUrl = imgEl.src;
    }
    thinkingDiv.remove();
    addImageMsg(dataUrl, 'Ось що вийшло:');
    saveImageToGallery(dataUrl, prompt);
    history.push({ role: 'user', parts: [{ text: 'Намалюй: ' + prompt }] });
    history.push({ role: 'model', parts: [{ text: 'Згенерувала зображення за твоїм описом.' }] });
    persistCurrentChat();
  } catch (err) {
    thinkingDiv.textContent = 'Не вдалося згенерувати зображення: ' + (err.message || err);
  }
};
