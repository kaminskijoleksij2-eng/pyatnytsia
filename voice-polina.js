

(function () {
  "use strict";

  // ВСТАВ СЮДИ СВОЮ АДРЕСУ WORKER
  const WORKER_URL = "https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev";

  let currentAudio = null;
  let currentObjectUrl = null;

  function stop() {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio.src = "";
      currentAudio = null;
    }

    if (currentObjectUrl) {
      URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = null;
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  function systemVoice(text) {
    return new Promise((resolve, reject) => {
      if (!("speechSynthesis" in window)) {
        reject(new Error("Системний голос браузера недоступний"));
        return;
      }

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "uk-UA";
      utterance.rate = 1;
      utterance.pitch = 1;

      const voices = window.speechSynthesis.getVoices();
      const ukrainianVoice = voices.find(
        voice => voice.lang.toLowerCase().startsWith("uk")
      );

      if (ukrainianVoice) {
        utterance.voice = ukrainianVoice;
      }

      utterance.onend = () => resolve();
      utterance.onerror = event => reject(
        new Error("Помилка системного голосу: " + event.error)
      );

      window.speechSynthesis.speak(utterance);
    });
  }

  async function speak(text) {
    const message = String(text || "").trim();

    if (!message) return;

    stop();

    try {
      const response = await fetch(WORKER_URL + "/tts", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          text: message
        })
      });

      if (!response.ok) {
        let details = "HTTP " + response.status;

        try {
          const data = await response.json();
          details = data.message || data.error || details;
        } catch (_) {}

        throw new Error(details);
      }

      const audioBlob = await response.blob();

      if (!audioBlob.size) {
        throw new Error("Отримано порожній аудіофайл");
      }

      currentObjectUrl = URL.createObjectURL(audioBlob);
      currentAudio = new Audio(currentObjectUrl);

      await currentAudio.play();

      currentAudio.onended = () => {
        if (currentObjectUrl) {
          URL.revokeObjectURL(currentObjectUrl);
          currentObjectUrl = null;
        }
        currentAudio = null;
      };

    } catch (error) {
      console.warn(
        "[Polina] TTS-сервіси недоступні. Перехід на системний голос:",
        error
      );

      try {
        await systemVoice(message);
      } catch (systemError) {
        console.error("[Polina] Усі голоси недоступні:", systemError);
      }
    }
  }

  // Зберігаємо назву глобального об'єкта Polina.
  window.Polina = Object.assign(window.Polina || {}, {
    speak,
    stop
  });

  // Додаткові глобальні виклики для сумісності.
  window.speakPolina = speak;
  window.stopPolina = stop;

})();
