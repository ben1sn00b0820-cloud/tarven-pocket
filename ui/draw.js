import {worldText} from '../core/world.js';
import {createView, esc, btn, field, input, select, textArea, toggle, heading, help, groupTitle, avatar, empty, pictureCopies} from './common.js';
import {icon} from './icons.js';
import {saveFile, shareFile, canShareFiles} from '../download.js';
import {openAlbum} from './album-viewer.js';
import {vibePanel} from './vibes.js';
import {openImageSettings} from '../pocket/image-settings.js';
import {comfyPlans} from './comfy-plans.js';
import {comfyLoraPanel} from './comfy-lora-panel.js';
import {comfyNodePanel} from './comfy-nodes.js';
import {styleSheets, watchCovers} from './draw-styles.js';
import {tokenBudget, loadCounter, countPicture, countField, tagCost} from '../core/tokens.js';
import {refPanel} from './draw-refs.js';
import {pictureData, readNovelAI, fitBase, scaledPicture, enhanceSizes, composeFocused, composeGrid, canCopyPicture, copyPicture} from './draw-images.js';
import {DIRECTOR_TOOLS, DIRECTOR_WORDS, EMOTIONS, upscaleBy, UPSCALE_MAX, naiFeatures, referenceTitle, samplersFor, schedulesFor, qualityPresets, ucPresets, finalWords, NAI_SAMPLER_NAMES, maxEnhanceSize, usageImages, usageRefillPerDay} from '../core/novelai.js';
import {LOCKS, unlockedParams, POSITION_GRIDS} from '../core/draw.js';
import {embeddedVibeFile} from '../core/vibes.js';
import {randomPicture} from '../core/nai-random.js';
import {wordHelper, chunkSheet, markedBox} from './draw-words.js';
import {pictureSheet, cleanBrackets} from './draw-import.js';
import {gridPanel} from './draw-grid.js';
import {drawWorkspace} from './draw-workspace.js';
import {pixelSheet} from './draw-pixels.js';

const SIZES = [['portrait', '豎圖', 832, 1216], ['landscape', '橫圖', 1216, 832], ['square', '方圖', 1024, 1024], ['tall', '大豎圖', 1024, 1536]];
/** The rest of NovelAI's sizes (small, large, wallpaper). */
const MORE_SIZES = [['wide', '大橫圖', 1536, 1024], ['large', '大方圖', 1472, 1472], ['small', '小豎圖', 512, 768], ['small-wide', '小橫圖', 768, 512], ['small-square', '小方圖', 640, 640], ['wall', '豎桌布', 1088, 1920], ['wall-wide', '橫桌布', 1920, 1088]];
const ALL_SIZES = [...SIZES, ...MORE_SIZES];
/** Enhance's strength and noise for each magnitude, as NovelAI's app has them. */
const MAGNITUDES = [[.2, 0], [.4, 0], [.5, 0], [.6, 0], [.7, .1]];
/** Recent pictures in the workspace, in addition to pictures pinned for comparison. */
const MAX_RESULTS = 30;
const MAX_PINS = 4;
const TIERS = {0: '未訂閱', 1: 'Tablet', 2: 'Scroll', 3: 'Opus'};
const POSITION = i => i < 0 ? '自動' : 'ABCDE'[i % 5] + (Math.floor(i / 5) + 1);
/** A character's place as a cell of the 5×5 grid, whichever way it was set. */
const cellOf = c => c.center ? Math.min(4, Math.floor(c.center.y * 5)) * 5 + Math.min(4, Math.floor(c.center.x * 5)) : c.position;
const centerOf = c => c.center || (c.position >= 0 ? {x: .1 + (c.position % 5) * .2, y: .1 + Math.floor(c.position / 5) * .2} : null);
const POSITION_GRID_NAMES = {none: '無', thirds: '三分線', golden: '黃金比', grid: '網格'};
/** The guide lines over the free-position pad, as fractions of its width and height: [across, down]. */
const guideLines = ({type, columns, rows}) => {
  const steps = n => Array.from({length: n - 1}, (_, i) => (i + 1) / n);
  return type === 'thirds' ? [steps(3), steps(3)] : type === 'golden' ? [[.382, .618], [.382, .618]] : type === 'grid' ? [steps(columns), steps(rows)] : [[], []];
};
const guideHTML = g => { const [across, down] = guideLines(g); return across.map(x => `<b class="pos-line v" style="left:${(x * 100).toFixed(2)}%"></b>`).join('') + down.map(y => `<b class="pos-line h" style="top:${(y * 100).toFixed(2)}%"></b>`).join(''); };

export function drawApp(ctx) {
  const {api} = ctx, v = createView(ctx, 'draw'), urls = new Map();
  let tab = 'prompt', idea = '', prompt = '', negative = '', characters = [], seed = -1, results = [], current = -1, newest = false, busy = false, subscription = null, epoch = 0;
  const workspace = drawWorkspace(ctx.win, api.getState().scope), pinned = new Set();
  let workspaceReady = false, workspaceTouched = false, workspaceTimer = 0, workspaceDirty = false;
  /** 隨機提示詞: while it is there it is drawn instead of what is written; what is written stays. */
  let randomText = '', randomChars = null;
  /** How many pictures one 生成 makes (one request each, one after another). */
  let count = 1;
  /** The tools for the shown picture: folded until asked for. */
  let toolsOpen = false;
  // ComfyUI: models, samplers and schedulers read from it (null until 讀取 is pressed).
  let comfyInfo = null, comfyRequest = 0, comfyAddress = '', comfyReading = false;
  const plans = comfyPlans(ctx, () => render());
  const vibes = vibePanel({ctx, api, root: () => v.root, rerender: () => render()});
  const loras = comfyLoraPanel({ctx, api, root: () => v.root, rerender: () => render()});
  const nodes = comfyNodePanel({ctx, api, rerender: () => render()});
  const refs = refPanel({ctx, api, rerender: () => render(), shown: () => results[current] || null});
  const words = wordHelper({ctx, api, active: () => eng() === 'nai' && api.drawReady()});
  const grid = gridPanel({ctx, api, run: plan => drawGrid(plan), render: () => render()});
  let queue = api.drawQueue?.() || [], cloudError = api.cloudQueueError?.() || '', cloudNote = null;
  const jobState = j => j.state === 'running' ? '正在畫' : j.state === 'busy' ? `賬號正忙，稍後重試（第 ${j.attempt} 次）` : j.state === 'spacing' ? '馬上開始'
    : j.state === 'remote' ? (j.cloud?.position > 0 ? `雲端排隊，前面 ${j.cloud.position} 位` : j.cloud?.cooldown > 5000 ? `大家一起等 ${Math.ceil(j.cloud.cooldown / 1000)} 秒` : '雲端馬上輪到') : `第 ${j.position + 1} 位`;
  const queueCard = () => (queue.length || cloudError) ? `<div class="group pad queue-card"><div class="row-heading"><strong style="flex:1">排隊 · ${queue.length} 張</strong>${queue.length ? btn('cancel-all', '全部取消', 'text-button') : ''}</div>${cloudError && state().queue.cloud.enabled ? `<p class="hint error-copy" style="padding:0 0 6px">${esc(cloudError)}，這次按本機排隊</p>` : ''}${queue.map(j => `<div class="setting-row"><span>${esc(j.label || '圖片')}</span><small>${esc(jobState(j))}</small>${j.state === 'running' ? '' : btn('cancel-job', icon('close'), 'text-button', `data-key="${esc(j.key)}" aria-label="取消這張"`)}</div>`).join('')}</div>` : '';
  const state = () => api.getState().draw;
  const eng = () => state().engine, engineName = (e = eng()) => api.drawCatalog.engineNames?.[e] || 'NovelAI';
  // Cloud queue fields as typed; saved when an input changes or a button uses them.
  const cloudFields = () => {
    const saved = state().queue.cloud, field = key => v.root.querySelector(`[data-cloud=${key}]`)?.value;
    return {enabled: saved.enabled, kind: saved.kind, url: (field('url') ?? saved.url).trim(), room: (field('room') ?? saved.room).trim()};
  };
  // Each engine remembers its own 畫風; GPT and ComfyUI use NovelAI's until one is picked for them.
  const styleId = () => { const d = state(); return (d.engine === 'nai' ? '' : d[d.engine]?.style) || d.activeStyle; };
  const style = () => { const d = state(); return d.styles.find(s => s.id === styleId()) || d.styles[0]; };
  // A result as a file: NovelAI_種子.png.
  const resultFile = async result => { const photo = await api.getPhoto(result.photoId); if (!photo) throw Error('這張圖已經不在相簿裡了'); return {source: photo.blob, name: `${(api.drawCatalog.engineNames?.[result.engine] || 'NovelAI').replace(/\s+/g, '')}_${result.seed >= 0 ? result.seed : photo.name}`}; };
  // 收藏: right there on what was just drawn.
  let hearts = new Set();
  function paintHearts() {
    const b = v.root.querySelector('.canvas-heart'), on = hearts.has(results[current]?.photoId);
    if (b) { b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? '取消收藏' : '收藏'); b.querySelector('svg')?.setAttribute('fill', on ? 'currentColor' : 'none'); }
    for (const t of v.root.querySelectorAll('.thumb[data-index]')) t.toggleAttribute('data-fav', hearts.has(results[Number(t.dataset.index)]?.photoId));
  }
  const readHearts = () => api.favoritePhotoIds?.().then(ids => { hearts = new Set(ids); paintHearts(); }).catch(() => {});
  v.onAlbums = readHearts;
  async function heart(id) {
    const on = !hearts.has(id);
    if (on) hearts.add(id); else hearts.delete(id);
    paintHearts();
    try { await api.favoritePhotos([id], on); }
    catch (error) { if (on) hearts.delete(id); else hearts.add(id); paintHearts(); ctx.notify(error.message, {error: true}); }
  }
  const urlFor = async id => {
    if (urls.has(id)) return urls.get(id);
    const photo = await api.getPhoto(id);
    if (!photo || v.disposed) return '';
    if (urls.has(id)) return urls.get(id);
    const url = ctx.win.URL.createObjectURL(photo.blob);
    urls.set(id, url);
    return url;
  };
  function saveWorkspace() {
    ctx.win.clearTimeout(workspaceTimer);
    if (!workspaceReady || !workspaceDirty) return;
    workspaceDirty = false;
    workspace.write({tab, idea, prompt, negative, characters, seed, count, randomText, randomChars,
      results: results.map(({blob, actual, info, ...result}) => result), current: results[current]?.photoId, pinned: [...pinned], refs: refs.snapshot()
    }).catch(() => {});
  }
  function rememberWorkspace() {
    workspaceTouched = true;
    workspaceDirty = true;
    if (!workspaceReady) return;
    ctx.win.clearTimeout(workspaceTimer);
    workspaceTimer = ctx.win.setTimeout(saveWorkspace, 250);
  }
  const workspaceLoaded = workspace.read().then(async saved => {
    if (!saved || workspaceTouched || v.disposed) return;
    const found = (await Promise.all(saved.results.map(async r => await api.getPhoto(r.photoId).catch(() => null) ? r : null))).filter(Boolean);
    if (workspaceTouched || v.disposed) return;
    ({tab, idea, prompt, negative, characters, seed, count, randomText, randomChars} = saved);
    results = found;
    current = found.length ? Math.max(0, found.findIndex(r => r.photoId === saved.current)) : -1;
    for (const id of saved.pinned) if (found.some(r => r.photoId === id)) pinned.add(id);
    refs.restore(saved.refs);
  }).catch(() => {}).finally(() => {
    if (v.disposed) return;
    workspaceReady = true;
    render();
  });
  function addResults(...added) {
    const keep = results.filter(r => pinned.has(r.photoId));
    const removed = new Set(added.map(r => r.photoId));
    const next = [...added, ...results.filter(r => !removed.has(r.photoId))].slice(0, MAX_RESULTS);
    const now = new Set(next.map(r => r.photoId));
    results = [...next, ...keep.filter(r => !now.has(r.photoId))];
    current = 0;
    newest = true;
    rememberWorkspace();
    saveWorkspace();
  }
  async function comparePictures() {
    const pictures = await Promise.all([...pinned].map(async id => ({id, src: await urlFor(id), result: results.find(r => r.photoId === id)})));
    const available = pictures.filter(p => p.src && p.result);
    if (available.length < 2) { ctx.notify('至少固定兩張還在相簿裡的圖'); return; }
    const d = ctx.dialog('對比固定圖片', `<div class="draw-comparison">${available.map(({id, src, result}, i) => `<button type="button" data-compare="${esc(id)}" class="draw-compare-picture"><img src="${esc(src)}" alt=""><b>圖 ${i + 1}</b><small>${esc([result.params.model, result.seed >= 0 ? '種子 ' + result.seed : ''].filter(Boolean).join(' · '))}</small></button>`).join('')}</div>`);
    d.body.addEventListener('click', event => {
      const id = event.target.closest('[data-compare]')?.dataset.compare;
      if (!id) return;
      current = results.findIndex(r => r.photoId === id);
      d.close();
      render();
    });
  }

  function quote() {
    const d = state();
    return api.drawQuote(d.engine === 'nai' ? {...d.params, ...(seed >= 0 ? {seed} : {})} : seed >= 0 ? {seed} : {}, d.engine === 'nai' ? refs.extra() : {});
  }
  function costChip(q) {
    const e = eng();
    // (The banner above already says the key or address is missing: no chip repeating it, 0.9.39.)
    if (!api.drawReady()) return '';
    if (e === 'gpt') return `<span class="chip${q.free === false ? ' warn' : ''}">${icon('alert')}每張都要花錢${q.free === false ? '' : ' · 不先問'}</span>`;
    if (e === 'comfy') return `<span class="chip">ComfyUI</span>`;
    if (q.free === true) return q.v5 ? `<button type="button" class="chip as-button" data-action="usage-info">${icon(q.guard ? 'lock' : 'unlock')}V5 免費額度 ${q.usage.percent}%</button>` : `<span class="chip">${icon(q.guard ? 'lock' : 'unlock')}免費檔 · 0 Anlas</span>`;
    if (q.free === false) return q.v5 && q.usage && q.params.steps <= 28 && q.params.width * q.params.height <= 1048576 ? `<button type="button" class="chip warn as-button" data-action="usage-info">${icon('alert')}V5 免費額度用完 · 會扣 Anlas</button>` : `<span class="chip warn">${icon('alert')}會扣 Anlas</span>`;
    return `<span class="chip" data-engine="none">${icon(q.guard ? 'lock' : 'unlock')}免費檔內 · 訂閱未確認</span>`;
  }

  async function render() {
    if (workspaceReady) rememberWorkspace();
    const ticket = ++epoch, d = state(), e = d.engine, q = quote(), p = q.params, keyed = api.drawReady();
    // ComfyUI: the scheme in use, which parameters its workflow takes, and its LoRAs.
    let comfy = null;
    if (e === 'comfy') { try { comfy = api.comfyLoraInfo(); } catch (error) { comfy = {nodes: [], sources: [], disabled: [], controls: [], error: error.message, missing: ''}; } }
    if (comfyAddress !== d.comfy.url) { comfyAddress = d.comfy.url; comfyInfo = null; comfyRequest++; }
    if (tab === 'vibe' || tab === 'lora') tab = e === 'nai' ? 'vibe' : e === 'comfy' ? 'lora' : 'prompt';
    if (tab === 'refs' && e === 'comfy') tab = 'prompt';
    const shown = results[current];
    const main = shown ? await urlFor(shown.photoId) : '';
    if (v.disposed || ticket !== epoch) return;
    const thumbs = await Promise.all(results.map(r => urlFor(r.photoId)));
    if (v.disposed || ticket !== epoch) return;
    const size = ALL_SIZES.find(([, , w, h]) => w === d.params.width && h === d.params.height)?.[0] || 'custom';
    const tabs = [['prompt', '提示詞'], ['chars', '角色'], ...(e !== 'comfy' ? [['refs', '參考圖' + (refs.badge() ? ` · ${refs.badge()}` : '')]] : []), ['params', '參數'], ...(e === 'nai' ? [['vibe', 'Vibe']] : e === 'comfy' ? [['lora', '工作流']] : [])];
    v.root.dataset.engine = e;
    let body = '';
    /** NovelAI's prompt boxes show what is special in the words. */
    const box = html => e === 'nai' ? markedBox(html) : html;
    if (tab === 'prompt') body = `
      ${randomText && e === 'nai' ? randomCard() : ''}<div class="group pad">${field('這張圖的提示詞', box(textArea('prompt', prompt, 'rows="4" placeholder="英文 tag，逗號分隔，例如 2girls, rainy day, cafe window, sharing an umbrella"')), e === 'gpt' ? '會和畫風的固定正面、每個角色的外貌一起整理成一段英文描述發給 GPT。畫師串、權重括號和負面不會發給 GPT。' : e === 'comfy' ? '實際傳送：畫師串 + 固定正面 + 這裡的提示詞，後面接上每個角色的外貌；NovelAI 的權重寫法會自動換成 ComfyUI 的。' : '實際傳送：畫師串 + 固定正面 + 這裡的提示詞。\n\n打字時會聯想 tag；打 @ 選片段。\n||紅髮|藍髮|| 每張隨機選一個。\n1.2::tag:: 加重，-1::tag:: 去掉。\n結尾寫 Text: 文字，圖裡就畫上這段字（V4 以後）；V5 裡引號中的話也會畫成字。\n沒有用「角色」時，也可以用 | 分開場景和每個人（V4 以後）。')}
        <div class="token-meter" data-token-meter="positive" hidden></div>
        <div class="field idea-field"><span>想畫什麼${help('用中文說一句就行，比如「下雨天兩個人在便利店門口共撐一把傘」，也可以寫很多要求（框會跟著變高），點「幫我寫」，模型會補成完整的英文提示詞填到上面（會換掉上面原來的）。可以直接寫人名：作品裡的角色模型會寫成它認得的 tag；角色 App 裡登記了外貌的人，模型只寫名字，外掛會把他們加進「角色」並帶上外貌。用 NovelAI 時會按 token 上限盡量寫滿。')}</span>${textArea('idea', idea, 'class="idea-box" rows="2" maxlength="1000" placeholder="例如：下雨天兩個人共撐一把傘。可以寫很多要求：動作、表情、衣服、天氣、鏡頭……"')}<div class="actions" style="margin:6px 0 0">${btn('write-prompt', icon('wand') + '幫我寫', 'secondary')}${btn('suggest', icon('book') + '從劇情生成', 'secondary')}${e === 'nai' ? btn('open-chunks', icon('layers') + '片段', 'secondary') + btn('random-prompt', icon('dice') + '隨機', 'secondary') : ''}</div></div>
</div>
        ${e === 'gpt' ? '' : `<details data-group="draw-negative" ${negative.trim() ? 'open' : ''}><summary>這張圖額外的負面<small class="fold-note">${e === 'nai' && p.model === 'nai-diffusion-5-full' && p.effort === 'medium' ? 'V5 中檔不生效' : negative.trim() ? '' : '沒有'}</small></summary><div class="fold-body">${box(textArea('negative', negative, 'rows="2" aria-label="這張圖額外的負面" placeholder="可以留空，會和固定負面合在一起"'))}<div class="token-meter" data-token-meter="negative" hidden></div></div></details>`}`;
    const charsOn = e === 'nai', support = charsOn ? naiFeatures(d.params.model) : null, free = support?.freePosition;
    if (tab === 'chars') body = (characters.length ? characters.map((c, i) => {
      const cell = cellOf(c), at = centerOf(c);
      const others = characters.map((o, j) => { const dot = centerOf(o); return dot ? `<i class="pos-dot${j === i ? ' on' : ''}" style="left:${(dot.x * 100).toFixed(1)}%;top:${(dot.y * 100).toFixed(1)}%">${j + 1}</i>` : ''; }).join('');
      const placed = free ? (at ? `${Math.round(at.x * 100)}, ${Math.round(at.y * 100)}` : '自動') : POSITION(cell);
      return `<div class="group pad draw-char${c.enabled === false ? ' off' : ''}" data-engine="${ctx.engineOf(c.name)}"><div class="row-heading">${avatar(c.name, ctx.engineOf(c.name), 30)}<strong style="flex:1">${esc(c.name)}</strong>${i ? btn('char-move', icon('up'), 'text-button', `data-index="${i}" data-to="${i - 1}" aria-label="往前"`) : ''}${charsOn ? `<input class="switch" type="checkbox" data-char-on data-index="${i}" aria-label="這張圖畫 ${esc(c.name)}" ${c.enabled === false ? '' : 'checked'}>` : ''}${btn('remove-char', icon('trash'), 'text-button', `data-index="${i}" aria-label="移除 ${esc(c.name)}"`)}</div>
        <div class="char-body">${box(textArea('char', c.prompt, `data-index="${i}" rows="3" aria-label="${esc(c.name)} 的提示詞"`))}</div>
        ${charsOn ? `<details class="tool-fold" data-group="char-neg-${i}"${c.negative?.trim() ? ' open' : ''}><summary>這個人的負面</summary><div>${box(textArea('char-neg', c.negative || '', `data-index="${i}" rows="2" aria-label="${esc(c.name)} 的負面" placeholder="別的角色的特徵串到這個人身上時，寫在這裡"`))}</div></details>` : ''}
        ${e === 'comfy' ? '' : `<details class="tool-fold char-pos" data-group="char-pos-${i}"><summary>位置<span class="chip">${placed}</span></summary><div class="char-pos-body">${free ? `<div class="pos-free" data-pos-pad data-index="${i}" style="aspect-ratio:${p.width}/${p.height}" role="group" aria-label="在畫面裡點一下放這個人">${guideHTML(d.positionGrid)}${others}</div>` : `<div class="pos-grid" aria-label="畫面位置">${Array.from({length: 25}, (_, k) => `<button data-action="position" data-index="${i}" data-position="${k}" aria-pressed="${cell === k}" aria-label="位置 ${POSITION(k)}"></button>`).join('')}</div>`}<div class="pos-tools">${btn('position', '讓模型自己決定位置', 'text-button', `data-index="${i}" data-position="-1" aria-pressed="${!at}"`)}</div></div></details>`}</div>`;
    }).join('') : empty('還沒有加入角色', e === 'gpt' ? '每個角色的外貌和在畫面裡的位置，會寫進給 GPT 的描述裡。' : e === 'comfy' ? 'ComfyUI 沒有分角色的提示詞：每個人的外貌接在提示詞後面，位置不起作用。' : 'V4 / 4.5 可以給每個角色單獨寫外貌，並指定在畫面裡的大致位置。', 'person'))
      + `<div class="token-meter" data-token-meter="positive" hidden></div><div class="actions">${btn('add-char', icon('add') + '從角色裡新增', 'secondary')}${btn('add-custom', icon('add') + '手動新增', 'secondary')}</div>${free && characters.length ? `<div class="pos-tools pos-tools-all">${guideControl(d.positionGrid)}</div>` : ''}`;
    if (tab === 'chars' && support?.characters && characters.filter(c => c.enabled !== false && c.prompt.trim()).length > support.characters) {
      body = `<p class="hint ref-note" data-keep-hint>${icon('alert')}當前模型每張最多使用 ${support.characters} 個角色提示，會按列表順序取用。</p>` + body;
    }
    if (tab === 'params' && e === 'gpt') body = gptParams(d.gpt);
    // The lists are read as soon as the page is looked at; they can be typed in when ComfyUI does not answer.
    if (tab === 'params' && e === 'comfy') { body = comfyParams(d.comfy, comfy); if (!comfyInfo && !comfyReading) { comfyReading = true; readComfy().finally(() => { comfyReading = false; }); } }
    if (tab === 'params' && e === 'nai') body = naiParams(d, size) + grid.html() + locksHTML(d) + `
      <details data-group="draw-queue"><summary>排隊<small class="fold-note">間隔 ${d.queue.gap} 秒 · ${d.queue.cloud.enabled ? '雲端佇列開著' : '本機排隊'}</small></summary><div class="fold-body">
      ${groupTitle('排隊', help('一個 NovelAI 賬號同一時間只能畫一張。幾個人共用賬號時，同時請求會得到 429，太頻繁還可能被風控。\n\n外掛裡所有出圖都排成一隊，一張畫完再發下一張（同一個瀏覽器裡開的幾個酒館頁面也會互相等）；兩張之間留出間隔；遇到 429 就等一會兒再試，等待時間一次比一次長。'))}
      <div class="group pad">
        <div class="field"><div class="meter-label"><span>兩張圖之間至少間隔</span><output>${d.queue.gap} 秒</output></div><input class="slider" type="range" data-queue="gap" min="0" max="60" value="${d.queue.gap}" aria-label="兩張圖之間的間隔秒數"></div>
        <div class="field"><div class="meter-label"><span>賬號正忙（429）時重試</span><output>${d.queue.retries} 次</output></div><input class="slider" type="range" data-queue="retries" min="0" max="10" value="${d.queue.retries}" aria-label="429 重試次數"></div>
      </div>
      ${groupTitle('雲端佇列', help('幾個人共用一個 NovelAI 賬號時，讓所有人排同一條隊：前面有人在畫就先等著。\n\n兩種佇列服務：\n· 按金鑰排隊：已經有的佇列服務（比如智繪姬用的那個）。不用房間碼，用同一個 NovelAI 金鑰的人自動排進同一條隊，也能和用智繪姬的朋友一起排。外掛只傳送金鑰的 SHA-256 摘要（算不回金鑰）、這臺瀏覽器的隨機編號和每張圖的隨機編號。\n· 房間碼：自己在 Cloudflare 免費部署的佇列（外掛目錄 cloud-queue/部署說明.md），大家填同一個地址和房間碼；撞上 429 時全房間一起等。只傳送房間碼和排隊號。\n\n兩種都看不到金鑰、提示詞和圖片。連不上時照常出圖，只是退回本機排隊。'))}
      <div class="group pad">
        ${toggle('cloud', '使用雲端佇列', d.queue.cloud.enabled)}
        <div class="field"><span>佇列型別</span><div class="segmented" style="margin:0">${[['keyhash', '按金鑰排隊'], ['room', '房間碼']].map(([k, l]) => `<button data-action="cloud-kind" data-kind="${k}" aria-pressed="${d.queue.cloud.kind === k}">${l}</button>`).join('')}</div></div>
        <div class="field"><span>佇列地址</span><input data-cloud="url" type="url" value="${esc(d.queue.cloud.url)}" placeholder="${d.queue.cloud.kind === 'keyhash' ? 'https://……hf.space' : 'https://st-iphonie-queue.你的名字.workers.dev'}" autocomplete="off" aria-label="佇列地址"></div>
        ${d.queue.cloud.kind === 'keyhash' ? '<p class="hint" style="padding:0">不用房間碼：用同一個 NovelAI 金鑰的人會自動排進同一條隊。</p>' : `<div class="field"><span>房間碼</span><div class="inline-row"><input data-cloud="room" value="${esc(d.queue.cloud.room)}" placeholder="16–64 位字母或數字" autocomplete="off" aria-label="房間碼">${btn('new-room', '生成', 'chip-button')}</div></div>`}
        <div class="actions" style="margin-top:0">${btn('test-cloud', icon('refresh') + '測試連線', 'secondary')}</div>
        ${cloudNote ? `<p class="hint${cloudNote.ok ? '' : ' error-copy'}" style="padding:0">${esc(cloudNote.text)}</p>` : ''}
      </div></div></details>`;
    if (tab === 'vibe') body = vibes.html();
    if (tab === 'refs') body = refs.html();
    if (tab === 'lora') { body = plans.summary(comfy) + loras.html(comfy) + nodes.html(); nodes.load(); }
    const sub = e === 'gpt' ? d.gpt.model : e === 'comfy' ? '' : subscription ? `${TIERS[subscription.tier] || '訂閱'} · ${subscription.anlas} Anlas` : keyed ? '讀取中' : '';
    // (正文出圖, how story replies get pictures, is set in 設定 → 正文 since 0.9.31: this app is its engines, 畫風 and drawing.)
    v.draw(heading(worldText('丹青閣'), keyed && sub ? `<span class="chip">${esc(sub)}</span>` : '', engineName(e)) + `<div class="actions">${btn('pocket-image-settings','生圖預設管理','secondary')}</div>`
      + `<div class="segmented draw-engines" role="group" aria-label="用哪個畫">${api.drawCatalog.engines.map(k => `<button data-action="draw-engine" data-pick="${k}" aria-pressed="${k === e}">${esc(engineName(k))}</button>`).join('')}</div>`
      + (keyed ? '' : `<div class="banner">${icon('key')}<span>${esc(api.drawMissing())}。</span>${btn('go-key', '去填寫', 'chip-button')}</div>`)
      + queueCard()
      + `<div class="draw-meta">${btn('pick-style', (style().cover ? `<img class="chip-cover" src="${esc(style().cover.thumb)}" alt="" draggable="false">` : icon('layers')) + esc(style().name) + icon('down'), 'chip-button')}${costChip(q)}${e === 'nai' ? `<label class="chip-button file-button read-png" title="從 NovelAI 畫的 PNG 讀回提示詞、角色和參數">${icon('import')}讀圖<input type="file" data-read-png accept="image/png,image/jpeg,image/webp" aria-label="從 NovelAI 的圖讀參數" hidden></label>` : ''}</div>
        <div class="canvas-card"><div class="canvas-main${main ? '' : ' empty'}" style="aspect-ratio:${p.width}/${p.height}">${main ? `<button type="button" class="canvas-zoom" data-action="zoom" aria-label="放大檢視"><img src="${esc(main)}" alt="生成的圖片"></button><button type="button" class="canvas-heart" data-action="heart" aria-pressed="${hearts.has(shown?.photoId)}" aria-label="${hearts.has(shown?.photoId) ? '取消收藏' : '收藏'}">${icon('heart', hearts.has(shown?.photoId))}</button>` : `<span>${comfy && !(comfy.controls.includes('width') && comfy.controls.includes('height')) ? '尺寸由工作流決定' : `${p.width} × ${p.height}`}<br>還沒有圖</span>`}${busy ? `<span class="canvas-busy">${esc(engineName(e))} 正在畫……</span>` : ''}</div>
          ${results.length ? `<div class="canvas-side" data-keep-scroll="results">${thumbs.map((url, i) => `<button class="thumb" data-action="thumb" data-index="${i}" aria-pressed="${i === current}" aria-label="第 ${i + 1} 張${pinned.has(results[i].photoId) ? '，已固定' : ''}"${pinned.has(results[i].photoId) ? ' data-pinned' : ''}${hearts.has(results[i].photoId) ? ' data-fav' : ''}>${url ? `<img src="${esc(url)}" alt="">` : ''}</button>`).join('')}</div>` : ''}</div>
        ${shown ? `<p class="hint canvas-meta">${[shown.tool ? (shown.prompt || '') : shown.params.model, `${shown.params.width}×${shown.params.height}`, shown.params.steps ? shown.params.steps + ' 步' : '', shown.seed >= 0 ? '種子 ' + shown.seed : ''].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
        ${shown && main ? `<div class="draw-result-actions">${btn('pin-result', icon('tack') + (pinned.has(shown.photoId) ? '已固定' : '固定這張'), 'chip-button', `aria-pressed="${pinned.has(shown.photoId)}"`)}${pinned.size >= 2 ? btn('compare-results', icon('layers') + `對比 ${pinned.size} 張`, 'chip-button') : ''}</div>` : ''}
        ${shown && e === 'nai' ? toolsHTML(keyed) : ''}
        <div class="segmented draw-tabs">${tabs.map(([k, l]) => `<button data-action="tab" data-tab="${k}" aria-pressed="${k === tab}">${l}</button>`).join('')}</div>
        ${body}
        <div class="savebar"><div class="draw-count" role="group" aria-label="一次畫幾張">${[1, 2, 3, 4].map(k => `<button type="button" data-action="count" data-count="${k}" aria-pressed="${k === count}" aria-label="一次畫 ${k} 張">${k}</button>`).join('')}<small>張</small></div>${btn('generate', busy ? '正在畫……' : (q.free === false ? icon('alert') : icon('paint')) + (count > 1 ? `畫 ${count} 張` : '生成') + (q.free === false ? (e === 'gpt' ? '（要花錢）' : '（會扣 Anlas）') : ''), 'primary', busy || !keyed || comfy?.missing ? 'disabled' : '')}</div>`);
    // A new picture goes on top of the column: show it.
    if (newest) { newest = false; const side = v.root.querySelector('.canvas-side'); if (side) side.scrollTop = 0; }
    meters();
    for (const el of v.root.querySelectorAll('[data-field=idea],[data-field=char]')) grow(el);
    words.markAll(v.root);
  }
  /** 隨機提示詞 while it is in use: drawn instead of what is written, until it is put in the box or let go. */
  const randomCard = () => `<div class="group pad random-card"><div class="row-heading"><strong style="flex:1">隨機提示詞</strong>${btn('random-prompt', icon('dice'), 'round-button', 'aria-label="再隨機一個"')}${btn('random-use', '放進提示詞', 'chip-button')}${btn('random-clear', icon('close'), 'text-button', 'aria-label="不用了"')}</div>
    <p class="random-words">${esc(randomText)}</p>${randomChars?.length ? `<p class="random-words">${randomChars.map((c, i) => `<b>角色 ${i + 1}</b> ${esc(c.prompt)}`).join('<br>')}</p>` : ''}</div>`;
  /** The guide lines of the free-position pad: the choice, and for 網格 how many columns and rows. */
  const guideControl = g => `<span class="pos-guide"><span class="select"><select data-pos-guide aria-label="輔助線">${POSITION_GRIDS.map(k => `<option value="${k}"${k === g.type ? ' selected' : ''}>${k === 'none' ? '輔助線' : POSITION_GRID_NAMES[k]}</option>`).join('')}</select></span>${g.type === 'grid' ? `<input type="number" data-pos-guide-size="columns" min="2" max="12" value="${g.columns}" aria-label="列數"><span>×</span><input type="number" data-pos-guide-size="rows" min="2" max="12" value="${g.rows}" aria-label="行數">` : ''}</span>`;
  /** 鎖定設定: chips, one for each thing a picture's settings would otherwise change. */
  const locksHTML = d => `<details data-group="draw-locks"><summary>鎖定設定<small class="fold-note">${d.locks.length ? `鎖了 ${d.locks.length} 項` : '沒有鎖'}</small></summary><div class="fold-body"><p class="hint" data-keep-hint>鎖住的，讀圖和「用它的設定」都不會改。</p><div class="grid-choices">${LOCKS.map(([k, l]) => `<button type="button" data-action="lock" data-key="${k}" aria-pressed="${d.locks.includes(k)}">${l}</button>`).join('')}</div></div></details>`;

  /** A row of choices: action, value in use, [[value, words], …]. */
  const seg = (action, value, list) => `<div class="segmented" style="margin:0">${list.map(([k, l]) => `<button type="button" data-action="${action}" data-value="${k}" aria-pressed="${value === k}">${l}</button>`).join('')}</div>`;
  /** NovelAI's settings, each only for the models that have it. Explanations are behind the little i. */
  function naiParams(d, size) {
    const p = d.params, f = naiFeatures(p.model), medium = p.effort === 'medium', guard = d.guard, schedules = schedulesFor(p.model, p.sampler);
    const sizeChip = ([k, label, w, h]) => `<button data-action="size" data-size="${k}" aria-pressed="${size === k}" ${guard && w * h > 1048576 ? 'disabled' : ''}><i style="width:${w / 100}px;height:${h / 100}px"></i>${label}<small>${w}×${h}</small></button>`;
    return `<div class="group pad">
        ${field('模型', select('model', p.model, api.drawCatalog.models.map(m => [m, api.drawCatalog.modelNames[m] || m])), f.v5 ? 'V5 對 Opus 不是無限的：免費檔內的圖用一份會慢慢恢復的免費額度，用完後改扣 Anlas。V4.5 及更早的模型仍然無限。' : '')}
        ${f.effort ? `<div class="field"><span>努力程度${help('中：換成 V5 Full 的精簡模型，比「高」的 23 步省約 42% 的額度或 Anlas，畫質差別不大。\n\n中的時候固定 14 步、Euler Ancestral，負面固定用「重」預設，寫的負面不生效，也不能調 Rescale。不想要什麼可以在提示詞裡寫 -3::hat::。')}</span>${seg('nai-effort', p.effort, [['high', '高'], ['medium', '中']])}</div>` : ''}
        ${f.mode ? `<div class="field"><span>模式${help('二次元：平常的樣子。\n福瑞：提示詞前面加 fur dataset，畫獸人和獸耳風格。\n風景：提示詞前面加 background dataset，畫沒有人的風景、靜物，偏照片質感。')}</span>${seg('nai-mode', p.mode, [['anime', '二次元'], ['furry', '福瑞'], ['background', '風景']])}</div>` : ''}
        <div class="field"><span>尺寸</span><div class="size-chips">${SIZES.map(sizeChip).join('')}</div></div>
        <details class="tool-fold" data-group="draw-sizes"${MORE_SIZES.some(([k]) => k === size) || size === 'custom' ? ' open' : ''}><summary>更多尺寸<small>${p.width}×${p.height}</small></summary><div>
          <div class="size-chips">${MORE_SIZES.map(sizeChip).join('')}</div>
          <div class="field"><span>自定義${help('邊長是 64 的倍數，總畫素不超過 3145728（約 2048×1536）。超過 1024×1024 就不在 Opus 免費檔裡。')}</span><div class="inline-row size-custom"><input type="number" data-size-input="width" min="64" step="64" value="${p.width}" aria-label="寬"><span>×</span><input type="number" data-size-input="height" min="64" step="64" value="${p.height}" aria-label="高">${btn('size-swap', '對調', 'chip-button')}</div></div>
        </div></details>
        ${medium ? `<div class="setting-row"><span>步數</span><small>中固定 14 步</small></div>` : `<div class="field"><div class="meter-label"><span>步數${guard ? ' · 免費檔最多 28' : ''}</span><output>${p.steps}</output></div><input class="slider" type="range" data-param="steps" min="1" max="${guard ? 28 : 50}" value="${p.steps}" aria-label="步數"></div>`}
        <div class="field"><div class="meter-label"><span>提示詞引導 Scale${help('AI 有多聽提示詞的話（也叫 CFG）。高一些細節和銳度多，太高顏色會發過頭；低一些更柔和、更像手繪。V3 及以後官方建議 5 到 6。')}</span><output>${p.scale.toFixed(1)}</output></div><input class="slider" type="range" data-param="scale" min="0" max="10" step="0.1" value="${p.scale}" aria-label="提示詞引導 Scale"></div>
        ${medium ? '' : `<div class="field"><div class="meter-label"><span>引導修正 Rescale${help('壓住 Scale 太高時過飽和、邊緣發焦的顏色。0 是不修正，一般 0 就好；覺得顏色太沖再慢慢往上加。')}</span><output>${p.cfgRescale.toFixed(2)}</output></div><input class="slider" type="range" data-param="cfgRescale" min="0" max="1" step="0.02" value="${p.cfgRescale}" aria-label="引導修正 Rescale"></div>`}
        ${medium ? '' : field('取樣器', select('sampler', p.sampler, samplersFor(p.model).map(m => [m, NAI_SAMPLER_NAMES[m] || m])), '官方推薦 Euler Ancestral 和 DPM++ 2M，不清楚就不用換。')}
        ${!medium && schedules.length ? field('噪聲排程', select('schedule', p.schedule, schedules.map(m => [m, m]))) : ''}
        ${f.smea ? field('SMEA', select('smea', p.smea, [['auto', '自動（大圖才開）'], ['on', 'SMEA'], ['dyn', 'SMEA DYN'], ['off', '關']]), 'V3 畫大圖時不容易重複人物、崩結構。SMEA 畫面偏柔，DYN 更清楚；會多扣一點 Anlas。') : ''}
        <div class="field"><span>種子${help('填 -1 或留空表示每次隨機。')}</span><div class="inline-row">${input('seed', seed >= 0 ? seed : '', 'number', 'min="-1" placeholder="隨機"')}${btn('dice', icon('dice'), 'round-button', 'aria-label="隨機一個種子"')}</div></div>
        ${f.variety ? toggle('variety', 'Variety+', p.variety, '讓構圖更多變，適合 V4 / 4.5。') : ''}
        ${f.decrisper ? toggle('decrisper', 'Decrisper', p.decrisper, 'Scale 比較高時減輕顏色和畫面的瑕疵，低的時候也有效果。') : ''}
        ${f.legacyUc ? toggle('legacyUc', '舊版負面', !!p.legacyUc, 'V4 早期處理負面的方式，官方不推薦。只有想復現當時的圖才開。') : ''}
        ${f.transparent ? toggle('transparent', '透明背景', !!p.transparent, 'V5 能直接畫帶透明通道的圖，提示詞裡會加上 transparent background。') : ''}
      </div>
      <div class="group pad">
        ${field('質量標籤', select('quality', p.quality, qualityPresets(p.model).map(q => [q.id, q.name])), '官方的質量詞，接在提示詞後面：\n\n' + qualityPresets(p.model).filter(q => q.words).map(q => `${q.name}：${q.words}`).join('\n') + '\n\n帶 no text，想讓圖裡出現文字時先關掉。畫風裡已經寫了質量詞就不用再開。')}
        ${medium ? '' : field('負面預設', select('ucPreset', p.ucPreset, ucPresets(p.model).map(u => [u.id, u.name])), '官方的負面詞，放在你寫的負面前面。選了預設且模型不是 Curated 時，官方還會加上 nsfw，除非提示詞裡寫了 nsfw。畫風裡已經寫了負面就不用再開。')}
      </div>
      <div class="group">${toggle('guard', '免費檔守衛', guard, '開啟時限制步數和畫幅。V5 額度、參考圖和 Vibe 等仍可能產生費用。正文配圖的扣點授權在「設定 → 正文 → 正文出圖」。')}${toggle('stream', '邊畫邊看', !!d.stream, '在繪圖 App 裡生成時，一邊畫一邊顯示中間的樣子和步數。正文裡的圖不受影響。中轉不支援時會自動改回普通方式。')}${toggle('autoDownload', '畫好自動下載', !!d.autoDownload, '在繪圖 App 裡每畫好一張就下載一份原圖。正文裡的圖不受影響。手機瀏覽器不讓網頁自己下載時，會彈一下「點這裡儲存」。')}</div>`;
  }

  /**
   * NovelAI's prompt budget (core/tokens.js): the picture as it will be sent — the style's artist and fixed tags, this
   * prompt and every character's — against the model's limit, and the negatives against theirs. Counted again as
   * the user types; the vocabulary loads the first time.
   */
  let meterTicket = 0;
  /** 想畫什麼 and a person's prompt grow with what is written (browsers without field-sizing), up to about ten lines, then scroll. */
  function grow(el) { if (!el || ctx.win.CSS?.supports?.('field-sizing', 'content')) return; el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight + 2, 260) + 'px'; }
  async function meters() {
    const boxes = [...v.root.querySelectorAll('[data-token-meter]')], budget = eng() === 'nai' ? tokenBudget(state().params.model) : null;
    if (!boxes.length) return;
    if (!budget) { for (const b of boxes) b.hidden = true; return; }
    const ticket = ++meterTicket;
    let count;
    try { count = await loadCounter(budget.kind); } catch { for (const b of boxes) { b.hidden = false; b.textContent = '讀不到分詞表，暫時數不了 token'; } return; }
    if (ticket !== meterTicket || v.disposed) return;
    const st = style(), join = list => list.map(x => (x || '').trim()).filter(Boolean).join(', ');
    const sent = finalWords({prompt: join([st.artist, st.positive, randomText || prompt]), negative: join([st.negative, negative]), characters: randomChars || characters, params: state().params, chunks: state().chunks});
    const used = countPicture(count, {prompt: sent.prompt, negative: sent.negative, characters: sent.characters.map(c => ({prompt: c.prompt}))}, budget);
    const head = countField(count, join([st.artist, st.positive])), tag = tagCost(count);
    for (const box of boxes) {
      const negativeSide = box.dataset.tokenMeter === 'negative', n = negativeSide ? used.negative : used.used, ratio = n / budget.limit, left = budget.limit - n;
      const level = ratio > 1 ? 'over' : ratio >= .85 ? 'full' : 'room';
      box.hidden = false;
      box.dataset.state = level;
      box.innerHTML = `<div class="token-bar"><i style="width:${Math.min(100, ratio * 100).toFixed(1)}%"></i></div><span><b>${n}</b> / ${budget.limit} token${negativeSide ? '（負面）'
        : ` · 畫風佔 ${head}`}</span><small>${level === 'over' ? `超出 ${-left}：NovelAI 會把後面的截掉` : negativeSide ? `還能寫 ${left}` : `還能寫 ${left}，約 ${Math.floor(left / tag)} 個 tag${level === 'full' ? ' · 快滿了' : ''}`}</small>`;
    }
  }

  /** GPT: quality, default 畫幅 (正文出圖 follows each block's own) and whether to ask before every paid picture. */
  function gptParams(g) {
    const seg = (action, value, list) => `<div class="segmented" style="margin:0">${list.map(([k, l]) => `<button data-action="${action}" data-value="${k}" aria-pressed="${value === k}">${l}</button>`).join('')}</div>`;
    return `<div class="group pad">
        <div class="setting-row"><span>模型</span><small>${esc(g.model)}</small>${btn('go-key', '在引擎卡包裡改', 'text-button')}</div>
        <div class="field"><span>畫質${help('low 最便宜最快，high 最貴最細。auto 讓 GPT 自己定。dall-e-3 只分普通和高畫質（high）。')}</span>${seg('gpt-quality', g.quality, [['auto', '自動'], ['low', '低'], ['medium', '中'], ['high', '高']])}</div>
        <div class="field"><span>畫幅${help('這裡單獨生圖用的畫幅。正文出圖按每個出圖塊寫的畫幅來。GPT 只能畫 1024×1024、1024×1536、1536×1024 這幾種（dall-e-3 是 1792 的）。')}</span>${seg('gpt-orientation', g.orientation, [['portrait', '豎圖'], ['landscape', '橫圖'], ['square', '方圖']])}</div>
      </div>
      <div class="group">${toggle('gptAsk', '每張先問', g.ask, 'GPT 生圖每張都要花錢。開啟時，每張圖畫之前都先問你，新回覆也不會自動畫（正文裡顯示“點選生成”）。關掉後不再問，新回覆會自動畫，費用自己留意。')}</div>`;
  }
  /** ComfyUI: model, size, steps, CFG, sampler, scheduler and seed (the workflow decides what it uses). */
  function comfyParams(c, {controls, modelKind}) {
    const has = key => controls.includes(key), info = comfyInfo;
    // An imported workflow's loader takes one kind of model: only those are offered.
    const models = modelKind ? info?.models?.filter(m => m.loader === modelKind) : info?.models;
    const size = SIZES.find(([, , w, h]) => w === c.width && h === c.height)?.[0] || 'custom';
    const choose = (key, value, list, placeholder) => list?.length
      ? select(key, value, [['', '請選擇'], ...(list.some(x => (typeof x === 'string' ? x : x.value) === value) || !value ? [] : [[value, value]]), ...list.map(x => typeof x === 'string' ? [x, x] : [x.value, x.text])])
      : input(key, value, 'text', `autocomplete="off" spellcheck="false" placeholder="${placeholder}"`);
    const slider = (key, label, min, max, step = 1) => has(key) ? `<div class="field"><div class="meter-label"><span>${label}</span><output>${c[key]}</output></div><input class="slider" type="range" data-comfy="${key}" min="${min}" max="${max}" step="${step}" value="${c[key]}" aria-label="${label}"></div>` : '';
    return `<div class="group pad">
      <div class="row-heading"><strong>出圖參數 ${help('這裡只顯示工作流留給外掛填寫的參數。工作流寫死的值由工作流決定，需要在 ComfyUI 修改後重新匯入。改動馬上儲存進正在用的方案。')}</strong>${btn('comfy-read', icon('refresh'), 'round-button', 'aria-label="重新整理模型和取樣器"')}</div>
      ${info?.error ? `<div class="comfy-note error-copy">列表讀取失敗，可手填 ${help(info.error)}</div>` : ''}
      ${has('model') ? field('模型', choose('comfy-model', c.model, models, '重新整理列表，或填模型檔名')) : `<div class="comfy-note">模型由工作流指定 ${help('當前工作流沒有模型佔位符，模型選擇保留在工作流內。')}</div>`}
      ${has('clip') ? `${info?.clipError ? `<div class="comfy-note error-copy">CLIP 列表讀不到，可手填 ${help(info.clipError)}</div>` : ''}${field('CLIP', choose('comfy-clip', c.clip, info?.clips, 'CLIP 檔名，如 qwen_3_06b_base.safetensors'), '這個模型的文本編碼器單獨放在 ComfyUI 的 text_encoders（或 clip）資料夾裡，選它對應的那個。')}`
        + field('CLIP 型別', choose('comfy-clipType', c.clipType, info?.clipTypes, 'stable_diffusion'), '按模型說明選，和 ComfyUI 裡「載入 CLIP」節點的型別一樣。') : ''}
      ${has('vae') ? field('VAE', choose('comfy-vae', c.vae, info?.vaes, 'VAE 檔名'), '將潛在影像解碼成圖片的模型，檔案要先安裝在 ComfyUI。') : ''}
      ${has('width') && has('height') ? `<div class="field"><span>畫幅</span><div class="size-chips">${SIZES.map(([k, label, w, h]) => `<button data-action="comfy-size" data-size="${k}" aria-pressed="${size === k}"><i style="width:${w / 100}px;height:${h / 100}px"></i>${label}<small>${w}×${h}</small></button>`).join('')}</div></div>` : ''}
      <div class="comfy-strengths">${has('width') ? field('寬度', input('comfy-width', c.width, 'number', 'min="64" max="4096" step="8"')) : ''}${has('height') ? field('高度', input('comfy-height', c.height, 'number', 'min="64" max="4096" step="8"')) : ''}</div>
      ${slider('steps', '步數', 1, 150)}${slider('scale', '提示詞相關性 CFG', 0, 30, .1)}${slider('denoise', '重繪幅度', 0, 1, .01)}
      ${has('sampler') ? field('取樣器', choose('comfy-sampler', c.sampler, info?.samplers, 'euler_ancestral')) : ''}
      ${has('scheduler') ? field('噪聲排程', choose('comfy-scheduler', c.scheduler, info?.schedulers, 'normal')) : ''}
      ${slider('clipSkip', 'CLIP Skip', 1, 12)}
      ${has('seed') ? `<div class="field"><span>種子${help('填 -1 或留空表示每次隨機。種子屬於本次出圖，不寫進方案。')}</span><div class="inline-row">${input('seed', seed >= 0 ? seed : '', 'number', 'min="-1" placeholder="隨機"')}${btn('dice', icon('dice'), 'round-button', 'aria-label="隨機一個種子"')}</div></div>` : ''}
    </div>`;
  }
  async function readComfy() {
    const token = ++comfyRequest, url = state().comfy.url;
    let info;
    try { info = await api.comfyCatalog(url); }
    catch (error) { info = {error: error.message, models: [], samplers: [], schedulers: []}; }
    // CLIP files and types (for a model loaded on its own): read like the LoRA list; without them they are typed.
    if (!info.error) {
      try { const clip = await api.comfyClips(); info = {...info, clips: clip.clips, clipTypes: clip.types}; }
      catch (error) { info = {...info, clipError: error.message}; }
    }
    if (!v.disposed && token === comfyRequest && url === state().comfy.url) { comfyInfo = info; render(); }
  }

  let subscriptionEpoch=0;
  async function refreshSubscription(force = false) {
    const ticket=++subscriptionEpoch;
    if (eng() !== 'nai' || !api.keyStatus('nai')) { subscription = null; return; }
    const relay=state().relay.url,connection=state().connections.nai.active;
    const current=()=>!v.disposed&&ticket===subscriptionEpoch&&eng()==='nai'&&state().relay.url===relay&&state().connections.nai.active===connection;
    try { const result=await api.naiSubscription(force);if(!current())return;subscription=result; }
    catch (error) { if(!current())return;subscription=null;if(!relay)ctx.notify(error.message); }
    if(current())render();
  }

  // Loads a picture request sent from the chat ("在繪圖中開啟").
  v.load = async request => {
    if (!request) return;
    await workspaceLoaded;
    if (v.disposed) return;
    prompt = request.tag || request.prompt || '';
    randomText = ''; randomChars = null;
    seed = Number.isInteger(request.seed) ? request.seed : -1;
    const routes = api.getState().routes;
    characters = (request.characters || []).map(c => ({name: routes.find(r => r.appearance?.trim() === c.prompt?.trim())?.name || '角色', prompt: c.prompt, ...(c.negative ? {negative: c.negative} : {}), position: c.position ?? -1}));
    if (eng() === 'gpt' && request.roleRefs?.some(Boolean)) refs.useRoleRefs(request.roleRefs).catch(() => {});
    tab = 'prompt';
    render();
  };
  v.refresh = () => { render(); refreshSubscription(); };
  v.onDraw = event => {
    // A step of a picture: only its words change, nothing is redrawn under a finger.
    if (event.steps !== undefined || event.preview) {
      const busyLabel = v.root.querySelector('.canvas-busy');
      if (busyLabel && event.steps) busyLabel.textContent = `${engineName()} 正在畫 ${event.steps}`;
      if (event.preview) showPreview(event.preview);
      return;
    }
    if (event.subscription) subscription = event.subscription;
    if (event.queue) { queue = event.queue; cloudError = event.cloud || ''; }
    if (event.subscription || event.queue || event.vibes && tab === 'vibe') render();
  };
  /** 邊畫邊看: the picture on its way, laid over the canvas until it is done. */
  let previewUrl = '';
  function showPreview(blob) {
    const box = v.root.querySelector('.canvas-main');
    if (!box) return;
    let img = box.querySelector('.canvas-preview');
    if (!img) { img = ctx.doc.createElement('img'); img.className = 'canvas-preview'; img.alt = ''; box.append(img); }
    const url = ctx.win.URL.createObjectURL(blob);
    img.src = url;
    if (previewUrl) ctx.win.URL.revokeObjectURL(previewUrl);
    previewUrl = url;
  }
  const dispose = v.dispose;
  let viewer = null;
  v.back = () => { if (viewer?.open) { viewer.close(); return true; } return false; };
  v.leave = saveWorkspace;
  ctx.win.addEventListener('pagehide', saveWorkspace);
  v.dispose = () => { saveWorkspace(); ctx.win.removeEventListener('pagehide', saveWorkspace); workspace.close(); epoch++; viewer?.close(); comfyRequest++; plans.dispose(); loras.dispose(); nodes.dispose(); words.dispose(); if (previewUrl) ctx.win.URL.revokeObjectURL(previewUrl); for (const url of urls.values()) ctx.win.URL.revokeObjectURL(url); urls.clear(); dispose(); };
  for (const type of ['click', 'input', 'change']) v.root.addEventListener(type, rememberWorkspace, true);

  v.on('input', '[data-field]', el => {
    const key = el.dataset.field;
    if (key === 'idea') { idea = el.value; grow(el); }
    else if (key === 'prompt') { prompt = el.value; meters(); words.typed(el); }
    else if (key === 'negative') { negative = el.value; meters(); words.typed(el); }
    else if (key === 'char') { characters[Number(el.dataset.index)].prompt = el.value; grow(el); meters(); words.typed(el); }
    else if (key === 'char-neg') { characters[Number(el.dataset.index)].negative = el.value; words.typed(el); }
    else if (key === 'seed') { const n = Number(el.value); seed = el.value === '' || !Number.isFinite(n) ? -1 : Math.max(-1, Math.floor(n)); }
  });
  v.root.addEventListener('focusout', event => { if (event.target.matches?.('[data-field]')) words.left(); });
  v.on('input', '[data-param]', el => { el.previousElementSibling.querySelector('output').textContent = el.dataset.param === 'scale' ? Number(el.value).toFixed(1) : el.dataset.param === 'cfgRescale' ? Number(el.value).toFixed(2) : el.value; });
  v.on('change', '[data-size-input]', el => { try { api.saveDraw({params: {[el.dataset.sizeInput]: Number(el.value)}}); } catch (error) { ctx.notify(error.message, {error: true}); } render(); });
  v.on('change', '[data-char-on]', el => { characters[Number(el.dataset.index)].enabled = el.checked; render(); });
  v.on('change', '[data-pos-guide]', el => { api.saveDraw({positionGrid: {...state().positionGrid, type: el.value}}); render(); });
  v.on('change', '[data-pos-guide-size]', el => { api.saveDraw({positionGrid: {...state().positionGrid, [el.dataset.posGuideSize]: Number(el.value)}}); render(); });
  v.on('input', '[data-grid-text]', el => grid.typed(el));
  v.on('change', '[data-grid-param]', el => grid.picked(el));
  // 位置 on V5: anywhere in the picture, by tapping or dragging.
  v.root.addEventListener('pointerdown', event => {
    const pad = event.target.closest?.('[data-pos-pad]');
    if (!pad) return;
    const i = Number(pad.dataset.index), place = e => {
      const r = pad.getBoundingClientRect();
      if (!r.width || !r.height || !characters[i]) return;
      const center = {x: +Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)).toFixed(3), y: +Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)).toFixed(3)};
      characters[i].center = center; characters[i].position = -1;
      let dot = pad.querySelector('.pos-dot.on');
      if (!dot) { dot = ctx.doc.createElement('i'); dot.className = 'pos-dot on'; dot.textContent = i + 1; pad.append(dot); }
      dot.style.left = center.x * 100 + '%'; dot.style.top = center.y * 100 + '%';
    };
    pad.setPointerCapture?.(event.pointerId);
    place(event);
    const move = e => { place(e); e.preventDefault(); }, up = () => { pad.removeEventListener('pointermove', move); pad.removeEventListener('pointerup', up); pad.removeEventListener('pointercancel', up); render(); };
    pad.addEventListener('pointermove', move); pad.addEventListener('pointerup', up); pad.addEventListener('pointercancel', up);
    event.preventDefault();
  });
  v.on('change', '[data-param]', el => { api.saveDraw({params: {[el.dataset.param]: Number(el.value)}}); render(); });
  v.on('input', '[data-queue]', el => { el.previousElementSibling.querySelector('output').textContent = el.value + (el.dataset.queue === 'gap' ? ' 秒' : ' 次'); });
  v.on('change', '[data-queue]', el => { api.saveDraw({queue: {[el.dataset.queue]: Number(el.value)}}); });
  v.on('change', 'select[data-field]', el => { if (/^comfy-/.test(el.dataset.field)) return; api.saveDraw({params: {[el.dataset.field]: el.value}}); render(); });
  // ComfyUI fields: a select from 讀取, or a typed name when nothing was read.
  v.on('change', '[data-field=comfy-preset]', el => plans.choose(el.value));
  // ComfyUI parameters are saved into the scheme in use as soon as they change.
  // A model picked from the list brings its kind: a UNet or GGUF model is loaded with its own CLIP and VAE.
  v.on('change', '[data-field^=comfy-]:not([data-field=comfy-preset])', el => {
    const key = el.dataset.field.slice(6), patch = {[key]: el.value.trim()};
    if (key === 'model') { const m = comfyInfo?.models?.find(x => x.value === el.value); if (m?.loader) patch.loader = m.loader; }
    try { api.saveDraw({comfy: patch}); } catch (error) { ctx.notify(error.message, {error: true}); } render();
  });
  v.on('input', '[data-comfy]', el => { el.previousElementSibling.querySelector('output').textContent = el.dataset.comfy === 'scale' ? Number(el.value).toFixed(1) : el.value; });
  v.on('change', '[data-comfy]', el => { api.saveDraw({comfy: {[el.dataset.comfy]: Number(el.value)}}); render(); });
  v.on('input', '[data-lora-strength]', el => loras.slide(el));
  v.on('change', '[data-lora-toggle], [data-lora-strength]', el => loras.change(el));
  v.on('change', '[data-cloud]', () => { api.saveDraw({queue: {cloud: cloudFields()}}); cloudNote = null; });
  v.on('change', 'input.switch[data-field]', el => {
    const key = el.dataset.field;
    if (key === 'variety' || key === 'decrisper' || key === 'transparent' || key === 'legacyUc') api.saveDraw({params: {[key]: el.checked}});
    else if (key === 'vibeEnabled') api.saveDraw({vibe: {enabled: el.checked}});
    else if (key === 'vibeNormalize') api.saveDraw({vibe: {normalize: el.checked}});
    else if (key === 'cloud') api.saveDraw({queue: {cloud: {...cloudFields(), enabled: el.checked}}});
    else if (key === 'gptAsk') api.saveDraw({gpt: {ask: el.checked}});
    else api.saveDraw({[key]: el.checked});
    render();
  });
  v.on('input', '[data-vibe-search]', el => vibes.search(el.value));
  v.on('input', '[data-node-search]', el => nodes.search(v.root, el.value));
  v.on('change', '[data-node-value]', el => nodes.change(el));
  v.on('change', '[data-node-file]', el => nodes.pick(el));
  v.on('change', '[data-node-switch]', el => nodes.switched(el));
  v.on('change', '[data-node-output]', el => nodes.output(el));
  v.root.addEventListener('toggle', event => { if (event.target.matches?.('[data-node-card]')) nodes.toggled(event.target); }, true);
  v.on('input', '[data-ref-slider]', el => refs.slide(el));
  v.on('input', '[data-ref-label]', el => refs.label(el));
  v.on('change', '[data-ref-overlay]', el => refs.overlay(el));
  v.on('change', '[data-ref-on], [data-ref-same-outfit]', el => refs.switched(el));
  v.on('change', '[data-ref-zip]', async el => { const file = el.files?.[0]; el.value = ''; if (file) await refs.zip(file); });
  v.on('change', '[data-ref-slider]', () => render());
  v.on('change', '[data-read-png]', async el => { const file = el.files?.[0]; el.value = ''; if (file) await readPicture(file); });
  v.on('change', '[data-vibe-file]', async el => { const files = [...el.files]; el.value = ''; await vibes.importFiles(files); });
  v.on('click', '[data-action]', async el => {
    if (eng() === 'comfy' && await plans.click(el)) return;
    if (eng() === 'comfy' && await loras.click(el)) return;
    if (el.dataset.action?.startsWith('node-') && await nodes.click(el)) return;
    if (el.dataset.action?.startsWith('vibe-') && await vibes.click(el)) return;
    if (el.dataset.action?.startsWith('ref-') && await refs.click(el)) return;
    if (el.dataset.action?.startsWith('tool-') && await tools(el)) return;
    if (el.dataset.action?.startsWith('grid-') && await grid.click(el)) return;
    const index = Number(el.dataset.index);
    switch (el.dataset.action) {
      case 'pocket-image-settings': await openImageSettings(ctx); break;
      case 'tab': tab = el.dataset.tab; await render(); break;
      case 'draw-engine': api.saveDraw({engine: el.dataset.pick}); render(); refreshSubscription(); break;
      case 'gpt-quality': api.saveDraw({gpt: {quality: el.dataset.value}}); render(); break;
      case 'gpt-orientation': api.saveDraw({gpt: {orientation: el.dataset.value}}); render(); break;
      case 'comfy-size': { const [, , width, height] = SIZES.find(s => s[0] === el.dataset.size); api.saveDraw({comfy: {width, height}}); render(); break; }
      case 'comfy-read': await v.busy(el, readComfy); break;
      case 'size': { const [, , width, height] = ALL_SIZES.find(s => s[0] === el.dataset.size); api.saveDraw({params: {width, height}}); render(); break; }
      case 'size-swap': { const {width, height} = state().params; api.saveDraw({params: {width: height, height: width}}); render(); break; }
      case 'nai-effort': api.saveDraw({params: {effort: el.dataset.value}}); render(); break;
      case 'nai-mode': api.saveDraw({params: {mode: el.dataset.value}}); render(); break;
      case 'open-chunks': chunkSheet({ctx, api, onPick: mark => { if (!words.insert(mark, () => v.root.querySelector('[data-field=prompt]'))) ctx.notify('先點一下要放進去的框'); }}); break;
      case 'char-move': { const to = Number(el.dataset.to), [c] = characters.splice(index, 1); characters.splice(to, 0, c); render(); break; }
      case 'dice': seed = Math.floor(Math.random() * 4294967295); render(); break;
      case 'lock': { const locks = state().locks, key = el.dataset.key; api.saveDraw({locks: locks.includes(key) ? locks.filter(k => k !== key) : [...locks, key]}); render(); break; }
      case 'usage-info': usageSheet(); break;
      case 'random-prompt': {
        const made = randomPicture({characters: naiFeatures(state().params.model).captions});
        randomText = made.prompt; randomChars = made.characters.length ? made.characters.map((c, i) => ({name: `角色 ${i + 1}`, prompt: c, position: -1})) : null;
        render();
        break;
      }
      case 'random-use': prompt = randomText; if (randomChars) characters = randomChars; randomText = ''; randomChars = null; render(); break;
      case 'random-clear': randomText = ''; randomChars = null; render(); break;
      case 'thumb': current = index; render(); break;
      case 'pin-result': {
        const id = results[current]?.photoId;
        if (!id) break;
        if (pinned.has(id)) pinned.delete(id);
        else if (pinned.size < MAX_PINS) pinned.add(id);
        else { ctx.notify(`最多固定 ${MAX_PINS} 張，先取消固定一張`); break; }
        render();
        break;
      }
      case 'compare-results': await comparePictures(); break;
      case 'heart': {
        const id = results[current]?.photoId;
        if (!id) break;
        const was = hearts.has(id);
        el.classList.remove('pop');
        if (!was) { void el.offsetWidth; el.classList.add('pop'); }
        await heart(id);
        break;
      }
      case 'cancel-job': api.cancelDraw(el.dataset.key); break;
      case 'cloud-kind': api.saveDraw({queue: {cloud: {...cloudFields(), kind: el.dataset.kind}}}); cloudNote = null; render(); break;
      case 'new-room': { const room = api.newRoomCode(); v.root.querySelector('[data-cloud=room]').value = room; api.saveDraw({queue: {cloud: cloudFields()}}); cloudNote = {ok: true, text: '已生成房間碼。把佇列地址和房間碼發給共用賬號的朋友。'}; render(); break; }
      case 'test-cloud': {
        api.saveDraw({queue: {cloud: cloudFields()}});
        cloudNote = {ok: true, text: '正在連線……'}; render();
        const r = await api.testCloudQueue(cloudFields());
        cloudNote = r.ok ? {ok: true, text: `連線正常。隊裡現在 ${r.length} 張${r.holder ? `，${r.holder} 正在畫` : ''}。`} : {ok: false, text: r.message};
        render();
        break;
      }
      case 'cancel-all': if (await ctx.confirm('取消所有排隊的圖？', '正在畫的那一張也會停下。')) api.cancelAllDraws(); break;
      case 'go-key': ctx.open('engines'); ctx.editEngine?.(eng()); break;
      case 'position': characters[index].position = Number(el.dataset.position); delete characters[index].center; render(); break;
      case 'remove-char': characters.splice(index, 1); render(); break;
      case 'add-custom': if (roomForCharacter()) { characters.push({name: '角色', prompt: '', position: -1}); render(); } break;
      case 'add-char': if (roomForCharacter()) pickCharacter(); break;
      // The big picture opens like the album: swipe to the ones drawn before and after (this visit's column), swipe up
      // for the prompt and parameters of each, to compare them.
      case 'zoom': {
        if (!results.length) break;
        const img = el.querySelector('img'), file = id => resultFile(results.find(r => r.photoId === id) || {photoId: id});
        viewer = openAlbum({ctx, host: v.root.closest('.screen') || ctx.doc.body, ids: results.map(r => r.photoId), index: Math.max(0, current), from: img?.getBoundingClientRect() || null,
          load: id => api.getPhoto(id),
          actions: [
            {key: 'fav', icon: 'heart', label: '收藏', labelOn: '已收藏', on: id => hearts.has(id), run: id => heart(id)},
            {key: 'download', icon: 'download', label: '下載', run: async id => { const {source, name} = await file(id); const [copy] = await pictureCopies(ctx, [{blob: source, name}]) || []; if (copy) ctx.notify('已下載 ' + await saveFile(ctx.doc, copy.blob, copy.name)); }},
            ...(canCopyPicture(ctx.win) ? [{key: 'copy', icon: 'copy', label: '複製', run: async id => { try { await copyPicture(ctx.win, file(id).then(f => f.source)); ctx.notify('已複製'); } catch { ctx.notify('這個瀏覽器不讓複製圖片', {error: true}); } }}] : []),
            ...(canShareFiles(ctx.win) ? [{key: 'share', icon: 'share', label: '分享', run: async id => { const {source, name} = await file(id); try { await shareFile(ctx.doc, source, name); } catch (error) { ctx.notify(error.message, {error: !/已取消/.test(error.message)}); } }}] : []),
            {key: 'delete', icon: 'trash', label: '刪除', danger: true, run: async id => {
              if (!await ctx.confirm('刪除這張圖？', '相簿裡的這張也會一起刪掉。')) return;
              await api.deletePhoto(id);
              results = results.filter(r => r.photoId !== id);
              ctx.notify('已刪除');
              return 'removed';
            }}],
          onClose: () => { const at = results.findIndex(r => r.photoId === viewer?.id); current = at >= 0 ? at : results.length ? Math.min(Math.max(current, 0), results.length - 1) : -1; viewer = null; render(); }});
        break;
      }
      case 'write-prompt':
        if (!idea.trim()) { ctx.notify('先在「想畫什麼」裡說一句'); v.root.querySelector('[data-field=idea]')?.focus(); break; }
        await v.busy(el, async () => {
          el.innerHTML = icon('spin') + '正在寫…';
          const r = await api.writePrompt(idea, characters.map(c => c.name).filter(n => n && n !== '角色'));
          prompt = r.prompt;
          const added = addPeople(r.people);
          render();
          ctx.notify('寫好了' + (r.budget ? `（約 ${r.tokens} / ${r.budget} token）` : '') + '，可以再改；不滿意再點一次' + (added.length ? `。已把${added.join('、')}加進「角色」，外貌會自動帶上` : ''));
        });
        break;
      case 'suggest':
        await v.busy(el, async () => {
          el.innerHTML = icon('spin') + '正在讀劇情…';
          const r = await api.suggestPrompt();
          prompt = r.prompt;
          const added = addPeople(r.people);
          render();
          ctx.notify('已根據最近的劇情寫好提示詞' + (r.budget ? `（約 ${r.tokens} / ${r.budget} token）` : '') + '，可以再改' + (added.length ? `。已把${added.join('、')}加進「角色」` : ''));
        });
        break;
      case 'pick-style': pickStyle(); break;
      case 'count': count = Number(el.dataset.count) || 1; render(); break;
      case 'tools-toggle': toolsOpen = !toolsOpen; render(); break;
      case 'generate': await generate(); break;
    }
  });

  /** The question before pictures that cost: true to go on (paid), false when declined; null when they cost nothing. */
  async function askPaid(q, n = 1) {
    if (q.free !== false) return null;
    if (eng() === 'gpt') { const ask = api.paidPrompt(); return await ctx.confirm(ask.title + (n > 1 ? `（${n} 張）` : ''), ask.text); }
    const notes = (q.vibeAnlas ? `其中 Vibe 約 ${q.vibeAnlas} Anlas（${[q.vibes.encode && `${q.vibes.encode} 個第一次用要編碼`, q.vibes.extra && `超過 4 個多了 ${q.vibes.extra} 個`].filter(Boolean).join('，')}）。` : '')
      + (q.referenceAnlas ? `${q.v5 ? '精準參考' : '角色參考'}每張多扣 ${q.referenceAnlas} Anlas。` : '');
    return await ctx.confirm(n > 1 ? `這 ${n} 張圖會扣 Anlas` : '這張圖會扣 Anlas', `按當前參數和訂閱，${n > 1 ? `每張都` : '這次生成'}要消耗 Anlas${subscription ? `（現有 ${subscription.anlas}）` : ''}。${notes}實際扣多少以 NovelAI 結算為準。`);
  }
  /** V5's free allowance: how much is left and how fast it comes back, as NovelAI's own app says it. */
  function usageSheet() {
    const usage = subscription?.usage;
    if (!usage) return;
    const rate = usageRefillPerDay(usage), left = usage.negative ? 0 : usage.percent;
    ctx.dialog('V5 免費額度', `<div class="group pad usage-sheet"><div class="token-bar"><i style="width:${left}%"></i></div>
      <p><b>剩 ${left}%</b>${usage.purchased ? `，另有 +${usage.purchased}% 額外額度` : ''}（約 ${usageImages(left + (usage.purchased || 0))} 張）</p>
      ${usage.over ? '<p class="hint" style="padding:0">超過 100% 時暫停恢復。</p>' : rate ? `<p class="hint" style="padding:0">每天恢復 ${rate}%（約 ${usageImages(rate)} 張）。</p>` : ''}
      <p class="hint" style="padding:0">${left ? '用完後改扣 Anlas。' : '現在畫 V5 要扣 Anlas，恢復後又是免費的。'}${help('Opus 訂閱在普通尺寸、28 步以內畫 V5 時用這份額度，它會自動慢慢恢復。V4.5 及更早的模型不用它。')}</p></div>`);
  }
  /** One picture back from a request: put together with the rest if it was 聚焦重繪, kept with what it was asked with, downloaded if wanted. */
  async function keepPicture(made, {focus, source, request}) {
    // 聚焦重繪: what came back is the enlarged part; it goes back into the whole picture, and that is the one kept.
    let result = made;
    if (focus) {
      // The drawing comes back by its place in the album, not as a picture.
      const part = await api.getPhoto(made.photoId), whole = await composeFocused(ctx.win, focus, part.blob), photo = await api.addPhoto({name: `NovelAI-${made.seed}.png`, blob: whole, info: made.info});
      await api.deletePhoto(made.photoId);
      result = {...made, photoId: photo.id, params: {...made.params, width: focus.width, height: focus.height}};
    }
    result.request = made.actual || {prompt: request.prompt, negative: request.negative, characters: request.characters};
    result.source = source;
    addResults(result);
    if (state().autoDownload) resultFile(result).then(({source: blob, name}) => saveFile(ctx.doc, blob, name)).catch(() => {});
    return result;
  }
  /**
   * n pictures of one request, each its own request waiting in the queue (so each stays in Opus's free tier, unlike
   * NovelAI's own batch). A fixed seed goes seed, seed+1…; each picture joins the column as it is done. The request is
   * kept with the picture, for 變體 and 增強.
   */
  async function drawMany(request, n = 1, allowPaid = false) {
    busy = true;
    render();
    const fixed = Number.isInteger(request.params?.seed) && request.params.seed >= 0;
    const {focus, source, comesBack, ...asked} = request;
    const jobs = Array.from({length: n}, (_, i) => api.generateImage({...asked, preview: true, params: {...request.params, seed: fixed ? (request.params.seed + i) % 4294967295 : -1}, allowPaid,
      label: request.label + (n > 1 ? ` · ${i + 1}/${n}` : '')}).then(async made => {
      await keepPicture(comesBack ? {...made, params: {...made.params, ...comesBack}} : made, {focus, source, request});
      if (n > 1 && i < n - 1) render();
    }));
    const failed = (await Promise.allSettled(jobs)).find(s => s.status === 'rejected' && !s.reason?.cancelled);
    if (failed) ctx.notify(failed.reason.message);
    if (allowPaid && eng() === 'nai') refreshSubscription(true);
    busy = false;
    render();
  }
  const joinWords = list => list.map(x => (x || '').trim()).filter(Boolean).join(', ');
  async function generate() {
    const s = style(), q = quote(), extra = eng() !== 'comfy' ? await refs.payload() : {base: null, refs: []};
    const paid = await askPaid(q, count);
    if (paid === false) return;
    // 隨機提示詞 only exists for NovelAI; it is drawn in place of what is written.
    const words = eng() === 'nai' && randomText || prompt, people = eng() === 'nai' && randomChars || characters;
    await drawMany({
      prompt: joinWords([s.artist, s.positive, words]),
      negative: joinWords([s.negative, negative]),
      characters: people.filter(c => c.prompt.trim()).map(({name, ...c}) => ({...c})),
      params: eng() === 'nai' ? {...state().params, seed} : {seed}, name: engineName().replace(/\s+/g, ''), label: '繪圖 App · ' + (words.trim().slice(0, 24) || s.name),
      source: {prompt: words, negative, characters: structuredClone(people), params: {...state().params}, styleId: styleId()},
      ...(extra.base ? {base: extra.base} : {}), ...(extra.refs.length ? {refs: extra.refs} : {}), ...(extra.focus ? {focus: extra.focus} : {})
    }, count, paid === true);
  }
  /**
   * 參數網格: every cell one picture in the queue, with the settings of now and the cell's own on top. Without a seed on an
   * axis all share one, so only the parameters differ. The pictures go in the column and the album; at the end they are
   * put together in one sheet with the labels.
   */
  async function drawGrid(plan) {
    if (plan.error) { ctx.notify(plan.error, {error: true}); return; }
    const s = style(), extra = await refs.payload(), now = state().params, sameSeed = seed >= 0 ? seed : Math.floor(Math.random() * 4294967295);
    const people = randomChars || characters, words = randomText || prompt;
    const asked = plan.cells.map(c => ({...c, params: {...now, seed: sameSeed, ...c.overrides.params}, words: c.overrides.prompt ?? words, unwanted: c.overrides.negative ?? negative}));
    const quotes = asked.map(c => api.drawQuote(c.params, refs.extra())), paid = quotes.filter(q => q.free === false).length;
    if (paid && !await ctx.confirm(`這 ${asked.length} 張裡有 ${paid} 張會扣 Anlas`, `按當前參數和訂閱算的${subscription ? `（現有 ${subscription.anlas} Anlas）` : ''}，實際扣多少以 NovelAI 結算為準。排隊時可以取消還沒畫的。`)) return;
    if (quotes.some(q => q.clamped)) ctx.notify('免費檔守衛開著：超過 28 步或 1024×1024 的格子按守衛的範圍畫');
    busy = true;
    render();
    const jobs = asked.map((c, i) => {
      const request = {prompt: joinWords([s.artist, s.positive, c.words]), negative: joinWords([s.negative, c.unwanted]), characters: people.filter(x => x.prompt.trim()).map(({name, ...x}) => ({...x}))};
      return api.generateImage({...request, params: c.params, allowPaid: true, name: 'NovelAI', label: `網格 · ${i + 1}/${asked.length}`, ...(extra.base ? {base: extra.base} : {}), ...(extra.refs.length ? {refs: extra.refs} : {})})
        .then(made => { const {seed: cellSeed, uncondScale, ...own} = c.overrides.params; return keepPicture(made, {focus: extra.focus, request, source: {prompt: c.words, negative: c.unwanted, characters: structuredClone(people), params: {...now, ...own}}}); });
    });
    const done = await Promise.allSettled(jobs), failed = done.find(x => x.status === 'rejected' && !x.reason?.cancelled);
    if (failed) ctx.notify(failed.reason.message);
    const drawn = done.filter(x => x.status === 'fulfilled').length;
    if (drawn > 1) {
      try {
        const pictures = await Promise.all(done.map(async x => x.value ? (await api.getPhoto(x.value.photoId))?.blob || null : null));
        const sheet = await composeGrid(ctx.win, {cells: plan.cells.map((c, i) => ({blob: pictures[i], xLabel: c.xLabel, yLabel: c.yLabel})), columns: plan.columns, rows: plan.rows, axisX: plan.axisX, axisY: plan.axisY});
        if (sheet) {
          const info = [['引擎', 'NovelAI'], ['網格', `${plan.columns}×${plan.rows}`], ...(plan.axisX ? [['X 軸', plan.axisX]] : []), ...(plan.axisY ? [['Y 軸', plan.axisY]] : []), ['畫於', new Date().toLocaleString('zh-CN', {hour12: false})]];
          const photo = await api.addPhoto({name: `NovelAI-網格-${Date.now()}.jpg`, blob: sheet.blob, info});
          addResults({photoId: photo.id, seed: -1, params: {width: sheet.width, height: sheet.height}, prompt: `參數網格 ${plan.columns}×${plan.rows}`, engine: 'nai', tool: 'grid'});
        }
      } catch (error) { ctx.notify('拼網格圖失敗：' + error.message, {error: true}); }
    }
    refreshSubscription(true);
    busy = false;
    render();
  }
  /** What a picture was drawn with, for 變體 and 增強: its own request, else what the app holds now (for a tool's picture). */
  function requestOf(result) {
    if (result?.request) return result.request;
    const s = style();
    return {prompt: [s.artist, s.positive, prompt].map(x => (x || '').trim()).filter(Boolean).join(', '), negative: [s.negative, negative].map(x => (x || '').trim()).filter(Boolean).join(', '),
      characters: characters.filter(c => c.prompt.trim()).map(({name, ...c}) => ({...c}))};
  }
  /** 變體: the shown picture drawn again from itself, as much changed as picked, n times. */
  function variationSheet() {
    const shown = results[current], levels = [['small', '小', .5], ['medium', '中', .7], ['large', '大', .8]];
    let level = 'large', n = Math.max(1, count);
    const d = ctx.dialog('變體', '');
    const draw = () => {
      d.body.innerHTML = `<p class="hint" data-keep-hint>用這張圖原來的提示詞，以它為底圖再畫${n > 1 ? ` ${n} 張` : '一張'}：構圖和人物大致不變，細節、表情、姿勢有變化。</p>
        <div class="field"><span>變化多大</span><div class="segmented" role="group" aria-label="變化多大">${levels.map(([k, l, v]) => `<button type="button" data-level="${k}" aria-pressed="${k === level}">${l}<small>強度 ${v}</small></button>`).join('')}</div></div>
        <div class="field"><span>畫幾張</span><div class="segmented" role="group" aria-label="畫幾張">${[1, 2, 3, 4].map(k => `<button type="button" data-n="${k}" aria-pressed="${k === n}">${k} 張</button>`).join('')}</div></div>
        <p class="hint" data-keep-hint>${icon('alert')}Opus 在 1024×1024 和 28 步以內不扣，其餘按 NovelAI 結算。</p>
        <div class="actions">${btn('variation-run', icon('layers') + `畫 ${n} 張變體`, 'primary')}</div>`;
    };
    draw();
    d.body.addEventListener('click', async e => {
      const pickLevel = e.target.closest('[data-level]')?.dataset.level, pickN = e.target.closest('[data-n]')?.dataset.n;
      if (pickLevel) { level = pickLevel; draw(); return; }
      if (pickN) { n = Number(pickN); draw(); return; }
      if (!e.target.closest('[data-action=variation-run]')) return;
      try {
        const blob = await shownBlob(), strength = levels.find(x => x[0] === level)[2];
        const fitted = await fitBase(ctx.win, blob, (shown?.params?.width || 832) * (shown?.params?.height || 1216));
        d.close();
        await drawMany({...requestOf(shown), params: {...state().params, ...pick(shown?.params), seed: -1}, base: {image: fitted.image, width: fitted.width, height: fitted.height, strength, noise: .1},
          name: 'NovelAI', label: '變體'}, n, true);
      } catch (error) { ctx.notify(error.message, {error: true}); }
    });
  }
  /** 增強: the shown picture made larger, then drawn over lightly with its own prompt (NovelAI's Enhance). */
  async function enhanceSheet() {
    const shown = results[current], blob = await shownBlob(), picture = await pictureData(ctx.win, blob), plain = enhanceSizes(picture.width, picture.height);
    // 最大 (V5): the picture goes as it is, and NovelAI's own model doubles it.
    let most = null;
    if (naiFeatures(shown?.params?.model || state().params.model).maxEnhance) { try { most = maxEnhanceSize(picture.width, picture.height); } catch { /* too long and thin: only the plain sizes */ } }
    const sizes = [...plain, ...(most ? [['max', most.width, most.height]] : [])];
    if (!sizes.length) { ctx.notify('這張圖已經超過增強能處理的大小，無法再放大（普通增強最多約 2048×1536）', {error: true}); return; }
    let size = plain[0] || sizes[0], magnitude = 3, strength = MAGNITUDES[2][0], noise = MAGNITUDES[2][1], apart = false;
    const d = ctx.dialog('增強', '');
    const draw = () => {
      d.body.innerHTML = `<p class="hint" data-keep-hint>先放大，再用它原來的提示詞輕輕重畫一遍，補細節、修糊的地方。原圖 ${picture.width}×${picture.height}。</p>
        <div class="field"><span>放大到</span><div class="segmented" role="group" aria-label="放大到">${sizes.map(([k, w, h]) => `<button type="button" data-size="${k}" aria-pressed="${k === size[0]}">${k === 'max' ? '最大' : `×${k}`}<small>${w}×${h}</small></button>`).join('')}</div></div>
        ${apart ? `<div class="field"><div class="meter-label"><span>強度</span><output>${strength.toFixed(2)}</output></div><input class="slider" type="range" data-enhance="strength" min="0.01" max="0.99" step="0.01" value="${strength}" aria-label="強度"></div>
        <div class="field"><div class="meter-label"><span>噪聲</span><output>${noise.toFixed(2)}</output></div><input class="slider" type="range" data-enhance="noise" min="0" max="0.99" step="0.01" value="${noise}" aria-label="噪聲"></div>`
        : `<div class="field"><div class="meter-label"><span>幅度${help('1 只補一點細節，3 是官網的預設，5 可能連臉都變了。對應官網的強度和噪聲；想自己定就點「分開調」。')}</span><output>${magnitude}</output></div><input class="slider" type="range" data-enhance="magnitude" min="1" max="5" step="1" value="${magnitude}" aria-label="幅度"></div>`}
        ${btn('enhance-apart', apart ? '用幅度' : '分開調強度和噪聲', 'text-button')}
        <p class="hint" data-keep-hint>${icon('alert')}放大後超過 1024×1024 就不在 Opus 免費檔裡，實際扣多少以 NovelAI 結算為準。結果另存一張，原圖還在。</p>
        <div class="actions">${btn('enhance-run', icon('wand') + '增強', 'primary')}</div>`;
    };
    draw();
    d.body.addEventListener('input', e => {
      const key = e.target.dataset.enhance, value = Number(e.target.value);
      if (!key) return;
      if (key === 'magnitude') { magnitude = value; [strength, noise] = MAGNITUDES[value - 1]; e.target.previousElementSibling.querySelector('output').textContent = value; return; }
      if (key === 'strength') strength = value; else noise = value;
      e.target.previousElementSibling.querySelector('output').textContent = value.toFixed(2);
    });
    d.body.addEventListener('click', async e => {
      const k = e.target.closest('[data-size]')?.dataset.size;
      if (k) { size = sizes.find(s => String(s[0]) === k); draw(); return; }
      if (e.target.closest('[data-action=enhance-apart]')) { apart = !apart; if (!apart) [strength, noise] = MAGNITUDES[magnitude - 1]; draw(); return; }
      if (!e.target.closest('[data-action=enhance-run]')) return;
      try {
        const [k, width, height] = size, base = k === 'max' ? {image: picture.image, width: picture.width, height: picture.height, upscaled: true} : {...await scaledPicture(ctx.win, blob, width, height), width, height};
        d.close();
        await drawMany({...requestOf(shown), params: {...state().params, ...pick(shown?.params), steps: 28, seed: -1}, base: {image: base.image, width: base.width, height: base.height, strength, noise, enhance: true, ...(base.upscaled ? {upscaled: true} : {})},
          name: 'NovelAI', label: k === 'max' ? '增強 · 最大' : `增強 ×${k}`, ...(k === 'max' ? {comesBack: {width, height}} : {})}, 1, true);
      } catch (error) { ctx.notify(error.message, {error: true}); }
    });
  }
  /** The parameters of a picture worth carrying to 變體 / 增強 (its model and how it was sampled; not its size or seed). */
  const pick = (p = {}) => Object.fromEntries(['model', 'steps', 'scale', 'sampler', 'schedule', 'cfgRescale', 'variety', 'effort', 'mode', 'quality', 'ucPreset', 'smea', 'decrisper'].filter(k => p[k] !== undefined).map(k => [k, p[k]]));

  // ---------- NovelAI's tools on the shown picture ----------
  /** [action, icon, name, what it does, costs Anlas] */
  const PICTURE_TOOLS = [['tool-base', 'image', '當底圖', '圖生圖 · 區域性重繪', false], ['tool-ref', 'person', '當參考', '', false], ['tool-vibe', 'layers', '當 Vibe', '學它的畫風', false], ['tool-variation', 'layers', '變體', '照著再畫幾張', false],
    ['tool-enhance', 'star', '增強', '放大後補細節', true], ['tool-upscale', 'expand', '放大', '2 倍', true], ['tool-director', 'wand', '導演工具', '去背景 · 線稿 · 畫素對齊…', false],
    ['tool-settings', 'edit', '用它的設定', '提示詞和參數', false], ['tool-seed', 'dice', '用它的種子', '接著微調', false], ['tool-cover', 'image', '當效果圖', '放到它的畫風上', false]];
  /** One line under the picture; opened, a grid of what can be done with it. */
  const toolsHTML = keyed => `<div class="pic-tools${toolsOpen ? ' open' : ''}"><button type="button" class="pic-tools-toggle" data-action="tools-toggle" aria-expanded="${toolsOpen}">${icon('wand')}<span><b>用這張圖繼續</b><small>${toolsOpen ? '收起' : '底圖 · 參考 · Vibe · 變體 · 增強 · 放大 · 導演工具 · 設定'}</small></span>${icon('down')}</button>`
    + (toolsOpen ? `<div class="pic-tools-grid" role="group" aria-label="用這張圖">${PICTURE_TOOLS.map(([action, glyph, name, what, paid]) => `<button type="button" class="pic-tool" data-action="${action}"${(paid && busy) || (!keyed && (paid || action === 'tool-variation' || action === 'tool-vibe')) ? ' disabled' : ''}><span class="pic-tool-ico">${icon(glyph)}</span><b>${name}</b><small>${what || referenceTitle(state().params.model)}</small>${paid ? '<em>扣 Anlas</em>' : ''}</button>`).join('')}</div>` : '') + '</div>';
  const shownBlob = async () => { const r = results[current]; const photo = r && await api.getPhoto(r.photoId); if (!photo?.blob) throw Error('這張圖已經不在相簿裡了'); return photo.blob; };
  /** A tool's picture joins the column like a drawing. */
  async function runTool(input) {
    busy = true; render();
    try {
      const {more = [], ...result} = await api.naiTool({...input, name: 'NovelAI'});
      // 去背景 answers with several versions: all of them join the column, to pick from.
      addResults(result, ...more);
      refreshSubscription(true);
    } catch (error) { if (!error.cancelled) ctx.notify(error.message, {error: true}); }
    busy = false; render();
  }
  async function tools(el) {
    try {
      switch (el.dataset.action) {
        case 'tool-base': await refs.useAsBase(await shownBlob()); tab = 'refs'; render(); ctx.notify('已放進「參考圖」當底圖'); return true;
        case 'tool-ref': await refs.useAsRef(await shownBlob()); tab = 'refs'; render(); ctx.notify('已放進「參考圖」當' + referenceTitle(state().params.model)); return true;
        case 'tool-vibe': await pictureAsVibe(await shownBlob(), `畫的圖-${results[current]?.seed >= 0 ? results[current].seed : Date.now()}.png`); return true;
        case 'tool-upscale': {
          const picture = await pictureData(ctx.win, await shownBlob()), k = upscaleBy(picture.width, picture.height);
          if (!k) { ctx.notify(`這張圖已經很大了，放大後會超過 ${UPSCALE_MAX} 畫素`); return true; }
          if (!await ctx.confirm(`放大到 ${picture.width * k}×${picture.height * k}？`, `用 NovelAI 放大 ${k} 倍（只放大，不改畫面），可能扣 Anlas${subscription ? `（現有 ${subscription.anlas}）` : ''}，實際扣多少以 NovelAI 結算為準。放大後的圖另存一張，原圖還在。`)) return true;
          await runTool({tool: 'upscale', ...picture});
          return true;
        }
        case 'tool-director': directorSheet(); return true;
        case 'tool-cover': {
          // On the 畫風 it was drawn with, whichever is in use now.
          const made = results[current]?.source?.styleId, target = state().styles.find(s => s.id === made) || style();
          await api.setStyleCover(target.id, await shownBlob()); render(); ctx.notify(`已放到「${target.name}」的效果圖`);
          return true;
        }
        case 'tool-seed': { const r = results[current]; if (!(r?.seed >= 0)) { ctx.notify('這張圖沒有種子'); return true; } seed = r.seed; tab = 'params'; render(); ctx.notify(`種子換成 ${r.seed}`); return true; }
        case 'tool-settings': {
          const r = results[current];
          if (!r?.source) { ctx.notify('這張圖沒有記下設定（工具做出來的圖和讀入的圖沒有）'); return true; }
          const locks = state().locks;
          if (!locks.includes('prompt')) prompt = r.source.prompt;
          if (!locks.includes('negative')) negative = r.source.negative;
          if (!locks.includes('characters')) characters = keepPlaces(structuredClone(r.source.characters), locks);
          api.saveDraw({params: unlockedParams(r.source.params, locks)}); tab = 'prompt'; render(); ctx.notify(locks.length ? '換成這張的設定了，鎖住的沒動，種子也沒動' : '提示詞和參數都換成這張的了，種子沒動');
          return true;
        }
        case 'tool-variation': variationSheet(); return true;
        case 'tool-enhance': await enhanceSheet(); return true;
      }
    } catch (error) { ctx.notify(error.message, {error: true}); return true; }
    return false;
  }
  /** 導演工具: pick a tool (and, for 上色 / 換表情, words, a mood and how much to clean up), then run it on the shown picture. */
  function directorSheet() {
    let tool = api.drawReady() ? 'bg-removal' : 'pixel-snap';
    const d = ctx.dialog('導演工具', '');
    const draw = () => {
      const words = DIRECTOR_WORDS.includes(tool);
      d.body.innerHTML = `<div class="director-tools" role="group" aria-label="選一個工具">${Object.entries({...DIRECTOR_TOOLS, 'pixel-snap': '畫素對齊'}).map(([k, l]) => `<button type="button" data-tool="${k}" aria-pressed="${k === tool}"${k !== 'pixel-snap' && !api.drawReady() ? ' disabled' : ''}>${l}</button>`).join('')}</div>
        ${tool === 'pixel-snap' ? `<p class="hint" data-keep-hint>把放大過的畫素畫還原到畫素格，可以先預覽。這個工具在本機執行。</p><div class="actions">${btn('director-run', icon('sliders') + '預覽畫素對齊', 'primary')}</div>` : `
        <p class="hint">${{'bg-removal': '把人物留下，背景變透明。會給好幾個版本，都放進右邊的小圖，挑一張。', lineart: '變成乾淨的線稿。', sketch: '變成鉛筆素描。', colorize: '給線稿或黑白圖上色，可以寫想要的顏色。', emotion: '換一個表情，其餘儘量不動。正臉、平靜表情的圖效果最好。', declutter: '去掉畫面裡的文字、水印和雜物。', 'declutter-keep-bubbles': '去掉雜物和文字，留下對話氣泡。'}[tool]}</p>
        ${tool === 'emotion' ? `<div class="field"><span>換成</span><div class="emotion-chips">${EMOTIONS.map(([k, l]) => `<button type="button" data-mood="${k}" aria-pressed="${k === (d.mood || 'happy')}">${l}</button>`).join('')}</div></div>` : ''}
        ${words ? `<div class="field"><span>${tool === 'colorize' ? '想要的顏色（可以不寫）' : '補充說明（可以不寫）'}</span><input data-director="prompt" value="${esc(d.words || '')}" placeholder="${tool === 'colorize' ? '例如：silver hair, blue eyes, red dress' : '例如：blushing, looking away'}"></div>
          <div class="field"><div class="meter-label"><span>${tool === 'emotion' ? '減弱程度' : '去瑕疵'}${help(tool === 'emotion' ? '0 是表情最明顯，越大越輕微。' : '越大噪點和過沖的顏色越少，給已經有顏色的圖上色時有用。')}</span><output>${d.defry || 0}</output></div><input class="slider" type="range" data-director="defry" min="0" max="5" step="1" value="${d.defry || 0}" aria-label="${tool === 'emotion' ? '減弱程度' : '去瑕疵'}"></div>` : ''}
        <p class="hint" data-keep-hint>${icon('alert')}導演工具會扣 Anlas，實際扣多少以 NovelAI 結算為準。結果另存一張，原圖還在。</p>
        <div class="actions">${btn('director-run', icon('wand') + DIRECTOR_TOOLS[tool], 'primary', busy ? 'disabled' : '')}</div>`}`;
    };
    d.mood = 'happy'; d.words = ''; d.defry = 0;
    draw();
    d.body.addEventListener('input', e => { const k = e.target.dataset.director; if (k === 'prompt') d.words = e.target.value; if (k === 'defry') { d.defry = Number(e.target.value); e.target.previousElementSibling.querySelector('output').textContent = e.target.value; } });
    d.body.addEventListener('click', async e => {
      const t = e.target.closest('[data-tool]')?.dataset.tool, mood = e.target.closest('[data-mood]')?.dataset.mood;
      if (t) { tool = t; draw(); return; }
      if (mood) { d.mood = mood; draw(); return; }
      if (!e.target.closest('[data-action=director-run]')) return;
      try {
        const blob = await shownBlob();
        d.close();
        if (tool === 'pixel-snap') {
          await pixelSheet(ctx, blob, async (picture, width, height) => {
            const photo = await api.addPhoto({name: '畫素對齊.png', blob: picture, info: [['工具', '畫素對齊'], ['尺寸', `${width}×${height}`]]});
            addResults({photoId: photo.id, seed: -1, params: {width, height}, prompt: '畫素對齊', engine: 'nai', tool});
            render();
            ctx.notify('已存到相簿');
          });
        } else await runTool({tool, ...await pictureData(ctx.win, blob), prompt: d.words, mood: d.mood, defry: d.defry});
      } catch (error) { ctx.notify(error.message, {error: true}); }
    });
  }
  /** Characters coming in keep the places of the ones there, when those are locked. */
  function keepPlaces(next, locks = state().locks) {
    if (!locks.includes('positions')) return next;
    return next.map((c, i) => { const old = characters[i]; if (!old) return c; const {center, ...rest} = c; return {...rest, position: old.position, ...(old.center ? {center: old.center} : {})}; });
  }
  /** A picture as a new vibe: what it costs comes at its first use. */
  async function pictureAsVibe(blob, name) {
    const r = await api.importVibes([new ctx.win.File([blob], name, {type: blob.type || 'image/png'})]);
    if (r.errors.length) { ctx.notify(r.errors[0].message, {error: true}); return; }
    tab = 'vibe'; render();
    ctx.notify(r.updated && !r.added ? '這張圖已經是 Vibe 了，在下面找它' : '已存成 Vibe，點開它能調強度和提取資訊量');
  }
  /** 讀圖: what a picture holds; the sheet says what to take from it, or what else to do with it. */
  async function readPicture(file) {
    const buffer = await file.arrayBuffer();
    const found = await readNovelAI(buffer), carried = await embeddedVibeFile(buffer).catch(() => null);
    pictureSheet({ctx, file, found, carried: !!carried, locks: state().locks,
      take: choice => takePicture(file, found, choice),
      use: async kind => {
        if (kind === 'base') { await refs.useAsBase(file); tab = 'refs'; render(); ctx.notify('已放進「參考圖」當底圖'); }
        else if (kind === 'ref') { await refs.useAsRef(file); tab = 'refs'; render(); ctx.notify('已放進「參考圖」當' + referenceTitle(state().params.model)); }
        else await pictureAsVibe(file, file.name || 'Vibe.png');
      }});
  }
  /** 讀進來: what was chosen from a NovelAI PNG put back into the app. */
  async function takePicture(file, found, choice) {
    const locks = state().locks, words = choice.actual && found.actual ? found.actual : found, tidy = text => choice.clean ? cleanBrackets(text) : text;
    if (choice.prompt && !locks.includes('prompt')) prompt = tidy(words.prompt);
    if (choice.negative && !locks.includes('negative')) negative = tidy(words.negative);
    if (choice.characters && !locks.includes('characters') && words.characters.length) {
      const incoming = words.characters.map((c, i) => ({name: '角色 ' + (i + 1), prompt: tidy(c.prompt), negative: tidy(c.negative), position: found.characters[i]?.position ?? -1, ...(found.characters[i]?.center ? {center: found.characters[i].center} : {})}));
      characters = choice.addCharacters ? [...characters, ...incoming] : keepPlaces(incoming, locks);
    }
    const {seed: read, ...allParams} = found.params, params = choice.settings ? unlockedParams(allParams, locks) : {};
    if (choice.seed && Number.isInteger(read) && !locks.includes('seed')) seed = read;
    if (Object.keys(params).length) { try { api.saveDraw({params}); } catch (error) { ctx.notify(error.message, {error: true}); } }
    if (choice.vibes && !locks.includes('vibes') && found.vibes?.length) await api.importPictureVibes(found.vibes, {model: found.model || state().params.model, name: '讀入的 Vibe', append: choice.addVibes});
    randomText = ''; randomChars = null;
    // The picture itself joins the column (and the album) with what it was drawn with: swipe up on it to read it, and
    // its tools (變體, 增強…) draw from its own prompt.
    const chars = found.characters.map(c => ({prompt: c.prompt, position: c.position}));
    const info = [['來源', '讀入的 NovelAI 圖'], ['模型', allParams.model], ['步數', allParams.steps], ['CFG', allParams.scale], ['取樣器', allParams.sampler],
      ['種子', Number.isInteger(read) ? read : ''], ['提示詞', found.prompt], ['負面', found.negative], ['角色', chars.map(c => c.prompt).join(' | ')]].filter(([, v]) => v !== undefined && v !== null && String(v).trim());
    try {
      const photo = await api.addPhoto({name: file.name || 'NovelAI.png', blob: file, info});
      addResults({photoId: photo.id, seed: Number.isInteger(read) ? read : -1, params: {...state().params, ...allParams}, prompt: found.prompt, engine: 'nai', request: {prompt: found.prompt, negative: found.negative, characters: chars}});
    } catch (error) { ctx.notify(error.message, {error: true}); }
    tab = 'prompt';
    render();
    ctx.notify('讀進來了。畫風的畫師串和固定串還會接在前面，不想要可以先換個空畫風');
  }

  /** As many people as the model can tell apart. */
  function roomForCharacter() {
    const most = eng() === 'nai' ? naiFeatures(state().params.model).characters : 0;
    if (most && characters.length >= most) { ctx.notify(`這個模型一張圖最多 ${most} 個角色`); return false; }
    return true;
  }
  /** The registered people a written prompt names, added to 角色 with their looks (once). Returns who was added. */
  function addPeople(names = []) {
    const routes = api.rolesHere?.() || api.getState().routes, added = [];
    for (const name of names) {
      const r = routes.find(x => x.name === name);
      if (!r || characters.some(c => c.name === r.name)) continue;
      characters.push({name: r.name, prompt: r.appearance || '', ...(r.negative ? {negative: r.negative} : {}), position: -1});
      added.push(r.name);
    }
    return added;
  }
  function pickCharacter() {
    // The card in the tavern now first: with dozens of roles from other cards the ones wanted are otherwise far down.
    const space = api.phoneSpace?.() || {}, here = r => !!space.key && ((space.members || []).includes(r.name) || !!r.cards?.includes(space.key)), all = api.getState().routes;
    const routes = [...all.filter(here), ...all.filter(r => !here(r))];
    const d = ctx.dialog('從角色裡新增', routes.length
      ? `${routes.length > 8 ? '<div class="field"><input class="search" type="search" data-pick-search placeholder="搜尋名字" aria-label="搜尋角色"></div>' : ''}<div class="group">${routes.map(r => `<button class="list-row" data-pick="${esc(r.id)}" data-name="${esc([r.name, ...(r.aliases || [])].join(' ').toLowerCase())}">${avatar(r.name, r.voice ? r.engine : 'none', 36)}<span><strong>${esc(r.name)}</strong><small>${esc(r.appearance?.trim() || '還沒有填寫外貌 tag')}</small></span>${icon('add')}</button>`).join('')}</div>`
      : '<p class="hint">還沒有角色。可以先在角色 App 裡新增，並填寫外貌 tag。</p>');
    d.body.addEventListener('click', e => {
      const b = e.target.closest('[data-pick]');
      if (!b) return;
      const r = routes.find(x => x.id === b.dataset.pick);
      characters.push({name: r.name, prompt: r.appearance || '', ...(r.negative ? {negative: r.negative} : {}), position: -1});
      d.close();
      render();
    });
    d.body.addEventListener('input', e => {
      if (e.target.dataset?.pickSearch === undefined) return;
      const word = e.target.value.trim().toLowerCase();
      for (const b of d.body.querySelectorAll('[data-pick]')) b.hidden = !!word && !b.dataset.name.includes(word);
    });
  }

  // 畫風: ui/draw-styles.js.
  const {pickStyle} = styleSheets({ctx, state, styleId, style, render, shownPicture: () => results[current] ? shownBlob() : null, afterPaid: () => refreshSubscription(true)});
  watchCovers(v.root);

  readHearts();
  render();
  refreshSubscription();
  return v;
}
