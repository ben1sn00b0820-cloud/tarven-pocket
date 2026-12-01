// 音效: ambience and sound effects for the story. The switch and the volumes, the sounds the story asked for that the
// library has none of (缺的聲音: upload one, or have ElevenLabs make it), and the library by name: each name can have
// several versions (played in turn), an ambience a 底子 that loops and 點綴 now and then. Playing happens in the tavern
// page (host-sounds.js); this app only keeps the library.
import {createView, esc, btn, field, input, select, toggle, heading, groupTitle, empty, size, help} from './common.js';
import {swipeRow, mountSwipeList} from './swipe-list.js';
import {icon} from './icons.js';
import {saveFile} from '../download.js';
import {KIND_NAMES, SOUND_SOURCES, soundName} from '../core/sounds.js';
import {sfxMakeSheet} from './sounds-make.js';

const KINDS = [['sfx', '音效'], ['ambience|bed', '氛圍音 · 底子'], ['ambience|dot', '氛圍音 · 點綴']];
const STRENGTH_CHOICES = [['', '不分輕重'], ['輕', '輕'], ['重', '重']];
const kindValue = r => r.type === 'ambience' ? 'ambience|' + (r.layer === 'dot' ? 'dot' : 'bed') : 'sfx';
const kindPatch = value => { const [type, layer = ''] = String(value).split('|'); return {type, layer}; };
const baseName = file => soundName(String(file?.name || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')) || '新聲音';

export function soundsApp(ctx) {
  const {api} = ctx, v = createView(ctx, 'sounds');
  let rows = [], missing = [], pack = null, epoch = 0, uploadFor = null, query = '', pickingMissing = false;
  const state = () => api.getState().sounds;
  const live = () => { try { return api.soundState?.() || null; } catch { return null; } };
  const elevenKey = () => !!api.keyStatus?.('eleven');

  function names(type) {
    const groups = new Map();
    for (const r of rows.filter(r => r.type === type)) { if (!groups.has(r.name)) groups.set(r.name, []); groups.get(r.name).push(r); }
    return [...groups].sort((a, b) => a[0].localeCompare(b[0], 'zh'));
  }
  function nameRow([name, list]) {
    const sources = [...new Set(list.map(r => SOUND_SOURCES[r.source]))].join(' · ');
    const layers = list[0].type === 'ambience' ? ` · 底子 ${list.filter(r => r.layer !== 'dot').length} · 點綴 ${list.filter(r => r.layer === 'dot').length}` : '';
    return `<button class="list-row" data-action="open-name" data-type="${esc(list[0].type)}" data-name="${esc(name)}"${query && !name.includes(query) ? ' hidden' : ''}><span><strong>${esc(name)}</strong><small>${list.length} 個版本${layers} · ${esc(sources)}</small></span>${icon('next')}</button>`;
  }
  async function render() {
    const ticket = ++epoch;
    const [all, gone, shipped] = await Promise.all([api.listSounds(), api.soundMissing(), api.packInfo?.().catch(() => null)]);
    if (v.disposed || ticket !== epoch) return;
    rows = all; missing = gone; pack = shipped;
    const s = state(), now = live(), key = elevenKey();
    const playing = now?.ambience ? `<span><strong>≋ ${esc(now.ambience)}</strong><small>正在放的氛圍音</small></span>${btn('stop-ambience', icon('stop') + '停', 'secondary small')}`
      : now?.waiting ? `<span><strong>≋ ${esc(now.waiting)}</strong><small>點一下酒館頁面就開始放（瀏覽器要先點一下才允許出聲）</small></span>`
      : '<span><strong>沒有氛圍音</strong><small>劇情寫了氛圍音就會在這裡顯示</small></span>';
    const making = now?.making?.length ? `<p class="hint" role="status">正在生成：${now.making.map(esc).join('、')}……</p>` : '';
    const percent = value => Math.round((value ?? 0) * 100);
    const slider = (keyName, label, value) => `<div class="field"><div class="meter-label"><span>${label}</span><output>${percent(value)}%</output></div><input class="slider" type="range" min="0" max="100" step="5" value="${percent(value)}" data-volume="${keyName}" aria-label="${label}"></div>`;
    v.draw(heading('音效', btn('sound-tools', icon('more'), 'round-button', 'aria-label="匯入、匯出音效包"'), `Ambience · ${rows.length} 個聲音`)
      + `<div class="group">${toggle('enabled', '正文音效', s.enabled, '開啟後，劇情模型會在正文裡寫氛圍音和音效的標籤，外掛按讀的速度放出來；開著朗讀時跟著臺詞走。標籤發給模型前會去掉，舊樓層不佔上下文；每次只多一段說明和聲音名單。聲音庫是空的、也沒開 ElevenLabs 生成時，什麼都不加。')}
        ${s.enabled ? `<div class="list-row static">${playing}</div>${slider('ambienceVolume', '氛圍音音量', s.ambienceVolume)}${slider('sfxVolume', '音效音量', s.sfxVolume)}
        ${toggle('tapOnly', '只在點的時候放', s.tapOnly, '開啟後，音效和氛圍音都不再跟著讀的速度、朗讀或換聊天自己放，只有點正文裡的 ♪ 才放；點氛圍音的 ♪ 開始迴圈，再點一次停下。')}
        ${toggle('vary', '每次放得稍有不同', s.vary, '同一個聲音每次稍微快一點或慢一點、輕一點或響一點；氛圍音每次從不同的地方開始。聽起來不像同一段錄音反覆放。')}` : ''}</div>${making}`
      + groupTitle('ElevenLabs 生成')
      + `<div class="group">${toggle('generate', '缺的聲音讓 ElevenLabs 做', s.generate, '劇情寫了聲音庫裡沒有的聲音時，模型會附一句英文描述，ElevenLabs 照著做出來存進聲音庫，下次直接用。會用掉 ElevenLabs 的額度。')}
        ${s.generate ? `${field('每個聲音最多做幾個版本', select('versions', s.versions, [1, 2, 3, 4, 5].map(n => [n, n + ' 個'])), '只有 ElevenLabs 做的聲音會補新版本：不到這個數時，偶爾再做一個，以後輪流放，聽不膩。你自己傳的聲音不會花額度。')}
          ${key ? '' : '<p class="hint">還沒有填 ElevenLabs 的金鑰：在引擎 App 的 ElevenLabs 裡填好才能生成。</p>'}` : ''}</div>`
      + (pack?.count ? groupTitle('自帶音效包') + `<div class="group">${toggle('pack', `用自帶的聲音（${pack.names} 個名字）`, s.pack !== false, '外掛裡帶了一套 Freesound 上的 CC0 聲音（雨夜、海邊、篝火、敲門、腳步、翻書……），直接從外掛資料夾裡放，不佔瀏覽器的空間。關掉後劇情只用你自己的聲音和 ElevenLabs 做的。')}
        ${pack.hidden ? `<div class="list-row static"><span><strong>拿掉了 ${pack.hidden} 個自帶聲音</strong><small>拿掉的只是不用了，隨時能找回</small></span>${btn('pack-restore', '找回', 'secondary small')}</div>` : ''}</div>` : '')
      + (missing.length ? groupTitle('缺的聲音', `<small>${missing.length}</small>`) + `<div class="group">${missing.map(m => `<div class="list-row static sound-missing"><span><strong>${esc(m.name)}</strong><small>${KIND_NAMES[m.type]} · 想用過 ${m.count} 次${m.describe ? ' · ' + esc(m.describe) : ''}</small></span><span class="row-actions">${btn('missing-upload', icon('import'), 'icon-button', `data-type="${esc(m.type)}" data-name="${esc(m.name)}" aria-label="上傳「${esc(m.name)}」"`)}${key ? btn('missing-make', icon('star'), 'icon-button', `data-type="${esc(m.type)}" data-name="${esc(m.name)}" data-describe="${esc(m.describe)}" aria-label="讓 ElevenLabs 做「${esc(m.name)}」"`) : ''}${btn('missing-dismiss', icon('close'), 'icon-button', `data-type="${esc(m.type)}" data-name="${esc(m.name)}" aria-label="不要「${esc(m.name)}」"`)}</span></div>`).join('')}</div>` : '')
      + `<div class="actions">${`<label class="primary file-button">${icon('add')}新增聲音<input type="file" data-sound-file multiple accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac,.opus,.webm" aria-label="選擇聲音檔案"></label>`}${key ? btn('make-new', icon('star') + 'ElevenLabs 做一個', 'secondary') : ''}</div>`
      + (rows.length > 12 || query ? `<input class="search sound-search" data-sound-search data-param="sound-search" type="search" placeholder="找聲音（按名字）" value="${esc(query)}" aria-label="找聲音">` : '')
      + (rows.length
        ? ['ambience', 'sfx'].map(type => { const list = names(type); return list.length ? groupTitle(KIND_NAMES[type], `<small>${list.length}</small>`) + `<div class="group">${list.map(nameRow).join('')}</div>` : ''; }).join('')
        : empty('聲音庫還是空的', '新增自己的聲音檔案（雨聲、敲門聲……起好名字），或者開啟 ElevenLabs 生成。名字就是劇情裡寫的名字，同一個名字可以放好幾個版本。', 'music')));
    filterNames();
  }

  // ---------- One name: its versions ----------
  function openName(type, name) {
    const list = rows.filter(r => r.type === type && r.name === name);
    if (!list.length) return render();
    const own = list.filter(r => r.source !== 'pack');
    const about = '這是自帶的聲音：劇情裡寫這個名字就會放。不喜歡哪個版本可以拿掉，也可以自己再加一個版本。\n\n'
      + '氛圍音的底子一直迴圈（雨聲、海浪），點綴偶爾在左邊或右邊響一下（雷聲、鳥叫）。輕重：劇情寫了「名字|輕」或「名字|重」時，先挑對應的版本，沒有就挑不分輕重的。\n\n'
      + '點一個版本試聽；左滑拿掉或刪除；右滑多選。';
    const d = ctx.dialog(name, `${own.length ? `${field('名字', input('name', name, 'text', 'maxlength="20"'), '劇情裡寫的就是這個名字。改了以後，你自己的和 ElevenLabs 做的版本一起改名（自帶的不變）。')}
      <div class="actions">${btn('rename', '改名', 'secondary')}</div>` : ''}
      ${groupTitle('版本', `${help(about)}<small>${list.length}</small>`)}
      <div class="group" data-version-list>${list.map(r => swipeRow(r.id, `<div class="sound-version" data-id="${esc(r.id)}">
        <div class="sound-version-head"><span class="disc play" aria-hidden="true">${icon('play')}</span><span><strong>${esc(SOUND_SOURCES[r.source])}${r.layer === 'dot' ? ' · 點綴' : ''}</strong><small>${r.seconds ? r.seconds + ' 秒 · ' : ''}${size(r.size)}${r.describe ? ' · ' + esc(r.describe) : ''}${r.credit ? ' · ' + esc(r.credit) : ''}</small></span></div>
        ${r.source === 'pack' ? '' : `<div class="sound-version-fields">${select('kind', kindValue(r), KINDS, `data-id="${esc(r.id)}" aria-label="種類"`)}${select('strength', r.strength, STRENGTH_CHOICES, `data-id="${esc(r.id)}" aria-label="輕重"`)}</div>`}</div>`,
        [{key: 'delete', label: r.source === 'pack' ? '拿掉' : '刪除', icon: 'trash', danger: true}], {label: SOUND_SOURCES[r.source]})).join('')}</div>
      <div class="actions"><label class="secondary file-button">${icon('add')}再加一個版本<input type="file" data-version-file multiple accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac,.opus,.webm" aria-label="選擇聲音檔案"></label>${own.length ? btn('export-name', icon('download') + '匯出', 'secondary') : ''}</div>`);
    /** Versions taken out (自帶 ones can come back from 自帶音效包). */
    const drop = async ids => {
      const packOnly = ids.every(id => id.startsWith('pack:'));
      if (!await ctx.confirm(ids.length > 1 ? `去掉這 ${ids.length} 個版本？` : packOnly ? '不用這個自帶的版本？' : '刪除這個版本？', packOnly ? '以後可以在「自帶音效包」裡找回。' : '')) return;
      await api.deleteSounds(ids);
      if (list.length <= ids.length) close(); else { d.close(); await render(); openName(type, name); }
    };
    const swipe = mountSwipeList(d.body.querySelector('[data-version-list]'), {ctx,
      onTap: async id => { try { const on = await api.soundListen?.(id); if (on === undefined) ctx.notify('在酒館裡開啟小手機才能試聽'); } catch (error) { ctx.notify(error.message || '這個聲音暫時放不出來'); } },
      onAction: (key, id) => { if (key === 'delete') drop([id]).catch(error => ctx.notify(error.message, {error: true})); },
      bulk: [{key: 'delete', label: '去掉', icon: 'trash', danger: true}], onBulk: (key, ids) => drop(ids)});
    d.onClose(() => swipe.dispose());
    const close = () => { d.close(); render(); };
    d.body.addEventListener('click', e => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      e.preventDefault();
      (async () => {
        switch (b.dataset.action) {
          case 'rename': {
            const next = soundName(d.body.querySelector('[data-field=name]').value);
            if (!next) throw Error('給聲音起個名字');
            for (const r of own) await api.updateSound(r.id, {name: next});
            ctx.notify(`改成了「${next}」`); close(); break;
          }
          case 'export-name': await download(own.map(r => r.id), name); break;
        }
      })().catch(error => ctx.notify(error.message, {error: true}));
    });
    d.body.addEventListener('change', e => {
      const el = e.target;
      (async () => {
        if (el.matches('[data-version-file]')) { const files = [...el.files]; el.value = ''; if (files.length) { d.close(); addFiles(files, {name, type, layer: list[0].layer}); } return; }
        if (!['kind', 'strength'].includes(el.dataset.field)) return;
        if (el.dataset.field === 'kind') await api.updateSound(el.dataset.id, kindPatch(el.value));
        if (el.dataset.field === 'strength') await api.updateSound(el.dataset.id, {strength: el.value});
        const rest = rows.filter(r => r.id !== el.dataset.id);
        rows = [...rest, ...(await api.listSounds()).filter(r => r.id === el.dataset.id)];
        ctx.notify('已儲存');
      })().catch(error => ctx.notify(error.message, {error: true}));
    });
  }

  // ---------- Adding files ----------
  /** Asks the name and kind of each file, then keeps them. preset: the name (and kind) they are versions of. */
  function addFiles(files, preset = null) {
    const kind = preset ? kindValue({type: preset.type, layer: preset.layer}) : 'sfx';
    const d = ctx.dialog(preset ? `給「${preset.name}」加版本` : '新增聲音', `<p class="help-copy">名字就是劇情裡寫的名字（雨夜、敲門、腳步……）。同一個名字的幾個檔案是同一個聲音的不同版本，會輪流放。氛圍音的底子一直迴圈，點綴偶爾響一下。</p>
      <div class="group">${files.map((f, i) => `<div class="sound-version" data-i="${i}"><div class="sound-version-head"><span><strong>${esc(f.name)}</strong><small>${size(f.size)}</small></span></div>
        <div class="sound-version-fields">${input('name', preset?.name || baseName(f), 'text', `maxlength="20" data-i="${i}" aria-label="名字"`)}${select('kind', kind, KINDS, `data-i="${i}" aria-label="種類"`)}${select('strength', '', STRENGTH_CHOICES, `data-i="${i}" aria-label="輕重"`)}</div></div>`).join('')}</div>
      <div class="actions">${btn('keep-files', '儲存', 'primary')}</div>`);
    d.body.addEventListener('click', e => {
      if (!e.target.closest('[data-action="keep-files"]')) return;
      e.preventDefault();
      const b = e.target.closest('button');
      v.busy(b, async () => {
        const value = (i, f) => d.body.querySelector(`[data-field="${f}"][data-i="${i}"]`).value;
        const list = files.map((file, i) => ({name: soundName(value(i, 'name')), ...kindPatch(value(i, 'kind')), strength: value(i, 'strength'), source: 'mine', blob: file}));
        if (list.some(x => !x.name)) throw Error('每個聲音都要有名字');
        await api.addSounds(list);
        d.close(); await render();
        ctx.notify(`加好了 ${list.length} 個聲音`);
      }).catch(error => ctx.notify(error.message, {error: true}));
    });
  }

  // ---------- ElevenLabs ----------
  // 「ElevenLabs 做一個聲音」: its own page (ui/sounds-make.js, 0.9.37); the library is drawn again when it shuts.
  function makeSheet({type = 'sfx', name = '', describe = ''} = {}) {
    sfxMakeSheet(ctx, {type, name, describe, onClose: () => { render().catch(() => {}); }});
  }

  // ---------- 音效包 ----------
  async function download(ids, name) {
    const blob = await api.exportSounds(ids, name);
    ctx.notify('已下載 ' + await saveFile(ctx.doc, blob, (name ? name + ' ' : '') + '音效包.json'));
  }
  function tools() {
    const d = ctx.dialog('音效包', `<p class="help-copy">音效包是一個檔案，裡面是聲音和它們的名字、種類、輕重。可以匯出給別人，也可以匯入別人分享的。</p>
      <div class="actions"><label class="secondary file-button">${icon('import')}匯入音效包<input type="file" data-pack-file accept=".json,application/json" aria-label="選擇音效包"></label>${btn('export-all', icon('download') + '匯出全部', 'secondary', rows.length ? '' : 'disabled')}</div>
      ${rows.length ? `<div class="actions">${btn('clear-all', icon('trash') + '清空聲音庫', 'danger')}</div>` : ''}`);
    d.body.addEventListener('change', e => {
      if (!e.target.matches('[data-pack-file]')) return;
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      api.importSounds(file).then(async r => { d.close(); await render(); ctx.notify(`匯入了 ${r.added} 個聲音${r.skipped ? `（${r.skipped} 個已經有了）` : ''}`); }).catch(error => ctx.notify(error.message, {error: true}));
    });
    d.body.addEventListener('click', e => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      e.preventDefault();
      (async () => {
        if (b.dataset.action === 'export-all') await download(null, '');
        if (b.dataset.action === 'clear-all') {
          if (!await ctx.confirm('清空聲音庫？', `${rows.length} 個聲音都會刪除。可以先匯出備份。`)) return;
          await api.deleteSounds(rows.map(r => r.id)); d.close(); await render(); ctx.notify('聲音庫已清空');
        }
      })().catch(error => ctx.notify(error.message, {error: true}));
    });
  }

  v.refresh = () => render();
  v.on('change', '[data-field]', async el => {
    if (el.closest('.sheet')) return;
    const key = el.dataset.field, value = el.type === 'checkbox' ? el.checked : el.value;
    if (!['enabled', 'vary', 'tapOnly', 'generate', 'versions', 'pack'].includes(key)) return;
    api.saveSounds({[key]: key === 'versions' ? Number(value) : value});
    if (key === 'enabled' && value) ctx.notify('音效開了：之後的回覆裡會有氛圍音和音效');
    // A switch that changes nothing else on the page leaves it as it is (0.9.39: drawing the hundreds of names again
    // for one switch stuttered on phones); 正文音效, ElevenLabs and the pack show or hide their own rows.
    if (['vary', 'tapOnly', 'versions'].includes(key)) return;
    await render();
  });
  // Finding a sound: the names that do not match are hidden in place (the box keeps its focus).
  function filterNames() {
    for (const row of v.root.querySelectorAll('[data-action=open-name]')) row.hidden = !!query && !row.dataset.name.includes(query);
    for (const group of v.root.querySelectorAll('.group')) if (group.querySelector('[data-action=open-name]')) { const shown = !!group.querySelector('[data-action=open-name]:not([hidden])'); group.hidden = !shown; if (group.previousElementSibling?.classList.contains('group-title')) group.previousElementSibling.hidden = !shown; }
  }
  v.on('input', '[data-sound-search]', el => { query = el.value.trim(); filterNames(); });
  v.on('input', '[data-volume]', el => { const out = el.closest('.field')?.querySelector('output'); if (out) out.textContent = el.value + '%'; });
  v.on('change', '[data-volume]', el => { api.saveSounds({[el.dataset.volume]: Number(el.value) / 100}); });
  v.on('click', '[data-sound-file]', () => { if (!pickingMissing) uploadFor = null; });
  v.on('change', '[data-sound-file]', el => { const files = [...el.files]; el.value = ''; if (!files.length) return; const preset = uploadFor; uploadFor = null; addFiles(files, preset); });
  v.on('click', '[data-action]', async el => {
    switch (el.dataset.action) {
      case 'open-name': openName(el.dataset.type, el.dataset.name); break;
      case 'stop-ambience': api.soundStopAmbience?.(); await render(); break;
      case 'pack-restore': api.saveSounds({packHidden: []}); await render(); ctx.notify('自帶的聲音都找回來了'); break;
      case 'sound-tools': tools(); break;
      case 'make-new': makeSheet(); break;
      case 'missing-make': makeSheet({type: el.dataset.type, name: el.dataset.name, describe: el.dataset.describe}); break;
      case 'missing-dismiss': await api.dismissMissing(el.dataset.type, el.dataset.name); await render(); break;
      case 'missing-upload': {
        uploadFor = {name: el.dataset.name, type: el.dataset.type, layer: el.dataset.type === 'ambience' ? 'bed' : ''};
        pickingMissing = true;
        try { v.root.querySelector('[data-sound-file]')?.click(); } finally { pickingMissing = false; }
        break;
      }
    }
  });
  // The library and the ambience change from the tavern side too (a sound made, a scene changed).
  const off = api.subscribe?.(event => { if ((event.type === 'sounds' || event.type === 'sound-state') && ctx.visible('sounds')) render(); });
  const dispose = v.dispose;
  v.dispose = () => { off?.(); dispose(); };
  render().catch(error => ctx.notify(error.message, {error: true}));
  return v;
}
