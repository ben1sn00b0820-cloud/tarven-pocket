// The services that sing a song written in 音樂 App (core/song.js). Each takes the same request, {title, style, lyrics, instrumental,
// language, seconds, model}, and gives back {blob, lyric?, words?}. Requests go through tools.fetch; a key is the user's and goes only to
// its own service. Replicate's address does not allow web pages, so it goes through the tavern's proxy; the others are asked directly.
// A service that keeps working after it answers says so with tools.onTask, so the song can be picked up after the page was reloaded.
import {chunkPlan, styleFor} from './song.js';
import {noTavernProxy} from './proxy-url.js';
import {ACE_NODES, findAceModels, aceMissing, aceWorkflow, fillSongWorkflow, describeSongWorkflow, comfyRefusal, comfyFailure} from './song-comfy.js';
import {findProblems} from './comfy-graph.js';
import {comfyProgress} from './image-engines.js';

/** Who has a key card of its own in 引擎 (ElevenLabs and MiniMax share their voice cards' keys; ComfyUI needs none). */
export const SONG_KEYS = Object.freeze(['stepfun', 'lyria', 'replicate']);
export const SING_ENGINES = Object.freeze(['stepfun', 'eleven', 'lyria', 'replicate', 'comfy', 'mini']);
export const SING_NAMES = Object.freeze({stepfun: '階躍星辰', eleven: 'ElevenLabs', lyria: 'Google Lyria', replicate: 'Replicate', comfy: 'ComfyUI（ACE-Step）', mini: 'MiniMax'});
/** What a service keeps working on can be waited for again. */
export const SING_RESUMES = Object.freeze(['stepfun', 'replicate', 'comfy']);

export const LYRIA_MODELS = Object.freeze([['lyria-3.5', 'Lyria 3.5（整首歌）'], ['lyria-3-clip-preview', 'Lyria 3 Clip（30 秒片段）']]);
/** Models on Replicate that sing given words: which of their inputs takes what, and what one costs (read from their pages, 2026-11-02). */
export const REPLICATE_MODELS = Object.freeze([
  {id: 'minimax/music-2.5', name: 'MiniMax Music 2.5', style: 'prompt', lyrics: 'lyrics', maxLyrics: 3500, price: 0.15},
  {id: 'minimax/music-1.5', name: 'MiniMax Music 1.5', style: 'prompt', lyrics: 'lyrics', maxLyrics: 600, price: 0.03},
  {id: 'lucataco/ace-step', name: 'ACE-Step', style: 'tags', lyrics: 'lyrics', duration: 'duration', price: 0.03, community: true}
]);
const STEP_FREE_UNTIL = Date.UTC(2026, 10, 8, 15, 59, 59), STEP_PREVIEW = 'stepaudio-3-music-preview', STEP_MODEL = 'stepaudio-3-music';
const POLL_LIMIT = 15 * 60 * 1000, COMFY_LIMIT = 60 * 60 * 1000;
const yuan = n => n.toFixed(n < 1 ? 2 : 1), minutes = seconds => Math.max(1, Number(seconds) || 120) / 60;

/** About what a song costs: {free, text}. Prices as the services stated them on 2026-11-02. */
export function singPrice(engine, {model = '', seconds = 120} = {}, now = Date.now()) {
  if (engine === 'comfy') return {free: true, text: '在你自己的電腦上跑，不花錢'};
  if (engine === 'stepfun') return now <= STEP_FREE_UNTIL ? {free: true, text: '限時免費到 11 月 8 日（北京時間）'} : {free: false, text: `大約 ${yuan(minutes(seconds) * 16 / 60)} 元（每小時音訊 16 元，按實際長度算）`};
  if (engine === 'eleven') return {free: false, text: `大約 ${yuan(minutes(seconds) * 0.15)} 美元（每分鐘 0.15 美元，從 ElevenLabs 賬戶扣）`};
  if (engine === 'lyria') return {free: false, text: model === 'lyria-3-clip-preview' ? '大約 0.04 美元一段（Google 按次收費）' : '大約 0.08 美元一首（Google 按次收費）'};
  if (engine === 'mini') return {free: false, text: '大約 1 元一首（MiniMax 按首收費）'};
  const known = REPLICATE_MODELS.find(m => m.id === model);
  return {free: false, text: known ? `大約 ${yuan(known.price)} 美元一首（從 Replicate 賬戶扣）` : '按這個模型在 Replicate 上的價格收費'};
}
/** Whether the length a song is asked to be reaches the service. The others make it as long as they make it: words with ElevenLabs go by its plan. */
export function singTakesLength(engine, {model = '', instrumental = false} = {}) {
  if (engine === 'comfy') return true;
  if (engine === 'lyria') return model !== 'lyria-3-clip-preview';
  if (engine === 'eleven') return instrumental;
  if (engine === 'replicate') { const known = REPLICATE_MODELS.find(m => m.id === model); return !known || !!known.duration; }
  return false;
}

const sleeper = signal => ms => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(signal.reason || new DOMException('Aborted', 'AbortError')); return; }
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason || new DOMException('Aborted', 'AbortError')); }, {once: true});
});
const decodeBase64 = (data, type) => {
  const bin = atob(String(data).replace(/^data:[^,]*,/, '')), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], {type});
};
const decodeHex = (data, type) => {
  const hex = String(data), bytes = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return new Blob([bytes], {type});
};
/** The body of an answer as text and, when it is JSON, as data. */
async function bodyOf(response) {
  const text = await response.text().catch(() => '');
  try { return {text, json: JSON.parse(text)}; } catch { return {text, json: null}; }
}
const said = (text, max = 200) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const unreachable = (name, error) => error?.name === 'AbortError' ? error : Object.assign(Error(`連不上${name}：檢查網路，再試一次`), {network: true});
async function asking(name, send) {
  try { return await send(); } catch (error) { throw unreachable(name, error); }
}
/** Goes on asking how a job stands until it is over (at once first: going back to a job, it may be done); a moment's trouble on the way (too many questions, the network, a busy service) does not end it. */
async function polling({name, limit = POLL_LIMIT, every, wait, ask}) {
  const start = Date.now();
  let lost = 0;
  for (;; await wait(every)) {
    if (Date.now() - start > limit) throw Error(`${name}做得太久了，沒等到結果：可以過一會兒再試一次`);
    let answer;
    try { answer = await ask(); lost = 0; }
    catch (error) {
      if (error?.name === 'AbortError' || !error?.again) { if (!error?.network) throw error; }
      if (++lost > 12) throw error;
      continue;
    }
    if (answer !== undefined) return answer;
  }
}
const again = message => Object.assign(Error(message), {again: true});

// ---------- 階躍星辰 ----------
const STEP_BASE = 'https://api.stepfun.com/v1/audio/music';
function stepFailure(status, json, text) {
  const type = json?.error?.type || '', message = said(json?.error?.message || text);
  if (status === 401) return Error('階躍星辰拒絕了金鑰：回「引擎 → 階躍星辰」重新填一次');
  if (status === 402 || /credit/i.test(type)) return Error('階躍星辰賬戶的額度不夠：去它的開放平臺看看餘額');
  if (status === 451) return Error('這首歌的內容沒過階躍星辰的稽核：改改歌詞或風格再試');
  if (status === 429) return again('階躍星辰現在太忙（請求太多），稍後再試');
  if (status === 503) return again('階躍星辰現在太忙，稍後再試');
  return Error(`階躍星辰沒有接這首歌（${status}）${message ? '：' + message : ''}`);
}
async function stepfun({style, lyrics, instrumental, language}, {fetch, key, onTask, wait, task, now}) {
  const headers = {Authorization: 'Bearer ' + key, 'Content-Type': 'application/json; charset=utf-8'};
  let id = task;
  if (!id) {
    // The preview model goes when the free time ends and the priced one comes: whichever this account has.
    const models = now() <= STEP_FREE_UNTIL ? [STEP_PREVIEW, STEP_MODEL] : [STEP_MODEL, STEP_PREVIEW];
    const body = model => JSON.stringify({task: 'text_to_music', model_id: model, caption: styleFor({style, language, instrumental}) || 'pop', ...(instrumental ? {instrumental: true} : {lyrics}), response_format: 'mp3'});
    for (let i = 0; !id; i++) {
      const response = await asking('階躍星辰', () => fetch(STEP_BASE + '/submit', {method: 'POST', headers, body: body(models[i])})), {json, text} = await bodyOf(response);
      if (response.ok && json?.task_id) { id = json.task_id; onTask(id, models[i]); break; }
      if (response.status === 404 && json?.error?.type === 'model_invalid' && i + 1 < models.length) continue;
      if (response.ok) throw Error('階躍星辰沒有給任務號：' + said(text));
      if (response.status === 404) throw Error('階躍星辰說這個賬號沒有音樂模型的許可權：去它的開放平臺看看');
      const failure = stepFailure(response.status, json, text);
      throw failure.again ? Error(failure.message) : failure;
    }
  }
  return polling({name: '階躍星辰', every: 5000, wait, ask: async () => {
    const response = await asking('階躍星辰', () => fetch(STEP_BASE + '/query', {method: 'POST', headers, body: JSON.stringify({task_id: id})})), {json, text} = await bodyOf(response);
    if (response.status === 404) throw Error('階躍星辰那邊已經沒有這個任務了（過了保留期）：再做一次');
    if (!response.ok) throw stepFailure(response.status, json, text);
    if (json?.status === 'SUCCESS') { if (!json.audio) throw Error('階躍星辰說做好了，但沒有給音訊'); return {blob: decodeBase64(json.audio, 'audio/mpeg'), words: json.rewritten_lyrics || ''}; }
    if (json?.status === 'FAILED') {
      const stage = json.error?.stage;
      throw Error(stage === 'censor' ? '這首歌的內容沒過階躍星辰的稽核：改改歌詞或風格再試' : stage === 'internal' ? '階躍星辰那邊出錯了：稍後再試一次' : '階躍星辰沒做成：' + said(json.error?.message || stage));
    }
    return undefined;
  }});
}

// ---------- ElevenLabs ----------
async function eleven({style, lyrics, instrumental, language, seconds}, {fetch, key}) {
  const headers = {'xi-api-key': key, 'Content-Type': 'application/json'};
  const plan = instrumental ? null : chunkPlan({lyrics, style: styleFor({style, language})});
  const body = plan
    ? {composition_plan: {chunks: plan.chunks}, model_id: 'music_v2_5'}
    : {prompt: styleFor({style, instrumental: true}), music_length_ms: Math.round(Math.min(300, Math.max(3, Number(seconds) || 120)) * 1000), force_instrumental: true, model_id: 'music_v2_5'};
  const response = await asking('ElevenLabs', () => fetch('https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128', {method: 'POST', headers, body: JSON.stringify(body)}));
  if (!response.ok) {
    const {json, text} = await bodyOf(response), detail = json?.detail, status = typeof detail === 'object' && !Array.isArray(detail) ? detail.status || '' : '', message = typeof detail === 'string' ? detail : detail?.message || (Array.isArray(detail) ? detail[0]?.msg : '') || text;
    if (response.status === 401 && /permission/i.test(status + message)) throw Error('這個 ElevenLabs 金鑰沒有寫歌的許可權：在它的 API Keys 頁面給這個金鑰開啟 Music Generation');
    if (response.status === 401) throw Error('ElevenLabs 拒絕了金鑰：回「引擎 → ElevenLabs」看看');
    if (/bad_prompt|bad_composition_plan|copyright/i.test(status + message)) throw Error('ElevenLabs 不接受這首歌的內容（不能提真實歌手、歌名，也不能用已有的歌詞）：' + said(message));
    if (response.status === 403 || /paid|plan/i.test(status)) throw Error('ElevenLabs 只給付費套餐開放寫歌的介面：' + said(message));
    if (response.status === 429) throw Error('ElevenLabs 現在太忙，或者這個月的額度用完了：稍後再試');
    throw Error(`ElevenLabs 沒有接這首歌（${response.status}）${message ? '：' + said(message) : ''}`);
  }
  return {blob: await response.blob(), lyric: plan?.lyric || ''};
}

// ---------- Google Lyria ----------
/** The audio and the words of an interaction: its steps hold blocks of content. */
function lyriaBlocks(data) {
  const blocks = [];
  for (const step of Array.isArray(data?.steps) ? data.steps : []) if (step?.type === 'model_output') blocks.push(...(Array.isArray(step.content) ? step.content : []));
  return blocks;
}
async function lyria({style, lyrics, instrumental, language, seconds, model, url}, {fetch, key}) {
  const base = String(url || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '').replace(/\/v1beta$/, '');
  const clipOnly = model === 'lyria-3-clip-preview', length = !clipOnly && seconds ? `Make it about ${Math.round(seconds / 60 * 2) / 2} minutes long.` : '';
  const input = [styleFor({style, language, instrumental}), length, instrumental ? 'Instrumental only, no vocals.' : `Lyrics:\n${lyrics}`].filter(Boolean).join('\n\n');
  const response = await asking('Google', () => fetch(base + '/v1beta/interactions', {method: 'POST', headers: {'Content-Type': 'application/json', 'x-goog-api-key': key}, body: JSON.stringify({model: model || 'lyria-3.5', input})}));
  const {json, text} = await bodyOf(response), message = said(json?.error?.message || text);
  if (!response.ok) {
    if (/location|region|country/i.test(message)) throw Error('Google 不支援你所在的地區（中國大陸和香港不在支援範圍）：可以在「引擎 → Google Lyria」填一箇中轉地址');
    if (response.status === 401 || response.status === 403 || /api key/i.test(message)) throw Error('Google 拒絕了金鑰：回「引擎 → Google Lyria」看看，這個模型要開了付費的金鑰才能用');
    if (response.status === 429) throw Error('Google 說請求太多，或者額度用完了：稍後再試');
    throw Error(`Google 沒有接這首歌（${response.status}）${message ? '：' + message : ''}`);
  }
  const blocks = lyriaBlocks(json), audio = blocks.find(b => b?.type === 'audio' && b.data);
  if (!audio) throw Error('Google 沒有給音訊，可能是內容沒過它的安全檢查（不能要求某個歌手的聲音，也不能用已有的歌詞）' + (blocks.length ? '' : '：' + said(text, 120)));
  return {blob: decodeBase64(audio.data, audio.mime_type || 'audio/mpeg')};
}

// ---------- Replicate ----------
const replicateAddress = path => '/proxy/' + encodeURIComponent('https://api.replicate.com/v1' + path);
function replicateFailure(status, json, text, login = '') {
  const message = said(json?.detail || json?.title || text);
  if (status === 401 && /basic/i.test(login)) return Error('這個酒館開了密碼登入（basicAuth），經過轉發時 Replicate 的金鑰和酒館的登入用的是同一個位置，衝突了：換一家來唱，或者關掉酒館的 basicAuth');
  if (noTavernProxy(text)) return Error('Replicate 不讓網頁直接訪問，要經過酒館轉發，這個酒館沒有轉發功能（TauriTavern 這類 App 酒館現在沒有）：換一家來唱');
  if (status === 403 && /CORS proxy is disabled/i.test(text)) return Error('Replicate 不讓網頁直接訪問，要經過酒館轉發：在酒館的 config.yaml 裡把 enableCorsProxy 改成 true，重啟酒館');
  if (status === 401 || status === 403 || /authentication token|unauthenticated/i.test(message)) return Error('Replicate 拒絕了金鑰：回「引擎 → Replicate」看看');
  if (status === 402) return Error('Replicate 賬戶的餘額不夠：去它的賬單頁面看看');
  if (status === 404) return Object.assign(Error('Replicate 上沒有這個模型：回「引擎 → Replicate」換一個'), {noModel: true});
  if (status === 429) return again('Replicate 現在太忙（請求太多），稍後再試');
  return Error(`Replicate 沒有接這首歌（${status}）${message ? '：' + message : ''}`);
}
/** Which of a model's inputs takes what, from what the model says it takes. */
export function replicateFields(properties) {
  const names = Object.keys(properties || {}), find = re => names.find(n => re.test(n));
  return {lyrics: find(/^lyrics?$/i), style: find(/^(prompt|tags|style|caption|description)$/i), duration: find(/^(duration|seconds)$/i)};
}
async function replicate({style, lyrics, instrumental, language, seconds, model}, {fetch, key, onTask, wait, task}) {
  const headers = {Authorization: 'Bearer ' + key, 'Content-Type': 'application/json'};
  const read = async response => {
    const {json, text} = await bodyOf(response);
    if (!response.ok || noTavernProxy(text)) throw replicateFailure(response.status, json, text, response.headers?.get?.('www-authenticate') || '');
    return json;
  };
  const start = async () => {
    const id = String(model || REPLICATE_MODELS[0].id).trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(id)) throw Error('Replicate 的模型要寫成「作者/模型名」，比如 minimax/music-2.5');
    const listed = REPLICATE_MODELS.find(m => m.id === id);
    let info = null;
    const about = async () => info ??= await read(await asking('酒館轉發', () => fetch(replicateAddress('/models/' + id), {headers})));
    let fields = listed;
    if (!fields) {
      fields = replicateFields((await about())?.latest_version?.openapi_schema?.components?.schemas?.Input?.properties);
      if (!fields.style && !fields.lyrics) throw Error(`看不懂「${id}」要什麼參數：選列表裡的模型`);
    }
    if (fields.maxLyrics && lyrics.length > fields.maxLyrics) throw Error(`這個模型的歌詞最多 ${fields.maxLyrics} 字，現在有 ${lyrics.length} 字：改短一點，或者換一個模型`);
    const input = {};
    if (fields.style) input[fields.style] = styleFor({style, language, instrumental});
    if (fields.lyrics) input[fields.lyrics] = instrumental ? '[Instrumental]' : lyrics;
    else if (fields.style && !instrumental) input[fields.style] += `\n\nLyrics:\n${lyrics}`;
    if (fields.duration && seconds) input[fields.duration] = Number(seconds);
    const post = async (path, body) => read(await asking('酒館轉發', () => fetch(replicateAddress(path), {method: 'POST', headers, body: JSON.stringify(body)})));
    // An official model is run by its name; any other answers that with 404 and is run by a version of it, which its description tells.
    if (!listed?.community) {
      try { return await post(`/models/${id}/predictions`, {input}); }
      catch (error) { if (!error.noModel) throw error; }
    }
    const version = (await about())?.latest_version?.id;
    if (!version) throw Error(`Replicate 上的「${id}」沒有能執行的版本：回「引擎 → Replicate」換一個`);
    return post('/predictions', {version, input});
  };
  let prediction = task ? {id: task, status: 'starting'} : await start();
  if (!task) { if (!prediction?.id) throw Error('Replicate 沒有給任務號'); onTask(prediction.id); }
  const over = p => {
    if (p?.status === 'failed') throw Error('Replicate 沒做成：' + said(p.error, 300));
    if (p?.status === 'canceled') throw Error('這次在 Replicate 上被取消了');
    return p?.status === 'succeeded';
  };
  if (!over(prediction)) prediction = await polling({name: 'Replicate', every: 4000, wait, ask: async () => {
    const now = await read(await asking('酒館轉發', () => fetch(replicateAddress('/predictions/' + prediction.id), {headers})));
    return over(now) ? now : undefined;
  }});
  const found = [prediction.output].flat(9).find(x => typeof x === 'string' && /^(https?:|data:)/i.test(x));
  if (!found) throw Error('Replicate 說做好了，但沒有給音訊');
  // The file allows web pages; should it want the key, it is asked for through the tavern.
  if (found.startsWith('data:')) return {blob: decodeBase64(found, found.slice(5).split(/[;,]/)[0] || 'audio/mpeg')};
  let file = await fetch(found).catch(() => null);
  if (!file?.ok) file = await asking('酒館轉發', () => fetch('/proxy/' + encodeURIComponent(found), {headers: {Authorization: headers.Authorization}}));
  if (!file.ok) throw Error(`拿不到 Replicate 做好的音訊（${file.status}）：這個檔案一小時後就沒了，再做一次`);
  return {blob: await file.blob()};
}

// ---------- MiniMax ----------
async function mini({style, lyrics, instrumental, language, url}, {fetch, key}) {
  const response = await asking('MiniMax', () => fetch(url + '/v1/music_generation', {method: 'POST', headers: {Authorization: 'Bearer ' + key, 'Content-Type': 'application/json'},
    body: JSON.stringify({model: 'music-3.0', prompt: styleFor({style, language, instrumental}), ...(instrumental ? {is_instrumental: true} : {lyrics}), output_format: 'hex', audio_setting: {sample_rate: 44100, bitrate: 256000, format: 'mp3'}})}));
  const {json, text} = await bodyOf(response), code = json?.base_resp?.status_code, message = said(json?.base_resp?.status_msg || text);
  if (code === 1004 || code === 2049 || response.status === 401) throw Error('MiniMax 拒絕了金鑰：回「引擎 → MiniMax」看看');
  if (code === 1008) throw Error('MiniMax 賬戶的餘額不夠');
  if (code === 1026) throw Error('這首歌的內容沒過 MiniMax 的稽核：改改歌詞或風格再試');
  if (code === 1002) throw Error('MiniMax 現在太忙（請求太多），稍後再試');
  if (!response.ok || code) throw Error(`MiniMax 沒有接這首歌${message ? '：' + message : ''}。它的音樂介面從 2026 年 8 月 20 日起不再給新使用者開放，以前沒有付費用過的賬號用不了，可以換一家，或者用 Replicate 上的 MiniMax`);
  if (!json?.data?.audio) throw Error('MiniMax 沒有給音訊');
  return {blob: decodeHex(json.data.audio, 'audio/mpeg')};
}

// ---------- ComfyUI ----------
const AUDIO_TYPES = {mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac'};
const comfyBase = url => String(url || '').trim().replace(/\/+$/, '');
/** Why ComfyUI cannot be reached, from what each way answered. A song has to be read back, which the tavern's picture route cannot do. */
function comfyUnreachable(base, reasons) {
  const here = /^https?:\/\/(127\.|localhost|\[::1\])/i.test(base);
  if (reasons.has('down')) return `酒館連不上 ComfyUI（${base}）：` + (here ? '確認 ComfyUI 開著。127.0.0.1 指酒館所在的裝置，ComfyUI 在別的電腦上時，要填那臺電腦的區域網地址（如 192.168.x.x），啟動時加 --listen' : '確認 ComfyUI 開著、啟動時加了 --listen、防火牆放行了這個埠');
  if (reasons.has('noProxy')) return `讀不到 ComfyUI（${base}）：這個酒館沒有轉發功能（TauriTavern 這類 App 酒館現在沒有），要讓 ComfyUI 啟動時加 --enable-cors-header，地址填這臺裝置能開啟的（手機上不能寫 127.0.0.1）`;
  if (reasons.has('proxyOff')) return `讀不到 ComfyUI（${base}）：寫歌要把做好的音訊讀回來，繪圖走的通道帶不了。兩個辦法選一個：酒館 config.yaml 裡把 enableCorsProxy 改成 true，重啟酒館；或者 ComfyUI 啟動時加 --enable-cors-header`;
  return `連不上 ComfyUI（${base}）：確認它開著、地址對；手機上不能寫 127.0.0.1，要填電腦的區域網地址`;
}
/** ComfyUI, asked the way chosen, else the other way; the first answer settles the way for the rest of the song. */
function comfyLink(fetch, base, transport) {
  let way = transport === 'direct' ? 'direct' : 'tavern', settled = false;
  const address = (w, path) => w === 'direct' ? base + path : '/proxy/' + encodeURIComponent(base + path);
  const cannot = why => Object.assign(Error(why), {cannot: why});
  const once = async (w, path, init = {}) => {
    let response;
    try { response = await fetch(address(w, path), {...(w === 'direct' ? {credentials: 'omit'} : {}), ...init}); }
    catch (error) { if (error?.name === 'AbortError') throw error; throw cannot(w === 'direct' ? 'blocked' : 'tavern'); }
    const {json, text} = await bodyOf(response);
    if (w !== 'direct' && noTavernProxy(text)) throw cannot('noProxy');
    if (w !== 'direct' && response.status === 403 && /CORS proxy is disabled/i.test(text)) throw cannot('proxyOff');
    // The tavern's proxy says only this when nothing answered at that address.
    if (w !== 'direct' && response.status === 500 && !json) throw cannot('down');
    return {response, json, text};
  };
  return {
    way: () => way,
    async ask(path, init) {
      if (settled) { try { return await once(way, path, init); } catch (error) { if (error?.cannot) throw Object.assign(Error(`連不上 ComfyUI（${base}）：確認它還開著`), {network: true}); throw error; } }
      try { const answer = await once(way, path, init); settled = true; return answer; }
      catch (first) {
        if (!first?.cannot) throw first;
        const other = way === 'direct' ? 'tavern' : 'direct';
        try { const answer = await once(other, path, init); way = other; settled = true; return answer; }
        catch (second) { if (!second?.cannot) throw second; throw Error(comfyUnreachable(base, new Set([first.cannot, second.cannot]))); }
      }
    },
    file: path => asking('ComfyUI', () => fetch(address(way, path), way === 'direct' ? {credentials: 'omit'} : {}))
  };
}
/** What this ComfyUI says of some node types: {type: spec}; those it does not have are left out. */
async function comfySpecsOf(link, types) {
  const out = {}, read = async type => { const {json} = await link.ask('/object_info/' + encodeURIComponent(type)); if (json?.[type]) out[type] = json[type]; return json; };
  // The first answer settles the way: the others go at once, the same way.
  const first = await read(types[0]);
  if (!first || typeof first !== 'object') throw Error('這個地址回的不是 ComfyUI：看看地址對不對');
  await Promise.all(types.slice(1).map(read));
  return out;
}
const nodesOf = specs => (specs['TextEncodeAceStepAudio1.5'] || specs.TextEncodeAceStepAudio ? '' : '這個 ComfyUI 版本太舊，沒有 ACE-Step 的節點：更新 ComfyUI');
/**
 * What ComfyUI singing would use here, without singing: {way, models, problem, names, own, problems}. own, problems: with a workflow of one's own,
 * which boxes it takes and what ComfyUI does not have of it.
 */
export async function checkSongComfy({fetch, url, transport = 'tavern', workflow = '', map = {}}) {
  const base = comfyBase(url);
  if (!base) throw Error('先填上 ComfyUI 的地址');
  const link = comfyLink(fetch, base, transport), specs = await comfySpecsOf(link, ACE_NODES);
  if (workflow) {
    const own = describeSongWorkflow(workflow, map), graph = JSON.parse(workflow), types = [...new Set(Object.values(graph).map(n => n?.class_type).filter(Boolean))];
    const needed = await comfySpecsOf(link, types);
    return {way: link.way(), own, problems: findProblems(workflow, needed)};
  }
  const models = findAceModels(specs);
  return {way: link.way(), models, problem: nodesOf(specs) || (models.kind ? '' : aceMissing(models))};
}
/** Stops a song on ComfyUI, as far as it can be stopped: what is running, what is waiting. */
export async function stopComfySong({fetch, url, transport = 'tavern', task}) {
  const base = comfyBase(url);
  if (!base || !task) return;
  const link = comfyLink(fetch, base, transport), post = (path, body) => link.ask(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}).catch(() => {});
  await post('/interrupt', {prompt_id: task});
  await post('/queue', {delete: [task]});
}
async function comfy({style, lyrics, instrumental, language, seconds, url, transport, workflow, map}, {fetch, wait, task, onTask, onStep}) {
  const base = comfyBase(url);
  if (!base) throw Error('先在「ComfyUI 設定」裡填上地址');
  const link = comfyLink(fetch, base, transport);
  let id = task;
  if (!id) {
    const seed = Math.floor(Math.random() * 2 ** 32), song = {style, lyrics, instrumental, language, seconds, seed};
    let prompt;
    if (workflow) prompt = fillSongWorkflow(workflow, song, map);
    else {
      const specs = await comfySpecsOf(link, ACE_NODES), models = findAceModels(specs);
      if (!models.kind) throw Error(aceMissing(models));
      if (nodesOf(specs)) throw Error(nodesOf(specs));
      prompt = aceWorkflow({models, specs, ...song});
    }
    const made = await link.ask('/prompt', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({prompt})});
    if (!made.response.ok || !made.json?.prompt_id) throw Error(comfyRefusal(made.json, !!workflow));
    id = made.json.prompt_id;
    onTask(id, '');
  }
  const stopSteps = onStep ? comfyProgress({url: base, onStep}) : () => {};
  let output;
  try {
    output = await polling({name: 'ComfyUI', every: 3000, limit: COMFY_LIMIT, wait, ask: async () => {
      const {response, json} = await link.ask('/history/' + encodeURIComponent(id));
      if (!response.ok) throw again(`ComfyUI 暫時沒回答（${response.status}）`);
      const job = json?.[id];
      if (!job) return undefined;
      if (job.status?.status_str === 'error') throw Error(comfyFailure(job));
      const file = Object.values(job.outputs || {}).flatMap(o => Object.values(o || {}).flat()).find(x => typeof x?.filename === 'string' && /\.(mp3|flac|wav|ogg|opus|m4a|aac)$/i.test(x.filename));
      if (file) return file;
      if (job.status?.completed) throw Error('ComfyUI 做完了，但沒有音訊：工作流要有儲存音訊的節點');
      return undefined;
    }});
  } finally { stopSteps(); }
  const file = await link.file(`/view?filename=${encodeURIComponent(output.filename)}&subfolder=${encodeURIComponent(output.subfolder || '')}&type=${encodeURIComponent(output.type || 'output')}`);
  if (!file.ok) throw Error(`拿不到 ComfyUI 做好的音訊（${file.status}）`);
  const blob = await file.blob(), type = AUDIO_TYPES[/\.(\w+)$/.exec(output.filename)?.[1].toLowerCase()];
  return {blob: type && blob.type !== type ? new Blob([blob], {type}) : blob};
}

const RUNNERS = {stepfun, eleven, lyria, replicate, mini, comfy};
/**
 * Sings a song. tools: {fetch, key, signal, onTask(task, model), onStep(done, of), task: a job to go back to, wait, now}. An answer of the service that comes
 * as a file with no type of its own is taken as MP3.
 */
export async function singSong(engine, request, {fetch, key = '', signal, onTask = () => {}, onStep = null, task = '', wait = sleeper(signal), now = Date.now} = {}) {
  const run = RUNNERS[engine];
  if (!run) throw Error('這一家還不能寫歌');
  const send = (url, init = {}) => { signal?.throwIfAborted?.(); return fetch(url, {...init, ...(signal ? {signal} : {})}); };
  const result = await run({...request, lyrics: String(request.lyrics ?? '')}, {fetch: send, key, onTask, onStep, wait, task, now});
  const blob = result.blob;
  if (!blob?.size) throw Error(`${SING_NAMES[engine].replace(/（.*/, '')}給回來的音訊是空的（0 位元組）：再做一次試試`);
  return {...result, blob: !blob.type || blob.type === 'application/octet-stream' || blob.type === 'binary/octet-stream' ? new Blob([blob], {type: 'audio/mpeg'}) : blob};
}
