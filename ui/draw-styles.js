import {stylePack, readStylePack} from '../core/style-pack.js';
import {saveFile} from '../download.js';
// 畫風 in the drawing app: the list and the editor. The list works the way Procreate's layers do, and looks it: rows are
// cards with the 效果圖 on the left (the same tile when there is none yet, so they line up), and the one in use is a colour
// of its own. A tap on the tile shows the 效果圖 big (or adds one), and a tap on its name uses the 畫風. A
// tap on a group opens or shuts it. Held still, a row lifts and follows the finger while the others make room: a 畫風
// goes between others, into an open group or out of one, or onto a shut group's row (into it); a group moves with all
// its 畫風. Swiped left a row shows 改 / 複製 / 刪除 (a group: 改名 / 解散 / 刪除); swiped right rows are picked, to put
// them in a new group or delete them. Every 畫風 shows at once (rows are text, and groups fold); the search box finds
// one by its name or 畫師串, and while it is used the list is flat and does not move.
// Each 畫風 keeps its NovelAI parameters (core/draw.js STYLE_PARAM_KEYS): shown in its row and its editor, and put back
// when it is picked.
import {swipeRow, mountSwipeList} from './swipe-list.js';
import {esc, btn, field, input, textArea} from './common.js';
import {icon} from './icons.js';
import {layerSort} from './layer-sort.js';
import {styleTree, styleOfWords, styleSample} from '../core/draw.js';
import {openImageViewer} from '../image-viewer.js';
import {pickPicture} from './draw-images.js';

/** One line for a 畫風's parameters: 「V4.5 Full · 28 步 · CFG 5 · k_euler_ancestral」. */
export const paramLine = (p, names = {}) => {
  const medium = p.model === 'nai-diffusion-5-full' && p.effort === 'medium';
  const model = (names[p.model] || p.model) + (medium ? '（中）' : '');
  return [model, `${medium ? 14 : p.steps} 步`, `CFG ${p.scale}`, medium ? 'k_euler_ancestral' : p.sampler].join(' · ');
};

const norm = s => String(s ?? '').normalize('NFKC').toLocaleLowerCase();
const coverArt = s => `${icon('image')}${s.cover ? `<img src="${esc(s.cover.thumb)}" alt="" loading="lazy" decoding="async" draggable="false">` : ''}`;
/** The tile on the left of a 畫風's row. */
const coverTile = s => `<button type="button" class="style-cover" data-style-cover="${esc(s.id)}" aria-label="${s.cover ? '看' : '給'}「${esc(s.name)}」${s.cover ? '的' : '加'}效果圖">${coverArt(s)}</button>`;
/** A 效果圖 whose file is gone (another tavern, a backup without files) shows as none: the tile and the chip on the page. */
export const watchCovers = root => root.addEventListener('error', e => { if (e.target.matches?.('.style-cover img, .chip-cover')) e.target.remove(); }, true);
const SAMPLE = '1girl, solo, smile, upper body, looking at viewer';

/** state(): the drawing settings; styleId() / style(): the 畫風 in use (its id / itself); render(): draws the app again;
 *  shownPicture(): the picture on show in the app as a Blob (a promise), or null when there is none; afterPaid(): a
 *  picture that cost something has been drawn. */
export function styleSheets({ctx, state, styleId, style, render, shownPicture = () => null, afterPaid = () => {}}) {
  const {api} = ctx;
  // leaveList closes the list when it is what is open.
  let sample = SAMPLE, afterCover = () => {}, leaveList = () => {};
  const line = p => paramLine(p, api.drawCatalog?.modelNames);
  /** The list as it shows, in the shape api.arrangeStyles takes. */
  const tree = () => styleTree(state()).map(e => e.style ? {style: e.style.id} : {group: {...e.group}, styles: e.styles.map(s => s.id)});
  const groupOf = id => tree().find(e => e.group?.id === id) || null;
  /** Picked rows as 畫風: a group's row stands for its 畫風. */
  const stylesOf = ids => [...new Set(ids.flatMap(id => id.startsWith('g:') ? groupOf(id.slice(2))?.styles || [] : [id]))];
  const groupName = () => { const taken = new Set(state().styleGroups.map(g => g.name)); for (let n = 1; ; n++) { const name = n === 1 ? '新建組' : `新建組 ${n}`; if (!taken.has(name)) return name; } };

  function pickStyle() {
    const all = () => state().styles;
    const d = ctx.dialog('畫風', `<div class="style-picker"><div class="picker-search" hidden><input type="search" data-style-search aria-label="搜尋畫風、畫師串" placeholder="搜尋畫風、畫師串…" autocomplete="off"></div><div class="style-list" data-style-list></div><input hidden type="file" accept=".json,application/json" data-pack-file></div>`, {add:'新建或匯入畫風'});
    d.overlay.querySelector('[data-sheet-add]')?.insertAdjacentHTML('beforebegin', btn('style-help', 'i', 'info style-list-info', 'aria-label="畫風操作說明"'));
    const list = d.body.querySelector('[data-style-list]'), search = d.body.querySelector('[data-style-search]');
    let query = '';
    const styleActions = () => [{key: 'edit', label: '改', icon: 'edit'}, {key: 'copy', label: '複製', icon: 'copy'}, ...(all().length > 1 ? [{key: 'delete', label: '刪除', icon: 'trash', danger: true}] : [])];
    const groupActions = [{key: 'rename', label: '改名', icon: 'edit'}, {key: 'ungroup', label: '解散', icon: 'layers'}, {key: 'delete', label: '刪除', icon: 'trash', danger: true}];
    const styleRow = (s, using) => swipeRow(s.id, `<div class="list-row style-row" aria-current="${s.id === using}">${coverTile(s)}<span tabindex="0" role="button" data-style-tap><strong>${esc(s.name)}</strong><small class="mono picker-preview">${esc(s.artist || '沒有畫師串')}</small>${s.params ? `<small class="style-params">${esc(line(s.params))}</small>` : ''}</span></div>`, styleActions(), {label: s.name, ...(s.id === using ? {className: 'style-on'} : {})});
    const groupRows = (g, styles, using) => swipeRow('g:' + g.id, `<div class="list-row style-group-row" aria-expanded="${g.open}"><button type="button" class="style-fold" data-group-fold="${esc(g.id)}" aria-label="展開或收起${esc(g.name)}" aria-expanded="${g.open}"><span class="style-group-chevron">${icon('chevron')}</span><span class="style-group-art">${icon('layers')}</span></button><span tabindex="0" role="button" data-style-tap><strong data-group-name>${esc(g.name)}</strong><small>${styles.length} 個畫風${styles.some(s => s.id === using) ? ' · 在用的在裡面' : ''}</small></span></div>`, groupActions, {className: 'style-group', label: g.name})
      + `<div class="style-group-body" data-group-body="${esc(g.id)}"${g.open ? '' : ' data-closed'}><div class="style-group-inner">${styles.map(s => styleRow(s, using)).join('')}</div></div>`;
    function paint() {
      const using = styleId(), draw = state();
      list.classList.toggle('searching', !!query);
      if (query) {
        const found = styleTree(draw).flatMap(e => e.style ? [e.style] : e.styles).filter(s => norm(s.name + ' ' + s.artist).includes(query));
        list.innerHTML = found.map(s => styleRow(s, using)).join('') || '<p class="hint">沒有匹配的畫風</p>';
      } else list.innerHTML = styleTree(draw).map(e => e.style ? styleRow(e.style, using) : groupRows(e.group, e.styles, using)).join('');
      search.closest('.picker-search').hidden = draw.styles.length <= 6 && !query;
    }
    const {places, flip, arrange, toggle, rename, makeGroup, lift} = layerSort({ctx, list, tree, commit: next => api.arrangeStyles(next), paint, groupName});
    const again = () => { swipe.dispose(); d.close(); pickStyle(); };
    paint();
    afterCover = () => { if (d.live !== false) paint(); };
    leaveList = () => { swipe.dispose(); d.close(); };
    watchCovers(list);
    // The one in use in sight, in a long list.
    const on = list.querySelector('.style-on'), box = list.closest('.sheet-body');
    if (on && box && !on.closest('[data-closed]')) { const top = on.getBoundingClientRect().top - box.getBoundingClientRect().top; if (top > box.clientHeight * .7) box.scrollTop += top - box.clientHeight / 3; }
    async function rowAction(key, id) {
      try {
        if (id.startsWith('g:')) {
          const gid = id.slice(2), entry = groupOf(gid);
          if (!entry) return;
          if (key === 'rename') rename(gid);
          else if (key === 'ungroup') arrange(tree().flatMap(e => e.group?.id === gid ? e.styles.map(s => ({style: s})) : [e]));
          else if (key === 'delete') {
            if (entry.styles.length >= all().length) throw Error('至少要留一個畫風');
            if (!await ctx.confirm(`刪除組「${entry.group.name}」？`, `裡面的 ${entry.styles.length} 個畫風會一起刪掉。只想拆開組，用「解散」。`)) return;
            api.deleteStyles(entry.styles); render(); again();
          }
          return;
        }
        const target = all().find(x => x.id === id);
        if (!target) return;
        if (key === 'edit') { swipe.dispose(); d.close(); editStyle(target); }
        else if (key === 'copy') {
          const before = places();
          api.saveStyle({name: (target.name + ' 副本').slice(0, 40), artist: target.artist, positive: target.positive, negative: target.negative, params: target.params, cover: target.cover, after: target.id});
          flip(paint, before);
          ctx.notify('複製好了');
        } else if (key === 'delete' && await ctx.confirm(`刪除畫風「${target.name}」？`, '其他畫風保留。')) { api.deleteStyle(id); render(); again(); }
      } catch (error) { ctx.notify(error.message, {error: true}); }
    }
    function previewImport(pack) {
      const single = !pack.grouped && pack.styles.length === 1, item = pack.styles[0];
      const prompts = single ? [['畫師串',item.artist],['正向提示詞',item.positive],['負向提示詞',item.negative]] : [];
      const binding = item?.params;
      const params = single && binding ? [api.drawCatalog?.modelNames?.[binding.model] || binding.model,
        `${binding.steps} 步`, `CFG ${binding.scale}`, binding.sampler] : [];
      const summary = single ? `<dl class="style-facts">${prompts.filter(([,value]) => value).map(([label,value]) =>
        `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}
        <div><dt>繫結參數</dt><dd class="style-binding">${params.length ? params.map(value => `<span>${esc(value)}</span>`).join('') : '未繫結'}</dd></div></dl>`
        : `<p class="style-pack-count">${pack.styles.length} 個畫風 · ${pack.styles.filter(s => s.params).length} 個已繫結參數</p>`
          + pack.styles.map(s => `<div class="setting-row">${esc(s.name)}</div>`).join('');
      const pane = ctx.dialog('匯入「' + pack.name + '」',
        `<div class="style-info-fields" tabindex="0">${summary}</div><div class="style-info-footer">${btn('confirm-import', '匯入為新畫風', 'primary')}</div>`, {over:true});
      pane.overlay.classList.add('style-detail');
      pane.overlay.querySelector('.sheet-header h2')?.insertAdjacentHTML('beforebegin',
        `<span class="style-detail-icon" aria-hidden="true">${icon(single ? 'paint' : 'layers')}</span>`);
      pane.body.onclick = e => {
        if (!e.target.closest('[data-action=confirm-import]')) return;
        try {
          const count = api.importStylePack(pack);
          pane.close(); swipe.done(); paint(); render();
          ctx.notify('已匯入 ' + count + ' 個畫風');
        } catch (error) { ctx.notify(error.message, {error:true}); }
      };
    }
    const chooser = d.body.querySelector('[data-pack-file]');
    chooser.onchange = async () => {
      const file = chooser.files?.[0];
      chooser.value = '';
      if (!file) return;
      try {
        if (file.size > 16*1024*1024) throw Error('畫風包超過 16 MB，請分組匯入');
        const pack = readStylePack(JSON.parse(await file.text()));
        if (d.live !== false) previewImport(pack);
      } catch (error) { ctx.notify(error instanceof SyntaxError ? '檔案不是有效的 JSON 畫風包' : error.message, {error:true}); }
    };
    const swipe = mountSwipeList(list, {ctx,
      deliberatePick: true,
      sort: {start: (row, point) => query ? null : lift(row, point)},
      onTap: id => {
        try {
          if (id.startsWith('g:')) { toggle(id.slice(2)); return; }
          if (!all().some(item => item.id === id)) return;
          api.saveDraw({activeStyle:id});
          d.close(); render();
        } catch (error) { ctx.notify(error.message, {error:true}); }
      },
      onAction: rowAction,
      bulk: [{key:'export', label:'匯出畫風包', icon:'download'}, {key:'group', label:'建組', icon:'layers'}, {key:'delete', label:'刪除', icon:'trash', danger:true}],
      onBulk: async (key, ids) => {
        if (key === 'export') {
          const picked = new Set(stylesOf(ids));
          const items = all().filter(s => picked.has(s.id));
          if (!items.length) throw Error('所選分組裡沒有畫風');
          const group = ids.length === 1 && ids[0].startsWith('g:') ? groupOf(ids[0].slice(2)) : null;
          const pack = stylePack(group?.group.name || (items.length === 1 ? items[0].name : '所選畫風'), items, !!group || items.length > 1);
          const blob = new Blob([JSON.stringify(pack, null, 2)], {type:'application/json'});
          await saveFile(ctx.doc, blob, pack.name + '.iphonie.json');
          return;
        }
        if (key === 'group') return makeGroup(ids);
        if (key !== 'delete') return;
        const styles = stylesOf(ids);
        if (styles.length >= all().length) throw Error('至少要留一個畫風');
        if (!await ctx.confirm(`刪除這 ${styles.length} 個畫風？`, '其他畫風保留。')) return;
        api.deleteStyles(styles); render(); again();
      }});
    list.addEventListener('keydown', e => {
      if (e.target.matches('[data-style-tap]') && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault(); e.target.click();
      }
    });
    search.addEventListener('input', () => { query = norm(search.value).trim(); swipe.done(); paint(); });
    // The tile: the picture big, or adding one. A tap that was for something else (a swipe, picking rows) stops before here.
    list.addEventListener('click', e => {
      if (e.defaultPrevented) return;
      const fold = e.target.closest('[data-group-fold]');
      if (fold) {
        toggle(fold.dataset.groupFold);
        return;
      }
      const tile = e.target.closest('[data-style-cover]'), target = tile && all().find(x => x.id === tile.dataset.styleCover);
      if (!target) return;
      if (target.cover && tile.querySelector('img')) showCovers(target, tile);
      else coverSheet(target);
    });
    d.onClose?.(() => { swipe.dispose(); afterCover = () => {}; leaveList = () => {}; });
    d.overlay.addEventListener('click', e => {
      if (e.target.closest('[data-action=style-help]')) {
        ctx.dialog('畫風操作', `<div class="group pad style-controls-help">
          <p>點畫風名稱直接使用，點縮圖看效果圖。點分組名稱可展開或收起。</p>
          <p>長按拖動排序或移入、移出分組。左滑管理，右滑多選，選好後點底部的匯出圖示即可下載畫風包。</p>
          <p>用滑鼠時，右鍵管理，按 Ctrl 或 ⌘ 點選多選。</p></div>`, {over:true});
      }
      if (!e.target.closest('[data-sheet-add]')) return;
      const add = ctx.dialog('新增畫風', `<div class="pick-list">
        ${btn('create-style', icon('add') + '<span><strong>新建畫風</strong></span>', 'list-row')}
        ${btn('import-pack', icon('download') + '<span><strong>匯入畫風包</strong></span>', 'list-row')}</div>`, {over:true});
      add.body.addEventListener('click', event => {
        const action = event.target.closest('[data-action]')?.dataset.action;
        if (action === 'import-pack') { add.close(); chooser.click(); return; }
        if (action !== 'create-style') return;
        try {
          const now = style(), created = api.saveStyle({name: '新畫風 ' + (all().length + 1), artist: '', positive: now.positive, negative: now.negative});
          api.saveDraw({activeStyle: created.id});
          add.close(); d.close(); render(); editStyle(created);
        } catch (error) { ctx.notify(error.message, {error:true}); }
      });
    });
  }
  /**
   * The 效果圖 big, paging through the others in the list's order: use one from here, or change it. closeSheet: the
   * 效果圖 sheet this was opened from, which either of them is done with.
   */
  function showCovers(which, from, closeSheet = () => {}) {
    const covered = styleTree(state()).flatMap(e => e.style ? [e.style] : e.styles).filter(x => x.cover);
    openImageViewer({doc: ctx.doc, from, gallery: {items: covered.map(x => ({src: x.cover.full, alt: x.name, caption: x.name})), index: Math.max(0, covered.findIndex(x => x.id === which.id))},
      actions: [{label: '用這個', run: i => { api.saveDraw({activeStyle: covered[i].id}); closeSheet(); leaveList(); afterCover(); render(); }}, {label: '換圖', run: i => { closeSheet(); coverSheet(covered[i]); }}]});
  }
  /**
   * Adding or changing a 畫風's 效果圖: any picture, the one on show, or one drawn now with this 畫風. It opens over the list
   * (or the 畫風's page), which is there again underneath, with the new picture in place, when this one goes.
   */
  function coverSheet(which, {drawing = false} = {}) {
    const now = () => state().styles.find(x => x.id === which.id) || which;
    const d = ctx.dialog(`${now().name} · 效果圖`, '', {over: true});
    const paint = () => {
      const s = now(), picture = shownPicture();
      d.body.innerHTML = `<div class="cover-big">${s.cover ? `<button type="button" data-cover-view aria-label="看大圖"><img src="${esc(s.cover.full)}" alt="${esc(s.name)} 的效果圖"></button>` : `<div class="cover-none">${icon('image')}</div>`}</div>
        <div class="actions cover-actions">${btn('cover-pick', icon('import') + '選一張圖', 'secondary')}${picture ? btn('cover-shown', icon('image') + '用剛畫的', 'secondary') : ''}</div>
        ${field('或者用這個畫風畫一張', `<div class="music-selfhost">${input('cover-words', sample, 'text', 'autocomplete="off" spellcheck="false"')}${btn('cover-draw', icon('paint') + '畫', 'secondary small')}</div>`, '按這個畫風自己的設定畫，圖也會存進相簿。要扣 Anlas 或花錢時會先問。')}
        ${s.cover ? `<div class="actions cover-clear">${btn('cover-clear', icon('trash') + '去掉效果圖', 'text-button danger-text')}</div>` : ''}`;
    };
    const changed = message => { if (message) ctx.notify(message); afterCover(); if (d.live !== false) paint(); render(); };
    const put = async blob => { await api.setStyleCover(which.id, blob); changed(`已放到「${now().name}」的效果圖`); };
    async function drawOne(allowPaid) {
      const el = d.body.querySelector('[data-action=cover-draw]'), label = el.innerHTML, input = styleSample(state(), now(), sample);
      el.disabled = true; el.textContent = '正在畫…';
      try {
        const made = await api.generateImage({...input, allowPaid, name: '效果圖-' + now().name, label: `效果圖 · ${now().name}`});
        if (allowPaid) afterPaid();
        await put((await api.getPhoto(made.photoId))?.blob);
      } finally { if (el.isConnected) { el.disabled = false; el.innerHTML = label; } }
    }
    d.body.addEventListener('input', e => { if (e.target.dataset.field === 'cover-words') sample = e.target.value; });
    d.body.addEventListener('click', async e => {
      const el = e.target.closest('button');
      if (!el || el.disabled) return;
      try {
        if (el.matches('[data-cover-view]')) showCovers(now(), el, () => d.close());
        // The picker takes this sheet's place: when it is done the list is what is there, with the new picture.
        else if (el.dataset.action === 'cover-pick') { const blob = await pickPicture(ctx, api, '選一張當效果圖'); if (blob) await put(blob); }
        else if (el.dataset.action === 'cover-shown') { el.disabled = true; try { await put(await shownPicture()); } finally { el.disabled = false; } }
        else if (el.dataset.action === 'cover-clear') { api.clearStyleCover(which.id); changed('去掉了'); }
        else if (el.dataset.action === 'cover-draw') {
          if (!api.drawReady()) throw Error(api.drawMissing());
          if (api.drawQuote(styleSample(state(), now(), sample).params).free !== false) return await drawOne(false);
          // The question takes this sheet's place too: it comes back for the drawing.
          const ask = api.paidPrompt(), yes = await ctx.confirm(ask.title, ask.text);
          coverSheet(which, {drawing: yes});
        }
      } catch (error) { ctx.notify(error.message, {error: true}); }
    });
    paint();
    // The big picture's file is gone: as with no picture, and adding one still works.
    d.body.addEventListener('error', e => { if (e.target.closest?.('.cover-big')) e.target.closest('.cover-big').innerHTML = `<div class="cover-none">${icon('image')}</div>`; }, true);
    if (drawing) drawOne(true).catch(error => ctx.notify(error.message, {error: true}));
  }
  /** A style (the one in use unless another is given), in a sheet: saved with its button, left as it was when the sheet is closed. */
  function editStyle(which = style()) {
    const s = {...which};
    const d = ctx.dialog('畫風', `<div class="style-edit-cover" data-edit-cover></div>${field('名字', input('name', s.name, 'text', 'maxlength="40"'))}
      ${field('畫師串', textArea('artist', s.artist, 'class="code" rows="3" placeholder="例如 artist:wlop, artist:ciloranko"'), '正文出圖和這裡單獨生圖都會帶上畫風。每個引擎記住自己用的畫風；GPT 不讀畫師串和固定負面。')}
      ${field('固定正面', textArea('positive', s.positive, 'class="code" rows="3"'))}
      ${field('固定負面', textArea('negative-fixed', s.negative, 'class="code" rows="3"'))}
      ${s.params ? field('NovelAI 參數', `<p class="style-param-line">${esc(line(s.params))}</p>`, '這個畫風記住的模型、步數、CFG、取樣器和噪聲排程。選這個畫風時自動換上；它在用的時候，在繪圖裡改這些參數會記到它身上。尺寸和種子是每張圖自己的，不跟畫風走。') : ''}
      <div class="actions">${btn('save-style', '儲存畫風', 'primary')}</div>`);
    // Its 效果圖 changes at once, whatever becomes of the rest.
    const tile = () => { const now = state().styles.find(x => x.id === s.id) || s; d.body.querySelector('[data-edit-cover]').innerHTML = `${coverTile(now)}<span><strong>效果圖</strong><small>${now.cover ? '點圖看大圖、換圖' : '點一下加一張，列表裡一眼能認出它'}</small></span>`; };
    tile();
    watchCovers(d.body);
    const before = afterCover;
    afterCover = () => { before(); if (d.live !== false) tile(); };
    d.onClose?.(() => { afterCover = before; });
    d.body.addEventListener('input', e => { const key = e.target.dataset.field; if (key) s[key === 'negative-fixed' ? 'negative' : key] = e.target.value; });
    d.body.addEventListener('click', e => {
      const art = e.target.closest('[data-style-cover]');
      if (art) { const now = state().styles.find(x => x.id === s.id) || s; if (now.cover && art.querySelector('img')) showCovers(now, art); else coverSheet(now); return; }
      if (!e.target.closest('[data-action=save-style]')) return;
      if (!s.name.trim()) { ctx.notify('請填寫畫風名字'); return; }
      try { api.saveStyle(s); d.close(); render(); ctx.notify('畫風已儲存'); } catch (error) { ctx.notify(error.message, {error: true}); }
    });
  }


  return {pickStyle, editStyle};
}

/**
 * 當效果圖 from the 相簿: which 畫風 this picture goes on. The one it was drawn with (by the 畫師串 in its words) comes first,
 * so that is one tap. words: what is known about the picture.
 */
export function coverFromAlbum(ctx, blob, words = '') {
  const {api} = ctx, draw = () => api.getState().draw;
  const row = (s, note = '') => `<button type="button" class="list-row style-row cover-choice" data-cover-for="${esc(s.id)}"><span class="style-cover">${coverArt(s)}</span><span><strong>${esc(s.name)}</strong><small class="mono picker-preview">${esc(note || s.artist || '沒有畫師串')}</small></span></button>`;
  const d = ctx.dialog('放到哪個畫風', `<div class="style-picker"><div class="picker-search" hidden><input type="search" data-cover-search aria-label="搜尋畫風、畫師串" placeholder="搜尋畫風、畫師串…" autocomplete="off"></div><div data-cover-list></div></div>`);
  const list = d.body.querySelector('[data-cover-list]'), search = d.body.querySelector('[data-cover-search]');
  const paint = query => {
    const all = styleTree(draw()).flatMap(e => e.style ? [e.style] : e.styles), guess = styleOfWords(draw(), words);
    const found = query ? all.filter(s => norm(s.name + ' ' + s.artist).includes(query)) : all;
    list.innerHTML = (!query && guess ? row(guess, '這張圖就是用它畫的') : '') + (found.filter(s => query || s.id !== guess?.id).map(s => row(s)).join('') || (query ? '<p class="hint">沒有匹配的畫風</p>' : ''));
    search.closest('.picker-search').hidden = all.length <= 6 && !query;
  };
  paint('');
  watchCovers(list);
  search.addEventListener('input', () => paint(norm(search.value).trim()));
  list.addEventListener('click', async e => {
    const el = e.target.closest('[data-cover-for]');
    if (!el || el.disabled) return;
    el.disabled = true;
    try { await api.setStyleCover(el.dataset.coverFor, blob); ctx.notify(`已放到「${draw().styles.find(s => s.id === el.dataset.coverFor)?.name || '畫風'}」的效果圖`); d.close(); }
    catch (error) { ctx.notify(error.message, {error: true}); el.disabled = false; }
  });
}
