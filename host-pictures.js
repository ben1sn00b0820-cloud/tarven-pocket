import {storyDrawSource, storyRefCandidates} from './core/draw.js';
import {replacePicture,storyPickerContext} from './ui/replace-picture.js';
import {replyBody, replyRevision} from './core/reply-revision.js';
import {storyScope, mapStory, cleanBody, cleanSkip, NARRATION_BODY, NARRATION_SKIP} from './core/story-scope.js';
// In-chat pictures: fills the placeholders left by <img>…</img> tags, generates them with NovelAI,
// uploads the result to the tavern's image folder and remembers it on the message (message.extra.sttts_pics),
// so every device that opens the chat sees the same picture.
//
// A finished picture shows only the image. One tap folds it to a line of text (and back); a double tap opens the
// viewer, which holds everything else: 收藏, the versions
// (‹ ›), the parameters (參數), redraw (also with the prompt changed first), open in the drawing app, fold and delete.
//
// Each tag keeps every version it was drawn in: {versions: [{url, seed, width, height, …}], index}.
// Redrawing adds a version (the old ones stay for comparison); deleting removes the shown version and its file.
// When the last version is deleted the record becomes {removed: true, versions: []}, so it is not drawn again
// automatically. Older records ({url, seed, …}) read as a single version.
import {storyReply} from './core/outgoing.js';
import {tavernPicture, sizeFor, parsePictures, pictureInputs, planRequest, planLength, tagTextRequest, tagTextAnswer, insertPlanned, withoutPictures, sameExact, suggestRequest, writeRequest, promptLength, readSuggestion, selectionRequest, selectionBlock, budgetNumbers, fillUpRequest, sameName, sentenceCount} from './core/draw.js';
import {tokenBudget, loadCounter, countField, tagCost, estimateTokens} from './core/tokens.js';
import {editTags} from './host-ask.js';
import {downloadAction} from './download.js';
import {plainStory, activeChatPreset} from './core/chat.js';
import {worldInfoFor, loreOptions} from './host-lore.js';
import {voicePlanBody, emptyVoiceBody, voicePlanRequest, combinedRequest, voicedRows, insertVoiced} from './core/voice-plan.js';
import {withPhone, phoneSection} from './core/chat.js';
import {TIER_NAMES, NAI_MODEL_NAMES, isV5, takesReference} from './core/novelai.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const versionsOf = record => !record ? [] : Array.isArray(record.versions) ? record.versions : record.url ? [{...record}] : [];

/**
 * voice: 回覆後單獨配音 ({wanted(), has(text), rules(), format()}): whether it is on, whether a reply already has its
 * lines voiced, the voice preset's prompt for the speakers and its 臺詞格式. Without it replies are never voiced here.
 */
// the viewer (image-viewer.js) is loaded the first time a picture is opened, not with the tavern
let viewerLoad = null;
const viewerCode = () => viewerLoad ||= import('./image-viewer.js').catch(error => { viewerLoad = null; throw error; });
export function createPictureHost({context, redrawMessage = (id, message) => context().updateMessageBlock?.(id, message), settings, backend, marker, scheduleRender, openDraw, notice, voice = null, phone = null, speakers = () => [], voiced: lined = () => {}, wardrobeTags = () => null}) {
  const inputsFor = (s, tag, text = '') => pictureInputs(s, tag, text, {wardrobeTags: wardrobeTags?.()});
  const jobs = new Map(); // queue key -> {state: 'generating'|'error', message}
  const folds = new Map(); // `${id}:${hash}` -> true/false, this session's fold choice per picture
  // The latest single tap on a picture: {key, id, message, tag, was, at, rect, timer, done}. It folds or unfolds the
  // picture after DOUBLE_TAP unless a second tap comes first. A slower second tap lands where the picture was before
  // it changed size, so one inside the old spot within SLOW_TAP still counts: the fold is put back and the viewer opens.
  let first = null;
  const DOUBLE_TAP = 400, SLOW_TAP = 800;

  const stored = (message, hash) => message?.extra?.sttts_pics?.[hash] || null;
  /** The version on screen, with its position: {…version, index, count}; null when there is none. */
  function shown(message, hash) {
    const record = stored(message, hash), list = versionsOf(record);
    if (!list.length) return null;
    const index = Math.min(list.length - 1, Math.max(0, Number.isInteger(record.index) ? record.index : list.length - 1));
    return {...list[index], index, count: list.length};
  }
  function keep(message, hash, list, index) {
    message.extra ??= {};
    message.extra.sttts_pics ??= {};
    message.extra.sttts_pics[hash] = list.length ? {versions: list, index: Math.min(list.length - 1, Math.max(0, index))} : {removed: true, versions: [], at: Date.now()};
  }
  const jobKey = (id, tag) => `pic:${context()?.chatId ?? ''}:${id}:${tag.hash}`;
  const saveSoon = () => (context().saveChatDebounced || context().saveChat)?.();

  // The queue changes often (positions, retry countdowns): redraw the placeholders when it does.
  backend.subscribe?.(event => { if (event.type === 'draw' && event.queue) scheduleRender(); });
  // 收藏 in the viewer: which album photos have the heart, read when it opens. A picture of the story has its copy in the
  // album (generate), or gets one when it is first given the heart.
  let hearts = new Set();
  /** The picture's copy in the album: the one it knows; else one of the same seed; else made from the tavern's file. */
  async function albumCopy(message, tag, list, index) {
    const version = list[index];
    if (version.photoId && await backend.library.getPhoto(version.photoId).catch(() => null)) return version.photoId;
    const named = version.seed >= 0 ? (await backend.library.listPhotos()).find(row => String(row.name).startsWith(`chat-${version.seed}.`)) : null;
    let id = named?.id;
    if (!id) {
      const response = await fetch(version.url);
      if (!response.ok) throw Error('讀不到這張圖的檔案（' + response.status + '）');
      const blob = await response.blob();
      id = (await backend.mutateLibrary('photos', 'addPhoto', {name: `chat-${version.seed >= 0 ? version.seed : Date.now()}.${/webp/.test(blob.type) ? 'webp' : /jpe?g/.test(blob.type) ? 'jpg' : 'png'}`, blob, info: pictureInfo(version, tag).filter(row => row[1] !== undefined && row[1] !== null && row[1] !== '')})).id;
    }
    version.photoId = id;
    keep(message, tag.hash, list, shown(message, tag.hash)?.index ?? index);
    saveSoon();
    return id;
  }
  /** The heart of one version, given or taken away. */
  async function toggleHeart(message, tag, list, index) {
    const was = !!list[index]?.photoId && hearts.has(list[index].photoId), id = await albumCopy(message, tag, list, index);
    await backend.favoritePhotos([id], !was);
    if (was) hearts.delete(id); else hearts.add(id);
  }

  async function upload(blob, name, folder = context().name2 || 'ST-iPhonie') {
    const ctx = context();
    const base64 = await backend.base64(blob);
    const response = await fetch('/api/images/upload', {
      method: 'POST', headers: ctx.getRequestHeaders(),
      body: JSON.stringify({image: base64, format: ({'image/jpeg':'jpg','image/webp':'webp'})[blob.type] || 'png', ch_name: folder, filename: String(name).replace(/\./g, '_')})
    });
    if (!response.ok) throw Error('圖片已生成，但上傳到酒館失敗（' + response.status + '）');
    return tavernPicture((await response.json()).path);
  }
  /** Deletes a picture file from the tavern's image folder. A file that is already gone counts as deleted. */
  async function removeFile(url) {
    if (!url) return;
    const response = await fetch('/api/images/delete', {method: 'POST', headers: context().getRequestHeaders(), body: JSON.stringify({path: url})});
    if (!response.ok && response.status !== 404) throw Error('沒能從酒館刪除圖片檔案（' + response.status + '）');
  }

  /** Asks before spending Anlas (or paying for a GPT picture). Returns 'free', 'paid' or false (declined, or no key). params: the picture's, when they are its own; who: the other plugin asking. */
  async function allowed(interactive, params, who = '', refs = [], batchNote = '') {
    if (!backend.drawReady()) { if (interactive) notice(backend.drawMissing() + '，請在小手機的引擎卡包裡填寫'); return false; }
    const engine = settings().draw.engine;
    // Through a relay counted as Opus, a subscription it does not pass on is expected, not worth a notice.
    if (engine === 'nai') try { await backend.naiSubscription(); } catch (error) { const relay = settings().draw.relay; if (!relay.url&&interactive)notice(error.message);else backend.reportDiagnostic?.('繪圖訂閱查詢',{message:error.message,drawStillAvailable:true},'warn'); }
    const quote = backend.drawQuote(params, {refs});
    if (quote.free === true) return 'free';
    if (!interactive) return false;
    const why = (who ? `「${who}」想用小手機畫一張圖。\n` : '') + (engine === 'gpt' ? 'GPT 生圖每張都要花錢（按 OpenAI 或中轉的價格）。' : quote.free === null ? '暫時讀不到 NovelAI 訂閱資訊，無法確認是否免費。' : '按當前參數和訂閱，這張圖會扣 Anlas。');
    const note = batchNote || (quote.referenceAnlas ? `參考圖額外 +${quote.referenceAnlas} Anlas。` : '');
    return globalThis.confirm([why, note, '確定要生成嗎？'].filter(Boolean).join('\n')) ? 'paid' : false;
  }

  /**
   * A picture another plugin asks for (host-public.js), drawn like one in the story: the engine, the 畫風, the looks of the people
   * named. One that costs is asked about first; with ask: false it is refused. It goes in the album, and in the tavern's files for
   * its address. signal: an AbortSignal, to take it back.
   */
  async function drawFor({prompt, negative, characters = [], size, seed, ask = true, signal, from}) {
    const words = String(prompt ?? '').trim().slice(0, 4000), who = String(from ?? '').trim().slice(0, 40);
    if (!words) throw Object.assign(Error('請先寫提示詞'), {code: 'NO_PROMPT'});
    if (!backend.drawReady()) throw Object.assign(Error(backend.drawMissing()), {code: 'NOT_READY'});
    const s = settings(), own = {...sizeFor(s.draw.params, size), ...(Number.isInteger(seed) && seed >= 0 ? {seed} : {})};
    const inputs = inputsFor({...s, draw: {...s.draw, params: {...s.draw.params, ...own}}}, {prompt: words, characters: characters.map(String), spec: null});
    const permission = await allowed(ask, inputs.params, who || '其他外掛');
    if (!permission) throw Object.assign(Error(ask ? '這張圖要花錢，沒有確認' : '這張圖要花錢，需要確認後再畫'), {code: 'PAID'});
    if (signal?.aborted) throw Object.assign(Error('已取消'), {cancelled: true});
    const key = 'plugin-' + crypto.randomUUID(), stop = () => backend.drawQueue?.cancel(key);
    signal?.addEventListener('abort', stop, {once: true});
    try {
      const unwanted = String(negative ?? '').trim();
      const result = await backend.generateImage({...inputs, ...(unwanted ? {negative: [inputs.negative, unwanted].filter(Boolean).join(', ')} : {}), allowPaid: permission === 'paid', name: '外掛', key, label: `${who || '其他外掛'} · ${words.slice(0, 24)}`});
      // The picture is in the album either way: no address is no reason to lose it.
      const url = await upload(result.blob, 'st-iphonie-' + Date.now(), 'ST-iPhonie').catch(() => '');
      return {url, blob: result.blob, photoId: result.photoId, seed: result.seed, width: result.params.width, height: result.params.height, model: result.params.model, engine: result.engine, prompt: result.prompt};
    } finally { signal?.removeEventListener('abort', stop); }
  }

  const referencePlans = new WeakMap(), preparingImages = new Set();
  const noReferences = {refs: [], name: ''};
  function storyReferences(message, tag, inputs) {
    const model = inputs.params?.model;
    const candidates = takesReference(model) ? storyRefCandidates(settings(), tag, inputs) : [];
    let entries = referencePlans.get(message);
    if (!candidates.length) { entries?.delete(tag.hash); return noReferences; }
    if (!entries) referencePlans.set(message, entries = new Map());
    const key = JSON.stringify([model, candidates]);
    const previous = entries.get(tag.hash);
    if (previous?.key === key && (!previous.retryAt || previous.retryAt > Date.now())) return previous;
    const plan = {key, refs: [], name: '', pending: true};
    entries.set(tag.hash, plan);
    plan.ready = (async () => {
      for (const candidate of candidates) {
        const image = await backend.storyReferenceImage(candidate.path, model);
        if (!image) continue;
        plan.refs = [{image, label: candidate.name, kind: 'character', sameOutfit: false, fidelity: .5, strength: isV5(model) ? 1 : .6}];
        plan.name = candidate.name;
        break;
      }
      plan.pending = false;
      if (!plan.name) plan.retryAt = Date.now() + 60000;
      scheduleRender();
    })();
    return plan;
  }

  /** Queues one picture. Redrawing adds a version; the earlier versions stay. */
  async function generate(id, tag, {interactive = false, permission = null, valid = null, prepared = null} = {}) {
    const ctx = context(), message = ctx.chat[id], key = jobKey(id, tag), swipe = message?.swipe_id;
    if (!message || preparingImages.has(key) || jobs.get(key)?.state === 'generating' || selectionJobs.has(message)) return;
    const source = storyDrawSource(settings().draw);
    const inputs = prepared?.inputs ?? inputsFor(settings(), tag, message.mes), plan = prepared?.plan ?? storyReferences(message, tag, inputs);
    const current = () => context().chat[id] === message && message.swipe_id === swipe && storyDrawSource(settings().draw) === source &&
      (!plan.refs.length || settings().draw.storyNaiRef === true) && (!valid || valid()) &&
      (permission !== 'free' || backend.drawQuote(inputs.params, {refs:plan.refs}).free === true);
    preparingImages.add(key);
    try {
      await plan.ready;
      if (!current()) return;
      permission ??= await allowed(interactive, inputs.params, '', plan.refs);
      if (!permission || !current() || selectionJobs.has(message)) return;
    } finally { preparingImages.delete(key); }
    jobs.set(key, {state: 'generating', engine: settings().draw.engine});
    scheduleRender();
    try {
      const result = await backend.generateImage({...inputs, refs: plan.refs, allowPaid: permission === 'paid', valid: current, name: 'chat', key, label: '正文圖片 · ' + tag.prompt.slice(0, 24)});
      const url = await upload(result.blob, 'st-iphonie-' + Date.now());
      // Only store the picture when the same message is still there with this tag.
      const now = context().chat[id];
      if (now === message && now.swipe_id === swipe && parsePictures(now.mes).some(t => t.hash === tag.hash)) {
        const list = versionsOf(stored(now, tag.hash));
        list.push({url, photoId: result.photoId, seed: result.seed, width: result.params.width, height: result.params.height, model: result.params.model, steps: result.params.steps, prompt: tag.prompt, characters: inputs.names, referenceRole: plan.name, at: Date.now()});
        keep(now, tag.hash, list, list.length - 1);
        await context().saveChat();
        if (settings().general.hideStoryWaves) redrawMessage(id, now);
      }
      referencePlans.get(message)?.delete(tag.hash);
      jobs.delete(key);
    } catch (error) {
      if (error.cancelled) jobs.delete(key); else { jobs.set(key, {state: 'error', message: error.message}); if (settings().general.hideStoryWaves) notice(error.message); }
    }
    scheduleRender();
  }

  const planning = new Set(), selectionJobs = new WeakSet();
  /** Who the rules may name: the open card's people and who speaks now (core/draw.js drawCast). */
  const castNow = () => backend.drawCast?.(speakers()) ?? null;
  /** 世界書 for planning pictures: what the tavern would turn on for this story, through the phone's choice of books. */
  async function storyLore(prior, source) {
    const preset = activeChatPreset(settings().chat);
    if (preset.lore === false) return '';
    return worldInfoFor(context, {...loreOptions(preset), report: (...args) => backend.reportDiagnostic?.(...args), persona: String(context()?.powerUserSettings?.persona_description || '').slice(0, 1500),
      texts: [...prior.map(m => `${m.name}: ${m.text}`), plainStory(withoutPictures(source), [], settings().narration)]});
  }
  /** The picture planner's request for one reply, with the story's 世界書 and the card's 名單. */
  async function pictureRequest(id, source) {
    const prior = before(id);
    return planRequest(settings(), {message: source, before: prior, only: castNow(), lore: await storyLore(prior, source)});
  }
  /** Earlier messages for the planner: names and plain text, oldest first. */
  function before(id, limit = 2) {
    const chat = context().chat, out = [];
    for (let i = id - 1; i >= 0 && out.length < limit; i--) {
      const m = chat[i];
      if (!m || m.is_system) continue;
      const text = plainStory(withoutPictures(m.mes), [], settings().narration);
      if (text) out.unshift({name: m.name || (m.is_user ? '我' : '角色'), text: text.slice(0, 600)});
    }
    return out;
  }
  /** The pictures of a reply asked for on their own: put in, asked once more when none came out. {text, count} */
  async function planOnce(id, source, valid = () => true) {
    let last = {text: source, count: 0};
    for (let round = 0; round < 2 && !last.count; round++) {
      const prompt = await pictureRequest(id, source);
      if (!valid()) throw new DOMException('回覆已變化，已取消舊的配圖任務', 'AbortError');
      const reply = await backend.generateText(context(), {use: 'picture', prompt, trimNames: false, responseLength: planLength(settings(), activeDrawPreset().count)});
      if (!valid()) throw new DOMException('回覆已變化，舊結果未寫入', 'AbortError');
      last = {...insertPlanned(source, reply, settings().narration), reply};
      if (!last.count) backend.reportDiagnostic?.('正文出圖', {message: round ? '又試了一次，還是沒有挑出畫面' : '沒有挑出畫面，再試一次', reply: String(reply ?? '').slice(0, 2000)}, 'warn');
    }
    return last;
  }
  const activeDrawPreset = () => { const s = settings(); return s.draw.presets.find(p => p.id === s.draw.activePreset) || s.draw.presets[0]; };
  /**
   * 'separate' mode: after a reply is written, ask the model (its own request) for the picture blocks and put them
   * into the reply after the paragraphs it chose. force: plan again, replacing the blocks already there.
   */
  async function planPictures(id, {force = false} = {}) {
    const ctx = context(), message = ctx.chat[id];
    if (!storyReply(message) || planning.has(id)) return false;
    if (!force && parsePictures(message.mes).length) return false;
    planning.add(id);
    notice('正在給這條回覆挑畫面……');
    try {
      const raw = message.mes, swipe = message.swipe_id, priorSwipe = message.swipes?.[swipe ?? 0];
      const source = force ? withoutPictures(raw) : raw;
      const {text, count} = await planOnce(id, source, () => context().chat[id] === message && message.mes === raw && message.swipe_id === swipe);
      if (context().chat[id] !== message || message.mes !== raw || message.swipe_id !== swipe) return false;
      if (!count) throw Error('這次沒有挑出畫面（試了兩次），可以點這層樓右邊的小手機工具按鈕「給這層樓生圖」再試；模型具體回了什麼可以在小手機的「日誌」App 裡看');
      message.mes = text;
      if (Array.isArray(message.swipes)) message.swipes[message.swipe_id ?? 0] = text;
      try { await ctx.saveChat(); }
      catch (error) {
        if (context().chat[id] === message && message.swipe_id === swipe && message.mes === text) message.mes = raw;
        if (message.swipes?.[swipe ?? 0] === text) message.swipes[swipe ?? 0] = priorSwipe;
        throw error;
      }
      redrawMessage(id, message);
      scheduleRender();
      return true;
    } finally { planning.delete(id); }
  }
  /**
   * 回覆後單獨配音, and with 回覆後單獨配圖 on too, both in one request: voices the lines of a reply (and puts its
   * pictures in). force: do it again, replacing what is there. Returns what was done: {voiced, pictured}.
   */
  const pendingAnswers = new Map();
  const scopeKey = () => JSON.stringify([voice?.format(), settings().activePreset, settings().narration?.body, settings().narration?.skip]);
  const stage = (id, state, extra = {}, level = 'info') => backend.reportDiagnostic?.('正文配音與配圖', {reply: id, state, ...extra}, level);
  function rememberAnswer(id, entry) {
    pendingAnswers.delete(id); pendingAnswers.set(id, entry);
    while (pendingAnswers.size > 8) pendingAnswers.delete(pendingAnswers.keys().next().value);
  }
  function reusable(id, wantVoice, wantPictures, revoice) {
    const e = pendingAnswers.get(id);
    if (!e || (!!e.revoice !== revoice && e.writtenBody === undefined) || Date.now() > e.until || e.key !== scopeKey() || wantVoice && !e.wantVoice || wantPictures && !e.wantPictures) return null;
    const current = e.revision.current();
    return current && (e.revision.target() || e.writtenBody !== undefined && replyBody(current.mes, e.scope) === e.writtenBody) ? e : null;
  }
  async function planReply(id, {voiced: wantVoice, pictured: wantPictures, force = false, phoned = false, revoice = false}) {
    const ctx = context(), s = settings(), original = ctx.chat[id];
    if (!original || original.is_user || original.is_system || (!wantVoice && !wantPictures)) return {voiced: 0, pictured: 0};
    if (planning.has(id)) throw Error('這條回覆正在處理，請稍後再試');
    planning.add(id);
    notice(wantVoice && wantPictures ? '正在給這條回覆配音、挑畫面……' : wantVoice ? '正在給這條回覆配音……' : '正在給這條回覆挑畫面……');
    let entry = reusable(id, wantVoice, wantPictures, revoice);
    const voiceSource = (source, scope) => revoice && voice?.has(source) ? mapStory(source, scope, text => voice.strip(text)) : source;
    const skip = () => { stage(id, '未寫入：正文、聊天或分支已變化', {}, 'warn'); return {voiced: 0, pictured: 0, skipped: true}; };
    const picturesAllowed = () => !phoned || settings().draw.mode !== 'manual';
    try {
      if (!entry) {
        const scope = structuredClone(s.narration), format = voice?.format(), key = scopeKey();
        const revision = replyRevision(context, id, scope, () => backend.closed ? null : backend.space);
        const source = voiceSource(force && wantPictures ? withoutPictures(original.mes) : original.mes, scope);
        const body = wantVoice ? voicePlanBody(source, scope) : null;
        if (body) {
          const rawLength = String(original.mes ?? '').length;
          const reason = !rawLength ? '樓層原文為空' : revoice && body.length === 0 && source !== original.mes
            ? '清除舊配音標籤後，正文範圍內沒有可配音的文字' : emptyVoiceBody;
          stage(id, body.length ? '已檢查配音正文' : reason, {
            rawLength, filteredLength: body.length, revoice,
            bodyTags: cleanBody(scope?.body ?? NARRATION_BODY), skipRules: cleanSkip(scope?.skip ?? NARRATION_SKIP),
          }, body.length ? 'info' : 'warn');
          if (!body.length) {
            if (phoned) return {voiced: 0, pictured: 0, skipped: true, reason};
            throw Error(reason);
          }
        }
        const preset = s.draw.presets.find(p => p.id === s.draw.activePreset) || s.draw.presets[0];
        const pictures = wantPictures ? await pictureRequest(id, source) : null;
        const phoneRule = phoned && phone?.wanted() ? await phone.rule() : '';
        if (wantPictures && !picturesAllowed()) {
          if (!wantVoice) return skip();
          wantPictures = false;
        }
        const asked = wantVoice && wantPictures ? combinedRequest({rules: voice.rules(), format, pictures})
          : wantVoice ? voicePlanRequest({rules: voice.rules(), format, body, before: before(id)}) : pictures;
        const prompt = withPhone(asked, phoneRule);
        const length = (wantVoice ? Math.min(3000, 400 + source.length * 2) : 0) + (wantPictures ? planLength(s, preset.count) : 0) + (phoneRule ? 500 : 0);
        if (!revision?.target()) return skip();
        const answer = await backend.generateText(ctx, {use: 'picture', prompt, trimNames: false, responseLength: Math.min(10000, length)});
        entry = {revision, scope, format, answer, phoneRule, key, wantVoice, wantPictures, force, revoice, until: Date.now() + 5 * 60000};
        if (String(answer).length <= 512000) rememberAnswer(id, entry);
        stage(id, '模型已返回，等待匹配與寫入');
      } else stage(id, '複用已返回結果，不重複請求模型');
      const valid = () => !!entry.revision.target() && entry.key === scopeKey();
      let current = entry.revision.current();
      const alreadyWritten = current && entry.writtenBody !== undefined && replyBody(current.mes, entry.scope) === entry.writtenBody;
      if (!valid() && !alreadyWritten) return skip();
      const {rest: reply, phone: sent} = entry.phoneRule ? phoneSection(entry.answer,s.general?.shortTags) : {rest: entry.answer, phone: ''};
      const assemble = source => {
        let text = voiceSource(force && wantPictures ? withoutPictures(source) : source, entry.scope), voiced = 0, pictured = 0;
        if (wantPictures && picturesAllowed()) ({text, count: pictured} = insertPlanned(text, reply, entry.scope));
        if (wantVoice) ({text, count: voiced} = insertVoiced(text, reply, entry.format, entry.scope));
        if (wantPictures && picturesAllowed() && !pictured && entry.extraReply) ({text, count: pictured} = insertPlanned(text, entry.extraReply, entry.scope));
        return {text, voiced, pictured};
      };
      let result = alreadyWritten ? {text: current.mes, ...entry.counts} : assemble(current.mes);
      if (!alreadyWritten && wantPictures && picturesAllowed() && !result.pictured && !entry.extraReply) {
        const extra = await planOnce(id, result.text, valid);
        entry.extraReply = extra.reply;
        if (!valid()) return skip();
        current = entry.revision.target(); result = assemble(current.mes);
      }
      const candidates=wantVoice ? voicedRows(reply,entry.format).length : 0;
      const quoted=wantVoice ? (storyScope(current.mes,entry.scope).masked.match(/[“「『"][^”」』"\n]+[”」』"]/g) || []).length : 0;
      if (!result.voiced && !result.pictured && !sent) {
        pendingAnswers.delete(id);
        if (wantPictures && !wantVoice && !picturesAllowed()) return {skipped: true};
        stage(id, wantVoice ? (candidates ? '未匹配到正文臺詞：配音行有效，但在選定正文範圍內找不到原句' : '模型返回中沒有符合當前預設的配音行') : '未匹配到正文畫面', {quoted,candidates,voiced: 0, pictured: 0}, 'warn');
        throw Error(wantVoice ? '模型已返回，但這次沒有匹配上正文臺詞，可用「給這層樓配音」重試；具體原因見日誌' : '這次沒有挑出畫面，可以用「給這層樓生圖」重試');
      }
      // Re-read the whole current reply: ignored panels belong to other tools and are never replaced by our snapshot.
      if (!alreadyWritten) {
        current = entry.revision.target(); if (!current || entry.key !== scopeKey()) return skip();
        result = assemble(current.mes);
        if (sent && entry.phoneRule && phone?.wanted()) result.text += '\n' + sent;
      }
      const prior = current.mes, swipe = current.swipe_id, {text, voiced, pictured} = result;
      entry.writtenBody = replyBody(text, entry.scope); entry.counts = {voiced, pictured};
      current.mes = text;
      if (Array.isArray(current.swipes)) current.swipes[swipe ?? 0] = text;
      try { await ctx.saveChat(); }
      catch (error) {
        // Roll back only the bytes still owned by us. If a panel changed meanwhile, retry can save the already inserted body.
        const now = entry.revision.current();
        if (now?.mes === text) { now.mes = prior; if (Array.isArray(now.swipes) && now.swipes[swipe ?? 0] === text) now.swipes[swipe ?? 0] = prior; }
        stage(id, '臺詞已匹配但儲存失敗，已保留本次結果供補寫', {message: error.message}, 'warn');
        throw Error('配音結果已保留，但正文沒儲存成功；用「給這層樓配音」可重試補寫：' + error.message);
      }
      pendingAnswers.delete(id);
      stage(id, '已寫入並儲存正文', {quoted,candidates,voiced, pictured});
      const now = entry.revision.current();
      if (now) {
        redrawMessage(id, now); scheduleRender();
        if (sent && entry.phoneRule && phone?.wanted()) phone.deliver(id).catch(() => {});
        if (voiced) lined(id);
      }
      if (wantVoice && !voiced) notice('畫面已寫入，臺詞這次沒配上，可用「給這層樓配音」重試');
      if (wantPictures && picturesAllowed() && !pictured) notice('臺詞已寫入，畫面這次沒挑出，可用「給這層樓生圖」重試');
      return {voiced, pictured, written: true};
    } finally { planning.delete(id); }
  }

  /** Saves 新外貌 lines of a reply to the 角色 App: new named characters, or roles that have no appearance yet. */
  function registerAppearances(message) {
    const added = [];
    for (const tag of parsePictures(message?.mes || '')) for (const r of tag.spec?.register || []) {
      const route = settings().routes.find(x => sameExact(x.name, r.name));
      if (route?.appearance?.trim() || added.includes(r.name)) continue;
      try {
        backend.saveRoute(route ? {...route, appearance: r.appearance} : {name: r.name, engine: 'fish', voice: '', model: '', language: '', appearance: r.appearance});
        added.push(r.name);
      } catch { /* an unusable name is skipped */ }
    }
    if (added.length) notice(`已記下新角色的外貌：${added.join('、')}。可以在小手機的角色 App 裡修改`);
    return added;
  }

  /**
   * Called after a new reply is rendered. 'separate' mode plans its pictures first; then new characters' looks are
   * saved and, when automatic drawing is on and free, all its pictures are queued.
   */
  const afterReplies = new WeakMap(), replyTasks = new Map();
  function prepareReply(id, {retry = false, canDraw = () => true} = {}) {
    const ctx = context(), message = ctx.chat[id], s = settings(), chat = ctx.getCurrentChatId?.() ?? ctx.chatId;
    if (!message || message.is_user || message.is_system) return Promise.resolve();
    const sibling = replyTasks.get(id);
    const old = afterReplies.get(message) || (sibling?.revision?.current() === message ? sibling : null);
    if (old?.running) return old.promise;
    if (old && !retry && old.raw === message.mes && old.swipe === message.swipe_id && old.key === scopeKey()) return old.state === 'failed' ? Promise.resolve({failed: true}) : old.promise;
    const task = {raw: message.mes, swipe: message.swipe_id, running: true, state: 'running', key: scopeKey(), revision: replyRevision(context,id,s.narration,()=>backend.closed?null:backend.space)};
    afterReplies.set(message, task); replyTasks.set(id, task);
    while(replyTasks.size > 16) replyTasks.delete(replyTasks.keys().next().value);
    task.promise = Promise.resolve().then(async () => {
      if (context().chat[id] !== message || message.mes !== task.raw || message.swipe_id !== task.swipe || (context().getCurrentChatId?.() ?? context().chatId) !== chat) return;
      const wantVoice = !!voice?.wanted() && !voice.has(storyScope(message.mes, s.narration).masked);
      const draw = settings().draw;
      const wantPictures = canDraw() && draw.enabled && draw.mode === 'separate' && !parsePictures(message.mes).length;
      if (!wantVoice && !storyScope(message.mes, s.narration).masked.replace(/<[^>]+>/g, '').trim()) return;
      const result = wantVoice || wantPictures ? await planReply(id, {voiced: wantVoice, pictured: wantPictures, phoned: true}) : {written: true};
      task.state = result.written ? 'written' : 'skipped';
      if (result.written) { const now = context().chat[id]; task.raw = now?.mes; if(now) afterReplies.set(now,task); }
      return result;
    }).catch(error => { task.state = 'failed'; throw error; }).finally(() => { task.running = false; });
    return task.promise;
  }
  async function autoPictures(id, canDraw = () => true) {
    if (!canDraw()) return;
    const s = settings(), ctx = context(), message = ctx.chat[id], chat = ctx.getCurrentChatId?.() ?? ctx.chatId, swipe = message?.swipe_id;
    if (!message || message.is_user || message.is_system) return;
    const current = () => {
      const now = context();
      return now.chat[id] === message && message.swipe_id === swipe && (now.getCurrentChatId?.() ?? now.chatId) === chat;
    };
    await prepareReply(id,{canDraw});
    if (!current()) return;
    if (!s.draw.enabled) return;
    registerAppearances(message);
    if (!settings().draw.auto || settings().draw.mode === 'manual') return;
    const tags = parsePictures(message.mes).filter(tag => !stored(message, tag.hash));
    if (!tags.length) return;
    const source = storyDrawSource(s.draw);
    const authorized = () => !!source && settings().draw.storyPaidSource === source && storyDrawSource(settings().draw) === source;
    const valid = () => current() && canDraw() && settings().draw.enabled && settings().draw.auto && settings().draw.mode !== 'manual' && storyDrawSource(settings().draw) === source;
    // Subscription lookup can be asynchronous. Recheck the exact branch and connection before queueing.
    if (!backend.drawReady()) return;
    if (!valid()) return;
    for (const tag of tags) {
      if (!valid()) break;
      if (s.draw.engine === 'nai') try { await backend.naiSubscription(); } catch { /* A relay may omit subscription details. */ }
      if (!valid() || stored(message,tag.hash) || jobs.has(jobKey(id,tag))) continue;
      const inputs = inputsFor(settings(),tag,message.mes), params = inputs.params;
      const plan = storyReferences(message, tag, inputs);
      await plan.ready;
      if (!valid()) break;
      if (jobs.has(jobKey(id,tag)) || stored(message,tag.hash)) continue;
      const quote = backend.drawQuote(params, {refs:plan.refs});
      const isFree = quote.free === true && !quote.paid;
      if (!isFree && !authorized()) continue;
      const stillWanted = () => {
        if (!valid() || !parsePictures(message.mes).some(t => t.hash === tag.hash)) return false;
        if (!isFree) return authorized();
        const currentQuote = backend.drawQuote(params, {refs:plan.refs});
        return currentQuote.free === true && !currentQuote.paid;
      };
      await generate(id,tag,{permission:isFree?'free':'paid', valid:stillWanted, prepared:{inputs, plan}});
    }
  }

  /** What the queue says about a job, for the placeholder. */
  function queueText(key) {
    const engine = jobs.get(key)?.engine || settings().draw.engine, name = {nai: 'NovelAI', gpt: 'GPT 生圖', comfy: 'ComfyUI'}[engine] || '繪圖服務';
    if (engine !== 'nai') return `${name} 正在畫……`;
    const job = backend.drawQueue?.get?.(key);
    if (!job) return `${name} 正在畫……`;
    if (job.state === 'running') return job.attempt ? `NovelAI 正在畫……（第 ${job.attempt + 1} 次嘗試）` : 'NovelAI 正在畫……';
    if (job.state === 'busy') return `NovelAI 賬號正忙，稍後自動重試（第 ${job.attempt} 次）`;
    if (job.state === 'spacing') return '排隊中，馬上開始';
    if (job.state === 'remote') {
      const c = job.cloud || {};
      if (c.position > 0) return `雲端排隊中，前面還有 ${c.position} 位${c.holder ? `（${c.holder} 正在畫）` : ''}`;
      return c.cooldown > 5000 ? `賬號剛才忙，大家一起等 ${Math.ceil(c.cooldown / 1000)} 秒` : '雲端排隊，馬上輪到你';
    }
    return `排隊中，前面還有 ${job.position} 張`;
  }

  function frame(inner) { return `<span class="sttts-pic-frame">${inner}</span>`; }
  const paidButtons = new WeakMap();
  function fill(el, id, message, tag) {
    const record = stored(message, tag.hash), pic = shown(message, tag.hash), key = jobKey(id, tag), job = jobs.get(key);
    const s = settings(), folded = folds.get(id + ':' + tag.hash) ?? s.draw.fold;
    const state = job?.state || (pic ? 'done' : record?.removed ? 'removed' : 'idle');
    const waiting = state === 'generating' ? queueText(key) : '';
    const inputs = state === 'idle' && s.draw.enabled && backend.drawReady() ? inputsFor(s,tag,message.mes) : null;
    const plan = inputs ? storyReferences(message, tag, inputs) : noReferences;
    const quote = inputs && !plan.pending ? backend.drawQuote?.(inputs.params, {refs:plan.refs}) : null;
    const reason = state === 'idle' ? (!s.draw.enabled ? '正文出圖沒有開啟' : !backend.drawReady() ? backend.drawMissing() : s.draw.mode === 'manual' ? '等待手動配圖' : !s.draw.auto ? '自動出圖已關閉' : s.draw.engine === 'gpt' ? 'GPT 生圖每張都要花錢' : quote?.free === false || quote?.paid ? '這張圖預計會扣點' : quote?.free === null ? '當前連線無法確認免費額度' : '這張圖沒有自動生成') : '';
    const paidSource = state === 'idle' && s.draw.enabled && s.draw.mode !== 'manual' && s.draw.auto && backend.drawReady() &&
      (s.draw.engine === 'gpt' || quote?.free === false || quote?.free === null) ? storyDrawSource(s.draw) : '';
    const refNote = plan.pending ? '正在讀取角色參考圖' : quote?.referenceAnlas ? `${plan.name} · 參考圖額外 +${quote.referenceAnlas} Anlas` : '';
    const signature = JSON.stringify([refNote, paidSource, state, pic?.url, pic?.count, folded, waiting, job?.message, reason]);
    if (el.dataset.stttsRendered === signature) return;
    el.dataset.stttsRendered = signature;
    el.dataset.state = state;
    el.toggleAttribute('data-folded', state === 'done' && folded);
    if (state === 'done' && folded) {
      el.innerHTML = `<button type="button" class="sttts-pic-fold" data-sttts-pic-action="tap" aria-label="展開圖片，雙擊放大檢視"><span class="sttts-pic-fold-mark" aria-hidden="true">▸</span>圖片已收起${pic.count > 1 ? ` · ${pic.count} 個版本` : ''} · 點一下展開</button>`;
    } else if (state === 'done') {
      el.innerHTML = frame(`<button type="button" class="sttts-pic-zoom" data-sttts-pic-action="tap" aria-label="點一下收起，雙擊放大檢視${pic.count > 1 ? `（${pic.count} 個版本）` : ''}、參數和操作"><img src="${esc(pic.url)}" alt="${esc(tag.prompt)}" loading="lazy"></button>`);
    } else if (state === 'removed') {
      el.innerHTML = `<span class="sttts-pic-removed">圖片已刪除<button type="button" data-sttts-pic-action="draw">重新生成</button></span>`;
    } else if (state === 'generating') {
      // Redrawing keeps the current picture on screen with a small note over it.
      el.innerHTML = pic
        ? frame(`<button type="button" class="sttts-pic-zoom" data-sttts-pic-action="tap" aria-label="點一下收起，雙擊放大檢視"><img src="${esc(pic.url)}" alt="${esc(tag.prompt)}" loading="lazy"></button><span class="sttts-pic-note">${esc(waiting)}<button type="button" data-sttts-pic-action="cancel">取消</button></span>`)
        : frame(`<span class="sttts-pic-wait">${esc(waiting)}<br><button type="button" data-sttts-pic-action="cancel">取消</button></span>`);
    } else if (state === 'error') {
      el.innerHTML = frame(`<span class="sttts-pic-wait">${esc(job.message)}<br><button type="button" data-sttts-pic-action="draw">重試</button></span>`);
    } else {
      el.innerHTML = frame(`<span class="sttts-pic-wait">${esc([reason, refNote].filter(Boolean).join(' · '))}<br><button type="button" data-sttts-pic-action="draw">${paidSource ? '同意可能扣點並生成' : '點選生成'}</button></span>`);
      if (paidSource) paidButtons.set(el.querySelector('button'), {source: paidSource, plan});
    }
  }

  /** Fills every picture placeholder in the rendered chat. The tavern's sanitizer renames classes in messages
   *  (sttts-pic becomes custom-sttts-pic), so placeholders are found by their data attributes. */
  function decorate(currentMessage) {
    for (const element of document.querySelectorAll('#chat .mes[mesid]')) {
      const placeholders = element.querySelectorAll('[data-sttts-pic]');
      if (!placeholders.length) continue;
      const id = Number(element.getAttribute('mesid')), message = context().chat[id];
      if (!message || !currentMessage(id)) continue;
      const tags = parsePictures(message.mes);
      for (const el of placeholders) {
        if (el.dataset.stttsToken !== marker) continue;
        const tag = tags.find(t => t.hash === el.dataset.stttsHash);
        if (tag) fill(el, id, message, tag);
      }
    }
  }

  /** Handles clicks inside picture blocks. Returns true when the click was ours. */
  function click(event) {
    if (lateSecondTap(event)) return true;
    const button = event.target.closest('[data-sttts-pic-action]');
    const box = button?.closest('[data-sttts-pic]');
    if (!box || box.dataset.stttsToken !== marker) return false;
    event.preventDefault();
    const id = Number(box.closest('.mes[mesid]')?.getAttribute('mesid')), message = context().chat[id];
    const tag = message && parsePictures(message.mes).find(t => t.hash === box.dataset.stttsHash);
    if (!tag) return true;
    if (button.dataset.stttsPicAction === 'tap') tap(id, message, tag, button);
    else act(button.dataset.stttsPicAction, id, message, tag, button);
    return true;
  }
  /** One tap folds or unfolds; a second tap within DOUBLE_TAP opens the viewer instead. */
  function tap(id, message, tag, source) {
    const key = id + ':' + tag.hash;
    if (first && !first.done && first.key === key) {
      clearTimeout(first.timer);
      first = null;
      act('zoom', id, message, tag, source.closest('[data-sttts-pic]')?.querySelector('img') ? source : null);
      return;
    }
    if (first && !first.done) { clearTimeout(first.timer); toggle(first); }
    const t = first = {key, id, message, tag, was: folds.get(key) ?? settings().draw.fold, at: Date.now(), rect: source.getBoundingClientRect?.(), done: false};
    t.timer = setTimeout(() => toggle(t), DOUBLE_TAP);
  }
  function toggle(t) { t.done = true; act(t.was ? 'unfold' : 'fold', t.id, t.message, t.tag); }
  /** A second tap that came after the picture already folded or unfolded, on the spot where it was tapped first. */
  function lateSecondTap(event) {
    const t = first, r = t?.rect, x = event.clientX, y = event.clientY;
    if (!t?.done || Date.now() - t.at > SLOW_TAP || !r?.width || !(x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) return false;
    first = null;
    event.preventDefault();
    folds.set(t.key, t.was);
    scheduleRender();
    act('zoom', t.id, t.message, t.tag);
    return true;
  }
  function act(action, id, message, tag, source = null) {
    const pic = shown(message, tag.hash);
    if (action === 'draw' || action === 'redo') {
      const approval = paidButtons.get(source), paidSource = approval?.source;
      if (settings().draw.mode !== 'manual' && paidSource && paidSource === storyDrawSource(settings().draw) &&
          approval.plan === storyReferences(message, tag, inputsFor(settings(), tag, message.mes))) {
        const swipe = message.swipe_id;
        const valid = () => context().chat[id] === message && message.swipe_id === swipe && backend.drawReady() &&
          settings().draw.mode !== 'manual' && storyDrawSource(settings().draw) === paidSource && parsePictures(message.mes).some(t => t.hash === tag.hash);
        generate(id, tag, {permission: 'paid', valid});
      } else generate(id, tag, {interactive: true});
    }
    if (action === 'cancel') backend.drawQueue?.cancel?.(jobKey(id, tag));
    if (action === 'open') openDraw({...inputsFor(settings(), tag, message.mes), tag: tag.prompt, seed: pic?.seed});
    if (action === 'fold' || action === 'unfold') { folds.set(id + ':' + tag.hash, action === 'fold'); scheduleRender(); }
    if ((action === 'prev' || action === 'next') && pic) {
      keep(message, tag.hash, versionsOf(stored(message, tag.hash)), pic.index + (action === 'next' ? 1 : -1));
      saveSoon();
      scheduleRender();
    }
    if (action === 'zoom' && pic) {
      let viewer; const swipe=message.swipe_id;
      const list = versionsOf(stored(message, tag.hash));
      // Paging in the viewer also changes which version the chat shows.
      const pick = i => { if (i !== shown(message, tag.hash)?.index) { keep(message, tag.hash, list, i); saveSoon(); scheduleRender(); } };
      Promise.all([viewerCode(), Promise.resolve(backend.favoritePhotoIds?.()).catch(() => null)]).then(([{openImageViewer}, ids]) => (hearts = new Set(ids || []), viewer=openImageViewer({doc: document, from: source?.querySelector?.('img') || source,
        gallery: {items: list.map(v => ({src: v.url, alt: tag.prompt, info: pictureInfo(v, tag)})), index: pic.index, onIndex: pick},
        actions: [
          {label: i => list[i].photoId && hearts.has(list[i].photoId) ? '♥ 已收藏' : '♡ 收藏', run: i => toggleHeart(message, tag, list, i).then(() => false, error => { notice(error.message); return false; })},
          downloadAction(document, i => ({source: list[i].url, name: [(list[i].characters || []).join('、') || context()?.name2 || 'ST-iPhonie', list[i].seed].filter(v => v !== undefined && v !== '').join('_')}), notice),
          {label: '重畫', run: () => act('redo', id, message, tag)},
          {label: '改提示詞再畫', run: () => rewrite(id, tag).then(ok => ok ? undefined : false, error => { notice(error.message); return false; })},
          {label: '在繪圖中開啟', run: () => act('open', id, message, tag)},
          {label: '收起', run: () => act('fold', id, message, tag)},
          {label: '刪除這版', danger: true, run: i => { pick(i); return remove(id, tag).then(done => done ? undefined : false, error => { notice(error.message); return false; }); }},
          {label:'替換圖片',run:()=>replacePicture(storyPickerContext(document,notice),backend.api(),()=>viewer.close(),async photoId=>{
            const photo=await backend.library.getPhoto(photoId);
            if(!photo?.blob) throw Error('圖片已不存在');
            const url=await upload(photo.blob,'st-iphonie-'+Date.now());
            if(context().chat[id]!==message || message.swipe_id!==swipe || !parsePictures(message.mes).some(t=>t.hash===tag.hash)) {
              await removeFile(url).catch(()=>{});
              throw Error('正文已變化，請重新開啟插圖');
            }
            const versions=[...versionsOf(stored(message,tag.hash)),{url,photoId,at:Date.now(),prompt:tag.prompt}];
            const previous=stored(message,tag.hash);
            keep(message,tag.hash,versions,versions.length-1);
            const changed=stored(message,tag.hash);
            try { await context().saveChat(); }
            catch(error) {
              if(stored(message,tag.hash)===changed) message.extra.sttts_pics[tag.hash]=previous;
              throw error;
            }
            scheduleRender();
          }).run()}
        ]}))).catch(error => notice(error.message));
    }
    if (action === 'delete') remove(id, tag).catch(error => notice(error.message));
  }
  /** The 參數 panel of the viewer for one version. */
  function pictureInfo(v, tag) {
    return [
      ['模型', NAI_MODEL_NAMES?.[v.model] || v.model],
      ['尺寸', v.width && v.height ? `${v.width} × ${v.height}` : ''],
      ...(v.referenceRole ? [['參考角色', v.referenceRole]] : []),
      ['步數', v.steps],
      ['種子', v.seed],
      ['角色', v.characters ? (v.characters.length ? v.characters.join('、') : '沒有補角色外貌') : ''],
      ['畫於', v.at ? new Date(v.at).toLocaleString('zh-CN', {hour12: false}) : ''],
      ['出圖塊', tag.spec ? tag.body || '' : tag.prompt]
    ];
  }
  /** Deletes the version on screen (file and record). Returns false when the user cancels. */
  /** Reads a picture's English tags in Chinese ('translate'), or changes them the way the user says ('revise'), with the phone's text model. */
  async function tagText(text, mode, wish = '') {
    if (!String(text).trim()) throw Error('框裡是空的');
    const answer = tagTextAnswer(await backend.generateText(context(), {use: 'picture', prompt: tagTextRequest(settings(), text, mode, wish), plainText: true, trimNames: false, responseLength: Math.min(6000, 1500 + String(text).length * 3)}));
    if (!answer) throw Error('模型沒有回內容，再試一次');
    return answer;
  }
  /**
   * 改提示詞再畫: the tag's prompt (a whole block, or the tags) is changed in the message itself, so it stays changed,
   * and drawn again. The versions drawn before stay with it, to compare.
   */
  async function rewrite(id, tag) {
    const message = context().chat[id];
    if (!message || !parsePictures(message.mes).some(t => t.hash === tag.hash)) throw Error('這條訊息已經變了，找不到這張圖');
    const before = tag.spec ? tag.body : tag.prompt;
    const after = await editTags({doc: document, text: before, ask: tagText,
      about: tag.spec ? '整個出圖塊都能改：場景、角色、站位。改的會寫回正文裡，以後重畫也用它；之前畫的幾版還在，可以左右滑著比。' : '畫這張圖用的英文 tag。改的會寫回正文裡；之前畫的幾版還在，可以左右滑著比。'});
    const value = after?.trim();
    if (!value) return false;
    const now = context().chat[id];
    if (now !== message || !parsePictures(message.mes).some(t => t.hash === tag.hash)) throw Error('這條訊息已經變了，找不到這張圖');
    let fresh = tag;
    if (value !== before.trim()) {
      const segment = message.mes.slice(tag.start, tag.end), at = segment.indexOf(before);
      if (!before || at < 0) throw Error('沒在正文裡找到這張圖的提示詞');
      // In prompt="…" a double quote would end it; tags never need angle brackets.
      const delimiter = /\bprompt\s*=\s*(["'“])/i.exec(segment.slice(0, at))?.[1];
      const safe = tag.spec ? value.replace(/<\/?(?:i-img|img)(?=[\s/>])/gi, '') : value.replace(/[<>]/g, '').replace(delimiter === "'" ? /'/g : delimiter === '“' ? /”/g : /"/g, delimiter === "'" ? '’' : "'");
      const proposed = message.mes.slice(0, tag.start) + segment.slice(0, at) + safe + segment.slice(at + before.length) + message.mes.slice(tag.end);
      fresh = parsePictures(proposed).find(t => t.index === tag.index);
      if (!fresh) throw Error('改完認不出這張圖了，檢查一下格式');
      message.mes = proposed;
      if (Array.isArray(message.swipes) && Number.isInteger(message.swipe_id) && message.swipes[message.swipe_id] != null) message.swipes[message.swipe_id] = proposed;
      const record = stored(message, tag.hash);
      if (record && fresh.hash !== tag.hash) { message.extra.sttts_pics[fresh.hash] = record; delete message.extra.sttts_pics[tag.hash]; }
      await context().saveChat();
      redrawMessage(id, message);
      scheduleRender();
    }
    generate(id, fresh, {interactive: true});
    return true;
  }
  async function remove(id, tag) {
    const message = context().chat[id], pic = shown(message, tag.hash);
    const others = pic ? pic.count - 1 : 0;
    if (!pic || !globalThis.confirm(`刪除這張圖？圖片檔案也會從酒館刪除。${others ? `這個標籤還有 ${others} 個別的版本。` : '之後可以點“重新生成”再畫。'}`)) return false;
    await removeFile(pic.url);
    const list = versionsOf(stored(message, tag.hash)).filter((_, i) => i !== pic.index);
    keep(message, tag.hash, list, pic.index - 1);
    await context().saveChat();
    scheduleRender();
    return true;
  }
  /** Pictures stored in the open chat, counting every version. */
  function pictureStats() {
    let count = 0;
    for (const m of context()?.chat || []) for (const record of Object.values(m?.extra?.sttts_pics || {})) count += versionsOf(record).length;
    return {count};
  }
  /** Deletes every picture (all versions) of the open chat from the tavern; their tags show "點選生成" again. */
  async function clearPictures() {
    const ctx = context();
    let count = 0, failed = 0;
    for (const m of ctx.chat || []) {
      const pics = m?.extra?.sttts_pics;
      if (!pics) continue;
      for (const record of Object.values(pics)) for (const version of versionsOf(record)) {
        try { await removeFile(version.url); count++; } catch { failed++; }
      }
      delete m.extra.sttts_pics;
    }
    await ctx.saveChat();
    scheduleRender();
    return {count, failed};
  }

  // ---------- Bridge helpers for the phone ----------
  function recentMessages(limit = 8) {
    const chat = context().chat, rows = [];
    for (let id = chat.length - 1; id >= 0 && rows.length < limit; id--) {
      const m = chat[id];
      if (!m || m.is_system) continue;
      rows.push({id, name: m.name || (m.is_user ? '我' : '角色'), user: !!m.is_user, preview: String(m.mes || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').slice(0, 60)});
    }
    return rows;
  }
  async function insertImage(id, photoId) {
    const ctx = context(), message = ctx.chat[id];
    if (!message) throw Error('這條訊息已經不存在');
    const photo = await backend.library.getPhoto(photoId);
    if (!photo) throw Error('圖片已不在相簿中');
    const url = await upload(photo.blob, 'st-iphonie-' + Date.now());
    message.extra ??= {};
    if (!Array.isArray(message.extra.media)) message.extra.media = [];
    message.extra.inline_image = !(message.extra.media.length && !message.extra.inline_image);
    message.extra.media.push({url, type: 'image', title: photo.name, source: 'generated'});
    message.extra.media_index = message.extra.media.length - 1;
    const element = globalThis.$?.(`#chat .mes[mesid="${id}"]`);
    if (element?.length && ctx.appendMediaToMessage) ctx.appendMediaToMessage(message, element);
    await ctx.saveChat();
    return {id, url};
  }
  /** One selected scene, inserted only after its original paragraph and only in its original reply version. */
  async function drawSelection({snap, text, end, context: nearby = ''}) {
    const ctx=context(), message=ctx.chat[snap.id], chat=ctx.getCurrentChatId?.()??ctx.chatId;
    const guard=backend.spaceGuard?.() || (()=>true);
    const valid=()=>guard() && chat===snap.chat && (context().getCurrentChatId?.()??context().chatId)===chat && context().chat[snap.id]===message && message===snap.message && message?.mes===snap.raw && message?.swipe_id===snap.swipe;
    if(!valid() || !text?.trim() || !Number.isInteger(end) || end<0 || end>snap.raw.length)throw Error('正文已經變化，請重新選擇文字');
    if(selectionJobs.has(message))throw Error('正在為這條回覆的選段生圖');
    const old=parsePictures(snap.raw);
    if(afterReplies.get(message)?.running || planning.has(snap.id) || old.some(t=>jobs.get(jobKey(snap.id,t))?.state==='generating'))throw Error('這條回覆正在處理，請稍後再試');
    selectionJobs.add(message);
    try {
      const source = storyDrawSource(settings().draw);
      const withStoryRef = settings().draw.engine === 'nai' && settings().draw.storyNaiRef;
      let permission = withStoryRef ? null : await allowed(true);
      if (!withStoryRef && !permission) return;
      if(!valid())throw Error('正文已經變化，請重新選擇文字');
      notice('正在為選中文字構思畫面……');
      const state=settings(), prompt=selectionRequest(state,{text,nearby,only:castNow()});
      const reply=await backend.generateText(ctx,{use:'picture',prompt,plainText:true,trimNames:false,responseLength:promptLength(state)});
      if(!valid())throw Error('正文已經變化，舊的選段任務已停止');
      const block=selectionBlock(state,reply);
      const addition='\n\n'+block+'\n', raw=snap.raw.slice(0,end)+addition+snap.raw.slice(end), tags=parsePictures(raw), tag=tags.find(t=>t.start===end+2);
      if(!tag)throw Error('這次提示詞無法作為正文圖片儲存');
      const inputs=inputsFor(settings(),tag,raw);
      const plan=storyReferences(message, tag, inputs);
      await plan.ready;
      const current=()=>valid() && storyDrawSource(settings().draw)===source && (!plan.key || settings().draw.storyNaiRef);
      if (!current()) return;
      permission ??= await allowed(true, inputs.params, '', plan.refs);
      if (!permission || !current()) return;
      const result=await backend.generateImage({...inputs,refs:plan.refs,valid:current,allowPaid:permission==='paid',name:'chat',key:'selection:'+snap.id+':'+end,label:'選段生圖 · '+text.slice(0,24)});
      if(!valid()){notice('正文已變化，生成的圖片已保留在相簿，沒有插入舊位置');return;}
      const url=await upload(result.blob,'st-iphonie-'+Date.now());
      if(!valid()){notice('正文已變化，生成的圖片已保留在相簿，沒有插入舊位置');return;}
      const previous=structuredClone(message.extra?.sttts_pics||{}),pics={...previous};
      for(const t of old)delete pics[t.hash];
      for(const t of old){const next=tags.find(n=>n.start===t.start+(t.start>=end?addition.length:0));if(next && previous[t.hash])pics[next.hash]=previous[t.hash];}
      pics[tag.hash]={versions:[{url,photoId:result.photoId,seed:result.seed,width:result.params.width,height:result.params.height,model:result.params.model,prompt:tag.prompt,characters:inputs.names,referenceRole:plan.name,at:Date.now()}],index:0};
      message.mes=raw;message.extra??={};message.extra.sttts_pics=pics;
      if(Array.isArray(message.swipes))message.swipes[message.swipe_id??0]=raw;
      try{await context().saveChat();}catch(error){
        if(context().chat[snap.id]===message && message.mes===raw){message.mes=snap.raw;message.extra.sttts_pics=previous;if(Array.isArray(message.swipes))message.swipes[snap.swipe??0]=snap.raw;}
        throw Error('圖片已保留在相簿，但正文儲存失敗：'+error.message);
      }
      if(context().chat[snap.id]===message)redrawMessage(snap.id,message);
      scheduleRender();
    } finally {selectionJobs.delete(message);}
  }
  async function suggestPrompt() {
    // The same text model as everything else in the phone (引擎 → 文字模型): the tavern's model without its story
    // preset, or the custom API. The tavern's quiet generation would carry the whole story preset, and with it a
    // chain of thought or XML template the model then writes out.
    const ctx = context(), chat = ctx.chat || [];
    const prompt = suggestRequest(settings(), {before: before(chat.length, 6), only: castNow()});
    const reply = await backend.generateText(ctx, {use: 'picture', prompt, plainText: true, trimNames: false, responseLength: promptLength(settings())});
    const result = readSuggestion(settings(), reply);
    if (!result.prompt) throw Error('模型沒有寫出提示詞，再試一次');
    return withCount(result);
  }
  /**
   * A line written up to the NovelAI budget. Models cannot count tokens and often stop at half: the line is counted
   * with NovelAI's own tokenizer and, while it holds less than three quarters of the room, the model is asked (twice at
   * most) to add detail. A longer answer that would go over the limit is not taken. {prompt, people, tokens, budget}.
   */
  /** The line with how many NovelAI tokens it holds, and the room it had ({tokens, budget}; none without NovelAI). */
  async function withCount(result, cast = []) { return fillUp(null, result, cast); }
  async function fillUp(prompt, first, cast = []) {
    const s = settings(), b = s.draw?.engine === 'nai' ? tokenBudget(s.draw.params?.model) : null;
    if (!b) return first;
    let count = estimateTokens;
    try { count = await loadCounter(b.kind); } catch { /* no tokenizer: estimated */ }
    const n = budgetNumbers(s);
    if (!n) return first;
    // The looks of the people already in 角色 come out of the same room.
    const looks = s.routes.filter(r => r.appearance?.trim() && cast.some(c => sameName(c, r.name))).reduce((sum, r) => sum + countField(count, r.appearance), 0);
    const left = Math.max(0, n.left - looks);
    let result = first, used = countField(count, first.prompt), messages = prompt;
    for (let round = 0; prompt && round < 2 && used < left * 0.75; round++) {
      messages = fillUpRequest(messages, {prompts: s.promptRules, line: result.prompt, people: result.people, used, left, tags: Math.floor((left - used) / tagCost(count)), sentences: sentenceCount(s)});
      let more;
      try { more = readSuggestion(s, await backend.generateText(context(), {use: 'picture', prompt: messages, plainText: true, trimNames: false, responseLength: promptLength(s)})); } catch { break; }
      const now = countField(count, more.prompt);
      if (!more.prompt || now <= used || now > left) break;
      result = {prompt: more.prompt, people: [...new Set([...result.people, ...more.people])]};
      used = now;
    }
    return {...result, tokens: used, budget: left};
  }
  /** 幫我寫: a prompt line for what the user describes (a few words, Chinese is fine). */
  async function writePrompt(idea, cast = [], {explicitCast = false, describedLook = ''} = {}) {
    if (!String(idea || '').trim()) throw Error('先說說想畫什麼');
    const names = (Array.isArray(cast) ? cast : []).map(String).slice(0, 8), prompt = writeRequest(settings(), {idea, cast: names, only: explicitCast ? [] : castNow(), explicitCast, describedLook: String(describedLook || '').trim().slice(0, 1500)});
    const reply = await backend.generateText(context(), {use: 'picture', prompt, plainText: true, trimNames: false, responseLength: promptLength(settings())});
    const result = readSuggestion(settings(), reply);
    if (!result.prompt) throw Error('模型沒有寫出提示詞，再試一次');
    // Filled up to the limit only when the idea asks for it; otherwise a precise line of whatever length it takes.
    return /寫滿|填滿|上限|儘量(多|長|詳細)|越(多|長)越好|\d{3,4}\s*token/i.test(String(idea)) ? fillUp(prompt, result, names) : withCount(result, names);
  }
  const subscriptionLabel = sub => sub ? `${TIER_NAMES[sub.tier] || '未知檔位'} · Anlas ${sub.anlas}` : '';

  /** The newest reply from a character: plan its pictures again ('separate') and queue them. */
  async function planLatest() {
    const chat = context().chat;
    for (let id = chat.length - 1; id >= 0; id--) {
      const m = chat[id];
      if (!m || m.is_user || m.is_system) continue;
      if (settings().draw.mode === 'manual') return drawMessage(id);
      const done = await planPictures(id, {force: true});
      if (done) { registerAppearances(context().chat[id]); if (settings().draw.auto) await autoPictures(id); }
      return done;
    }
    throw Error('聊天裡還沒有角色的回覆');
  }
  /** A reply from a character (給這層樓配音): voice its lines again with 回覆後單獨配音's request, replacing the ones there. */
  async function voiceMessage(id) {
    const current = context().chat[id], task = current && afterReplies.get(current);
    if (task?.running) {
      const selected = replyRevision(context, id, settings().narration, () => backend.closed ? null : backend.space);
      const done = await task.promise.catch(() => null);
      const now = selected?.current();
      if (!now || (!selected.target() && !(done?.written && task.revision.current() === now && task.raw === now.mes))) throw Error('樓層內容已變化，請重新選擇');
      if (done?.voiced) return done.voiced;
    }
    const m = context().chat[id];
    if (!m || m.is_user || m.is_system) throw Error('這層樓不是角色的回覆');
    if (!voice) throw Error('配音沒有開');
    // Strip only the working text; the live reply stays intact until a valid answer is committed.
    const {voiced, skipped} = await planReply(id, {voiced: true, pictured: false, revoice: !!voice.has(m.mes)});
    if (skipped) throw Error('樓層內容已變化，請重新選擇');
    return voiced;
  }
  /** The newest reply from a character: voice its lines again (設定 → 正文 → 正文語音 → 給最新回覆配音). */
  async function voiceLatest() {
    const chat = context().chat;
    for (let id = chat.length - 1; id >= 0; id--) {
      const m = chat[id];
      if (!m || m.is_user || m.is_system) continue;
      return voiceMessage(id);
    }
    throw Error('聊天裡還沒有角色的回覆');
  }

  async function drawMessage(id) {
    const message = context().chat[id];
    if (!storyReply(message)) throw Error('找不到這層樓的回覆');
    if (!backend.drawReady()) throw Error('請先在小手機的繪圖 App 配好繪圖介面');
    const swipe = message.swipe_id;
    if (!parsePictures(message.mes).length && !await planPictures(id)) return false;
    if (context().chat[id] !== message || message.swipe_id !== swipe) return false;
    if (settings().draw.mode === 'manual') registerAppearances(message);
    const raw = message.mes, draw = settings().draw, source = storyDrawSource(draw), useRef = !!draw.storyNaiRef;
    const valid = () => context().chat[id] === message && message.swipe_id === swipe && message.mes === raw &&
      storyDrawSource(settings().draw) === source && !!settings().draw.storyNaiRef === useRef;
    const tags = parsePictures(raw).filter(tag => !shown(message, tag.hash));
    if (!tags.length) { notice('這層樓的圖片已經生成'); return false; }
    const shots = [];
    for (const tag of tags) {
      const inputs = inputsFor(settings(), tag, raw), plan = storyReferences(message, tag, inputs);
      await plan.ready;
      if (!valid()) return false;
      shots.push({tag, inputs, plan});
    }
    if (draw.engine === 'nai') try { await backend.naiSubscription(); } catch { /* unknown cost also needs consent */ }
    if (!valid()) return false;
    const quotes = shots.map(({inputs, plan}) => backend.drawQuote(inputs.params, {refs:plan.refs}));
    const paid = quotes.filter(q => q.free !== true || q.paid).length;
    const refCost = quotes.reduce((total, q) => total + (q.referenceAnlas || 0), 0);
    if (paid && !globalThis.confirm(`共生成 ${shots.length} 張，其中 ${paid} 張可能扣費。${refCost ? '參考圖合計額外 +' + refCost + ' Anlas。' : ''}確定生成嗎？`)) return false;
    for (const [i, {tag}] of shots.entries()) {
      if (!valid()) break;
      await generate(id, tag, {permission:quotes[i].free === true && !quotes[i].paid ? 'free' : 'paid', valid, prepared:shots[i]});
    }
    return true;
  }
  return {drawFor, tagText, drawSelection, drawMessage, prepareReply, decorate, click, autoPictures, planPictures, planLatest, voiceLatest, voiceMessage, registerAppearances, recentMessages, insertImage, suggestPrompt, writePrompt, subscriptionLabel, pictureStats, clearPictures};
}
