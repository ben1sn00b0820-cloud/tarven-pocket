import {RECORDING_LIMITS, recordingFormat} from '../core/chats.js';
import {btn, field, input, select, textArea} from './common.js';
import {browserSpeech, transcribeInBrowser} from './browser-transcription.js';

const preferences = new WeakMap();
const types = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];
const stopTracks = stream => stream?.getTracks().forEach(track => track.stop());

function transcriptionURL(endpoint, key) {
  let url;
  try { url = new URL(endpoint); } catch { throw Error('請填寫完整的語音轉寫地址'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error('請填寫 HTTP 或 HTTPS 轉寫地址');
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && key) throw Error('傳送金鑰時請使用 HTTPS 地址');
  const path = url.pathname.replace(/\/+$/, '');
  if (!path || /\/v\d+$/.test(path)) url.pathname = (path || '/v1') + '/audio/transcriptions';
  return url;
}

async function speechRequest(fetch, url, key, signal, options = {}) {
  const headers = key ? {Authorization:'Bearer ' + key} : {};
  try { return await fetch(url.href, {...options, headers, signal, redirect:'error', credentials:'omit'}); }
  catch (error) {
    if (signal.aborted) throw error;
    throw Error('轉寫服務連線失敗。請檢查地址、網路和服務的跨域設定。');
  }
}

/** Compatible services list models at the same API prefix as audio/transcriptions. */
async function listSpeechModels(fetch, {endpoint, key}, signal) {
  const url = transcriptionURL(endpoint, key);
  const suffix = /\/audio\/transcriptions\/?$/;
  if (!suffix.test(url.pathname)) throw Error('此地址無法推導模型列表，請直接填寫模型名。');
  url.pathname = url.pathname.replace(suffix, '/models');
  const response = await speechRequest(fetch, url, key, signal);
  if ([404, 405].includes(response.status)) throw Error('該服務沒有提供模型列表，請直接填寫模型名。');
  if (!response.ok) throw Error(`拉取模型失敗（HTTP ${response.status}）。`);
  const result = await response.json().catch(() => null);
  const rows = Array.isArray(result?.data) ? result.data : Array.isArray(result?.models) ? result.models : Array.isArray(result) ? result : [];
  const ids = rows.map(row => typeof row === 'string' ? row : row?.id).filter(id => typeof id === 'string' && id.trim());
  if (!ids.length) throw Error('服務沒有返回模型列表，請直接填寫模型名。');
  return [...new Set(ids.map(id => id.trim()))].sort().slice(0, 500);
}

export async function transcribeRecording(fetch, {endpoint, model, key}, blob, signal) {
  const url = transcriptionURL(endpoint, key);
  if (!model) throw Error('請填寫轉寫模型名');
  const format = recordingFormat(blob.type);
  if (!format) throw Error('轉寫不支援這段錄音的格式');
  const form = new FormData();
  form.append('file', blob, 'recording.' + format);
  form.append('model', model);
  const response = await speechRequest(fetch, url, key, signal, {method:'POST', body:form});
  if (!response.ok) throw Error(`語音轉寫失敗（HTTP ${response.status}），可以重試。`);
  const result = await response.json().catch(() => null);
  const text = typeof result?.text === 'string' ? result.text.trim() : '';
  if (!text) throw Error('轉寫沒有返回文字。你可以重試或手動填寫。');
  return text.slice(0, 4000);
}

export function recordChatMessage(ctx, {send, dialog = ctx.dialog} = {}) {
  const {win, api} = ctx;
  if (!win.navigator.mediaDevices?.getUserMedia || !win.MediaRecorder) {
    ctx.notify('當前頁面無法錄音，請用支援麥克風的瀏覽器開啟 HTTPS 或本機地址。', {error:true});
    return null;
  }
  const saved = preferences.get(api) || {}, localSpeech = !!browserSpeech(win);
  const d = dialog('發語音', `<div class="chat-record">
    <p data-record-status role="status">錄音最長 ${RECORDING_LIMITS.seconds} 秒</p>
    <div class="actions">${btn('record', '開始錄音', 'primary')}</div>
    <div data-record-preview hidden>
      <audio controls preload="metadata" aria-label="試聽原錄音"></audio>
      ${field('轉寫文字（選填）', textArea('text', '', 'rows="3" maxlength="4000" placeholder="可先轉寫，也可以自己填寫給角色看的內容"'))}
      <div class="actions">${localSpeech ? btn('browser-transcribe', '瀏覽器轉寫', 'secondary') : ''}${btn('transcribe', localSpeech ? '服務轉寫' : '轉寫', 'secondary')}${btn('send', '傳送', 'primary')}</div>
    </div>
    <details class="chat-record-settings"><summary>轉寫服務</summary>
        ${field('轉寫介面地址', input('endpoint', saved.endpoint || '', 'url', 'placeholder="https://…/v1 或完整轉寫地址"'))}
        ${field('模型名', input('model', saved.model || '', 'text', 'placeholder="服務提供的轉寫模型"'))}
        ${field('金鑰（選填）', input('key', saved.key || '', 'password', 'autocomplete="off"'))}
        <div class="actions">${btn('models', '拉取模型', 'secondary')}</div>
        <div data-model-results hidden></div><p role="status" data-model-status></p>
        <p class="hint">點「轉寫」會把錄音發給這裡填寫的服務。連線資訊在當前頁面有效。</p>
    </details></div>`);
  const find = selector => d.body.querySelector(selector);
  const status = find('[data-record-status]'), preview = find('[data-record-preview]'), player = find('audio');
  const recordButton = find('[data-action=record]'), text = find('[data-field=text]');
  const convert = find('[data-action=transcribe]'), browser = find('[data-action=browser-transcribe]'), submit = find('[data-action=send]');
  const controller = new win.AbortController();
  let stream, recorder, timer, clip, duration, url, id, phase = 'idle';
  const value = key => find(`[data-field=${key}]`).value.trim();
  const config = () => ({endpoint:value('endpoint'), model:value('model'), key:value('key')});
  const modelStatus = find('[data-model-status]'), modelResults = find('[data-model-results]');
  for (const key of ['endpoint', 'key']) find(`[data-field=${key}]`).addEventListener('input', () => {
    modelResults.hidden = true;
    modelStatus.textContent = '';
  });
  async function withRequest(operation, timeout = 45000) {
    const request = new win.AbortController();
    const timer = win.setTimeout(() => request.abort(), timeout);
    const cancel = () => request.abort();
    controller.signal.addEventListener('abort', cancel, {once:true});
    try { return await operation(request.signal); }
    finally { win.clearTimeout(timer); controller.signal.removeEventListener('abort', cancel); }
  }
  async function pullModels(button) {
    if (button.disabled) return;
    const connection = config();
    button.disabled = true;
    modelResults.hidden = true;
    modelStatus.textContent = '正在拉取模型…';
    try {
      const models = await withRequest(signal => listSpeechModels(win.fetch.bind(win), connection, signal));
      if (!d.live || value('endpoint') !== connection.endpoint || value('key') !== connection.key) return;
      const preferred = id => /(?:whisper|transcri|sensevoice|paraformer|speech.to.text|\basr\b)/i.test(id);
      models.sort((a, b) => Number(preferred(b)) - Number(preferred(a)) || a.localeCompare(b));
      modelResults.innerHTML = field('選擇模型', select('model-list', '', [['', '選一個模型'], ...models.map(id => [id, id])]));
      modelResults.hidden = false;
      modelResults.querySelector('select').onchange = event => {
        if (event.target.value) find('[data-field=model]').value = event.target.value;
        preferences.set(api, config());
      };
      modelStatus.textContent = `已讀取 ${models.length} 個模型，請選擇支援語音轉寫的模型。`;
    } catch (error) {
      if (d.live && value('endpoint') === connection.endpoint && value('key') === connection.key) {
        modelStatus.textContent = error.name === 'AbortError' ? '拉取模型超時，請重試。' : error.message;
      }
    } finally { button.disabled = false; }
  }
  function release() {
    win.clearInterval(timer);
    stopTracks(stream);
    stream = null;
  }
  function clearPreview() {
    player.pause();
    player.removeAttribute('src');
    if (url) win.URL.revokeObjectURL(url);
    url = '';
  }
  d.onClose(() => {
    controller.abort();
    if (recorder?.state === 'recording') recorder.stop();
    release();
    clearPreview();
  });
  const stop = () => {
    if (recorder?.state !== 'recording') return;
    recordButton.disabled = true;
    win.clearInterval(timer);
    recorder.stop();
  };
  async function record() {
    if (phase === 'recording') { stop(); return; }
    const previous = clip;
    phase = 'opening';
    recordButton.disabled = true;
    status.textContent = '正在開啟麥克風…';
    try {
      const opened = await win.navigator.mediaDevices.getUserMedia({audio:true});
      if (!d.live) { stopTracks(opened); return; }
      stream = opened;
      const mimeType = types.find(type => win.MediaRecorder.isTypeSupported?.(type));
      recorder = new win.MediaRecorder(stream, mimeType ? {mimeType, audioBitsPerSecond:32000} : {audioBitsPerSecond:32000});
      const chunks = [];
      let failed = false;
      const started = Date.now();
      recorder.addEventListener('dataavailable', event => { if (event.data.size) chunks.push(event.data); });
      recorder.addEventListener('error', () => { failed = true; }, {once:true});
      recorder.addEventListener('stop', () => {
        release();
        if (!d.live) return;
        const blob = new win.Blob(chunks, {type:recorder.mimeType || chunks[0]?.type || ''});
        if (!failed && recordingFormat(blob.type) && blob.size > 0 && blob.size <= RECORDING_LIMITS.bytes) {
          clearPreview();
          clip = blob;
          id = win.crypto.randomUUID();
          duration = Math.min(RECORDING_LIMITS.seconds, Math.max(1, Math.round((Date.now() - started) / 1000)));
          url = win.URL.createObjectURL(clip);
          player.src = url;
          text.value = '';
          status.textContent = `已錄音 ${duration} 秒，可以試聽。`;
        } else status.textContent = failed ? '麥克風錄音失敗，可以重試。' : '這一段錄音為空、過大或無法播放。';
        preview.hidden = !clip;
        phase = clip ? 'ready' : 'idle';
        recordButton.disabled = false;
        recordButton.textContent = clip ? '重新錄音' : '開始錄音';
      }, {once:true});
      recorder.start();
      player.pause();
      preview.hidden = true;
      phase = 'recording';
      recordButton.textContent = '停止錄音';
      recordButton.disabled = false;
      status.textContent = '錄音中 · 0 秒';
      timer = win.setInterval(() => {
        const elapsed = Math.floor((Date.now() - started) / 1000);
        status.textContent = `錄音中 · ${Math.min(elapsed, RECORDING_LIMITS.seconds)} 秒`;
        if (elapsed >= RECORDING_LIMITS.seconds) stop();
      }, 250);
    } catch (error) {
      release();
      if (!d.live) return;
      phase = previous ? 'ready' : 'idle';
      recordButton.disabled = false;
      status.textContent = error.name === 'NotAllowedError' ? '無法使用麥克風，請檢查瀏覽器的麥克風許可權。' : '無法開始錄音，請檢查麥克風是否可用。';
    }
  }
  d.body.addEventListener('click', async event => {
    const action = event.target.closest('button')?.dataset.action;
    if (action === 'models') { await pullModels(event.target.closest('button')); return; }
    if (action === 'record' && ['idle', 'ready', 'recording'].includes(phase)) { await record(); return; }
    if (!['send', 'transcribe', 'browser-transcribe'].includes(action) || phase !== 'ready') return;
    if (action === 'transcribe' && (!find('[data-field=endpoint]').value.trim() || !find('[data-field=model]').value.trim())) {
      find('.chat-record-settings').open = true;
      status.textContent = '請先填寫語音轉寫地址和模型名。';
      return;
    }
    if (action !== 'send' && text.value.trim() && !await ctx.confirm('重新轉寫這段錄音？', '新結果會替換當前的轉寫文字。', {over:true})) return;
    if (phase !== 'ready' || !d.live) return;
    phase = 'busy';
    recordButton.disabled = convert.disabled = submit.disabled = text.readOnly = true;
    if (browser) browser.disabled = true;
    try {
      if (action === 'send') {
        await send({id, blob:clip, duration, text:text.value.trim()});
        d.close();
      } else {
        const connection = config();
        if (action === 'transcribe') preferences.set(api, connection);
        status.textContent = action === 'browser-transcribe' ? '瀏覽器正在轉寫，首次可能需要下載語言包…' : '正在轉寫…';
        try {
          text.value = await withRequest(signal => action === 'browser-transcribe'
            ? transcribeInBrowser(win, clip, signal, ctx.doc.documentElement.lang || 'zh-CN')
            : transcribeRecording(win.fetch.bind(win), connection, clip, signal), action === 'browser-transcribe' ? 180000 : undefined);
          status.textContent = '轉寫好了，可以修改後傳送。';
        } catch (error) {
          if (error.name === 'AbortError' && !controller.signal.aborted) throw Error('轉寫超時，錄音仍在，可以重試。');
          throw error;
        }
      }
    } catch (error) { if (d.live) status.textContent = error.message; }
    finally {
      phase = 'ready';
      recordButton.disabled = convert.disabled = submit.disabled = text.readOnly = false;
      if (browser) browser.disabled = false;
    }
  });
  return d;
}
