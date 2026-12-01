// 助手 settings and local conversations. Story/model context belongs only to the host's current request;
// none of it is part of these settings or documents.
import {promptText} from './prompt-rules.js';
import {DEFAULT_FORMAT, isPlaceholderRole} from './protocol.js';
import {languageName} from './languages.js';
import {normalizeMemory} from './memory.js';

// reply: what one answer of the assistant may hold (a whole widget's code can be long); what the user writes stays at text.
export const ASSISTANT_LIMITS = Object.freeze({messages: 500, text: 100_000, reply: 500_000, entries: 50, entryText: 20_000, title: 80, presets: 100, tavernEntries: 500, variants: 20, attachments: 8, fileBytes: 10 * 1024 * 1024, totalBytes: 20 * 1024 * 1024});
/** Why a reply is not whole: the model's length limit (length), 停止 (stopped), an error on the way (error), or longer
 *  than a reply may be kept (limit, the rest was not kept). 接著寫 goes on from there. */
export const ASSISTANT_CUTS = Object.freeze(['length', 'stopped', 'error', 'limit']);
/** The first max characters, never half of a character written with two code units. */
export function assistantClip(value, max = ASSISTANT_LIMITS.reply) {
  const text = String(value || '');
  if (text.length <= max) return text;
  const end = /[\uD800-\uDBFF]/.test(text[max - 1]) ? max - 1 : max;
  return text.slice(0, end);
}
/** 接著寫: the reply and what was written after it, as one. A code block the model opens again, or the end of the reply
 *  written once more at the start, are left out. */
export function assistantJoin(before, after) {
  const head = String(before || '');
  let tail = String(after || '');
  if ((head.match(/```/g)?.length || 0) % 2) tail = tail.replace(/^\s*```[^\n`]*\n/, '');
  for (let n = Math.min(400, head.length, tail.length); n >= 8; n--) if (head.endsWith(tail.slice(0, n))) { tail = tail.slice(n); break; }
  return head + tail;
}
/** A conversation's own title until it has a better one: the first thing the user wrote. */
export function assistantFirstTitle(message) {
  return String(message?.text || message?.attachments?.[0]?.name || '新對話').replace(/\s+/g, ' ').trim().slice(0, ASSISTANT_LIMITS.title) || '新對話';
}
/** The title the model wrote for a conversation: one short line, no quotes, label or full stop; '' when there is none. */
export function assistantTitleText(raw) {
  let line = assistantThoughts(raw).text.split('\n').map(s => s.trim()).find(Boolean) || '';
  line = line.replace(/^(?:標題|題目|會話標題|title)\s*[:：]\s*/i, '').replace(/^[「『“"'《【\[(（*#\s]+/, '').replace(/[」』”"'》】\])）*\s。．.！!？?，,、；;：:]+$/, '').trim();
  return [...line].slice(0, 30).join('').trim();
}
const presetId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id) && !['__proto__','constructor','prototype'].includes(id);
export const ASSISTANT_IMAGE_SLOT = '[[assistant-image]]';
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const safeKey = key => !['__proto__', 'prototype', 'constructor'].includes(key);
const text = (value, max, fallback = '') => typeof value === 'string' ? value.slice(0, max) : fallback;
const entry = (id, title, value) => ({id, title, text: value, enabled: true});

export function defaultAssistant() {
  return {source: 'builtin', activePreset: 'companion', stream: true, visuals: true, readContext: false, history: 30, memory: {...normalizeMemory(), story: false, storyKeys: []}, tavernPreset: '', tavernEntries: {}, presets: [
    {id: 'companion', name: '助手', entries: [
      entry('identity', '助手身份', '你是使用者的聊天助手，可以陪使用者閒聊、一起討論想法，回答問題並提出具體建議。用自然、親切的中文交流，按話題決定回覆長短。'),
      entry('drawing', '生圖協作', '和使用者一起討論畫面、構圖、風格與提示詞。只討論能力或方案時先回答，不直接生成。使用者明確要求畫圖或確認方案後，可以在回覆中插入圖片，並用自然的文字承接前後內容；不要只回復圖片已生成。根據已生成圖片的提示詞繼續討論，不假裝看到了沒有提供給你的圖片畫素。'),
      entry('reference', '參考劇情', '使用者可能提供正在創作的正文作為參考。討論正文時區分已有內容與你的推測，指出依據；缺少上下文時坦誠說明，不假裝知道。只在使用者要求續寫或扮演時這樣做。'),
      entry('format', '語音樣例格式', '只有使用者要求生成語音臺詞或試聽樣例時，才使用以下規則；平時自然聊天即可。每句完整使用當前格式：{{語音格式}}。填寫實際角色名、情緒、完整譯文和完整原文，不保留佔位符。譯文與原文表達同一句話，不概括、不漏譯。旁白不加語音標籤。'),
      entry('speakers', '語音樣例角色', '僅供使用者要求語音樣例時參考。可試聽的已配置角色：\n{{角色列表}}\n預設語言：{{語言}}。使用列表裡的實際角色名，並遵守各角色的語言。沒有配置角色時，先請使用者在「角色」中配置音色，不虛構一個可試聽角色。'),
    ]},
  ]};
}

/** Restores old/partial settings without retaining arbitrary fields, model context, or credentials. */
export function normalizeAssistant(value) {
  const base = defaultAssistant();
  if (!record(value)) return base;
  const saved = Array.isArray(value.presets) ? value.presets : [];
  const candidates = [base.presets[0], ...saved.filter(p => record(p) && presetId(p.id) && p.id !== 'companion')].slice(0, ASSISTANT_LIMITS.presets);
  const presetSeen = new Set();
  const presets = candidates.filter(p => !presetSeen.has(p.id) && presetSeen.add(p.id)).map(preset => {
    const own = saved.find(p => record(p) && p.id === preset.id);
    if (!own) return preset;
    const seen = new Set();
    const entries = Array.isArray(own.entries) ? own.entries.slice(0, ASSISTANT_LIMITS.entries).filter(record).map((item, i) => ({
      id: text(item.id, 100).trim() || `entry-${i}`, title: text(item.title, 100, '規則'),
      text: text(item.text, ASSISTANT_LIMITS.entryText), enabled: item.enabled !== false,
    })).filter(item => !seen.has(item.id) && seen.add(item.id)) : preset.entries || [];
    return {id: preset.id, name: text(own.name, 80).trim() || preset.name || '助手預設', entries};
  });
  const tavernEntries = Object.fromEntries(Object.entries(record(value.tavernEntries) ? value.tavernEntries : {}).filter(([name, entries]) => safeKey(name) && name.length <= 200 && record(entries)).slice(0, ASSISTANT_LIMITS.presets).map(([name, entries]) => [name,
    Object.fromEntries(Object.entries(entries).filter(([id, enabled]) => safeKey(id) && id.length <= 200 && typeof enabled === 'boolean').slice(0, ASSISTANT_LIMITS.tavernEntries)),
  ]));
  return {source: value.source === 'tavern' ? 'tavern' : 'builtin', activePreset: presets.some(p => p.id === value.activePreset) ? value.activePreset : base.activePreset,
    presets, tavernPreset: text(value.tavernPreset, 200), tavernEntries, stream: value.stream !== false, visuals: value.visuals !== false, readContext: value.readContext === true,
    history: Number.isFinite(Number(value.history)) ? Math.max(2, Math.min(500, Math.round(Number(value.history)))) : base.history,
    memory: {...normalizeMemory(value.memory), story: false, storyKeys: []}};
}

/** User edits are validated before normalizing so invalid/oversized edits are never silently lost. */
export function validateAssistantPatch(patch) {
  if (!record(patch)) throw Error('助手設定格式無效');
  const allowed = ['source', 'activePreset', 'presets', 'tavernPreset', 'tavernEntries', 'readContext', 'stream', 'visuals', 'history', 'memory'];
  if (Object.keys(patch).some(key => !allowed.includes(key))) throw Error('助手設定包含不支援的欄位');
  if ('source' in patch && !['builtin', 'tavern'].includes(patch.source)) throw Error('請選擇助手預設來源');
  if ('activePreset' in patch && !presetId(patch.activePreset)) throw Error('請選擇有效的助手預設');
  if ('stream' in patch && typeof patch.stream !== 'boolean') throw Error('流式顯示開關無效');
  if ('visuals' in patch && typeof patch.visuals !== 'boolean') throw Error('智慧介面開關無效');
  if ('readContext' in patch && typeof patch.readContext !== 'boolean') throw Error('讀取上下文開關無效');
  if ('history' in patch && (!Number.isInteger(patch.history) || patch.history < 2 || patch.history > 500)) throw Error('助手最近訊息數請填寫 2–500');
  if ('memory' in patch && !record(patch.memory)) throw Error('助手記憶設定格式無效');
  if ('tavernPreset' in patch && (typeof patch.tavernPreset !== 'string' || patch.tavernPreset.length > 200)) throw Error('酒館預設名稱無效');
  if ('presets' in patch) {
    if (!Array.isArray(patch.presets) || patch.presets.length + (patch.presets.some(p => p?.id === 'companion') ? 0 : 1) > ASSISTANT_LIMITS.presets) throw Error('助手預設列表無效');
    const seen = new Set();
    for (const preset of patch.presets) {
      if (!record(preset) || !presetId(preset.id) || seen.has(preset.id)) throw Error('助手預設 ID 無效或重複');
      seen.add(preset.id);
      if (typeof preset.name !== 'string' || !preset.name.trim() || preset.name.length > 80) throw Error('助手預設名稱無效');
      if (!Array.isArray(preset.entries) || preset.entries.length > ASSISTANT_LIMITS.entries) throw Error('助手預設條目過多或格式無效');
      const ids = new Set();
      for (const item of preset.entries) {
        if (!record(item) || typeof item.id !== 'string' || !item.id.trim() || item.id.length > 100 || ids.has(item.id)) throw Error('助手條目 ID 無效或重複');
        ids.add(item.id);
        if (typeof item.title !== 'string' || item.title.length > 100 || typeof item.text !== 'string' || item.text.length > ASSISTANT_LIMITS.entryText || typeof item.enabled !== 'boolean') throw Error('助手條目格式無效或內容過長');
      }
    }
  }
  if ('tavernEntries' in patch) {
    if (!record(patch.tavernEntries) || Object.keys(patch.tavernEntries).length > ASSISTANT_LIMITS.presets) throw Error('酒館預設開關列表無效');
    for (const [name, entries] of Object.entries(patch.tavernEntries)) {
      if (!safeKey(name) || name.length > 200 || !record(entries) || Object.keys(entries).length > ASSISTANT_LIMITS.tavernEntries) throw Error('酒館預設開關列表無效');
      if (Object.entries(entries).some(([id, enabled]) => !safeKey(id) || id.length > 200 || typeof enabled !== 'boolean')) throw Error('酒館預設條目開關無效');
    }
  }
}

/** One ordinary assistant; optional voice instructions apply only when the user asks for a voice sample. */
export function buildAssistantPrompt(settings, {voiceRules = ''} = {}) {
  const assistant = normalizeAssistant(settings?.assistant);
  if (assistant.source !== 'builtin') return '';
  const preset = assistant.presets.find(p => p.id === assistant.activePreset);
  const language = languageName(settings?.general?.defaultLanguage);
  const format = settings?.presets?.find(p => p.id === settings.activePreset)?.format || DEFAULT_FORMAT;
  const routes = (settings?.routes || []).filter(route => typeof route?.name === 'string' && route.name.trim() && !isPlaceholderRole(route.name) &&
    (route.voice || (route.engine === 'fish' && settings?.connections?.fish?.params?.references?.length)));
  const values = {'語音格式': format, '角色列表': routes.map(route => `- ${route.name}（${languageName(route.language || settings?.general?.defaultLanguage)}）`).join('\n') || '（尚未配置可試聽的角色）', '語言': language};
  const prompt = preset.entries.filter(item => item.enabled && item.text.trim()).map(item => item.text.replace(/\{\{(語音格式|角色列表|語言)\}\}/g, (_, key) => values[key])).join('\n\n');
  const voice = preset.entries.some(item => item.id === 'format' && item.enabled && item.text.trim()) && typeof voiceRules === 'string' && voiceRules.trim();
  return [prompt, voice ? promptText(settings.promptRules, 'assistant', 'voice', {'引擎規則': voice}) : ''].filter(Boolean).join('\n\n');
}

export function assistantId(id) {
  if (typeof id !== 'string' || !id.trim() || id.length > 200) throw Error('助手會話 ID 無效');
  return id;
}
export function assistantMessage(value, at = Date.now()) {
  if (!record(value) || !['user', 'assistant'].includes(value.role) || typeof value.text !== 'string') throw Error('助手訊息格式無效');
  const attachments = value.role === 'user' ? assistantAttachments(value.attachments) : [];
  if (!value.text.trim() && !attachments.length) throw Error('請先填寫訊息');
  if (value.role === 'assistant' ? value.text.length > ASSISTANT_LIMITS.reply : value.text.length > ASSISTANT_LIMITS.text) throw Error(value.role === 'assistant' ? '助手單條回覆不能超過 500000 字元' : '助手單條訊息不能超過 100000 字元');
  return {id: crypto.randomUUID(), role: value.role, text: value.text.trim(), at,
    ...(attachments.length ? {attachments} : {}), ...(value.role === 'assistant' && value.meta ? {meta: assistantMeta(value.meta)} : {})};
}

/** Only fields intended for display are retained; never persist request bodies, keys or raw responses. */
export function assistantMeta(value = {}) {
  return {elapsedMs: Math.max(0, Math.min(Number(value.elapsedMs) || 0, 86400000)),
    requestedModel: text(value.requestedModel, 200), reportedModel: text(value.reportedModel, 200),
    provider: text(value.provider, 200), reasoning: text(value.reasoning, ASSISTANT_LIMITS.text),
    ...(Number.isFinite(value.reasoningMs) && value.reasoningMs >= 0 ? {reasoningMs: Math.min(value.reasoningMs, 86400000)} : {}),
    ...(record(value.image) && typeof value.image.photoId === 'string' && value.image.photoId.length <= 200 && value.image.photoId.trim() ? {image: {photoId: value.image.photoId, prompt: text(value.image.prompt, 6000)}} : {}),
    ...(value.reasoningFormat ? {reasoningFormat: assistantReasoningFormat(value.reasoningFormat)} : {}),
    ...(ASSISTANT_CUTS.includes(value.cut) ? {cut: value.cut} : {})};
}
export function assistantAttachments(value = []) {
  if (!Array.isArray(value) || value.length > ASSISTANT_LIMITS.attachments) throw Error('每條訊息最多附加 8 個檔案');
  let bytes = 0, chars = 0;
  return value.map(file => {
    if (!record(file) || !['image', 'text'].includes(file.kind) || typeof file.name !== 'string' || !file.name.trim() || file.name.length > 240 || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > ASSISTANT_LIMITS.fileBytes) throw Error('附件格式無效或超過 10 MB');
    bytes += file.size;
    if (bytes > ASSISTANT_LIMITS.totalBytes) throw Error('每條訊息的附件合計不能超過 20 MB');
    const item = {kind: file.kind, name: file.name, size: file.size};
    if (file.kind === 'image') {
      if (typeof file.data !== 'string' || !/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(file.data) || file.data.length > Math.ceil(ASSISTANT_LIMITS.fileBytes * 4 / 3) + 100) throw Error('圖片附件格式無效');
      item.data = file.data;
    } else {
      if (typeof file.text !== 'string' || !file.text.trim()) throw Error('附件裡沒有可讀取的文字');
      chars += file.text.length;
      if (chars > ASSISTANT_LIMITS.text) throw Error('每條訊息的附件文字合計不能超過 100000 字元');
      item.text = file.text;
    }
    return item;
  });
}
/** Separate returned thought tags; fenced/inline code examples remain literal. Raw saved text is untouched. */
export function assistantReasoningFormat(value = {}) {
  return {prefix: text(value?.prefix, 2000), suffix: text(value?.suffix, 2000)};
}
export function assistantThoughts(value, format = {}) {
  const thoughts = [], protectedCode = [];
  let raw = String(value || ''), thinking = false;
  // Like ST's strict parser: the configured literal delimiter starts at the beginning of the reply.
  const {prefix, suffix} = assistantReasoningFormat(format);
  const prefixAt = prefix ? raw.indexOf(prefix) : -1;
  if (prefix && suffix && prefixAt >= 0 && !raw.slice(0, prefixAt).trim()) {
    const start = prefixAt + prefix.length, end = raw.indexOf(suffix, start);
    const reason = raw.slice(start, end < 0 ? undefined : end).trim();
    if (reason) thoughts.push(reason);
    thinking = end < 0; raw = end < 0 ? '' : raw.slice(end + suffix.length);
  }
  let body = raw.replace(/(```[^]*?```|~~~[^]*?~~~|`[^`\n]*`)/g, code => {
    protectedCode.push(code); return `\u0000CODE${protectedCode.length - 1}\u0000`;
  });
  body = body.replace(/<(think|thinking)\b[^>]*>([^]*?)(?:<\/\1\s*>|$)/gi, (_, tag, content) => {
    if (content.trim()) thoughts.push(content.trim());
    if (!new RegExp('</' + tag + '\\s*>$', 'i').test(_)) thinking = true;
    return '';
  });
  const restore = text => text.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => protectedCode[Number(i)] || '');
  return {text: restore(body), reasoning: thoughts.map(restore).join('\n\n'), thinking};
}

/** Observed streaming time, not a fabricated duration for old/non-streaming responses. */
export function assistantReasoningTimer(format, now = () => performance.now()) {
  const started = now(); let seen = false, duration;
  return {
    observe(content, nativeReasoning = '') {
      if (duration !== undefined) return;
      const part = assistantThoughts(content, format), hasThought = !!(nativeReasoning.trim() || part.reasoning.trim());
      if (seen && (part.text.trim() || part.reasoning && !part.thinking)) duration = Math.max(0, now() - started);
      if (hasThought && !part.text.trim()) seen = true;
    },
    metadata() { return duration === undefined ? {} : {reasoningMs: duration}; },
  };
}

export function assistantHistory(messages, {textOnly = false} = {}) {
  return messages.map(message => {
    const files = assistantAttachments(message.attachments), body = [message.role === 'assistant' ? assistantThoughts(message.text, message.meta?.reasoningFormat).text.replaceAll(ASSISTANT_IMAGE_SLOT, message.meta?.image ? '【圖片見下方提示詞記錄】' : ASSISTANT_IMAGE_SLOT) : message.text,
      ...(message.meta?.image ? [`【已生成圖片：${message.meta.image.prompt}】`] : []),
      ...files.filter(f => f.kind === 'text').map(f => `【使用者附件：${f.name}】\n${f.text}\n【附件結束】`)].filter(Boolean).join('\n\n');
    const images = files.filter(f => f.kind === 'image');
    if (images.length && textOnly) throw Error('當前酒館生成介面不支援助手圖片附件，請使用聊天補全或自定義視覺模型');
    return {role: message.role, content: images.length ? [{type: 'text', text: body || '請檢視所附圖片。'}, ...images.map(f => ({type: 'image_url', image_url: {url: f.data}}))] : body};
  });
}
export function assertAssistantThread(thread) {
  if (!thread || thread.kind !== 'assistant') throw Error('這條助手會話已經不在了');
  if (!Array.isArray(thread.messages)) throw Error('助手會話內容格式無效');
  return thread;
}
export function assistantSummary(thread) {
  assertAssistantThread(thread);
  const {messages, ...summary} = thread;
  return {...summary, messageCount: messages.length, preview: (messages.at(-1)?.role === 'assistant' ? assistantThoughts(messages.at(-1)?.text, messages.at(-1)?.meta?.reasoningFormat).text : String(messages.at(-1)?.text || '')).replaceAll(ASSISTANT_IMAGE_SLOT, '【圖片】').replace(/\s+/g, ' ').slice(0, 120)};
}

// 「好，按這個畫吧」「就畫這張」: a go-ahead for what was just discussed, not a new picture described.
const CONFIRM_DRAW = /^(?:(?:好[的啊呀]?|可以|嗯|那|就|請|行)[，,、！!。\s]*)*(?:按(?:這個|那個|剛才|上面|你說的|我們討論的)(?:方案|想法|出圖塊|提示詞)?(?:來)?(?:畫|生成|生圖)|(?:就)?畫(?:這張|這個|這塊|它)|開始(?:畫|生成|生圖)|畫吧|生成吧|可以畫了|直接(?:畫|生成|生圖|出圖))[吧啊呀。！!\s]*$/u;
// 「直接畫一隻貓」「不用確認，畫吧」: no card first. Asking whether it can (「能直接出圖嗎」) is not that.
const DIRECT_DRAW = /(?:直接|立刻|馬上|現在就)(?:給我|幫我|就|來)?(?:畫|出圖|生圖|生成|出一?張|來一?張)|(?:不用|不要|別|無需)(?:再)?(?:問|確認|討論|寫出圖塊|出圖塊)[^。！？\n]{0,10}(?:畫|出圖|生圖)/u;
const CAN_IT = /^(?:你)?(?:能|能不能|可以|可不可以|會|會不會)[^，,。]{0,6}(?:出圖|生圖|畫圖|畫畫|畫)[嗎嘛呢？?]*$/u;
/** The user's turn is only a go-ahead (「按這個畫吧」), after which the block just discussed is drawn as it is. */
export function assistantConfirmsImage(messages) {
  if (messages?.at(-1)?.role !== 'user') return false;
  return CONFIRM_DRAW.test(String(messages.at(-1).text || '').trim());
}
/** The user's turn asks for the picture itself, with no card to look at first. */
export function assistantDirectImage(messages) {
  if (messages?.at(-1)?.role !== 'user') return false;
  const raw = String(messages.at(-1).text || '').trim();
  return DIRECT_DRAW.test(raw) && !CAN_IT.test(raw);
}
/** Explicit drawing requests only; examples, questions about capability and negative instructions stay chat. */
export function assistantWantsImage(messages) {
  if (messages?.at(-1)?.role !== 'user') return false;
  // All consecutive messages form one user turn. A later cancellation wins over an earlier drawing request.
  for (let i = messages.length - 1; i >= 0 && messages[i].role === 'user'; i--) {
    const raw = messages[i].text.trim();
    if (/(?:先|暫時)(?:別|不要|不)(?:急著|直接)?(?:畫|生圖|生成|出圖)|只(?:想)?(?:討論|聊|要提示詞)/u.test(raw)) return false;
    const earlier = messages.slice(0, i).slice(-6);
    const imageContext = earlier.some(m => m.meta?.image || /生圖|畫一|繪圖|構圖|提示詞|出圖塊|<(?:i-img|img)(?=[\s/>])|生成.{0,4}(?:圖片|影像)|幫我畫/i.test(m.text || ''));
    if (imageContext && CONFIRM_DRAW.test(raw)) return true;
    if (/^(?:不要|別|不用|先不|暫時不)(?:再|幫我|給我|直接)?(?:畫|生圖|生成|繪製|出圖)|^(?:算了|先聊聊|取消生圖)/u.test(raw)) return false;
    if (/(?:能不能|可以|會|怎麼|如何).{0,8}(?:生圖|畫圖|生成圖片)[？?]?$/u.test(raw) || CAN_IT.test(raw)) continue;
    if (DIRECT_DRAW.test(raw)) return true;
    if (/^(?:(?:請|麻煩|現在|再|給我|幫我|幫忙|為我|替我)\s*)*(?:畫(?!風|面|師|質|作|法)|生圖[：:\s]|生成(?:一[張幅個]|圖片|影像|照片|插畫)|繪製|出圖|出一?張|來一?張|draw\s|generate\s+(?:an?\s+)?image)/iu.test(raw)) return true;
  }
  return false;
}

// ---------- 放歌 ----------
/** The user asked for music to be played now (not only talked about songs). */
export const ASSISTANT_WANTS_MUSIC = /播放|放(?:一?首|一下|點|些|個)?(?:歌|音樂|曲子)|(?:來|放)一?首|來點(?:歌|音樂)|想聽|聽聽|點(?:一?首)?歌|換一?首|放.{0,20}的歌|放[「『《“"]/;
/** Songs the reply may put on: 「[放歌] 歌名 - 歌手」 lines become cards the user taps (the first one plays at once when asked). */
export function assistantMusicRule({prompts = {}, ready = false, library = [], listening = null, asked = false} = {}) {
  return promptText(prompts, 'assistant', 'music', {'有音源': ready,
    '正在聽': listening?.title ? `${listening.title}${listening.artist ? ' - ' + listening.artist : ''}` : '',
    '歌單': asked ? library.slice(0, 40).map(x => x.artist ? `${x.title} - ${x.artist}` : x.title).join('、') : ''});
}
