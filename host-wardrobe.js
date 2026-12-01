// 衣櫃, tavern side (core/wardrobe.js): a photo of clothes recognized by a model that sees, an outfit put together, a
// 試穿圖 drawn (paid only when the phone asked), what was put on told to the next story reply once, and the story's
// hidden <outfit> lines followed (who wears what now), with no request of their own.
import {recognizeRequest, parseRecognition, recognizeBatchRequest, parseRecognitionBatch, WARDROBE_RECOGNITION_MAX, WARDROBE_PHOTO_MAX, wardrobePhotos, wornClothingTags, suggestRequest, cleanOutfit, splitRequest, parseSplit, wearText, outfitRule, parseOutfits, ownerKey, ownerName, sameWardrobeDrawing, WARDROBE_DRAW_MAX, WARDROBE_LIMITS, detailedOutfitRule, detailedOutfits, applyDetailedOutfit, clothing} from './core/wardrobe.js';
import {genderOf, pictureInputs, photoPicture, descriptionTagsRequest, englishTagsAnswer, hasEnglishTags, tagTextAnswer} from './core/draw.js';
import {findRoute} from './core/routes.js';
import {plainStory} from './core/chat.js';
import {activeText} from './core/llm.js';
import {requestAssistantText, hasCompletionService, loadCompletionModule} from './host-assistant.js';
import {pictureUrl} from './host-chat.js';
import {naiFeatures} from './core/novelai.js';

// onChange (0.9.35, 衣櫃 × 聊天): told whose clothes a story reply changed ([{name, text}], roles only), after they are kept.
export function createWardrobeHost({context, settings, backend, notice = () => {}, ask = requestAssistantText, loadCompletion = loadCompletionModule, picture = pictureUrl, onChange = () => {}, cutout = async blob => (await import('./ui/cutout-editor.js')).automaticCutout(blob)}) {
  const userName = () => context()?.name1 || '我';
  /** Whether the text model sees pictures (a tavern connection when the tavern says so; a custom one is tried). */
  async function sees(ctx = context()) {
    if (activeText(settings().text).source === 'custom') return true;
    if (!hasCompletionService(ctx)) return false;
    try { return !!(await loadCompletion()).isImageInliningSupported?.(); } catch { return false; }
  }
  const itemError = message => Object.assign(Error(message), {code: 'ITEM'});
  /** Describe a staged or saved photo without writing to the wardrobe. */
  async function categories() { return (await backend.wardrobe()).categories; }
  async function inspect({photoId, photoIds, blob, blobs} = {}) {
    const ctx = context();
    if (!await sees(ctx)) throw Error('現在的文字模型看不了圖片：換一個能看圖的模型，或者自己寫描述');
    const list = [];
    if (Array.isArray(blobs)) {
      for (const b of blobs) if (b) list.push(b);
    } else if (blob) {
      list.push(blob);
    }
    const ids = Array.isArray(photoIds) ? photoIds : photoId ? [photoId] : [];
    for (const id of ids) {
      if (!id || list.length >= WARDROBE_PHOTO_MAX) break;
      const got = (await backend.library.getPhoto(id))?.blob;
      if (got) list.push(got);
    }
    const chosen = list.slice(0, WARDROBE_PHOTO_MAX);
    if (!chosen.length) throw itemError('這張照片已經不在相簿裡了');
    const current = settings();
    const choices = await categories();
    const urls = await Promise.all(chosen.map(item => picture(item)));
    const got = parseRecognition(await ask(ctx, backend, current, recognizeRequest(urls.length === 1 ? urls[0] : urls, current.promptRules, choices), {label: '衣櫃 · 識別', use: 'wardrobe'}), choices);
    if (!got.description) throw itemError('模型沒說出這件衣服是什麼樣的：再試一次，或者自己寫描述');
    return got;
  }
  async function recognize(itemId, {onlyEmpty = false} = {}) {
    const item = (await backend.wardrobe()).items.find(x => x.id === itemId);
    const photos = wardrobePhotos(item);
    if (!photos.length) throw itemError('這件衣服沒有照片');
    if (onlyEmpty && item.description) return item;
    const got = await inspect({photoIds: photos});
    return saveRecognition(item, got);
  }
  async function saveRecognition(item, got) {
    const latest = (await backend.wardrobe()).items.find(x => x.id === item.id);
    if (!latest || latest.updatedAt !== item.updatedAt || JSON.stringify(wardrobePhotos(latest)) !== JSON.stringify(wardrobePhotos(item))) throw itemError('識別時衣物已編輯或移除，結果沒有寫入');
    return backend.saveWardrobeItem({...latest, name: got.name || latest.name, category: got.category || latest.category, description: got.description, ...(latest.shared && !latest.cut && got.cut ? {cut:got.cut} : {}), recognized: true});
  }
  async function recognizeBatch(ids) {
    const ctx = context(), current = settings();
    if (!await sees(ctx)) throw Error('現在的文字模型看不了圖片，可以自己填寫描述');
    const all = (await backend.wardrobe()).items;
    const items = [...new Set(ids)].slice(0, WARDROBE_RECOGNITION_MAX).map(id => all.find(item => item.id === id)).filter(item => item?.photoId && !item.description);
    const inputs = [];
    for (const item of items) {
      const row = await backend.library.getPhoto(item.photoId);
      if (row?.blob) inputs.push({item, image:await picture(row.blob)});
    }
    if (!inputs.length) return [];
    const choices = await categories();
    const result = parseRecognitionBatch(await ask(ctx, backend, current, recognizeBatchRequest(inputs.map(x => x.image), current.promptRules, choices), {label:'衣櫃 · 批次識別', use:'wardrobe'}), inputs.length, choices);
    const done = [];
    for (const [index, got] of result) {
      try { done.push((await saveRecognition(inputs[index].item, got)).id); }
      catch (error) { if (error.code !== 'ITEM') throw error; }
    }
    return done;
  }
  /** What the story is at now, briefly (the last two replies), so an outfit fits the scene. */
  const scene = ctx => (ctx?.chat || []).filter(m => !m.is_user && !m.is_system && typeof m.mes === 'string').slice(-2).map(m => plainStory(m.mes, [], settings().narration)).join(' ').slice(-600);
  /** An outfit put together for someone: from the 衣櫃 (the pieces picked, else all with words) or designed from a wish. */
  async function suggest({owner, mode = 'closet', wish = '', itemIds = [], includeItems = false} = {}) {
    const ctx = context(), {items, wears} = await backend.wardrobe();
    const pool = items.filter(x => (x.owner===owner || x.shared && itemIds.includes(x.id)) && x.description && (!itemIds.length || itemIds.includes(x.id)));
    if (mode === 'closet' && !pool.length) throw Error('衣櫃裡還沒有寫了描述的衣服：先放幾件進來，或者換成「自由設計」');
    if (mode !== 'closet' && !String(wish).trim()) throw Error('先寫下想要什麼樣的');
    const identify = includeItems && mode === 'closet';
    const prompt = suggestRequest({prompts: settings().promptRules, wearer: ownerName(owner, userName()), mode, wish, pool,
      last: wears.find(w => w.owner === owner)?.text || '', scene: scene(ctx), identify});
    const raw = await backend.generateText(ctx, {use:'wardrobe', prompt, plainText:true, trimNames:false, responseLength:identify ? 1700 : 1400});
    let text = cleanOutfit(raw), usedItems = [];
    if (identify) {
      const answer = String(raw ?? '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').trim();
      if (answer.includes('{')) {
        try {
          const outfit = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
          text = cleanOutfit(typeof outfit?.text === 'string' ? outfit.text : '');
          usedItems = [...new Set(Array.isArray(outfit?.items) ? outfit.items : [])].flatMap(index =>
            Number.isInteger(index) && index >= 1 && index <= WARDROBE_LIMITS.pool && pool[index - 1] ? [pool[index - 1].id] : []);
        } catch { /* Some custom presets reply in plain prose. */ }
      }
    }
    if (!text) throw Error('模型沒搭出來，再試一次');
    return includeItems ? {text, items:usedItems} : text;
  }
  /**
   * 存成一套 (0.9.33): kept with the pieces it is made of. Designed freely, it is split into pieces first (one request), and
   * they go into the 衣櫃 as words (one already there, the same name and words, is used again); from the 衣櫃, the pieces
   * picked. The same words kept again are not kept twice: {again: true}. Answers {set, added}.
   */
  async function saveOutfit({owner, text, mode = 'closet', itemIds = [], photoId = '', pieces: recorded, tags, recordedAt} = {}) {
    const words = cleanOutfit(text);
    if (!words) throw Error('先搭一套');
    const {items, sets} = await backend.wardrobe(), same = sets.find(s => s.owner === owner && (recordedAt ? s.recordedAt === recordedAt : s.description === words.slice(0, WARDROBE_LIMITS.wear)));
    if (same) {
      const changes = {...(photoId && same.photoId !== photoId ? {photoId} : {}), ...(tags && !same.tags ? {tags} : {})};
      return {set: Object.keys(changes).length ? await backend.saveWardrobeSet({id:same.id, ...changes}) : same, added:0, again:true};
    }
    let ids = itemIds.filter(id => items.some(x => x.id === id && (x.owner===owner || x.shared))), added = 0;
    if (mode === 'free' || Array.isArray(recorded)) {
      let pieces;
      if (Array.isArray(recorded)) pieces = clothing(recorded);
      else {
        const choices = await categories();
        pieces = parseSplit(await backend.generateText(context(), {use:'wardrobe', prompt:splitRequest(words, settings().promptRules, choices),
          plainText:true, trimNames:false, responseLength:4500}), choices);
      }
      if (!pieces.length && mode === 'free') throw Error('模型沒把這套拆成單件衣服，再試一次');
      ids = [];
      for (const piece of pieces) {
        const kept = piece.itemId ? items.find(x => x.id === piece.itemId && (x.owner === owner || x.shared))
          : items.find(x => (x.owner === owner || !Array.isArray(recorded) && x.shared) && x.name === piece.name && x.description === piece.description);
        if (kept) { ids.push(kept.id); continue; }
        const {name, category, description, tags} = piece;
        ids.push((await backend.saveWardrobeItem({owner, name, category, description, naiTags:tags})).id);
        added++;
      }
    }
    const set = await backend.saveWardrobeSet({owner, name: `搭配 ${sets.length + 1}`, description: words, photoId, items: [...new Set(ids)], tags, recordedAt});
    return {set, added, again: false};
  }
  /**
   * 試穿圖: someone drawn wearing it, with their saved look (角色 App). A picture that costs money is only drawn when
   * allowPaid (the phone asks first): before that not even the words for its tags are spent. The picture goes to the album.
   */
  let lastTryOnTags;
  async function tryOn({owner, text, tags: savedTags, allowPaid = false} = {}) {
    if (!backend.drawReady()) throw Error(backend.drawMissing() || '還沒有設定繪圖引擎');
    const name = ownerName(owner, userName()), outfit = String(text || '').trim();
    if (!outfit) throw Error('先搭一套');
    const paid = () => Object.assign(Error(backend.paidPrompt().note), {code: 'PAID', prompt: backend.paidPrompt()});
    if (!allowPaid && backend.drawQuote?.()?.free === false) throw paid();
    const current = backend.seen || settings(), role = findRoute(current.routes, name);
    const fixed = !!(role?.appearance?.trim() || role?.ref);
    const words = fixed ? outfit : `${name}，${outfit}`;
    const instructions = fixed
      ? '本次只轉換當前衣著的可見細節。角色外貌會另外注入，請勿生成角色名、原作名、髮型、膚色、體貌、姿勢或人數標籤。'
      : '畫面裡是一位人物穿著這套衣服，保留衣著描述的細節。已有作品中的人物可用英文角色識別標籤。';
    const tagKey = JSON.stringify([owner, words, instructions]);
    let tags = englishTagsAnswer(savedTags) || (lastTryOnTags?.key === tagKey ? lastTryOnTags.tags : '');
    if (!tags) {
      const prompt = descriptionTagsRequest(current, words, {instructions});
      tags = englishTagsAnswer(await backend.generateText(context(), {use:'picture', prompt, plainText:true, trimNames:false, responseLength:Math.min(6000, 1500 + words.length * 3)}));
      if (!tags) throw Error('文字模型沒有返回試穿圖的英文繪圖標籤，再試一次');
      lastTryOnTags = {key:tagKey, tags};
    }
    const picture = fixed
      ? {spec:{tags:[genderOf(role.appearance) ? '1' + genderOf(role.appearance) : '', 'solo', 'full body'].filter(Boolean).join(', '), cast:[{name:role.name, tags}]}}
      : photoPicture(current, {text:words, tags, owner:name, names:[...current.routes.map(r => r.name), userName()]});
    const input = pictureInputs(current, picture, '');
    try { return (await backend.generateImage({...input, allowPaid, name: `衣櫃試穿-${name}`, key: `wardrobe:${owner}:${Date.now()}`, label: `衣櫃 · ${name}`})).photoId; }
    catch (error) { if (error?.code === 'PAID') throw paid(); throw error; }
  }

  /**
   * Who is in the story just now (0.9.33, for the row of faces when there are many): the user and the roles named or
   * speaking in the last few messages, as 衣櫃 owners.
   */
  function present() {
    const ctx = context(), text = (ctx?.chat || []).filter(m => !m.is_system && typeof m.mes === 'string').slice(-6).map(m => `${m.name || ''}\n${m.mes}`).join('\n');
    if (!text) return [];
    const user = userName(), names = [...new Set(settings().routes.map(r => r.name).filter(n => n && n !== user))];
    return [...(text.includes(user) ? ['me'] : []), ...names.filter(n => text.includes(n)).map(ownerKey)];
  }
  const storyKey = () => {
    const ctx = context(), chat = ctx?.getCurrentChatId?.() ?? ctx?.chatId;
    return chat ? JSON.stringify([ctx?.groupId ?? ctx?.characters?.[ctx?.characterId]?.avatar ?? ctx?.name2 ?? '', chat]) : '';
  };
  let story = {key:'', enabled:false};
  async function storySettings(enabled) {
    const key = storyKey();
    if (!key || !backend.wardrobeStory) return {available:false, enabled:false};
    const on = await backend.wardrobeStory(key, enabled);
    if (key === storyKey()) story = {key, enabled:on};
    return {available:key === storyKey(), enabled:on};
  }
  // What inject() needs at once (it cannot wait): the outfits put on and not yet told, and who has a 衣櫃 here.
  let cache = {pending: [], owners: [], wardrobe: {items: [], sets: [], wears: []}, loaded: false};
  function refresh() {
    Promise.resolve().then(() => backend.wardrobe()).then(w => {
      const known = new Set(['me', ...settings().routes.map(r => ownerKey(r.name))]);
      const owners = [...new Set([...w.items, ...w.sets, ...w.wears].map(d => d.owner))].filter(o => known.has(o));
      cache = {pending: w.wears.filter(x => x.pending), owners, wardrobe: w, loaded: true};
    }).catch(() => {});
  }
  refresh();
  backend.subscribe?.(event => { if (event?.type === 'wardrobe' || event?.type === 'partition') refresh(); });
  /** Explicit English drawing tags for everyone currently wearing tagged clothes/sets, keyed by role name. */
  function clothingTags() {
    if (!cache.loaded) refresh();
    const user = userName(), out = Object.create(null);
    for (const wear of cache.wardrobe?.wears || []) {
      const tags = wornClothingTags(cache.wardrobe, wear.owner);
      const name = ownerName(wear.owner, user);
      if (tags && name) out[name] = tags;
    }
    return out;
  }
  /**
   * For a story request: what was put on (told once — a real reply uses it up; a dry run or a quiet one does not) and,
   * while the 衣櫃 is in use, the rule that has the story say when someone's clothes change.
   */
  function storyPlan(type, dryRun) {
    if (!cache.loaded) refresh();
    const user = userName(), out = [];
    if (cache.pending.length) {
      out.push({key: 'sttts.entry.wardrobe', text: wearText(cache.pending, user, settings().promptRules), position: 1, depth: 1, role: 0});
      if (type && !['quiet', 'impersonate'].includes(type) && !dryRun) {
        const used = cache.pending;
        cache = {...cache, pending: []};
        backend.takeWardrobeWear().then(() => notice(`${used.map(w => ownerName(w.owner, user)).join('、')}的衣著帶進這次正文了`)).catch(() => {});
      }
    }
    const detail = story.enabled && story.key === storyKey() && !['quiet', 'impersonate'].includes(type);
    const names = detail ? [...new Set([user, ...settings().routes.map(r => r.name)])] : cache.owners.map(o => ownerName(o, user));
    const rule = (detail ? detailedOutfitRule : outfitRule)(names, settings().promptRules);
    if (rule) out.push({key: 'sttts.entry.outfit', text: rule, position: 1, depth: 1, role: 0});
    return out;
  }
  /** A story reply's <outfit> lines: who wears what now (the user by their name, roles by theirs; anyone else is left out). */
  async function storyReplied(id) {
    const ctx = context(), index = Number.isInteger(Number(id)) ? Number(id) : (ctx?.chat?.length || 0) - 1, m = ctx?.chat?.[index];
    if (!m || m.is_user || m.is_system || typeof m.mes !== 'string') return 0;
    const key = storyKey();
    if (key !== story.key) await storySettings();
    const detail = story.enabled && story.key === key;
    const detailed = detail ? detailedOutfits(m.mes) : [];
    const found = [...parseOutfits(m.mes).filter(w => !detailed.some(x => x.name === w.name)), ...detailed];
    if (!found.length) return 0;
    const user = userName(), roles = new Set(settings().routes.map(r => r.name)), news = [];
    let changed = 0;
    for (const record of found) {
      const {name} = record;
      const owner = name === user ? 'me' : roles.has(name) ? ownerKey(name) : '';
      if (!owner) continue;
      try {
        const before = (await backend.wardrobe(owner)).wears[0];
        const current = context()?.chat?.[index];
        if (current?.mes !== m.mes || current?.swipe_id !== m.swipe_id || key !== storyKey()) break;
        const next = record.pieces ? applyDetailedOutfit(before, record) : {
          ...(before?.text === record.text ? before : {}), text:record.text,
        };
        if (!next) continue;
        await backend.setWardrobeWear({...next, owner, from: 'story'}); changed++;
        if (owner !== 'me' && (before?.text || '').trim() !== next.text.trim()) news.push({name, text:next.text});
      } catch { /* not worth interrupting the story */ }
    }
    if (news.length) { try { onChange(news); } catch { /* the phone's own business */ } }
    return changed;
  }
  const drawingItems = new Set();
  async function drawItem({id, allowPaid = false} = {}) {
    if (drawingItems.has(id)) throw Error('這件衣服正在畫');
    if (!backend.drawReady()) throw Error(backend.drawMissing() || '還沒有設定繪圖引擎');
    drawingItems.add(id);
    try {
      const item = (await backend.wardrobe()).items.find(x => x.id === id);
      if (!item) throw Error('這件衣服已不在衣櫃裡');
      if (!allowPaid && backend.drawQuote?.()?.free === false) throw Object.assign(Error('畫衣服需要確認費用'), {code: 'PAID'});
      const s = settings(), nai = s.draw.engine === 'nai';
      let tags = nai && hasEnglishTags(item.naiTags) ? item.naiTags : '';
      if (!tags) {
        const words = `衣服單品，無人物，不要模特、身體或人臺。平鋪或掛拍，純色背景。名字：${item.name}；分類：${item.category}；描述：${item.description}`;
        const prompt = descriptionTagsRequest(s, words, {instructions: '只畫這一件衣物。保留接縫、包邊、扣件和可見內裡，不加其他衣物或人體。'});
        tags = englishTagsAnswer(await backend.generateText(context(), {use:'picture', prompt, plainText:true, trimNames:false, responseLength:2000})).slice(0, 3000);
        if (!tags) throw Error('文字模型沒有返回衣物的英文繪圖標籤，再試一次');
        if (nai && !await backend.updateWardrobeDrawing(item, {naiTags:tags})) throw Error('單品已修改或移除，請重新整理後再試');
      }
      const saved = await paintItem(item, tags, s, allowPaid);
      if (!saved) throw Error('單品已修改或移除，生成的圖片留在相簿');
      return saved;
    } finally { drawingItems.delete(id); }
  }
  async function paintItem(item, tags, s, allowPaid) {
    if (settings().draw.engine !== s.draw.engine) throw Error('繪圖引擎已切換，請重新出圖');
    const params = {...s.draw.params, transparent: s.draw.engine === 'nai' && naiFeatures(s.draw.params.model).transparent};
    const made = await backend.generateImage({prompt: `${tags}, isolated clothing item, flat lay, no humans, no mannequin, ${params.transparent ? 'transparent background' : 'solid background'}`, negative: 'person, human, mannequin, body', characters: [], params, allowPaid, name: `衣櫃-${item.name}`, key: `wardrobe-item:${item.id}`, label: `衣櫃 · ${item.name}`}, async raw => {
      try {
        const png = await cutout(raw);
        if (png?.type !== 'image/png') throw Error('無法儲存透明圖片');
        return png;
      } catch { notice('摳圖失敗，已保留原圖'); return raw; }
    });
    return backend.updateWardrobeDrawing(item, {photoId: made.photoId});
  }
  async function drawItems({ids = [], allowPaid = false} = {}) {
    if (!backend.drawReady()) throw Error(backend.drawMissing() || '還沒有設定繪圖引擎');
    const s = settings();
    if (s.draw.engine !== 'nai') throw Error('批次畫單品目前使用 NovelAI');
    const keys = [...new Set(ids)];
    if (!keys.length || keys.length > WARDROBE_DRAW_MAX) throw Error(`一次可畫 1 到 ${WARDROBE_DRAW_MAX} 件單品`);
    if (keys.some(id => drawingItems.has(id))) throw Error('選中的單品正在畫');
    for (const id of keys) drawingItems.add(id);
    try {
      if (!allowPaid && backend.drawQuote?.()?.free === false) throw Object.assign(Error('畫衣服需要確認費用'), {code:'PAID'});
      const {items} = await backend.wardrobe();
      const batch = keys.map(id => items.find(item => item.id === id));
      if (batch.some(item => !item?.description || item.photoId)) throw Error('請選擇有描述且還沒有圖片的單品');
      const missing = batch.filter(item => !hasEnglishTags(item.naiTags));
      let error = '';
      if (missing.length) {
        let tags;
        try { tags = await translateDrawingBatch(missing, s); }
        catch (cause) { error = cause.message; }
        for (const [index, item] of missing.entries()) {
          const words = tags?.get(index + 1);
          if (!words) { error ||= '部分單品缺少有效 tags，可重新選擇出圖。'; continue; }
          if (!await backend.updateWardrobeDrawing(item, {naiTags:words})) error ||= '已跳過出圖期間修改過的單品。';
        }
      }
      let count = 0;
      for (const item of batch) {
        const current = (await backend.wardrobe()).items.find(row => row.id === item.id);
        if (!current || current.photoId || !sameWardrobeDrawing(item, current)) {
          error ||= '已跳過出圖期間修改過的單品。';
          continue;
        }
        if (!hasEnglishTags(current.naiTags)) continue;
        try {
          if (await paintItem(current, current.naiTags, s, allowPaid)) count++;
          else error ||= '已跳過出圖期間修改過的單品，生成的圖片留在相簿。';
        } catch (cause) { error = cause.message; break; }
      }
      return {count, error};
    } finally { for (const id of keys) drawingItems.delete(id); }
  }
  async function translateDrawingBatch(missing, s) {
    const descriptions = missing.map(({name, category, description}, i) => ({item:i + 1, name, category, description}));
    const prompt = descriptionTagsRequest(s, JSON.stringify(descriptions), {
      batch: true, instructions: '每組標籤只描述對應的單件衣物。保留接縫、包邊、扣件和可見內裡，不合並單品、不新增人物。'
    });
    const raw = tagTextAnswer(await backend.generateText(context(), {use:'picture', prompt, plainText:true, trimNames:false, responseLength:4500}));
    let rows = [];
    try { rows = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1)); }
    catch { /* Cached items can still be drawn. */ }
    const tags = new Map();
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!Number.isInteger(row?.item) || row.item < 1 || row.item > missing.length) continue;
      tags.set(row.item, tags.has(row.item) || typeof row.tags !== 'string' ? '' : englishTagsAnswer(row.tags).slice(0, 3000));
    }
    return tags;
  }
  return {inspect, recognize, recognizeBatch, suggest, saveOutfit, tryOn, drawItem, drawItems, storySettings, storyPlan, storyReplied, clothingTags, sees, present};
}
