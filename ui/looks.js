// 我的主題 in 設定: how the phone looks (配色, 桌布, 圖示) kept as a set and put on again with a tap, and the same set as one
// file to give someone (core/looks.js). A theme holds its own pictures, made small and with nothing but the picture in them,
// so the album can be tidied whatever the themes are. Nothing is lost by putting one on: how the phone looked, not kept
// yet, is kept first.
import {esc, btn, field, input, heading, help, groupTitle, size} from './common.js';
import {icon} from './icons.js';
import {APPS} from './apps.js';
import {swipeRow, mountSwipeList} from './swipe-list.js';
import {saveFile, shareFile, canShareFiles} from '../download.js';
import {themePicture} from '../core/thumbnail.js';
import {cleanTheme} from '../core/theme-colors.js';
import {LOOK_MOST, WALLPAPER_FIT, ICON_FIT, readLookFile, writeLookFile, exportLook, lookParts, lookPatch, wholeLook, wornLook, lookKept, defaultLookPatch} from '../core/looks.js';
import {lookShot} from './look-shot.js';

const HELP = '把現在手機的配色、桌布和圖示存成一套，隨時一點就換回來。也能匯出成一個檔案發給別人，對方在這裡匯入就是同一套。\n版本不一樣也能用：圖示是按 App 認的，不是按位置。對方這個版本沒有的 App，圖示先留著，更新外掛後自動用上；主題裡沒做的 App 用預設圖示。\n點開一個主題，配色、桌布、圖示三個按鈕可以點掉：只換或者只匯出其中幾樣。\n換主題前，沒存過的樣子會自動存一份，不會丟。\n存下來的圖片會縮小，拍攝地點、出圖參數這些不會帶上。想自己做：解壓匯出的檔案，把 icons 裡的圖換掉再壓縮回 zip，裡面的 README.txt 寫了怎麼命名。\n左滑一行能改名、匯出和刪除，右滑能多選。';
const FILE_TYPES = '.zip,application/zip,application/x-zip-compressed,.json,application/json';
const APP_NAMES = Object.entries(APPS).map(([id, app]) => [id, app.name]);
const NAMES = Object.fromEntries(APP_NAMES.map(([id, name]) => [name, id]));
const EXT = {'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif'};
const PARTS = [['colors', '配色'], ['wallpaper', '桌布'], ['icons', '圖示']];
const ROW_ACTIONS = [{key: 'rename', label: '改名', icon: 'edit'}, {key: 'export', label: '匯出', icon: 'download'}, {key: 'delete', label: '刪除', icon: 'trash', danger: true}];
const pad = n => String(n).padStart(2, '0');
const iconCount = look => Object.values(look.icons || {}).filter(one => one.file).length;
const facts = look => [look.author && '作者 ' + look.author, iconCount(look) && iconCount(look) + ' 個圖示', look.size && size(look.size)].filter(Boolean).join(' · ');
const fileNameOf = look => `ST-iPhonie 主題 ${look.name}`;
/** What to say before a theme goes on: which apps have the default icon, which of its icons this version cannot show yet. */
function notesOf(look) {
  const out = [], icons = look.icons || {};
  if (Object.keys(icons).length) {
    const plain = Object.keys(APPS).filter(app => !icons[app]).map(app => APPS[app].name);
    if (plain.length) out.push(`${plain.slice(0, 5).join('、')}${plain.length > 5 ? ` 等 ${plain.length} 個 App` : ''} 沒有做圖示，用預設的。`);
    const later = Object.keys(icons).filter(app => !APPS[app]).length;
    if (later) out.push(`還帶了 ${later} 個新版本才有的 App 的圖示，更新外掛後自動用上。`);
  }
  if (look.fixed) out.push(`有 ${look.fixed} 處看不清的顏色自動調了。`);
  if (look.skipped) out.push(`有 ${look.skipped} 張圖用不了，沒放進去。`);
  return out;
}

export function looksPage({ctx, v}) {
  const {api, win, doc} = ctx;
  let left = true, phone = null, list = [], urls = [], swipe = null;
  const live = fn => (...args) => { if (!left) return fn(...args); };
  const newId = () => `looks:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const urlOf = blob => { const url = win.URL.createObjectURL(blob); urls.push(url); return url; };
  const letGo = () => { for (const url of urls) win.URL.revokeObjectURL(url); urls = []; };
  async function pluginVersion() {
    try { return (await (await win.fetch(new URL('../manifest.json', import.meta.url))).json())?.version || ''; } catch { return ''; }
  }

  // ---------- making one ----------
  /** How the phone looks now, as what a theme is made from. Pictures that are in a theme already need no drawing again. */
  async function sourceOf(now) {
    const inLook = new Map(), fromLook = async id => { if (!inLook.has(id)) inLook.set(id, await api.lookFiles(id).catch(() => null)); return inLook.get(id); };
    const fromPhoto = async id => (await api.getPhoto(id).catch(() => null))?.blob || null;
    const colors = now.skin === 'custom' || now.wallpaper.key === 'custom' ? cleanTheme(now.customTheme) : null, wall = now.wallpaper;
    const source = {skin: now.skin, iconStyle: now.iconStyle, monoHue: now.monoHue ?? null, icons: {}, ...(colors ? {customTheme: colors} : {})};
    if (wall.kind === 'builtin') source.wallpaper = {key: wall.key};
    else {
      const blob = wall.kind === 'photo' ? await fromPhoto(wall.photoId) : (await fromLook(wall.id))?.wallpaper;
      source.wallpaper = blob ? {blob, done: wall.kind === 'look'} : {key: now.skin};
    }
    for (const [app, one] of Object.entries(now.icons)) {
      if (one.kind === 'glyph') { if (one.key !== 'default') source.icons[app] = {glyph: one.key}; continue; }
      const blob = one.kind === 'photo' ? await fromPhoto(one.photoId) : (await fromLook(one.id))?.icons[app]?.blob;
      if (blob) source.icons[app] = {blob, done: one.kind === 'look'};
    }
    return source;
  }
  /** A theme ready to keep: its pictures fitted, the small picture for the list, its file. redraw: pictures of one's own go in drawn anew; from a file, only when too big. */
  async function makeLook(source, {id = newId(), name, author = '', at = Date.now(), made = Date.now(), own = false, redraw = true}) {
    const files = [], shown = {wallpaper: null, icons: {}}, icons = {};
    let wallpaper = source.wallpaper?.key ? {key: source.wallpaper.key} : undefined, skipped = source.skipped || 0;
    if (source.wallpaper?.blob) {
      try {
        const {blob} = await themePicture(win, source.wallpaper.blob, {...WALLPAPER_FIT, redraw: redraw && !source.wallpaper.done}), file = `wallpaper.${EXT[blob.type] || 'png'}`;
        files.push({path: file, blob}); shown.wallpaper = blob; wallpaper = {file};
      } catch { skipped++; }
    }
    for (const [app, one] of Object.entries(source.icons || {})) {
      if (one.glyph) { icons[app] = {glyph: one.glyph}; continue; }
      try {
        const {blob, clear} = await themePicture(win, one.blob, {...ICON_FIT, redraw: redraw && !one.done}), file = `icons/${app}.${EXT[blob.type] || 'png'}`;
        files.push({path: file, blob}); shown.icons[app] = {blob, clear};
        icons[app] = {file, ...(clear ? {clear: true} : {})};
      } catch { skipped++; }
    }
    const look = {id, kind: 'look', at, updatedAt: Date.now(), made, name, author, ...(own ? {own} : {}), ...(source.skin ? {skin: source.skin} : {}), ...(source.customTheme ? {customTheme: source.customTheme} : {}), ...(wallpaper ? {wallpaper} : {}), ...(source.iconStyle ? {iconStyle: source.iconStyle, monoHue: source.monoHue ?? null} : {}), icons};
    const thumb = await lookShot(win, look, shown).catch(() => null);
    if (thumb) files.push({path: `preview.${EXT[thumb.type] || 'png'}`, blob: thumb});
    const blob = await writeLookFile(look, files, {version: await pluginVersion(), names: APP_NAMES});
    return {...look, size: blob.size, blob, ...(thumb ? {thumb} : {}), ...(skipped ? {skipped} : {}), ...(source.fixed ? {fixed: source.fixed} : {})};
  }
  /** Kept as a theme: what is said once about it does not stay. */
  const keep = ({skipped, fixed, ...look}) => api.saveLook(look);
  /** How the phone looks now, made into a theme and worn: it no longer leans on the album. */
  async function keepPhone({id, name, author, at, own = true}) {
    const now = await api.getPhone(), look = await makeLook(await sourceOf(now), {...(id ? {id} : {}), name, author, ...(at ? {at} : {}), own});
    await keep(look);
    await api.savePhone(lookPatch(look, now));
    return look;
  }
  /** Before another look goes on: this one, unless it is kept or there is nothing of one's own in it. */
  async function keepBefore() {
    const now = await api.getPhone();
    if (lookKept(now, await api.listLooks())) return;
    const d = new Date();
    await keep(await makeLook(await sourceOf(now), {name: `之前的樣子 ${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`, own: true}));
  }
  async function wear(look, parts) {
    await keepBefore();
    await api.savePhone(lookPatch(look, await api.getPhone(), parts));
  }

  // ---------- the page ----------
  async function load() { [phone, list] = await Promise.all([api.getPhone(), api.listLooks()]); }
  function render() {
    if (left || !phone) return;
    swipe?.dispose(); swipe = null;
    letGo();
    const current = wornLook(phone, list), from = current ? null : list.find(look => look.id === phone.look?.id);
    const buttons = current ? (wholeLook(current) ? '' : btn('look-save', '存成新主題', 'secondary')) + btn('look-open-current', icon('download') + '匯出', 'secondary')
      : from ? btn('look-update', '儲存改動', 'primary') + btn('look-save', '存成新主題', 'secondary')
      : btn('look-save', '存成主題', 'primary');
    v.draw(heading('我的主題', help(HELP), 'My Themes')
      + `<div class="group pad look-now"><div class="look-now-text"><strong>${current ? esc(current.name) : from ? `${esc(from.name)}（改過）` : '現在的樣子'}</strong><small>${current ? '正在用' : from ? '改動還沒存' : '還沒存下來'}</small></div><div class="actions">${buttons}</div></div>`
      + (list.length ? groupTitle('存下來的') + `<div class="group look-list" data-look-list>${list.map(look => swipeRow(look.id, `<div class="list-row look-row"><span class="look-thumb">${look.thumb ? `<img src="${esc(urlOf(look.thumb))}" alt="">` : ''}</span><span class="look-row-text"><strong>${esc(look.name)}</strong><small>${esc(facts(look))}</small></span>${look === current ? `<span class="look-on" aria-label="正在用">${icon('check')}</span>` : ''}</div>`, ROW_ACTIONS, {label: look.name})).join('')}</div>` : '')
      + `<div class="actions"><label class="secondary file-button">${icon('import')}匯入主題<input type="file" data-look-file accept="${FILE_TYPES}" aria-label="選主題檔案"></label></div>`
      + `<div class="actions">${btn('look-reset', '恢復預設的樣子', 'text-button')}</div>`);
    const rows = v.root.querySelector('[data-look-list]');
    if (rows) swipe = mountSwipeList(rows, {ctx,
      onTap: id => { const look = list.find(x => x.id === id); if (look) lookSheet(look); },
      onAction: (key, id) => { const look = list.find(x => x.id === id); if (look) rowAction(key, look).catch(error => ctx.notify(error.message, {error: true})); },
      bulk: [{key: 'delete', label: '刪除', icon: 'trash', danger: true}],
      onBulk: async (key, ids) => { if (key === 'delete') await deleteMany(ids); }});
  }
  async function again() { await load(); render(); }
  async function rowAction(key, look) {
    if (key === 'rename') renameSheet(look);
    else if (key === 'export') await saveLookFile(look, lookParts(look));
    else if (key === 'delete') await deleteMany([look.id]);
  }
  async function deleteMany(ids) {
    const names = list.filter(look => ids.includes(look.id));
    if (!names.length || !await ctx.confirm(names.length > 1 ? `刪除這 ${names.length} 個主題？` : `刪除「${names[0].name}」？`, '它的桌布和圖示也一起刪掉，相簿裡的照片不受影響。想留著可以先匯出。')) return;
    let gone = 0, inUse = 0;
    for (const look of names) { try { await api.deleteLook(look.id); gone++; } catch { inUse++; } }
    await again();
    ctx.notify(inUse ? `${gone ? `刪了 ${gone} 個，` : ''}正在用的不能刪，先換一個主題` : '已刪除', {error: !gone});
  }
  /** The file to give away, the parts asked for. */
  async function fileFor(look, parts) {
    const full = look.blob ? look : await api.getLook(look.id);
    if (!full?.blob) throw Error('這個主題已經不在了');
    return exportLook(full, parts, {version: await pluginVersion(), names: APP_NAMES});
  }
  const saveLookFile = async (look, parts) => ctx.notify('已下載 ' + await saveFile(doc, await fileFor(look, parts), fileNameOf(look)));

  // ---------- its sheet ----------
  /** A theme: what it looks like, which parts go with it, and what to do with it. fresh: it came from a file just now, kept only when asked. */
  function lookSheet(look, {fresh = false} = {}) {
    const has = lookParts(look), parts = {...has}, picture = look.thumb ? win.URL.createObjectURL(look.thumb) : '', shown = PARTS.filter(([key]) => has[key]);
    const worn = !fresh && wornLook(phone, list)?.id === look.id, notes = notesOf(look), share = !fresh && canShareFiles(win);
    const d = ctx.dialog(look.name, `<div class="look-sheet">${picture ? `<img class="look-shot" src="${esc(picture)}" alt="">` : ''}
      ${facts(look) ? `<p class="look-facts">${esc(facts(look))}</p>` : ''}
      ${shown.length > 1 ? `<div class="look-chips" role="group" aria-label="包含哪些">${shown.map(([key, label]) => `<button type="button" class="combo-chip" data-look-part="${key}" aria-pressed="true">${label}</button>`).join('')}</div>` : ''}
      ${notes.map(note => `<p class="hint">${esc(note)}</p>`).join('')}
      <div class="actions look-sheet-actions">${worn ? '<span class="look-worn">' + icon('check') + '正在用</span>' : btn('use', '用這個主題', 'primary')}${fresh ? btn('keep', '只存下來', 'secondary') : btn('export', icon('download') + '匯出', 'secondary')}${share ? btn('share', icon('share') + '分享', 'secondary') : ''}</div>
      ${fresh ? '' : `<div class="actions look-sheet-more">${btn('rename', '改名', 'text-button')}${btn('delete', '刪除', 'text-button')}</div>`}</div>`);
    if (picture) d.onClose(() => win.URL.revokeObjectURL(picture));
    const any = () => Object.values(parts).some(Boolean);
    d.body.addEventListener('click', async e => {
      const part = e.target.closest('[data-look-part]');
      if (part) {
        parts[part.dataset.lookPart] = !parts[part.dataset.lookPart];
        part.setAttribute('aria-pressed', String(parts[part.dataset.lookPart]));
        for (const el of d.body.querySelectorAll('[data-action=use],[data-action=keep],[data-action=export],[data-action=share]')) el.disabled = !any();
        return;
      }
      const el = e.target.closest('[data-action]');
      if (!el || el.disabled || !any()) return;
      el.disabled = true;
      try {
        switch (el.dataset.action) {
          case 'use':
            el.textContent = '正在換……';
            if (fresh) await keep(look);
            await wear(look, parts);
            d.close();
            await again();
            ctx.notify('換好了');
            break;
          case 'keep': await keep(look); d.close(); await again(); ctx.notify('存下來了'); break;
          case 'export': await saveLookFile(look, parts); break;
          case 'share': await shareFile(doc, await fileFor(look, parts), fileNameOf(look)); break;
          case 'rename': renameSheet(look, d); break;
          case 'delete': d.close(); await deleteMany([look.id]); break;
        }
      } catch (error) { ctx.notify(error.message, {error: !/已取消/.test(error.message)}); }
      finally { if (el.isConnected) { el.disabled = false; if (el.dataset.action === 'use') el.textContent = '用這個主題'; } }
    });
    return d;
  }
  function nameFields(name, author) {
    return field('名字', input('look-name', name, 'text', 'maxlength="40" autocomplete="off"')) + field('作者', input('look-author', author, 'text', 'maxlength="40" autocomplete="off" placeholder="可以不填，發給別人時會顯示"'));
  }
  function renameSheet(look, under = null) {
    const d = ctx.dialog('改名', `${nameFields(look.name, look.author || '')}<div class="actions"><button type="button" class="primary" data-action="go">好</button></div>`, {over: !!under});
    d.body.addEventListener('click', async e => {
      const go = e.target.closest('[data-action=go]');
      if (!go) return;
      go.disabled = true;
      try {
        const name = d.body.querySelector('[data-field=look-name]').value, author = d.body.querySelector('[data-field=look-author]').value;
        await api.renameLook(look.id, {name, author});
        d.close();
        under?.close();
        await again();
      } catch (error) { go.disabled = false; ctx.notify(error.message, {error: true}); }
    });
  }
  /** 存成主題: a name, and it is kept; its sheet then has the 匯出. */
  function saveSheet() {
    const named = list.find(look => look.own && look.author)?.author || '', first = phone.skin === 'custom' && phone.customTheme?.name || '我的主題';
    const d = ctx.dialog('存成主題', `${nameFields(first, named)}<div class="actions"><button type="button" class="primary" data-action="go">存下來</button></div>`);
    d.body.addEventListener('click', async e => {
      const go = e.target.closest('[data-action=go]');
      if (!go) return;
      const name = d.body.querySelector('[data-field=look-name]').value.trim(), author = d.body.querySelector('[data-field=look-author]').value.trim();
      if (!name) { ctx.notify('要有名字'); return; }
      go.disabled = true; go.textContent = '正在存……';
      try {
        const look = await keepPhone({name, author});
        d.close();
        await again();
        lookSheet(list.find(row => row.id === look.id) || look);
      } catch (error) { go.disabled = false; go.textContent = '存下來'; ctx.notify(error.message, {error: true}); }
    });
  }

  // ---------- on the page ----------
  v.on('change', '[data-look-file]', live(async el => {
    const file = el.files?.[0];
    if (!file) return;
    el.value = '';
    el.disabled = true;
    try {
      if (file.size > LOOK_MOST) throw Error('這個檔案太大了，不像主題檔案');
      ctx.notify('正在讀主題……');
      const read = await readLookFile(new Uint8Array(await file.arrayBuffer()), {fileName: file.name, names: NAMES});
      await load();
      const have = read.id ? list.find(look => look.id === read.id) : null;
      // The same file again is the one already here; another version of it comes as one more.
      if (have && have.made === read.made) { lookSheet(have); return; }
      lookSheet(await makeLook(read, {...(read.id && !have ? {id: read.id} : {}), name: read.name, author: read.author, ...(read.made ? {made: read.made} : {}), redraw: false}), {fresh: true});
    } catch (error) { ctx.notify(error.message, {error: true}); }
    finally { if (el.isConnected) el.disabled = false; }
  }));
  v.on('click', '[data-action^=look-]', live(async el => {
    try {
      switch (el.dataset.action) {
        case 'look-save': saveSheet(); break;
        case 'look-open-current': { const look = wornLook(phone, list); if (look) lookSheet(look); break; }
        case 'look-update': {
          const from = list.find(look => look.id === phone.look?.id);
          if (!from) break;
          await v.busy(el, () => keepPhone({id: from.id, name: from.name, author: from.author, at: from.at, own: from.own}));
          await again();
          ctx.notify('改動存好了');
          break;
        }
        case 'look-reset': {
          if (!await ctx.confirm('恢復預設的樣子？', '配色、桌布和圖示都換回預設。現在的樣子沒存過的話，會先存下來。')) break;
          await keepBefore();
          await api.savePhone(defaultLookPatch(await api.getPhone()));
          await again();
          ctx.notify('換回來了');
          break;
        }
      }
    } catch (error) { ctx.notify(error.message, {error: true}); }
  }));
  return {
    async start() { left = false; await again(); },
    render,
    /** Something came from another device. */
    synced() { if (!left) again().catch(() => {}); },
    leave() { left = true; swipe?.dispose(); swipe = null; letGo(); }
  };
}
