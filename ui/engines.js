import {worldText} from '../core/world.js';
import {SONG_KEYS, SING_NAMES, LYRIA_MODELS, REPLICATE_MODELS} from '../core/song-engines.js';
import {createView, esc, engines, btn, field, input, select, textArea, toggle, heading, help, groupTitle, plate, menu} from './common.js';

const TIERS = {0: '未訂閱', 1: 'Tablet', 2: 'Scroll', 3: 'Opus'};
import {fishAccount, fishAccountFacts} from './fish-account.js';
import {icon, spark} from './icons.js';
import {swipeRow, mountSwipeList} from './swipe-list.js';
import {layerSort} from './layer-sort.js';
import {layerTree, tidyGroups, arrangeRows} from '../core/layers.js';
import {fly} from './carry.js';
import {openCustomCatalog, modelPicker} from './custom-catalog.js';
import {voiceModelControl, chooseVoiceModel} from './voice-model-picker.js';
import {catalogDefaults, officialSpeechService, CUSTOM_TEMPLATES, voicesFromFolder, shortLanguage, customHint, customSlots, voiceFromLink} from '../core/custom-voice.js';
import {cleanAddress, fromCurl} from '../core/custom-detect.js';

export function enginesApp(ctx) {
  const {api} = ctx, v = createView(ctx, 'engines'), drafts = new Map();
  let engine = null, dirty = false, subscription = null, subscriptionError = '', subscriptionStatus = 0, textDraft = null, textProfilePick = false, models = [], subscriptionLoad = 0;
  const voiceDirectories=new Map();
  // ComfyUI: what the last connection check found ({models, samplers, schedulers} or {error}), and the tavern's workflows.
  let comfyInfo = null, comfyRequest = 0;
  let gptList = [], gptStatus = '', gptRequest = 0;
  let customVoiceQuery = '', customVoiceSwipe = null;
  // The wallet is a stack: the last card is the one in front. A tap on another card draws it to the front; a tap on
  // the front card opens it.
  // The cards come in three pockets: 影像 (the drawing engines), 語音 (the voice engines), 文字 (text and vector models).
  // order: the cards from back to front (the last of each pocket is in front); the engine in use starts in front.
  const GROUPS = [
    {id: 'image', title: '影像', en: 'IMAGE', glyph: 'image', ids: ['nai', 'gpt', 'comfy']},
    {id: 'text', title: '文字', en: 'TEXT · VECTOR', glyph: 'chat', ids: ['embed', 'llm']},
    {id: 'music', title: '音樂', en: 'MUSIC', glyph: 'music', ids: [...SONG_KEYS].reverse()}];
  const groupOf = id => GROUPS.find(g => g.ids.includes(id));
  let order = (() => {
    const s = api.getState(); // Tavern Pocket: no voice engine cards
    const drawing = ['nai', 'gpt', 'comfy'].filter(x => x !== s.draw.engine);
    return [...drawing, s.draw.engine, 'embed', 'llm', ...[...SONG_KEYS].reverse()];
  })();
  /** The card in front of its pocket. */
  const frontOf = id => groupOf(id).ids.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b)).at(-1);
  // 向量模型 being edited (not saved yet).
  let embedDraft = null, embedModels = [];
  const IMAGE = ['nai', 'gpt', 'comfy'];
  // Voice balances shown on the ElevenLabs and Fish cards: engine -> {value, error, loading}.
  const balances = new Map(), PRICED = ['eleven', 'fish'];
  const number = n => Number(n).toLocaleString('zh-CN');
  let fishCredits = {}, fishCreditLoad = 0, fishCreditRefreshQueued = false;
  const fishCreditText = () => fishCredits.loading ? '讀取中…' : fishCredits.error ? '讀取失敗' : fishCredits.value?.remaining != null ? number(fishCredits.value.remaining) : fishCredits.value ? '未返回數值' : '—';
  const fishCreditNote = () => fishCredits.error || (fishCredits.value?.remaining === null ? '服務返回了積分明細，但沒有可識別的剩餘數值，可嘗試重新整理積分。' : '這裡是 Fish 網頁訂閱積分，不是 API 美元餘額；配音後自動更新。');
  function paintFishCredits() {
    if (v.disposed || !api.fishSubscriptionStatus?.().connected) return;
    for (const node of v.root.querySelectorAll('[data-fish-credit-balance]')) node.textContent = fishCreditText();
    for (const node of v.root.querySelectorAll('[data-fish-credit-note]')) { node.textContent = fishCreditNote(); node.classList.toggle('error-copy', !!fishCredits.error); }
    for (const node of v.root.querySelectorAll('[data-fish-account-facts]')) node.innerHTML = fishAccountFacts(fishCredits.value);
    for (const node of v.root.querySelectorAll('[data-action=fish-refresh]')) node.disabled = !!fishCredits.loading;
  }
  function clearFishCredits() { fishCreditLoad++; fishCredits = {}; fishCreditRefreshQueued = false; }
  async function loadFishCredits(refresh = false) {
    if (v.disposed || !api.fishSubscriptionStatus?.().connected) return;
    if (fishCredits.loading) { if (refresh) fishCreditRefreshQueued = true; return; }
    if (!refresh && fishCredits.loaded && Date.now() - fishCredits.loaded < 60000) return;
    const ticket = ++fishCreditLoad;
    fishCredits = {...fishCredits, loading: true}; paintFishCredits();
    try {
      if (!api.fishSubscriptionCredits) throw Error('積分讀取功能未載入，請更新完整外掛並重新整理酒館頁面');
      const value = await api.fishSubscriptionCredits(refresh);
      if (ticket !== fishCreditLoad || v.disposed || !api.fishSubscriptionStatus?.().connected) return;
      fishCredits = {value, loading: false, error: '', loaded: Date.now()};
    } catch (error) {
      if (ticket !== fishCreditLoad || v.disposed || !api.fishSubscriptionStatus?.().connected) return;
      fishCredits = {loading: false, error: error.message, loaded: Date.now()};
    }
    // Update only the balance nodes: a slow response must not erase a key or parameter being typed.
    paintFishCredits();
    if (fishCreditRefreshQueued) { fishCreditRefreshQueued = false; return loadFishCredits(true); }
  }
  const balanceText = id => {
    const b = balances.get(id)?.value;
    if (!b) return '—';
    return b.kind === 'characters' ? number(b.left) : '$' + b.credit.toFixed(2);
  };
  async function loadBalance(id, refresh = false) {
    if (id === 'fish' && api.fishSubscriptionStatus?.().connected) return loadFishCredits(refresh);
    if (!PRICED.includes(id) || !api.keyStatus(id)) return;
    const entry = balances.get(id) || {};
    balances.set(id, {...entry, loading: true});
    try { balances.set(id, {value: await api.voiceBalance(id, refresh), error: '', loading: false}); }
    catch (error) { balances.set(id, {value: entry.value || null, error: error.message, loading: false}); }
    if (!v.disposed && engine === null) render();
    else if (!v.disposed && engine === id) {
      const group = v.root.querySelector('[data-voice-balance-group]');
      if (group) group.outerHTML = balanceGroup();
      for (const node of v.root.querySelectorAll('[data-voice-balance]')) node.textContent = balanceText(id);
    }
  }
  const draft = () => drafts.get(engine);
  const changed = () => { dirty = true; const e = v.root.querySelector('[data-save-state]'); if (e) e.textContent = '未儲存'; };

  /** The saved keys of a voice engine, one row each: never the key, only its last characters. */
  const keyRows = id => {
    const list = api.keyList?.(id) || [];
    if (!list.length) return '';
    return `<div class="key-list">${list.map((k, i) => `<div class="key-row${k.current ? ' current' : ''}"><span class="key-no" aria-label="第 ${i + 1} 個">${i + 1}</span><span class="mono">•••• ${esc(k.tail)}</span>${k.current ? plate('正在用') : ''}${k.refused ? '<small class="error-copy">這次被拒</small>' : ''}${!k.current && list.length > 1 ? `<button class="text-button" data-action="use-key" data-index="${i}" aria-label="改用第 ${i + 1} 個金鑰">用這個</button>` : ''}<button class="text-button" data-action="remove-key" data-index="${i}" aria-label="刪除第 ${i + 1} 個金鑰">刪除</button></div>`).join('')}</div>`;
  };
  /** The text model preset being edited (the draft's active one). */
  const textPreset = () => textDraft.presets.find(p => p.id === textDraft.active) || textDraft.presets[0];
  const song = id => SONG_KEYS.includes(id);
  const nameOf = id => song(id) ? SING_NAMES[id] : id === 'nai' ? 'NovelAI' : id === 'gpt' ? 'GPT 生圖' : id === 'comfy' ? 'ComfyUI' : id === 'llm' ? '文字模型' : id === 'embed' ? '向量模型' : '';
  function card(id, tag = 'button') {
    // the settings once per card (each read is a copy of all of them)
    const st = api.getState();
    const comfy = id === 'comfy', saved = comfy ? !!st.draw.comfy.url : api.keyStatus(id), nai = id === 'nai', llm = id === 'llm', vector = id === 'embed', d = st.draw, fishSubscribed = id === 'fish' && !!api.fishSubscriptionStatus?.().connected;
    const em = vector ? (engine === 'embed' && embedDraft ? embedDraft : st.embed) : null;
    const name = nameOf(id), t = llm ? (engine === 'llm' && textDraft ? textDraft : st.text) : null, custom = t?.source === 'custom';
    const activeTextPreset = llm && custom ? (t.presets.find(p => p.id === t.active) || t.presets[0]) : null;
    const activeProfileInfo = activeTextPreset?.profile ? (api.tavernConnectionProfiles?.()?.profiles || []).find(p => p.id === activeTextPreset.profile) : null;
    const fields = song(id) ? [['MODEL', id === 'lyria' ? st.music.sing.lyriaModel : id === 'replicate' ? st.music.sing.replicateModel : 'StepAudio 3'], ['USE', '寫歌']]
      : vector ? [['MODEL', em.model || '未填寫'], ['MEMORY', em.enabled ? '語義檢索' : '本地檢索']]
      : id === 'gpt' ? [['MODEL', d.gpt.model], ['QUALITY', d.gpt.quality.toUpperCase()]]
      // A workflow that names its own model has nothing left to choose.
      : comfy ? [['MODEL', d.comfy.workflow && !d.comfy.workflow.includes('"%model%"') ? '工作流決定' : d.comfy.model ? d.comfy.model.replace(/\.[^.]*$/, '').slice(0, 18) : '未選'], ['WORKFLOW', d.comfy.workflows.find(p => p.id === d.comfy.activeWorkflow)?.name || '預設工作流']]
      : llm
      ? [['SOURCE', !custom ? 'TAVERN' : activeTextPreset?.profile ? 'TAVERN PROFILE' : activeTextPreset?.proxy ? 'CUSTOM · PROXY' : 'CUSTOM API'], ['MODEL', !custom ? '跟隨酒館' : activeTextPreset?.profile ? (activeProfileInfo?.model || activeProfileInfo?.name || '酒館連線配置') : activeTextPreset?.model || '未填寫']]
      : nai
      ? [['TIER', subscription ? TIERS[subscription.tier] || '未知' : '—'], ['ANLAS', subscription ? String(subscription.anlas) : '—']]
      : id === 'custom'
        ? [['API', (st.connections.custom.params.url || '').replace(/^https?:\/\//, '').split('/')[0] || '未填寫'], ['VOICES', (st.connections.custom.params.voices || []).length + ' 個']]
      : fishSubscribed
        ? [['MODEL', st.connections.fish.model], ['BALANCE', fishCreditText()]]
      : PRICED.includes(id) && saved
        ? [['MODEL', st.connections[id].model], [id === 'eleven' ? 'CREDITS' : 'BALANCE', balanceText(id)]]
        : [['MODEL', st.connections[id].model], ['ROLES', st.routes.filter(r => r.engine === id && r.voice).length + ' 個角色']];
    const front = frontOf(id) === id;
    const attrs = tag === 'button' ? `data-action="engine" data-engine="${id}" aria-label="${name}，${front ? '點一下開啟' : '點一下抽到最前面'}"` : `data-engine="${id}"`;
    const dots = comfy ? '' : `•••• •••• •••• ${api.keyHint?.(id) || '••••'}`;
    const ownApi = id === 'custom' ? (st.connections.custom.params.url || '').replace(/^https?:\/\//, '') : '';
    const number = fishSubscribed ? '已連線 Fish 賬戶 · 訂閱積分' : id === 'custom' ? (ownApi || '還沒填介面地址 · 點卡片去填寫') : vector ? (em.enabled ? (saved ? dots : '未繫結金鑰 · 本地介面可以不填') : '沒開 · 記憶用本地檢索') : comfy ? d.comfy.url.replace(/^https?:\/\//, '') : llm ? (custom ? (activeTextPreset?.profile ? (activeProfileInfo ? `酒館連線：${activeProfileInfo.name}` : '酒館連線配置') : saved ? dots : '未繫結金鑰 · 點卡片去填寫') : '用酒館當前連線的模型') : saved ? dots : '未繫結金鑰 · 點卡片去填寫';
    return worldText`<${tag} class="bank-card${tag === 'div' ? ' detail-card' : ''}" ${attrs}>${spark()}
      <span class="card-top"><span class="card-name">${name}</span><span class="card-kind">${IMAGE.includes(id) ? 'IMAGE' : song(id) ? 'MUSIC' : llm ? 'TEXT' : vector ? 'VECTOR' : 'TEXT'}${icon('nfc')}</span></span>
      <span class="card-chip"></span>
      <span class="card-number${number.startsWith('•') || comfy || ownApi ? '' : ' none'}${comfy || ownApi ? ' address' : ''}">${number}</span>
      <span class="card-bottom">${fields.map(([k, value]) => `<span><span class="k">${k}</span><span class="v"${fishSubscribed && k === 'BALANCE' ? ' data-fish-credit-balance' : PRICED.includes(id) && ['CREDITS', 'BALANCE'].includes(k) ? ' data-voice-balance' : ''}>${esc(value)}</span></span>`).join('')}<span class="card-brand">傳音玉符</span></span></${tag}>`;
  }

  const relayNoSubscription = () => !subscription && subscriptionStatus === 404 && !!api.getState().draw.relay.url;
  /** What the relay check found, one line each for drawing and the subscription. */
  function probeReport(r) {
    const d = r.draw, s = r.subscription, where = r.relay ? '中轉' : 'NovelAI';
    const draw = d.ok ? `✓ 出圖介面通了${d.status === 429 ? '，不過賬號現在正忙（429）' : ''}（只發了一個空請求試探，沒有出圖，不扣 Anlas）${d.via === 'proxy' ? '。中轉不讓網頁直接訪問，是經酒館轉發連上的，出圖也會自動走酒館' : ''}`
      : d.status === 0 ? `✗ ${esc(d.reason || `連不上${where}：${r.relay ? '地址不對，或者中轉沒有允許跨域（CORS）' : '網路不通'}`)}`
      : [401, 403].includes(d.status) ? `✗ ${where}拒絕了金鑰（${d.status}）：請填寫${r.relay ? '中轉要求的' : '正確的'}金鑰`
      : d.status === 404 ? `✗ 出圖介面 404：外掛請求的是「${esc(api.getState().draw.relay.url || 'https://image.novelai.net')}/ai/generate-image」，${where}不認這個路徑。中轉地址只填到這個路徑前面為止。`
      : `? 出圖介面返回 ${d.status}，說不準能不能出圖，可以直接試著畫一張`;
    const sub = s.ok ? `✓ 讀到訂閱：${TIERS[s.tier] || '未知檔位'}`
      : r.relay && s.status === 404 ? `— 這個中轉不轉發查訂閱，不影響出圖。${api.getState().draw.relay.assumeOpus ? '已經按 Opus 算。' : '想自動出圖，開啟「讀不到訂閱時按 Opus 算」。'}`
      : `✗ 查訂閱失敗：${esc(s.message)}`;
    return `<div class="group pad"><p class="probe-line">${draw}</p><p class="probe-line">${sub}</p></div>`;
  }
  async function loadSubscription(refresh) {
    const load = ++subscriptionLoad;
    subscriptionError = ''; subscriptionStatus = 0;
    try { const result = await api.naiSubscription(refresh); if (load !== subscriptionLoad) return; subscription = result; }
    catch (error) { if (load !== subscriptionLoad) return; subscription = null; subscriptionError = error.message; subscriptionStatus = error.status || 0; }
    if (!v.disposed && (engine === null || engine === 'nai')) {
      // A balance response may arrive while the user is typing the new connection.
      const fields = [...v.root.querySelectorAll('[data-field]')].filter(el => el.type !== 'checkbox').map(el => [el.dataset.field, el.value, el.classList.contains('secret-visible')]);
      render();
      for (const [name, value, visible] of fields) { const el = v.root.querySelector(`[data-field="${name}"]`); if (el) { el.value = value; if (name === 'key') el.classList.toggle('secret-visible', visible); } }
    }
  }

  // A key box: what is saved shows as a hint inside it (never the key), the eye shows what is typed, and the key is saved
  // once the box is left; clearing it is in the page's 「⋯」.
  const keyBox = (label, saved, placeholder, info) => field(label, `<div class="key-box">${textArea('key', '', `rows="1" class="api-secret" autocomplete="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore placeholder="${esc(saved ? '已儲存 •••• ' + saved + ' · 填新的會替換' : placeholder)}"`)}${btn('reveal-key', icon('eye'), 'key-eye', 'aria-label="顯示金鑰"')}</div>`, info);
  /** The 「⋯」 on an engine page. */
  const moreButton = () => btn('engine-more', icon('more'), 'round-button', 'aria-label="更多"');
  /** Which saved connection (name, address, key) the image engine uses: a row, when there is more than one. */
  function imageConnectionRow(id) {
    const list = api.imageConnectionList(id), current = list.find(p => p.current);
    return list.length > 1 ? `<div class="setting-row"><span>在用的連線${help('每組連線分別儲存名稱、地址和金鑰，出圖用選中的這一組。新建、切換、改名、刪除在右上角「⋯」裡。')}</span>${btn('image-connections', esc(current.name) + icon('next'), 'chip-button')}</div>` : '';
  }
  function imageSaved() {
    subscriptionLoad++; subscription = null; subscriptionError = ''; subscriptionStatus = 0;
    resetGptModels();
    render(); if (engine === 'nai' && api.keyStatus('nai')) loadSubscription(true);
  }
  /**
   * Saves one thing typed on an image engine page (key or address) into the connection in use. The page is drawn again
   * a moment later: the box was left for another one, which has the cursor by then and keeps it.
   */
  function saveImageField(patch, note) {
    const id = api.getState().draw.connections[engine].active;
    api.saveImageConnection(engine, {id, ...patch});
    ctx.notify(note); later(imageSaved);
  }
  const later = fn => ctx.win.setTimeout(() => { if (!v.disposed) fn(); }, 0);
  /** 自己的介面: which of its saved sets is in use, a row once there is more than one. */
  function customSetRow() {
    const list = api.customSetList?.() || [], current = list.find(p => p.current);
    return list.length > 1 ? `<div class="setting-row"><span>在用的介面${help('存了好幾套介面時，每套分別有地址、格式、音色和金鑰。沒單獨選的角色用正在用的這一套；角色 App 裡也可以給一個角色固定用哪一套。新建、切換、改名、刪除在右上角「⋯ → 幾套介面」裡。')}</span>${btn('custom-sets', esc(current.name) + icon('next'), 'chip-button')}</div>` : '';
  }
  /** 自己的介面: one key a set, the new one in place of the old. */
  function customKeyField(saved) {
    return field(saved ? '換一個金鑰' : '金鑰（不用金鑰的介面可以不填）', textArea('key', '', `rows="1" class="code key-paste" autocomplete="off" spellcheck="false" placeholder="${saved ? '貼上新的金鑰，換掉上面那個' : '貼上金鑰'}"`),
      '貼上完點一下別處就儲存了。存了好幾套介面時，每套有自己的金鑰。\n\n金鑰只儲存在當前瀏覽器和酒館地址，按賬戶分別儲存。');
  }
  /** 自己的介面's saved sets: a tap uses one; swiped left 改名 / 刪除; 「＋」 makes a new one. The page as it is is kept first. */
  function customSetMenu() {
    const list = api.customSetList();
    const host = url => url.replace(/^https?:\/\//, '').split('/')[0];
    const d = ctx.dialog('幾套介面', `<div class="pick-list" data-set-list>${list.map(p => swipeRow(p.id, `<div class="list-row">${icon(p.current ? 'check' : 'next')}<span><strong>${esc(p.name)}</strong><small>${esc([p.url ? host(p.url) : '還沒填地址', p.voices ? p.voices + ' 個音色' : '', p.configured ? (p.tail === '••••' ? '有金鑰' : '•••• ' + p.tail) : '沒填金鑰'].filter(Boolean).join(' · '))}</small></span></div>`,
      [{key: 'rename', label: '改名', icon: 'edit'}, ...(list.length > 1 ? [{key: 'delete', label: '刪除', icon: 'trash', danger: true}] : [])], {label: p.name})).join('')}</div>`, {add: '新建一套介面'});
    const keep = () => { try { if (dirty) api.saveConnection('custom', draft()); return true; } catch (error) { ctx.notify(error.message, {error: true}); return false; } };
    const fresh = note => { drafts.delete('custom'); customAddress = null; customFound = null; customNote = ''; dirty = false; render(); ctx.notify(note); };
    const swipe = mountSwipeList(d.body.querySelector('[data-set-list]'), {ctx,
      onTap: id => {
        d.close();
        if (id === list.find(p => p.current)?.id) return;
        if (!keep()) return;
        try { api.selectCustomSet(id); fresh(`改用「${list.find(p => p.id === id)?.name}」`); } catch (error) { ctx.notify(error.message, {error: true}); }
      },
      onAction: async (key, id) => {
        const p = list.find(x => x.id === id);
        if (!p) return;
        if (key === 'rename') {
          d.close();
          const r = ctx.dialog('改名', `${field('名字', input('set-name', p.name, 'text', 'maxlength="40"'))}<div class="actions">${btn('set-rename', '儲存', 'primary')}</div>`);
          r.body.addEventListener('click', e => { if (!e.target.closest('[data-action=set-rename]')) return; try { api.saveCustomSet({id: p.id, name: r.body.querySelector('[data-field=set-name]').value}); r.close(); render(); } catch (error) { ctx.notify(error.message, {error: true}); } });
          return;
        }
        if (key === 'delete') {
          d.close();
          const pinned = api.getState().routes.filter(r => r.engine === 'custom' && r.model === p.id).length;
          if (!await ctx.confirm('刪除這套介面？', `「${p.name}」的地址、音色和金鑰會一起刪掉，其他幾套保留。${pinned ? `固定用它的 ${pinned} 個角色改用正在用的那套。` : ''}`)) return;
          if (!keep()) return;
          try { api.deleteCustomSet(p.id); fresh('已刪除這套介面'); } catch (error) { ctx.notify(error.message, {error: true}); }
        }
      }});
    d.onClose(() => swipe.dispose());
    d.overlay.addEventListener('click', e => {
      if (!e.target.closest('[data-sheet-add]')) return;
      if (!keep()) return; d.close();
      try { api.saveCustomSet({}); fresh('新建了一套：填服務地址，或者在「常見的服務」裡選'); } catch (error) { ctx.notify(error.message, {error: true}); }
    });
  }

  /** The image engine's saved connections: a tap uses one; swiped left 改名 / 刪除; 「＋」 makes a new one. */
  function imageConnectionMenu() {
    const list = api.imageConnectionList(engine);
    const d = ctx.dialog('連線', `<div class="pick-list" data-conn-list>${list.map(p => swipeRow(p.id, `<div class="list-row">${icon(p.current ? 'check' : 'next')}<span><strong>${esc(p.name)}</strong><small>${esc((p.url || (engine === 'nai' ? '直連 NovelAI' : '直連 OpenAI')) + ' · ' + (p.configured ? '•••• ' + (p.tail || '已存') : '未填金鑰'))}</small></span></div>`,
      [{key: 'rename', label: '改名', icon: 'edit'}, ...(list.length > 1 ? [{key: 'delete', label: '刪除', icon: 'trash', danger: true}] : [])], {label: p.name})).join('')}</div>`, {add: '新建一組連線'});
    const swipe = mountSwipeList(d.body.querySelector('[data-conn-list]'), {ctx,
      onTap: id => { d.close(); if (id !== list.find(p => p.current)?.id) { api.selectImageConnection(engine, id); imageSaved(); ctx.notify('已切換生圖連線'); } },
      onAction: async (key, id) => {
        const p = list.find(x => x.id === id);
        if (!p) return;
        if (key === 'rename') {
          d.close();
          const r = ctx.dialog('改名', `${field('連線名稱', input('image-name', p.name, 'text', 'maxlength="60"'))}<div class="actions">${btn('image-rename', '儲存', 'primary')}</div>`);
          r.body.addEventListener('click', e => { if (!e.target.closest('[data-action=image-rename]')) return; const name = r.body.querySelector('[data-field=image-name]').value; try { api.saveImageConnection(engine, {id: p.id, name}); r.close(); imageSaved(); } catch (error) { ctx.notify(error.message, {error: true}); } });
          return;
        }
        if (key === 'delete') { d.close(); if (await ctx.confirm('刪除這組連線？', `「${p.name}」的地址和金鑰會一起刪掉，其他組保留。`)) { api.deleteImageConnection(engine, p.id); imageSaved(); ctx.notify('已刪除這組連線'); } }
      }});
    d.onClose(() => swipe.dispose());
    d.overlay.addEventListener('click', e => { if (!e.target.closest('[data-sheet-add]')) return; d.close(); api.saveImageConnection(engine); imageSaved(); ctx.notify('已新建連線，請填寫地址和金鑰'); });
  }

  function renderNovelAI() {
    const saved = api.keyStatus('nai'), d = api.getState().draw;
    v.root.dataset.engine = 'nai';
    v.draw(heading('NovelAI', moreButton(), 'Image Card')
      + card('nai', 'div')
      + groupTitle('連線', help('自己搭的 NovelAI 中轉：路徑要和官方一樣（出圖 /ai/generate-image，查訂閱 /user/subscription），外掛把請求原樣發到「中轉地址 + 路徑」。留空就直連 NovelAI。\n\n中轉不讓網頁直接訪問（沒開跨域 CORS）時，酒館的 config.yaml 裡 enableCorsProxy 是 true 的話，會自動經酒館轉發。酒館用 HTTPS 開啟時，中轉也要用 HTTPS。連不上時，右上角「⋯」裡的測試連線會說是哪裡不通。填完點一下別處就儲存了。'))
      + `<div class="group pad">${imageConnectionRow('nai')}
          ${keyBox(d.relay.url ? '中轉金鑰' : 'Persistent API Token', saved && (api.keyHint?.('nai') || '已儲存'), d.relay.url ? '填中轉要求的金鑰' : '在 NovelAI 賬戶設定裡獲取，以 pst- 開頭', d.relay.url ? '用了中轉時，填中轉要求的金鑰（可能就是 NovelAI 的 pst- 金鑰，也可能是中轉自己發的）。金鑰只儲存在當前瀏覽器和酒館地址。' : '外掛直接連線 NovelAI，不經過酒館。金鑰只儲存在當前瀏覽器和酒館地址。')}
          ${field('中轉地址', input('relay', d.relay.url, 'url', 'autocomplete="off" placeholder="留空直連，例如 https://nai.example.com"'))}
          ${d.relay.url ? toggle('relayOpus', '讀不到訂閱時按 Opus 算', d.relay.assumeOpus, '中轉不轉發查訂閱的介面時開啟：28 步、1024×1024 以內的非 V5 小圖當作免費，可以自動出圖。V5 的免費額度讀不到，仍然會先問。賬號不是 Opus 時，這些圖會扣 Anlas。') : ''}
        </div>`
      + groupTitle('訂閱', btn('refresh-subscription', icon('refresh') + '重新整理', 'chip-button', saved ? '' : 'disabled'))
      + `<div class="group">
          <div class="setting-row"><span>檔位</span><small>${subscription ? TIERS[subscription.tier] || '未知' : saved ? (relayNoSubscription() ? '中轉不提供' : subscriptionError ? '讀取失敗' : '讀取中') : '—'}</small></div>
          <div class="setting-row"><span>Anlas 餘額</span><strong>${subscription ? subscription.anlas : '—'}</strong></div>
          <div class="setting-row"><span>免費小圖</span><small>${subscription ? (subscription.unlimited ? 'V4.5 及更早：無限（28 步、1024×1024 以內）' : subscription.active ? '僅 Opus 可用：每張圖都會扣 Anlas' : '訂閱未生效：每張圖都會扣 Anlas') : '—'}</small></div>
          ${subscription?.unlimited ? `<div class="setting-row"><span>V5 免費額度</span><small>${subscription.usage ? (subscription.usage.negative || subscription.usage.percent < 2 ? `${subscription.usage.percent}% · 已用完，會扣 Anlas` : `還剩 ${subscription.usage.percent}%，會慢慢恢復`) : '未讀到'}</small></div>` : ''}
        </div>${relayNoSubscription() ? `<p class="hint">這個中轉不轉發查訂閱（外掛請求的是「中轉地址/user/subscription」），出圖不受影響。${d.relay.assumeOpus ? '已經按 Opus 算，小圖會自動出。' : '想讓新回覆自動出圖，開啟上面的「讀不到訂閱時按 Opus 算」。'}右上角「⋯」裡的「測試連線」可以單獨檢查出圖介面。</p>` : subscriptionError ? `<p class="error-copy hint">${esc(subscriptionError)}</p>` : ''}`
      + `<div class="actions">${btn('open-draw', icon('paint') + '開啟繪圖', 'secondary')}</div>`);
  }

  /** The engine the 繪圖 App draws with: a line on each image card, with a button to switch to this one. */
  const drawingWith = id => {
    const using = api.getState().draw.engine === id;
    return `<div class="setting-row"><span>繪圖 App 用它來畫</span>${using ? plate('正在用') : btn('use-draw-engine', '改用它畫', 'chip-button', `data-engine="${id}"`)}</div>`;
  };
  function renderGpt() {
    const saved = api.keyStatus('gpt'), g = api.getState().draw.gpt;
    v.root.dataset.engine = 'gpt';
    v.draw(heading('GPT 生圖', moreButton(), 'Image Card')
      + card('gpt', 'div')
      + groupTitle('連線', help('介面地址留空就直連 OpenAI（https://api.openai.com/v1）。用中轉時填中轉給的地址，寫到 /v1 為止；外掛請求的是「地址/images/generations」。中轉要允許跨域（CORS）；酒館用 HTTPS 開啟時，中轉也要用 HTTPS。填完點一下別處就儲存了。\n\nGPT 讀不懂 NovelAI 的寫法：外掛會把出圖塊裡的英文 tag 和每個人的外貌整理成一段英文描述再發過去；畫師串、權重括號和負面不會發。GPT 的內容稽核比較嚴，被拒時會顯示它給的原因。畫質、畫幅和要不要每張先問，在繪圖 App 的「參數」裡改。'))
      + `<div class="group pad">${drawingWith('gpt')}${imageConnectionRow('gpt')}
          ${keyBox(g.url ? '中轉金鑰' : 'OpenAI API Key', saved && (api.keyHint('gpt') || '已儲存'), g.url ? '填中轉要求的金鑰' : 'sk- 開頭', '外掛從瀏覽器直接請求 OpenAI（或你填的中轉），金鑰只儲存在當前瀏覽器和酒館地址。每張圖都按對方的價格收費。')}
          ${field('介面地址', input('gpt-url', g.url, 'url', 'autocomplete="off" placeholder="留空直連 OpenAI，例如 https://relay.example.com/v1"'))}
          ${field('模型', `<div class="music-selfhost">${input('gpt-model', g.model, 'text', `list="sttts-gpt-models" autocomplete="off" spellcheck="false"`)}${btn('gpt-models', icon('refresh') + '讀取', 'secondary small')}</div><datalist id="sttts-gpt-models">${gptModelOptions()}</datalist>`, '「讀取」列出這組連線提供的模型；列表可能包含文字模型，請選擇支援 images 介面的模型。中轉的自定義名稱（例如 image2.5）也可以直接填，名稱以中轉提供的為準。')}
          <p class="hint" data-gpt-status aria-live="polite">${esc(gptStatus)}</p>
          <div class="combo-menu model-list" data-gpt-model-list ${gptList.length ? '' : 'hidden'}>${gptModelButtons(g.model)}</div>
        </div>
        <div class="actions">${btn('open-draw', icon('paint') + '開啟繪圖', 'secondary')}</div>`);
  }
  const gptModelButtons = model => gptList.map(m => `<button type="button" class="combo-chip" data-action="gpt-pick" data-model="${esc(m)}" aria-pressed="${m === model}">${esc(m)}</button>`).join('');
  const gptModelOptions = () => [...new Set([...gptList, ...api.drawCatalog.gptModels])].map(m => `<option value="${esc(m)}">`).join('');
  function resetGptModels() { gptRequest++; gptList = []; gptStatus = ''; }
  // Only replace the result area: a delayed response must not erase the connection form being edited.
  function updateGptModels() {
    if (v.disposed || engine !== 'gpt') return;
    const status = v.root.querySelector('[data-gpt-status]'), list = v.root.querySelector('[data-gpt-model-list]'), options = v.root.querySelector('#sttts-gpt-models');
    if (status) status.textContent = gptStatus;
    if (list) { list.hidden = !gptList.length; list.innerHTML = gptModelButtons(v.root.querySelector('[data-field=gpt-model]')?.value); }
    if (options) options.innerHTML = gptModelOptions();
  }
  function renderComfy() {
    const c = api.getState().draw.comfy, info = comfyInfo;
    v.root.dataset.engine = 'comfy';
    v.draw(heading('ComfyUI', '', 'Image Card') + card('comfy', 'div') + `<div class="group">${drawingWith('comfy')}</div>`
      + groupTitle('連線', help('出圖由酒館轉發給 ComfyUI，地址要填酒館所在裝置能開啟的。\n\n· 酒館和 ComfyUI 在同一臺電腦：http://127.0.0.1:8188\n· 酒館裝在手機上，或 ComfyUI 在另一臺電腦：http://那臺電腦的區域網地址:埠（如 192.168.1.11:8188）。ComfyUI 要加 --listen，防火牆要放行這個埠。'))
      + `<div class="group pad">
        ${field('ComfyUI 地址', `<div class="music-selfhost">${input('comfy-url', c.url, 'url', 'autocomplete="off" placeholder="http://127.0.0.1:8188"')}${btn('comfy-test', icon('refresh') + '測試', 'secondary small')}</div>`, '填完點一下別處就儲存了。')}
        ${info ? `<div class="comfy-note${info.error ? ' error-copy' : ''}">${info.error ? `${/^https?:\/\/(127\.|localhost|\[::1\])/i.test(c.url) ? '連線失敗：127.0.0.1 是酒館所在的裝置，ComfyUI 在別的電腦上要填它的區域網地址' : '連線失敗'} ${help(info.error)}` : `連線正常${info.models?.length ? ` · ${info.models.length} 個模型` : ''}`}</div>` : ''}
        <details class="tool-fold"><summary>${icon('alert')}讀不到節點和檔案列表？</summary><div>
          ${field('讀取方式', select('comfy-transport', c.loraTransport, [['tavern', '經酒館代理'], ['direct', '瀏覽器直連']]), '節點選項、LoRA 列表和 ComfyUI 裡存的工作流要這樣讀（出圖不用）。一種讀不到時會自動試另一種。\n\n· 經酒館代理：酒館 config.yaml 裡設 enableCorsProxy: true，改完重啟酒館。\n· 瀏覽器直連：ComfyUI 加 --enable-cors-header，而且這臺裝置打得開 ComfyUI 的地址。\n\n都不行也能畫：用檔案匯入工作流，檔名手填。')}
        </div></details>
      </div><div class="actions">${btn('open-draw', icon('paint') + '去繪畫 · 工作流與 LoRA', 'secondary')}<a class="secondary comfy-open" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">開啟 ComfyUI 網頁</a></div>`);
  }
  async function loadComfy() {
    const token = ++comfyRequest, url = v.root.querySelector('[data-field=comfy-url]')?.value;
    // Keep typed address intact while the connection check is running.
    let info;
    try { info = await api.comfyCatalog(url); }
    catch (error) { info = {error: error.message}; }
    // A first connection needs no further step: the first checkpoint it has is used until another is picked.
    const now = api.getState().draw.comfy, first = info.models?.find(m => m.loader === 'checkpoint');
    if (!v.disposed && first && !now.model && !now.workflow) { api.saveDraw({comfy: {model: first.value, loader: 'checkpoint'}}); ctx.notify(`模型先用 ${first.text}，可以在繪圖的「參數」裡換`); }
    if (!v.disposed && token === comfyRequest && engine === 'comfy' && v.root.querySelector('[data-field=comfy-url]')?.value === url) {
      comfyInfo = info; render(); v.root.querySelector('[data-field=comfy-url]').value = url;
    }
  }

  const CUSTOM_VOICE_GROUP_ACTIONS = [{key: 'rename', label: '改名', icon: 'edit'}, {key: 'ungroup', label: '解散', icon: 'layers'}, {key: 'delete', label: '刪除', icon: 'trash', danger: true}];
  const ensureCustomVoiceIds = c => {
    const rows = c.params.voices || (c.params.voices = []);
    for (const row of rows) if (!row.id) row.id = crypto.randomUUID();
    return rows;
  };
  const customVoiceTree = (c = draft()) => {
    const rows = ensureCustomVoiceIds(c);
    return layerTree(rows, c.params.voiceGroups).map(e => e.style ? {style: e.style.id} : {group: {...e.group}, styles: e.styles.map(r => r.id)});
  };
  const customVoiceGroupName = (c = draft()) => {
    const taken = new Set((c.params.voiceGroups || []).map(g => g.name));
    for (let n = 1; ; n++) { const name = n === 1 ? '新建組' : `新建組 ${n}`; if (!taken.has(name)) return name; }
  };
  const customVoiceIdsOf = (ids, c = draft()) => [...new Set(ids.flatMap(id => id.startsWith('g:') ? customVoiceTree(c).find(e => e.group?.id === id.slice(2))?.styles || [] : [id]))];
  const saveCustomVoicesNow = (c, customSet = api.customSetList().find(p => p.current)?.id || '') => {
    [c.params.voices, c.params.voiceGroups] = tidyGroups(ensureCustomVoiceIds(c), c.params.voiceGroups);
    let saved = false;
    try {
      if (api.customSetList().find(p => p.current)?.id === customSet) {
        api.saveConnection('custom', {params: {voices: structuredClone(c.params.voices), voiceGroups: structuredClone(c.params.voiceGroups)}});
        saved = true;
      }
    } catch {}
    dirty = JSON.stringify(c) !== JSON.stringify(api.getState().connections.custom);
    return saved;
  };
  const customVoiceSummary = row => [row.voice, row.ref_file ? '已傳參考音訊' : '', row.ref_text].filter(Boolean).join(' · ');
  const customVoiceRowHtml = row => {
    const sub = customVoiceSummary(row);
    return swipeRow(row.id,
      `<div class="list-row"><span class="disc">${icon('wave')}</span><span style="flex:1;min-width:0"><strong>${esc(row.name || '未命名音色')}</strong>${sub ? `<small class="mono">${esc(sub)}</small>` : ''}</span></div>`,
      [{key: 'audition', label: '試聽', icon: 'play'}, {key: 'delete', label: '刪除', icon: 'trash', danger: true}],
      {label: row.name || '未命名音色'});
  };
  const customVoiceRowsHtml = c => {
    const rows = ensureCustomVoiceIds(c);
    if (!rows.length) return '<p class="hint">還沒有音色，點右上角「增加」新增。</p>';
    const q = customVoiceQuery.trim().toLowerCase();
    if (q) {
      const matched = rows.filter(row => [row.name, row.voice, row.ref_text, row.ref_lang, row.model1, row.model2].filter(Boolean).join(' ').toLowerCase().includes(q));
      if (!matched.length) return '<p class="hint">沒有匹配的音色。</p>';
      return `<div class="group style-list" data-custom-voice-list>${matched.map(customVoiceRowHtml).join('')}</div>`;
    }
    const items = layerTree(rows, c.params.voiceGroups).map(e => e.style
      ? customVoiceRowHtml(e.style)
      : swipeRow('g:' + e.group.id, `<div class="list-row style-group-row" aria-expanded="${e.group.open}"><span class="style-group-chevron">${icon('chevron')}</span><span class="style-group-art">${icon('layers')}</span><span><strong data-group-name>${esc(e.group.name)}</strong><small>${e.styles.length} 個音色</small></span></div>`, CUSTOM_VOICE_GROUP_ACTIONS, {className: 'style-group', label: e.group.name})
        + `<div class="style-group-body" data-group-body="${esc(e.group.id)}"${e.group.open ? '' : ' data-closed'}><div class="style-group-inner">${e.styles.map(customVoiceRowHtml).join('')}</div></div>`).join('');
    return `<div class="group style-list" data-custom-voice-list>${items}</div>`;
  };
  function paintCustomVoiceRows() {
    const box = v.root.querySelector('[data-custom-voice-box]');
    if (!box || engine !== 'custom') return;
    box.innerHTML = customVoiceRowsHtml(draft());
    mountCustomVoiceSwipe();
  }
  function mountCustomVoiceSwipe() {
    customVoiceSwipe?.dispose();
    customVoiceSwipe = null;
    if (engine !== 'custom') return;
    const list = v.root.querySelector('[data-custom-voice-list]');
    if (!list) return;
    const commitOrder = next => {
      const c = draft();
      [c.params.voices, c.params.voiceGroups] = arrangeRows(ensureCustomVoiceIds(c), next);
      saveCustomVoicesNow(c);
    };
    const sort = layerSort({ctx, list, tree: () => customVoiceTree(), commit: commitOrder, paint: paintCustomVoiceRows, groupName: () => customVoiceGroupName(), scroller: () => v.root});
    const dropCustomVoices = async ids => {
      if (!await ctx.confirm(ids.length > 1 ? `刪除這 ${ids.length} 個音色？` : '刪除這個音色？', '刪除後會立即生效。')) return;
      const gone = new Set(ids), c = draft();
      c.params.voices = ensureCustomVoiceIds(c).filter(row => !gone.has(row.id));
      saveCustomVoicesNow(c);
      render();
    };
    const auditionCustomVoice = async row => {
      const voice = String(row?.name || row?.voice || '').trim();
      if (!voice) { ctx.notify('先填音色名字或 ID 再試聽', {error: true}); return; }
      const setId = api.customSetList().find(p => p.current)?.id || '';
      await api.audition({name: row.name || '試聽', engine: 'custom', voice, model: setId});
    };
    customVoiceSwipe = mountSwipeList(list, {ctx,
      hint: '點一下編輯，按住可以拖動排序；左滑：試聽、刪除；右滑：多選、建組；點組：展開或收起',
      mouseHint: '點一下編輯，按住可以拖動排序；⋯ 或右鍵：試聽、刪除；Ctrl / ⌘ 點：多選、建組；點組：展開或收起',
      sort: {start: (row, point) => customVoiceQuery.trim() ? null : sort.lift(row, point)},
      onTap: id => { if (id.startsWith('g:')) sort.toggle(id.slice(2)); else openCustomVoiceEditor(id); },
      onAction: async (key, id) => {
        try {
          if (id.startsWith('g:')) {
            const gid = id.slice(2), entry = customVoiceTree().find(e => e.group?.id === gid);
            if (!entry) return;
            if (key === 'rename') sort.rename(gid);
            else if (key === 'ungroup') sort.arrange(customVoiceTree().flatMap(e => e.group?.id === gid ? e.styles.map(style => ({style})) : [e]));
            else if (key === 'delete' && await ctx.confirm(`刪除組「${entry.group.name}」？`, `裡面的 ${entry.styles.length} 個音色會一起刪掉。只想拆開組，用「解散」。`)) {
              const gone = new Set(entry.styles), c = draft();
              c.params.voices = ensureCustomVoiceIds(c).filter(row => !gone.has(row.id));
              saveCustomVoicesNow(c);
              render();
            }
            return;
          }
          const row = ensureCustomVoiceIds(draft()).find(r => r.id === id);
          if (!row) return;
          if (key === 'audition') await auditionCustomVoice(row);
          else if (key === 'delete') await dropCustomVoices([id]);
        } catch (error) { ctx.notify(error.message, {error: true}); }
      },
      bulk: [{key: 'group', label: '建組', icon: 'layers'}, {key: 'delete', label: '刪除', icon: 'trash', danger: true}],
      onBulk: async (key, ids) => {
        if (key === 'group') return sort.makeGroup(ids);
        if (key === 'delete') return dropCustomVoices(customVoiceIdsOf(ids));
      }});
  }
  function openCustomVoiceEditor(voiceId = '') {
    const c = draft(), schema = api.engineSchema('custom', c);
    const f = customGroups(schema, c)[0].fields[0];
    const rows = ensureCustomVoiceIds(c);
    const index = voiceId ? rows.findIndex(r => r.id === voiceId) : -1;
    const fresh = index < 0;
    if (fresh && rows.length >= f.max) { ctx.notify(`最多儲存 ${f.max} 個音色`, {error: true}); return; }
    const row = fresh
      ? {id: crypto.randomUUID(), ...Object.fromEntries(f.columns.map(col => [col.key, col.value ?? (col.type === 'boolean' ? false : col.type === 'number' ? col.min ?? 0 : '')]))}
      : structuredClone(rows[index]);
    if (!row) return;
    const tempConn = {...c, params: {...c.params, voices: [row]}};
    const d = ctx.dialog(fresh ? '新增音色' : '編輯音色', `<div class="group pad">${f.columns.map(col => control(col, tempConn, 0, f)).join('')}</div>
      <div class="actions">${btn('custom-voice-save', fresh ? '新增' : '儲存', 'primary')}</div>`);
    const customSet = api.customSetList().find(p => p.current)?.id || '';
    const applyField = async el => {
      const col = f.columns.find(x => x.key === el.dataset.column);
      if (!col) return;
      if (col.type === 'file') {
        const file = el.files?.[0];
        if (!file) return;
        el.disabled = true;
        const label = el.nextElementSibling;
        if (label) label.textContent = '正在存……';
        try {
          const id = await api.reference(file, {wav: true});
          if (!d.live || drafts.get('custom') !== c) { ctx.notify('參考音訊已存好；設定已變化，請重新選擇'); return; }
          row[col.key] = id;
          if (f.columns.some(x => x.key === 'name') && !String(row.name || '').trim()) {
            row.name = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 40) || '樣本';
            const nameBox = d.body.querySelector('[data-column=name]');
            if (nameBox) nameBox.value = row.name;
          }
          const wrap = el.closest('.file-pick');
          if (wrap) wrap.classList.add('done');
          if (label) label.textContent = '✓ 已存好 · 點這裡換一個';
          ctx.notify('音訊已存好，點底部按鈕儲存這條音色');
        } finally { if (el.isConnected) el.disabled = false; }
        return;
      }
      row[col.key] = readValue(el, col);
      if (col.key === 'voice') {
        const id = voiceFromLink(row.voice);
        if (id !== row.voice) { row.voice = id; el.value = id; ctx.notify('取了音色頁網址的最後一段：' + id); }
      }
    };
    d.body.addEventListener('input', e => {
      const el = e.target.closest('[data-param=voices]');
      if (el && !['checkbox', 'file'].includes(el.type) && el.tagName !== 'SELECT') applyField(el);
    });
    d.body.addEventListener('change', e => {
      const el = e.target.closest('[data-param=voices]');
      if (el) applyField(el).catch(error => ctx.notify(error.message, {error: true}));
    });
    d.body.addEventListener('click', e => {
      if (!e.target.closest('[data-action=custom-voice-save]')) return;
      if (drafts.get('custom') !== c) { d.close(); return; }
      if (!f.columns.some(col => String(row[col.key] ?? '').trim())) { ctx.notify('請先填寫音色資訊', {error: true}); return; }
      const list = ensureCustomVoiceIds(c);
      if (fresh) list.unshift(row); else list[index] = row;
      const saved = saveCustomVoicesNow(c, customSet);
      render();
      d.close();
      ctx.notify(saved ? (fresh ? `已新增音色「${row.name || row.voice || '新音色'}」` : '已儲存音色') : '已記下，請補全連線設定後點「儲存配置」');
    });
  }

  function control(f, c, rowIndex = null, parent = null) {
    const value = rowIndex === null ? c.params[f.key] : c.params[parent.key][rowIndex][f.key];
    const reason = parent?.unavailable || f.unavailable || '';
    const attrs = `data-param="${esc(parent?.key || f.key)}" ${rowIndex !== null ? `data-row="${rowIndex}" data-column="${esc(f.key)}"` : ''} aria-label="${esc(f.label)}" ${reason ? 'disabled' : ''}`;
    const note = [f.help, reason, '官方欄位：' + (parent ? parent.key + '.' : '') + f.key].filter(Boolean).join('\n');
    if (f.type === 'rows') {
      if (engine === 'custom' && f.key === 'voices') {
        return `<div class="parameter-field" aria-disabled="${!!reason}"><div class="row-heading"><span>${esc(f.label)}${value.length ? `（${value.length}）` : ''}${help(note)}</span>${btn('add-row', icon('add') + '增加', 'chip-button', `data-param-key="${esc(f.key)}" ${reason || value.length >= f.max ? 'disabled' : ''}`)}</div><div class="field" data-custom-voice-search-wrap ${value.length ? '' : 'hidden'}><input class="search" type="search" data-custom-voice-search value="${esc(customVoiceQuery)}" placeholder="搜尋音色名字、ID 或參考文本" aria-label="搜尋音色"></div><div data-custom-voice-box>${customVoiceRowsHtml(c)}</div></div>`;
      }
      return `<div class="parameter-field" aria-disabled="${!!reason}"><div class="row-heading"><span>${esc(f.label)}${help(note)}</span>${btn('add-row', icon('add') + '增加', 'chip-button', `data-param-key="${esc(f.key)}" ${reason || value.length >= f.max ? 'disabled' : ''}`)}</div>${value.map((row, i) => `<div class="parameter-row">${f.columns.map(col => control(col, c, i, f)).join('')}${btn('remove-row', '刪除這一條', 'text-button', `data-param-key="${esc(f.key)}" data-index="${i}" ${reason ? 'disabled' : ''}`)}</div>`).join('')}</div>`;
    }
    if (f.type === 'boolean') return `<div class="setting-row"><span>${esc(f.label)}${help(note)}</span><input type="checkbox" class="switch" ${attrs} ${value ? 'checked' : ''}></div>`;
    let html;
    if (f.type === 'select') html = `<span class="select"><select ${attrs}>${f.options.map(([option, label]) => `<option value="${esc(option)}" ${value === option ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></span>`;
    // The browser's own file box says 「未選擇任何檔案」 again once the page redraws, although the audio is kept: a button
    // that says what is there instead.
    else if (f.type === 'file') html = `<label class="file-pick${value ? ' done' : ''}"><input type="file" accept="audio/*,.wav,.mp3,.flac,.m4a,.ogg,.opus" ${attrs}><span>${value ? '✓ 已存好 · 點這裡換一個' : '選擇音訊檔案'}</span></label>`;
    else if (['textarea', 'lines'].includes(f.type)) html = `<textarea rows="4" ${attrs}>${esc(value)}</textarea>`;
    else html = `<input type="${f.type === 'number' ? 'number' : 'text'}" ${attrs} value="${esc(value)}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} ${f.step !== undefined ? `step="${f.step}"` : ''}>`;
    return field(f.label, html, note);
  }

  /** Draws a card to the front of the stack: the cards move from where they were to where they end up (FLIP). */
  function bringFront(id) {
    if (!['llm', ...IMAGE].includes(id)) return;
    const wallet = v.root.querySelector(`.wallet[data-group="${groupOf(id).id}"]`);
    order = [...order.filter(x => x !== id), id];
    if (!wallet) return render();
    const before = new Map([...wallet.children].map(el => [el.dataset.engine, el.getBoundingClientRect().top]));
    for (const key of order) { const el = wallet.querySelector(`[data-engine="${key}"]`); if (el) wallet.append(el); }
    const reduce = ctx.win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    for (const el of wallet.children) {
      const key = el.dataset.engine, dy = (before.get(key) ?? 0) - el.getBoundingClientRect().top;
      el.setAttribute('aria-label', `${nameOf(key)}，${key === id ? '點一下開啟' : '點一下抽到最前面'}`);
      if (!dy || reduce) continue;
      el.style.transition = 'none';
      el.style.transform = `translateY(${dy}px)`;
    }
    void wallet.offsetHeight;
    for (const el of wallet.children) { el.style.transition = ''; el.style.transform = ''; }
    wallet.querySelector(`[data-engine="${id}"]`)?.focus({preventScroll: true});
    const pocket = wallet.closest('.card-pocket');
    if (pocket) pocket.dataset.engine = id;
  }

  /** One line on what a pocket holds, for its header. */
  function pocketNote(g) {
    const s = api.getState();
    if (g.id === 'image') {
      const names = {nai: 'NovelAI', gpt: 'GPT 生圖', comfy: 'ComfyUI'};
      const ready = g.ids.filter(id => id === 'comfy' ? !!s.draw.comfy.url : api.keyStatus(id)).length;
      return [`正在用 ${names[s.draw.engine] || 'NovelAI'}`, `${ready}/${g.ids.length}`];
    }
    if (g.id === 'voice') {
      // 自己的介面 is ready once it has an address (a key is optional there).
      const ready = g.ids.filter(id => id === 'custom' ? !!s.connections.custom?.params?.url : api.keyStatus(id)).length, voiced = s.routes.filter(r => r.voice).length;
      return [ready ? `${ready} 家能用 · ${voiced} 個角色有音色` : '還沒有繫結金鑰', `${ready}/${g.ids.length}`];
    }
    if (g.id === 'music') {
      const ready = g.ids.filter(id => api.keyStatus(id)).length;
      return [ready ? `${ready} 家能唱 · 音樂 App 裡用` : '在音樂 App 的「寫歌」裡用', `${ready}/${g.ids.length}`];
    }
    const custom = s.text.source === 'custom', vector = s.embed?.enabled;
    return [`${custom ? '自定義介面' : '酒館主模型'}寫字 · 記憶${vector ? '按意思找（向量）' : '本地檢索'}`, `${(custom ? 1 : 0) + (vector ? 1 : 0)}/2`];
  }
  function renderList() {
    delete v.root.dataset.engine;
    v.draw(heading('接入設定', help('卡片分三個卡包：影像（繪圖用的 NovelAI、GPT 生圖、ComfyUI，繪圖 App 裡選用哪個畫）、文字（寫手機裡的字的文字模型，和給記憶檢索用的向量模型）、音樂（寫歌時唱歌的服務，在音樂 App 的「寫歌」裡用）。點一張卡片把它抽到最前面，再點一下開啟。卡片只顯示金鑰是否儲存，不顯示內容；「已儲存」不代表連線成功。'), `Connections · ${String(GROUPS.reduce((n, g) => n + g.ids.length, 0)).padStart(2, '0')}`)
      + GROUPS.map(g => {
        const [note, count] = pocketNote(g), stack = g.ids.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b));
        return `<section class="card-pocket" data-pocket="${g.id}" data-engine="${stack.at(-1)}" aria-label="${g.title}卡包">
          <header class="pocket-head"><span class="pocket-icon">${icon(g.glyph)}</span><span class="pocket-title"><b>${g.title}<i>${g.en}</i></b><small>${esc(note)}</small></span><span class="pocket-count" title="已經能用的">${count}</span></header>
          <div class="wallet" data-group="${g.id}">${stack.map(id => card(id)).join('')}</div>
          <div class="pocket-lip" aria-hidden="true"></div></section>`;
      }).join(''));
    for (const id of PRICED) if (!balances.has(id)) loadBalance(id);
  }
  /** The 額度 group of the ElevenLabs and Fish cards. */
  /** Fish relay (中轉): an address in front of Fish Audio, saved on its own, and a check of what it forwards. */
  function fishRelay() {
    const fish = api.getState().connections.fish, relay = fish.relay || '';
    return `${field('中轉地址', input('relay', relay, 'url', 'autocomplete="off" placeholder="留空直連 Fish Audio，例如 https://fish.example.com"'), '用中轉（公益站、自己搭的反代）時填這裡，留空就直連 Fish Audio；填完點一下別處就儲存了，右上角「⋯」裡可以測試連線。\n\n外掛會把請求發到「中轉地址」加上 Fish 官方的路徑：合成 /compat/v1/audio/speech，音色列表 /model，餘額 /wallet/self/api-credit。所以只填到這些路徑前面為止；把完整地址粘進來也行，會自動去掉。\n\n中轉要允許網頁直接訪問（CORS）；酒館用 HTTPS 開啟時，中轉也要是 HTTPS。金鑰填中轉要求的那個（可能是 Fish 的，也可能是站長髮的），一樣可以存好幾個。')}
      ${relay ? field('中轉介面格式', select('relayApi', fish.relayApi || 'fish', [['fish', 'Fish 官方路徑（/compat/v1/audio/speech）'], ['openai', 'OpenAI 格式（/v1/audio/speech）']]), '儲存中轉或者測試連線時會自動認出來，一般不用自己選。\n\nOpenAI 格式的中轉只收文字、音色 ID、模型和語速：情緒標籤寫在文字裡，照樣有效；沒有音色列表（音色 ID 手動填）、不能帶參考音訊、看不到餘額，溫度等其他參數由中轉決定。') : ''}
`;
  }
  function fishProbeReport(r, switched = '') {
    const where = r.relay ? '中轉' : 'Fish Audio', path = p => `「${esc(r.base)}${p}」`;
    const speech = r.speech.status === 0 ? `✗ 連不上${where}：地址不對，或${r.relay ? '中轉沒有允許跨域（CORS）；酒館用 HTTPS 開啟時中轉也要用 HTTPS' : '網路不通'}`
      : [401, 403].includes(r.speech.status) ? `✗ ${where}拒絕了金鑰（${r.speech.status}）：請填寫${r.relay ? '中轉要求的' : '正確的'}金鑰`
      : r.speech.status === 404 ? `✗ 合成介面 404：試過${path('/compat/v1/audio/speech')}${r.relay ? `和「${esc(r.openaiUrl || r.base + '/v1/audio/speech')}」` : ''}，${where}都不認。中轉地址只填到這些路徑前面為止；如果這個中轉用的是別的路徑，把它的說明發給外掛作者。`
      : r.speech.status === 402 ? `✓ 合成介面通了，但${where}說額度不夠（402）`
      : r.speech.status === 429 ? `✓ 合成介面通了，現在請求太多（429），稍後再試`
      : r.speech.status >= 500 ? `✗ ${where}自己出錯了（HTTP ${r.speech.status}），稍後再試或者問問站長`
      : `✓ 合成介面通了（測試請求故意是空的，返回 ${r.speech.status} 是正常的）`;
    const kind = switched ? `<p class="probe-line">✓ 這個中轉是${switched === 'openai' ? ' OpenAI 格式（/v1/audio/speech）' : ' Fish 官方路徑'}，已經自動切換</p>` : '';
    const voices = (r.detected || r.api) === 'openai' ? '— 這種中轉沒有音色列表：在角色的「音色」裡直接填 Fish 的音色 ID' : r.voices.ok ? '✓ 音色列表也能讀' : r.voices.status === 0 ? '— 讀不到音色列表（不影響合成，音色 ID 可以手動填）' : `— 音色列表返回 ${r.voices.status}（不影響合成，音色 ID 可以手動填）`;
    return `<div class="group pad">${kind}<p class="probe-line">${speech}</p><p class="probe-line">${voices}</p></div>`;
  }
  /** Checks the relay and, when it speaks the other form, switches to it. Returns the form it switched to ('' if none). */
  async function detectFish() {
    const c = drafts.get('fish'), relay = api.getState().connections.fish.relay;
    const r = await api.fishProbe();
    let switched = '';
    if (v.disposed || api.getState().connections.fish.relay !== relay) return {r, switched};
    if (r.relay && r.detected && r.detected !== r.api) { api.saveConnection('fish', {relayApi: r.detected}); if (c && drafts.get('fish') === c) c.relayApi = r.detected; switched = r.detected; balances.delete('fish'); }
    return {r, switched};
  }
  function balanceGroup() {
    if (engine === 'fish' && api.fishSubscriptionStatus?.().connected) return '';
    if (!PRICED.includes(engine)) return '';
    const saved = api.keyStatus(engine), entry = balances.get(engine) || {}, b = entry.value;
    const state = !saved ? '填寫金鑰後可以檢視' : entry.loading && !b ? '讀取中' : entry.error && !b ? '讀取失敗' : '';
    let rows;
    if (b?.kind === 'characters') {
      const ratio = b.limit ? Math.min(1, b.used / b.limit) : 0;
      const status = {active: '生效中', trialing: '試用中', past_due: '待付款', incomplete: '未完成付款', free_disabled: '免費額度已停用'}[b.status] || '';
      const tier = b.tier ? b.tier.charAt(0).toUpperCase() + b.tier.slice(1).replace(/_/g, ' ') : '未知';
      rows = `<div class="setting-row"><span>檔位</span><small>${esc(tier)}${status ? ' · ' + status : ''}</small></div>
        <div class="field balance-meter"><div class="meter-label"><span>本期已用</span><output>${number(b.used)} / ${number(b.limit)}</output></div><span class="meter-track" role="img" aria-label="已用 ${Math.round(ratio * 100)}%"><i style="width:${(ratio * 100).toFixed(1)}%"></i></span></div>
        <div class="setting-row"><span>剩餘額度</span><strong>${number(b.left)}</strong></div>
        <div class="setting-row"><span>下次重置</span><small>${b.resetAt ? new Date(b.resetAt).toLocaleString('zh-CN', {hour12: false}) : '—'}</small></div>`;
    } else if (b?.kind === 'credit') {
      rows = `<div class="setting-row"><span>API 餘額</span><strong>$${b.credit.toFixed(2)}</strong></div>
        <div class="setting-row"><span>免費額度</span><small>${b.free ? '還有' : '沒有或已用完'}</small></div>`;
    } else rows = `<div class="setting-row"><span>額度</span><small>${state || '—'}</small></div>`;
    return '<section data-voice-balance-group>' + groupTitle('額度', help(engine === 'eleven' ? '每生成一句新語音後自動重新讀取。ElevenLabs 按字元扣積分，v3/v4 等模型的倍率以官網為準。' : '每生成一句新語音後自動重新讀取。金額是 Fish Audio 後臺的 API 餘額。') + btn('refresh-balance', icon('refresh') + '重新整理', 'chip-button', saved ? '' : 'disabled'))
      + `<div class="group${b?.kind === 'characters' ? ' pad' : ''}">${rows}</div>${entry.error ? `<p class="error-copy hint">${esc(entry.error)}</p>` : ''}` + '</section>';
  }

  function renderDetail() {
    const schema = api.engineSchema(engine, draft());
    drafts.set(engine, schema.connection);
    const c = draft(), saved = api.keyStatus(engine), fish = engine === 'fish' ? api.getState().connections.fish : null;
    v.root.dataset.engine = engine;
    const tags = ['doubao', 'custom'].includes(engine) || engine === 'eleven' && !/^eleven_v[34]/.test(c.model) ? [] : engine === 'fish' && !['s1', 'drama-3'].includes(c.model) ? ['happy', 'whispers sweetly', 'slightly sad'] : schema.tags;
    const unsupported = schema.models.filter(m => !m.supported).map(m => m.id + '：' + m.reason).join('\n');
    v.draw(heading(engines[engine], moreButton(), 'Engine Card')
      + card(engine, 'div')
      + (engine === 'fish' ? fishAccount(api.fishSubscriptionStatus?.(), fishCredits) : '')
      + groupTitle(engine === 'fish' ? '配音設定' : '連線')
      + `<div class="group pad">
          ${engine === 'custom' ? customSetRow() + customAddressRow() : ''}
          ${engine === 'fish' && api.fishSubscriptionStatus?.().connected ? '<details data-group="fish-api"><summary>API 備用連線<small class="fold-note">當前使用訂閱積分</small></summary><div class="fold-body">' : ''}
          ${keyRows(engine)}
          ${engine === 'custom' ? customKeyField(saved) : field(saved ? '再加一個金鑰' : 'API Key', textArea('key', '', `rows="1" class="code key-paste" autocomplete="off" spellcheck="false" placeholder="${saved ? '貼上新的金鑰' : '貼上金鑰，多個就每行一個'}"`), '貼上完點一下別處就儲存了。可以儲存多個賬號的金鑰，新加的排在後面，不用的可以單獨刪掉。先用排在前面的；某個金鑰被拒（401、403）、額度用完（402）或請求太頻繁（429）時，自動換下一個重試，這次開啟頁面裡不再用它。想手動換，點那個金鑰的「用這個」：馬上改用它，並把它排到第一個，以後開啟也先用它。\n\n金鑰只儲存在當前瀏覽器和酒館地址，按賬戶分別儲存。')}
          ${engine === 'fish' && api.fishSubscriptionStatus?.().connected ? '</div></details>' : ''}
          ${engine==='custom' && c.params.url ? (customSlots(c.params).has('model') ? modelPicker('custom-models','預設模型',c.params.cloudModel || '選擇模型') : '') + btn('custom-voices','瀏覽音色','secondary small') : ''}
          ${schema.models.length > 1 ? field('預設模型', voiceModelControl(c.model, {refresh:true}), [schema.modelNote,voiceDirectories.get(engine)?.note,'手動填寫模型 ID，或點箭頭檢視全部模型。新模型若需要不同的 API 協議，還須更新外掛適配。角色沒有單獨指定模型時使用這裡的模型。'].filter(Boolean).join('\n\n')) : ''}
          ${engine === 'mini' ? field('服務區域', select('region', c.region, [['cn', '國內'], ['global', '國際'], ['uw', '國際 · 低延遲入口']])) : ''}
        </div>`
      + (fish ? `<details data-group="fish-relay"><summary>中轉<small class="fold-note">${fish.relay ? esc(fish.relay.replace(/^https?:\/\//, '')) : '直連 Fish Audio'}</small></summary><div class="fold-body">${fishRelay()}</div></details>` : '')
      + (engine === 'eleven' ? `<details data-group="eleven-relay"><summary>介面地址<small class="fold-note">${c.relay ? esc(c.relay.replace(/^https?:\/\//, '')) : '直連 ElevenLabs'}</small></summary><div class="fold-body">${field('相容介面地址', input('eleven-relay', c.relay || '', 'url', 'placeholder="留空使用官方介面" autocomplete="off" spellcheck="false"'), '填寫 ElevenLabs 官方格式相容介面的根地址，金鑰填該介面要求的金鑰。配音、音色、餘額和音效共用這個地址；不支援列表或餘額時仍可手填音色 ID。')}</div></details>` : '')
      + (engine === 'custom' ? customServices() + (!c.params.url || /GPT-SoVITS/i.test(c.params.service || '') ? customImport() : '') : '')
      + balanceGroup()
      + (engine === 'custom' ? '' : groupTitle('參數'))
      + (engine === 'custom' ? customGroups(schema, c) : schema.groups).map((g, i) => `<details data-group="${engine}:${g.id}" ${i === 0 ? 'open' : ''}><summary>${esc(g.title)}</summary><div>${g.fields.map(f => control(f, c)).join('')}</div></details>`).join('')
      + (tags.length || schema.sounds?.length ? `<details data-group="tags"><summary>情緒與語氣標籤</summary><div><div class="tags">${tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>${engine === 'mini' && c.model.startsWith('speech-2.8') ? '<div class="tags">' + ['laughs', 'chuckle', 'coughs', 'clear-throat', 'groans', 'breath', 'pant', 'inhale', 'exhale', 'gasps', 'sniffs', 'sighs', 'snorts', 'burps', 'lip-smacking', 'humming', 'hissing', 'emm', 'sneezes'].map(x => `<span class="tag">(${x})</span>`).join('') + '</div>' : ''}${schema.sounds?.length ? '<div class="tags">' + schema.sounds.map(x => `<span class="tag">(${esc(x)})</span>`).join('') + '</div>' : ''}<a href="${esc(schema.source)}" target="_blank" rel="noopener noreferrer">檢視官方文件</a></div></details>` : '')
      + (engine === 'custom' ? `<div class="actions">${btn('custom-test', icon('play', true) + '試一試', 'secondary')}</div><p class="hint" data-custom-test style="white-space:pre-line"></p>` : '')
      + `<div class="savebar"><span class="save-state" data-save-state>${dirty ? '未儲存' : '已儲存'}</span>${btn('save-connection', '儲存配置', 'primary')}</div>`);
    paintFishCredits();
    mountCustomVoiceSwipe();
  }

  const FOLDER_KEY = 'sttts.voiceFolder';
  const lastFolder = () => { try { return ctx.win.localStorage.getItem(FOLDER_KEY) || ''; } catch { return ''; } };
  /** 自己的介面: a folder of GPT-SoVITS characters (one folder each: .ckpt, .pth, reference audios) in one go. */
  function customImport() {
    return `<details data-group="custom-import"><summary>從資料夾匯入 ${help('GPT-SoVITS 的角色資料夾（每個角色一個資料夾，裡面有 .ckpt、.pth 模型和參考音訊）可以一次匯入：填這個資料夾在電腦上的位置，再點「選擇資料夾」選同一個資料夾。\n\n只讀檔名，不會上傳任何檔案。每個角色變成一個音色：模型路徑、參考音訊、參考文本（從檔名裡讀）、參考語言都會填好；同名的音色換成新的。還沒填介面的話，會按 GPT-SoVITS 的預設地址填好。匯入後，名字和角色一樣的角色可以一起換成「自己的介面」。\n\n要在電腦上匯入：手機上選不了電腦裡的資料夾。匯入一次以後手機上也能用。')}<small class="fold-note">GPT-SoVITS 角色資料夾</small></summary><div class="fold-body">${field('資料夾在電腦上的位置', input('voice-folder', lastFolder(), 'text', 'placeholder="比如 E:\\GPT-SoVITS\\MyCharacters" autocomplete="off" spellcheck="false"'))}
        <div class="actions">${btn('voice-folder-pick', icon('import') + '選擇資料夾', 'secondary')}</div><input type="file" data-voice-folder webkitdirectory directory multiple hidden></div></details>`;
  }
  /** After an import: roles named like a voice may switch to 自己的介面 with it. */
  async function matchRoles(voices) {
    const loose = s => String(s).toLowerCase().replace(/\s+/g, '');
    const pairs = api.getState().routes.map(r => [r, voices.find(v => loose(v.name) === loose(r.name)) || voices.find(v => loose(r.name).length >= 2 && loose(v.name).startsWith(loose(r.name)))]).filter(([r, v]) => v && !(r.engine === 'custom' && r.voice === v.name));
    if (!pairs.length) return 0;
    if (!await ctx.confirm('給角色配上這些音色？', pairs.map(([r, v]) => `${r.name} → ${v.name}`).join('\n') + '\n\n這些角色會換成「自己的介面」，原來的引擎和音色還記著，換回去就恢復。')) return 0;
    for (const [r, v] of pairs) api.saveRoute({...r, engine: 'custom', voice: v.name});
    return pairs.length;
  }
  // ---------- 自己的介面: where the service is, and what it is ----------
  let customAddress = null, customFound = null, customNote = '', detectionEpoch=0;
  const customBaseOf = p => { const m = String(p.url || '').replace(/^\/proxy\//, '').match(/^https?:\/\/[^/?#]+/i); return m ? m[0] : ''; };
  function customAddressRow() {
    const c = draft(), address = customAddress ?? customBaseOf(c.params);
    return field('服務地址', `<div class="music-selfhost">${textArea('custom-base', address, 'rows="1" class="custom-box" autocomplete="off" spellcheck="false" placeholder="http://127.0.0.1:9880，或者整條 curl 命令"')}${btn('custom-detect', '自動識別', 'secondary small')}</div>`, '貼上服務的地址（自己電腦上的服務，或者公益站的網址），或者它的介面說明裡整條 curl 命令。貼上完外掛馬上開始認，把下面都填好；它要金鑰、哪裡找音色，認完會告訴你。空著點「自動識別」，會在這臺電腦和酒館那臺電腦上找常見的埠。\n\n手機上用的話，地址不能寫 127.0.0.1（那是手機自己），要寫電腦的區域網 IP。')
      + (customFound ? customReport(customFound) : c.params.service ? `<p class="hint custom-now">現在用的：${esc(c.params.service)}</p>` : '');
  }
  function customReport(r) {
    const notes = (r.notes || []).map(n => `<p class="hint">${esc(n)}</p>`).join('');
    if (r.scan) return notes + `<div class="custom-report"><p>${r.scan.length ? '這些地址上有服務，點一個：' : '常見的埠上都沒找到服務：先把服務開起來，再點一次。不在這臺電腦上的話，直接填它的地址。'}</p>${r.scan.length ? `<div class="grid-choices">${r.scan.map(a => `<button type="button" data-action="custom-try" data-address="${esc(a)}">${esc(a.replace(/^https?:\/\//, ''))}</button>`).join('')}</div>` : ''}</div>`;
    if (!r.ok) return notes + `<div class="custom-report bad"><p>✗ ${esc(r.message)}</p>${r.hint ? `<p class="hint">${esc(r.hint)}</p>` : ''}${r.address ? `<div class="actions">${btn('custom-try', '試試 ' + esc(r.address.replace(/^https?:\/\//, '')), 'secondary small', `data-address="${esc(r.address)}"`)}</div>` : ''}</div>`;
    if (!r.found?.params) return notes + `<div class="custom-report"><p>服務連上了，${esc(r.found?.note || '但認不出是什麼')}。在下面「常見的服務」裡選一個，或者把它介面說明裡的 curl 命令貼上到上面這一欄。</p></div>`;
    // What is left to do, in order.
    const slots = customSlots(r.found.params), steps = [];
    if (r.found.needsKey && !api.keyStatus('custom')) steps.push('它要金鑰：貼上到上面的「金鑰」裡');
    steps.push(r.found.voices ? `服務列出了 ${r.found.voices} 個音色，角色 App 裡能直接選` : r.found.params.listUrl ? '點「瀏覽音色」檢視可用音色，也可以在角色裡選' : slots.has('ref_audio') || slots.has('ref_audio_base64') ? '在下面的「音色」裡上傳參考音訊' : slots.has('ref_text') ? '在下面的「音色」裡填參考音訊' : '它沒有列出音色：在下面的「音色」裡新增，音色 ID 填服務裡的（貼上音色頁的網址也行）');
    steps.push('點「試一試」，再到角色 App 把角色的引擎換成「自己的介面」');
    return notes + `<div class="custom-report good"><p>✓ 認出來了：${esc(r.found.name.replace(/（\/[^）]*）$/, ''))}${r.via === 'proxy' ? '（走酒館轉發）' : ''}</p><ol class="custom-steps">${steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>${r.found.unknown?.length ? `<p class="hint">這幾項沒認出來，到進階設定的請求體裡補：${esc(r.found.unknown.join('、'))}</p>` : ''}</div>`;
  }
  /** Common services, for when one cannot be read. */
  function customServices() {
    const c = draft(), lost = customFound?.ok && !customFound.found?.params;
    return `<details data-group="custom-services"${lost ? ' open' : ''}><summary>常見的服務<small class="fold-note">${c.params.service ? esc(c.params.service) : '認不出來時手動選'}</small></summary><div class="fold-body"><div class="grid-choices custom-services">${CUSTOM_TEMPLATES.map(t => `<button type="button" data-action="custom-service" data-template="${esc(t.id)}" aria-pressed="${c.params.service === (t.fill?.('').service ?? t.name)}">${esc(t.short)}</button>`).join('')}</div>${customNote ? `<p class="hint" style="white-space:pre-line">${esc(customNote)}</p>` : ''}</div></details>`;
  }
  /** Voices first; of their columns only what these settings use; the raw settings out of the way. */
  function customGroups(schema, c) {
    const used = customSlots(c.params), upload = used.has('ref_audio') || used.has('ref_audio_base64'), by = id => schema.groups.find(g => g.id === id);
    const shown = col => col.key === 'name' || (col.key === 'voice' ? used.has('voice') || !upload : col.key === 'ref_file' ? upload : used.has(col.key));
    const voices = by('voices'), rows = voices.fields[0];
    const columns = rows.columns.filter(shown).map(col => col.key === 'voice' ? {...col, label: used.has('ref_text') ? '參考音訊路徑（在跑服務的電腦上）' : '音色 ID（空著就用名字）'} : col);
    return [{...voices, fields: [{...rows, columns}]}, {...by('api'), title: '進階設定', fields:[...by('api').fields,...by('catalog').fields.filter(f=>f.key!=='cloudModel')]}];
  }
  /** Settings found or picked: kept right away, so nothing is lost by not pressing 儲存. */
  function keepCustom(params, voices = []) {
    const c = draft();
    c.params = {...c.params, ...(params.url ? catalogDefaults : {}), ...params};
    if (voices.length && !(c.params.voices || []).length) c.params.voices = voices;
    try { api.saveConnection('custom', c); dirty = false; } catch (error) { changed(); dirty = true; ctx.notify(error.message, {error: true}); }
  }
  async function customDetect(address) {
    const ticket=++detectionEpoch;
    const target = draft(), set = api.customSetList().find(p => p.current)?.id;
    const current = () => ticket===detectionEpoch && !v.disposed && engine === 'custom' && draft() === target && api.customSetList().find(p => p.current)?.id === set;
    const typed = String(address ?? '').trim();
    if (/^curl(\.exe)?\s/i.test(typed)) return customFromCurl(typed);
    if (!typed) {
      const scan = await api.customScan();
      if (!current()) return;
      if (scan.length === 1) return customDetect(scan[0]);
      customFound = {scan}; render();
      return;
    }
    const r = await api.customDetect(typed);
    if (!current()) return;
    customFound = r;
    if (r.base) customAddress = r.base;
    if (r.ok && r.found?.params) { keepCustom(r.found.params); customNote = ''; }
    render();
  }
  /** A curl command from a service's docs, pasted where the address goes: read, kept, and its voice list looked for. */
  async function customFromCurl(text) {
    const read = fromCurl(text);
    if (read.error) { ctx.notify(read.error, {error: true}); return; }
    if (read.key) { try { api.addKeys('custom', read.key); } catch { /* it can be typed below */ } }
    customFound = null; customAddress = null; customNote = '';
    keepCustom(read.params);
    render();
    ctx.notify(['介面填好了', ...read.notes].join('，'));
    await findVoices();
  }
  /** Settings picked by hand or read from a command: the voices the service lists, when it lists some. */
  async function findVoices() {
    const params = draft()?.params, set=api.customSetList().find(p=>p.current)?.id;
    if (!params || params.listUrl) return;
    const list = await api.customFindVoices?.(params).catch(() => null);
    if (!list || v.disposed || engine !== 'custom' || draft()?.params !== params || api.customSetList().find(p=>p.current)?.id!==set) return;
    keepCustom({listUrl: list.listUrl, listPath: ''});
    render();
    ctx.notify(`服務列出了 ${list.count} 個音色，角色 App 裡能直接選`);
  }

  /** 向量模型: an OpenAI-compatible Embeddings API for 記憶 (core/embed.js). Off: 記憶 searches locally. */
  function renderEmbed() {
    const e = embedDraft, hint = api.keyHint('embed'), saved = !!hint;
    v.root.dataset.engine = 'embed';
    v.draw(heading('向量模型', saved ? moreButton() : '', 'Vector Card')
      + card('embed', 'div')
      + groupTitle('做什麼用', help('聊天的「記憶」會按最近幾句話，從更早的聊天原話裡找出相關的幾段一起帶給模型。\n不開：在本地按字詞找，人名、地名、說過的原話找得準，不花錢。\n開了：用 Embedding 模型按意思找（比如“上次吵架”能找到沒出現“吵架”兩個字的那段），每次回訊息多一次很便宜的 Embedding 請求；第一次會給舊聊天建索引，之後只算新的。'))
      + `<div class="group pad">${toggle('embed-enabled', '記憶用向量模型找舊聊天', e.enabled)}</div>`
      + groupTitle('連線') + `<div class="group pad">
          ${field('介面地址', input('embed-url', e.url, 'url', 'autocomplete="off" placeholder="https://api.siliconflow.cn/v1"'), '填到 /v1 為止，後面的 /embeddings 不用寫。OpenAI 格式的 Embedding 介面都可以：OpenAI、矽基流動（有免費的 BAAI/bge-m3）、各種中轉站、本地的 Ollama。介面要允許網頁直接訪問（CORS）。')}
          ${keyBox('API Key', saved && hint, '這個介面的金鑰（本地介面可以不填）', '填完點一下別處就儲存了。金鑰只儲存在當前瀏覽器和酒館地址，不會寫進設定或備份。')}
          ${field('模型', input('embed-model', e.model, 'text', 'autocomplete="off" placeholder="例如 text-embedding-3-small、BAAI/bge-m3"'), '要選 Embedding 模型（名字裡常有 embed、bge、e5），聊天模型用不了。換模型後舊聊天會重新建索引。')}
          <div class="actions">${btn('embed-models', icon('refresh') + '讀取模型列表', 'secondary')}${btn('embed-test', icon('eye') + '測試一下', 'secondary')}</div>
          <div class="combo-menu model-list" data-model-list ${embedModels.length ? '' : 'hidden'}>${embedModels.map(m => `<button type="button" class="combo-chip" data-action="embed-pick" data-model="${esc(m)}" aria-pressed="${m === e.model}">${esc(m)}</button>`).join('')}</div>
          <p class="hint" data-text-status></p>
        </div>`
      + `<div class="savebar"><span class="save-state" data-save-state>${dirty ? '未儲存' : '已儲存'}</span>${btn('save-embed', '儲存', 'primary')}</div>`);
  }
  /** 文字模型: the tavern's model, or an OpenAI-compatible API / tavern connection profile of the user's own. */
  function renderText() {
    const all = textDraft, t = textPreset(), hint = api.textKeyHint?.(t.id) || '', saved = !!hint, custom = all.source === 'custom';
    const tavernProfiles = api.tavernConnectionProfiles?.() || {available: false, profiles: []};
    const mode = t.profile || textProfilePick ? 'profile' : t.proxy ? 'proxy' : 'direct';
    const profileOptions = () => {
      const list = tavernProfiles.profiles.map(p => [p.id, p.model ? `${p.name}（${p.model}）` : p.name]);
      if (t.profile && !tavernProfiles.profiles.some(p => p.id === t.profile)) list.unshift([t.profile, '已刪除的連線配置（請重選）']);
      if (!t.profile) list.unshift(['', '請選擇一個酒館連線配置']);
      return list;
    };
    const modeHelp = '· 填寫介面地址（瀏覽器直連）：從當前瀏覽器直接請求你的 OpenAI 相容介面。\n· 填寫介面地址（經酒館後端代理）：由酒館後端（/proxy/）轉發聊天與讀取模型請求，可解決跨域（CORS）或手機訪問電腦中轉的問題；需要在酒館 config.yaml 裡把 enableCorsProxy 設為 true 並重啟酒館。\n· 使用酒館連線配置（Connection Profile）：直接選用酒館「API 連線 → 連線配置」裡儲存的其他模型，全程走酒館後端，不影響正文主模型，也不必重複填金鑰。\n\n三種方式都會將請求與回覆完整記錄在小手機「日誌」中。';
    v.root.dataset.engine = 'llm';
    v.draw(heading('文字模型', custom && (saved || all.presets.length > 1) ? moreButton() : '', 'Text Card')
      + card('llm', 'div')
      + groupTitle('誰來寫手機裡的字', help('手機裡的字：聊天回覆、朋友圈、來電，以及正文配圖時挑畫面。正文字身始終用酒館的模型。\n酒館主模型：和正文一樣，用酒館當前連線的模型，換了酒館的模型手機也跟著換。\n自定義介面：用你自己的 OpenAI 相容介面（可選瀏覽器直連或經酒館後端代理），或直接選用酒館裡儲存的其他「連線配置（Connection Profile）」，正文和手機可以用不同的模型。'))
      + `<div class="group pad"><div class="segmented" style="margin:0">${[['tavern', '酒館主模型'], ['custom', '自定義介面']].map(([k, l]) => `<button type="button" data-action="text-source" data-source="${k}" aria-pressed="${all.source === k}">${l}</button>`).join('')}</div>
</div>`
      + (custom ? groupTitle('介面', help('可以存好幾套自定義介面：連線方式、地址/配置、模型、金鑰、溫度、長度各一份，點一下切換正在用的那套。每套的金鑰分開儲存；刪掉一套（右上角「⋯」），它的金鑰也一起刪掉。切換、新建、刪除和改名都要點下面的「儲存」才生效。'))
        + `<div class="group pad"><div class="text-presets">${all.presets.map(p => `<button type="button" class="combo-chip" data-action="text-preset" data-id="${esc(p.id)}" aria-pressed="${p.id === all.active}">${esc(p.name)}</button>`).join('')}${btn('text-new', icon('add'), 'chip-button', 'aria-label="新建一套介面"')}</div>
          ${field('名字', input('text-name', t.name, 'text', 'maxlength="40" autocomplete="off"'))}
          ${field('連線方式', select('text-mode', mode, [['direct', '填寫介面地址（瀏覽器直連）'], ['proxy', '填寫介面地址（經酒館後端代理）'], ['profile', '使用酒館連線配置（Connection Profile）']]), modeHelp)}
          ${mode === 'profile'
            ? (tavernProfiles.available && (tavernProfiles.profiles.length || t.profile)
              ? field('酒館連線配置', select('text-profile', t.profile || '', profileOptions()), '來自酒館「API 連線 → 連線配置」。小手機會在後臺通過所選配置向酒館後端發請求，不會切走當前寫正文的主模型。')
              : `<p class="hint">${tavernProfiles.available ? '酒館裡還沒有可用的連線配置：請先到酒館頂部「API 連線 → 連線配置」新建並儲存一套配置，再回到這裡選擇。' : '當前酒館未啟用「連線配置（Connection Manager）」擴充套件或版本不支援。可以在酒館擴充套件管理裡開啟，或改用「經酒館後端代理」。'}</p>`)
            : `${field('介面地址', input('text-url', t.url, 'url', 'autocomplete="off" placeholder="https://api.openai.com/v1"'), '填到 /v1 為止，後面的 /chat/completions 不用寫。OpenAI 格式的服務都可以：OpenAI、DeepSeek、OpenRouter、矽基流動、各種中轉站。如果介面不允許網頁直接訪問（CORS），把上面的「連線方式」改成「經酒館後端代理」即可。')}
          ${keyBox('API Key', saved && hint, '這個介面的金鑰（本地模型可以不填）', '填完點一下別處就儲存了。金鑰只儲存在當前瀏覽器和酒館地址，不會寫進設定或備份。')}
          ${field('模型', /volces\.com|volcengine/i.test(t.url || '') ? input('text-model', t.model, 'text', 'autocomplete="off" placeholder="推理接入點 ID（ep- 開頭）或模型名"') : `<div class="music-selfhost">${input('text-model', t.model, 'text', 'autocomplete="off" placeholder="例如 gpt-4o-mini、deepseek-chat"')}${btn('text-models', icon('refresh') + '讀取', 'secondary small')}</div>`, /volces\.com|volcengine/i.test(t.url || '') ? '火山方舟沒有模型列表：直接填推理接入點 ID（ep- 開頭）或開通了的模型名，在火山方舟控制台的「線上推理」或「開通管理」裡能看到。' : '「讀取」列出這個介面有哪些模型，點一個就選上。')}
          <div class="combo-menu model-list" data-model-list ${models.length ? '' : 'hidden'}>${models.map(m => `<button type="button" class="combo-chip" data-action="text-pick" data-model="${esc(m)}" aria-pressed="${m === t.model}">${esc(m)}</button>`).join('')}</div>
          <p class="hint" data-text-status></p>`}
          ${field('溫度', input('text-temperature', t.temperature, 'number', 'min="0" max="2" step="0.05"'), '越高越隨性，越低越穩定。0.7–1 比較常用。')}
          ${field('流式', select('text-stream', t.stream === false ? 'off' : 'on', [['on', '流式（預設）'], ['off', '不用流式']]), '流式：回覆一邊寫一邊傳回來，模型想得久、寫得長也不會等到超時。\n\n不用流式：等整條寫完一次給回來。有的模型或中轉（比如一些 Gemini 的介面）流式傳回來的回覆會被截斷、只剩一半，改成「不用流式」就好；一次最多等 5 分鐘。')}
          ${field('思考', select('text-thinking', t.thinking || 'auto', [['auto', '按模型預設'], ['off', '關掉思考']]), '會先思考的模型（GLM、Qwen3、豆包、DeepSeek 思考版……）寫手機裡的字時可以關掉思考：快很多，也省錢，長度不會被思考用光。外掛會發 enable_thinking: false 和 thinking: disabled，大多數介面認其中一個；介面報錯不認識這些參數時改回「按模型預設」。')}
          ${field('最長回覆（tokens）', input('text-maxTokens', t.maxTokens, 'number', 'min="64" max="128000" step="1"'), '一次回覆最多寫多少（最多 128000），所有用到文字模型的地方都至少給這麼多。配音、配圖規劃這些要重寫整段正文的，正文很長時會自動給到更多，不會比這裡少。會先思考的模型，思考也算在裡面。')}
        </div>` : '')
      + `<div class="savebar"><span class="save-state" data-save-state>${dirty ? '未儲存' : '已儲存'}</span>${btn('save-text', '儲存', 'primary')}</div>`);
  }

  /** A card for singing: its key, and which model where there is a choice. Songs are made in 音樂 App's 寫歌. */
  function renderSong() {
    const id = engine, hint = api.keyHint(id), saved = !!hint, s = api.getState().music.sing;
    const keep = '填完點一下別處就儲存了。金鑰只儲存在當前瀏覽器和酒館地址，不會寫進設定或備份。';
    const about = {
      stepfun: '階躍星辰的 StepAudio 3 Music。在 platform.stepfun.com 註冊（要實名），建一個 API Key。限時免費到 2026 年 11 月 8 日（北京時間），之後每小時音訊 16 元，一首 3 分鐘大約 0.8 元。一首多長由模型決定，通常 1 到 3 分鐘。',
      lyria: 'Google 的 Lyria，從 aistudio.google.com 拿金鑰，要開了付費的才能用，一首 0.08 美元，沒有免費額度。中國大陸和香港不在它的支援地區，在這些地方要填中轉地址。',
      replicate: 'Replicate 是一個模型平臺，上面有 MiniMax、ACE-Step 這些會唱歌的模型，按次收費，從 replicate.com/account/api-tokens 拿金鑰。\n\n它的介面不讓網頁直接訪問，要經過酒館的轉發：在酒館的 config.yaml 裡把 enableCorsProxy 改成 true，重啟酒館。TauriTavern 這類 App 酒館現在沒有轉發，用不了。'
    }[id];
    v.root.dataset.engine = id;
    v.draw(heading(nameOf(id), saved ? moreButton() : '', 'Music Card')
      + card(id, 'div')
      + groupTitle('連線', help(about))
      + `<div class="group pad">${keyBox('API Key', saved && hint, {stepfun: '階躍星辰開放平臺的 API Key', lyria: 'Google AI Studio 的 API Key', replicate: 'r8_ 開頭的 API Token'}[id], keep)}
        ${id === 'lyria' ? field('模型', select('song-lyriaModel', s.lyriaModel, LYRIA_MODELS)) + field('中轉地址（可不填）', input('song-lyriaUrl', s.lyriaUrl, 'url', 'autocomplete="off" placeholder="留空直連 Google"'), '填到 /v1beta 前面為止。中轉要轉發 /v1beta/interactions，還要允許網頁直接訪問。') : ''}
        ${id === 'replicate' ? field('模型', `${input('song-replicateModel', s.replicateModel, 'text', 'autocomplete="off" spellcheck="false" placeholder="作者/模型名"')}<div class="write-chips" role="group" aria-label="模型">${REPLICATE_MODELS.map(m => `<button type="button" class="combo-chip" data-action="song-pick" data-model="${esc(m.id)}" aria-pressed="${m.id === s.replicateModel}">${esc(m.name)}<small>約 $${m.price}</small></button>`).join('')}</div>`, '點一個就選上。MiniMax Music 1.5 便宜，但歌詞最多 600 字。別的模型寫成「作者/模型名」：會讀它要什麼參數，有歌詞和風格參數的才能用。') : ''}</div>`
      + `<p class="hint">用它寫歌：音樂 App → 寫歌。</p>`);
  }
  const render = () => song(engine) ? renderSong() : engine === 'nai' ? renderNovelAI() : engine === 'gpt' ? renderGpt() : engine === 'comfy' ? renderComfy() : engine === 'llm' ? renderText() : engine === 'embed' ? renderEmbed() : renderList();
  function edit(id) {
    resetGptModels();
    engine = id;
    if (!order.length || order.at(-1) !== id) order = [...order.filter(x => x !== id), id];
    if (id === 'llm') { textDraft = structuredClone(api.getState().text); textProfilePick = false; dirty = false; render(); v.root.scrollTop = 0; return; }
    if (id === 'embed') { embedDraft = structuredClone(api.getState().embed); embedModels = []; dirty = false; render(); v.root.scrollTop = 0; return; }
    if (song(id)) { render(); v.root.scrollTop = 0; return; }
    if (id === 'nai') { render(); v.root.scrollTop = 0; loadSubscription(false); return; }
    if (id === 'gpt' || id === 'comfy') { render(); v.root.scrollTop = 0; return; }
    if (id === 'custom') { customAddress = null; customFound = null; customNote = ''; customVoiceQuery = ''; }
    if (!drafts.has(id)) drafts.set(id, structuredClone(api.getState().connections[id]));
    dirty = JSON.stringify(draft()) !== JSON.stringify(api.getState().connections[id]);
    render();
    v.root.scrollTop = 0;
    // Fish: which models web pages may call now (drama-3 moves there once Fish adds it); drawn again when that changed.
    if (id === 'fish') api.fishCatalog?.().then(changed => { if (changed && engine === 'fish') render(); }).catch(() => {});
    if (['fish','eleven','mini','mimo','doubao'].includes(id)) refreshVoiceModels(id, false);
    if (id === 'fish') { fishConnected = !!api.fishSubscriptionStatus?.().connected; if (fishConnected) loadFishCredits(); }
    if (id === 'fish' && !api.fishSubscriptionStatus?.().connected) api.fishSubscriptionResume?.().then(status => {
      if (status?.connected && !v.disposed && engine === 'fish') fishLinked('Fish 訂閱賬戶已連線（補上了剛才那次登入）');
    }).catch(() => {});
  }
  async function refreshVoiceModels(id,refresh){
    try {
      const value=await api.voiceModels(id,api.getState().connections[id],refresh);
      voiceDirectories.set(id,value);
      if(v.disposed||engine!==id)return;
      // Keep the current draft and typed model untouched. The picker reads
      // the full directory whenever it is opened; no native datalist filtering.
    }catch(error){if(refresh)ctx.notify('讀取模型失敗：'+error.message,{error:true});}
  }
  v.edit = edit;
  // A returned callback or a resumed tab may supply credentials. Balance reads never count as a successful login.
  let fishConnected = null, fishWaking = false;
  function fishLinked(note = 'Fish 訂閱賬戶已連線') {
    if (v.disposed) return;
    fishConnected = true;
    api.saveConnection('fish', {model: 'drama-3'}); drafts.delete('fish'); clearFishCredits();
    if (engine === 'fish' || engine === null) render();
    loadFishCredits(true); ctx.notify(note);
  }
  const fishWake = async () => {
    if (v.disposed || engine !== 'fish' || fishWaking) return;
    const connected = !!api.fishSubscriptionStatus?.().connected;
    if (connected) {
      if (fishConnected === false) fishLinked();
      else { fishConnected = true; loadFishCredits(); }
      return;
    }
    if (fishConnected) { fishConnected = false; clearFishCredits(); render(); }
    fishWaking = true;
    try { const status = await api.fishSubscriptionResume?.(); if (status?.connected && !v.disposed && engine === 'fish') fishLinked(); }
    catch { /* a refused exchange is recorded by the backend */ }
    finally { fishWaking = false; }
  };
  const fishVisible = () => { if (!ctx.doc.hidden) fishWake(); };
  ctx.doc.addEventListener('visibilitychange', fishVisible);
  ctx.win.addEventListener('focus', fishWake);
  const enginesDispose = v.dispose;
  v.dispose = (...args) => { clearFishCredits(); ctx.doc.removeEventListener('visibilitychange', fishVisible); ctx.win.removeEventListener('focus', fishWake); enginesDispose?.(...args); };
  // The card in front of its pocket lifts out and becomes the card on top of its page, and goes back in (ui/carry.js).
  function lift(from) {
    const to = v.root.querySelector('.detail-card');
    if (!fly(ctx.win, to, from, {duration: 380, easing: 'soft'})) return;
    v.root.dataset.carried = '';
    ctx.win.setTimeout(() => delete v.root.dataset.carried, 700);
  }
  // Back on the wallet where it was left, so the card flies back into its own pocket.
  let listScroll = 0;
  v.back = () => {
    if (!engine) return false;
    const id = engine, from = v.root.querySelector('.detail-card')?.getBoundingClientRect();
    resetGptModels();
    engine = null; render(); v.root.scrollTop = listScroll;
    fly(ctx.win, v.root.querySelector(`.wallet [data-engine="${id}"]`), from, {duration: 340, easing: 'bounce'});
    return true;
  };
  v.refresh = () => { if (!engine) render(); };
  if (api.keyStatus('nai')) loadSubscription(false);

  v.on('input', '[data-field]', el => {
    if (engine !== 'gpt' || !['key', 'gpt-url'].includes(el.dataset.field)) return;
    resetGptModels(); updateGptModels();
  });
  v.on('input', '[data-field=custom-base]', el => { customAddress = el.value; });
  // Pasted, an address or a command is read at once: no button to find.
  v.on('paste', '[data-field=custom-base]', el => ctx.win.setTimeout(() => {
    const text = el.value.trim();
    if (el.isConnected && (/^curl(\.exe)?\s/i.test(text) || /^(https?:\/\/)?[\w.-]+(:\d+)?(\/\S*)?$/i.test(text) && /[.:]/.test(text))) v.root.querySelector('[data-action=custom-detect]')?.click();
  }, 0));
  v.on('pointerdown', '[data-action=reveal-key]', (el, event) => event.preventDefault());
  v.on('change', '[data-field]', el => {
    if (el.dataset.field === 'key') { saveTypedKey(el); return; }
    if (song(engine)) {
      const key = el.dataset.field.replace(/^song-/, '');
      if (!['lyriaModel', 'lyriaUrl', 'replicateModel'].includes(key)) return;
      api.saveMusic({sing: {[key]: el.value.trim()}}); later(render); ctx.notify('儲存好了');
      return;
    }
    if (['image-name', 'voice-folder'].includes(el.dataset.field) || /^custom-/.test(el.dataset.field)) return;
    if (engine === 'embed') {
      const key = el.dataset.field.replace(/^embed-/, '');
      if (!['enabled', 'url', 'model'].includes(key)) return;
      embedDraft[key] = el.type === 'checkbox' ? el.checked : el.value.trim();
      changed();
      return;
    }
    if (engine === 'llm') {
      const key = el.dataset.field.replace(/^text-/, ''), preset = textPreset();
      if (key === 'mode') {
        if (el.value === 'direct') { textProfilePick = false; delete preset.proxy; delete preset.profile; }
        else if (el.value === 'proxy') { textProfilePick = false; preset.proxy = true; delete preset.profile; }
        else if (el.value === 'profile') {
          delete preset.proxy;
          const list = api.tavernConnectionProfiles?.()?.profiles || [];
          if (!preset.profile && list.length) preset.profile = list[0].id;
          textProfilePick = !preset.profile;
        }
        models = []; changed(); render();
        return;
      }
      if (key === 'profile') {
        const val = el.value.trim();
        if (val) { preset.profile = val; delete preset.proxy; textProfilePick = false; }
        else { delete preset.profile; textProfilePick = true; }
        changed(); render();
        return;
      }
      if (!['name', 'url', 'model', 'temperature', 'maxTokens', 'thinking', 'stream'].includes(key)) return;
      preset[key] = key === 'stream' ? el.value !== 'off' : ['temperature', 'maxTokens'].includes(key) ? Number(el.value) : el.value.trim();
      changed();
      return;
    }
    if (el.dataset.field === 'gpt-model') { api.saveDraw({gpt: {model: el.value.trim()}}); updateGptModels(); return; }
    if (el.dataset.field === 'comfy-transport') { api.saveDraw({comfy: {loraTransport: el.value}}); return; }
    if (el.dataset.field === 'gpt-url') { saveImageField({url: el.value}, el.value.trim() ? '介面地址已儲存' : '已改回直連 OpenAI'); return; }
    if (el.dataset.field === 'comfy-url') { api.saveDraw({comfy: {url: el.value}}); later(render); ctx.notify('ComfyUI 地址已儲存'); return; }
    if (el.dataset.field === 'guard') { api.saveDraw({guard: el.checked}); return; }
    if (el.dataset.field === 'relayOpus') { api.saveDraw({relay: {assumeOpus: el.checked}}); return; }
    if (el.dataset.field === 'relay') { if (engine === 'nai') saveImageField({url: el.value}, el.value.trim() ? '中轉地址已儲存' : '已改回直連 NovelAI'); else return saveFishRelay(el.value); return; }
    if (el.dataset.field === 'eleven-relay') { api.saveConnection('eleven', {relay: el.value}); draft().relay = api.getState().connections.eleven.relay; balances.delete('eleven'); render(); ctx.notify(draft().relay ? 'ElevenLabs 介面地址已儲存' : '已改回 ElevenLabs 官方介面'); return; }
    if (el.dataset.field === 'relayApi') { api.saveConnection('fish', {relayApi: el.value}); draft().relayApi = el.value; balances.delete('fish'); render(); return; }
    draft()[el.dataset.field] = el.value; changed(); if(el.dataset.field==='model' && v.root.querySelector('[data-field=model]')?.tagName==='INPUT')return; render();
  });
  /** A key is saved when its box is left (several, one per line, on a voice engine). */
  function saveTypedKey(el) {
    const typed = el.value.trim();
    if (!typed) return;
    try {
      if (engine === 'nai' || engine === 'gpt') { saveImageField({key: typed}, '金鑰已儲存'); return; }
      if (engine === 'embed' || song(engine)) api.setKey(engine, typed);
      else if (engine === 'llm') api.setTextKey(textDraft.active, typed);
      else { const added = api.addKeys(engine, typed); balances.delete(engine); ctx.notify(added > 1 ? `已新增 ${added} 個金鑰` : '金鑰已儲存'); later(render); loadBalance(engine, true); if (engine === 'custom') later(findVoices); return; }
    } catch (error) { ctx.notify(error.message, {error: true}); return; }
    later(render); ctx.notify('金鑰已儲存');
  }
  async function saveFishRelay(value) {
    api.saveConnection('fish', {relay: value});
    draft().relay = api.getState().connections.fish.relay;
    balances.delete('fish'); later(render);
    ctx.notify(draft().relay ? 'Fish 中轉地址已儲存' : '已改回直連 Fish Audio');
    // Which form the relay speaks: checked right away when there is a key to check with.
    if (draft().relay && api.keyStatus('fish')) { try { const {switched} = await detectFish(); if (switched) { render(); ctx.notify(switched === 'openai' ? '這個中轉是 OpenAI 格式（/v1/audio/speech），已經自動切換' : '這個中轉用 Fish 官方路徑，已經自動切換'); } } catch { /* checked again from 「⋯」 */ } }
    if (api.keyStatus('fish')) loadBalance('fish', true);
  }
  /** The 「⋯」 of an engine page: what is not needed every time. */
  async function engineMore(el) {
    const saved = engine === 'llm' ? !!api.textKeyHint?.(textDraft.active) : engine === 'embed' ? !!api.keyHint('embed') : api.keyStatus(engine), image = engine === 'nai' || engine === 'gpt';
    const voice = !image && !['comfy', 'embed', 'llm'].includes(engine) && !song(engine);
    const picked = await menu(ctx, nameOf(engine), [
      image && {key: 'image-connections', icon: 'swap', label: '連線', note: '新建、切換、改名、刪除儲存的幾組連線'},
      engine === 'custom' && {key: 'custom-sets', icon: 'swap', label: '幾套介面', note: '新建、切換、改名、刪除存著的幾套介面'},
      engine === 'nai' && saved && {key: 'test-relay', icon: 'refresh', label: '測試連線', note: '發一個空請求試探出圖介面，不出圖、不扣 Anlas'},
      voice && !['custom','doubao'].includes(engine) && {key: 'read-voices', icon: 'refresh', label: '測試連線', note: '讀一次音色列表，看金鑰能不能用'},
      engine === 'fish' && api.getState().connections.fish.relay && saved && {key: 'test-fish-relay', icon: 'refresh', label: '測試中轉', note: '看中轉轉發了哪些介面，格式不對會自動切換'},
      engine === 'fish' && {key: 'references', icon: 'wave', label: '管理參考音訊'},
      voice && {key: 'request-preview', icon: 'eye', label: '請求預覽', note: '看看發給服務的請求長什麼樣'},
      engine === 'llm' && textDraft.presets.length > 1 && {key: 'text-delete', icon: 'trash', label: `刪除「${textPreset().name}」這套介面`, danger: true},
      saved && {key: 'clear-key', icon: 'trash', label: engine === 'custom' || engine === 'llm' ? '清除這套介面的金鑰' : voice ? '清除全部金鑰' : '清除金鑰', danger: true}]);
    if (picked) await act(picked, el);
  }
  const readValue = (el, f) => f.type === 'boolean' ? el.checked : f.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : f.type === 'select' ? f.options.find(([key]) => String(key) === el.value)?.[0] : el.value;
  async function updateParam(el, redraw) {
    const origin = engine, customSet = origin === 'custom' ? api.customSetList().find(p => p.current)?.id : '';
    const c = draft(), schema = api.engineSchema(engine, c), f = schema.groups.flatMap(g => g.fields).find(x => x.key === el.dataset.param);
    if (!f) return;
    if (el.dataset.row !== undefined) {
      const row = c.params[f.key][Number(el.dataset.row)], col = f.columns.find(x => x.key === el.dataset.column);
      if (!row) return;
      if (col.type === 'file') {
        const file = el.files?.[0];
        if (!file) return;
        el.disabled = true;
        const label = el.nextElementSibling;
        if (label) label.textContent = '正在存……';
        try {
          const id = await api.reference(file, {wav: origin === 'mimo' || origin === 'custom'});
          if (drafts.get(origin) !== c || !c.params[f.key].includes(row)) { ctx.notify('參考音訊已存好；設定已變化，請在參考音訊中重新選擇'); return; }
          row[col.key] = id;
          // A clone sample is named after its file when it has no name yet; the list is saved right away when every
          // row is complete, so the audio is not lost if 儲存配置 is forgotten.
          const named = f.columns.some(x => x.key === 'name');
          if (named && !String(row.name || '').trim()) row.name = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 40) || '樣本';
          let saved = false;
          try { if (origin === 'custom' && api.customSetList().find(p => p.current)?.id !== customSet) throw Error('介面已切換'); api.saveConnection(origin, {params: {[f.key]: structuredClone(c.params[f.key])}}); saved = true; } catch {}
          if (engine === origin && draft() === c) { dirty = JSON.stringify(c) !== JSON.stringify(api.getState().connections[origin]); render(); }
          ctx.notify(!saved ? '音訊已存進瀏覽器，把這一行填完整後點「儲存配置」' : named ? `樣本「${row.name}」已儲存，角色的音色填「${row.name}」` : '參考音訊已儲存');
        } finally { if (el.isConnected) el.disabled = false; }
        return;
      }
      row[col.key] = readValue(el, col);
      if (engine === 'custom' && col.key === 'voice') { const id = voiceFromLink(row.voice); if (id !== row.voice) { row.voice = id; el.value = id; ctx.notify('取了音色頁網址的最後一段：' + id); } }
    } else c.params[f.key] = readValue(el, f);
    changed();
    if (redraw && ['select', 'boolean'].includes(f.type)) render();
  }
  v.on('input', '[data-custom-voice-search]', el => {
    customVoiceQuery = el.value;
    paintCustomVoiceRows();
  });
  v.on('input', '[data-param]', el => { if (!['checkbox', 'file'].includes(el.type) && el.tagName !== 'SELECT') return updateParam(el, false); });
  v.on('change', '[data-param]', el => updateParam(el, true));
  // 從資料夾匯入: the picked folder's file names → voices; saved at once, then roles named alike may take them.
  v.on('change', '[data-voice-folder]', async el => {
    const files = [...(el.files || [])], root = v.root.querySelector('[data-field="voice-folder"]')?.value.trim() || lastFolder();
    el.value = '';
    if (!files.length) return;
    const lang = shortLanguage(api.getState().general.defaultLanguage) || 'zh';
    const {voices, skipped} = voicesFromFolder(files.map(f => f.webkitRelativePath || f.name), root, {prefer: lang});
    if (!voices.length) { ctx.notify('這個資料夾裡沒找到角色：要選放著一個個角色資料夾的那一層', {error: true}); return; }
    const c = draft(), kept = (c.params.voices || []).filter(x => !voices.some(n => n.name === String(x.name).trim()));
    c.params = {...c.params, voices: [...kept, ...voices].slice(0, 200)};
    if (!String(c.params.url || '').trim()) c.params = {...c.params, ...CUSTOM_TEMPLATES[0].fill(cleanAddress(customAddress).base || 'http://127.0.0.1:9880')};
    api.saveConnection('custom', c); dirty = false; render();
    ctx.notify(`匯入了 ${voices.length} 個角色${skipped.length ? `（${skipped.join('、')} 沒找到參考音訊）` : ''}，已儲存`);
    const n = await matchRoles(voices);
    if (n) { render(); ctx.notify(`${n} 個角色換成了自己的介面`); }
  });
  v.on('click', '[data-action]', el => act(el.dataset.action, el));
  async function act(action, el) {
    switch (action) {
      case 'choose-voice-model': {
        const id = engine, connection = draft();
        if (!id || !connection) break;
        const rows = await api.voiceModels(id, api.getState().connections[id], false);
        if (v.disposed || engine !== id || draft() !== connection) break;
        voiceDirectories.set(id, rows);
        const picked = await chooseVoiceModel(ctx, rows.models, connection.model);
        if (picked === null || v.disposed || engine !== id || draft() !== connection) break;
        connection.model = picked;
        changed();
        render();
        break;
      }
      case 'voice-model-refresh': await v.busy(el,()=>refreshVoiceModels(engine,true)); break;
      case 'fish-refresh': await loadFishCredits(true); break;
      case 'fish-account-menu': {
        const key = await menu(ctx, '訂閱連線', [{key:'fish-subscription',icon:'swap',label:'重新授權 / 切換團隊'}, {key:'fish-diagnose',icon:'info',label:'連線診斷'}, {key:'fish-disconnect',icon:'close',label:'斷開訂閱賬戶',danger:true}]);
        if (key) await act(key, el);
        break;
      }
      case 'fish-subscription': await api.fishSubscriptionConnect(); fishLinked('Fish 訂閱賬戶已連線；角色若單獨指定了模型，也需選擇 drama-3'); break;
      case 'fish-diagnose': {
        const steps = api.fishSubscriptionTrace?.() || [], pad = n => String(n).padStart(2, '0');
        const labels = {'connect-start': '開始連線', 'pending-written': '已儲存登入待辦', 'callback-ok': '回撥收到授權', 'callback-weak': '回撥未找到完整待辦', 'callback-error': '回撥失敗', 'callback-denied': '未獲授權', 'callback-token-ok': '回撥已存登入憑據', 'callback-token-fail': '回撥交換失敗', 'tavern-read': '酒館讀到授權', 'token-ok': '已存登入憑據', 'token-fail': '授權流程失敗', resume: '繼續之前的登入', 'resume-waiting': '仍在等待授權結果', 'manual-paste': '收到手動授權碼', 'mcp-error': '訂閱介面失敗'};
        const d = ctx.dialog('Fish 連線診斷', `<p class="help-copy">連線模組 0.9.70 · ${steps.length ? '最近的步驟（新的在下面）' : '還沒有記錄：先點一次「連線訂閱賬戶」再回來'}</p>`
          + `<p class="hint">已儲存登入憑據不代表訂閱介面已通過驗證；介面失敗時下面會寫明步驟和服務說明。授權碼只貼回自己的酒館，不要傳送給別人。</p>`
          + `
          <div class="group pad"><pre class="mono" style="white-space:pre-wrap;font-size:11.5px;line-height:1.65;margin:0">${steps.map(s => { const t = new Date(s.at); return `${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}  ${esc(labels[s.ev] || '連線步驟')}${s.msg ? '  ' + esc(s.msg) : ''}`; }).join('\n') || '—'}</pre></div>
          <div class="group pad">${field('手動貼上授權碼或回撥網址', input('fish-manual-code', '', 'text', 'autocomplete="off" spellcheck="false" placeholder="貼上 fish1.... 授權碼或完整回撥網址"'), 'TT：在瀏覽器的授權返回頁點「複製本次授權碼」，貼上到這裡完成連線。舊版本的完整回撥網址（包括 code 和 state）也能貼上，已有登入無需重新授權。')}</div>
          <div class="actions">${btn('fish-manual-go', '用授權碼完成連線', 'primary')}</div>
          <p class="hint">只有登入待辦、沒有回撥記錄時，可能是頁面快取或兩個瀏覽器的儲存不互通。可在十五分鐘內用同一次授權碼手動完成；過期、授權被拒或介面許可權問題仍需按具體原因處理。</p>`);
        d.body.addEventListener('click', async e => {
          const b = e.target.closest('[data-action=fish-manual-go]');
          if (!b || b.disabled) return;
          const box = d.body.querySelector('[data-field=fish-manual-code]'), val = box?.value || '';
          b.disabled = true;
          try {
            await api.fishSubscriptionCompleteManual(val);
            if (box) box.value = '';
            d.close(); fishLinked();
          } catch (error) { ctx.notify(error.message, {error: true}); }
          finally { if (b.isConnected) b.disabled = false; }
        });
        break;
      }
      case 'fish-credits': {
        await loadFishCredits(true);
        if (!v.disposed && api.fishSubscriptionStatus?.().connected) ctx.dialog('Fish 訂閱積分', `<p class="help-copy" data-keep-hint>${esc(fishCredits.error || (fishCredits.value?.remaining != null ? `剩餘 ${number(fishCredits.value.remaining)} 積分` : '服務未返回可識別的剩餘數值'))}</p>${fishAccountFacts(fishCredits.value)}<details><summary>原始返回</summary><p class="help-copy" style="white-space:pre-wrap">${esc(fishCredits.value?.detail || '')}</p></details>`);
        break;
      }
      case 'fish-disconnect': {
        try { await api.fishSubscriptionDisconnect(); }
        finally { fishConnected = false; clearFishCredits(); render(); loadBalance('fish', true); }
        break;
      }
      case 'engine-more': await engineMore(el); break;
      case 'image-connections': await imageConnectionMenu(); break;
      case 'custom-sets': await customSetMenu(); break;
      case 'engine': if (frontOf(el.dataset.engine) === el.dataset.engine) { const from = el.getBoundingClientRect(); listScroll = v.root.scrollTop; edit(el.dataset.engine); lift(from); } else bringFront(el.dataset.engine); break;
      case 'text-source': textDraft.source = el.dataset.source; textProfilePick = false; changed(); dirty = true; render(); break;
      case 'text-preset': if (textDraft.active !== el.dataset.id) { textDraft.active = el.dataset.id; textProfilePick = false; models = []; changed(); dirty = true; render(); } break;
      case 'text-new': {
        const id = crypto.randomUUID(), now = textPreset();
        textDraft.presets.push({id, name: '介面 ' + (textDraft.presets.length + 1), url: '', model: '', temperature: now.temperature, maxTokens: now.maxTokens, thinking: now.thinking || 'auto'});
        textDraft.active = id; textProfilePick = false; models = []; changed(); dirty = true; render();
        v.root.querySelector('[data-field=text-name]')?.focus();
        break;
      }
      case 'text-delete': {
        const gone = textPreset();
        if (textDraft.presets.length < 2 || !await ctx.confirm('刪除這套介面？', `「${gone.name}」和它的金鑰會被刪掉（點「儲存」後生效），其他的保留。`)) break;
        textDraft.presets = textDraft.presets.filter(p => p.id !== gone.id); textDraft.active = textDraft.presets[0].id; textProfilePick = false; models = []; changed(); dirty = true; render();
        break;
      }
      case 'save-text': {
        if (textDraft.source === 'custom' && textProfilePick && !textPreset().profile) { ctx.notify('請先選擇一個酒館連線配置，或改用其他連線方式', {error: true}); break; }
        const typed = v.root.querySelector('[data-field=key]')?.value.trim(); if (typed) api.setTextKey(textDraft.active, typed);
        api.saveText(textDraft); textDraft = structuredClone(api.getState().text); textProfilePick = false; dirty = false; render(); ctx.notify('文字模型已儲存'); break;
      }
      case 'save-embed': {
        const typed = v.root.querySelector('[data-field=key]')?.value || '';
        if (typed.trim()) api.setKey('embed', typed);
        api.saveEmbed(embedDraft); embedDraft = structuredClone(api.getState().embed); dirty = false; render(); ctx.notify('向量模型已儲存');
        break;
      }
      case 'embed-pick': {
        embedDraft.model = el.dataset.model;
        const box = v.root.querySelector('[data-field=embed-model]');
        if (box) box.value = embedDraft.model;
        for (const chip of v.root.querySelectorAll('[data-action=embed-pick]')) chip.setAttribute('aria-pressed', String(chip === el));
        changed();
        break;
      }
      case 'embed-models': case 'embed-test': {
        const status = () => v.root.querySelector('[data-text-status]'), typed = v.root.querySelector('[data-field=key]')?.value || '';
        if (typed.trim()) { api.setKey('embed', typed); }
        await v.busy(el, async () => {
          try {
            if (el.dataset.action === 'embed-models') {
              const all = await api.embedModels(embedDraft), likely = all.filter(m => /embed|bge|e5[-_]|gte|jina|m3e|text2vec/i.test(m) && !/rerank/i.test(m));
              embedModels = likely.length ? likely : all;
              render();
              if (status()) status().textContent = embedModels.length ? `讀到 ${all.length} 個模型${likely.length ? `，其中 ${likely.length} 個像 Embedding 模型` : ''}，點一個就能選上` : '連線成功，但這個介面沒有列出模型，直接填寫模型名就好';
            } else {
              const size = await api.embedTest(embedDraft);
              if (status()) status().textContent = `成功：這個模型把一句話變成了 ${size} 維的向量。記得點「儲存」。`;
            }
          } catch (error) { if (status()) status().textContent = error.message; }
        });
        break;
      }
      case 'text-pick': {
        textPreset().model = el.dataset.model;
        const box = v.root.querySelector('[data-field=text-model]');
        if (box) box.value = textPreset().model;
        for (const chip of v.root.querySelectorAll('[data-action=text-pick]')) chip.setAttribute('aria-pressed', String(chip === el));
        changed();
        break;
      }
      case 'gpt-models': {
        const saved = api.getState().draw, id = saved.connections.gpt.active, url = saved.gpt.url;
        if (v.root.querySelector('[data-field=gpt-url]')?.value.trim() !== url || v.root.querySelector('[data-field=key]')?.value.trim()) {
          resetGptModels(); gptStatus = '地址或金鑰還沒儲存：填完點一下別處就會儲存，再點「讀取」'; updateGptModels(); break;
        }
        const token = ++gptRequest;
        const current = () => !v.disposed && engine === 'gpt' && token === gptRequest && api.getState().draw.connections.gpt.active === id && api.getState().draw.gpt.url === url;
        gptList = []; gptStatus = '正在讀取模型列表…'; updateGptModels();
        await v.busy(el, async () => {
          try {
            const result = await api.gptModels();
            if (!current()) return;
            gptList = result;
            gptStatus = gptList.length ? `讀到 ${gptList.length} 個模型，點一個就能選上` : '連線成功，但沒有列出模型，直接在「模型」裡填就好';
            updateGptModels();
          } catch (error) { if (current()) { gptStatus = error.message; updateGptModels(); } }
        });
        break;
      }
      case 'gpt-pick': {
        api.saveDraw({gpt: {model: el.dataset.model}});
        const input = v.root.querySelector('[data-field=gpt-model]');
        if (input) input.value = el.dataset.model;
        for (const chip of v.root.querySelectorAll('[data-action=gpt-pick]')) chip.setAttribute('aria-pressed', String(chip === el));
        ctx.notify('已選 ' + el.dataset.model);
        break;
      }
      case 'text-models': {
        const status = () => v.root.querySelector('[data-text-status]');
        await v.busy(el, async () => {
          try {
            models = await api.textModels(textDraft);
            render();
            if (status()) status().textContent = models.length ? `連線成功，讀到 ${models.length} 個模型，點一個就能選上` : '連線成功，但這個介面沒有列出模型，直接填寫模型名就好';
          } catch (error) { if (status()) status().textContent = error.message; }
        });
        break;
      }
      case 'refresh-subscription': await v.busy(el, () => loadSubscription(true)); break;
      case 'test-fish-relay': await v.busy(el, async () => { const {r, switched} = await detectFish(); if (switched) render(); ctx.dialog('測試連線', fishProbeReport(r, switched)); }); break;
      case 'test-relay': await v.busy(el, async () => {
        const result = await api.naiProbe();
        await loadSubscription(false);
        ctx.dialog('測試連線', probeReport(result));
      }); break;
      case 'open-draw': ctx.open('draw'); break;
      case 'use-draw-engine': api.saveDraw({engine: el.dataset.engine}); render(); ctx.notify(`繪圖改用 ${nameOf(el.dataset.engine)} 畫`); break;
      case 'comfy-test': await v.busy(el, loadComfy); break;
      case 'use-key': {
        const index = Number(el.dataset.index), k = api.keyList(engine)[index];
        if (!k) break;
        api.useKey(engine, index); balances.delete(engine); render(); loadBalance(engine, true);
        ctx.notify(`已改用末尾 ${k.tail} 的金鑰${index > 0 ? '，它排到了第一個，以後開啟也先用它' : ''}`);
        break;
      }
      case 'remove-key': {
        const index = Number(el.dataset.index), k = api.keyList(engine)[index];
        if (!k || !await ctx.confirm('刪除這個金鑰？', `第 ${index + 1} 個（末尾 ${k.tail}）會被刪掉，其他的保留。`)) break;
        api.removeKey(engine, index); balances.delete(engine); render(); ctx.notify('已刪除'); loadBalance(engine, true);
        break;
      }
      case 'clear-key': if (engine === 'embed') { if (await ctx.confirm('清除向量模型的金鑰？', '之後用向量模型需要重新填寫。')) { api.clearKey('embed'); render(); } break; }
        if (engine === 'llm') { if (await ctx.confirm('清除這套介面的金鑰？', '其他介面預設的金鑰不受影響。')) { api.clearTextKey(textDraft.active); render(); } break; }
        if (engine === 'custom') { if (await ctx.confirm('清除這套介面的金鑰？', '其他幾套的金鑰保留。')) { api.clearKey('custom'); render(); } break; }
        if (engine === 'nai' || engine === 'gpt') { if (await ctx.confirm('清除這組連線的金鑰？', '其他連線的金鑰保留，這組之後需要重新填寫。')) { api.clearKey(engine); imageSaved(); } break; }
        if (await ctx.confirm(['nai', 'gpt'].includes(engine) ? '清除金鑰？' : '清除全部金鑰？', '之後使用這個引擎需要重新填寫。')) { api.clearKey(engine); if (engine === 'nai') subscription = null; balances.delete(engine); render(); } break;
      case 'song-pick': api.saveMusic({sing: {replicateModel: el.dataset.model}}); render(); break;
      case 'reveal-key': {
        const field = v.root.querySelector('[data-field=key]');
        const visible = field.classList.toggle('secret-visible');
        el.setAttribute('aria-label', visible ? '隱藏金鑰' : '顯示金鑰');
        el.setAttribute('aria-pressed', String(visible));
        break;
      }
      case 'voice-folder-pick': {
        const root = v.root.querySelector('[data-field="voice-folder"]')?.value.trim() || '';
        if (!/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(root)) { ctx.notify('先填這個資料夾在電腦上的位置，比如 E:\\GPT-SoVITS\\MyCharacters', {error: true}); break; }
        try { ctx.win.localStorage.setItem(FOLDER_KEY, root); } catch { /* typed again next time */ }
        v.root.querySelector('[data-voice-folder]')?.click();
        break;
      }
      case 'custom-models':
      case 'custom-voices': {
        const c=draft(), set=api.customSetList().find(p=>p.current)?.id;
        const current=()=>!v.disposed && engine==='custom' && draft()===c && api.customSetList().find(p=>p.current)?.id===set;
        const models=el.dataset.action==='custom-models';
        openCustomCatalog(ctx,c,models?'model':'voice',current,models?id=>{c.params.cloudModel=id;changed();render();}:null,c.params.cloudModel);
        break;
      }
      case 'custom-detect': await v.busy(el, async () => { el.textContent = '正在看…'; try { await customDetect(v.root.querySelector('[data-field=custom-base]')?.value); } finally { el.textContent = '自動識別'; } }); break;
      case 'custom-try': customAddress = el.dataset.address; await v.busy(el, () => customDetect(el.dataset.address)); break;
      case 'custom-service': {
        ++detectionEpoch;
        const t = CUSTOM_TEMPLATES.find(x => x.id === el.dataset.template);
        if (!t) break;
        const typed = cleanAddress(v.root.querySelector('[data-field=custom-base]')?.value);
        // An address of its own stays, a default fills in; one that has a fixed address does not care.
        const known=typed.base && officialSpeechService(typed.base);
        const base = t.fixed || (known && t.origin ? t.origin : typed.base) || t.origin || (t.port ? `http://127.0.0.1:${t.port}` : '');
        customNote = t.note; customFound = null; customAddress = base || null;
        if (t.detect) { await v.busy(el, () => customDetect(base)); if (customFound) { customNote = t.note; render(); } break; }
        if (!base) { render(); ctx.notify('先填服務的地址，比如 ' + t.example, {error: true}); break; }
        keepCustom(t.fill(base), t.voices || []);
        render();
        ctx.notify('介面填好了');
        await findVoices();
        break;
      }
      case 'custom-test': {
        const out = () => v.root.querySelector('[data-custom-test]');
        await v.busy(el, async () => {
          if (out()) out().textContent = '正在請求……';
          try {
            const r = await api.customTest(draft());
            if (out()) out().textContent = `✓ 介面通了，${r.voice ? `用音色「${r.voice}」` : ''}唸了一句（${Math.round(r.bytes / 1024)} KB）。記得儲存配置。`;
          } catch (error) {
            // Could not be asked: why, from the service itself.
            const lost = /連不上|無法連線/.test(error.message) && draft().params.url ? await api.customReach(draft().params.url).catch(() => null) : null;
            if (lost && !lost.ok && lost.base) { customFound = lost; render(); if (out()) out().textContent = ''; return; }
            const hint = customHint(error.message);
            if (out()) out().textContent = '✗ ' + error.message + (hint ? '\n' + hint : '');
          }
        });
        break;
      }
      case 'read-voices': {
        const current = engine;
        await v.busy(el, async () => {
          try { const r = await api.voices(current, draft()); if (current === engine) ctx.notify(`✓ 連上了：${r.note} · ${r.voices.length} 個`); }
          catch (error) { if (current === engine) ctx.notify('✗ ' + error.message, {error: true}); }
        });
        break;
      }
      case 'add-row': {
        if (engine === 'custom' && el.dataset.paramKey === 'voices') { openCustomVoiceEditor(''); break; }
        const f = api.engineSchema(engine, draft()).groups.flatMap(g => g.fields).find(x => x.key === el.dataset.paramKey);
        if (draft().params[f.key].length < f.max) draft().params[f.key].push(Object.fromEntries(f.columns.map(c => [c.key, c.value ?? (c.type === 'boolean' ? false : c.type === 'number' ? c.min ?? 0 : '')])));
        changed();
        render();
        break;
      }
      case 'remove-row': draft().params[el.dataset.paramKey].splice(Number(el.dataset.index), 1); changed(); render(); break;
      case 'request-preview': {
        const state = api.getState(), r = state.routes.find(r => r.engine === engine) || {name: '預覽角色', voice: 'voice-id', engine, language: state.general.defaultLanguage};
        const request = api.previewRequest(engine, draft(), {...r, model: ''}, {role: r.name, emotion: 'calm', text: '雨還沒停，再坐一會兒吧。', translation: '雨還沒停，再坐一會兒吧。'});
        ctx.dialog('請求預覽', `<pre class="code-preview">${esc(JSON.stringify(request, null, 2))}</pre>`);
        break;
      }
      case 'references': await manageReferences(); break;
    }
  }

  async function manageReferences() {
    const d = ctx.dialog('參考音訊', '<p class="hint">正在讀取…</p>');
    const refresh = async () => {
      const rows = await api.listReferences();
      if (!d.live) return;
      d.body.innerHTML = rows.length
        ? '<div class="group">' + rows.map(r => `<div class="list-row"><span><strong>${esc(r.name)}</strong><small>${Math.round(r.size / 1024)} KB</small></span><button class="text-button" data-delete-reference="${esc(r.id)}">刪除</button></div>`).join('') + '</div>'
        : '<p class="hint">還沒有儲存參考音訊。</p>';
    };
    d.body.addEventListener('click', async e => {
      const el = e.target.closest('[data-delete-reference]');
      if (!el) return;
      el.disabled = true;
      try {
        await api.deleteReference(el.dataset.deleteReference);
        for (const c of drafts.values()) if (c.params.references) c.params.references = c.params.references.filter(r => r.audio !== el.dataset.deleteReference);
        await refresh();
      } catch (error) { ctx.notify(error.message); }
      finally { if (el.isConnected) el.disabled = false; }
    });
    await refresh();
  }

  const baseDispose = v.dispose;
  v.dispose = () => { customVoiceSwipe?.dispose(); customVoiceSwipe = null; baseDispose(); };
  render();
  v.onBalance = event => {
    if (!event.stale || !PRICED.includes(event.engine)) return;
    if (engine === event.engine || (engine === null && (balances.has(event.engine) || event.engine === 'fish' && api.fishSubscriptionStatus?.().connected))) loadBalance(event.engine, true);
    else { balances.delete(event.engine); if (event.engine === 'fish') clearFishCredits(); }
  };
  return v;
}
