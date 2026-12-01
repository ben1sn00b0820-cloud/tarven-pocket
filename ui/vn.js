// 視覺小說: the workbench of the galgame view of the story. 開演 opens the stage over the tavern page (from the latest
// reply, from the start, or from a message picked here); a message's 小手機工具 menu in the tavern starts from that
// message. 立繪: each character of the open card has a page of standing pictures — the usual one, five 表情 picked by a
// line's 情緒, and 動作 of their own picked by words in the story — drawn with the drawing engine (the 畫風 in use, the
// 立繪 rule, their looks from the 角色 App, on a flat key colour that is taken off) or uploaded. A 表情 is drawn with
// the usual one's seed, so the face and clothes stay as close as the engine allows. 觀感: text speed, the pause of 自動,
// the text box (also in the tavern's or the phone's colours), its size, effects, voice and the 旁白.
import {pagedPicker} from './paged-picker.js';
import {modelCard, modelMenu} from './vn-model-ui.js';
import {modelLabel} from '../core/model-files.js';
import {createView, esc, heading, help, toggle, avatar, menu} from './common.js';
import {icon} from './icons.js';
import {saveFile} from '../download.js';
import {openAlbum} from './album-viewer.js';
import {cutoutHistory, openCutoutEditor, cutoutRenderer} from './cutout-editor.js';
import {VN_SPEED_NAMES, VN_WAITS, VN_FONTS, VN_BOXES, SPRITE_RULE, EXPRESSIONS, opaqueBounds} from '../core/vn.js';

const SWATCH = {night: ['#1c1d3c', '#ff8fb1'], day: ['#ffffff', '#4f9cf5'], sakura: ['#ffe3ee', '#e85d8f'], ink: ['#161310', '#c9a45c'], tavern: ['#2a2a30', '#e18a24'], phone: ['var(--card)', 'var(--accent)']};
const segmented = (key, value, list) => `<div class="segmented" style="margin:0">${list.map(([k, l]) => `<button type="button" data-vn-set="${key}" data-value="${esc(k)}" aria-pressed="${String(value) === String(k)}">${l}</button>`).join('')}</div>`;
const checker = url => url ? `<img src="${esc(url)}" alt="" loading="lazy" draggable="false">` : '';
/** 跟隨小手機: the phone's colours now, for the stage on the tavern page (which cannot read them itself). */
function phonePalette(win, el) {
  const css = win.getComputedStyle(el), v = name => css.getPropertyValue(name).trim();
  return {box: v('--card'), box2: v('--card2'), ink: v('--ink'), soft: v('--ink2'), plate: v('--accent'), plateInk: v('--on-accent'), line: v('--line')};
}

export function vnApp(ctx) {
  const {api} = ctx, v = createView(ctx, 'vn');
  let closeReview = null;
  const dispose = v.dispose;
  // A 立繪 whose file is gone from the tavern shows as 「圖丟了」 (redraw, upload or take it away), not a broken picture.
  const lostPicture = e => { const img = e.target; if (img?.tagName === 'IMG') img.closest('.vn-look-pic, .vn-sprite-thumb')?.classList.add('lost'); };
  ctx.doc.addEventListener('error', lostPicture, true);
  v.dispose = () => { closeReview?.(); ctx.doc.removeEventListener('error', lostPicture, true); dispose(); };
  const state = () => api.getState().vn;
  const save = patch => { try { api.saveVn(patch); } catch (error) { ctx.notify(error.message, {error: true}); } render(); };
  const inTavern = () => typeof api.vnStart === 'function';
  const castNow = () => { try { return api.vnCast?.() || []; } catch { return []; } };
  const castOf = name => castNow().find(c => c.name === name) || {name, appearance: '', sprite: '', seed: -1, alts: [], mix: false, looks: {}, actions: [], outfits: []};
  /** The 形象 each character wears in the open chat: {name: outfit id}. */
  const wearNow = () => { try { return api.vnWear?.() || {}; } catch { return {}; } };
  /** The pictures of a 形象 ('' for the character's own set). */
  const setFor = (c, outfit) => outfit ? (c.outfits || []).find(o => o.id === outfit) || null : c;
  const group = g => g?.sprite ? {sprite: g.sprite, alts: g.alts || [], mix: !!g.mix, count: 1 + (g.alts || []).length} : {sprite: '', alts: [], mix: false, count: 0};
  /** Every look of a character in a 形象: the usual one, the 表情, their 動作 (each with its group of pictures). */
  const looksOf = (c, outfit = '') => {
    const set = setFor(c, outfit) || {looks: {}};
    return [{id: '', label: '平常', tags: '', outfit, ...group(set)},
      ...EXPRESSIONS.map(e => ({id: e.id, label: e.label, tags: e.tags, outfit, ...group(set.looks?.[e.id])})),
      ...c.actions.map(a => ({id: a.id, label: a.label, tags: a.tags, outfit, ...group(set.looks?.[a.id]), action: a}))];
  };

  function castRows() {
    const cast = castNow();
    if (!cast.length) return '<p class="hint">這張卡還沒有登記的角色。正文裡出現過的角色會自動登記，也可以在角色 App 裡新增。</p>';
    return '<div data-cast-picker></div>';
  }
  function mountCastPicker(){
    const root=v.root.querySelector('[data-cast-picker]');if(!root)return;
    const worn=wearNow();
    pagedPicker(root,{items:castNow(),pageSize:8,placeholder:'搜尋角色…',text:c=>c.name,listClass:'vn-cast-list',render:c=>{
      const w = setFor(c, worn[c.name] || '') ? worn[c.name] || '' : '', all = looksOf(c, w);
      const made = all.reduce((n, l) => n + l.count, 0), shown = all.find(l => l.sprite)?.sprite || '';
      return `<button type="button" class="vn-cast-row" data-action="vn-looks" data-name="${esc(c.name)}">
      <span class="vn-sprite-thumb${shown ? ' has' : ''}">${shown ? checker(shown) : avatar(c.name, 'none', 44)}</span>
      <span class="vn-cast-text"><strong>${esc(c.name)}</strong><small>${[c.model ? esc(modelLabel(c.model)) + ' 模型' + ((c.models || []).length > 1 ? `（存了 ${c.models.length} 個）` : '') : (c.models || []).length ? `存了 ${c.models.length} 個模型 · 用立繪` : '', made ? `${made} 張立繪` : (c.models || []).length ? '' : c.appearance ? '還沒有立繪' : '還沒有立繪 · 沒寫外貌', c.actions.length ? `${c.actions.length} 個自定義表情／動作` : '', c.outfits.length ? `${c.outfits.length + 1} 套形象` + (w ? `（穿著${esc(setFor(c, w).label)}）` : '') : ''].filter(Boolean).join(' · ')}</small></span>
      ${icon('next')}</button>`;
    }});
  }

  /** The phone's colours copied for the stage when they changed; false when none can be read here. */
  function keepPalette() {
    const p = phonePalette(ctx.win, v.root);
    if (!p.box) return false;
    if (JSON.stringify(p) !== JSON.stringify(state().palette)) try { api.saveVn({palette: p}); } catch { /* not a colour the stage takes */ }
    return true;
  }
  function render() {
    const s = state();
    // 跟隨小手機: the copy of the phone's colours is kept up to date (another skin, dark mode). Drawn while it is not on the
    // page (the first drawing comes before the app is put on screen; another app open), the view reads no colours: the
    // copy stays (saving them wiped it) and they are read again once it is on screen.
    if (s.box === 'phone' && !keepPalette()) ctx.win.requestAnimationFrame(() => { if (!v.disposed && state().box === 'phone') keepPalette(); });
    v.draw(heading('視覺小說', '', 'Visual Novel')
      + `<div class="vn-hero"><strong class="vn-hero-title">開演</strong>
        <p>把酒館裡的劇情放成 galgame：背景、立繪、對話方塊，配音一句一句來。看到最後還能直接寫下一段。</p>
        <div class="actions"><button type="button" class="primary" data-action="vn-start" data-from="latest">${icon('play', true)}從最新一條開始</button><button type="button" class="secondary" data-action="vn-pick">選一條開始</button><button type="button" class="secondary" data-action="vn-start" data-from="first">從頭開始</button></div>
        ${inTavern() ? '' : '<p class="hint">要在酒館裡開啟小手機才能開演。</p>'}</div>`
      + `<div class="group-title"><span>立繪</span>${help('點一個角色，給 TA 畫立繪：平常的一張，開心、生氣、難過、驚訝、害羞五種表情，還能加自己的動作（比如抱臂、托腮）。臺詞的情緒對上哪種表情就換哪張，正文裡出現動作的詞就換成那個動作。\n\n用繪圖 App 現在的引擎和畫風畫，外貌用角色 App 裡登記的，背景畫成純綠色（角色穿綠色就換藍色）再去掉，淺色衣服和頭髮縫都好處理。表情用平常那張的種子畫，臉和衣服會盡量一樣。也可以上傳自己的圖。\n\n立繪存在酒館的圖片資料夾裡，換裝置也能看到。沒有立繪的角色，說話時在對話方塊左邊顯示頭像。')}</div>
        <div class="group">${castRows()}
        <details class="vn-rule" data-group="vn-rule"><summary>立繪要求</summary>
          <p class="hint">每張立繪都會帶上這些。畫風、外貌、表情動作和背景外掛會自己加（NovelAI V5 直接畫透明背景，別的用純色背景再去掉）；這裡寫了 background 就不另加背景。</p>
          <textarea data-field="vn-rule" rows="3" aria-label="立繪要求">${esc(s.rule)}</textarea>
          <div class="actions"><button type="button" class="text-button" data-action="vn-rule-reset">恢復預設</button></div></details></div>`
      + `<div class="group-title"><span>觀感</span></div><div class="group pad">
        <div class="field"><span>文字速度</span>${segmented('speed', s.speed, VN_SPEED_NAMES.map((n, i) => [i, n]))}</div>
        <div class="field"><span>自動播放停頓${help('「自動」時，一句顯示完（有配音的等配音讀完）再停這麼久翻頁。沒有配音的句子按字數多停一會兒，夠讀完。')}</span>${segmented('wait', s.wait, VN_WAITS.map((n, i) => [i, n + ' 秒']))}</div>
        <div class="field"><span>對話方塊${help('跟隨酒館：用酒館主題（使用者設定裡的主題顏色）的顏色。跟隨小手機：用小手機現在的皮膚和日間 / 夜間的顏色，換了皮膚再開啟一次這個 App 就會跟上。')}</span><div class="vn-boxes">${Object.entries(VN_BOXES).map(([k, l]) => `<button type="button" class="vn-box-pick" data-vn-set="box" data-value="${k}" aria-pressed="${s.box === k}" style="--a:${SWATCH[k][0]};--b:${SWATCH[k][1]}"><i></i>${l}</button>`).join('')}</div></div>
        <div class="field"><span>對話方塊透明度</span><input type="range" data-field="vn-opacity" min="30" max="100" step="2" value="${Math.round(s.opacity * 100)}" aria-label="對話方塊透明度"></div>
        <div class="field"><span>字號</span>${segmented('font', s.font, Object.entries(VN_FONTS))}</div>
        ${toggle('vn-effects', '特效', s.effects, '立繪會呼吸，說話時輕輕起伏。臺詞按情緒演，每種情緒有好幾種演法，同一句每次一樣、不同的句子不一樣：鏡頭推近、特寫（背景虛化）、急推、拉遠、晃動，人物跳一下、跺腳、往前一衝、後退、低頭、別過臉、湊近，開心的暖光、害羞心動的愛心和柔光，邊緣泛紅泛藍；喊出來的話會有切入畫面、對話方塊一震、字一個個砸出來，小聲的話字小而輕，害怕時字在抖，難過時字慢慢浮現；安靜沉重的時候上下出現電影黑邊。敘述裡寫到點頭、搖頭、鞠躬、蹦跳、別過臉、歪頭這些，立繪就照做。字按標點停頓。敘述裡的天氣可以幾種一起：雨、暴風雨（帶閃電）、雪、霧、櫻花、落葉、星空、流星、螢火蟲、篝火火星、光塵、閃光、氣泡、風、煙花；寫到夜晚、黃昏、清晨、燭光會換成那時候的光；陽光照進來有光束，一拳打中有衝擊畫面，畫面扭曲有故障效果，還有閃電、爆炸、心跳、眼前一黑、回憶。一條訊息開頭寫著「第二天清晨」「三天後」這種，先出一張時間字卡。正文圖片有幾種展開方式。手機或電腦設定了「減弱動態效果」時自動關掉。')}
        ${toggle('vn-voice', '播放配音', s.voice, '有音色的臺詞顯示時自動讀出來。在記錄裡可以再聽一次。語音總開關關著時不播。')}
        <div class="field"><span>正文標籤${help('回覆用這些標籤包著正文時（比如 <content>…</content>），只演標籤裡面的，前後的狀態列、摘要、小劇場都不演。寫標籤名，用頓號或逗號隔開；回覆裡沒有這些標籤時照常演整條，清空就總是演整條。和整篇朗讀、單獨配音、單獨配圖及小手機讀取的劇情共用。')}</span><input type="text" data-field="vn-body" value="${esc((api.getState().narration?.body || []).join('、'))}" placeholder="content、正文" aria-label="正文標籤"></div>
        <div class="field vn-skip"><span>不演的標籤${help('正文裡這些標籤包著的內容不進劇場，比如狀態列、成就美化、生圖提示詞。<status>…</status> 這種寫標籤名 status 就行；前後不一樣的寫成「開頭…結尾」，比如 [狀態]…[/狀態]。[HUD_START]…[HUD_END] 這種 XXX_START / XXX_END 不用寫，自動不演。設定裡「整篇朗讀」跳過的標籤也不演。')}</span>
          <div class="vn-chips">${(s.skip || []).map(t => `<span class="vn-chip">${esc(t)}<button type="button" data-skip-del="${esc(t)}" aria-label="不再排除 ${esc(t)}">${icon('close')}</button></span>`).join('') || '<small class="hint">還沒有</small>'}</div>
          <div class="vn-skip-add"><input type="text" data-field="vn-skip-new" placeholder="標籤名，或 開頭…結尾" aria-label="加一個不演的標籤"><button type="button" class="secondary" data-action="vn-skip-add">${icon('add')}新增</button></div>
          ${narrationSkip().length ? `<small class="hint">整篇朗讀裡跳過的也不演：${esc(narrationSkip().join('、'))}</small>` : ''}</div>
        ${toggle('vn-narrate', '旁白讀敘述', s.narrate, '臺詞以外的敘述也讀出來，用設定裡「整篇朗讀」選的旁白聲音：系統朗讀免費；用配音引擎的話要先在角色 App 裡給「旁白」選音色，按字數花額度。正文裡的音效、氛圍音和背景音樂，演到那裡就會響（要開著音效和自動放的背景音樂）。')}</div>`
      + `<p class="hint vn-keys">電腦上：Enter / 空格 / 滾輪向下翻頁，← 上一頁，滾輪向上或 ↑ 看記錄，按住 Ctrl 快進，A 自動，H 隱藏，Esc 退出。手機上點螢幕翻頁。</p>`);
    mountCastPicker();
  }

  async function start(from) {
    if (!inTavern()) throw Error('要在酒館裡開啟小手機才能開演');
    await api.vnStart(from);
  }
  async function pick() {
    const rows = api.recentMessages?.(30) || [];
    if (!rows.length) throw Error('這個聊天還沒有內容');
    const key = await menu(ctx, '從哪一條開始？', rows.map(r => ({key: String(r.id), icon: r.user ? 'person' : 'chat', label: `#${r.id} · ${r.name}`, note: r.preview || '（沒有文字）'})));
    if (key != null) await start(Number(key));
  }

  // ---------- one character's 立繪 ----------
  /** What the stage last showed for them and why, so a 動作 that never comes on can be told why. */
  function lastPickNote(name, c) {
    let p = null;
    try { p = api.vnLastPick?.(name); } catch {}
    if (!p) return '';
    const said = p.line ? `「${esc(p.line)}${p.line.length >= 40 ? '…' : ''}」` : '這一句';
    const where = {before: '臺詞前面寫著', after: '臺詞後面寫著', emotion: '情緒裡有'}[p.where] || '';
    const acts = c.actions.some(a => a.kind !== 'expression');
    const why = p.kind === 'action' ? `用了動作「${esc(p.label)}」：${where}「${esc(p.word)}」。`
      : p.kind === 'expression' ? `用了表情「${esc(p.label)}」（情緒：${esc(p.word)}）。${acts ? '前後的敘述裡沒找到動作的觸發詞。' : ''}`
      : `用了平常那張：${p.word ? `情緒「${esc(p.word)}」沒對上畫好的表情` : '這句沒寫情緒'}${acts ? '，前後的敘述裡也沒找到動作的觸發詞' : ''}。`;
    return `<p class="hint vn-last-pick" data-keep-hint>上一次演到${said}，${why}</p>`;
  }
  let sheet = null;
  const sheetOutfit = {};
  /** A character's page: their 形象 on top (預設 and their own), then every look of the one picked. */
  function looks(name, outfit = sheetOutfit[name] ?? (wearNow()[name] || '')) {
    if (outfit && !setFor(castOf(name), outfit)) outfit = '';
    sheetOutfit[name] = outfit;
    const d = sheet = ctx.dialog('立繪 · ' + name, '');
    const paint = () => {
      if (!d.live) return;
      const c = castOf(name), set = setFor(c, outfit) || c, all = looksOf(c, outfit), missing = all.filter(l => l.id && !l.action && !l.sprite);
      const worn = setFor(c, wearNow()[name] || '') ? wearNow()[name] || '' : '';
      const chips = [{id: '', label: '預設'}, ...c.outfits.map(o => ({id: o.id, label: o.label}))];
      d.body.innerHTML = `${lastPickNote(name, c)}${api.vnModel ? modelCard(c) : ''}<div class="vn-outfit-control"><button type="button" class="vn-outfit" data-action="vn-pick-outfit">${esc(chips.find(o=>o.id===outfit)?.label||'預設')} ▾</button><button type="button" class="vn-outfit add" data-action="vn-add-outfit">${icon('add')}形象</button></div><button type="button" class="text-button" data-action="vn-defaults">恢復預設配置</button><div data-look-picker></div>
        <div class="actions">${c.outfits.length && outfit !== worn ? `<button type="button" class="primary" data-action="vn-wear">${icon('check')}穿這套</button>` : ''}${outfit ? `<button type="button" class="secondary" data-action="vn-edit-outfit">${icon('edit')}改形象</button>` : ''}<button type="button" class="secondary" data-action="vn-add-expression">${icon('add')}表情</button><button type="button" class="secondary" data-action="vn-add-action">${icon('add')}動作</button>${missing.length ? `<button type="button" class="secondary" data-action="vn-all" ${set.sprite ? '' : 'disabled'}>${icon('paint')}補齊 ${missing.length} 種表情</button>` : ''}</div>`;
      pagedPicker(d.body.querySelector('[data-look-picker]'),{items:all,pageSize:9,placeholder:'搜尋表情、動作…',listClass:'vn-looks',text:l=>l.label+' '+l.tags,render:l=>`<button type="button" class="vn-look${l.sprite?' has':''}" data-look="${esc(l.id)}"><span class="vn-look-pic">${l.sprite?checker(l.sprite):`<i>${icon(l.action?'hand':l.id?'smile':'person')}</i>`}${l.count>1?`<em class="vn-look-n">${l.mix?'隨機 ':''}${l.count}</em>`:''}</span><strong>${esc(l.label)}</strong><small>${state().globalActions?.some(a=>a.id===l.id)?'全域性 · ':''}${l.sprite?l.count+' 張':l.action?(l.action.kind==='expression'?'表情':'動作'):l.id?'表情':'平常'}</small></button>`});

    };
    paint();
    d.onClose(() => { if (sheet === d) sheet = null; render(); });
    d.body.addEventListener('click', async e => {
      const b = e.target.closest('[data-look], [data-action], [data-outfit]');
      if (!b) return;
      try {
        if (b.dataset.outfit != null) { outfit = sheetOutfit[name] = b.dataset.outfit; paint(); return; }
        if (b.dataset.action === 'vn-pick-outfit') { const list=[{id:'',label:'預設'},...castOf(name).outfits];d.close();const picker=ctx.dialog('選擇形象','<div data-outfit-picker></div>');pagedPicker(picker.body.querySelector('[data-outfit-picker]'),{items:list,selected:outfit,pageSize:10,placeholder:'搜尋形象…',text:o=>o.label,render:o=>`<button type="button" class="list-row" data-outfit="${esc(o.id)}">${icon(o.id===outfit?'check':'person')}<span><strong>${esc(o.label)}</strong></span></button>`});let chosen=outfit;picker.body.addEventListener('click',event=>{const option=event.target.closest('[data-outfit]');if(option){chosen=option.dataset.outfit;picker.close();}});picker.onClose(()=>looks(name,chosen));return; }
        if (b.dataset.action === 'vn-model') { d.close(); try { await modelMenu(ctx, api, name, castOf(name)); } finally { looks(name, outfit); } return; }
        if (b.dataset.action === 'vn-add-outfit') { const id = await editOutfit(name); looks(name, id || outfit); return; }
        if (b.dataset.action === 'vn-edit-outfit') { const gone = await outfitMenu(name, outfit); looks(name, gone ? '' : outfit); return; }
        if (b.dataset.action === 'vn-wear') { api.vnSetWear(name, outfit); ctx.notify(`這個聊天裡${name}穿「${setFor(castOf(name), outfit)?.label || '預設'}」`); paint(); return; }
        if(b.dataset.action==='vn-defaults') {
          const which=await menu(ctx,'恢復預設配置',[{key:'one',label:'僅這個角色'},{key:'all',label:'全域性配置'}]);
          if(which && await ctx.confirm('恢復'+(which==='all'?'全域性':name)+'預設配置？','移除這個範圍的自定義專案，保留立繪檔案。')) {
            if(which==='all') api.saveVn({globalActions:[]});
            else {const s=state(),key=c.key||name;api.saveVn({cast:{...s.cast,[key]:{...s.cast[key],actions:[],hiddenActions:[]}}});}
          }
          looks(name,outfit);return;
        }
        if (b.dataset.action === 'vn-add-expression') { await editAction(name,null,'expression'); looks(name,outfit); return; }
        if (b.dataset.action === 'vn-add-action') { await editAction(name); looks(name, outfit); return; }
        if (b.dataset.action === 'vn-all') { await drawAll(name, outfit); looks(name, outfit); return; }
        const c = castOf(name), l = looksOf(c, outfit).find(x => x.id === b.dataset.look);
        if (!l) return;
        const set = setFor(c, outfit) || c;
        const key = await menu(ctx, `${name} · ${l.label}`, [
          l.sprite && {key: 'view', icon: 'image', label: '看大圖', note: l.count > 1 ? `這組 ${l.count} 張，左右滑著看，可以下載` : '可以下載'},
          {key: 'draw', icon: 'paint', label: l.sprite ? '再畫一張' : '畫這張', note: l.id ? (set.seed >= 0 ? '用平常那張的種子，加上「' + (l.tags || l.label) + '」' : '加上「' + (l.tags || l.label) + '」') : '外貌和立繪要求可以先改'},
          {key: 'upload', icon: 'import', label: l.sprite ? '再上傳一張' : '上傳圖片', note: '用自己的圖，白底、純色底或透明 PNG 都行'},
          l.count > 1 && {key: 'group', icon: 'album', label: `這組圖（${l.count} 張）`, note: l.mix ? '正在輪換隨機出' : '選用哪一張，或者輪換隨機出'},
          l.action && {key: 'edit', icon: 'edit', label: l.action?.kind==='expression'?'改這個表情':'改這個動作', note: '名字、怎麼畫、什麼時候用'},
          l.sprite && {key: 'remove', icon: 'trash', label: '去掉這張', note: l.count > 1 ? '換成這組的下一張' : '', danger: true},
          l.action && {key: 'delete', icon: 'trash', label: l.action?.kind==='expression'?'刪掉這個表情':'刪掉這個動作', note: '移除配置，保留立繪檔案', danger: true}]);
        if (key === 'view') viewSprites(name, l);
        else if (key === 'draw') draw(name, l);
        else if (key === 'upload') upload(name, l);
        else if (key === 'group') groupSheet(name, l);
        else if (key === 'edit') { await editAction(name, l.action); looks(name, outfit); }
        else if (key === 'remove' && await ctx.confirm(`去掉「${name} · ${l.label}」這張？`, '酒館裡的圖片檔案也會刪掉。')) { await api.vnSprite(name, null, {look: l.id, outfit}); ctx.notify('去掉了'); looks(name, outfit); }
        else if (key === 'delete') {
          const s=state(),global=s.globalActions?.some(a=>a.id===l.id);
          const which=global ? await menu(ctx,'移除'+l.label,[{key:'one',label:'僅對這個角色停用'},{key:'all',label:'從所有角色移除'}]) : 'one';
          if(which && await ctx.confirm('移除「'+l.label+'」？',which==='all'?'所有角色都會停用這一項，同名的角色專屬配置會保留。':'僅影響'+name+'。')) {
            const latest=state(),key=c.key||name;
            if(which==='all') api.saveVn({globalActions:latest.globalActions.filter(a=>a.id!==l.id)});
            else if(global) api.saveVn({cast:{...latest.cast,[key]:{...latest.cast[key],hiddenActions:[...(latest.cast[key]?.hiddenActions||[]),l.id]}}});
            else changeActions(name,list=>list.filter(a=>a.id!==l.id));
          }
          looks(name,outfit);
        }
        else if (key == null) looks(name, outfit);
      } catch (error) { ctx.notify(error.message, {error: true}); }
    });
  }
  /** 看大圖: the pictures of one look full size, swiped through like the album, each one can be downloaded. */
  function viewSprites(name, l, first = '', back = () => looks(name, l.outfit)) {
    const g = looksOf(castOf(name), l.outfit).find(x => x.id === l.id);
    const all = g?.sprite ? [g.sprite, ...g.alts.map(a => a.sprite)] : [];
    if (!all.length) return;
    const fileName = url => `${name}_${l.label}${all.length > 1 ? '_' + (all.indexOf(url) + 1) : ''}.png`;
    const fetchPicture = async url => { const response = await ctx.win.fetch(url); if (!response.ok) throw Error('讀不到這張立繪'); return response.blob(); };
    openAlbum({ctx, host: v.root.closest('.screen') || ctx.doc.body, ids: all, index: Math.max(0, all.indexOf(first)),
      load: async url => ({blob: await fetchPicture(url), name: fileName(url)}),
      actions: [{key: 'download', icon: 'download', label: '下載', run: async url => { ctx.notify('已下載 ' + await saveFile(ctx.doc, await fetchPicture(url), fileName(url))); }}],
      onClose: back});
  }
  /** 這組圖: every picture of one look; tap one to use it or take it out; 輪換隨機出 lets them take turns. */
  function groupSheet(name, l) {
    const d = ctx.dialog(`${name} · ${l.label} · 這組圖`, '');
    const now = () => looksOf(castOf(name), l.outfit).find(x => x.id === l.id);
    const paint = () => {
      const g = now();
      if (!g?.sprite) { d.close(); return; }
      const all = [g.sprite, ...g.alts.map(a => a.sprite)];
      d.body.innerHTML = `<p class="hint">點一張可以換成用它，或者去掉。開啟「輪換隨機出」，演的時候每句從這組裡隨機挑一張（不會連著兩句同一張）。</p>
        <div data-variant-picker></div>
        <div class="group">${toggle('vn-mix', '輪換隨機出', g.mix, '關著時一直用「在用」那張。')}</div>`;
      pagedPicker(d.body.querySelector('[data-variant-picker]'),{items:all.map((url,i)=>({url,i})),pageSize:9,placeholder:'搜尋版本編號…',listClass:'vn-looks',text:x=>'版本 '+(x.i+1),render:x=>`<button type="button" class="vn-look has" data-pic="${esc(x.url)}"><span class="vn-look-pic">${checker(x.url)}</span><strong>第 ${x.i+1} 張</strong><small>${!x.i&&!g.mix?'在用':g.mix?'輪換':'備用'}</small></button>`});
    };
    paint();
    d.onClose(() => looks(name, l.outfit));
    d.body.addEventListener('change', async e => {
      if (e.target.dataset.field !== 'vn-mix') return;
      try { await api.vnSprite(name, null, {look: l.id, outfit: l.outfit, mix: e.target.checked}); } catch (error) { ctx.notify(error.message, {error: true}); }
      paint();
    });
    d.body.addEventListener('click', async e => {
      const b = e.target.closest('[data-pic]');
      if (!b) return;
      const u = b.dataset.pic, g = now(), first = g?.sprite === u;
      try {
        const key = await menu(ctx, `${name} · ${l.label}`, [{key: 'view', icon: 'image', label: '看大圖', note: '可以下載'}, !first && {key: 'use', icon: 'check', label: '用這張', note: g?.mix ? '輪換時也會出現其他幾張' : ''}, {key: 'drop', icon: 'trash', label: '去掉這張', danger: true}], {over: true});
        if (key === 'view') { viewSprites(name, l, u, () => { if (d.live) paint(); }); return; }
        else if (key === 'use') await api.vnSprite(name, null, {look: l.id, outfit: l.outfit, use: u});
        else if (key === 'drop' && await ctx.confirm('去掉這張？', '酒館裡的圖片檔案也會刪掉。', {over: true})) await api.vnSprite(name, null, {look: l.id, outfit: l.outfit, drop: u});
      } catch (error) { ctx.notify(error.message, {error: true}); }
      if (d.live) paint();
    });
  }
  function changeOutfits(name, fn) {
    const s = state(), key = castOf(name).key || name, entry = s.cast[key] || {sprite: '', looks: {}, actions: [], outfits: []};
    api.saveVn({cast: {...s.cast, [key]: {...entry, outfits: fn([...(entry.outfits || [])])}}});
  }
  /** 形象: its name and the looks to draw it with (clothes, hair); resolves to its id (null when not saved). */
  function editOutfit(name, outfit = null) {
    const c = castOf(name);
    return new Promise(resolve => {
      let saved = null;
      const d = ctx.dialog(outfit ? '改形象' : '加一套形象', `<p class="hint">同一個角色在不同的聊天裡可以是不同的樣子，比如校服和便服。每套形象有自己的一整套立繪；在角色的立繪頁點「這個聊天穿這套」，這個聊天就用它。</p>
        <div class="group pad">
        <div class="field"><span>名字</span><input data-field="o-label" maxlength="12" value="${esc(outfit?.label || '')}" placeholder="比如 校服"></div>
        <div class="field"><span>外貌${help('畫這套形象的立繪時用的外貌（英文 tag）。先放了角色 App 裡登記的外貌，把衣服、髮型改成這套的。')}</span><textarea data-field="o-looks" rows="4">${esc(outfit ? outfit.appearance : c.appearance)}</textarea></div></div>
        <div class="actions"><button type="button" class="primary" data-action="o-save">${icon('check')}儲存</button></div>`);
      d.onClose(() => resolve(saved));
      d.body.addEventListener('click', e => {
        if (!e.target.closest('[data-action=o-save]')) return;
        const label = d.body.querySelector('[data-field=o-label]').value.trim(), appearance = d.body.querySelector('[data-field=o-looks]').value.trim();
        if (!label) { ctx.notify('寫個名字', {error: true}); return; }
        try {
          const id = outfit?.id || 'o-' + Date.now().toString(36);
          changeOutfits(name, list => outfit ? list.map(o => o.id === id ? {...o, label, appearance} : o) : [...list, {id, label, appearance, sprite: '', looks: {}}]);
          if (!setFor(castOf(name), id)) throw Error('最多 7 套形象');
          saved = id;
          d.close();
        } catch (error) { ctx.notify(error.message, {error: true}); }
      });
    });
  }
  /** 改這套形象: rename it (and its looks) or delete it with its pictures. Resolves to true when it is gone. */
  async function outfitMenu(name, id) {
    const o = setFor(castOf(name), id);
    if (!o) return true;
    const key = await menu(ctx, `${name} · ${o.label}`, [{key: 'edit', icon: 'edit', label: '改名字和外貌'}, {key: 'delete', icon: 'trash', label: '刪掉這套形象', note: '這套的立繪都會刪掉', danger: true}]);
    if (key === 'edit') { await editOutfit(name, o); return false; }
    if (key === 'delete' && await ctx.confirm(`刪掉「${o.label}」？`, '這套形象的立繪檔案也會從酒館刪掉。')) {
      await api.vnSprite(name, null, {outfit: id, dropOutfit: true});
      if ((wearNow()[name] || '') === id) try { api.vnSetWear(name, ''); } catch {}
      return true;
    }
    return false;
  }
  function changeActions(name, fn) {
    const s = state(), key = castOf(name).key || name, entry = s.cast[key] || {sprite: '', looks: {}, actions: []};
    api.saveVn({cast: {...s.cast, [key]: {...entry, actions: fn([...(entry.actions || [])])}}});
  }
  /** 動作: its name, what to draw (English tags) and the words in the story that bring it on. */
  function editAction(name, action = null, kind = action?.kind || 'action') {
    const expression=kind==='expression', noun=expression?'表情':'動作';
    return new Promise(resolve => {
      const d = ctx.dialog((action?(state().globalActions?.some(a=>a.id===action.id)?'改全域性':'改'):'加一個')+noun, `<div class="group pad">
        ${action ? '' : '<div class="field"><span>應用範圍</span><div class="segmented" role="group" aria-label="應用範圍"><button type="button" data-scope="one" aria-pressed="true">僅當前角色</button><button type="button" data-scope="all" aria-pressed="false">所有角色</button></div><small class="hint" data-global-note hidden>以後新增的角色也會使用</small></div>'}<div class="field"><span>名字</span><input data-field="a-label" maxlength="12" value="${esc(action?.label || '')}" placeholder="${expression?'比如 緊張':'比如 抱臂'}"></div>
        <div class="field"><span>怎麼畫${help('寫給繪圖模型的英文 tag，比如 crossed arms、hand on own chin、waving、pointing at viewer。')}</span><input data-field="a-tags" value="${esc(action?.tags || '')}" placeholder="${expression?'nervous expression':'crossed arms'}"></div>
        <div class="field"><span>什麼時候用${help(expression?'只匹配臺詞的情緒；中英文同義詞自動對應。多個詞用頓號、逗號或分號隔開（全形半形都行），英文短語裡的空格會保留。':'臺詞前後緊挨著的敘述（或臺詞的情緒）裡出現這些詞，就換成這張。中文詞中間隔一兩個字也算：寫「抱臂」，「抱著手臂」「抱起雙臂」都能對上。敘述裡離這個詞最近的名字是別人時不算。多個詞用頓號、逗號、分號或空格隔開（全形半形都行）。')}</span><input data-field="a-words" value="${esc((action?.words || []).join('、'))}" placeholder="${expression?'緊張、nervous、uneasy':'抱臂、雙臂交叉'}"></div></div>
        <div class="actions"><button type="button" class="primary" data-action="a-save">${icon('check')}儲存</button></div>`);
      d.onClose(() => resolve());
      d.body.addEventListener('click', e => {
        const scope = e.target.closest('[data-scope]');
        if (scope) {
          for (const button of d.body.querySelectorAll('[data-scope]')) button.setAttribute('aria-pressed', String(button === scope));
          d.body.querySelector('[data-global-note]').hidden = scope.dataset.scope !== 'all';
          return;
        }
        if (!e.target.closest('[data-action=a-save]')) return;
        const val = k => d.body.querySelector(`[data-field=${k}]`).value.trim();
        const label = val('a-label'), tags = val('a-tags'), words = val('a-words').split(expression?/[,，、;；\n]+/:/[,，、;；\s]+/).map(w=>w.trim()).filter(Boolean);
        if (!label) { ctx.notify('寫個名字', {error: true}); return; }
        if (!words.length) words.push(label);
        try {
          const s=state(),global=action ? s.globalActions?.some(a=>a.id===action.id) : d.body.querySelector('[data-scope="all"]').getAttribute('aria-pressed') === 'true';
          const update=list=>{
            if(!action && list.length>=24) throw Error('這個範圍最多可新增 24 項');
            return action ? list.map(a=>a.id===action.id?{...a,label,tags,words}:a) : [...list,{id:'a-'+crypto.randomUUID(),label,tags,words,...(expression?{kind:'expression'}:{})}];
          };
          if(global) api.saveVn({globalActions:update(s.globalActions||[])});
          else changeActions(name,update);
          d.close();
        } catch (error) { ctx.notify(error.message, {error: true}); }
      });
    });
  }

  // ---------- drawing ----------
  const paidLabel = () => api.getState().draw.engine === 'gpt' ? '要花錢' : '會扣 Anlas';
  async function generate(name, l, {appearance, rule, extra} = {}) {
    const c = castOf(name), o = l.outfit ? setFor(c, l.outfit) : null, set = o || c, seed = l.id && set.seed >= 0 ? set.seed : -1;
    const request = api.vnSpriteRequest(name, {appearance: appearance ?? (o?.appearance || undefined), rule, extra: extra ?? l.tags, seed});
    const result = await api.generateImage({...request, allowPaid: true, name: '立繪', key: 'vn:' + name + ':' + (l.outfit || '') + ':' + (l.id || 'base'), label: `立繪 · ${name}${o ? ' · ' + o.label : ''}${l.id ? ' · ' + l.label : ''}`});
    const photo = await api.getPhoto(result.photoId);
    if (!photo?.blob) throw Error('畫好了，但沒在相簿裡找到這張圖');
    return {blob: photo.blob, seed: result.seed};
  }
  /** 畫這張: their looks, the 立繪 rule and this look's tags can be changed for this one picture before it is drawn. */
  function draw(name, l) {
    const c = castOf(name), o = l.outfit ? setFor(c, l.outfit) : null;
    const d = ctx.dialog(`畫立繪 · ${name}${o ? ' · ' + o.label : ''} · ${l.label}`, '');
    let appearance = o?.appearance || c.appearance, rule = state().rule, extra = l.tags;
    const paint = () => {
      const ready = api.drawReady(), request = api.vnSpriteRequest(name, {appearance, rule, extra}), paid = ready && api.drawQuote(request.params)?.free === false;
      d.body.innerHTML = `<div class="group pad">
        <div class="field"><span>外貌${help(o ? '這套形象的外貌，改了會記在這套形象裡。' : '角色 App 裡登記的外貌，只在這次生成用；想一直這樣畫，去角色 App 裡改。')}</span><textarea data-field="vn-looks" rows="4" placeholder="比如 1girl, long black hair, red eyes, school uniform">${esc(appearance)}</textarea></div>
        ${l.id ? `<div class="field"><span>這張的${l.action ? '動作' : '表情'}</span><input data-field="vn-extra" value="${esc(extra)}"></div>` : ''}
        <div class="field"><span>立繪要求</span><textarea data-field="vn-rule-once" rows="3">${esc(rule)}</textarea></div></div>
        ${ready ? '' : `<p class="hint">${esc(api.drawMissing())}，先在引擎 App 裡填好。</p>`}
        <div class="actions"><button type="button" class="primary" data-action="vn-go" ${ready ? '' : 'disabled'}>${paid ? icon('alert') + `生成（${paidLabel()}）` : icon('paint') + '生成'}</button></div>`;
    };
    paint();
    d.body.addEventListener('click', async e => {
      const b = e.target.closest('[data-action=vn-go]');
      if (!b) return;
      const val = k => d.body.querySelector(`[data-field=${k}]`)?.value;
      appearance = val('vn-looks') ?? appearance; rule = val('vn-rule-once') ?? rule; extra = val('vn-extra') ?? extra;
      b.disabled = true; b.innerHTML = '<span class="vn-dots">正在畫</span>';
      try {
        const made = await generate(name, l, {appearance, rule, extra});
        if (o && appearance.trim() !== o.appearance) try { changeOutfits(name, list => list.map(x => x.id === o.id ? {...x, appearance: appearance.trim()} : x)); } catch { /* kept for this picture only */ }
        if (d.live) d.close();
        review(name, made.blob, {look: l, seed: made.seed, again: () => draw(name, l)});
      } catch (error) {
        if (d.live) paint();
        if (!error.cancelled) ctx.notify(error.message, {error: true});
      }
    });
  }
  /** 畫沒畫的表情: one after another, each with its background taken off as it comes; each can be redone later. */
  async function drawAll(name, outfit = '') {
    const c = castOf(name), set = setFor(c, outfit) || c, todo = looksOf(c, outfit).filter(l => l.id && !l.action && !l.sprite);
    if (!todo.length) return;
    if (!api.drawReady()) throw Error(api.drawMissing());
    const request = api.vnSpriteRequest(name, {appearance: outfit ? set.appearance || undefined : undefined, extra: todo[0].tags, seed: set.seed});
    if (api.drawQuote(request.params)?.free === false && !await ctx.confirm(`畫 ${todo.length} 張表情？`, `每張都${paidLabel()}。`)) return;
    let done = 0;
    for (const l of todo) {
      ctx.notify(`正在畫${name}的「${l.label}」（${done + 1}/${todo.length}）`);
      const made = await generate(name, l);
      await api.vnSprite(name, await processed(made.blob, {cut: true, strength: 40, taps: []}).then(trim), {look: l.id, outfit});
      done++;
    }
    ctx.notify(`畫好了 ${done} 種表情，不滿意的點開重畫`);
  }
  function upload(name, l) {
    const input = ctx.doc.createElement('input');
    input.type = 'file'; input.accept = 'image/*';
    input.addEventListener('change', () => { const file = input.files?.[0]; if (file) review(name, file, {look: l}); });
    input.click();
  }

  // ---------- background ----------
  const loadImage = blob => new Promise((resolve, reject) => { const url = ctx.win.URL.createObjectURL(blob), img = new ctx.win.Image(); img.onload = () => { ctx.win.URL.revokeObjectURL(url); resolve(img); }; img.onerror = () => { ctx.win.URL.revokeObjectURL(url); reject(Error('這張圖打不開')); }; img.src = url; });
  /** The picture on a canvas with its background taken off, for a picture nobody is going to edit. */
  async function processed(blob, options) {
    const img = await loadImage(blob), canvas = ctx.doc.createElement('canvas');
    cutoutRenderer(img, canvas)(options);
    return canvas;
  }
  /** Trimmed to the figure, as a PNG. */
  function trim(canvas) {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), box = opaqueBounds(data.data, canvas.width, canvas.height, 6);
    let out = canvas;
    if (box && (box.width < canvas.width || box.height < canvas.height)) {
      out = ctx.doc.createElement('canvas'); out.width = box.width; out.height = box.height;
      out.getContext('2d').drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
    }
    return new Promise((resolve, reject) => out.toBlob(b => b ? resolve(b) : reject(Error('沒能存成圖片')), 'image/png'));
  }
  /**
   * Shows the cutout; open the preview to edit at full size. Editing commands share an undo/redo history;
   * both download and 用這張 export the latest rendered transparent PNG.
   */
  async function review(name, blob, {look, seed, again = null}) {
    let img;
    try { img = await loadImage(blob); } catch (error) { ctx.notify(error.message, {error: true}); return; }
    if (v.disposed) return;
    const d = ctx.dialog(`立繪 · ${name} · ${look.label}`, `<div class="vn-review"><button type="button" class="vn-review-pic" data-action="vn-edit" aria-label="放大編輯"><canvas></canvas></button>
      <p class="hint vn-review-tip">點圖片放大：可以點一下去掉多餘的，摳多了也能補回來。</p>
      <div class="group pad">${toggle('vn-cut', '去掉背景', true)}
      <div class="field"><span>強度</span><input type="range" data-field="vn-strength" min="8" max="120" step="2" value="40" aria-label="去背景強度"></div></div>
      <div class="actions vn-review-actions"><button type="button" class="secondary" data-action="vn-undo" disabled>${icon('undo')}撤回</button><button type="button" class="secondary" data-action="vn-redo" disabled><span class="vn-redo-icon">${icon('undo')}</span>重做</button><button type="button" class="secondary" data-action="vn-download">${icon('download')}下載</button>${again ? `<button type="button" class="secondary" data-action="vn-again">${icon('refresh')}再畫一張</button>` : ''}${look.sprite ? `<button type="button" class="secondary" data-action="vn-use" data-replace>${icon('swap')}換掉原來的</button><button type="button" class="primary" data-action="vn-use">${icon('add')}加進這組</button>` : `<button type="button" class="primary" data-action="vn-use">${icon('check')}用這張</button>`}</div></div>`);
    const canvas = d.body.querySelector('canvas'), history = cutoutHistory();
    let busy = Promise.resolve(), editor = null, render = null;
    closeReview = () => d.close();
    d.onClose(() => { editor?.close(); closeReview = null; });
    const paint = () => {
      const opts = history.value;
      // Each queued render owns its options; an undo must not mutate an earlier render.
      busy = busy.catch(() => {}).then(() => (render ||= cutoutRenderer(img, canvas))(opts));
      busy.catch(error => ctx.notify(error.message, {error: true}));
      d.body.querySelector('[data-action=vn-undo]').disabled = !history.canUndo;
      d.body.querySelector('[data-action=vn-redo]').disabled = !history.canRedo;
      d.body.querySelector('[data-field=vn-cut]').checked = opts.cut;
      d.body.querySelector('[data-field=vn-strength]').value = opts.strength;
      editor?.refresh();
      return busy;
    };
    const undo = () => { if (history.undo()) paint(); };
    const redo = () => { if (history.redo()) paint(); };
    const edit = value => { if (history.edit(value)) paint(); };
    const addTap = tap => edit({...history.value, taps: [...history.value.taps, tap]});
    /** A stroke on its way: what is under it shows at once; it is worked out properly when it ends. */
    const paintBack = (a, b, r) => {
      const g = canvas.getContext('2d');
      g.save(); g.beginPath();
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      g.arc(a.x, a.y, r, angle + Math.PI / 2, angle - Math.PI / 2); g.arc(b.x, b.y, r, angle - Math.PI / 2, angle + Math.PI / 2);
      g.closePath(); g.clip(); g.drawImage(img, 0, 0); g.restore();
    };
    const download = async (doc = ctx.doc) => {
      try { await busy; await saveFile(doc, await trim(canvas), `${name} · ${look.label}.png`); }
      catch (error) { ctx.notify(error.message, {error: true}); }
    };
    paint();
    d.body.addEventListener('change', e => {
      if (e.target.dataset.field === 'vn-cut') edit({...history.value, cut: e.target.checked});
      if (e.target.dataset.field === 'vn-strength') edit({...history.value, strength: Number(e.target.value)});
    });
    d.body.addEventListener('click', async e => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      if (b.dataset.action === 'vn-undo') { undo(); return; }
      if (b.dataset.action === 'vn-redo') { redo(); return; }
      if (b.dataset.action === 'vn-download') { b.disabled = true; await download(); b.disabled = false; return; }
      if (b.dataset.action === 'vn-edit') {
        try {
          await busy;
          if (!d.live || editor) return;
          editor = openCutoutEditor({doc: ctx.doc, canvas, history, onUndo: undo, onRedo: redo, onDownload: download,
            onErase: addTap, onPaintMove: paintBack, onPaintCancel: paint,
            onPaint: ({points, radius}) => addTap({path: points.map(p => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]), r: Math.round(radius * 10) / 10}),
            // Nothing was taken there: no step to undo.
            onRestore: point => { addTap({...point, keep: true}); busy.then(changed => { if (changed === 0) { history.undo(); paint(); ctx.notify('這裡沒有摳掉的地方'); } }, () => {}); },
            onClose: () => { editor = null; }});
        } catch (error) { ctx.notify(error.message, {error: true}); }
        return;
      }
      if (b.dataset.action === 'vn-again') { d.close(); again(); return; }
      if (b.dataset.action !== 'vn-use') return;
      b.disabled = true;
      try {
        if (!api.vnSprite) throw Error('要在酒館裡開啟小手機才能儲存立繪');
        await busy;
        const add = !!look.sprite && !b.hasAttribute('data-replace');
        await api.vnSprite(name, await trim(canvas), {look: look.id, outfit: look.outfit || '', seed, add});
        ctx.notify(add ? `加進了「${name} · ${look.label}」這組` : `「${name} · ${look.label}」換好了`);
        d.close();
        looks(name, look.outfit || '');
      } catch (error) { ctx.notify(error.message, {error: true}); b.disabled = false; }
    });
  }

  v.on('click', '[data-action=vn-start]', el => start(el.dataset.from === 'first' || el.dataset.from === 'latest' ? el.dataset.from : Number(el.dataset.from)));
  v.on('click', '[data-action=vn-pick]', () => pick());
  v.on('click', '[data-action=vn-looks]', el => looks(el.dataset.name));
  v.on('click', '[data-action=vn-rule-reset]', () => save({rule: SPRITE_RULE}));
  /** 不演的標籤: added one at a time, each shown with its ×. */
  const narrationSkip = () => api.getState().narration?.skip || [];
  function addSkip() {
    const box = v.root.querySelector('[data-field=vn-skip-new]'), value = box?.value.trim();
    if (!value) return;
    const before = state().skip || [];
    save({skip: [...before, value]});
    if ((state().skip || []).length === before.length) ctx.notify('這個已經有了，或者格式不對（前後不一樣的寫成「開頭…結尾」）', {error: true});
  }
  v.on('click', '[data-action=vn-skip-add]', addSkip);
  v.on('click', '[data-skip-del]', el => save({skip: (state().skip || []).filter(t => t !== el.dataset.skipDel)}));
  v.root.addEventListener('keydown', e => { if (e.target.dataset?.field === 'vn-skip-new' && e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); addSkip(); } });
  v.on('click', '[data-vn-set]', el => {
    const k = el.dataset.vnSet, raw = el.dataset.value;
    save(k === 'box' ? {box: raw, ...(raw === 'phone' ? {palette: phonePalette(ctx.win, v.root)} : {})} : {[k]: k === 'font' ? raw : Number(raw)});
  });
  v.root.addEventListener('change', e => {
    const f = e.target.dataset.field;
    if (f === 'vn-effects') save({effects: e.target.checked});
    else if (f === 'vn-voice') save({voice: e.target.checked});
    else if (f === 'vn-narrate') save({narrate: e.target.checked});
    else if (f === 'vn-opacity') save({opacity: Number(e.target.value) / 100});
    else if (f === 'vn-rule') save({rule: e.target.value});
    else if (f === 'vn-body') { try { api.saveNarration({body: e.target.value}); } catch (error) { ctx.notify(error.message, {error: true}); } render(); }
  });
  v.refresh = render;
  render();
  return v;
}
