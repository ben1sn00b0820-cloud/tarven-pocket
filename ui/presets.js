import {worldText} from '../core/world.js';
import {createView, esc, btn, field, input, select, textArea, toggle, heading, help, groupTitle, plate, menu} from './common.js';
import {icon, glyph} from './icons.js';
import {APPS} from './apps.js';
import {MARK_CHOICES} from '../core/voice-fx.js';
import {CONTRACT_PROMPT, READING_PROMPT, DEFAULT_PROMPT, DEFAULT_FORMAT, FREE_FORMAT, builtinVoiceFormat, isFreeFormat, FREE_PROMPT, FREE_CONTRACT_PROMPT} from '../core/protocol.js';
import {saveFile} from '../download.js';
import {promptRulesSheet} from './prompt-rules.js';
// The voice preset's rule entries that can go back to what ships.
const RULE_DEFAULTS = {contract: CONTRACT_PROMPT, reading: READING_PROMPT};

const positions = [['in_chat', '聊天內'], ['before_prompt', '主提示詞之前'], ['in_prompt', '主提示詞之後']];
const roles = [['system', '系統'], ['user', '使用者'], ['assistant', '助手']];
// Preset kinds: chat (phone replies, 朋友圈, and bringing chats into the story), drawing
// (<img> tags in the chat text). A chat rule says where it is used: 私聊, 群聊, 朋友圈.
const KINDS = [['chat', '聊天', 'chat'], ['draw', '繪圖', 'draw']];
const USES = [['dm', '私聊'], ['group', '群聊'], ['moments', '朋友圈'], ['call', '電話'], ['forum', worldText('論道臺')], ['peek', '查手機'], ['story', '正文']];
// Drawing rules: which engines an entry is sent with (none ticked or all ticked: every engine).
const ENGINE_USES = [['nai', 'NovelAI'], ['gpt', 'GPT 生圖'], ['comfy', 'ComfyUI']];
// One preset as a file (匯出 / 匯入): to keep, to share, or to hand to an AI to rewrite and bring back.
export const PRESET_FILE = 'st-iphonie-preset';
/**
 * A preset file read back: {kind, preset} (no id: it is saved as a new preset). A bare preset (an AI may hand back
 * just that) counts as the kind being shown. Entries are checked here; the rest is checked when it is saved.
 */
export function readPresetFile(text, shownKind) {
  let data; try { data = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { throw Error('這個檔案不是預設（不是有效的 JSON）'); }
  const wrapped = data?.format === PRESET_FILE, preset = wrapped ? data.preset : data, kind = wrapped ? data.kind : shownKind;
  if (!KINDS.some(k => k[0] === kind)) throw Error('認不出這是哪一類預設');
  if (!preset || typeof preset !== 'object' || Array.isArray(preset) || !Array.isArray(preset.entries)) throw Error('檔案裡沒有預設的條目');
  const ids = new Set(), entries = preset.entries.filter(e => e && typeof e === 'object' && typeof e.text === 'string').map(e => {
    let id = typeof e.id === 'string' && /^[\w-]{1,64}$/.test(e.id) && !ids.has(e.id) ? e.id : crypto.randomUUID();
    ids.add(id);
    return {...e, id, title: String(e.title ?? '').slice(0, 80), enabled: e.enabled !== false};
  });
  if (!entries.length) throw Error('檔案裡沒有預設的條目');
  const {id, ...rest} = preset;
  return {kind, preset: {...rest, name: String(rest.name || '').trim().slice(0, 60) || '匯入的預設', entries}};
}

export function presetsApp(ctx) {
  const {api} = ctx, v = createView(ctx, 'presets'), drafts = new Map();
  v.on('click', '[data-action=system-rules]', () => promptRulesSheet(ctx));
  let current = null, currentKind = 'chat', kind = 'chat';
  // Drafts changed since they were opened or saved: their bar says 未儲存, also after the page is drawn again.
  const dirty = new Set(), draftKey = () => currentKind + ':' + (current?.id || 'new');
  const mark = () => { dirty.add(draftKey()); const el = v.root.querySelector('[data-save-state]'); if (el) el.textContent = '未儲存'; };
  /** A fresh copy of the shipped preset of a kind: new entry ids, no preset id. */
  const shipped = k => {
    const base = structuredClone(k === 'chat' ? api.defaultChatPreset : k === 'draw' ? api.defaultDrawPreset : api.defaultVoicePreset);
    // The voice preset's built-in entries keep their ids (the rules and 心聲和電話 are known by them); others get new ones.
    base.entries = base.entries.map(e => ({...e, id: e.id && (k !== 'tts' || ['dialogue', 'reading', 'contract', 'effects'].includes(e.id)) ? e.id : crypto.randomUUID()}));
    return base;
  };
  const tile = app => { const [t1, t2, tac] = APPS[app].colors; return `<span class="mini-tile" style="--t1:${t1};--t2:${t2};--tac:${tac}">${glyph(app)}</span>`; };
  // Operations differ only in which backend list they touch.
  const ops = k => k === 'draw'
    ? {list: () => api.getState().draw.presets, active: () => api.getState().draw.activePreset, save: p => api.saveDrawPreset(p), remove: id => api.deleteDrawPreset(id), use: id => api.saveDraw({activePreset: id}), preview: p => api.previewDrawPrompt(p), validate: () => ''}
    : {list: () => api.getState().chat.presets, active: () => api.getState().chat.activePreset, save: p => api.saveChatPreset(p), remove: id => api.deleteChatPreset(id), use: id => api.selectChatPreset(id), preview: p => api.previewChatPrompt(p), validate: p => api.validateChatPreset(p)};


  function injection(i, index = 'preset') {
    const attrs = `data-injection-owner="${index}"`;
    const inChat = i.position === 'in_chat';
    return field('插入位置', select('position', i.position, positions, attrs))
      + field('深度', input('depth', i.depth, 'number', `${attrs} min="0" max="10000" step="1" ${inChat ? '' : 'disabled'}`))
      + field('身份', select('role', i.role, roles, `${attrs} ${inChat ? '' : 'disabled'}`));
  }

  function renderList() {
    const [, label, app] = KINDS.find(k => k[0] === kind);
    const tabs = `<div class="segmented">${KINDS.map(([k, l]) => `<button data-action="kind" data-kind="${k}" aria-pressed="${k === kind}">${l}</button>`).join('')}</div>`;
    let body;
    {
      const o = ops(kind), active = o.active();
      const draw = api.getState().draw;
      body = (kind === 'draw' && !draw.enabled ? '<p class="hint">正文出圖沒有開啟，在「設定 → 正文 → 正文出圖」裡開啟後，使用中的繪圖預設才會加進聊天請求。</p>' : '')
        + o.list().map(p => `<button class="preset-card" data-action="edit-preset" data-kind="${kind}" data-id="${esc(p.id)}"${p.id === active ? ' data-active' : ''}>${tile(app)}<span><strong>${esc(p.name || '未命名預設')}</strong><small>${kind === 'chat' ? `讀正文 ${p.context} 條 · 聊天記錄 ${p.history} 條` : `每條回覆 ${p.count} 張 · ${p.entries.length} 條規則`}</small></span>${p.id === active ? plate('使用中') : icon('next')}</button>`).join('')
        + `<div class="actions">${btn('restore-default', icon('refresh') + '加回預設預設', 'text-button')}${help(kind === 'draw'
          ? '繪圖預設是給正文模型看的出圖規則：什麼時候出圖、標籤怎麼寫。畫師串和固定 tag 在繪圖 App 的“畫風”裡。'
          : '聊天預設決定手機裡的聯絡人怎麼回訊息、朋友圈怎麼發、能看到多少劇情，以及“帶進劇情”時怎麼寫進下一次正文。每條規則可以選用在私聊、群聊還是朋友圈。手機聊天和朋友圈單獨生成，不會寫進正文。')}</div>`;
    }
    v.draw(heading('規則集', btn('add-menu', icon('add'), 'round-button', `aria-label="新增${label}預設"`), 'Preset · 2 類') + tabs + `<button class="list-row" data-action="system-rules">${icon('sliders')}<span><strong>系統提示詞</strong><small>輸出格式、附加規則與請求模板</small></span>${icon('next')}</button>` + body);
  }

  /** What the phone reads of the 世界書, in a few words: left out, and books it alone reads (0.9.37). */
  const loreLine = p => {
    const books = (p.loreSkipBooks || []).length, entries = (p.loreSkipEntries || []).length, extra = (p.loreExtraBooks || []).length;
    return [books || entries ? `不讀 ${books} 本、${entries} 條` : '', extra ? `只給手機 ${extra} 本` : ''].filter(Boolean).join(' · ') || '按觸發條件讀取';
  };
  /** The 世界書 line: how much is left out (picked in a sheet), and the tags cleaned away (status bars). */
  function loreFields(p) {
    return `${p.storyMode === 'exact' ? '<p class="hint" data-keep-hint>正文選了「照正文原樣」：正文觸發的世界書已經在那一份裡，這裡只另讀「只給手機」的書，不會重複。</p>' : ''}<div class="setting-row"><span class="row-text"><strong>手機讀哪些世界書</strong><small>${esc(loreLine(p))}</small></span>${btn('lore-pick', '選擇', 'chip-button')}</div>
      `;
  }
  /** A sheet listing the books turned on now and their entries: switch one off and the phone leaves it out. */
  async function pickLore() {
    const d = ctx.dialog('手機讀哪些世界書', '<p class="hint">正在讀取世界書……</p>');
    let books = [];
    const read = async () => { books = await api.loreBooks?.({extra: current.loreExtraBooks || []}) || []; };
    try { await read(); } catch (error) { d.body.innerHTML = `<p class="hint error-copy">${esc(error.message)}</p>`; return; }
    if (!d.live) return;
    const skipBooks = new Set(current.loreSkipBooks || []), skipEntries = new Set(current.loreSkipEntries || []);
    let query = '';
    const hit = (...texts) => !query || texts.some(t => String(t || '').toLowerCase().includes(query));
    const paint = () => {
      const keep = d.body.querySelector('[data-lore-list]')?.scrollTop || 0;
      const rows = books.map(b => {
        const off = skipBooks.has(b.name), shown = b.entries.filter(e => hit(e.title, e.keys.join(' '), e.preview, b.name));
        if (query && !shown.length && !hit(b.name)) return '';
        const left = b.entries.filter(e => skipEntries.has(e.id)).length;
        return `<details class="lore-book${off ? ' off' : ''}" ${query ? 'open' : ''}><summary><span class="row-text"><strong>${esc(b.name)}</strong><small>${esc(b.from.join(' · '))} · ${b.entries.length} 條${left ? `，不讀 ${left} 條` : ''}</small></span>
            <input class="switch" type="checkbox" data-lore-book="${esc(b.name)}" ${off ? '' : 'checked'} aria-label="讀「${esc(b.name)}」"></summary>
          <div>${shown.map(e => `<label class="lore-entry${skipEntries.has(e.id) ? ' off' : ''}"><span class="row-text"><strong>${esc(e.title)}</strong><small>${e.constant ? '常駐' : e.keys.length ? '關鍵詞：' + esc(e.keys.join('、')) : '沒有關鍵詞'}${e.preview ? ' · ' + esc(e.preview) : ''}</small></span>
            <input class="switch" type="checkbox" data-lore-entry="${esc(e.id)}" ${skipEntries.has(e.id) ? '' : 'checked'} ${off ? 'disabled' : ''} aria-label="讀「${esc(e.title)}」"></label>`).join('') || '<p class="hint">這本書沒有啟用的條目。</p>'}</div></details>`;
      }).join('');
      d.body.querySelector('[data-lore-list]').innerHTML = rows || `<p class="hint">${query ? '沒有搜到。' : '現在沒有開著的世界書。'}</p>`;
      d.body.querySelector('[data-lore-list]').scrollTop = keep;
      const extra = current.loreExtraBooks || [];
      d.body.querySelector('[data-lore-extra-line]').textContent = extra.length ? extra.join('、') : '酒館裡沒開的書，掛上就只有手機讀，正文讀不到';
    };
    d.body.innerHTML = `<div class="setting-row lore-extra"><span class="row-text"><strong>再掛幾本只給手機讀的</strong><small data-lore-extra-line></small></span>${btn('lore-extra', '掛書', 'chip-button')}</div>
      <div class="lore-tools"><div class="vibe-search">${icon('search')}<input type="search" data-lore-search placeholder="搜尋書名、條目標題、關鍵詞" aria-label="搜尋世界書"></div>${btn('lore-try', '試一句', 'chip-button')}</div>
      <p class="hint" style="padding:6px 2px">列出的是現在開著的世界書（全域性、角色卡、聊天、人設繫結的）和裡面啟用的條目。勾選表示允許讀取，仍按常駐、關鍵詞、掃描深度和預算觸發；不會強制全文載入。關掉的手機就不讀，正文照常用。改完點「儲存預設」才生效。</p>
      <div class="lore-list" data-lore-list></div>`;
    paint();
    d.body.addEventListener('input', e => { if (e.target.matches('[data-lore-search]')) { query = e.target.value.trim().toLowerCase(); paint(); } });
    d.body.addEventListener('change', e => {
      const el = e.target;
      if (el.dataset.loreBook !== undefined) { if (el.checked) skipBooks.delete(el.dataset.loreBook); else skipBooks.add(el.dataset.loreBook); }
      else if (el.dataset.loreEntry !== undefined) { if (el.checked) skipEntries.delete(el.dataset.loreEntry); else skipEntries.add(el.dataset.loreEntry); }
      else return;
      current.loreSkipBooks = [...skipBooks]; current.loreSkipEntries = [...skipEntries]; mark();
      const open = [...d.body.querySelectorAll('details.lore-book')].map(x => x.open);
      paint();
      d.body.querySelectorAll('details.lore-book').forEach((x, i) => { if (open[i]) x.open = true; });
    });
    // A click on the switch inside a summary must not also open or close the book.
    d.body.addEventListener('click', e => { if (e.target.matches('summary .switch')) e.stopPropagation(); }, true);
    d.body.addEventListener('click', e => { if (e.target.closest('[data-action=lore-extra]')) { e.preventDefault(); pickExtraLore(async () => { try { await read(); } catch { /* the list as it was */ } if (d.live) paint(); }); } });
    d.body.addEventListener('click', e => { if (e.target.closest('[data-action=lore-try]')) { e.preventDefault(); tryLore(); } });
    d.onClose(() => render());
  }
  /**
   * 試一句 (0.9.38): a chat's latest lines (and a line more) scanned as its next reply would be, with what this preset
   * leaves out even before it is saved: the entries that come in, the ones too many for 世界書最多, and why each other
   * one does not (those whose keywords are not there at all, folded away).
   */
  async function tryLore() {
    const d = ctx.dialog('試一句', '<p class="hint">正在讀取聊天……</p>', {over: true});
    let threads = [];
    try { threads = [...await api.listThreads?.() || []].sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0)); } catch { /* a line alone */ }
    if (!d.live) return;
    const nameOf = t => t.name || (t.members || []).join('、') || '聊天';
    d.body.innerHTML = `<div class="lore-try">
      <div class="field"><span>哪個聊天</span><span class="select"><select data-try-chat aria-label="哪個聊天">${threads.map(t => `<option value="${esc(t.id)}">${esc(nameOf(t))}</option>`).join('')}<option value="">不用聊天，只試這一句</option></select></span></div>
      <div class="field"><span>再說一句</span><textarea data-try-text rows="2" maxlength="2000" placeholder="可以不寫" aria-label="再說一句"></textarea></div>
      ${btn('lore-try-run', '試一試', 'primary')}
      <div data-try-out></div></div>`;
    const out = d.body.querySelector('[data-try-out]');
    const rows = (list, note) => list.map(x => `<div class="lore-entry"><span class="row-text"><strong>${esc(x.title)}</strong><small>${esc([x.book, note(x)].filter(Boolean).join(' · '))}</small></span></div>`).join('');
    const run = async () => {
      const threadId = d.body.querySelector('[data-try-chat]').value, text = d.body.querySelector('[data-try-text]').value.trim();
      if (!threadId && !text) { out.innerHTML = '<p class="hint">寫一句話，或者選一個聊天。</p>'; return; }
      out.innerHTML = '<p class="hint">正在掃……</p>';
      try {
        const r = await api.loreTry({threadId, text, preset: {loreSkipBooks: current.loreSkipBooks, loreSkipEntries: current.loreSkipEntries, loreExtraBooks: current.loreExtraBooks, cleanTags: current.cleanTags, loreMax: current.loreMax, history: current.history}});
        if (!d.live) return;
        const quiet = r.others.filter(o => o.why.startsWith('這段話裡沒有')), missed = r.others.filter(o => !quiet.includes(o));
        out.innerHTML = `<p class="hint">掃的是最近 ${r.depth} 段 · 酒館的世界書預算 ${Number(r.budget.tokens).toLocaleString()} token</p>`
          + groupTitle(`帶上 ${r.kept.length} 條 · ${r.kept.reduce((n, x) => n + x.chars, 0).toLocaleString()} 字`) + (rows(r.kept, x => `${x.why} · ${x.chars} 字`) || '<p class="hint">一條也沒有。</p>')
          + (r.over.length ? groupTitle(`放不下 ${r.over.length} 條`) + `<p class="hint">${esc(r.over[0].why)}</p>` + rows(r.over, x => `${x.chars} 字`) : '')
          + (missed.length ? groupTitle(`沒帶上 ${missed.length} 條`) + rows(missed, x => x.why) : '')
          + (quiet.length ? `<details class="lore-quiet"><summary>另外 ${quiet.length} 條：這段話裡沒有它們的關鍵詞</summary>${rows(quiet, x => x.why)}</details>` : '');
      } catch (error) { if (d.live) out.innerHTML = `<p class="hint error-copy">${esc(error.message)}</p>`; }
    };
    d.body.addEventListener('click', e => { if (e.target.closest('[data-action=lore-try-run]')) { e.preventDefault(); run(); } });
  }
  /** 只給手機讀的書 (0.9.37): any book of the tavern's; one the tavern has on is read anyway, so it is shown as such. */
  async function pickExtraLore(done) {
    const d = ctx.dialog('只給手機讀的書', '<p class="hint">正在讀取世界書……</p>', {over: true});
    let names = [], on = new Set();
    try {
      names = await api.loreNames?.() || [];
      on = new Set((await api.loreBooks?.() || []).map(b => b.name));
    } catch (error) { d.body.innerHTML = `<p class="hint error-copy">${esc(error.message)}</p>`; return; }
    if (!d.live) return;
    const picked = new Set(current.loreExtraBooks || []);
    let query = '';
    const paint = () => {
      const shown = names.filter(n => !query || n.toLowerCase().includes(query));
      d.body.querySelector('[data-extra-list]').innerHTML = shown.map(n => `<label class="lore-entry${on.has(n) ? ' off' : ''}"><span class="row-text"><strong>${esc(n)}</strong><small>${on.has(n) ? '酒館裡開著，手機已經在讀' : picked.has(n) ? '只給手機讀' : '沒開'}</small></span>
        <input class="switch" type="checkbox" data-extra-book="${esc(n)}" ${picked.has(n) || on.has(n) ? 'checked' : ''} ${on.has(n) ? 'disabled' : ''} aria-label="只給手機讀「${esc(n)}」"></label>`).join('')
        || `<p class="hint">${query ? '沒有搜到。' : '酒館裡還沒有世界書。'}</p>`;
    };
    d.body.innerHTML = `<div class="vibe-search">${icon('search')}<input type="search" data-extra-search placeholder="搜尋書名" aria-label="搜尋世界書"></div>
      <p class="hint" style="padding:6px 2px">掛上的書只給手機讀，正文讀不到；手機讀它們也按常駐和關鍵詞觸發，和酒館的規則一樣。改完點「儲存預設」。</p>
      <div class="lore-list" data-extra-list></div>`;
    paint();
    d.body.addEventListener('input', e => { if (e.target.matches('[data-extra-search]')) { query = e.target.value.trim().toLowerCase(); paint(); } });
    d.body.addEventListener('change', e => {
      const name = e.target.dataset.extraBook;
      if (name === undefined) return;
      if (e.target.checked) picked.add(name); else picked.delete(name);
      current.loreExtraBooks = names.filter(n => picked.has(n)).concat([...picked].filter(n => !names.includes(n)));
      mark(); paint();
    });
    d.onClose(() => done());
  }
  /** 記憶 of the phone chats (core/memory.js): the switch and how it is written up and searched. */
  // (0.9.44) The editor's reading part is four folds, one per thing read: 正文 (recent replies and other plugins' story
  // memory), 世界書, 手機聊天 (the chat history and its own memory), and 帶進正文 (how chat goes the other way).
  function memoryFields(p) {
    const m = p.memory || {}, on = m.enabled !== false;
    const num = (key, label, value, min, max, note) => field(label, input('memory.' + key, value, 'number', `min="${min}" max="${max}" step="1"`), note);
    return `${toggle('memory.enabled', '記住更早的聊天', on, '聊得久了，「讀取聊天記錄」之外的訊息模型就看不到了。開啟後，更早的訊息會自動整理成摘要，摘要多了再合成階段總結、長期總覽（每整理一次呼叫一次文字模型）；回訊息、打電話、查手機和朋友圈都會帶上。每段聊天的記憶在聊天右上角「⋯ → 記憶」裡看和改。')}
      ${on ? num('batch', '每次整理多少條', m.batch ?? 40, 10, 200, '「讀取聊天記錄」那麼多條之外的訊息，攢夠這麼多條整理成一段聊天摘要。')
        + num('stage', '幾段摘要合成一份階段總結', m.stage ?? 5, 2, 20, '')
        + num('epic', '幾份總結再合成長期總覽', m.epic ?? 4, 2, 20, '長期總覽也會繼續往上合，記憶再長也不會越帶越多。')
        + num('recall', '每次想起幾段舊聊天', m.recall ?? 3, 0, 10, '按最近幾句話，從更早的原話裡找出最相關的幾段一起帶上（0 不找）。預設在本地找，不花錢；在「引擎 → 向量模型」裡填了 Embedding 介面後按意思找，更準。') : ''}`;
  }
  /**
   * 劇情記憶來源: other plugins' story memory (劇情剪輯臺, the tavern's 總結, or any that puts it into the tavern's
   * extension prompts) read into the phone's requests as 更早的劇情. The ones there now are listed to pick from.
   */
  function storyFields(m) {
    const keys = m.storyKeys || [], list = storyList;
    const rows = list ? (list.length ? list.map(x => `<details class="story-source-detail"><summary class="story-source"><span><b>${esc(x.name || x.key)}</b><small>${x.chars || 0} 字 · 點開看全文</small></span><input type="checkbox" class="switch" data-story-key="${esc(x.key)}" aria-label="讀 ${esc(x.name || x.key)}" ${keys.includes(x.key) ? 'checked' : ''}></summary><div class="story-source-meta">${esc(x.key)} · ${x.position === 1 ? '聊天內第 ' + (x.depth ?? 0) + ' 層' : x.position === 0 ? '主提示詞後' : x.position === 2 ? '主提示詞前' : '位置 ' + (x.position ?? '未提供')} · ${['系統', '使用者', '助手'][x.role] || '系統'}</div><pre class="story-source-full">${esc(x.text || x.preview || '現在是空的')}</pre></details>`).join('')
      : '<p class="hint">酒館現在沒有注入任何擴充套件提示詞。記憶外掛一般在聊過幾輪、或者生成過一次後才會有內容。</p>') : '';
    return `<div class="story-field"><span>劇情記憶來源${help('手機按所選模式讀取正文。裝了記憶外掛（劇情剪輯臺、酒館自帶的總結，或者別的把整理好的劇情注入給模型的外掛）的話，勾上它注入的那一項，聊天、電話、查手機、朋友圈和論壇就會多帶一段「更早的劇情」，記得很久以前的事。\n\n點「讀取」列出酒館現在注入的內容，看開頭就知道是哪個外掛的。劇情剪輯臺和酒館總結預設就勾著。把記憶寫進世界書的外掛不用勾，小手機本來就讀世界書。')}</span>
      <small class="hint" style="margin:0">${keys.length ? '在讀：' + keys.map(k => esc(storyName(k))).join('、') : '沒有在讀'}</small>
      ${api.storySources ? `<div class="actions" style="margin:6px 0 0">${btn('story-sources', icon('refresh') + (list ? '重新讀取' : '讀取當前注入的內容'), 'secondary')}</div>` : ''}
      ${list ? `<div class="story-sources">${rows}</div>` : ''}</div>`;
  }
  /** How this preset's story writes 心聲 and 電話 besides the emotion word: the marks wrapped around them. */
  function marksFields(p) {
    const m = p.marks || {inner: [], phone: []};
    const row = (kind, label, info) => {
      const mine = m[kind] || [], own = mine.filter(x => !MARK_CHOICES.includes(x));
      return `<div class="field"><span>${label}${help(info)}</span><div class="use-row">${MARK_CHOICES.map(c => `<label class="use-chip"><input type="checkbox" data-mark="${kind}" data-pair="${esc(c)}" ${mine.includes(c) ? 'checked' : ''}><span>${esc(c)}</span></label>`).join('')}</div><input type="text" data-mark-own="${kind}" aria-label="${label}：其他寫法" value="${esc(own.join(' '))}" placeholder="其他寫法，如 《…》"></div>`;
    };
    return row('inner', '心聲怎麼認', '臺詞的情緒欄位寫了「心聲·」的，一直會當心聲念（帶回響）。\n\n有的正文預設有自己的心聲寫法，比如用 *星號* 或 `反引號` 包住心聲：勾上對應的寫法，包在裡面的臺詞也當心聲念；列表裡沒有的，在下面的框裡寫開頭和結尾，中間用 … 隔開。\n\n很多預設用 *星號* 寫動作，那樣就別勾星號。正文預設根本不寫心聲的話，可以停用下面的「心聲和電話」條目。')
      + row('phone', '電話怎麼認', '情緒欄位寫了「電話·」的，會念成電話聽筒裡的聲音。正文預設用別的符號標電話裡的話（比如【…】）的話，在這裡勾上它。');
  }
  const storyName = key => storyList?.find(x => x.key === key)?.name || ({bakemono_memory: '劇情剪輯臺', '1_memory': '酒館總結'})[key] || key;
  let storyList = null;
  // The editor keeps to what is changed most (name, format, the rules); the rest folds away, each rule is one row that
  // opens in a sheet, and what is rare (傳送預覽, 恢復成預設內容, 刪除預設) sits in the 「⋯」 of the title.
  const ruleHelp = (e, draw, chat) => draw ? '可以用 {{出圖格式}}、{{出圖數量}}、{{角色列表}}。外掛會在最後自動加上格式和張數的硬性要求。'
    : chat ? '可以用 {{使用者}}、{{物件}}；寫語音訊息規則時用 {{語音格式}}（手機固定用預設的臺詞格式，不跟配音預設走）、{{可發語音}}。用在朋友圈的規則只能用 {{使用者}}。外掛會在最後自動加上輸出格式的硬性要求。'
    : e.id === 'reading' ? '{{朗讀規則}} 會換成這段劇情裡每個說話者按自己的引擎和模型該怎麼寫（情緒、語氣標籤）。可以在前後加字；不想要就停用這一條。'
    : e.id === 'contract' ? '{{格式}} 換成上面的臺詞格式；{{錯誤示例}} {{正確示例}} 會按臺詞格式自動寫出例子，改了格式也不會對不上。可以隨便改，改亂了點「恢復這一條」。'
    : '啟用規則的合計文字需包含 {{格式}} 和 {{語言}}。';
  /** The small line under a rule's row: where it goes, or how it starts. */
  function ruleNote(e, draw, chat) {
    if (chat) { const used = USES.filter(([u]) => (e.use || []).includes(u)).map(([, l]) => l); return used.length ? used.join(' · ') : '哪裡都沒用'; }
    if (draw) return e.engines?.length ? '只給 ' + ENGINE_USES.filter(([k]) => e.engines.includes(k)).map(([, l]) => l).join('、') : '三個引擎都用';
    const text = String(e.text || '').replace(/\s+/g, ' ').trim();
    return (e.injection ? '單獨插入位置 · ' : '') + (text ? text.slice(0, 40) : '還是空的');
  }
  const fold = (group, title, note, body, info = '') => `<details data-group="${group}"><summary>${esc(title)}${info ? ' ' + help(info) : ''}${note ? `<small class="fold-note">${esc(note)}</small>` : ''}</summary><div class="fold-body">${body}</div></details>`;

  const storyModes = [['tavern', '跟著酒館', '隱藏的樓不讀，其餘從新往舊讀到字數上限'], ['exact', '照正文原樣', '和正文模型看到的一樣，最費 token'], ['recent', '只讀最近幾條', '自己定條數'], ['off', '不讀', '手機不知道劇情']];
  const modeOf = p => p.storyMode || (Number(p.context) === 0 ? 'off' : 'tavern');
  const storyModeName = p => storyModes.find(x => x[0] === modeOf(p))?.[1] || '跟著酒館';
  let exactInfo = null, exactTicket = 0;
  function cleanFields(p) {
    return field('清洗標籤', input('cleanTags', Array.isArray(p.cleanTags) ? p.cleanTags.join(', ') : p.cleanTags || '', 'text', 'placeholder="比如 status, 狀態列"'), '寫標籤名，逗號隔開。正文和手機回覆裡用這些標籤包住的內容會去掉，世界書條目裡的也一樣。照正文原樣時只清洗接上的新樓，已存歷史保持原樣。');
  }
  function readFields(p) {
    const mode = modeOf(p);
    const choice = `<div class="story-modes" role="radiogroup" aria-label="怎麼讀正文"><div class="field"><span>怎麼讀正文</span></div>${storyModes.map(([id, title, note]) => `<label class="story-mode"><input type="radio" name="story-mode" data-story-mode="${id}" ${mode === id ? 'checked' : ''}><span><strong>${title}</strong><small>${note}</small></span></label>`).join('')}</div>`;
    if (mode === 'off') return choice + '<p class="hint" data-keep-hint>手機不讀取正文劇情。</p>';
    if (mode === 'exact') return choice + `<p class="hint story-cost" data-keep-hint>每次聊天都會把正文那一整份發過去，可能幾萬到十幾萬 token；沒有存的時候自動改用「跟著酒館」。${help('使用最新可見角色回覆生成時儲存的聊天補全提示詞，保留歷史的原始順序，再接上新樓。正文預設中能認出的寫作要求預設去掉；未認出的內容保留。文本補全不支援。')}</p>${groupTitle('正文預設')}<button class="list-row" data-action="story-entries"><span><strong>正文預設的條目</strong><small>只列認得出的條目 · 預設全關</small></span>${icon('next')}</button><p class="hint" data-exact-status data-keep-hint>${esc(exactStatus())}</p>${groupTitle('新樓層')}${cleanFields(p)}`;
    return choice + groupTitle('讀取範圍') + (mode === 'recent' ? field('最近幾條', input('context', p.context || 6, 'number', 'min="1" max="100" step="1"')) : '')
      + field('每條最多（字）', input('storyEach', p.storyEach ?? 4000, 'number', 'min="0" step="500"'), '超長正文取前面這些字；0 不限制。')
      + field('一共最多（字）', input('storyTotal', p.storyTotal ?? 20000, 'number', 'min="0" step="1000"'), '從新往舊讀到上限；0 不限制。')
      + groupTitle('內容處理') + cleanFields(p) + groupTitle('更早的劇情') + storyFields(p.memory || {}) + '<p class="hint" data-keep-hint>酒館正則（僅提示詞）會自動照樣套用。</p>';
  }
  const exactStatus = () => !exactInfo ? '正在讀取已儲存的提示詞……' : exactInfo.available ? '可以用：角色回覆生成時存了提示詞' : `現在用不了：${exactInfo.reason}，會改用跟著酒館`;
  async function loadExactInfo() {
    const ticket = ++exactTicket, p = current;
    try { exactInfo = await api.storyExactInfo?.(p) || {available: false, reason: '當前酒館沒有提供已存提示詞介面', entries: []}; }
    catch { exactInfo = {available: false, reason: '已存提示詞讀取失敗', entries: []}; }
    if (ticket !== exactTicket || current !== p) return;
    const el = v.root.querySelector('[data-exact-status]'); if (el) el.textContent = exactStatus();
  }
  async function storyEntries() {
    await loadExactInfo();
    const p = current, info = exactInfo;
    const d = ctx.dialog('正文預設的條目', info.entries?.length ? `<div class="group story-sources">${info.entries.map(e => `<label class="story-source"><span><b>${esc(e.title)}</b><small>${esc(e.text.slice(0, 90))}</small></span><input type="checkbox" class="switch" data-exact-entry="${esc(e.id)}" ${p.storyEntries?.[info.presetName]?.[e.id] ? 'checked' : ''}></label>`).join('')}</div>` : `<p class="hint">${esc(info.available ? '這份提示詞裡沒有認得出的預設條目。' : exactStatus())}</p>`, {over: true});
    d.body.addEventListener('change', ev => { const id = ev.target.dataset.exactEntry; if (!id) return; p.storyEntries ||= {}; p.storyEntries[info.presetName] ||= {}; p.storyEntries[info.presetName][id] = ev.target.checked; mark(); });
  }
  v.on('change', '[data-story-mode]', el => { if (!current || !el.checked) return; current.storyMode = el.dataset.storyMode; if (current.storyMode === 'recent' && !Number(current.context)) current.context = 6; mark(); render(); if (current.storyMode === 'exact') loadExactInfo(); });
  v.root.addEventListener('click', ev => { if (ev.target.matches('[data-story-key]')) ev.stopPropagation(); }, true);
  v.on('click', '[data-action="story-entries"]', () => storyEntries());

  function renderEditor() {
    const p = current, o = ops(currentKind), draw = currentKind === 'draw', chat = currentKind === 'chat';
    const used = p.id && p.id === o.active();
    const basics = chat ? ''
      : draw ? field('每條回覆出圖數量', input('count', p.count ?? 1, 'number', `min="1" max="${api.drawCountMax}" step="1"`), '每條回覆固定出這麼多張圖。規則裡寫 {{出圖數量}} 會換成這個數字；外掛還會在規則最後加一段硬性要求，讓張數更穩定。張數越多，出圖越久。\n\n規則裡寫 {{出圖格式}} 會換成下面這段（回覆後單獨配圖時，還會多一行「位置」）；{{角色列表}} 會換成已登記的角色和他們的固定外貌。別的外掛要排除出圖內容時，請同時排除 i-img 和舊 img 出圖塊。\n\n' + api.picTagFormat)
      : field('正文顯示', select('voiceLayout', isFreeFormat(p.format)?'free':'paired', [['paired','譯文與原文配對'],['free','自由正文 · 只渲染 tts 標籤']]), '自由正文保留對白的語言和排版，英語、雙語括號都可以。標籤內仍寫角色、情緒、朗讀原文。') + field('臺詞格式', textArea('format', p.format, 'class="code short" rows="3"'), '配對模式：{譯文}、{角色}、{情緒}、{文本} 各保留一次。自由正文模式只約定標籤內的角色、情緒和文本，前面的正文不限制格式。譯文供閱讀，原語言供語音生成。其他外掛可以同時排除 i-tts 和舊 tts 標籤。\n\n這裡的格式只管正文；手機裡的語音訊息和電話固定用預設格式，不跟著改。');
    const marks = p.marks || {inner: [], phone: []}, marked = (marks.inner || []).length + (marks.phone || []).length;
    const folds = chat
      ? fold('preset-read', '正文', storyModeName(p) + (p.memory?.storyKeys?.length && !['exact', 'off'].includes(modeOf(p)) ? ` · 記憶外掛 ${p.memory.storyKeys.length} 項` : ''), readFields(p), '手機這邊知道多少劇情。')
        + fold('preset-lore', '世界書', p.lore === false ? '不帶' : loreLine(p),
          `${toggle('lore', '帶上世界書', p.lore !== false, '聊天、電話、朋友圈、論壇和查手機按觸發條件帶上酒館的世界書：和寫正文時一樣，常駐的條目，以及在名字、最近的正文和聊天裡觸發關鍵詞的條目（當前角色卡的世界書、全域性和聊天繫結的世界書都算）。人設寫在世界書裡的話要開啟。\n\n條目多的話會多佔一些上下文。')}${p.lore !== false ? loreFields(p) + field('世界書最多（字）', input('loreMax', p.loreMax ?? 30000, 'number', 'min="0" step="1000"'), '手機讀世界書時最多放這麼多字，只放整條。0 表示外掛不另外限制，只按酒館「世界書」設定裡的預算（占上下文的百分比）來。手機的每次請求（聊天、朋友圈、論壇、查手機、電話）都按這些條件讀取世界書，放得越多越費 token，也越慢。') : ''}`)
        + fold('preset-memory', '手機聊天', `最近 ${p.history} 條 · 記憶${p.memory?.enabled !== false ? '開' : '關'}`,
          `${field('讀取聊天記錄', input('history', p.history, 'number', 'min="2" max="500" step="1"'), '回訊息時帶上最近多少條手機聊天，原樣給模型看。')}${memoryFields(p)}
          ${field('每次重新整理朋友圈最多幾條', input('posts', p.posts ?? 2, 'number', 'min="1" max="5" step="1"'), '在動態裡重新整理時，由模型挑 1 到這麼多個人發動態。')}`, '手機裡聊過的話，模型能看到多少、更早的怎麼記住。')
        + fold('preset-bring', '帶進正文', '', `${field('帶進劇情的寫法', textArea('bring', p.bring, 'class="code" rows="4"'), '選中的聊天訊息會按這段文字注入下一次正文，只用一次。需要包含 {{聊天記錄}}；也可以用 {{使用者}}、{{物件}}。')}${injection(p.injection)}
          <p class="hint">挑哪些訊息、哪些聊天一直帶著，在「設定 → 正文和手機」裡，或者聊天頂上的「帶進劇情」。</p>`, '反過來：手機裡的聊天怎麼寫進正文、插在正文請求的哪裡。深度與身份僅在聊天內插入時生效。')
      : (draw ? '' : fold('preset-marks', '心聲和電話', marked ? `多認 ${marked} 種寫法` : '看情緒欄位', marksFields(p)))
        + fold('preset-injection', '預設插入設定', positions.find(x => x[0] === p.injection.position)?.[1] || '', injection(p.injection), '深度與身份僅在聊天內插入時生效；條目可以單獨覆蓋。');
    v.draw(heading(p.id ? '編輯預設' : '新預設', btn('preset-more', icon('more'), 'round-button', 'aria-label="更多"'), draw ? 'Drawing Preset' : chat ? 'Chat Preset' : 'Voice Preset')
      + `<div class="group pad">${field('名稱', input('name', p.name))}${basics}</div>${folds}
        ${groupTitle(draw ? '出圖規則' : chat ? '規則' : '提示詞條目', btn('add-entry', icon('add') + '條目', 'chip-button'))}
        <div class="group entry-list">${p.entries.map((e, i) => `<div class="setting-row entry-row${e.enabled ? '' : ' off'}"><button type="button" class="entry-open" data-action="open-entry" data-index="${i}"><span class="row-text"><strong>${esc(e.title || '未命名條目')}</strong><small>${esc(ruleNote(e, draw, chat))}</small></span></button><input class="switch" type="checkbox" data-entry-on="${i}" aria-label="啟用「${esc(e.title || '未命名條目')}」" ${e.enabled ? 'checked' : ''}></div>`).join('') || '<p class="hint">還沒有規則，點右上角「條目」加一條。</p>'}</div>
        <div class="savebar"><span class="save-state" data-save-state>${dirty.has(draftKey()) ? '未儲存' : p.id ? '已儲存' : '草稿'}</span>${p.id && !used ? btn('use-preset', '使用', 'secondary') : ''}${btn('save-preset', '儲存預設', 'primary')}</div>`);
  }
  /** One rule in a sheet: name, where it goes, the text; moving and deleting at the bottom. */
  function openEntry(i) {
    const e = current?.entries[i];
    if (!e) return;
    const draw = currentKind === 'draw', chat = currentKind === 'chat';
    const d = ctx.dialog(e.title || '未命名條目', `<div data-entry="${i}">
      ${field('名稱', input('title', e.title))}
      ${draw ? `<div class="field"><span>用在哪個引擎${help('勾了哪個，用那個引擎畫圖時才把這條規則發給模型。都勾或都不勾就是三個都用。在繪圖 App 頂上選用哪個畫。')}</span><div class="use-row">${ENGINE_USES.map(([u, l]) => `<label class="use-chip"><input type="checkbox" data-engine-use="${u}" ${!e.engines?.length || e.engines.includes(u) ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>` : ''}
      ${chat ? `<div class="field"><span>用在${help('私聊、群聊、朋友圈、電話、論壇、查手機都是各自單獨的一次請求。勾了哪幾個，這條規則就在那幾次請求裡各出現一次。勾「正文」的話，寫正文時也帶上。')}</span><div class="use-row">${USES.map(([u, l]) => `<label class="use-chip"><input type="checkbox" data-use="${u}" ${(e.use || []).includes(u) ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>` : ''}
      ${field(draw || chat ? '規則' : '提示詞', textArea('text', e.text, 'class="code" rows="10"'), ruleHelp(e, draw, chat))}
      ${!draw && !chat ? toggle('customInjection', '單獨設定插入位置', !!e.injection) + (e.injection ? injection(e.injection, i) : '') : ''}
      <div class="entry-tools">${btn('entry-up', icon('up') + '上移', 'text-button', i === 0 ? 'disabled' : '')}${btn('entry-down', icon('down') + '下移', 'text-button', i === current.entries.length - 1 ? 'disabled' : '')}${!draw && !chat && RULE_DEFAULTS[e.id] ? btn('entry-default', icon('refresh') + '恢復這一條', 'text-button') : ''}${btn('delete-entry', icon('trash') + '刪除', 'text-button danger-text')}</div></div>`);
    let next = null;
    d.onClose(() => { render(); if (next !== null) openEntry(next); });
    d.body.addEventListener('input', ev => { const el = ev.target; if (el.matches('[data-field]') && el.type !== 'checkbox' && el.tagName !== 'SELECT') update(el, false); });
    d.body.addEventListener('change', ev => {
      const el = ev.target;
      if (el.matches('[data-use]')) setUse(el);
      else if (el.matches('[data-engine-use]')) setEngines(el);
      else if (el.matches('[data-field]') && (el.type === 'checkbox' || el.tagName === 'SELECT')) { update(el, false); if (['customInjection', 'position'].includes(el.dataset.field)) { next = i; d.close(); } }
    });
    d.body.addEventListener('click', async ev => {
      const action = ev.target.closest('[data-action]')?.dataset.action;
      if (action === 'entry-up' || action === 'entry-down') {
        const to = i + (action === 'entry-up' ? -1 : 1);
        if (to < 0 || to >= current.entries.length) return;
        [current.entries[i], current.entries[to]] = [current.entries[to], current.entries[i]];
        mark(); next = to; d.close();
      } else if (action === 'entry-default') {
        current.entries[i] = {...current.entries[i], text: isFreeFormat(current.format)&&e.id==='contract'?FREE_CONTRACT_PROMPT:RULE_DEFAULTS[e.id]};
        d.body.querySelector('[data-field=text]').value = current.entries[i].text;
        mark(); ctx.notify('這一條換回默認了，記得儲存');
      } else if (action === 'delete-entry') {
        if (await ctx.confirm('刪除這條規則？', '儲存預設後生效。')) { current.entries.splice(i, 1); mark(); render(); }
      }
    });
  }

  const render = () => current ? renderEditor() : renderList();
  function edit(k, id) {
    if (!KINDS.some(([key]) => key === k)) return;
    const key = k + ':' + id;
    current = drafts.get(key) || structuredClone(ops(k).list().find(p => p.id === id));
    if (!current) return;
    currentKind = k;
    drafts.set(key, current);
    render();
    if (k === 'chat' && modeOf(current) === 'exact') loadExactInfo();
  }
  v.showKind = k => { if (!KINDS.some(([key]) => key === k)) return; current = null; kind = k; render(); };
  v.back = () => { if (!current) return false; current = null; render(); return true; };
  v.refresh = () => { if (!current) render(); };

  function update(el, redraw) {
    const key = el.dataset.field, index = el.closest('[data-entry]')?.dataset.entry;
    if(key==='voiceLayout') {
      const free=el.value==='free';current.format=builtinVoiceFormat(free?FREE_FORMAT:DEFAULT_FORMAT, api.getState().general.shortTags);
      const pairs=[[DEFAULT_PROMPT,FREE_PROMPT],[CONTRACT_PROMPT,FREE_CONTRACT_PROMPT]];
      for(const entry of current.entries)for(const [paired,open] of pairs)if(entry.text===(free?paired:open))entry.text=free?open:paired;
      mark();render();return;
    }
    if (el.dataset.injectionOwner !== undefined) {
      const owner = el.dataset.injectionOwner === 'preset' ? current : current.entries[Number(el.dataset.injectionOwner)];
      owner.injection[key] = key === 'depth' ? Number(el.value) : el.value;
    } else if (index !== undefined) {
      const entry = current.entries[Number(index)];
      if (key === 'customInjection') { if (el.checked) entry.injection = structuredClone(current.injection); else delete entry.injection; }
      else entry[key] = el.type === 'checkbox' ? el.checked : el.value;
    } else if (key.startsWith('memory.')) { current.memory = {...current.memory}; current.memory[key.slice(7)] = el.type === 'checkbox' ? el.checked : Number(el.value); }
    else current[key] = el.type === 'checkbox' ? el.checked : el.value;
    mark();
    if (redraw) render();
  }
  v.on('input', '[data-field]', el => { if (current && el.type !== 'checkbox' && el.tagName !== 'SELECT') update(el, false); });
  function setEngines(el) {
    const entry = current?.entries[Number(el.closest('[data-entry]')?.dataset.entry)];
    if (!entry) return;
    const list = [...el.closest('.use-row').querySelectorAll('[data-engine-use]')].filter(x => x.checked).map(x => x.dataset.engineUse);
    if (!list.length || list.length === ENGINE_USES.length) delete entry.engines; else entry.engines = list;
    mark();
  }
  v.on('change', '[data-story-key]', el => {
    if (!current) return;
    const keys = new Set(current.memory?.storyKeys || []);
    if (el.checked) keys.add(el.dataset.storyKey); else keys.delete(el.dataset.storyKey);
    current.memory = {...current.memory, storyKeys: [...keys]};
    mark();
    const line = el.closest('.story-field')?.querySelector('small.hint');
    if (line) line.textContent = keys.size ? '在讀：' + [...keys].map(storyName).join('、') : '沒有在讀';
  });
  function setUse(el) {
    const entry = current?.entries[Number(el.closest('[data-entry]')?.dataset.entry)];
    if (!entry) return;
    entry.use = USES.map(([u]) => u).filter(u => u === el.dataset.use ? el.checked : (entry.use || []).includes(u));
    mark();
  }
  // A rule's switch on its row.
  v.on('change', '[data-entry-on]', el => {
    const entry = current?.entries[Number(el.dataset.entryOn)];
    if (!entry) return;
    entry.enabled = el.checked;
    el.closest('.entry-row')?.classList.toggle('off', !el.checked);
    mark();
  });
  v.on('change', '[data-field]', el => {
    if (current && (el.type === 'checkbox' || el.tagName === 'SELECT')) update(el, true);
  });
  /** 心聲怎麼認 / 電話怎麼認: the ticked marks and the user's own, kept on the draft. */
  function setMarks(kind) {
    if (!current) return;
    const ticked = [...v.root.querySelectorAll(`[data-mark="${kind}"]`)].filter(x => x.checked).map(x => x.dataset.pair);
    const own = (v.root.querySelector(`[data-mark-own="${kind}"]`)?.value || '').split(/[\s,，、]+/).filter(Boolean);
    current.marks = {inner: [], phone: [], ...current.marks, [kind]: [...new Set([...ticked, ...own])]};
    mark();
  }
  v.on('change', '[data-mark]', el => setMarks(el.dataset.mark));
  v.on('input', '[data-mark-own]', el => setMarks(el.dataset.markOwn));
  function save() {
    const key = draftKey();
    current = ops(currentKind).save(current);
    dirty.delete(key);
    drafts.delete(key);
    drafts.set(currentKind + ':' + current.id, current);
    render();
    v.root.querySelector('[data-save-state]').textContent = '已儲存';
    ctx.notify('預設已儲存');
  }
  v.on('click', '[data-action]', async el => {
    const index = Number(el.dataset.index);
    switch (el.dataset.action) {
      case 'kind': kind = el.dataset.kind; render(); break;
      // ＋: a new preset, or one from a file (a label holds the file input, so phones open the picker on the tap).
      case 'add-menu': {
        const label = KINDS.find(k => k[0] === kind)[1];
        const d = ctx.dialog('新增' + label + '預設', `<div class="pick-list">
          <button type="button" class="list-row" data-pick="new">${icon('add')}<span><strong>新建</strong><small>從預設內容開始改</small></span></button>
          <label class="list-row file-button">${icon('import')}<span><strong>從檔案匯入</strong><small>匯出過的預設檔案，或 AI 改好的</small></span><input type="file" accept=".json,application/json,text/plain" aria-label="選擇預設檔案"></label></div>`);
        d.body.querySelector('[data-pick=new]').addEventListener('click', () => { d.close(); newPreset(); });
        d.body.querySelector('input[type=file]').addEventListener('change', async e => {
          const file = e.target.files?.[0];
          if (!file) return;
          d.close();
          try { await importPreset(file); } catch (error) { ctx.notify(error.message, {error: true}); }
        });
        break;
      }
      case 'edit-preset': edit(el.dataset.kind || 'chat', el.dataset.id); break;
      // Adds the shipped preset again, for when it was deleted or edited beyond repair. Nothing else changes.
      case 'restore-default': {
        const names = ops(kind).list().map(p => p.name), base = shipped(kind);
        let name = base.name, n = 2;
        while (names.includes(name)) name = `${base.name}（${n++}）`;
        const saved = ops(kind).save({...base, name});
        ctx.notify(`已新增預設預設「${saved.name}」`);
        render();
        break;
      }
      case 'save-preset': save(); break;
      case 'use-preset': save(); ops(currentKind).use(current.id); render(); break;
      case 'lore-pick': await pickLore(); break;
      case 'add-entry':
        current.entries.push({id: crypto.randomUUID(), title: '新條目', enabled: true, text: '', ...(currentKind === 'chat' ? {use: ['dm', 'group']} : {})});
        mark();
        render();
        openEntry(current.entries.length - 1);
        break;
      case 'open-entry': openEntry(index); break;
      case 'preset-more': {
        const picked = await menu(ctx, current.name || '預設', [
          {key: 'preview', icon: 'eye', label: '傳送預覽', note: '看看發給模型的是什麼'},
          {key: 'reset', icon: 'refresh', label: '恢復成預設內容', note: '條目、格式和插入位置換成預設的，名字不變'},
          {key: 'export', icon: 'download', label: '匯出成檔案', note: '整份存成一個檔案，可以交給 AI 改，改好從「＋」匯入'},
          current.id && {key: 'delete', icon: 'trash', label: '刪除預設', danger: true}]);
        if (picked === 'preview') preview();
        if (picked === 'reset') await resetContent();
        if (picked === 'export') await exportPreset();
        if (picked === 'delete' && await ctx.confirm('刪除這個預設？', '角色資料和畫風會保留。')) { ops(currentKind).remove(current.id); drafts.delete(currentKind + ':' + current.id); current = null; render(); }
        break;
      }
      case 'story-sources': {
        try { storyList = api.storySources(); } catch (error) { ctx.notify(error.message, {error: true}); break; }
        render();
        break;
      }
    }
  });
  function newPreset() {
    currentKind = kind;
    current = drafts.get(kind + ':new') || {...shipped(kind), name: kind === 'chat' ? '新聊天預設' : kind === 'draw' ? '新出圖規則' : '新預設'};
    drafts.set(kind + ':new', current);
    render();
  }
  /** The preset as it is now (unsaved edits too), without its id: one file. */
  async function exportPreset() {
    const {id, ...preset} = structuredClone(current), label = KINDS.find(k => k[0] === currentKind)[1];
    const text = JSON.stringify({format: PRESET_FILE, version: 1, kind: currentKind, preset}, null, 2);
    try { ctx.notify('已匯出 ' + await saveFile(ctx.doc, new Blob([text], {type: 'application/json'}), `${label}預設 ${current.name || ''}`.trim())); }
    catch (error) { ctx.notify(error.message, {error: true}); }
  }
  /** A preset file saved as a new preset of its kind (a name already used gets a number), then opened. */
  async function importPreset(file) {
    if (file.size > 2000000) throw Error('檔案太大了，不像是一個預設');
    const {kind: k, preset} = readPresetFile(await file.text(), kind);
    const names = ops(k).list().map(p => p.name);
    let name = preset.name, n = 2;
    while (names.includes(name)) name = `${preset.name}（${n++}）`;
    const saved = ops(k).save({...shipped(k), ...preset, name});
    kind = k;
    edit(k, saved.id);
    ctx.notify(`已匯入「${saved.name}」${saved.id === ops(k).active() ? '' : '，要用它就點下面的「使用」'}`);
  }
  // Puts the shipped rules, format and insertion back into this preset; its name stays. Saving makes it stick.
  async function resetContent() {
    if (!await ctx.confirm('恢復成預設內容？', '這個預設的條目、格式和插入位置會換成預設的，名字不變。儲存之後才生效，不儲存就不會改動。')) return;
    current = {...shipped(currentKind), id: current.id, name: current.name};
    drafts.set(currentKind + ':' + (current.id || 'new'), current);
    render();
    mark();
    ctx.notify('已換成預設內容，記得儲存');
  }
  function preview() {
    const o = ops(currentKind), error = o.validate(current);
    if (error) { ctx.notify(error, {error: true}); return; }
    // The chat preset's preview holds one request per place (私聊, 群聊, 朋友圈…): shown one at a time, since all of them
    // in a row read as if every request carried every copy.
    const parts = String(o.preview(current)).split(/^━━ (.+?) ━━\n+/m), scenes = [];
    for (let k = 1; k < parts.length; k += 2) scenes.push([parts[k], parts[k + 1].trim()]);
    if (scenes.length < 2) { ctx.dialog('傳送預覽', `<pre class="code-preview">${esc(parts.join(''))}</pre>`); return; }
    const d = ctx.dialog('傳送預覽', `<div class="field"><div class="use-row">${scenes.map(([name], k) => `<label class="use-chip"><input type="radio" name="pv-scene" value="${k}" ${k ? '' : 'checked'}><span>${esc(name.replace(/（.*）/, ''))}</span></label>`).join('')}</div></div>
      <p class="hint">每個地方是單獨的一次請求，用到時才發。條目勾了幾個地方，就在那幾次請求裡各出現一次，不會疊在一起。</p><pre class="code-preview" data-pv-scene="${esc(scenes[0][0])}">${esc(scenes[0][1])}</pre>`);
    d.body.addEventListener('change', e => { const k = Number(e.target.value), pre = d.body.querySelector('.code-preview'); if (!scenes[k]) return; pre.dataset.pvScene = scenes[k][0]; pre.textContent = scenes[k][1]; pre.scrollTop = 0; });
  }
  render();
  return v;
}
