// Share current webpage / video to a character or group chat, and configure character web search.
// Uses ST-iPhonie's native controls (field, input, textArea, select, toggle, segmented, dialog).
import {avatar, btn, esc, field, groupTitle, help, input, select, textArea, toggle} from './common.js';
import {icon} from './icons.js';
import {currentDm, currentWindow, groupKey} from '../core/chats.js';
import {normalizeWebPage, normalizeWebSearch, sanitizeShareUrl} from '../core/web-share.js';

const shareDrafts = new Map();

export function webSearchNote(chatSettings, threadId = '') {
  const ws = normalizeWebSearch(chatSettings?.webSearch);
  if (ws.mode === 'off') return '關';
  if (threadId && ws.disabledThreads.includes(threadId)) return '本視窗已關';
  const modeLabel = ws.mode === 'auto' ? '自主搜尋' : '按需搜尋';
  const srcLabel = ws.provider === 'auto' ? '免金鑰' : ws.provider === 'brave' ? 'Brave' : ws.provider;
  return `${modeLabel} · ${srcLabel}`;
}

/** Opens the native-styled sheet to share a webpage or video card to a DM or group chat. */
export async function openShareWebSheet(ctx, pageInfo = {}) {
  const {api, win} = ctx;
  const cleanLink = sanitizeShareUrl(pageInfo.url || '');
  if (!cleanLink) {
    ctx.notify('當前頁面沒有可分享的公開網址', {error: true});
    return null;
  }

  const threads = await api.listThreads();
  const state = api.readState?.() || api.getState();
  const remarks = state.chat?.remarks || {};
  const shown = name => remarks[ctx.routeFor?.(name)?.ownKey || name] || name;
  const away = new Set(threads.filter(t => t.type === 'dm' && (t.friend?.by === 'me' || t.blocked)).map(t => t.members[0]));
  const recent = threads.filter(t => currentWindow(threads, t)?.id === t.id && !t.watch && !(t.type === 'dm' && away.has(t.members[0]))).slice(0, 16);
  const contacts = api.chatContacts().filter(c => !away.has(c.name) && !threads.some(t => t.type === 'dm' && t.members[0] === c.name));

  if (!recent.length && !contacts.length) {
    ctx.notify('還沒有可傳送的聊天視窗，請先在聊天 App 新增聯絡人', {error: true});
    return null;
  }

  const options = [
    ...recent.map(t => ['t:' + t.id, t.type === 'group' ? `群聊 · ${t.name}（${t.members.length}人）` : shown(t.members[0])]),
    ...contacts.map(c => ['c:' + c.name, `${shown(c.name)}（新聊天）`]),
  ];

  const draftKey = cleanLink;
  const savedDraft = shareDrafts.get(draftKey) || {};
  const isVideo = pageInfo.mediaKind === 'video' || !!pageInfo.media;
  const initialTarget = options.some(([k]) => k === savedDraft.target) ? savedDraft.target : options[0][0];
  let includeExcerpt = savedDraft.includeExcerpt !== false;
  let noteValue = savedDraft.note ?? '';
  let selectionValue = savedDraft.selection ?? (pageInfo.selection || '');
  let targetValue = initialTarget;
  let sent = false;

  const basePage = normalizeWebPage({
    url: cleanLink,
    title: pageInfo.title || '',
    site: pageInfo.site || '',
    author: pageInfo.author || '',
    summary: pageInfo.summary || '',
    text: pageInfo.plainText || pageInfo.text || '',
    captions: pageInfo.captions || '',
    coverUrl: pageInfo.cover || pageInfo.coverUrl || '',
    mediaKind: isVideo ? 'video' : (pageInfo.mediaKind || 'article'),
  });

  const excerptPreview = basePage.text || basePage.summary || '';
  const d = ctx.dialog(isVideo ? '分享影片給角色' : '分享網頁給角色', `
    <div class="group pad">
      <div class="share-card web-card" style="width:100%;box-sizing:border-box;pointer-events:none">
        <span class="web-ico" aria-hidden="true">${icon(isVideo ? 'play' : 'browser')}</span>
        <span class="share-text">
          <span class="share-kind">${esc(basePage.site)}${isVideo ? ' · 影片' : ''}</span>
          <strong>${esc(basePage.title)}</strong>
          ${basePage.summary ? `<small>${esc(basePage.summary.slice(0, 110))}</small>` : `<small class="mono">${esc(basePage.url)}</small>`}
        </span>
      </div>
      ${field('發給誰', select('share-target', targetValue, options))}
      ${field('附言（可選）', textArea('share-note', noteValue, 'rows="2" maxlength="300" placeholder="想和 TA 聊點什麼…"'))}
      ${selectionValue ? field('摘錄片段', textArea('share-selection', selectionValue, 'rows="2" maxlength="600"')) : ''}
      ${excerptPreview ? toggle('share-excerpt', isVideo ? '附帶影片簡介與可用字幕' : '附帶提取的網頁正文摘要', includeExcerpt,
        isVideo
          ? '角色會收到影片標題、UP主/作者、簡介與已獲取的字幕，不會假裝看完了整段影片畫面。'
          : '開啟后角色能讀到提取出的網頁正文內容，而不只是看個標題。') : ''}
      <details class="tool-fold">
        <summary>${icon('eye')}檢視角色實際收到的內容</summary>
        <div>
          <p class="hint" style="margin:4px 0">網址：${esc(basePage.url)}</p>
          <p class="hint" style="margin:4px 0">${esc(excerptPreview ? excerptPreview.slice(0, 360) + (excerptPreview.length > 360 ? '…' : '') : '僅傳送標題與網址連結（未提取到額外正文）。')}</p>
        </div>
      </details>
    </div>
    <div class="actions">
      ${btn('web-share-send', icon('send') + '傳送到聊天', 'primary')}
    </div>`);

  const syncDraft = () => {
    targetValue = d.body.querySelector('[data-field=share-target]')?.value || targetValue;
    noteValue = d.body.querySelector('[data-field=share-note]')?.value || '';
    const selBox = d.body.querySelector('[data-field=share-selection]');
    if (selBox) selectionValue = selBox.value || '';
    const exBox = d.body.querySelector('[data-field=share-excerpt]');
    if (exBox) includeExcerpt = exBox.checked;
    if (!sent && (noteValue.trim() || selectionValue.trim())) {
      shareDrafts.set(draftKey, {target: targetValue, note: noteValue, selection: selectionValue, includeExcerpt});
    }
  };

  d.body.addEventListener('input', syncDraft);
  d.body.addEventListener('change', syncDraft);
  d.onClose?.(() => syncDraft());

  return new Promise(resolve => {
    let settled = false;
    const finish = val => { if (!settled) { settled = true; resolve(val); } };
    d.onClose?.(() => { if (!sent) finish(null); });

    d.body.addEventListener('click', async e => {
      const sendBtn = e.target.closest('[data-action=web-share-send]');
      if (!sendBtn) return;
      syncDraft();
      sendBtn.disabled = true;
      let coverId = '';
      try {
        if (basePage.coverUrl && api.webAsset) {
          const blob = await api.webAsset(basePage.coverUrl).catch(() => null);
          if (blob && blob.size > 0 && blob.size <= 3_000_000) {
            const added = await api.addPhoto({name: '分享網頁封面-' + Date.now() + '.jpg', blob}).catch(() => null);
            if (added?.id) coverId = added.id;
          }
        }
        const payload = normalizeWebPage({
          ...basePage,
          summary: includeExcerpt ? basePage.summary : '',
          text: includeExcerpt ? basePage.text : '',
          captions: includeExcerpt ? basePage.captions : '',
          selection: selectionValue,
          note: noteValue,
          coverId,
          source: 'user',
        });
        const key = targetValue;
        const name = key.startsWith('c:') ? key.slice(2) : '';
        const thread = name
          ? currentDm(await api.listThreads(), name) || await api.createThread({type: 'dm', members: [name]})
          : threads.find(t => t.id === key.slice(2));
        if (!thread) throw Error('找不到目標聊天視窗');

        await api.appendChat(thread.id, [{from: 'me', kind: 'web', page: payload}], {read: true});
        sent = true;
        shareDrafts.delete(draftKey);
        d.close();
        const toLabel = thread.type === 'group' ? thread.name : shown(thread.members[0]);
        ctx.notify(`已分享給${toLabel}，點這裡去聊聊`, {tap: () => ctx.openThread?.(thread.id)});
        finish(thread);
      } catch (error) {
        if (coverId) await api.deletePhoto?.(coverId).catch(() => {});
        sendBtn.disabled = false;
        ctx.notify(error.message, {error: true});
      }
    });
  });
}

/** Opens the character web-search configuration sheet (used from both 聊天設定 and 瀏覽器選單). */
export function openWebSearchSettings(ctx, {threadId = '', threadName = '', over = false, onClose} = {}) {
  const {api} = ctx;
  const d = ctx.dialog('角色聯網搜尋', '', {over});
  if (onClose) d.onClose?.(onClose);

  const paint = () => {
    if (!d.live) return;
    const chat = api.getState().chat;
    const ws = normalizeWebSearch(chat.webSearch);
    const hasBrave = api.keyStatus('brave');
    const hint = hasBrave ? api.keyHint('brave') || '已儲存' : '';
    const threadAllowed = threadId ? !ws.disabledThreads.includes(threadId) : true;

    d.body.innerHTML = `<div class="group pad">
      <div class="field">
        <span>聯網模式${help('關閉：角色不聯網搜尋。\n\n按需搜尋：只有你問起現實中的資料、教程、百科或近況時，角色才會聯網查詢。\n\n自主搜尋：角色會根據聊天內容和自身設定主動判斷是否查資料。\n\n搜尋與你的私人瀏覽完全隔離，不會讀取你的瀏覽記錄或賬號 Cookie。')}</span>
        <div class="segmented voice-modes">
          ${[['off', '關閉'], ['demand', '按需搜尋'], ['auto', '自主搜尋']].map(([k, label]) => `<button type="button" data-action="ws-mode" data-mode="${k}" aria-pressed="${ws.mode === k}">${label}</button>`).join('')}
        </div>
      </div>
      ${ws.mode !== 'off' && threadId ? toggle('ws-thread', `允許在「${threadName || '當前會話'}」中聯網`, threadAllowed, '只控制當前這個聊天視窗；關掉後其他聊天不受影響。') : ''}
      ${ws.mode !== 'off' ? field('搜尋方式', select('ws-provider', ws.provider, [
        ['auto', '內建瀏覽器免金鑰搜尋（推薦）'],
        ['tavily', '酒館已配置的 Tavily'],
        ['serper', '酒館已配置的 Serper'],
        ['zai', '酒館已配置的智譜搜尋'],
        ['brave', 'Brave Search API（需填金鑰）'],
      ]), '預設走酒館內建網頁訪問通道自動檢索並閱讀公開網頁，無需填寫任何 API 金鑰。') : ''}
      ${ws.mode !== 'off' && ws.provider === 'brave' ? field(
        hasBrave ? `Brave 金鑰（末尾 ${hint}）` : 'Brave Search API 金鑰',
        `<div class="music-selfhost">${input('ws-brave-key', '', 'password', 'autocomplete="off" placeholder="貼上 BSA... 金鑰"')}${hasBrave ? btn('ws-clear-brave', '清除', 'secondary small') : btn('ws-save-brave', '儲存', 'secondary small')}</div>`,
        '僅在選擇 Brave 搜尋時需要，金鑰只儲存在本機瀏覽器中。'
      ) : ''}
    </div>`;
  };

  paint();

  d.body.addEventListener('click', e => {
    const modeBtn = e.target.closest('[data-action=ws-mode]');
    if (modeBtn) {
      const ws = normalizeWebSearch(api.getState().chat.webSearch);
      api.saveChatOptions({webSearch: {...ws, mode: modeBtn.dataset.mode}});
      paint();
      return;
    }
    if (e.target.closest('[data-action=ws-save-brave]')) {
      const val = d.body.querySelector('[data-field=ws-brave-key]')?.value.trim() || '';
      if (!val) { ctx.notify('請先貼上 Brave 金鑰', {error: true}); return; }
      try { api.setKey('brave', val); ctx.notify('Brave 金鑰已儲存'); paint(); }
      catch (err) { ctx.notify(err.message, {error: true}); }
      return;
    }
    if (e.target.closest('[data-action=ws-clear-brave]')) {
      api.clearKey('brave');
      ctx.notify('已清除 Brave 金鑰');
      paint();
    }
  });

  d.body.addEventListener('change', e => {
    const key = e.target.dataset.field;
    if (!key) return;
    const ws = normalizeWebSearch(api.getState().chat.webSearch);
    if (key === 'ws-provider') {
      const typedKey = d.body.querySelector('[data-field=ws-brave-key]')?.value.trim();
      if (typedKey) { try { api.setKey('brave', typedKey); } catch {} }
      api.saveChatOptions({webSearch: {...ws, provider: e.target.value}});
      paint();
    } else if (key === 'ws-thread' && threadId) {
      const disabled = new Set(ws.disabledThreads);
      if (e.target.checked) disabled.delete(threadId);
      else disabled.add(threadId);
      api.saveChatOptions({webSearch: {...ws, disabledThreads: [...disabled]}});
      paint();
    } else if (key === 'ws-brave-key') {
      const val = e.target.value.trim();
      if (val) {
        try { api.setKey('brave', val); ctx.notify('Brave 金鑰已儲存'); paint(); }
        catch (err) { ctx.notify(err.message, {error: true}); }
      }
    }
  });
}
