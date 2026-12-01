import {storyDrawSource} from '../core/draw.js';
import {REFERENCE_ANLAS} from '../core/novelai.js';
import {KEY_ENGINES} from '../core/keys.js';
import {storyLinkSheet as openStoryPhone, storyLinkNote} from './story-phone.js';
import {createView, esc, btn, field, input, select, textArea, toggle, heading, size, languageField, typedLanguages, groupTitle, help, copyText, bindCombos} from './common.js';
import {buildReport} from '../core/diagnostics.js';
import {saveFile, zipFiles} from '../download.js';
import {browserSpeech, cleanSkip, cleanBody, NARRATION_RATES, NARRATOR} from '../core/narration.js';
import {icon, GLYPH_NAMES} from './icons.js';
import {APPS} from './apps.js';
import {wallpapers, skins, customWallpaper} from './wallpapers.js';
import {glyph} from './icons.js';
import {cleanTheme, deriveTheme, wheelHue, THEME_PRESETS} from '../core/theme-colors.js';
import {themeEditor} from './theme-editor.js';
import {photoCleanup} from './photo-cleanup.js';
import {menu} from './common.js';

import {WORLD_MODES,worldProfile,worldText} from '../core/world.js';

const MARKS = {ok: '✓', warn: '!', error: '✕', info: '·'};
// the 大遊戲 whose saves a backup can hold, by the game's id
const GAME_NAMES = {antarctic: '南極結界'};
const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/avif,image/gif';

export function settingsApp(ctx) {
  const {api} = ctx, v = createView(ctx, 'settings');
  const narrationNote = s => !s.narration.enabled ? '關 · 只讀臺詞' : s.narration.voice === 'role' ? '開 · 旁白用「旁白」角色的配音' : '開 · 旁白用系統朗讀';
  const voiceNote = s => s.general.voiceEnabled === false ? '關' : s.general.voiceMode === 'manual' ? '開 · 手動給樓層配音' : s.general.voiceMode === 'separate' ? '開 · 回覆後單獨配音' : '開 · 正文裡順手寫';
  const drawNote = s => !s.draw.enabled ? '關' : s.draw.mode === 'manual' ? '開 · 手動給樓層配圖' : s.draw.auto ? '開 · 新回覆自動畫' : '開 · 點了才畫';
  /** The page again after a sheet closes. When the phone itself goes, its sheets close before its apps stop: then a
   *  failed read is nobody's business; otherwise it is said. */
  const afterSheet = () => render().catch(error => { if (!v.disposed) ctx.notify(error.message, {error: true}); });
  /** A sheet's language box opens its list like the page's does, until the sheet closes. */
  const sheetCombos = d => { const stop = new ctx.win.AbortController(); bindCombos(d.body, stop.signal); d.onClose(() => stop.abort()); };
  /** A sheet's buttons: what they do, and an error said in a toast. */
  const sheetClicks = (d, run) => d.body.addEventListener('click', async e => {
    const el = e.target.closest('[data-action]');
    if (!el || !d.body.contains(el)) return;
    try { await run(el.dataset.action, el); } catch (error) { ctx.notify(error.message, {error: true}); }
  });
  /**
   * 整篇朗讀: 播放全部 reads the story between the lines too, in the 旁白's voice — the system's (free, not kept) or the
   * 旁白 role's in the 角色 App (an engine's: costs its characters, kept). Tags listed are read past, lines in them too.
   */
  /**
   * 正文聯動手機: what happens on the phone in the story (messages, photos, money, presents, songs, calls, 朋友圈, group
   * messages) really arrives on the phone. Written by the story model at the end of its reply, or — with 回覆後單獨配音
   * or 配圖 — in that request. Besides, every so many replies someone may text first (a request of its own).
   */
  function storyPhoneSheet() { openStoryPhone(ctx, {onClose: afterSheet}); }
  /**
   * 正文語音: every switch of how the story is voiced, in one sheet (0.9.31: 自動挑音色 came from the 角色 App and
   * 去掉舊配音標籤 from 更多). 去掉舊配音標籤 stays with the voice off, as old replies still carry their tags.
   */
  function voiceSheet() {
    const d = ctx.dialog('正文語音', '');
    sheetCombos(d);
    const paint = () => {
      if (!d.live) return;
      const s = api.getState(), g = s.general, on = g.voiceEnabled !== false;
      d.body.innerHTML = `<div class="group pad">${toggle('voiceEnabled', '正文語音', on, '關掉後，聊天請求裡不再加入語音規則，模型只寫普通對白；正文裡已有的語音標籤只顯示中文譯文，不顯示聲波；手機聊天裡的聯絡人也只發文字。開啟後恢復。')}
        ${on ? `${languageField('defaultLanguage', g.defaultLanguage, false, typedLanguages(s))}
          <div class="field"><span>配音方式${help('正文裡順手寫：把配音規則加進正文請求，模型寫故事時順手把臺詞寫成配音格式。只要一次請求，但規則較長，有時會影響正文，或者和破限、文風預設打架、漏寫格式。\n\n回覆後單獨配音：正文模型只管寫故事，不帶任何配音規則；回覆寫完後，外掛用同一個模型再單獨請求一次，把正文裡的臺詞配上音（聲波稍等一會兒才出來）。格式更穩，不擠佔正文，每條回覆多一次請求。\n\n正文出圖也選了「回覆後單獨配圖」的話，配音和配圖合成一次請求，不會多發兩次。\n\n手動給樓層配音：選好要保留的回覆後，在該樓層的小手機工具裡點「給這層樓配音」。')}</span><div class="segmented voice-modes">${[['inline', '正文裡順手寫'], ['separate', '回覆後單獨配音'], ['manual', '手動給樓層配音']].map(([k, l]) => `<button type="button" data-action="voice-mode" data-value="${k}" aria-pressed="${(g.voiceMode || 'inline') === k}">${l}</button>`).join('')}</div>${g.voiceMode === 'manual' ? '<small class="hint">選好回覆後，點該樓層的小手機工具 → 給這層樓配音。刷回覆時不會呼叫配音。</small>' : ''}${g.voiceMode === 'separate' && api.planLatestVoice ? `<div class="actions" style="margin:6px 0 0">${btn('voice-latest', icon('wave') + '給最新回覆配音', 'text-button')}</div>` : ''}</div>
          ${toggle('pregenerate', '提前生成語音', g.pregenerate === true, g.voiceMode === 'manual' ? '手動給這層樓配音後，提前生成並快取臺詞音訊。關閉時，點聲波才生成音訊。' : '開啟後，每條新回覆寫完，外掛就在後臺按順序把裡面的臺詞都生成好、存進快取，不會自己播放；點聲波時直接就能聽，不用再等。\n\n會多花語音額度：沒去聽的回覆、重 roll 掉的那一版也會生成。要開著「儲存空間」裡的「儲存語音快取」。\n\n不開也沒關係：點「整條播放」時，播這一句的同時就在做下一句，句子之間不用等。')}
          ${toggle('autoVoice', '自動挑音色', g.autoVoice === true, '大世界卡里角色多，可以開啟這個：新角色第一次說話時，文字模型按 TA 在正文裡的樣子（角色卡、說過的話、劇情裡的描寫）挑一個音色填上，標「自動挑的」，不滿意在角色 App 裡換或重新挑。\n\n先從角色 App 的「音色收藏夾」裡挑（標好男女、年齡的更容易挑中）；收藏夾裡沒有對得上的，再去引擎的音色庫裡搜（Fish 用公開音色庫，MiniMax 用系統音色，ElevenLabs 用你賬號裡的音色）。挑一次會呼叫一兩次文字模型。')}` : ''}</div>
        <div class="group pad">${toggle('stripVoice', '發給模型時去掉舊配音標籤', g.stripVoice !== false, '不改變酒館裡的正文顯示；只是之後每次請求模型時，舊回覆裡的每句臺詞只留中文譯文，標籤和原文不發，省上下文，也不用自己寫正則。舊回覆全部去掉：留著的那條會被模型當成模板照著學，情緒和句式越寫越固定；格式靠每次注入的語音規則就夠了。出圖塊在「正文出圖」裡另有同樣的開關。')}
          ${on && g.voiceMode !== 'manual' && g.stripVoice !== false ? toggle('voiceExample', '保留最近一條做示範', g.voiceExample === true, '最新一條帶臺詞的回覆不去掉，原樣發給模型當格式示範。模型老是忘了寫配音標籤時再開啟；開啟後它容易照著這條學，越寫越像。') : ''}</div>`;
    };
    paint();
    d.onClose(afterSheet);
    d.body.addEventListener('change', e => {
      const el = e.target, key = el.dataset.field;
      if (!['voiceEnabled', 'defaultLanguage', 'pregenerate', 'autoVoice', 'stripVoice', 'voiceExample'].includes(key)) return;
      try {
        // The language box keeps its list where it is: no repaint.
        if (key === 'defaultLanguage') { api.updateGeneral({defaultLanguage: el.value}); return; }
        api.updateGeneral({[key]: el.checked});
        if (key === 'autoVoice') ctx.notify(el.checked ? '新角色第一次說話時會自動挑音色' : '已關閉自動挑音色');
      } catch (error) { ctx.notify(error.message, {error: true}); }
      paint();
    });
    sheetClicks(d, async (action, el) => {
      if (action === 'voice-mode') { api.updateGeneral({voiceMode: el.dataset.value}); paint(); ctx.notify(el.dataset.value === 'manual' ? '已切換為手動給樓層配音' : el.dataset.value === 'separate' ? '以後回覆寫完再單獨配音' : '以後模型寫正文時順手寫配音'); }
      if (action === 'voice-latest') await v.busy(el, async () => { const n = await api.planLatestVoice(); ctx.notify(n ? `配好了 ${n} 句臺詞` : '這條回覆裡沒有找到臺詞'); });
    });
  }
  /**
   * 正文出圖: every switch of how story replies get pictures, in one sheet (0.9.31: 自動出圖, 預設收起 and 去掉舊出圖塊
   * came from the 繪圖 App, which keeps only its engines, 畫風 and drawing). 預設收起 and 去掉舊出圖塊 stay with it off:
   * the pictures already in the chat keep using them.
   */
  function drawSheet() {
    const d = ctx.dialog('正文出圖', '');
    const paint = () => {
      if (!d.live) return;
      const w = api.getState().draw, on = !!w.enabled, rules = w.presets.find(p => p.id === w.activePreset) || w.presets[0];
      d.body.innerHTML = `<div class="group pad">${toggle('drawEnabled', '正文出圖', on, '開啟後，按所選方式給正文配圖。手動模式在點樓層工具後使用當前配圖預設。用哪個引擎、什麼畫風在繪圖 App 裡選；免費檔守衛在繪圖 App 的「參數」裡。')}
        ${on ? `<div class="field"><span>配圖方式${help('單獨配圖：正文模型只管寫故事；回覆寫完後，外掛用同一個模型再單獨請求一次，讀這條回覆、挑畫面、寫出圖塊，再把圖插到對應的段落後面。出圖規則不會擠佔正文，張數和格式更穩，每條回覆多一次請求。正文語音也選了「回覆後單獨配音」的話，配音和配圖合成一次請求。\n\n正文裡順手寫：把出圖規則加進正文請求，模型寫故事時順手寫出圖塊。只要一次請求，但規則較長，偶爾會影響正文或漏寫。\n\n手動給樓層配圖：選好要保留的回覆後，點樓層的小手機工具 → 給這層樓配圖，按當前規則挑畫面並生成。')}</span><div class="segmented voice-modes">${[['inline', '正文裡順手寫'], ['separate', '回覆後單獨配圖'], ['manual', '手動給樓層配圖']].map(([k, l]) => `<button type="button" data-action="draw-mode" data-value="${k}" aria-pressed="${w.mode === k}">${l}</button>`).join('')}</div>${w.mode === 'manual' ? '<small class="hint">選好回覆後，點該樓層的小手機工具 → 給這層樓配圖。生成或重刷回覆時不會自動配圖。</small>' : ''}${api.planLatestPictures ? `<div class="actions" style="margin:6px 0 0">${btn('draw-latest', icon('image') + '給最新回覆配圖', 'text-button')}</div>` : ''}</div>
          ${w.mode !== 'manual' ? toggle('drawAuto', '新回覆自動出圖', w.auto, '正文寫好後開始生成配圖。可能扣點的圖片按下方的授權設定處理。') : ''}
          ${w.engine === 'nai' ? toggle('storyNaiRef', '使用 NovelAI 角色參考圖', w.storyNaiRef, `從角色 App 取出鏡角色的參考圖，每張配圖最多帶一張，額外 ${REFERENCE_ANLAS} Anlas（V3 模型不支援會自動跳過）。自動生成沿用當前連線的扣點授權，手動生成會先提示確認。`) : ''}
          ${w.mode !== 'manual' && w.auto && storyDrawSource(w) ? toggle('storyPaid', '允許自動扣點出圖', w.storyPaidSource === storyDrawSource(w), '僅限當前繪圖連線的正文配圖，包括中轉無法確認免費額度的圖片。每張圖都可能計費。') : ''}
          <button class="list-row" data-action="draw-rules"><span><strong>編輯出圖規則</strong><small>每條回覆出 ${rules?.count ?? 1} 張圖</small></span>${icon('next')}</button>` : ''}</div>
        <div class="group pad">${toggle('selectionDraw', '劃選文字生圖', w.selectionDraw !== false, '在酒館正文和書架的文字選擇選單中顯示生圖入口。')}
          ${toggle('drawFold', '正文圖片預設收起', w.fold, '收起後正文裡只留一個小縮圖，點開再看，手機上不佔地方。每張圖也可以單獨收起或展開。')}
          ${toggle('drawStrip', '發給模型時去掉舊出圖塊', w.strip, '出圖塊留在聊天記錄裡（圖片靠它顯示），但之後每次請求模型時會把它們去掉，省下上下文。正文出圖關著時也照樣去掉。')}</div>`;
    };
    paint();
    d.onClose(afterSheet);
    const KEYS = {storyNaiRef:'storyNaiRef', selectionDraw:'selectionDraw', drawEnabled: 'enabled', drawAuto: 'auto', drawFold: 'fold', drawStrip: 'strip'};
    d.body.addEventListener('change', async e => {
      if (e.target.dataset.field === 'storyPaid') {
        const source = storyDrawSource(api.getState().draw), box = e.target, enable = box.checked;
        box.disabled = true;
        try {
          if (enable && !await ctx.confirm('允許正文配圖自動扣點？','每張正文配圖都可能按當前服務的價格扣點。中轉無法確認額度時也會生成。',{over:true})) return;
          if (d.live && source === storyDrawSource(api.getState().draw)) api.saveDraw({storyPaidSource:enable ? source : ''});
        } catch (error) { ctx.notify(error.message, {error:true}); }
        finally { paint(); }
        return;
      }
      const key = KEYS[e.target.dataset.field];
      if (!key) return;
      try { api.saveDraw({[key]: e.target.checked}); } catch (error) { ctx.notify(error.message, {error: true}); }
      paint();
    });
    sheetClicks(d, async (action, el) => {
      if (action === 'draw-mode') { api.saveDraw({mode: el.dataset.value}); paint(); ctx.notify(el.dataset.value === 'manual' ? '已切換為手動給樓層配圖' : el.dataset.value === 'separate' ? '以後回覆寫完再單獨配圖' : '以後模型寫正文時順手寫出圖塊'); }
      if (action === 'draw-latest') await v.busy(el, () => api.planLatestPictures());
      // To the rules in 預設 (opening an app closes the sheet).
      if (action === 'draw-rules') { ctx.open('presets'); ctx.showPresetKind?.('draw'); }
    });
  }
  function narrationSheet() {
    const speech = browserSpeech(ctx.win);
    const d = ctx.dialog('整篇朗讀', '');
    const paint = () => {
      if (!d.live) return;
      const n = api.getState().narration, role = api.getState().routes.find(r => r.name === NARRATOR), voices = speech?.voices() || [];
      const chinese = voices.filter(x => /^(zh|cmn)/i.test(x.lang)), others = voices.filter(x => !/^(zh|cmn)/i.test(x.lang));
      d.body.innerHTML = `<div class="group pad">${toggle('nar-enabled', '整篇朗讀', n.enabled, '點「整條」或「播放全部」時，臺詞之間的敘述也讀出來：敘述用旁白的聲音，臺詞還是各個角色的聲音。單獨點一句臺詞時只讀那一句。\n\n敘述就是回覆裡臺詞以外的文字，不用再請求模型，不花模型的 token。')}
        <div class="field"><span>旁白的聲音${help('系統朗讀：用手機或電腦自帶的聲音，免費，不花配音額度；聲音好不好聽看裝置（Edge、蘋果裝置上比較自然）。直接讀出來，不能快取，也不能下載。\n\n配音引擎：在角色 App 裡給一個叫「旁白」的角色選音色，和別的角色一樣用 Fish 等引擎生成，按字數花配音額度（敘述往往比臺詞長好幾倍）；生成過的會快取，可以下載。')}</span>
          <div class="segmented" style="margin:0">${[['system', '系統朗讀'], ['role', '配音引擎']].map(([k, l]) => `<button type="button" data-nar-voice="${k}" aria-pressed="${n.voice === k}">${l}</button>`).join('')}</div></div>
        ${n.voice === 'system' ? (speech ? `${field('聲音', select('nar-system', n.systemVoice, [['', '自動（中文的第一個）'], ...chinese.map(x => [x.id, x.name]), ...others.map(x => [x.id, `${x.name}（${x.lang}）`])]))}
          ${field('語速', select('nar-rate', n.rate, NARRATION_RATES.map(r => [r, r === 1 ? '正常' : r + ' 倍'])))}
          <div class="actions">${btn('nar-try', icon('play', true) + '試聽', 'secondary')}</div>` : '<p class="hint">這個瀏覽器不能系統朗讀，換成「配音引擎」，或者換個瀏覽器。</p>')
        : `<p class="hint">${role?.voice ? `用角色 App 裡「旁白」的音色。` : '還沒有「旁白」這個角色的音色：選好之前，敘述會跳過，只讀臺詞。'}</p><div class="actions">${btn('nar-role', icon('wave') + (role ? '設定旁白的音色' : '新建「旁白」角色'), 'secondary')}</div>`}
        ${field('正文標籤', input('nar-body', (n.body || []).join('、'), 'text', 'placeholder="content、正文"'), '回覆用這些標籤包著正文時（比如預設要求把正文寫在 <content>…</content> 裡），只讀標籤裡面的，前後的狀態列、摘要、小劇場都不讀。寫標籤名，用頓號或逗號隔開；回覆裡沒有這些標籤時照常讀整條。清空就總是讀整條。和視覺小說、單獨配音、單獨配圖及小手機讀取的劇情共用，不受整篇朗讀開關影響。')}
        ${field('排除的內容', textArea('nar-skip', n.skip.join('、'), 'rows="3" placeholder="小劇場、狀態列"'), '寫標籤名，用頓號或逗號隔開：寫「小劇場」，就會跳過 <小劇場>…</小劇場> 裡的全部內容（裡面的臺詞也不讀）。程式碼塊、註釋、思考，以及小手機自己的出圖、音效、音樂、手機訊息標籤，總是跳過。')}</div>`;
    };
    paint();
    // System voices can arrive a moment later.
    const later = () => paint();
    ctx.win.speechSynthesis?.addEventListener?.('voiceschanged', later);
    d.onClose(() => { ctx.win.speechSynthesis?.removeEventListener?.('voiceschanged', later); afterSheet(); });
    const save = patch => { try { api.saveNarration(patch); } catch (error) { ctx.notify(error.message, {error: true}); } paint(); };
    d.body.addEventListener('change', e => {
      const el = e.target;
      if (el.dataset.field === 'nar-enabled') { save({enabled: el.checked}); ctx.notify(el.checked ? '播放全部時會連敘述一起讀' : '播放全部時只讀臺詞'); }
      if (el.dataset.field === 'nar-system') save({systemVoice: el.value});
      if (el.dataset.field === 'nar-rate') save({rate: Number(el.value)});
      if (el.dataset.field === 'nar-skip') save({skip: cleanSkip(el.value)});
      if (el.dataset.field === 'nar-body') save({body: cleanBody(el.value)});
    });
    d.body.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.narVoice) save({voice: b.dataset.narVoice});
      if (b.dataset.action === 'nar-try') { const n = api.getState().narration; speech?.speak('夜色漸深，街燈一盞一盞亮了起來。', {voice: n.systemVoice, rate: n.rate}).catch(error => { if (error.name !== 'AbortError') ctx.notify(error.message, {error: true}); }); }
      if (b.dataset.action === 'nar-role') { d.close(); ctx.openPendingRole(NARRATOR); }
    });
  }
  let appearance = null, check = null, backup = null, restore = null, storage = false, epoch = 0, subPage = null;
  const themes = themeEditor({ctx, v});
  let looks = null;
  const glyphName = key => APPS[key]?.name || GLYPH_NAMES[key] || key;

  const backupParts = () => Object.fromEntries(Object.entries(api.backupParts()).filter(([key]) => key !== 'favorites'));

  // The self-check page: what core/diagnostics.js found, grouped, with the plain report to copy, save or send.
  function renderCheck() {
    const intro = '';
    if (check.loading) { v.draw(heading('自檢', help('自檢會看外掛、酒館、瀏覽器、金鑰和最近一條回覆有沒有問題。出問題時可以把報告複製給幫你的人，報告裡沒有金鑰。'), 'Self-check') + '<div class="group pad"><p class="help-copy">正在檢查……</p></div>' + intro); return; }
    const {sections, counts, text} = check.report, level = counts.error ? 'error' : counts.warn ? 'warn' : 'ok';
    v.draw(heading('自檢', help('自檢會看外掛、酒館、瀏覽器、金鑰和最近一條回覆有沒有問題。出問題時可以把報告複製給幫你的人，報告裡沒有金鑰。'), 'Self-check')
      + `<div class="check-summary" data-level="${level}"><strong>${counts.error ? `發現 ${counts.error} 個問題` : counts.warn ? `有 ${counts.warn} 條提醒` : '一切正常'}</strong><small>問題 ${counts.error} · 提醒 ${counts.warn} · 正常 ${counts.ok}</small></div>`
      + sections.map(s => groupTitle(s.title) + `<div class="group pad">${s.items.map(i => `<div class="check-row" data-level="${i.level}"><span class="check-mark" aria-hidden="true">${MARKS[i.level]}</span><div><strong>${esc(i.label)}</strong>${i.detail ? `<small>${esc(i.detail)}</small>` : ''}</div></div>`).join('')}</div>`).join('')
      + `<div class="actions">${btn('copy-report', icon('copy') + '複製報告', 'primary')}${btn('save-report', icon('download') + '下載報告', 'secondary')}</div>`
      + `<div class="actions">${btn('run-check', icon('refresh') + '再查一次', 'secondary')}</div>`
      + `<details class="report-text"><summary>報告原文（複製不了時長按這裡手動複製）</summary><textarea readonly rows="12" aria-label="報告原文">${esc(text)}</textarea></details>` + intro);
  }
  // Backup: pick the parts, see how much each holds, and save one file.
  async function renderBackup(ticket) {
    const [library, threads, moments, assistant, more] = await Promise.all([api.libraryStats().catch(() => null), api.listThreads().catch(() => null), api.listMoments().catch(() => null), api.assistantThreads().catch(() => null), api.backupCounts().catch(() => null)]);
    if (v.disposed || ticket !== epoch) return;
    const s = api.getState(), n = (value, unit) => value === null || value === undefined ? '讀不到' : `${value} ${unit}`;
    const big = bytes => bytes ? ` · 約 ${size(bytes)}` : '';
    const rowCounts = more ? {forum: `${more.forum} 個帖子`, peek: `${more.peek} 部手機`, music: `${more.playlists} 個歌單 · ${more.songs} 首本機的歌${big(more.musicBytes)}`, sounds: `${more.sounds} 個聲音${big(more.soundBytes)}`, paint: `${more.works} 幅${big(more.workBytes)}`, ledger: `${more.ledger} 天的用量`, wardrobe: `${more.wardrobe} 件衣服和搭配`, theater: `${more.theater} 段小劇場`, looks: `${more.looks} 個${big(more.lookBytes)}`, games: more.games?.length ? more.games.map(g => `${GAME_NAMES[g.game] || g.game} · 第 ${g.day} 天`).join('、') : '還沒有存檔'} : {forum: '讀不到', peek: '讀不到', music: '讀不到', sounds: '讀不到', paint: '讀不到', ledger: '讀不到', wardrobe: '讀不到', theater: '讀不到', looks: '讀不到', games: '讀不到'};
    const counts = {...rowCounts, settings: `${s.routes.length} 個角色`, vnFiles: vnFileCount(s), chats: n(threads?.length, '段'), memories: '各段聊天的摘要、階段總結和長期總覽', assistant: n(assistant?.length, '段會話'), moments: n(moments?.length, '條'), notes: n(library?.notes, '條'), photos: n(library?.photos, '張'), favorites: n(library?.favorites, '段'), vibes: library ? `${library.vibes} 個 · ${s.draw.vibe.groups.length} 組` : '讀不到', books: n(library?.books, '本'), keys: savedKeys() ? `這臺瀏覽器裡的 ${savedKeys()} 個金鑰` : '這臺瀏覽器裡還沒有金鑰'};
    v.draw(heading('備份', help('備份是一個 .json 檔案，可以存在電腦、手機或網盤裡。相簿、本機的歌和畫畫的作品都在檔案裡，可能很大：每項下面寫了大約多大，不要的可以關掉。\n視覺小說的立繪和模型存在酒館裡，設定只記著它們在哪；勾上「視覺小說的立繪和模型」才會把圖片和模型檔案一起放進備份，換個酒館或者後來刪了也能恢復。\n聊天記錄和聊天記憶可以分別選擇；助手會話連同各自的記憶一起儲存。助手已傳送的圖片和文字附件隨會話儲存，生成的圖片需同時勾選「相簿」。向量檢索快取不備份，恢復後需要時重建。\n金鑰預設不放進去；開啟「金鑰」後會用你設的密碼加密，恢復時輸入同一個密碼才能取出來，沒有密碼的人拿到檔案也看不到金鑰。\n相簿和 Vibe 多的話，檔案會比較大。'), 'Backup')
      + `<div class="group">${Object.entries(backupParts()).map(([key, label]) => key === 'keys' && !savedKeys() ? `<div class="setting-row"><span class="row-text"><strong>${esc(label)}</strong><small>這臺瀏覽器裡還沒有金鑰</small></span></div>` : partRow(key, label, counts[key], backup.parts.has(key))).join('')}</div>`
      + (backup.parts.has('keys') ? keyPasswordFields() : '')
      + `<div class="actions">${btn('make-backup', icon('download') + '生成備份檔案', 'primary', canBackup() ? '' : 'disabled')}</div>`);
  }
  /** How many 立繪 and 模型 files the 視覺小說 uses (they live in the tavern; the backup carries them). */
  const vnFileCount = s => { const files = new Set(), json = JSON.stringify(s.vn?.cast || {}); for (const m of json.matchAll(/"(\/?user\/(?:images|files)\/[^"\\]+)"/g)) files.add(m[1]); const models = [...files].filter(f => /user\/files\//.test(f)).length; return `${files.size - models} 張立繪${models ? ` · ${models} 個模型` : ''}`; };
  const savedKeys = () => KEY_ENGINES.filter(engine => { try { return api.keyStatus(engine); } catch { return false; } }).length;
  const passwordOk = () => !backup.parts.has('keys') || backup.password.length >= 6 && backup.password === backup.again;
  const canBackup = () => backup.parts.size > 0 && passwordOk();
  function keyPasswordFields() {
    return `<div class="group pad">${field('備份密碼', input('backup-password', backup.password, 'password', 'autocomplete="new-password" minlength="6"'), '至少 6 位。恢復時要輸入這個密碼才能取出金鑰；密碼忘了，金鑰就取不出來（備份裡的其他內容不受影響）。')}
      ${field('再輸一次', input('backup-again', backup.again, 'password', 'autocomplete="new-password"'))}<p class="hint" data-password-note>${esc(passwordNote())}</p></div>`;
  }
  const passwordNote = () => !backup.password ? '' : backup.password.length < 6 ? '密碼至少 6 位' : backup.again && backup.again !== backup.password ? '兩次輸入的不一樣' : backup.again ? '可以了' : '';
  // Restore: what the chosen file holds, which parts to take, and whether to merge or replace.
  function renderRestore() {
    const {info, parts, replace} = restore, sum = info.summary, labels = backupParts();
    const counts = {forum: sum.forum != null && `${sum.forum} 項`, peek: sum.peek != null && `${sum.peek} 部手機`, music: sum.music != null && `${sum.music} 項`, sounds: sum.sounds != null && `${sum.sounds} 個聲音`, paint: sum.paint != null && `${sum.paint} 幅`, ledger: sum.ledger != null && `${sum.ledger} 項`, wardrobe: sum.wardrobe != null && `${sum.wardrobe} 項`, theater: sum.theater != null && `${sum.theater} 段`, looks: sum.looks != null && `${sum.looks} 個主題`, games: sum.games != null && `${sum.games} 個存檔`, settings: sum.settings && `${sum.settings.roles} 個角色`, vnFiles: sum.vnFiles != null && `${sum.vnFiles} 個檔案（酒館裡缺的才放回去）`, chats: sum.chats !== null && `${sum.chats} 段`, memories: sum.memories != null && `${sum.memories} 份記憶`, assistant: sum.assistant != null && `${sum.assistant} 段會話`, moments: sum.moments != null && `${sum.moments} 條`, notes: sum.notes !== null && `${sum.notes} 條`, photos: sum.photos !== null && `${sum.photos} 張`, favorites: sum.favorites !== null && `${sum.favorites} 段`, vibes: sum.vibes != null && `${sum.vibes.vibes} 個 · ${sum.vibes.groups} 組`, books: sum.books != null && `${sum.books} 本`, keys: sum.keys != null && `${sum.keys} 個金鑰（要輸入備份時的密碼）`};
    const when = info.createdAt ? new Date(info.createdAt).toLocaleString('zh-TW', {hour12: false}) : '未知';
    v.draw(heading('恢復', '', 'Restore')
      + `<div class="group pad"><p class="help-copy">備份時間：${esc(when)}${info.version ? ` · 外掛 ${esc(info.version)}` : ''}</p></div>`
      + groupTitle('要恢復的內容')
      + `<div class="group">${Object.entries(labels).map(([key, label]) => counts[key] ? partRow(key, label, counts[key], parts.has(key)) : `<div class="setting-row"><span class="row-text"><strong>${esc(label)}</strong><small>備份裡沒有</small></span></div>`).join('')}</div>`
      + (parts.has('keys') ? `<div class="group pad">${field('備份密碼', input('restore-password', restore.password || '', 'password', 'autocomplete="current-password"'), '輸入備份時設的密碼，才能取出裡面的金鑰。')}</div>` : '')
      + groupTitle('方式')
      + `<div class="segmented"><button data-action="restore-mode" data-value="merge" aria-pressed="${!replace}">合併</button><button data-action="restore-mode" data-value="replace" aria-pressed="${replace}">替換</button></div>`
      + `<p class="hint">${replace ? '替換：選中的內容會先清空，再換成備份裡的。' : '合併：現在的內容都保留，備份裡同一條（同一張照片、同一段聊天）會覆蓋現在的。'}設定和預設總是整體換成備份裡的；金鑰不受影響。舊備份未包含的記憶部分不會被清空。</p>`
      + `<div class="actions">${btn('do-restore', icon('refresh') + '開始恢復', 'primary', parts.size ? '' : 'disabled')}</div>`);
  }
  const partRow = (key, label, detail, on) => `<div class="setting-row"><span class="row-text"><strong>${esc(label)}</strong><small>${esc(detail)}</small></span><input class="switch" type="checkbox" data-part="${key}" aria-label="${esc(label)}" ${on ? 'checked' : ''}></div>`;
  const restored = done => [done.keys && `${done.keys} 個金鑰`, done.settings && '設定和預設', done.vnFiles && `${done.vnFiles} 個立繪和模型檔案`, done.forum && `${done.forum} 項論壇內容`, done.peek && `${done.peek} 部查手機`, done.music && `${done.music} 項音樂`, done.sounds && `${done.sounds} 個聲音`, done.paint && `${done.paint} 幅畫`, done.ledger && '賬本', done.wardrobe && `${done.wardrobe} 項衣櫃`, done.theater && `${done.theater} 段小劇場`, done.looks && `${done.looks} 個主題`, done.games && `${done.games} 個大遊戲存檔`, done.chats && `${done.chats} 段聊天`, done.memories && `${done.memories} 份聊天記憶`, done.assistant && `${done.assistant} 段助手會話`, done.moments && `${done.moments} 條朋友圈`, done.notes && `${done.notes} 條備忘錄`, done.photos && `${done.photos} 張照片`, done.favorites && `${done.favorites} 段收藏`, done.vibes && `${done.vibes} 個 Vibe`, done.books && `${done.books} 本繪本`].filter(Boolean).join('、');

  /** 儲存到酒館: the switch, and when it is on, when it last synced and what the tavern holds. */
  function syncRows() {
    const st = api.syncStatus?.();
    if (!st) return '';
    const time = at => new Date(at).toLocaleString('zh-TW', {hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'});
    const state = !st.available ? worldText('在酒館裡開啟傳音玉符時才能同步')
      : st.busy ? '正在同步……'
      : st.error ? '同步失敗：' + st.error
      : st.lastAt ? '上次同步 ' + time(st.lastAt) : st.pending ? '有改動，馬上同步' : '還沒同步過';
    const remote = st.remote?.savedAt ? `酒館裡的是${st.remote.deviceName ? ' ' + st.remote.deviceName + ' ' : ''}在 ${time(st.remote.savedAt)} 存的` : '';
    return toggle('syncEnabled', '儲存到酒館', st.enabled, '聊天和記憶、助手、朋友圈、論壇、查手機、備忘錄、相簿、繪本、Vibe、收藏的語音、音樂、音效、畫畫的作品、賬本、衣櫃、小劇場、我的主題和大遊戲存檔存進酒館裡你賬號的資料夾（data/你的使用者名稱/user/files）。換一臺裝置、換個瀏覽器開啟酒館，小手機裡的東西都還在；清了瀏覽器資料也不會丟。有改動幾秒後自動儲存，開啟小手機時自動讀取別的裝置的新內容。兩臺裝置都改了同一段聊天或同一條朋友圈時，會合併成一份（訊息和評論都保留）；只有一邊改過就直接用那一邊的。助手已傳送的附件隨會話儲存，生成的圖片儲存在相簿。金鑰不會存進去；語音快取、收藏的語音和向量檢索快取也不存，需要時重新生成。\n\n想刪掉酒館裡存的那份：儲存空間 → 酒館裡存的那份。')
      + (st.enabled ? `<div class="setting-row"><span class="row-text"><strong data-sync-state>${esc(state)}</strong>${remote ? `<small>${esc(remote)}</small>` : ''}</span>${btn('sync-now', icon('refresh') + '立即同步', 'chip-button', st.busy || !st.available ? 'disabled' : '')}</div>` : '');
  }
  async function clearTavernCopy() {
    try { const n = await api.clearSyncFiles(); ctx.notify(n ? '酒館裡的那份已刪除' : '酒館裡沒有存過'); } catch (error) { ctx.notify(error.message, {error: true}); }
    await render();
  }
  /**
   * 本地資料: one row with what this device holds in all (voice cache included); opened, each kind with its count
   * and size, and the in-text pictures of this chat, which are kept in the tavern.
   */
  function storageFold(cache, library, drawn, chatPictures, budget, kept) {
    const row = (label, note, amount, extra = '') => `<div class="setting-row"><span class="row-text"><strong>${label}</strong>${note ? `<small>${note}</small>` : ''}</span><small class="part-size">${amount}</small>${extra}</div>`;
    const parts = [
      cache.available && cache.count ? row('語音快取', `${cache.count} 段`, size(cache.bytes)) : '',
      ...(library ? [['photos', '相簿', '張'], ['favorites', '語音收藏', '段'], ['references', '參考音訊', '段'], ['vibes', 'Vibe 參考圖', '張'], ['notes', '備忘錄', '條']].filter(([k]) => library[k])
        .map(([k, label, unit]) => row(label, `${library[k]} ${unit}${k === 'photos' && drawn?.count ? `，畫出來的 ${drawn.count} 張` : ''}`, size(library.sizes?.[k] || 0),
          k === 'vibes' && (library.sizes?.vibes || 0) > 300 * 1024 * library.vibes ? btn('vibes-compact', '壓縮原圖', 'chip-button') : '')) : []),
      kept?.length ? row('我的主題', `${kept.length} 個`, size(kept.reduce((n, look) => n + (look.size || 0), 0))) : '',
      chatPictures?.count ? row('當前聊天的正文圖片', `${chatPictures.count} 張`, '存在酒館') : '',
      // How much there is: a share of what this browser gives the site, so a computer keeps more than a phone.
      library ? row('最多能存', `只是上限，不會先佔著：手機裡實際只用上面這些。相簿和收藏這些最多 ${size(library.limit)}，語音快取最多 ${size(cache.limit || 0)}（滿了先清最早的）${budget?.quota ? `；按瀏覽器給小手機所在網站的 ${size(budget.quota)} 算的` : ''}${budget?.persisted ? '，已設為長期儲存' : ''}。`, '') : ''
    ].filter(Boolean);
    const total = library ? `已用 ${size(library.bytes + (cache.available ? cache.bytes : 0))} · 最多 ${size(library.limit + (cache.available ? cache.limit || 0 : 0))}` : '無法讀取';
    return `<details class="storage-fold" data-group="storage-parts"><summary><span>本地資料</span><small>${total}</small></summary>${parts.join('') || '<div class="setting-row"><span>什麼都沒有存</span></div>'}</details>`;
  }
  /**
   * 壓縮舊圖: the album's drawn PNGs kept as WebP at full size (core/thumbnail.js packPicture). The originals can be
   * downloaded first, in zips of under 150 MB (a phone holds a whole zip in memory while making it). Pressing 壓縮 asks
   * once more on the button itself: a confirm would close this sheet.
   */
  async function packOld() {
    let plan = await api.packablePhotos(30), part = 0, sure = false, packing = false;
    if (v.disposed) return;
    const sync = api.syncStatus?.()?.enabled;
    const d = ctx.dialog('壓縮相簿裡的舊圖', `<p class="help-copy" data-keep-hint>壓縮後原圖就沒有了，想留原圖請先打包下載。</p>
      <p class="help-copy">畫出來的圖多是 PNG，一張一兩 MB，大的更多。壓成同樣大小的 WebP，看起來基本一樣，一般只剩十分之一。圖裡帶的 NovelAI 參數會去掉（點開照片看到的「參數」還在）。設成桌布、圖示、頭像和聊天背景的圖，還有會動的圖，不會壓縮。${sync ? '開著「儲存到酒館」，酒館裡那份也會換成壓縮後的。' : ''}</p>
      ${field('壓縮哪些', select('pack-days', '30', [['30', '30 天前存的'], ['7', '7 天前存的'], ['0', '全部']]))}
      <p class="hint" data-pack-plan aria-live="polite"></p>
      <div class="actions">${btn('pack-download', icon('download') + '先打包下載原圖', 'secondary')}${btn('pack-go', '壓縮', 'primary')}</div>`);
    const LIMIT = 150 * 1024 * 1024;
    const parts = () => {
      const out = [];
      for (const p of plan.photos) { const last = out.at(-1); if (last && last.bytes + p.size <= LIMIT) { last.list.push(p); last.bytes += p.size; } else out.push({list: [p], bytes: p.size}); }
      return out.map(x => x.list);
    };
    const $ = s => d.body.querySelector(s);
    const show = (note = '') => {
      const n = parts().length;
      $('[data-pack-plan]').textContent = note || (plan.count ? `${plan.count} 張，共 ${size(plan.bytes)}${n > 1 ? `；原圖分 ${n} 包下載，每包不到 150 MB` : ''}` : '沒有要壓縮的圖');
      $('[data-action=pack-download]').disabled = $('[data-action=pack-go]').disabled = packing || !plan.count;
      $('[data-action=pack-download]').innerHTML = icon('download') + (n && part >= n ? '原圖都下載好了' : n > 1 ? `先打包下載原圖（第 ${part + 1}/${n} 包）` : '先打包下載原圖');
      $('[data-action=pack-go]').textContent = sure ? '確定壓縮？原圖會沒有' : '壓縮';
    };
    show();
    d.body.addEventListener('change', async e => {
      if (!e.target.matches('[data-field=pack-days]')) return;
      plan = await api.packablePhotos(Number(e.target.value)); part = 0; sure = false;
      if (d.live) show();
    });
    d.body.addEventListener('click', async e => {
      const b = e.target.closest('[data-action]');
      if (!b || b.disabled || packing) return;
      if (b.dataset.action === 'pack-download') {
        const all = parts(), list = all[part];
        if (!list) return;
        b.disabled = true;
        try {
          const files = [];
          for (const p of list) { const photo = await api.getPhoto(p.id); if (photo?.blob) files.push({name: photo.name, blob: photo.blob}); }
          const t = new Date(), stamp = `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}`;
          const name = await saveFile(ctx.doc, await zipFiles(files), `ST-iPhonie 原圖 ${stamp}${all.length > 1 ? ` 第 ${part + 1} 包` : ''} ${files.length} 張`);
          part++;
          ctx.notify(`已下載 ${files.length} 張原圖：${name}`);
        } catch (error) { ctx.notify(error.message, {error: true}); }
        if (d.live) show();
      }
      if (b.dataset.action === 'pack-go') {
        if (!sure) { sure = true; show(); return; }
        packing = true;
        const ids = plan.photos.map(p => p.id), total = {count: 0, skipped: 0, before: 0, after: 0};
        d.body.querySelectorAll('button, select').forEach(x => { x.disabled = true; });
        try {
          for (let i = 0; i < ids.length && d.live; i += 4) {
            show(`正在壓縮 ${i + 1}–${Math.min(i + 4, ids.length)} / ${ids.length}……`);
            const r = await api.packPhotos(ids.slice(i, i + 4));
            if (!d.live || v.disposed) return;
            for (const k of Object.keys(total)) total[k] += r[k];
          }
          ctx.notify(total.count ? `壓縮了 ${total.count} 張，從 ${size(total.before)} 變成 ${size(total.after)}${total.skipped ? `；${total.skipped} 張壓了也省不了多少，保持原樣` : ''}` : '這些圖壓了也省不了多少，都保持原樣');
        } catch (error) { if (!d.live || v.disposed) return; ctx.notify(error.message, {error: true}); }
        d.close();
        await afterSheet();
      }
    });
  }
  /** 清除相簿裡的繪圖: pick which of the drawn photos go (all ticked), with how many and how big each is. */
  async function clearDrawn() {
    const drawn = await api.generatedPhotos();
    const rows = Object.entries(drawn.sources).filter(([, x]) => x.count);
    if (!rows.length) { ctx.notify('相簿裡沒有畫出來的圖'); return; }
    const d = ctx.dialog('清除相簿裡的繪圖', `<p class="help-copy">勾上要清的。自己匯入的照片不會動；正文裡的圖片存在酒館，不受影響。清掉的朋友圈配圖和查手機照片會變回「沒畫」，想要可以再畫。</p>
      <div class="group">${rows.map(([key, x]) => `<label class="setting-row"><span>${esc(x.label)}<small> · ${x.count} 張 · ${size(x.bytes)}</small></span><input type="checkbox" data-drawn="${key}" checked></label>`).join('')}</div>
      <div class="actions">${btn('drawn-go', icon('trash') + '清除', 'danger')}</div>`);
    d.body.addEventListener('click', async e => {
      const go = e.target.closest('[data-action=drawn-go]');
      if (!go) return;
      const keys = [...d.body.querySelectorAll('[data-drawn]:checked')].map(x => x.dataset.drawn);
      if (!keys.length) { ctx.notify('先勾上要清的'); return; }
      go.disabled = true;
      try { const n = await api.deleteGeneratedPhotos(keys); d.close(); await render(); ctx.notify(`已清除 ${n} 張`); }
      catch (error) { go.disabled = false; ctx.notify(error.message, {error: true}); }
    });
  }
  v.onSync = () => { if (subPage) subPage.synced?.(); else if (!appearance && !check && !backup && !restore) render().catch(() => {}); };

  async function runCheck() {
    check = {loading: true};
    await render();
    try { const facts = await api.diagnose(); if (check) check = {report: buildReport(facts)}; }
    catch (error) { check = null; await render(); throw error; }
    await render();
  }

  function renderAppearance() {
    const d = appearance, choices = d.theme ? {custom: customWallpaper(d.theme, ctx.doc.documentElement.dataset.theme === 'dark'), ...wallpapers} : wallpapers;
    v.draw(heading('桌布與圖示', '', 'Appearance')
      + groupTitle('桌布')
      + `<div class="group pad"><div class="wallpaper-options">${Object.entries(choices).map(([key, w]) => `<button class="wallpaper-choice" data-action="wallpaper" data-key="${key}" aria-pressed="${d.wallpaper.kind === 'builtin' && d.wallpaper.key === key}"><span style="--p:${w.background};--ps:${w.size || 'auto'};--pp:${w.pos || 'center'}"></span>${w.name}</button>`).join('')}</div>
        <label class="secondary file-button">${icon('image')}選擇本地圖片作桌布<input type="file" data-personal-file="wallpaper" aria-label="選擇本地桌布" accept="${IMAGE_TYPES}"></label>
        ${d.wallpaper.kind === 'photo' ? `<p class="hint">現在用的是自己的照片。</p><div class="actions">${btn('photo-off', '換回主題桌布', 'secondary')}${btn('photo-delete', icon('trash') + '刪除這張照片', 'danger')}</div>` : ''}
        ${d.wallpaper.kind === 'look' ? `<p class="hint">現在用的是「我的主題」裡的桌布。</p><div class="actions">${btn('photo-off', '換回主題桌布', 'secondary')}</div>` : ''}
        ${field('圖示外觀', select('iconStyle', d.iconStyle, [['color', '彩色'], ['glass', '玻璃'], ['mono', '單色']]))}${d.iconStyle === 'mono' ? monoTools(d) : ''}</div>`
      + groupTitle('應用圖示')
      + `<div class="group">${Object.entries(APPS).map(([app, meta]) => `<div class="icon-settings-row"><strong>${meta.name}</strong>${select('glyph', d.icons[app]?.kind === 'glyph' ? d.icons[app].key : 'default', api.phoneCatalog.glyphs.map(key => [key, glyphName(key)]), `data-icon-app="${app}"`).replace('aria-label="glyph"', `aria-label="${meta.name}圖示"`)}<label class="chip-button file-button">${d.icons[app]?.kind === 'photo' || d.icons[app]?.kind === 'look' ? '換圖' : '用圖片'}<input type="file" data-personal-file="icon" data-app="${app}" aria-label="${meta.name}圖示圖片" accept="${IMAGE_TYPES}"></label></div>`).join('')}</div>`
      + `<div class="savebar">${btn('cancel-appearance', '取消', 'secondary')}${btn('save-appearance', '應用', 'primary')}</div>`);
  }

  /** The colour of 單色 icons: grey, the theme's, or a hue of one's own; a few icons show it (the home screen is not in sight). */
  function monoTools(d) {
    const way = d.monoHue === null || d.monoHue === undefined ? 'grey' : d.monoHue === 'theme' ? 'theme' : 'hue', hue = typeof d.monoHue === 'number' ? d.monoHue : 210;
    const shown = way === 'grey' ? null : way === 'theme' ? null : hue;
    return `<div class="mono-tools"><div class="field" style="margin-bottom:0"><span>單色的顏色</span><div class="segmented">${[['grey', '灰色'], ['theme', '跟主題'], ['hue', '自己選']].map(([key, label]) => `<button data-action="mono-way" data-value="${key}" aria-pressed="${way === key}">${label}</button>`).join('')}</div></div>
      ${way === 'hue' ? `<div class="theme-row"><span>色相</span><input class="theme-range" type="range" min="0" max="360" value="${hue}" data-mono-hue-range aria-label="單色圖示的色相" style="--track:linear-gradient(90deg,hsl(0 80% 60%),hsl(60 80% 55%),hsl(120 70% 50%),hsl(180 70% 50%),hsl(240 80% 62%),hsl(300 75% 58%),hsl(360 80% 60%));--thumb:hsl(${hue} 70% 55%)"></div>` : ''}
      <div class="mono-preview"${shown !== null || way === 'theme' ? ' data-mono-hue' : ''} style="--mono-hue:${way === 'theme' ? d.themeHue : hue}">${['chat', 'roles', 'music', 'gallery', 'settings'].map(app => { const [t1, t2, tac] = APPS[app].colors; return `<span class="icon-tile" style="--t1:${t1};--t2:${t2};--tac:${tac}">${glyph(app)}</span>`; }).join('')}</div></div>`;
  }
  /** 儲存空間: the voice cache switch, what this device holds, the clearing, and the copy in the tavern. */
  async function renderStorage(ticket) {
    const [cache, library, drawn, budget, pack, kept] = await Promise.all([api.cacheStats(), api.libraryStats().catch(() => null), api.generatedPhotos().catch(() => null), api.storageBudget().catch(() => null), api.packablePhotos?.(0).catch(() => null), api.listLooks?.().catch(() => null)]);
    if (v.disposed || ticket !== epoch) return;
    const chatPictures = api.chatPictureStats?.() || null, st = api.syncStatus?.();
    const s = api.getState();
    v.draw(heading('儲存空間', '', 'Storage')
      + `<div class="group">${toggle('cacheEnabled', '儲存語音快取', s.general.cacheEnabled, '已生成的音訊用於重播。清快取不會刪除收藏、相簿、備忘錄或參考音訊。')}
          ${storageFold(cache, library, drawn, chatPictures, budget, kept)}</div>`
      + groupTitle('清理')
      + `<div class="group">
          <div class="setting-row"><span class="row-text"><strong>語音快取</strong><small>收藏和其他資料會保留</small></span>${btn('clear-cache', icon('trash') + '清理', 'chip-button')}</div>
          <div class="setting-row"><span class="row-text"><strong>相簿照片</strong><small>清理未收藏、未歸入相簿的散圖，或管理繪圖副本</small></span>${btn('clear-drawn', icon('trash') + '清理', 'chip-button', library?.photos ? '' : 'disabled')}</div>
          <div class="setting-row"><span class="row-text"><strong>壓縮相簿裡的舊圖</strong><small>${pack?.count ? `${pack.count} 張 PNG 可以壓；` : ''}畫出來的 PNG 壓成看起來一樣的 WebP，一般省下九成</small></span>${btn('pack-old', '壓縮', 'chip-button', pack?.count ? '' : 'disabled')}</div>
          ${chatPictures ? `<div class="setting-row"><span class="row-text"><strong>當前聊天的正文圖片</strong><small>存在酒館裡，出圖標籤還在，可以再畫</small></span>${btn('clear-chat-pictures', icon('trash') + '清除', 'chip-button', chatPictures.count ? '' : 'disabled')}</div>` : ''}
          ${st?.available ? `<div class="setting-row"><span class="row-text"><strong>酒館裡存的那份</strong><small>只刪酒館裡存的，這臺裝置上的不動</small></span>${btn('sync-clear', icon('trash') + '刪除', 'chip-button', st.busy ? 'disabled' : '')}</div>` : ''}
        </div>`);
  }

  async function render() {
    if (v.disposed) return;
    const ticket = ++epoch;
    if (subPage) { subPage.render(); return; }
    if (appearance) { renderAppearance(); return; }
    if (check) { renderCheck(); return; }
    if (backup) { await renderBackup(ticket); return; }
    if (restore) { renderRestore(); return; }
    if (storage) { await renderStorage(ticket); return; }
    const [phone, library, storyThreads] = await Promise.all([api.getPhone(), api.libraryStats().catch(() => null), api.listThreads()]);
    if (v.disposed || ticket !== epoch) return;
    const s = api.getState(), space = api.phoneSpace?.() || {};
    const wallName = phone.wallpaper.kind === 'builtin' ? (phone.wallpaper.key === 'custom' ? '主題色' : wallpapers[phone.wallpaper.key]?.name) : phone.wallpaper.kind === 'look' ? '主題的桌布' : '自己的照片';
    const mine = phone.skin === 'custom' ? cleanTheme(phone.customTheme) : null, skinLook = key => key === 'custom' && phone.customTheme ? [phone.customTheme.day['accent-soft'], phone.customTheme.day.card, phone.customTheme.day['accent-btn'], phone.customTheme.pink] : skins[key].preview;
    const used = library ? size(library.bytes) : '';
    v.draw(heading(worldText('玉符設定'), '', 'Settings')
      + groupTitle('世界模式')
      + `<div class="group pad">${field('世界與貨幣',select('worldMode',s.general.worldMode,Object.entries(WORLD_MODES)))}<p class="hint">${esc(worldProfile().hint)} 隨時切換軟體名稱、貨幣與 AI 規則。既有餘額、價格與記錄保留數字原值，不自動換匯。</p></div>`
      + groupTitle('外觀')
      + `<div class="group pad">
          <div class="field"><span>主題風格</span><div class="skin-options">${Object.entries(skins).map(([key, s]) => `<button class="skin-choice" data-action="skin" data-value="${key}" aria-pressed="${(phone.skin || 'sky') === key}"><span style="background:${skinLook(key)[0]}"><b style="background:${skinLook(key)[3]}"></b><i style="background:${skinLook(key)[1]}"></i><i style="background:${skinLook(key)[2]}"></i></span>${s.name}</button>`).join('')}</div></div>
          ${mine ? `<button class="list-row theme-edit-row" data-action="edit-theme"><span><strong>改配色</strong><small>${esc(mine.name || '我的配色')}</small></span><span class="theme-dots" aria-hidden="true">${[mine.day['accent-btn'], mine.pink, mine.day['accent-soft']].map(c => `<i style="background:${c}"></i>`).join('')}</span>${icon('next')}</button>` : ''}
          <div class="field"><span>日夜</span><div class="segmented" style="margin:0">${[['system', '跟隨系統'], ['light', '日間'], ['dark', '夜間']].map(([key, label]) => `<button data-action="theme" data-value="${key}" aria-pressed="${phone.theme === key}">${label}</button>`).join('')}</div></div>
          <button class="list-row" data-action="appearance"><span><strong>桌布與圖示</strong><small>${wallName} · ${({color: '彩色', glass: '玻璃', mono: '單色'})[phone.iconStyle]}圖示</small></span>${icon('next')}</button>
          <button class="list-row" data-action="looks"><span><strong>我的主題</strong><small>配色、桌布和圖示存成一套，能發給別人</small></span>${icon('next')}</button>
          ${toggle('wallpaperMotion', '動態桌布', s.general.wallpaperMotion !== false, '內建桌布會慢慢動起來：晴空飄雲、夜裡星星閃爍和流星、水感晴空的泡泡和夜裡的極光、青草信箋的落葉和夜裡的螢火蟲、櫻色的花瓣。用自己的照片當桌布時不動；系統開啟「減少動態效果」時也保持靜止。控制中心裡也能開關。')}
          ${toggle('lockOnOpen', '開啟時顯示鎖屏', phone.lockOnOpen, '鎖屏可隨時跳過，是外掛內的外觀，不是手機安全鎖。想看一眼鎖屏，點控制中心裡的「鎖屏」。')}
        </div>`
      + groupTitle('正文')
      // 正文語音 and 正文出圖: each a row saying how it is set, with every switch of it in its sheet (0.9.31).
      + `<div class="group pad">
          <button class="list-row" data-action="draw-sheet"><span><strong>正文出圖</strong><small>${drawNote(s)}</small></span>${icon('next')}</button>
          <button class="list-row" data-action="story-phone"><span><strong>正文和手機</strong><small>${storyLinkNote(s, storyThreads)}</small></span>${icon('next')}</button>
        </div>
        <details data-group="voice-more"><summary>更多<small class="fold-note">輸出標籤、按鈕、流暢模式、音量</small></summary><div class="fold-body">
          ${toggle('shortTags', '使用小手機短標籤', s.general.shortTags === true, '新輸出使用 i-img、i-tts 和 iphonie。關閉可沿用 img、tts 和 phone。已有樓層始終相容，自定義格式按預設輸出。')}
          ${toggle('hideStoryWaves', '隱藏正文點選按鈕', s.general.hideStoryWaves === true, '正文不插入聲波、圖片操作、音效和音樂按鈕，已生成的圖片仍顯示。樓層工具欄也隱藏。可在小手機的「聽取」裡播放，在繪圖和視覺小說 App 繼續操作，適合與美化卡一起使用。')}
          ${s.general.hideStoryWaves !== true ? toggle('storyTools', '樓層工具按鈕', s.general.storyTools !== false, '每層回覆右邊的小手機工具按鈕：給這層樓生圖、給這層樓配音、從這層看視覺小說、臺詞小窗、整條播放。關掉後不顯示；長按聲波的下載、收藏、重新配音照常。') : ''}
          ${toggle('fastMode', '流暢模式', s.general.fastMode !== false, '合併畫面更新，關閉背景模糊與裝飾動效。資料儲存、聊天、生圖及應用功能照常運作。')}
          <div class="field"><div class="meter-label"><span>播放音量</span><output>${Math.round(phone.volume * 100)}%</output></div><input class="slider" type="range" data-field="volume" min="0" max="100" value="${Math.round(phone.volume * 100)}" aria-label="播放音量"></div>
        </div></details>`
      + groupTitle('手機')
      + `<div class="group">${toggle('floatingEnabled', '懸浮入口', s.general.floatingEnabled, '在酒館裡顯示可以拖動的入口：電腦上是小球，手機上是貼在螢幕邊的小方條。點一下展開，再點一次進入手機。')}
          <div class="setting-row"><span class="row-text"><strong>手機分開${help('按角色卡：每張角色卡（群聊是每個群）一部手機：聊天記錄、朋友圈、論壇、查手機各管各的，換卡就換手機；聯絡人只有這張卡的角色、在這張卡劇情裡說過話的角色，和在這張卡里手動加的聯絡人。「我」跟著酒館給這張卡鎖定的人設走。開啟之前就有的聊天和動態沒有歸屬，每張卡都看得到。\n\n按聊天：每個酒館聊天一部手機。同一張卡開新聊天（重開一個輪迴）就是一部新手機：聊天記錄、拉黑、朋友圈、論壇、查手機和劇情裡出場過的人都從頭來，正文也不會再提上一個聊天裡的拉黑；回到舊聊天，舊的都還在。只標了角色卡的舊內容，仍留在這張卡的第一個手機分區。想檢視沒有歸屬的舊記錄，可切到「不分開」。\n\n改回不分開，所有東西又會一起顯示。')}</strong><small>${space.key ? '現在是' + esc(space.name || '這張角色卡') + (s.chat.partition === 'card' ? ' 的手機' : s.chat.partition === 'chat' ? ' 這個聊天的手機' : '') : '沒有開啟角色卡'}</small></span><span class="select partition-select">${`<select data-field="partition" aria-label="手機分開">${[['none', '不分開'], ['card', '按角色卡'], ['chat', '按聊天']].map(([k, l]) => `<option value="${k}"${s.chat.partition === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`}</span></div></div>`
      + groupTitle('資料')
      + `<div class="group">${syncRows()}
          <button class="list-row" data-action="backup"><span><strong>備份到檔案</strong><small>換裝置或誤刪時能找回</small></span>${icon('next')}</button>
          <label class="list-row file-button"><span><strong>從檔案恢復</strong><small>${worldText('選一個 傳音玉符 備份檔案')}</small></span>${icon('next')}<input type="file" data-backup-file accept=".json,application/json" aria-label="選擇備份檔案"></label>
          <button class="list-row" data-action="storage"><span><strong>儲存空間</strong><small>${used ? '用了 ' + used + ' · ' : ''}語音快取、清理</small></span>${icon('next')}</button></div>`
      + groupTitle('幫助')
      + `<div class="group"><button class="list-row" data-action="self-check"><span><strong>自檢</strong><small>出問題時看看是哪裡不對，可以把報告發給幫你的人</small></span>${icon('next')}</button>
          <button class="list-row" data-action="about"><span><strong>${worldText('關於 傳音玉符')}</strong></span>${icon('next')}</button></div>`);
  }

  v.back = () => { if (!appearance && !check && !backup && !restore && !storage && !subPage) return false; subPage?.leave(); subPage = null; appearance = check = backup = restore = null; storage = false; render().catch(e => ctx.notify(e.message)); return true; };
  v.refresh = () => { if (!appearance && !subPage) return render(); };
  /** What the 桌布與圖示 page changes, and what it only shows: the 主題色 wallpaper, the theme's hue. */
  function appearanceOf(p) {
    const theme = cleanTheme(p.customTheme);
    return {wallpaper: p.wallpaper, icons: p.icons, iconStyle: p.iconStyle, monoHue: p.monoHue ?? null, theme: p.skin === 'custom' ? theme : null, themeHue: wheelHue(p.skin === 'custom' && theme ? theme.day['accent-btn'] : (skins[p.skin] || skins.sky).preview[2])};
  }
  v.on('input', '[data-mono-hue-range]', el => {
    appearance.monoHue = Number(el.value);
    el.style.setProperty('--thumb', `hsl(${el.value} 70% 55%)`);
    v.root.querySelector('.mono-preview')?.style.setProperty('--mono-hue', el.value);
  });
  v.on('change', '[data-field]', async el => {
    const key = el.dataset.field;
    if (appearance) {
      if (key === 'iconStyle') { appearance.iconStyle = el.value; renderAppearance(); }
      if (key === 'glyph') appearance.icons[el.dataset.iconApp] = el.value === 'default' ? null : {kind: 'glyph', key: el.value};
      return;
    }
    if (key === 'syncEnabled') {
      api.saveSync({enabled: el.checked});
      await render();
      // Off: the copy in the tavern stays unless it is deleted too.
      if (!el.checked && api.syncStatus?.()?.available && await ctx.confirm('也刪掉酒館裡的那份嗎？', '關掉後小手機不再往酒館存。酒館裡已經存的聊天記錄與記憶、助手會話與記憶、朋友圈、備忘錄和相簿還在，別的裝置開啟同步還能讀到。點確定會把它們從酒館刪掉；這臺裝置上的內容不受影響。')) await clearTavernCopy();
      return;
    }
    // (正文語音's and 正文出圖's switches are in their sheets.)
    if (key === 'worldMode') { api.updateGeneral({worldMode:el.value}); await render(); return; }
    if (['shortTags', 'hideStoryWaves', 'storyTools', 'floatingEnabled', 'cacheEnabled', 'wallpaperMotion', 'fastMode'].includes(key)) api.updateGeneral({[key]: el.checked});
    else if (key === 'volume') await api.setVolume(Number(el.value) / 100);
    else if (key === 'lockOnOpen') await api.savePhone({lockOnOpen: el.checked});
    else if (key === 'partition') { api.saveChatOptions({partition: el.value}); ctx.notify({card: '已按角色卡分開', chat: '已按聊天分開：開新聊天就是一部新手機'}[el.value] || '已關閉分區，所有內容一起顯示'); }
  });
  v.on('input', '[data-field=backup-password],[data-field=backup-again],[data-field=restore-password]', el => {
    if (el.dataset.field === 'restore-password') { if (restore) restore.password = el.value; return; }
    if (!backup) return;
    backup[el.dataset.field === 'backup-password' ? 'password' : 'again'] = el.value;
    const note = v.root.querySelector('[data-password-note]');
    if (note) note.textContent = passwordNote();
    const go = v.root.querySelector('[data-action=make-backup]');
    if (go) go.disabled = !canBackup();
  });
  v.on('change', '[data-part]', async el => {
    const parts = backup?.parts || restore?.parts;
    if (!parts) return;
    if (el.checked) parts.add(el.dataset.part); else parts.delete(el.dataset.part);
    // The key part brings its password fields in or out.
    if (el.dataset.part === 'keys') { await render(); return; }
    const go = v.root.querySelector('[data-action=make-backup],[data-action=do-restore]');
    if (go) go.disabled = backup ? !canBackup() : !parts.size;
  });
  v.on('change', '[data-backup-file]', async el => {
    const file = el.files?.[0];
    if (!file) return;
    el.disabled = true;
    try {
      const info = await api.inspectBackup(file), sum = info.summary;
      const parts = new Set(Object.keys(backupParts()).filter(key => key === 'settings' ? sum.settings : sum[key] != null));
      restore = {file, info, parts, replace: false};
      await render();
    } finally { if (el.isConnected) { el.value = ''; el.disabled = false; } }
  });
  v.on('change', '[data-personal-file]', async el => {
    const file = el.files?.[0], target = appearance;
    if (!file || !target) return;
    el.disabled = true;
    try {
      const photo = await api.addPhoto({name: file.name, blob: file});
      if (appearance !== target) return;
      if (el.dataset.personalFile === 'wallpaper') target.wallpaper = {kind: 'photo', photoId: photo.id};
      else target.icons[el.dataset.app] = {kind: 'photo', photoId: photo.id};
      await render();
    } finally { if (el.isConnected) { el.disabled = false; el.value = ''; } }
  });
  v.on('click', '[data-action]', async el => {
    switch (el.dataset.action) {
      case 'theme': await api.savePhone({theme: el.dataset.value}); await render(); break;
      case 'voice-sheet': voiceSheet(); break;
      case 'draw-sheet': drawSheet(); break;
      case 'narration': narrationSheet(); break;
      case 'story-phone': storyPhoneSheet(); break;
      // A skin brings its own wallpaper, unless a personal photo is the wallpaper.
      case 'skin': {
        const p = await api.getPhone(), key = el.dataset.value, first = key === 'custom' && !p.customTheme, again = key === 'custom' && p.skin === 'custom';
        if (!again) await api.savePhone({skin: key, ...(first ? {customTheme: deriveTheme({name: '我的配色', ...THEME_PRESETS[0]})} : {}), ...(p.wallpaper.kind === 'builtin' ? {wallpaper: {kind: 'builtin', key}} : {})});
        // The first time there is nothing of one's own yet, and tapped again it can only mean this: to the colours.
        if (first || again) { subPage = themes; await themes.start(); v.root.scrollTop = 0; } else await render();
        break;
      }
      case 'edit-theme': subPage = themes; await themes.start(); v.root.scrollTop = 0; break;
      case 'looks': {
        if (!looks) { const {looksPage} = await import('./looks.js'); looks = looksPage({ctx, v}); }
        subPage = looks;
        await looks.start();
        v.root.scrollTop = 0;
        break;
      }
      case 'appearance': { const p = await api.getPhone(); appearance = appearanceOf(p); await render(); break; }
      case 'mono-way': {
        const way = el.dataset.value;
        appearance.monoHue = way === 'grey' ? null : way === 'theme' ? 'theme' : typeof appearance.monoHue === 'number' ? appearance.monoHue : 210;
        renderAppearance();
        break;
      }
      case 'wallpaper': appearance.wallpaper = {kind: 'builtin', key: el.dataset.key}; await render(); break;
      // Stop using a photo: back to the skin's own wallpaper, which follows day and night.
      case 'builtin-wallpaper': { const p = await api.getPhone(); await api.savePhone({wallpaper: {kind: 'builtin', key: p.skin || 'sky'}}); await render(); ctx.notify('已換回主題桌布'); break; }
      case 'photo-off': { const p = await api.getPhone(); appearance.wallpaper = {kind: 'builtin', key: p.skin || 'sky'}; await api.savePhone({wallpaper: appearance.wallpaper}); await render(); ctx.notify('已換回主題桌布'); break; }
      case 'photo-delete': {
        if (!await ctx.confirm('刪除這張照片？', '照片會從相簿刪除，桌布換回主題桌布。')) break;
        const target = appearance, removedPhoto = target.wallpaper.photoId;
        await api.deletePhoto(removedPhoto);
        if (appearance !== target) break;
        const p = await api.getPhone();
        if (p.wallpaper.kind !== 'builtin' || p.wallpaper.key !== (p.skin || 'sky')) await api.savePhone({wallpaper: {kind: 'builtin', key: p.skin || 'sky'}});
        const now = await api.getPhone();
        if (appearance) { appearance.wallpaper = appearanceOf(now).wallpaper; for (const [app, icon] of Object.entries(appearance.icons)) if (icon?.kind === 'photo' && icon.photoId === removedPhoto) delete appearance.icons[app]; }
        await render();
        ctx.notify('照片已刪除');
        break;
      }
      case 'cancel-appearance': appearance = null; await render(); break;
      case 'save-appearance': await v.busy(el, async () => { const {theme, themeHue, ...look} = appearance; await api.savePhone(look); appearance = null; await render(); ctx.notify('外觀已應用'); }); break;
      case 'storage': storage = true; await render(); v.root.scrollTop = 0; break;
      case 'self-check': case 'run-check': await runCheck(); break;
      case 'backup': backup = {parts: new Set(Object.keys(backupParts()).filter(part => part !== 'keys')), password: '', again: ''}; await render(); break;
      case 'sync-clear': if (await ctx.confirm('刪除酒館裡的那份？', '酒館裡存的聊天、相簿、音樂、畫畫的作品這些都會刪掉，別的裝置再同步時就讀不到了。這臺裝置上的內容不受影響；同步開著的話，之後會重新存一份。')) await clearTavernCopy(); break;
      case 'sync-now': { const st = await api.syncNow(); const r = st.lastResult || {}; ctx.notify(r.pulled?.length || r.merged?.length ? '已讀取別的裝置的新內容' + (r.pushed?.length ? '，也儲存了這裡的改動' : '') : r.pushed?.length ? '已儲存到酒館' : '已經是最新的了'); await render(); break; }
      case 'make-backup':
        await v.busy(el, async () => {
          if (!passwordOk()) throw Error(backup.password.length < 6 ? '密碼至少 6 位' : '兩次輸入的密碼不一樣');
          const {blob, name} = await api.exportBackup([...backup.parts], {password: backup.parts.has('keys') ? backup.password : ''});
          ctx.notify(`已下載 ${await saveFile(ctx.doc, blob, name)}（${size(blob.size)}）`);
        });
        break;
      case 'restore-mode': restore.replace = el.dataset.value === 'replace'; await render(); break;
      case 'do-restore': {
        const {replace, parts, file} = restore;
        if (parts.has('keys') && !restore.password) { ctx.notify('要取出金鑰，先輸入備份時設的密碼（不需要金鑰的話，把「金鑰」關掉）'); break; }
        const sure = await ctx.confirm(replace ? '替換成備份裡的內容？' : '恢復備份？', replace ? '選中的內容會先被清空，再換成備份裡的。這一步不能撤銷，想留著現在的內容可以先備份一次。' : '現在的內容會保留，備份裡同一條會覆蓋現在的；設定和預設會整體換成備份裡的。');
        if (!sure) break;
        const done = await v.busy(el, () => api.importBackup(file, {parts: [...parts], replace, password: restore.password || ''}));
        restore = null;
        await render();
        ctx.notify('已恢復：' + (restored(done) || '沒有內容'));
        break;
      }
      case 'copy-report': {
        const text = check?.report?.text || '';
        try { if (!await copyText(ctx.win, text)) throw Error('copy'); ctx.notify('已複製報告'); }
        catch { const box = v.root.querySelector('.report-text'); if (box) { box.open = true; box.querySelector('textarea')?.select(); } ctx.notify('沒能自動複製，請在下面的報告原文裡手動複製'); }
        break;
      }
      case 'save-report': {
        const text = check?.report?.text || '', stamp = new Date().toLocaleString('zh-TW', {hour12: false}).replace(/[/:]/g, '-');
        await v.busy(el, async () => ctx.notify('已下載 ' + await saveFile(ctx.doc, new Blob([text], {type: 'text/plain;charset=utf-8'}), worldText`傳音玉符 自檢 ${stamp}`)));
        break;
      }
      case 'vibes-compact':
        if (await ctx.confirm('壓縮 Vibe 原圖？', 'Vibe 裡存的原圖會縮到長邊 1024、存成 JPEG，一張從一兩 MB 變成一兩百 KB。已經編碼過的模型照常用、不花 Anlas；以後換模型或換提取資訊量重新編碼時用的是縮小後的圖，效果基本一樣。匯出的 .naiv4vibe 也是縮小後的圖。')) {
          const r = await v.busy(el, () => api.compactVibes());
          await render();
          ctx.notify(r.count ? `壓縮了 ${r.count} 張，從 ${size(r.before)} 變成 ${size(r.after)}` : '都已經是小圖了');
        }
        break;
      case 'clear-drawn': {
        const key=await menu(ctx,'清理相簿照片',[{key:'unkept',icon:'trash',label:'清理未收藏的散圖',note:'保留收藏和自建相簿內的圖片，先檢視數量與空間'},{key:'drawn',icon:'image',label:'按來源清除繪圖副本',note:'原有清除功能，包含收藏或相簿內的繪圖',danger:true}]);
        if(key==='unkept')await photoCleanup(ctx,render);
        else if(key==='drawn')await clearDrawn();
        break;
      }
      case 'pack-old':
        await packOld();
        break;
      case 'clear-chat-pictures':
        if (await ctx.confirm('清除當前聊天的正文圖片？', '圖片檔案會從酒館刪除，出圖示籤還在，之後可以點“點選生成”重新畫。相簿裡的副本不受影響。')) { const r = await v.busy(el, () => api.clearChatPictures()); await render(); ctx.notify(`已清除 ${r.count} 張` + (r.failed ? `，${r.failed} 張沒刪掉` : '')); }
        break;
      case 'about': ctx.help(worldText('傳音玉符\n酒館裡的傳音玉符：角色庫、劇情時間、聊天、繪圖（NovelAI、GPT 生圖、ComfyUI）、相簿和備忘錄。\n\n金鑰和本地資料儲存在當前瀏覽器與酒館地址。首頁日期與時間跟隨劇情；訊號與電量依瀏覽器提供的裝置狀態顯示。')); break;
    }
  });
  render().catch(e => ctx.notify(e.message));
  return v;
}
