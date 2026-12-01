export function browserSpeech(win) {
  const Recognition = win.SpeechRecognition || win.webkitSpeechRecognition;
  return Recognition?.available && win.AudioContext && 'processLocally' in Recognition.prototype ? Recognition : null;
}

export async function transcribeInBrowser(win, blob, signal, lang = 'zh-CN') {
  const Recognition = browserSpeech(win);
  if (!Recognition) throw Error('這個瀏覽器未提供裝置端轉寫。可使用轉寫服務或手動填寫。');
  const audio = new win.AudioContext();
  let track, source, recognition;
  try {
    await audio.resume();
    const settings = {langs:[lang], processLocally:true};
    const status = await Recognition.available(settings);
    if (signal.aborted) throw signal.reason;
    if (['downloadable', 'downloading'].includes(status)) {
      if (!Recognition.install || !await Recognition.install(settings)) throw Error('瀏覽器語言包未能安裝，可重試或使用轉寫服務。');
    } else if (status !== 'available') throw Error('瀏覽器沒有此語言的裝置端轉寫能力。');
    const data = await audio.decodeAudioData(await blob.arrayBuffer());
    if (signal.aborted) throw signal.reason;
    const destination = audio.createMediaStreamDestination();
    track = destination.stream.getAudioTracks()[0];
    if (!track) throw Error('瀏覽器無法讀取這段錄音的音軌。');
    source = audio.createBufferSource();
    source.buffer = data;
    source.connect(destination);
    recognition = new Recognition();
    recognition.lang = lang;
    recognition.processLocally = true;
    recognition.continuous = true;
    return await new Promise((resolve, reject) => {
      const words = [];
      const abort = () => finish(signal.reason);
      function finish(error) {
        signal.removeEventListener('abort', abort);
        recognition.onstart = recognition.onresult = recognition.onerror = recognition.onend = null;
        source.onended = null;
        const text = words.join('').trim();
        if (error || !text) reject(error || Error('瀏覽器沒有識別出文字，可重試或使用轉寫服務。'));
        else resolve(text.slice(0, 4000));
      }
      signal.addEventListener('abort', abort, {once:true});
      recognition.onstart = () => { try { source.start(); } catch (error) { finish(error); } };
      source.onended = () => recognition.stop();
      recognition.onresult = event => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) words[i] = event.results[i][0].transcript;
        }
      };
      recognition.onerror = event => finish(Error(`瀏覽器轉寫未完成（${event.error}），可重試或使用轉寫服務。`));
      recognition.onend = () => finish();
      try { recognition.start(track); } catch (error) { finish(error); }
    });
  } finally {
    try { recognition?.abort(); } catch {}
    try { source?.stop(); } catch {}
    track?.stop();
    await audio.close().catch(() => {});
  }
}
