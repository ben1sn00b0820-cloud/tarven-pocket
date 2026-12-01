import {createView, esc, engines, btn, field, input, select, textArea, heading, help, groupTitle, plate, avatar, languageField, languageName, typedLanguages} from './common.js';
import {swipeRow, mountSwipeList} from './swipe-list.js';
import {layerSort} from './layer-sort.js';
import {layerTree, arrangeRows} from '../core/layers.js';
import {lookTest} from '../core/draw.js';
import {roleSpeechSpeed} from '../core/parameters.js';
import {openCustomCatalog, modelPicker} from './custom-catalog.js';
import {voiceModelControl, chooseVoiceModel} from './voice-model-picker.js';
import {voiceFromLink, customSetOf, customParams, customSlots} from '../core/custom-voice.js';
import {pickPicture} from './draw-images.js';
import {VOICE_GENDERS, VOICE_AGES, poolLine, poolKey, readPoolFile, poolFile, guessVoice} from '../core/auto-voice.js';
import {saveFile} from '../download.js';
import {icon} from './icons.js';
import {openContactStatus, openStatusDirectory} from './contact-profile.js';

const number = i => 'No.' + String(i + 1).padStart(3, '0');

/** The character library keeps names, appearance and links to story profiles. */
export function rolesApp(ctx) {
  const {api} = ctx, v = createView(ctx, 'roles'), drafts = new Map(), voiceNames = new Map();
  let current = null;
  const changed = () => { const el = v.root.querySelector('[data-save-state]'); if (el) el.textContent = '未儲存'; };
  // A MiMo voice description can run to a few sentences: cards show its start, the editor shows it whole.
  // The 音色收藏夾's names by voice: read once per drawing of the list (each read of the settings copies all of them, and
  // asking once per role made the list slower with every role).
  const poolNames = () => new Map(favorites().map(f => [poolKey(f), f.name]));
  const voiceLabel = (voice, pool = poolNames(), route = current) => {
    const key = route && favoriteKey(route.engine, voice, route.model);
    const selected = route?.voiceChoice;
    const name = pool.get(key) || voiceNames.get(key) || (selected?.key === key && selected.name) || voice;
    return name.length > 16 ? name.slice(0, 15) + '…' : name;
  };
  // 音色收藏夾 (stored as voicePool: 自動挑音色 picks from it first): voices kept with a name and a note of the user's own.
  const favorites = () => api.getState().voicePool || [];
  const favoriteModel = (engine, model = '') => engine === 'custom' ? customSetOf(api.readState().connections.custom, model) : model;
  const favoriteKey = (engine, voice, model = current?.model || '') => poolKey({engine, voice, model: favoriteModel(engine, model)});
  const isFavorite = (engine, voice, model) => favorites().some(f => poolKey(f) === favoriteKey(engine, voice, model));

  // ---------- the list: rows that go the way Procreate's layers do ----------
  let listDrawn = '', query = '', filter = '', swipe = null, sort = null, seenCard = null;
  const space = () => api.phoneSpace?.() || {};
  // (Another card's role of the same name is not this card's, though the name is among its people.)
  const inCard = (r, sp) => !!sp.key && !sp.others?.has(r.id) && ((sp.members || []).includes(r.name) || !!r.cards?.includes(sp.key));
  /** The roles another card has by a name someone here has too, with what is left of the list seen from here. */
  const othersHere = roles => { const here = new Set((api.rolesHere?.() || roles).map(r => r.id)); return new Set(roles.filter(r => !here.has(r.id)).map(r => r.id)); };
  /** Which card a role is of: said on a row when another role has its name. */
  const cardLabel = (r, state) => {
    const key = (r.cards || []).find(k => !k.includes('#'));
    if (!key) return '所有卡';
    return state.roleGroups?.find(g => g.card === key)?.name || (key === space().key && space().name) || key.replace(/^[a-z]+:/, '').replace(/\.[^.]+$/, '');
  };
  /** What the 篩選 chips ask for. */
  const FILTERS = {card: ['這張卡', inCard], look: ['沒外貌', r => !r.appearance?.trim()]};
  const tree = () => layerTree(api.getState().routes, api.getState().roleGroups).map(e => e.style ? {style: e.style.id} : {group: {...e.group}, styles: e.styles.map(r => r.id)});
  const groupName = () => { const taken = new Set(api.getState().roleGroups.map(g => g.name)); for (let n = 1; ; n++) { const name = n === 1 ? '新建組' : `新建組 ${n}`; if (!taken.has(name)) return name; } };
  /** Picked rows as roles: a group's row stands for its roles. */
  const rolesOf = ids => [...new Set(ids.flatMap(id => id.startsWith('g:') ? tree().find(e => e.group?.id === id.slice(2))?.styles || [] : [id]))];
  function roleRow(r, pool, twin = '') {
    const voiced = false, engine = 'none'; // Tavern Pocket: no voice dubbing
    const actions = [...(voiced ? [{key: 'audition', label: '試聽', icon: 'play'}] : []), {key: 'edit', label: '改', icon: 'edit'}, {key: 'delete', label: '刪除', icon: 'trash', danger: true}];
    return swipeRow(r.id, `<button type="button" class="list-row role-row" data-action="edit-role" data-id="${esc(r.id)}" data-engine="${engine}">${avatar(r.name, engine, 44, r.ownKey || r.name)}<span class="role-row-text"><strong>${esc(r.name)}${twin ? ` <span class="auto-chip">${esc(twin)}</span>` : ''}</strong>${voiced
      ? `<small>${plate(engines[r.engine])}<span class="role-voice">${esc(voiceLabel(r.voice, pool, r))}</span>${r.autoVoice ? ' <span class="auto-chip">自動挑的</span>' : ''}</small>`
      : `<small>${esc(r.appearance?.trim() ? r.appearance.trim().slice(0, 40) : '尚未填寫固定外貌')}</small>`}</span></button>`, actions, {label: r.name});
  }
  const GROUP_ACTIONS = [{key: 'rename', label: '改名', icon: 'edit'}, {key: 'ungroup', label: '解散', icon: 'layers'}, {key: 'delete', label: '刪除', icon: 'trash', danger: true}];
  function listRows() {
    const state = api.getState(), pool = poolNames(), sp = {...space(), others: othersHere(state.routes)}, word = query.trim().toLowerCase();
    const twin = r => state.routes.some(x => x.id !== r.id && x.name === r.name) ? cardLabel(r, state) : '';
    if (word || filter) {
      const shown = state.routes.filter(r => (!filter || FILTERS[filter][1](r, sp)) && (!word || [r.name, ...(r.aliases || []), r.voice ? voiceLabel(r.voice, pool, r) : ''].join(' ').toLowerCase().includes(word)));
      return shown.map(r => roleRow(r, pool, twin(r))).join('') || '<p class="hint role-none">沒有這樣的角色</p>';
    }
    return layerTree(state.routes, state.roleGroups).map(e => e.style ? roleRow(e.style, pool, twin(e.style)) : swipeRow('g:' + e.group.id, `<div class="list-row style-group-row" aria-expanded="${e.group.open}"><span class="style-group-chevron">${icon('chevron')}</span><span class="style-group-art">${icon('layers')}</span><span><strong data-group-name>${esc(e.group.name)}</strong><small>${e.styles.length} 個角色${e.styles.some(r => !r.voice) ? ` · ${e.styles.filter(r => !r.voice).length} 個待配音` : ''}</small></span>${sp.key && e.group.card === sp.key ? '<span class="chip">在玩</span>' : ''}</div>`, GROUP_ACTIONS, {className: 'style-group', label: e.group.name})
      + `<div class="style-group-body" data-group-body="${esc(e.group.id)}"${e.group.open ? '' : ' data-closed'}><div class="style-group-inner">${e.styles.map(r => roleRow(r, pool, twin(r))).join('')}</div></div>`).join('');
  }
  // (Whatever was being looked for stays in sight when so many have been deleted that the box would otherwise go.)
  function listTools(roles) {
    const sp = {...space(), others: othersHere(roles)}, chips = Object.entries(FILTERS).map(([key, [label, test]]) => [key, label, roles.filter(r => test(r, sp)).length]).filter(([key, , n]) => n > 0 || filter === key);
    return (roles.length > 8 || query ? `<div class="field role-search"><input class="search" type="search" data-role-search value="${esc(query)}" placeholder="搜尋名字、別名" aria-label="搜尋角色" autocomplete="off"></div>` : '')
      + ((roles.length > 3 || filter) && chips.length ? `<div class="grid-choices role-filters" role="group" aria-label="篩選">${chips.map(([key, label, n]) => `<button type="button" data-action="role-filter" data-key="${key}" aria-pressed="${filter === key}">${label} · ${n}</button>`).join('')}</div>` : '');
  }
  function listHTML(rows = listRows()) {
    const roles = api.getState().routes;
    return heading('角色庫', help('儲存角色名稱、別名與固定外貌。詳細人設、身體狀態與劇情資料可在「角色資訊」中檢視或修改。') + btn('add-role', icon('add'), 'round-button', 'aria-label="新增角色"'), `Characters · ${String(roles.length).padStart(2, '0')}`)
      + (api.pocketContactProfiles ? `<div class="group">${btn('status-directory', `${icon('person')}<span><strong>劇情角色資訊</strong><small>檢視與修改正文中的角色資料</small></span>${icon('next')}`, 'list-row')}</div>` : '')
      + listTools(roles)
      + (roles.length ? `<div class="group style-list role-list" data-role-list>${rows}</div>` : `<div class="actions">${btn('add-role', icon('add') + '新增角色', 'secondary')}</div>`);
  }
  /** Only the rows: typing in the search box keeps the keyboard up, and a moved row glides. */
  function paintRows() {
    const list = v.root.querySelector('[data-role-list]'), rows = listRows();
    if (list) list.innerHTML = rows;
    listDrawn = listHTML(rows);
  }
  /** The list as put in order. Drafts go along (one saved later would put its role back in the group it was in); a group opened or shut has already changed by itself, nothing needs drawing again for it. */
  function keepOrder(next) {
    for (const r of api.arrangeRoles(next)) { const draft = drafts.get(r.id); if (!draft) continue; if (r.group) draft.group = r.group; else delete draft.group; }
    listDrawn = listHTML();
  }
  function renderList() {
    if (v.root.querySelector('.role-list.sorting')) return;
    // Those met before there were groups go in the groups of their cards, once.
    if (!api.getState().roleGroupsSorted) api.sortRolesByCard?.(api.tavernCards?.() || []);
    const html = listHTML();
    // Reopening 角色 draws the list again only when something in it changed: with dozens of roles, drawing them all
    // again for nothing was most of the time it took. (A switch flipped but not saved still gets drawn again.)
    if (html === listDrawn && v.root.querySelector('[data-role-list]') && swipe && ![...v.root.querySelectorAll('input[type=checkbox]')].some(b => b.checked !== b.defaultChecked)) return;
    listDrawn = html;
    swipe?.dispose(); swipe = null;
    v.draw(html);
    mountList();
  }
  /** Coming in with another card in the tavern: its group opens, and is brought into view. */
  function showPlaying() {
    if (v.disposed || current) return;
    // Made before it is on the page, there is nothing to measure yet.
    if (!v.root.isConnected) { ctx.win.setTimeout(showPlaying, 0); return; }
    const key = space().key || '';
    if (key === seenCard) return;
    const first = seenCard === null;
    seenCard = key;
    if (!key || query || filter) return;
    const state = api.getState(), group = state.roleGroups.find(g => g.card === key);
    if (!group || !sort) return;
    if (!group.open) sort.toggle(group.id);
    const row = sort.rowOf('g:' + group.id);
    if (!row) return;
    // (The phone may be growing out of its icon just now: in the view's own pixels.)
    const box = v.root.getBoundingClientRect(), top = (row.getBoundingClientRect().top - box.top) / (box.height / v.root.offsetHeight || 1);
    if (!first || top > v.root.clientHeight * .6) v.root.scrollTop += top - 8;
  }
  function mountList() {
    const list = v.root.querySelector('[data-role-list]');
    if (!list) return;
    sort = layerSort({ctx, list, tree, commit: keepOrder, paint: paintRows, groupName, scroller: () => v.root});
    swipe = mountSwipeList(list, {ctx,
      hint: '點一下改，按住可以拖動排序；左滑：改、刪除；右滑：多選、建組、合併；點組：展開或收起',
      mouseHint: '點一下改，按住可以拖動排序；⋯ 或右鍵：改、刪除；Ctrl / ⌘ 點：多選、建組、合併；點組：展開或收起',
      sort: {start: (row, point) => query || filter ? null : sort.lift(row, point)},
      onTap: id => { if (id.startsWith('g:')) sort.toggle(id.slice(2)); },
      onAction: async (key, id) => {
        try {
          if (id.startsWith('g:')) {
            const gid = id.slice(2), entry = tree().find(e => e.group?.id === gid);
            if (!entry) return;
            if (key === 'rename') sort.rename(gid);
            else if (key === 'ungroup') sort.arrange(tree().flatMap(e => e.group?.id === gid ? e.styles.map(style => ({style})) : [e]));
            else if (key === 'delete' && await ctx.confirm(`刪除組「${entry.group.name}」？`, `裡面的 ${entry.styles.length} 個角色和他們的音色設定會一起刪掉。只想拆開組，用「解散」。`)) dropRoles(entry.styles);
            return;
          }
          const role = (api.readState?.() || api.getState()).routes.find(r => r.id === id);
          if (!role) return;
          if (key === 'edit') edit(id);
          else if (key === 'audition') api.audition(role);
          else if (key === 'delete' && await ctx.confirm(`刪除角色「${role.name}」？`, '其他角色的音色和預設會保留。')) dropRoles([id]);
        } catch (error) { ctx.notify(error.message, {error: true}); }
      },
      bulk: [{key: 'group', label: '建組', icon: 'layers'}, {key: 'merge', label: '合併', icon: 'person'}, ...(api.autoPickVoice ? [{key: 'voice', label: '挑音色', icon: 'wave'}] : []), {key: 'delete', label: '刪除', icon: 'trash', danger: true}],
      onBulk: async (key, ids) => {
        const picked = rolesOf(ids);
        if (key === 'group') return sort.makeGroup(ids);
        if (key === 'merge') return mergeRoles(picked);
        if (key === 'voice') return pickVoices(picked);
        if (key === 'delete' && await ctx.confirm(`刪除這 ${picked.length} 個角色？`, '他們的音色設定會一起刪掉，其他角色保留。')) dropRoles(picked);
      }});
  }
  function dropRoles(ids) {
    api.deleteRoutes(ids);
    for (const id of ids) drafts.delete(id);
    listDrawn = ''; render();
  }
  /** Picked roles that are one person (the same name written two ways): the one with a voice stays. */
  async function mergeRoles(ids) {
    const all = (api.readState?.() || api.getState()).routes, roles = ids.map(id => all.find(r => r.id === id)).filter(Boolean);
    if (roles.length < 2) { ctx.notify('至少選兩個角色才能合併'); return; }
    const keep = roles.find(r => r.voice) || roles[0], others = roles.filter(r => r !== keep);
    if (!await ctx.confirm(`合併成「${keep.name}」？`, `${others.map(r => r.name).join('、')} 會變成這個角色的別名，以後都用同一個音色。沒寫的外貌和資料從被合併的人那裡補上。`)) return;
    api.mergeRoutes(roles.map(r => r.id));
    for (const r of others) drafts.delete(r.id);
    drafts.delete(keep.id);
    listDrawn = ''; render();
    ctx.notify(`已合併成「${keep.name}」`);
  }
  /** 挑音色 for the picked roles that have none, one after another. */
  async function pickVoices(ids) {
    const all = (api.readState?.() || api.getState()).routes, roles = ids.map(id => all.find(r => r.id === id)).filter(r => r && !r.voice);
    if (!roles.length) { ctx.notify('選中的角色都有音色了'); return; }
    if (!await ctx.confirm(`給 ${roles.length} 個角色挑音色？`, '每個角色會呼叫一兩次文字模型。')) return;
    let done = 0, failed = '';
    for (const r of roles) {
      ctx.notify(`正在挑「${r.name}」（${done + 1}/${roles.length}）`);
      try { await api.autoPickVoice(r.name); done++; } catch (error) { failed = error.message; }
    }
    listDrawn = ''; render();
    ctx.notify(failed ? `挑好了 ${done} 個，有的沒挑成：${failed}` : `挑好了 ${done} 個`, failed ? {error: true} : undefined);
  }
  /** The 音色收藏夾, which 自動挑音色 picks from first (its switch is in 設定 → 正文 → 正文語音 since 0.9.31). */
  function poolGroup() {
    const pool = api.getState().voicePool || [];
    return `<div class="group"><button class="list-row" data-action="voice-pool"><span><strong>音色收藏夾</strong><small>${pool.length ? `${pool.length} 個音色 · 角色頁填音色時可以直接選` : '還是空的：在「從列表選」裡點 ♡，或在收藏夾裡手動新增'}</small></span>${icon('next')}</button></div>`;
  }

  const speedFor = (route, connection = api.getState().connections[route.engine]) => roleSpeechSpeed(route, connection, {
    fishSubscription: route.engine === 'fish' && api.fishSubscriptionStatus?.()?.connected === true
  });
  const speedLabel = speed => !speed ? '當前不可調' : speed.value === undefined ? '跟隨引擎' : `${speed.value.toFixed(2)}×`;

  function editSpeed() {
    const route = current, engine = route.engine, speed = speedFor(route);
    if (!speed) {
      const reason = engine === 'fish' ? '當前 Fish 網頁訂閱通道不提供原生語速。' : '當前引擎或模型不提供可單獨調整的合成語速。';
      ctx.dialog('角色語速', `<p class="hint">${esc(reason)}</p>`);
      return;
    }
    let custom = speed.value !== undefined;
    const button = (value, label) => `<button type="button" data-speed-mode="${value}" aria-pressed="${custom === value}">${label}</button>`;
    const d = ctx.dialog('角色語速', `<div class="segmented" role="group" aria-label="語速設定">${button(false, '跟隨引擎')}${button(true, '自定義')}</div>
      <p class="hint" data-speed-inherited${custom ? ' hidden' : ''}>引擎語速 ${speed.inherited.toFixed(2)}×</p>
      <div data-speed-value${custom ? '' : ' hidden'}>${field('語速倍率', input('role-speed', speed.value ?? speed.inherited, 'number', `min="${speed.min}" max="${speed.max}" step="0.01" inputmode="decimal" required`))}</div>
      <div class="actions">${btn('apply-speed', '應用', 'primary')}</div>`);
    d.body.addEventListener('click', e => {
      const mode = e.target.closest('[data-speed-mode]');
      if (mode) {
        custom = mode.dataset.speedMode === 'true';
        for (const chip of d.body.querySelectorAll('[data-speed-mode]')) chip.setAttribute('aria-pressed', String(chip === mode));
        d.body.querySelector('[data-speed-value]').hidden = !custom;
        d.body.querySelector('[data-speed-inherited]').hidden = custom;
        return;
      }
      if (!e.target.closest('[data-action=apply-speed]')) return;
      if (v.disposed || current !== route || route.engine !== engine) { d.close(); return; }
      const value = d.body.querySelector('[data-field=role-speed]');
      if (custom && !value.reportValidity()) return;
      route.bindings ||= {};
      const binding = route.bindings[engine] ||= {voice:route.voice, model:route.model || ''};
      if (custom) binding.speed = value.valueAsNumber;
      else delete binding.speed;
      d.close();
      v.root.querySelector('[data-role-speed-label]').textContent = speedLabel(speedFor(route));
      changed();
    });
  }

  function renderEditor() {
    listDrawn = '';
    swipe?.dispose(); swipe = null;
    const r = current, saved = api.getState().routes.findIndex(x => x.id === r.id);
    v.draw(heading(r.id ? '編輯角色' : '新增角色', '', 'Character Library')
      + `<div class="id-card none">
          <div class="id-top"><span>CHARACTER CARD</span>${plate(saved >= 0 ? number(saved) : 'NEW')}</div>
          <div class="id-main"><span class="id-photo">${avatar(r.name || '新', 'none', 76, r.ownKey || r.name || '新')}</span><div class="id-name" data-id-name>${esc(r.name || '新角色')}</div></div>
        </div>
        <div class="group pad">${field('角色名稱', input('name', r.name, 'text', 'placeholder="填寫劇情中的角色名稱"'))}
          ${field('別名', input('aliases', Array.isArray(r.aliases) ? r.aliases.join('、') : r.aliases || '', 'text', 'placeholder="正文裡的其他叫法，用逗號隔開"'), '正文裡有時寫全名、有時只寫名或姓，比如「夏爾」和「夏爾·凡多姆海恩」：把其他叫法填在這裡，都用這個角色的音色，不會再多出一個角色。全名裡帶「·」的會自動認出來。')}
          ${api.getState().roleGroups.length ? field('分組', select('group', r.group || '', [['', '不分組'], ...api.getState().roleGroups.map(g => [g.id, g.name])])) : ''}</div>
        ${api.pocketContactProfile && r.name ? `<div class="group">${btn('role-status', `${icon('person')}<span><strong>檢視／修改角色資訊</strong><small>人設、身體狀態與最新劇情資料</small></span>${icon('next')}`, 'list-row')}</div>` : ''}
        <details data-group="role-persona"><summary>角色資料<small class="fold-note">${r.persona?.trim() ? r.persona.trim().length + ' 字' : '沒寫（讀角色卡）'}</small></summary><div class="fold-body">${field('角色資料', textArea('persona', r.persona || '', 'rows="4" maxlength="4000" placeholder="例如：Hina，17 歲，學生會會長，嘴硬心軟，和小春是青梅竹馬"'), '聊天、論壇、朋友圈、查手機和電話寫這個人時用的資料：身份、性格、說話方式、和誰是什麼關係。\n\n酒館裡有這個人的角色卡時，不寫也會讀角色卡；寫了就用這裡的。沒出場過、也沒有角色卡的人（比如只在別的卡里出現的），在這裡寫幾句，模型就不用憑空猜了。世界書照常按名字去找，最近的劇情也一直會帶上。')}</div></details>
        <details data-group="role-look"><summary>外貌 tag<small class="fold-note">${esc(r.appearance?.trim() ? r.appearance.trim().slice(0, 24) : '沒寫')}${r.negative?.trim() ? ' · 有固定負面' : ''}${r.ref ? ' · 有參考圖' : ''}</small></summary><div class="fold-body">${field('外貌 tag', textArea('appearance', r.appearance || '', 'class="code" rows="3" placeholder="例如 1girl, long silver hair, blue eyes, slender"'), '這個角色入畫時會自動補上這些 tag，讓長相保持一致。寫英文 danbooru tag，逗號分隔，只寫不會變的特徵：1girl 或 1boy、髮型髮色、瞳色、體型、顯眼的特徵；衣服、表情、動作讓模型按劇情寫。已有作品裡的角色，把識別 tag 放最前，比如 hatsune miku (vocaloid)。\n\n新角色第一次入畫時，模型寫的外貌會自動填到這裡，可以隨時改。')}
          ${field('固定負面', textArea('negative', r.negative || '', 'class="code" rows="2" maxlength="1000" placeholder="例如 glasses, short hair, freckles"'), '這個角色每次入畫都不要出現的 tag，寫總被畫錯的地方。\n\nNovelAI V4 以後這是這個人自己的負面；V3 和 ComfyUI 沒有分人的負面，會合進整張圖的。多人同框時，性別和人數類的詞會自動去掉，不然會把別人也壓掉。GPT 生圖不讀負面。')}
          <div class="actions role-try">${btn('role-try', icon('paint') + '試畫一張', 'secondary')}${help('用現在寫的外貌和負面、在用的畫風畫一張半身像，看看對不對，不用先儲存。圖也會存進相簿。要扣 Anlas 或花錢時會先問。')}</div>
          ${tried && tried.id === (r.id || 'new') ? `<div class="role-tried"><img src="${esc(tried.url)}" alt="試畫的圖"></div>` : ''}
          ${refField(r)}</div></details>
        <div class="savebar" data-engine="${r.engine}"><span class="save-state" data-save-state>草稿</span>${btn('save-role', '儲存', 'primary')}</div>
        ${r.id ? `<div class="actions">${btn('delete-role', icon('trash') + '從角色庫移除', 'text-button danger-text')}</div>` : ''}`);
  }
  const render = () => current ? renderEditor() : renderList();
  /**
   * One voice of the 收藏夾, new or kept: a name and a note of the user's own, and (for 自動挑音色) gender and age.
   * entry: {engine, voice, model, name, ...}; index: its place when it is already kept. done(saved) after saving.
   */
  function favoriteForm(entry, {index = -1, done = () => {}} = {}) {
    const fresh = index < 0, manual = fresh && !entry.voice;
    const d = ctx.dialog(manual ? '新增音色' : fresh ? '收藏音色' : '收藏的音色', `<div class="group pad">
      ${manual ? field('引擎', select('fav-engine', entry.engine || 'fish', Object.entries(engines))) + field('音色 ID', input('fav-voice', '', 'text', 'autocomplete="off" placeholder="貼上音色 ID"')) : `<div class="field"><span>音色 ID</span><small class="mono fav-id">${esc(engines[entry.engine])} · ${esc(entry.voice)}</small></div>`}
      ${field('名字', input('fav-name', entry.name || '', 'text', 'maxlength="60" placeholder="自己認得出的名字"'))}
      ${field('備註', input('fav-style', entry.style || '', 'text', 'maxlength="120" placeholder="例如：溫柔、清亮、適合姐姐角色"'), '寫什麼都行；自動挑音色時也會參考這裡的描述。')}
      ${field('性別', select('fav-gender', entry.gender || '', [['', '不限'], ...Object.entries(VOICE_GENDERS)]))}
      ${field('年齡', select('fav-age', entry.age || '', [['', '不限'], ...Object.entries(VOICE_AGES)]), '自動挑音色時，性別和年齡對得上才會選這個音色。')}</div>
      <div class="actions">${fresh ? '' : btn('fav-remove', icon('trash') + '取消收藏', 'danger')}${btn('fav-save', fresh ? '收藏' : '儲存', 'primary')}</div>`);
    d.body.addEventListener('click', e => {
      const value = k => d.body.querySelector(`[data-field=${k}]`)?.value.trim() || '';
      const list = [...favorites()];
      if (e.target.closest('[data-action=fav-remove]')) { list.splice(index, 1); api.saveVoicePool(list); d.close(); ctx.notify('已取消收藏'); done(); return; }
      if (!e.target.closest('[data-action=fav-save]')) return;
      const engine = manual ? value('fav-engine') : entry.engine, voice = manual ? value('fav-voice') : entry.voice;
      if (!voice) { ctx.notify('先填音色 ID', {error: true}); return; }
      if (fresh && isFavorite(engine, voice, entry.model)) { ctx.notify('這個音色已經在收藏夾裡了', {error: true}); return; }
      const next = {...entry, engine, voice, model: favoriteModel(engine, entry.model), name: value('fav-name'), style: value('fav-style'), gender: value('fav-gender'), age: value('fav-age')};
      if (fresh) list.unshift(next); else list[index] = next;
      const saved = api.saveVoicePool(list);
      if (!saved.some(f => poolKey(f) === poolKey(next))) { ctx.notify('收藏夾已滿，未能儲存這個音色', {error: true}); return; }
      d.close(); ctx.notify(fresh ? '已收藏' : '已儲存'); done();
    });
  }
  function addToPool(r) { favoriteForm({engine: r.engine, voice: r.voice, model: favoriteModel(r.engine, r.model), name: voiceNames.get(favoriteKey(r.engine, r.voice, r.model)) || r.name + ' 的音色'}, {done: render}); }
  /** 從收藏夾選: the kept voices of this engine; one tapped goes into the role being edited. */
  function pickFavorite() {
    const target = current, list = favorites().filter(f => f.engine === target.engine);
    const presets = api.readState().connections.custom.configs.presets;
    const matchText = f => [f.name, f.style, f.voice, VOICE_GENDERS[f.gender], VOICE_AGES[f.age], f.engine === 'custom' ? presets.find(p => p.id === f.model)?.name || f.model : ''].filter(Boolean).join(' ').toLowerCase();
    const renderRows = query => {
      const q = query.trim().toLowerCase();
      const rows = list.map((f, i) => [f, i]).filter(([f]) => !q || matchText(f).includes(q));
      if (!rows.length) return '<p class="hint">沒有匹配的音色。</p>';
      return `<div class="group" data-engine="${target.engine}">${rows.map(([f, i]) => `<button class="list-row" data-voice="${esc(f.voice)}" data-favorite-index="${i}"><span class="disc">${icon('heart', true)}</span><span><strong>${esc(f.name)}</strong><small>${esc([poolLine({...f, name: ''}), f.engine === 'custom' ? '介面：' + (presets.find(p => p.id === f.model)?.name || f.model || '預設') : ''].filter(Boolean).join(' · '))}</small><small class="mono">${esc(f.voice)}</small></span></button>`).join('')}</div>`;
    };
    const d = ctx.dialog('從收藏夾選', `${list.length ? '<div class="field"><input class="search" type="search" data-fav-pick-search placeholder="搜尋收藏的音色、備註或 ID" aria-label="搜尋收藏的音色"></div>' : ''}<div data-fav-pick-list>${renderRows('')}</div>`);
    d.body.addEventListener('input', e => {
      if (!e.target.matches('[data-fav-pick-search]')) return;
      d.body.querySelector('[data-fav-pick-list]').innerHTML = renderRows(e.target.value);
    });
    d.body.addEventListener('click', e => {
      const b = e.target.closest('[data-voice]');
      if (!b) return;
      const f = list[Number(b.dataset.favoriteIndex)];
      target.voice = f.voice;
      if (f.model) target.model = f.model;
      target.autoVoice = false;
      voiceNames.set(poolKey(f), f.name);
      d.close();
      if (current === target) { render(); changed(); }
    });
  }
  function poolSheet(initialQuery = '') {
    // Each voice: a tap edits it; swiped left 試聽 / 刪除; swiped right picked, to group, export or delete; held to sort.
    let query = initialQuery;
    const poolGroups = () => api.getState().voicePoolGroups || [];
    const poolTree = () => layerTree(favorites(), poolGroups()).map(e => e.style ? {style: poolKey(e.style)} : {group: {...e.group}, styles: e.styles.map(poolKey)});
    const poolGroupName = () => { const taken = new Set(poolGroups().map(g => g.name)); for (let n = 1; ; n++) { const name = n === 1 ? '新建組' : `新建組 ${n}`; if (!taken.has(name)) return name; } };
    const poolKeysOf = ids => [...new Set(ids.flatMap(id => id.startsWith('g:') ? poolTree().find(e => e.group?.id === id.slice(2))?.styles || [] : [id]))];
    const matchPool = v => [v.name, v.style, v.voice, engines[v.engine], VOICE_GENDERS[v.gender], VOICE_AGES[v.age]].filter(Boolean).join(' ').toLowerCase();
    const poolRowHtml = v => swipeRow(poolKey(v), `<div class="list-row" data-engine="${v.engine}"><span style="flex:none">${plate(engines[v.engine])}</span><span style="flex:1;min-width:0"><strong>${esc(v.name)}</strong><small>${esc(poolLine({...v, name: ''}) || '沒有備註')}</small><small class="mono">${esc(v.voice)}</small></span></div>`,
      [{key: 'audition', label: '試聽', icon: 'play'}, {key: 'delete', label: '刪除', icon: 'trash', danger: true}], {label: v.name});
    const draw = () => {
      const pool = favorites();
      if (!pool.length) return '<p class="hint">還沒有音色。在角色頁「從列表選」裡點 ♡ 收藏，或點右上角的「＋」填音色 ID。</p>';
      const q = query.trim().toLowerCase();
      if (q) {
        const rows = pool.filter(v => matchPool(v).includes(q));
        if (!rows.length) return '<p class="hint">沒有匹配的音色。</p>';
        return `<div class="group style-list" data-pool-list>${rows.map(poolRowHtml).join('')}</div>`;
      }
      const items = layerTree(pool, poolGroups()).map(e => e.style
        ? poolRowHtml(e.style)
        : swipeRow('g:' + e.group.id, `<div class="list-row style-group-row" aria-expanded="${e.group.open}"><span class="style-group-chevron">${icon('chevron')}</span><span class="style-group-art">${icon('layers')}</span><span><strong data-group-name>${esc(e.group.name)}</strong><small>${e.styles.length} 個音色</small></span></div>`, GROUP_ACTIONS, {className: 'style-group', label: e.group.name})
          + `<div class="style-group-body" data-group-body="${esc(e.group.id)}"${e.group.open ? '' : ' data-closed'}><div class="style-group-inner">${e.styles.map(poolRowHtml).join('')}</div></div>`).join('');
      return `<div class="group style-list" data-pool-list>${items}</div>`;
    };
    const d = ctx.dialog('音色收藏夾', `<div class="row-heading fav-heading"><span>收藏的音色 ${help('收藏用得上的音色，名字和備註隨便寫。角色頁填音色時點「從收藏夾選」；自動挑音色也先從這裡挑（標了性別和年齡的更容易挑中）。\n\n點一下編輯，按住可以拖動排序或拖進分組；左滑試聽或刪除，右滑多選建組、匯出或刪除。\n\n可以匯入別人分享的音色檔案（ST-iPhonie 匯出的，或 FishDialogue 的音色庫 JSON）。檔案裡沒寫男女和年齡的，按名字和描述猜（少女、大叔、媽媽……），猜不出就留空。')}</span><span class="fav-tools"><label class="chip-button file-button">${icon('import')}匯入<input type="file" data-pool-file accept=".json,application/json" aria-label="選擇音色收藏檔案"></label>${btn('pool-export', icon('download') + '匯出', 'chip-button')}</span></div>
      <div class="field" data-pool-search-wrap ${favorites().length ? '' : 'hidden'}><input class="search" type="search" data-pool-search value="${esc(query)}" placeholder="搜尋音色、備註、引擎或 ID" aria-label="搜尋音色收藏夾"></div>
      <div data-pool>${draw()}</div>`, {add: '新增音色'});
    let swipe = null;
    const exportVoices = pool => {
      if (!pool.length) { ctx.notify('收藏夾還是空的'); return Promise.resolve(); }
      return saveFile(ctx.doc, new Blob([poolFile(pool)], {type: 'application/json'}), '音色收藏夾.json').then(name => ctx.notify('已下載 ' + name));
    };
    const dropVoices = async keys => {
      if (!await ctx.confirm(keys.length > 1 ? `刪除這 ${keys.length} 個音色？` : '刪除這個音色？', '只是從收藏夾拿掉，用著它的角色不受影響。')) return;
      const gone = new Set(keys);
      api.saveVoicePool(favorites().filter(v => !gone.has(poolKey(v))));
      if (!current) render();
      poolSheet(query);
    };
    const commitPoolOrder = next => {
      const keyed = favorites().map(v => ({...v, id: poolKey(v)}));
      const [ordered, groups] = arrangeRows(keyed, next);
      api.saveVoicePool(ordered.map(({id: _id, ...rest}) => rest), groups);
    };
    const paintPool = () => {
      if (!d.live) return;
      const wrap = d.body.querySelector('[data-pool-search-wrap]');
      if (wrap) wrap.hidden = !favorites().length;
      d.body.querySelector('[data-pool]').innerHTML = draw();
      mount();
    };
    const mount = () => {
      swipe?.dispose(); swipe = null;
      const list = d.body.querySelector('[data-pool-list]');
      if (!list) return;
      const poolSort = layerSort({ctx, list, tree: poolTree, commit: commitPoolOrder, paint: paintPool, groupName: poolGroupName, scroller: () => d.body});
      swipe = mountSwipeList(list, {ctx,
        hint: '點一下編輯，按住可以拖動排序；左滑：試聽、刪除；右滑：多選、建組、匯出；點組：展開或收起',
        mouseHint: '點一下編輯，按住可以拖動排序；⋯ 或右鍵：試聽、刪除；Ctrl / ⌘ 點：多選、建組、匯出；點組：展開或收起',
        sort: {start: (row, point) => query.trim() ? null : poolSort.lift(row, point)},
        onTap: id => {
          if (id.startsWith('g:')) { poolSort.toggle(id.slice(2)); return; }
          const pool = favorites(), index = pool.findIndex(v => poolKey(v) === id);
          if (index >= 0) favoriteForm(pool[index], {index, done: () => { if (!current) render(); poolSheet(query); }});
        },
        onAction: async (key, id) => {
          try {
            if (id.startsWith('g:')) {
              const gid = id.slice(2), entry = poolTree().find(e => e.group?.id === gid);
              if (!entry) return;
              if (key === 'rename') poolSort.rename(gid);
              else if (key === 'ungroup') poolSort.arrange(poolTree().flatMap(e => e.group?.id === gid ? e.styles.map(style => ({style})) : [e]));
              else if (key === 'delete' && await ctx.confirm(`刪除組「${entry.group.name}」？`, `裡面的 ${entry.styles.length} 個收藏音色會一起拿掉，用著它們的角色不受影響。只想拆開組，用「解散」。`)) {
                const gone = new Set(entry.styles);
                api.saveVoicePool(favorites().filter(v => !gone.has(poolKey(v))));
                if (!current) render();
                poolSheet(query);
              }
              return;
            }
            const item = favorites().find(v => poolKey(v) === id);
            if (!item) return;
            if (key === 'audition') await api.audition({name: item.name, engine: item.engine, voice: item.voice, model: item.model || ''});
            else if (key === 'delete') await dropVoices([id]);
          } catch (error) { ctx.notify(error.message, {error: true}); }
        },
        bulk: [{key: 'group', label: '建組', icon: 'layers'}, {key: 'export', label: '匯出', icon: 'download'}, {key: 'delete', label: '刪除', icon: 'trash', danger: true}],
        onBulk: (key, ids) => {
          if (key === 'group') return poolSort.makeGroup(ids);
          const keys = poolKeysOf(ids);
          if (key === 'export') { const set = new Set(keys); return exportVoices(favorites().filter(v => set.has(poolKey(v)))); }
          return dropVoices(keys);
        }});
    };
    mount();
    d.onClose(() => swipe?.dispose());
    d.overlay.addEventListener('click', e => { if (e.target.closest('[data-sheet-add]')) favoriteForm({engine: current?.engine || 'fish', voice: ''}, {done: () => { if (!current) render(); poolSheet(query); }}); });
    const redraw = () => { paintPool(); if (!current) render(); };
    d.body.addEventListener('input', e => {
      if (!e.target.matches('[data-pool-search]')) return;
      query = e.target.value;
      paintPool();
    });
    // A pool file adds its voices (those already in the pool stay as they are).
    d.body.addEventListener('change', e => {
      if (!e.target.matches('[data-pool-file]')) return;
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      file.text().then(text => {
        const before = api.getState().voicePool || [], read = readPoolFile(text);
        const after = api.saveVoicePool([...before, ...read]);
        redraw();
        const added = after.length - before.length;
        ctx.notify(added ? `匯入了 ${added} 個音色${read.length > added ? `（${read.length - added} 個已經收藏過）` : ''}` : '這些音色都已經收藏過了');
      }).catch(error => ctx.notify(error.message, {error: true}));
    });
    d.body.addEventListener('click', e => {
      if (e.target.closest('[data-action=pool-export]')) {
        e.preventDefault();
        exportVoices(api.getState().voicePool || []).catch(error => ctx.notify(error.message, {error: true}));
      }
    });
  }

  function edit(id) {
    if (!current) listScroll = v.root.scrollTop;
    // (readState: the settings as they are; getState copies all of them, which on a phone held the editor back.)
    const saved = (api.readState?.() || api.getState()).routes.find(r => r.id === id);
    if (!saved) { ctx.notify('角色已不存在'); return; }
    current = drafts.get(id) || structuredClone(saved);
    drafts.set(id, current);
    render();
    v.root.scrollTop = 0;
  }
  function create(name = '') {
    current = drafts.get('new') || {name: '', appearance: ''};
    if (name) current.name = name;
    drafts.set('new', current);
    render();
  }
  v.edit = edit;
  v.create = create;
  // Back on the list where it was left.
  let listScroll = 0;
  v.back = () => { if (!current) return false; current = null; render(); v.root.scrollTop = listScroll; showPlaying(); return true; };
  v.refresh = () => { if (!current) { render(); showPlaying(); } };

  v.on('input', '[data-role-search]', el => { query = el.value; swipe?.done(); paintRows(); });
  const dispose = v.dispose;
  v.dispose = () => { swipe?.dispose(); swipe = null; if (tried) ctx.win.URL.revokeObjectURL(tried.url); dispose(); };
  v.on('input', '[data-field]', el => {
    if (!current) return;
    current[el.dataset.field] = el.value;
    if (el.dataset.field === 'customModel') current.customModelSet=customSetOf(api.readState().connections.custom,current.model);
    if (el.dataset.field === 'voice') current.autoVoice = false;
    if (el.dataset.field === 'model') v.root.querySelector('[data-role-speed-label]').textContent = speedLabel(speedFor(current));
    changed();
    if (el.dataset.field === 'name') { const n = v.root.querySelector('[data-id-name]'); if (n) n.textContent = el.value || '新角色'; }
  });
  // Committing a typed MiMo model switches the voice field to match its mode.
  v.on('change', 'input[data-field=model]', el => {
    if (current?.engine !== 'mimo') return;
    current.model = el.value;
    changed();
    render();
  });
  // 自己的介面: a voice's page pasted as the voice: its ID is the address's last part.
  v.on('change', 'input[data-field=voice]', el => {
    if (current?.engine !== 'custom') return;
    const id = voiceFromLink(el.value);
    if (id === el.value) return;
    el.value = id; current.voice = id; changed();
    const n = v.root.querySelector('[data-id-voice]'); if (n) n.textContent = id;
    ctx.notify('取了音色頁網址的最後一段：' + id);
  });
  v.on('change', 'select[data-field]', el => { current[el.dataset.field] = el.value; changed(); if (el.dataset.field === 'model' && ['mimo','custom'].includes(current.engine)) render(); });
  // A 參考圖 whose files are gone (another tavern, a backup without them) shows as none.
  v.root.addEventListener('error', e => { if (e.target.matches?.('.role-ref img')) e.target.remove(); }, true);
  v.on('click', '[data-action]', async el => {
    switch (el.dataset.action) {
      case 'role-speed': editSpeed(); break;
      case 'choose-voice-model': {
        if (!current || current.engine === 'custom') break;
        const target = current, engine = target.engine, connection = api.getState().connections[engine];
        const result = await api.voiceModels(engine, connection, false);
        if (v.disposed || current !== target || target.engine !== engine) break;
        const picked = await chooseVoiceModel(ctx, result.models, target.model || '', '跟隨引擎 · ' + connection.model);
        if (picked === null || v.disposed || current !== target || target.engine !== engine) break;
        target.model = picked;
        changed();
        render();
        break;
      }
      case 'add-role': create(); break;
      case 'role-filter': filter = filter === el.dataset.key ? '' : el.dataset.key; swipe?.done(); for (const b of v.root.querySelectorAll('[data-action=role-filter]')) b.setAttribute('aria-pressed', String(b.dataset.key === filter)); paintRows(); break;
      case 'role-try': await tryLook(el); break;
      case 'role-ref-pick': { const blob = await pickPicture(ctx, api, '選一張參考圖'); if (blob) await putRef(el, blob); break; }
      case 'role-ref-tried': if (tried?.blob) await putRef(el, tried.blob); break;
      case 'role-ref-clear': if (current?.id) { api.clearRoleRef(current.id); delete current.ref; render(); ctx.notify('參考圖去掉了'); } break;
      case 'status-directory': await openStatusDirectory(ctx); break;
      case 'role-status': if (current?.name) await openContactStatus(ctx, current.name); break;
      case 'edit-role': edit(el.dataset.id); break;
      case 'save-role': {
        // An 別名 that is another role's name: that role was this one all along, so it can be merged in.
        const aliases = api.cleanAliases(current.aliases, current.name);
        const twins = api.getState().routes.filter(x => x.id !== current.id && aliases.includes(x.name));
        const mergeIds = [];
        if (twins.length && await ctx.confirm(`把「${twins.map(x => x.name).join('」「')}」合併進來？`, `${twins.length > 1 ? '這些名字' : '這個名字'}現在是單獨的角色。合併後刪掉${twins.length > 1 ? '它們' : '它'}，以後都用「${current.name.trim()}」的音色。`)) {
          // Its cards too (分區); a role that is everyone's stays so.
          if (current.cards?.length) current.cards = twins.some(x => !x.cards?.length) ? [] : [...new Set([...current.cards, ...twins.flatMap(x => x.cards)])];
          mergeIds.push(...twins.map(x => x.id));
        }
        const previous = current.id || 'new', wasNew = !current.id;
        current = api.saveRoute(current, {mergeIds});
        for (const id of mergeIds) drafts.delete(id);
        if (tried?.id === previous) tried.id = current.id;
        drafts.delete(previous);
        drafts.set(current.id, current);
        render();
        v.root.querySelector('[data-save-state]').textContent = '已儲存';
        // A name another card has too: said, because it is what the two cards will now do.
        ctx.notify(wasNew && api.getState().routes.some(x => x.id !== current.id && x.name === current.name) ? `這張卡有自己的「${current.name}」了，別的卡不受影響` : '角色資料已儲存');
        break;
      }
      case 'delete-role':
        if (await ctx.confirm('從角色庫移除？', '會移除此處的角色名稱與固定外貌；聊天記錄與劇情角色資訊會保留。')) {
          api.deleteRoute(current.id);
          drafts.delete(current.id);
          current = null;
          render();
        }
        break;
      case 'pick-custom-model': {
        const target=current, c=api.readState().connections.custom,set=customSetOf(c,target.model);
        openCustomCatalog(ctx,{...c,model:set},'model',()=>!v.disposed && current===target && target.engine==='custom' && customSetOf(api.readState().connections.custom,target.model)===set,
          id=>{target.customModel=id;target.customModelSet=set;render();changed();},target.customModel,true);
        break;
      }
      case 'pick-voice': pickVoice(); break;
      case 'voice-pool': poolSheet(); break;
      case 'pool-add': addToPool(current); break;
      case 'pick-favorite': pickFavorite(); break;
      case 'repick-voice': {
        const name = current.name;
        await v.busy(el, async () => {
          el.textContent = '正在挑…';
          const route = await api.autoPickVoice(name);
          current = structuredClone(route); drafts.set(route.id, current);
          render(); ctx.notify(`給「${name}」重新挑了：${route.autoName || route.voice}`);
        });
        break;
      }
    }
  });

  /** 自己的介面's sets, when the role is on it. */
  const customSets = r => r.engine === 'custom' ? api.customSetList?.() || [] : [];
  function modelTitle(r) {
    if(r.engine!=='custom') return '模型和臺詞語言';
    const c=api.readState().connections.custom;
    if(customSlots(customParams(c,customSetOf(c,r.model)) || {}).has('model')) return '介面、模型和臺詞語言';
    return customSets(r).length>1?'用哪一套和臺詞語言':'臺詞語言';
  }
  function modelNote(r) {
    if (r.engine !== 'custom') return r.model || '跟隨引擎';
    const sets = customSets(r);
    return sets.length > 1 ? sets.find(s => s.id === r.model)?.name || '跟隨引擎' : '';
  }
  /** The model; for 自己的介面 with several sets, which one this role uses ('' follows the one in use). */
  function modelField(r, c, schema) {
    if (r.engine !== 'custom') return field('模型', voiceModelControl(r.model || '', {follow:c.model}), '留空跟隨引擎，點箭頭瀏覽全部模型；也可以手動填寫新模型 ID。');
    const sets = customSets(r);
    const set=customSetOf(c,r.model),params=customParams(c,set) || {};
    const override=(!r.customModelSet || r.customModelSet===set) ? r.customModel || '' : '';
    const model=customSlots(params).has('model') ? modelPicker('pick-custom-model','角色模型',override || '跟隨介面 · '+(params.cloudModel || '未設定')) : '';
    if (sets.length < 2) return model;
    return field('用哪一套介面', select('model', sets.some(s => s.id === r.model) ? r.model : '', [['', '跟隨引擎 · ' + (sets.find(s => s.current)?.name || '')], ...sets.map(s => [s.id, s.name])]),
      '引擎裡「自己的介面」存了好幾套時，選這個角色用哪一套：音色從那一套裡選，臺詞也發給那一套。「跟隨引擎」就是那邊正在用的那套。') + model;
  }
  /** 參考圖: a picture GPT draws this person from. Kept at once (not with 儲存), so only a role already saved has one. */
  function refField(r) {
    const mine = tried && tried.id === (r.id || 'new');
    const tools = r.id ? `<div class="actions">${btn('role-ref-pick', r.ref ? '換一張' : '從相簿選', 'secondary small')}${mine ? btn('role-ref-tried', '用試畫這張', 'secondary small') : ''}${r.ref ? btn('role-ref-clear', '去掉', 'text-button small') : ''}</div>` : '<p class="hint">先儲存角色，再放參考圖。</p>';
    return field('參考圖', `<div class="role-ref">${r.ref ? `<img src="${esc(r.ref.thumb)}" alt="${esc(r.name || '角色')}的參考圖">` : ''}${tools}</div>`,
      'GPT 畫到這個人時，會照著這張圖畫臉、髮型、身材和平常的衣服；畫風、動作和場景還是按提示詞。正文配圖、聊天照片、朋友圈、查手機和繪本都會帶上，沒放圖的人和以前一樣。\n\n每多帶一張圖，GPT 畫這張的費用就多一點。中轉要支援改圖介面（/images/edits），不支援時這張先不帶參考圖照常畫；GPT 的地址是酒館轉發（/proxy/ 開頭）或者模型是 dall-e-3 時也帶不了。NovelAI 正文配圖也可以用這張圖。在「設定 → 正文 → 正文出圖」開啟「使用 NovelAI 角色參考圖」，穿搭按劇情畫。\n\n圖存在酒館裡：同一個酒館的每臺裝置都能用，刪掉相簿裡的原圖它也還在。');
  }
  async function putRef(el, blob) {
    const id = current?.id;
    if (!id) return;
    await v.busy(el, async () => {
      try {
        const ref = await api.setRoleRef(id, blob);
        if (current?.id === id) { current.ref = ref; render(); }
        ctx.notify('參考圖放好了');
      } catch (error) { ctx.notify(error.message, {error: true}); }
    });
  }

  /** 試畫一張: this look as it stands, on the 畫風 in use. */
  let tried = null;
  async function tryLook(el) {
    if (!current.appearance?.trim()) { ctx.notify('先寫外貌 tag'); return; }
    if (!api.drawReady()) { ctx.notify(api.drawMissing(), {error: true}); return; }
    const input = lookTest(api.getState(), current), ask = api.paidPrompt(), paid = api.drawQuote(input.params).free === false, name = current.name?.trim() || '新角色', id = current.id || 'new';
    if (paid && !await ctx.confirm(ask.title, ask.text)) return;
    const label = el.innerHTML;
    await v.busy(el, async () => {
      el.textContent = '正在畫…';
      try {
        const made = await api.generateImage({...input, allowPaid: paid, name: '試畫-' + name, label: `試畫 · ${name}`}), photo = await api.getPhoto(made.photoId);
        if (!photo?.blob) return;
        if (tried) ctx.win.URL.revokeObjectURL(tried.url);
        tried = {id, url: ctx.win.URL.createObjectURL(photo.blob), blob: photo.blob};
        if (current && (current.id || 'new') === id) { render(); changed(); }
      } finally { el.innerHTML = label; }
    });
  }

  function pickVoice() {
    const target = current, engine = target.engine, saved = api.getState().connections[engine], connection = {...saved, model: target.model || saved.model};
    const set = engine === 'custom' && customSetOf(connection, connection.model);
    const isCurrent = () => current === target && target.engine === engine &&
      (!set || customSetOf(api.readState().connections.custom, target.model) === set);
    let page = 0, token = '', search = '', epoch = 0;
    const found = new Map();
    const favButton = id => { const on = isFavorite(engine, id); return `<button type="button" class="fav-toggle" data-fav="${esc(id)}" aria-pressed="${on}" aria-label="${on ? '取消收藏' : '收藏'}">${icon('heart', on)}</button>`; };
    const dialog = ctx.dialog('選擇音色', `<div class="field"><input class="search" type="search" placeholder="搜尋音色" aria-label="搜尋音色"></div><div class="actions">${btn('search', '搜尋', 'secondary')}</div><div class="group" data-engine="${engine}" data-voices></div>`);
    const load = async more => {
      const ticket = ++epoch;
      if (!more) { page = 0; token = ''; }
      const list = dialog.body.querySelector('[data-voices]');
      if (!more) list.innerHTML = '<p class="hint">正在讀取…</p>';
      try {
        const result = await api.voices(engine, connection, {search, page, token});
        if (!dialog.live || ticket !== epoch || !isCurrent()) return;
        if(more && result.error){
          const retry=list.querySelector('[data-more]');
          if(retry)retry.disabled=false;
          ctx.notify(result.error,{error:true});
          return;
        }
        const rows = engine === 'mini' && search ? result.voices.filter(x => x.name.toLowerCase().includes(search.toLowerCase()) || x.id.includes(search)) : result.voices;
        if (!more) found.clear();
        const fresh=rows.filter(row=>!found.has(row.id));
        for (const r of rows) voiceNames.set(favoriteKey(engine, r.id, target.model), r.name);
        for (const r of rows) found.set(r.id, r);
        const html = fresh.map(r => `<div class="list-row voice-choice"><button type="button" class="voice-choice-pick" data-voice="${esc(r.id)}"><span class="disc">${icon('wave')}</span><span><strong>${esc(r.name)}</strong><small class="mono">${esc([r.id,r.info].filter(Boolean).join(' · '))}</small></span></button>${favButton(r.id)}</div>`).join('');
        if (!more) list.innerHTML = html || '<p class="hint">'+esc(result.note || '沒有找到音色，可以直接填寫音色 ID。')+'</p>';
        else { list.querySelector('[data-more]')?.remove(); list.insertAdjacentHTML('beforeend', html); }
        if (engine==='custom' && rows.length && result.error) list.insertAdjacentHTML('beforeend','<p class="hint">'+esc(result.note)+'</p>');
        if (result.more) list.insertAdjacentHTML('beforeend', '<button class="text-button" data-more>載入更多</button>');
        token = result.token;
        page++;
      } catch (error) {
        if (dialog.live && isCurrent() && ticket === epoch) { list.innerHTML = ''; const p = ctx.doc.createElement('p'); p.className = 'error-copy'; p.textContent = error.message; list.append(p); }
      }
    };
    dialog.body.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || !isCurrent()) return;
      if (b.dataset.fav) {
        // ♡: kept (or let go) right away, named as the list names it; gender and age guessed from that name.
        const id = b.dataset.fav, list = [...favorites()], at = list.findIndex(f => poolKey(f) === favoriteKey(engine, id, target.model));
        if (at >= 0) list.splice(at, 1);
        else { const r = found.get(id) || {name: id}; list.push({engine, voice: id, model: favoriteModel(engine, target.model), name: r.name, style: (r.info || '').slice(0, 120), ...guessVoice(r.name + ' ' + (r.info || ''))}); }
        const saved = api.saveVoicePool(list);
        if (at < 0 && !saved.some(f => poolKey(f) === favoriteKey(engine, id, target.model))) { ctx.notify('收藏夾已滿，未能儲存這個音色', {error: true}); return; }
        b.outerHTML = favButton(id);
        ctx.notify(at >= 0 ? '已取消收藏' : '已收藏，可以在音色收藏夾裡改名字和備註');
        return;
      }
      if (b.dataset.voice) {
        target.voice = b.dataset.voice;
        target.voiceChoice = {key: favoriteKey(engine, target.voice, target.model), name: found.get(target.voice)?.name || target.voice};
        target.autoVoice = false;
        dialog.close();
        if (current === target) { render(); changed(); }
      } else if (b.hasAttribute('data-more')) { b.disabled = true; load(true); }
      else if (b.dataset.action === 'search') { search = dialog.body.querySelector('input').value.trim(); load(false); }
    });
    load(false);
  }

  render();
  showPlaying();
  return v;
}
