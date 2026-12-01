import { btn, copyText, createView, empty, esc, field, groupTitle, heading, help, input, menu, select, textArea, toggle } from './common.js';
import { icon } from './icons.js';

const MODES = [
  { id: 'auto', name: '省心全自動', badge: '推薦', desc: '每輪自動記錄摘要、定期合併階段總結並維護事實卡片，同時精簡舊樓層傳送。' },
  { id: 'tagged', name: '自帶摘要塊', badge: '相容卡', desc: '直接掃描角色卡或預設輸出裡的 <bakemono> / 自定義標籤摘要，不額外要求每輪改寫。' },
  { id: 'manual', name: '純手動整理', badge: '零後臺', desc: '平時不自動發請求，只在你點掃描、總結或整理按鈕時才處理，完全可控。' },
];

const MODE_LABELS = { auto: '省心全自動', tagged: '自帶摘要塊', manual: '純手動整理' };
const SUMMARY_LEVELS = [
  ['all', '全部'],
  ['story', '劇情摘要'],
  ['stage', '階段總結'],
  ['epic', '多次總結'],
];

const formatTime = value => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export function storyApp(ctx) {
  const view = createView(ctx, 'story');
  let tab = 'overview';
  let pickedMode = 'auto';
  let summaryFilter = 'all';
  let summaryQuery = '';
  let factKind = 'all';
  let factQuery = '';
  let vectorQuery = '';
  let vectorSearchHits = null;
  let snap = null;

  function loadSnapshot() {
    try {
      snap = ctx.api.storySnapshot ? ctx.api.storySnapshot() : { chatOpen: false, activated: false };
    } catch (error) {
      snap = { chatOpen: false, activated: false, error: error?.message || String(error) };
    }
    return snap;
  }

  function refresh() {
    loadSnapshot();
    render();
  }

  const unsubscribe = ctx.api.subscribe?.(event => {
    if (event?.type === 'story' || event?.type === 'space' || event?.type === 'settings') {
      if (!view.disposed) refresh();
    }
  });

  const origDispose = view.dispose;
  view.dispose = () => {
    try { unsubscribe?.(); } catch {}
    origDispose();
  };
  view.refresh = refresh;

  function primaryRecommendationAction(s) {
    if (s.drafts?.length) return { action: 'open-drafts', label: `去稽核草稿（${s.drafts.length}）` };
    if (s.facts?.conflicts?.length) return { action: 'open-conflicts', label: `裁決事實衝突（${s.facts.conflicts.length}）` };
    if (s.overview?.missingFloors > 0) return { action: 'open-backfill', label: `補寫缺失摘要（${s.overview.missingFloors} 樓）` };
    if (s.overview?.unsummarizedStoryCount >= (s.settings?.automation?.floorInterval || 10)) {
      return { action: 'gen-stage', label: `生成階段總結（${s.overview.unsummarizedStoryCount} 條）` };
    }
    if (s.facts?.enabled && s.facts.pendingCount > 0) {
      return { action: 'consolidate-facts', label: `整理劇情事實（${s.facts.pendingCount} 條）` };
    }
    return { action: 'scan', label: '立即掃描當前聊天' };
  }

  function renderHeader(s) {
    const infoText = '「劇情」直接接管當前酒館聊天的長期記憶：分層摘要、人物與世界事實卡片、向量檢索和舊樓層傳送精簡。資料儲存在酒館聊天後設資料中，老聊天自動無損接管；新聊天預設不啟用、不增加任何提示詞。';
    const actions = `${help(infoText)}${s?.activated ? `<button type="button" class="round-button" data-action="more" aria-label="更多操作">${icon('more')}</button>` : ''}`;
    return heading('劇情', actions, s?.chatName ? `Story · ${s.chatName}` : 'Story');
  }

  function renderConflict() {
    return `<div class="story-alert" role="alert">
      <div class="story-alert-head"><strong>${icon('alert')}<span>檢測到獨立版「劇情剪輯臺」正在執行</span></strong><span class="story-pill">已自動退讓</span></div>
      <p>為了避免同時注入兩份重複記憶或互相覆蓋存檔，小手機內建的「劇情」已暫時切換為安全停用狀態。</p>
      <p>請在酒館「擴充套件管理」裡關閉或解除安裝獨立的 BakemonoMemory 外掛，然後重新整理頁面，即可在這裡無縫接管所有老聊天記錄。</p>
    </div>`;
  }

  function renderOnboarding(s) {
    const resumeNote = s.hasExistingData
      ? '<p>檢測到這個聊天保留著之前的劇情記憶資料，重新啟用後會完整恢復。</p>'
      : `<p>當前聊天（${s.messageCount || 0} 條可見訊息）尚未啟用劇情記憶，零額外提示詞。選一個順手的模式即可開始：</p>`;
    return `<div class="story-hero">
      <div class="story-hero-head"><strong>為當前聊天開啟劇情記憶</strong><span class="story-pill">${esc(s.chatName || '當前聊天')}</span></div>
      ${resumeNote}
      <div class="story-mode-list" role="radiogroup" aria-label="記憶執行模式">
        ${MODES.map(m => `<button type="button" class="story-mode-card" data-action="pick-mode" data-value="${m.id}" aria-pressed="${pickedMode === m.id}">
          <span class="story-mode-top"><strong>${esc(m.name)}</strong><span class="story-pill ${pickedMode === m.id ? 'solid' : 'accent'}">${esc(m.badge)}</span></span>
          <small>${esc(m.desc)}</small>
        </button>`).join('')}
      </div>
      <div class="story-hero-acts">
        ${btn('activate', `按「${MODE_LABELS[pickedMode] || '省心全自動'}」啟用`, 'primary')}
      </div>
    </div>`;
  }

  function renderTabs(s) {
    const draftsBadge = s.drafts?.length ? `<span class="story-tab-badge">${s.drafts.length}</span>` : '';
    const conflictBadge = s.facts?.conflicts?.length ? `<span class="story-tab-badge">${s.facts.conflicts.length}</span>` : '';
    const tabs = [
      ['overview', '概覽', ''],
      ['summary', '總結', draftsBadge],
      ['facts', '事實', conflictBadge],
      ['vector', '檢索', ''],
    ];
    return `<div class="segmented story-tabs" role="tablist" aria-label="劇情工作區">
      ${tabs.map(([id, label, badge]) => `<button type="button" role="tab" data-action="tab" data-value="${id}" aria-selected="${tab === id}">${label}${badge}</button>`).join('')}
    </div>`;
  }

  function renderOverviewTab(s) {
    const ov = s.overview || {};
    const total = Math.max(0, Number(ov.assistantFloors || 0));
    const covered = Math.max(0, Number(ov.coveredFloors || 0));
    const pct = total > 0 ? Math.min(100, Math.round((covered / total) * 100)) : 0;
    const primary = primaryRecommendationAction(s);
    const activeSections = (ov.sections || []).filter(sec => sec.chars > 0);
    const modeLabel = MODE_LABELS[s.mode] || '自定義模式';

    return `<div class="story-hero">
      <div class="story-hero-head">
        <strong>${esc(ov.health?.title || '劇情記憶執行中')}</strong>
        <button type="button" class="story-pill accent" data-action="open-settings" title="切換模式或調整設定">${esc(modeLabel)}</button>
      </div>
      <div class="story-metrics">
        <div class="story-metric"><b>${covered}/${total}</b><small>已覆蓋樓層</small></div>
        <div class="story-metric"><b>${(ov.totalTokens || 0).toLocaleString()}</b><small>預計注入 token</small></div>
        <div class="story-metric"><b>${(s.facts?.cards || []).filter(c => c.status === 'active').length}</b><small>活躍事實卡</small></div>
      </div>
      <div class="story-progress" aria-label="樓層摘要覆蓋率"><i style="width:${pct}%"></i></div>
      <p>${esc(ov.recommendation?.detail || ov.health?.detail || s.status || '記憶已準備就緒，隨新劇情自動更新。')}</p>
      <div class="story-hero-acts">
        ${btn(primary.action, esc(primary.label), 'primary', s.busy ? 'disabled' : '')}
        ${primary.action !== 'scan' ? btn('scan', '掃描正文', 'secondary', s.busy ? 'disabled' : '') : ''}
      </div>
    </div>

    ${groupTitle('本輪注入內容', `<span class="story-pill">${s.settings?.injection?.enabled ? '注入已開' : '注入已關'}</span>`)}
    <div class="group">
      ${activeSections.length ? activeSections.map(sec => `<button type="button" class="story-section-row" data-action="preview-section" data-key="${esc(sec.key)}">
        <span><strong>${esc(sec.label)}</strong><small>${esc(sec.text.slice(0, 68).replace(/\s+/g, ' '))}${sec.text.length > 68 ? '…' : ''}</small></span>
        <span class="story-section-val">≈ ${sec.tokens.toLocaleString()} tok</span>
      </button>`).join('') : '<div class="setting-row"><span class="switch-label">當前還沒有可注入的記憶內容</span></div>'}
      <button type="button" class="list-row" data-action="open-archive">
        ${icon('layers')}
        <span><strong>傳送精簡與樓層收納</strong><small>${esc(ov.sendTrim?.text || (s.archive?.sendTrimSkipCovered ? '已打開發送精簡' : '未開啟發送精簡'))} · 已隱藏 ${s.archive?.hiddenCount || 0} 樓</small></span>
        ${icon('next')}
      </button>
    </div>

    ${groupTitle('檢查與工具')}
    <div class="group">
      <button type="button" class="list-row" data-action="open-inspector">
        ${icon('eye')}
        <span><strong>檢視上一輪提示詞</strong><small>${ov.lastPromptAvailable ? '可核對酒館上一輪完整上下文與本外掛注入段' : '檢視當前已組裝的注入段'}</small></span>
        ${icon('next')}
      </button>
      <button type="button" class="list-row" data-action="open-settings">
        ${icon('sliders')}
        <span><strong>模式與詳細設定</strong><small>${esc(ov.requestsText || '切換 3 種預設模式，或展開專業參數')}</small></span>
        ${icon('next')}
      </button>
    </div>`;
  }

  function renderSummaryTab(s) {
    const drafts = s.drafts || [];
    const queue = s.queue || {};
    const banner = (drafts.length || queue.activeCount || queue.failedCount) ? `<div class="story-banner">
      <div class="story-banner-head">
        <strong>${icon('edit')}<span>${drafts.length ? `有 ${drafts.length} 條待確認草稿` : queue.activeCount ? `佇列處理中（${queue.activeCount} 項）` : `有 ${queue.failedCount} 項失敗任務`}</span></strong>
        ${queue.paused ? '<span class="story-pill">已暫停</span>' : queue.running ? '<span class="story-pill solid">執行中</span>' : ''}
      </div>
      <p>${drafts.length ? '稽核後才會寫入正式記憶，可逐條編輯、重生成或一鍵全部應用。' : '可在佇列視窗檢視進度、重試或清空已完成項。'}</p>
      <div class="story-banner-acts">
        ${btn('open-drafts', drafts.length ? `稽核草稿（${drafts.length}）` : '檢視佇列', 'primary')}
        ${drafts.length ? btn('apply-all-drafts', '全部應用', 'secondary', s.busy ? 'disabled' : '') : ''}
        ${queue.running ? btn('queue-pause', '暫停', 'secondary') : queue.paused ? btn('queue-resume', '繼續', 'secondary') : ''}
      </div>
    </div>` : '';

    const allRows = [
      ...(s.summaries?.epic || []),
      ...(s.summaries?.stage || []),
      ...(s.summaries?.story || []),
    ];
    const counts = {
      all: allRows.length,
      story: (s.summaries?.story || []).length,
      stage: (s.summaries?.stage || []).length,
      epic: (s.summaries?.epic || []).length,
    };
    const needle = summaryQuery.trim().toLowerCase();
    const filtered = allRows.filter(row => {
      if (summaryFilter !== 'all' && row.kind !== summaryFilter) return false;
      if (!needle) return true;
      return `${row.title} ${row.plain} ${row.range} ${row.kindLabel}`.toLowerCase().includes(needle);
    });

    return `${banner}
    <div class="story-action-bar">
      <button type="button" class="secondary" data-action="scan" ${s.busy ? 'disabled' : ''}>${icon('refresh')}<span>掃描正文</span></button>
      <button type="button" class="secondary" data-action="gen-stage" ${s.busy ? 'disabled' : ''}>${icon('layers')}<span>生成階段總結</span></button>
      <button type="button" class="secondary" data-action="gen-epic" ${s.busy ? 'disabled' : ''}>${icon('book')}<span>生成多次總結</span></button>
      <button type="button" class="secondary" data-action="open-backfill" ${s.busy ? 'disabled' : ''}>${icon('wand')}<span>補寫舊聊天</span></button>
    </div>

    <div class="story-filters" role="group" aria-label="摘要層級篩選">
      ${SUMMARY_LEVELS.map(([id, label]) => `<button type="button" class="story-filter" data-action="summary-filter" data-value="${id}" aria-pressed="${summaryFilter === id}">${esc(label)} ${counts[id] || 0}</button>`).join('')}
    </div>

    <div class="story-search-row">
      <input type="search" data-field="summary-search" aria-label="搜尋摘要" placeholder="按標題、樓層或關鍵詞篩選…" value="${esc(summaryQuery)}">
      ${s.canUndoSummary ? btn('undo-summary', '撤回', 'secondary') : ''}
    </div>

    ${filtered.length ? `<div class="story-list">
      ${filtered.map(row => `<button type="button" class="story-card" data-action="open-summary" data-hash="${esc(row.hash)}">
        <span class="story-card-head">
          <span class="story-pill ${row.kind === 'epic' ? 'solid' : row.kind === 'stage' ? 'accent' : ''}">${esc(row.kindLabel)}</span>
          <span class="story-card-title">${esc(row.title)}</span>
          ${row.covered ? '<span class="story-pill">已併入上級</span>' : ''}
        </span>
        <p class="story-card-body">${esc(row.plain || '（空內容）')}</p>
        <span class="story-card-meta">
          ${row.range ? `<span>樓層 ${esc(row.range)}</span>` : ''}
          ${row.updatedAt || row.createdAt ? `<span>${esc(formatTime(row.updatedAt || row.createdAt))}</span>` : ''}
        </span>
      </button>`).join('')}
    </div>` : empty('還沒有匹配的摘要', summaryQuery ? '換個關鍵詞試試，或切回「全部」檢視。' : '點「掃描正文」讀取已有標籤，或用「補寫舊聊天」批次補齊。', 'book')}`;
  }

  function renderFactsTab(s) {
    const f = s.facts || {};
    const conflicts = f.conflicts || [];
    const banner = conflicts.length ? `<div class="story-banner">
      <div class="story-banner-head"><strong>${icon('alert')}<span>有 ${conflicts.length} 條事實衝突待你裁決</span></strong></div>
      <p>新劇情與之前記錄的說法不一致，外掛沒有擅自覆蓋。點這裡決定採用新劇情還是保留現狀。</p>
      <div class="story-banner-acts">${btn('open-conflicts', `處理衝突（${conflicts.length}）`, 'primary')}</div>
    </div>` : '';

    const sceneBits = [];
    if (f.sceneFrame?.location) sceneBits.push(`<strong>當前地點</strong>：${esc(f.sceneFrame.location)}`);
    if (f.sceneFrame?.presentNames?.length) sceneBits.push(`<strong>在場人物</strong>：${esc(f.sceneFrame.presentNames.join('、'))}`);
    if (f.reflection?.mainline) sceneBits.push(`<strong>主線脈絡</strong>：${esc(f.reflection.mainline)}`);
    const sceneStrip = sceneBits.length ? `<div class="story-scene-box">${sceneBits.map(line => `<div>${line}</div>`).join('')}</div>` : '';

    const cards = f.cards || [];
    const kinds = [{ id: 'all', label: '全部' }, ...(f.kinds || [])];
    const needle = factQuery.trim().toLowerCase();
    const filtered = cards.filter(card => {
      if (factKind !== 'all' && card.kind !== factKind) return false;
      if (!needle) return true;
      const fieldsText = Object.values(card.fields || {}).join(' ');
      return `${card.name} ${(card.aliases || []).join(' ')} ${fieldsText}`.toLowerCase().includes(needle);
    });

    return `${banner}
    ${sceneStrip}
    <div class="story-action-bar">
      <button type="button" class="primary" data-action="consolidate-facts" ${s.busy ? 'disabled' : ''}>${icon('wand')}<span>整理事實${f.pendingCount ? `（${f.pendingCount}）` : ''}</span></button>
      <button type="button" class="secondary" data-action="new-fact">${icon('plus')}<span>新建卡片</span></button>
      ${cards.length ? `<button type="button" class="secondary" data-action="deep-facts" ${s.busy ? 'disabled' : ''}>${icon('layers')}<span>深度對賬</span></button>` : ''}
      <button type="button" class="secondary" data-action="open-facts-history">${icon('undo')}<span>變化與撤回</span></button>
    </div>

    <div class="story-filters" role="group" aria-label="事實分類篩選">
      ${kinds.map(k => {
        const count = k.id === 'all' ? cards.length : cards.filter(c => c.kind === k.id).length;
        return `<button type="button" class="story-filter" data-action="fact-kind" data-value="${esc(k.id)}" aria-pressed="${factKind === k.id}">${esc(k.label)} ${count}</button>`;
      }).join('')}
    </div>

    <div class="story-search-row">
      <input type="search" data-field="fact-search" aria-label="搜尋事實卡片" placeholder="按名字、別名或內容篩選…" value="${esc(factQuery)}">
    </div>

    ${filtered.length ? `<div class="story-list">
      ${filtered.map(card => {
        const previewLines = Object.entries(card.fields || {})
          .filter(([, val]) => String(val || '').trim())
          .slice(0, 3)
          .map(([k, val]) => `${k}：${String(val).trim()}`)
          .join(' · ');
        return `<button type="button" class="story-card" data-action="open-fact" data-id="${esc(card.id)}">
          <span class="story-card-head">
            <span class="story-pill">${esc(card.kindLabel)}</span>
            <span class="story-card-title">${esc(card.name)}</span>
            ${card.pinned ? '<span class="story-pill solid">置頂</span>' : card.injected ? '<span class="story-pill accent">本輪已注入</span>' : ''}
            ${card.status === 'retired' ? '<span class="story-pill">已結束</span>' : ''}
          </span>
          <p class="story-card-body">${esc(previewLines || '（點選補充詳細內容）')}</p>
          <span class="story-card-meta">
            ${card.aliases?.length ? `<span>別名：${esc(card.aliases.slice(0, 3).join(' / '))}</span>` : ''}
            ${card.userFields?.length ? `<span>已手動鎖定 ${card.userFields.length} 項</span>` : ''}
          </span>
        </button>`;
      }).join('')}
    </div>` : empty('還沒有事實卡片', '點「整理事實」從已有摘要裡自動提煉，或點「新建卡片」手動新增人物、線索與便籤。', 'person')}`;
  }

  function renderVectorTab(s) {
    const v = s.vector || {};
    const providerLabel = v.effectiveProvider === 'phone'
      ? '已自動複用小手機「引擎 → 向量模型」'
      : v.effectiveProvider === 'custom-openai'
        ? '自定義嵌入向量介面'
        : s.phoneEmbedReady
          ? '本地輕量檢索（可在設定中切換為複用小手機向量模型）'
          : '本地輕量檢索（無需額外介面；去引擎配向量模型可提升精度）';

    const hits = vectorSearchHits !== null ? vectorSearchHits : (v.lastRecallHits || []);
    const showingSearch = vectorSearchHits !== null;

    return `<div class="group">
      ${toggle('vector-enabled', '啟用向量記憶與自動召回', v.enabled, '發訊息前自動檢索舊劇情裡與當下最相關的片段並注入上下文。')}
      <button type="button" class="list-row" data-action="open-engines">
        ${icon('sliders')}
        <span><strong>當前檢索後端</strong><small>${esc(providerLabel)}</small></span>
        ${icon('next')}
      </button>
      <div class="setting-row">
        <span class="switch-label">索引狀態<small style="display:block;font-weight:500;color:var(--ink2)">${v.indexing ? `正在建索引：${v.progress?.done || 0} / ${v.progress?.total || 0}` : `已索引 ${v.indexedCount || 0} 段 · 來源 ${v.sourceCount || 0} 樓${v.dirty ? '（有新內容待重新整理）' : ''}`}</small></span>
      </div>
      ${v.lastIndexError ? `<div class="setting-row"><span class="switch-label" style="color:var(--danger,#c43b52)">${esc(v.lastIndexError)}</span></div>` : ''}
    </div>

    <div class="story-action-bar">
      <button type="button" class="primary" data-action="vector-index" ${s.busy || v.indexing ? 'disabled' : ''}>${icon('refresh')}<span>更新索引</span></button>
      <button type="button" class="secondary" data-action="vector-rebuild" ${s.busy || v.indexing ? 'disabled' : ''}>${icon('layers')}<span>重建索引</span></button>
    </div>

    ${groupTitle('試搜舊劇情')}
    <div class="story-search-row">
      <input type="search" data-field="vector-query" aria-label="試搜舊劇情" placeholder="輸入關鍵詞或一句話，測試能召回哪幾段…" value="${esc(vectorQuery)}">
      ${btn('vector-search', '搜尋', 'primary', s.busy ? 'disabled' : '')}
    </div>

    ${groupTitle(showingSearch ? `試搜結果（${hits.length}）` : `上次自動召回（${hits.length}）`, showingSearch ? `<button type="button" class="text-button" data-action="vector-clear-search">回到上次召回</button>` : '')}
    ${!showingSearch && (v.lastRewriteIntent || v.lastRecallSkippedReason) ? `<div class="story-scene-box">
      ${v.lastRewriteIntent ? `<div><strong>檢索意圖</strong>：${esc(v.lastRewriteIntent)}</div>` : ''}
      ${v.lastRecallSkippedReason ? `<div><strong>跳過說明</strong>：${esc(v.lastRecallSkippedReason)}</div>` : ''}
    </div>` : ''}

    ${hits.length ? `<div class="story-list">
      ${hits.map((hit, idx) => `<button type="button" class="story-card" data-action="open-hit" data-index="${idx}">
        <span class="story-card-head">
          <span class="story-pill accent">${Number(hit.score || 0).toFixed(2)}</span>
          <span class="story-card-title">${esc(hit.title || `樓層 #${hit.messageId}`)}</span>
        </span>
        <p class="story-card-body">${esc(hit.preview || hit.text || '')}</p>
        <span class="story-card-meta">
          ${hit.matchedKeywords?.length ? `<span>命中：${esc(hit.matchedKeywords.join('、'))}</span>` : ''}
          ${hit.decisionReason ? `<span>${esc(hit.decisionReason)}</span>` : ''}
        </span>
      </button>`).join('')}
    </div>` : empty(showingSearch ? '沒有找到匹配的舊劇情' : '還沒有召回記錄', '開啟開關並點「更新索引」後，就可以直接試搜或在發訊息時自動召回。', 'search')}`;
  }

  function render() {
    const s = snap || loadSnapshot();
    let body = '';
    if (s.conflict) {
      body = renderConflict();
    } else if (!s.chatOpen) {
      body = empty('還沒有開啟聊天', '先在酒館裡開啟一個角色或群聊，再回來管理它的劇情記憶。', 'story');
    } else if (!s.activated) {
      body = renderOnboarding(s);
    } else {
      body = `${renderTabs(s)}${tab === 'summary' ? renderSummaryTab(s) : tab === 'facts' ? renderFactsTab(s) : tab === 'vector' ? renderVectorTab(s) : renderOverviewTab(s)}`;
    }
    view.draw(`${renderHeader(s)}${body}`);
  }

  // ---- Dialogs ----

  function openSheet(title, contentHtml, actions = []) {
    const actionsHtml = actions.length
      ? `<div class="actions">${actions.map((a, i) => `<button type="button" class="${a.style || 'secondary'}" data-sheet-act="${i}">${esc(a.label)}</button>`).join('')}</div>`
      : '';
    const d = ctx.dialog(title, `<div data-sheet-content>${contentHtml}</div>${actionsHtml}`);
    d.setContent = nextHtml => {
      const slot = d.body.querySelector('[data-sheet-content]');
      if (slot) slot.innerHTML = nextHtml;
    };
    d.body.addEventListener('click', async e => {
      const actBtn = e.target.closest('[data-sheet-act]');
      if (!actBtn) return;
      const item = actions[Number(actBtn.dataset.sheetAct)];
      if (!item?.onClick) return;
      try {
        await item.onClick(d, actBtn);
      } catch (error) {
        ctx.notify(error?.message || String(error), { error: true });
      }
    });
    return d;
  }

  function openSectionPreview(key) {
    const sec = (snap?.overview?.sections || []).find(item => item.key === key);
    if (!sec) return;
    openSheet(`${sec.label}（約 ${sec.tokens} tokens）`, `<div class="story-sheet-stack">
      <pre class="story-code-box">${esc(sec.text)}</pre>
    </div>`, [
      { label: '複製內容', style: 'primary', onClick: async () => { await copyText(ctx.win, sec.text); ctx.notify('已複製'); } },
      { label: '關閉', style: 'secondary', onClick: d => d.close() },
    ]);
  }

  function openPromptInspector() {
    const data = ctx.api.storyInspectPrompt();
    let keyword = '';
    const renderBody = () => {
      const q = keyword.trim().toLowerCase();
      const injected = (data.injected || []).filter(item => !q || `${item.label} ${item.text}`.toLowerCase().includes(q));
      const messages = (data.lastMessages || []).filter(item => !q || `${item.role} ${item.text}`.toLowerCase().includes(q));
      return `<div class="story-sheet-stack">
        <div class="story-search-row">
          <input type="search" data-inspector-search aria-label="搜尋提示詞" placeholder="在提示詞裡查詢關鍵詞…" value="${esc(keyword)}">
        </div>
        <div class="story-scene-box">
          <div><strong>本外掛預計注入</strong>：約 ${(data.totalInjectedTokens || 0).toLocaleString()} tokens（${(data.injected || []).length} 段）</div>
          ${data.hasLastPrompt ? `<div><strong>酒館上一輪總上下文</strong>：約 ${(data.totalLastTokens || 0).toLocaleString()} tokens（${(data.lastMessages || []).length} 段）</div>` : '<div>還沒有捕獲到酒館上一輪完整提示詞，發一條新訊息後即可檢視。</div>'}
        </div>
        ${injected.length ? `${groupTitle('本外掛組裝的注入段')}${injected.map(item => `<div class="story-prompt-item is-story">
          <div class="story-prompt-head"><span>${esc(item.label)}</span><span>≈ ${item.tokens} tok</span></div>
          <pre class="story-prompt-text">${esc(item.text)}</pre>
        </div>`).join('')}` : ''}
        ${messages.length ? `${groupTitle('酒館上一輪發送明細')}${messages.map(m => `<div class="story-prompt-item${m.fromStory ? ' is-story' : ''}">
          <div class="story-prompt-head"><span>#${m.index + 1} · ${esc(m.role)}${m.fromStory ? ' · 含劇情記憶' : ''}</span><span>≈ ${m.tokens} tok</span></div>
          <pre class="story-prompt-text">${esc(m.text)}</pre>
        </div>`).join('')}` : ''}
      </div>`;
    };
    const d = openSheet('提示詞檢查器', renderBody(), [
      { label: '複製注入全文', style: 'primary', onClick: async () => {
        const all = (data.injected || []).map(i => `【${i.label}】\n${i.text}`).join('\n\n');
        await copyText(ctx.win, all || '（暫無注入內容）');
        ctx.notify('已複製本外掛注入內容');
      } },
      { label: '關閉', style: 'secondary', onClick: sheet => sheet.close() },
    ]);
    d.body.addEventListener('input', e => {
      if (e.target.matches('[data-inspector-search]')) {
        keyword = e.target.value;
        d.setContent(renderBody());
        const box = d.body.querySelector('[data-inspector-search]');
        if (box) { box.focus(); box.setSelectionRange(keyword.length, keyword.length); }
      }
    });
  }

  function openArchiveDialog() {
    const a = snap?.archive || {};
    const d = openSheet('傳送精簡與樓層收納', `<div class="story-sheet-stack">
      <div class="story-scene-box">
        <div><strong>總樓層</strong>：${a.totalMessages || 0} 樓 · <strong>已有摘要覆蓋</strong>：${a.coveredCount || 0} 樓 · <strong>當前已隱藏</strong>：${a.hiddenCount || 0} 樓</div>
      </div>
      <div class="group">
        ${toggle('sendTrimSkip', '傳送精簡：已總結舊樓層不再發給模型', a.sendTrimSkipCovered, '只精簡傳送給模型的請求，不會隱藏或刪改聊天記錄本身。')}
        ${toggle('sendTrimStrip', '精簡已覆蓋樓層裡的摘要標籤', a.sendTrimStripBlocks)}
        ${field('傳送精簡保留最近樓數', input('sendTrimKeep', a.sendTrimKeepRecent ?? 10, 'number', 'min="0" max="200"'))}
      </div>
      <div class="group">
        ${toggle('autoHideEnabled', '自動隱藏舊樓層（寫入酒館隱藏狀態）', a.autoHideEnabled)}
        ${field('保留最近可見樓數', input('preserveRecent', a.preserveRecent ?? 10, 'number', 'min="0" max="200"'))}
        ${field('按範圍操作（如 1-20）', input('hideRange', '', 'text', 'placeholder="例如 1-20, 25"'))}
      </div>
      <div class="story-action-bar">
        <button type="button" class="secondary" data-arch="hideCovered">收納已總結樓層</button>
        <button type="button" class="secondary" data-arch="hideBeforeRecent">僅保留最近樓</button>
        <button type="button" class="secondary" data-arch="rangeHide">隱藏指定範圍</button>
        <button type="button" class="secondary" data-arch="restoreAll">恢復全部隱藏</button>
      </div>
    </div>`, [
      { label: '儲存設定', style: 'primary', onClick: async sheet => {
        const read = k => sheet.body.querySelector(`[data-field="${k}"]`);
        await ctx.api.storySaveSettings({
          sendTrim: {
            skipCovered: !!read('sendTrimSkip')?.checked,
            stripBlocks: !!read('sendTrimStrip')?.checked,
            keepRecent: Math.max(0, Number(read('sendTrimKeep')?.value || 10)),
          },
          autoHideRecent: {
            enabled: !!read('autoHideEnabled')?.checked,
            preserveRecent: Math.max(0, Number(read('preserveRecent')?.value || 10)),
          },
        });
        ctx.notify('收納設定已儲存');
        sheet.close();
        refresh();
      } },
      { label: '關閉', style: 'secondary', onClick: sheet => sheet.close() },
    ]);
    d.body.addEventListener('click', async e => {
      const btnEl = e.target.closest('[data-arch]');
      if (!btnEl) return;
      const action = btnEl.dataset.arch;
      const preserveRecent = Number(d.body.querySelector('[data-field="preserveRecent"]')?.value || 10);
      const range = String(d.body.querySelector('[data-field="hideRange"]')?.value || '').trim();
      try {
        await ctx.api.storyHideFloors({ action, preserveRecent, range });
        ctx.notify('樓層狀態已更新');
        d.close();
        refresh();
      } catch (error) {
        ctx.notify(error.message, { error: true });
      }
    });
  }

  function openDraftsDialog() {
    const renderBody = () => {
      const s = loadSnapshot();
      const drafts = s.drafts || [];
      const tasks = s.queue?.tasks || [];
      return `<div class="story-sheet-stack">
        ${drafts.length ? drafts.map(dr => `<div class="story-draft-card" data-draft-id="${esc(dr.id)}">
          <div class="story-card-head">
            <span class="story-pill accent">${esc(dr.kindLabel)}</span>
            <span class="story-card-title">${esc(dr.title)}</span>
            ${dr.range ? `<span class="story-pill">${esc(dr.range)}</span>` : ''}
          </div>
          <textarea data-draft-text rows="5" aria-label="編輯草稿內容">${esc(dr.content)}</textarea>
          <div class="story-draft-acts">
            <button type="button" class="primary" data-draft-act="apply">儲存應用</button>
            ${!dr.isFacts ? '<button type="button" class="secondary" data-draft-act="regenerate">重生成</button>' : ''}
            <button type="button" class="danger" data-draft-act="discard">丟棄</button>
          </div>
        </div>`).join('') : '<div class="story-scene-box"><div>當前沒有待確認草稿。</div></div>'}
        ${tasks.length ? `${groupTitle('任務佇列')}<div class="story-list">${tasks.slice(-8).reverse().map(t => `<div class="story-draft-card" data-task-id="${esc(t.id)}">
          <div class="story-card-head">
            <span class="story-pill ${t.status === 'running' ? 'solid' : ''}">${esc(t.status)}</span>
            <span class="story-card-title">${esc(t.label)}</span>
          </div>
          ${t.error ? `<p style="margin:0;font-size:12px;color:var(--danger,#c43b52)">${esc(t.error)}</p>` : ''}
          <div class="story-draft-acts">
            ${['failed', 'partial'].includes(t.status) ? '<button type="button" class="secondary" data-task-act="retry">重試</button>' : ''}
            <button type="button" class="secondary" data-task-act="remove">移除</button>
          </div>
        </div>`).join('')}</div>` : ''}
      </div>`;
    };
    const d = openSheet('草稿稽核與任務佇列', renderBody(), [
      ...(snap?.drafts?.length ? [{ label: '全部應用', style: 'primary', onClick: async sheet => { await ctx.api.storyReviewDraft({ action: 'applyAll' }); ctx.notify('已應用全部草稿'); sheet.close(); refresh(); } }] : []),
      ...(snap?.queue?.tasks?.length ? [{ label: '清已完成', style: 'secondary', onClick: async sheet => { await ctx.api.storyQueueAction({ action: 'clearFinished' }); sheet.setContent(renderBody()); refresh(); } }] : []),
      { label: '關閉', style: 'secondary', onClick: sheet => sheet.close() },
    ]);
    d.body.addEventListener('click', async e => {
      const draftBtn = e.target.closest('[data-draft-act]');
      if (draftBtn) {
        const card = draftBtn.closest('[data-draft-id]');
        const id = card?.dataset.draftId;
        const content = card?.querySelector('[data-draft-text]')?.value;
        try {
          await ctx.api.storyReviewDraft({ id, action: draftBtn.dataset.draftAct, content });
          ctx.notify('操作已完成');
          d.setContent(renderBody());
          refresh();
        } catch (error) { ctx.notify(error.message, { error: true }); }
        return;
      }
      const taskBtn = e.target.closest('[data-task-act]');
      if (taskBtn) {
        const taskId = taskBtn.closest('[data-task-id]')?.dataset.taskId;
        try {
          await ctx.api.storyQueueAction({ action: taskBtn.dataset.taskAct, taskId });
          d.setContent(renderBody());
          refresh();
        } catch (error) { ctx.notify(error.message, { error: true }); }
      }
    });
  }

  function openBackfillDialog() {
    const missing = snap?.overview?.missingFloors || 0;
    openSheet('補寫舊聊天摘要', `<div class="story-sheet-stack">
      <div class="story-scene-box"><div>當前檢測到 <strong>${missing}</strong> 個助手樓層還沒有摘要。</div></div>
      ${field('補寫方式', select('bfMode', 'missing', [['missing', '只補缺失摘要的樓層（推薦）'], ['backfill', '按樓層範圍批次補寫']]))}
      ${field('樓層範圍（留空表示全部）', input('bfRange', '', 'text', 'placeholder="例如 1-30"'))}
      ${field('每批處理樓數', input('bfBatch', 5, 'number', 'min="1" max="20"'))}
    </div>`, [
      { label: '開始補寫', style: 'primary', onClick: async sheet => {
        const mode = sheet.body.querySelector('[data-field="bfMode"]')?.value || 'missing';
        const range = sheet.body.querySelector('[data-field="bfRange"]')?.value || '';
        const batchSize = Number(sheet.body.querySelector('[data-field="bfBatch"]')?.value || 5);
        sheet.close();
        await ctx.api.storyBackfill({ mode, range, batchSize });
        ctx.notify('補寫任務已完成');
        refresh();
      } },
      { label: '取消', style: 'secondary', onClick: sheet => sheet.close() },
    ]);
  }

  function openSummaryDetail(hash) {
    const all = [...(snap?.summaries?.epic || []), ...(snap?.summaries?.stage || []), ...(snap?.summaries?.story || [])];
    const item = all.find(r => r.hash === hash);
    if (!item) return;
    openSheet(item.title || item.kindLabel, `<div class="story-sheet-stack">
      <div class="story-card-meta">
        <span class="story-pill accent">${esc(item.kindLabel)}</span>
        ${item.range ? `<span>樓層 ${esc(item.range)}</span>` : ''}
        ${item.covered ? '<span class="story-pill">已併入上級總結</span>' : ''}
      </div>
      ${field('摘要正文', textArea('summaryText', item.content, 'rows="10"'))}
    </div>`, [
      { label: '儲存修改', style: 'primary', onClick: async sheet => {
        const text = sheet.body.querySelector('[data-field="summaryText"]')?.value ?? '';
        await ctx.api.storyEditSummary({ hash, content: text });
        ctx.notify('摘要已儲存');
        sheet.close();
        refresh();
      } },
      { label: '複製', style: 'secondary', onClick: async () => { await copyText(ctx.win, item.content); ctx.notify('已複製'); } },
      { label: '刪除', style: 'danger', onClick: async sheet => {
        if (!await ctx.confirm('刪除這條摘要？', '刪除後會從已儲存記憶中移除，可在需要時重新補寫。')) return;
        await ctx.api.storyDeleteSummary({ hash });
        ctx.notify('已刪除摘要');
        sheet.close();
        refresh();
      } },
    ]);
  }

  function openFactEditor(existingCard = null) {
    const kinds = snap?.facts?.kinds || [];
    let currentKind = existingCard?.kind || (factKind !== 'all' ? factKind : 'person');
    const getKindMeta = id => kinds.find(k => k.id === id) || kinds[0] || { id: 'person', label: '人物', fields: ['處境'], hints: {} };

    const buildForm = () => {
      const meta = getKindMeta(currentKind);
      const locked = new Set(existingCard?.userFields || []);
      const otherCards = (snap?.facts?.cards || []).filter(c => c.id !== existingCard?.id && c.kind === currentKind);
      return `<div class="story-sheet-stack">
        ${!existingCard ? field('卡片型別', select('cardKind', currentKind, kinds.map(k => [k.id, k.label]))) : ''}
        ${field('名稱', input('cardName', existingCard?.name || '', 'text', 'placeholder="輸入名字或標題"'))}
        ${field('別名（頓號或逗號分隔）', input('cardAliases', (existingCard?.aliases || []).join('、'), 'text', 'placeholder="小名、稱號或外號"'))}
        ${field('觸發詞（提到這些詞時自動帶入）', input('cardTriggers', (existingCard?.triggers || []).join('、'), 'text', 'placeholder="可選"'))}
        ${(meta.fields || []).map(k => {
          const hint = meta.hints?.[k] || '';
          const lockTag = locked.has(k) ? '<span class="story-field-lock">手動鎖定</span>' : '';
          return `<div class="field"><span>${esc(k)}${lockTag}</span><textarea data-fact-field="${esc(k)}" aria-label="${esc(k)}" rows="2" placeholder="${esc(hint)}">${esc(existingCard?.fields?.[k] || '')}</textarea></div>`;
        }).join('')}
        <div class="group">
          ${toggle('cardPinned', '置頂常駐（每輪必注入）', !!existingCard?.pinned)}
          ${toggle('cardEnded', '標記為已結束（不再優先注入）', existingCard?.status === 'retired')}
        </div>
        ${existingCard && otherCards.length ? `<div class="group">
          ${field('合併到另一張同類型卡片', select('mergeTarget', '', [['', '選擇目標卡片…'], ...otherCards.map(c => [c.id, c.name])]))}
          <div style="padding:0 0 8px">${btn('merge-card', '確認合併並移除當前卡', 'secondary')}</div>
        </div>` : ''}
      </div>`;
    };

    const d = openSheet(existingCard ? `編輯 · ${existingCard.name}` : '新建事實卡片', buildForm(), [
      { label: '儲存', style: 'primary', onClick: async sheet => {
        const name = String(sheet.body.querySelector('[data-field="cardName"]')?.value || '').trim();
        if (!name) { ctx.notify('請填寫卡片名稱', { error: true }); return; }
        const split = val => String(val || '').split(/[、,，/]+/).map(s => s.trim()).filter(Boolean);
        const fields = {};
        for (const el of sheet.body.querySelectorAll('[data-fact-field]')) {
          fields[el.dataset.factField] = el.value;
        }
        await ctx.api.storySaveFactCard({
          ...(existingCard?.id ? { id: existingCard.id } : {}),
          kind: currentKind,
          name,
          aliases: split(sheet.body.querySelector('[data-field="cardAliases"]')?.value),
          triggers: split(sheet.body.querySelector('[data-field="cardTriggers"]')?.value),
          fields,
          pinned: !!sheet.body.querySelector('[data-field="cardPinned"]')?.checked,
          status: sheet.body.querySelector('[data-field="cardEnded"]')?.checked ? 'retired' : 'active',
        });
        ctx.notify('事實卡片已儲存');
        sheet.close();
        refresh();
      } },
      ...(existingCard ? [
        { label: '經過', style: 'secondary', onClick: () => openCardHistory(existingCard) },
        { label: '刪除', style: 'danger', onClick: async sheet => {
          if (!await ctx.confirm(`刪除「${existingCard.name}」？`, '刪除後可在「變化與撤回」中檢視記錄。')) return;
          await ctx.api.storyDeleteFactCard(existingCard.id);
          ctx.notify('卡片已刪除');
          sheet.close();
          refresh();
        } },
      ] : [{ label: '取消', style: 'secondary', onClick: sheet => sheet.close() }]),
    ]);
    d.body.addEventListener('change', e => {
      if (e.target.matches('[data-field="cardKind"]')) {
        currentKind = e.target.value;
        d.setContent(buildForm());
      }
    });
    d.body.addEventListener('click', async e => {
      if (e.target.closest('[data-action="merge-card"]')) {
        const targetId = d.body.querySelector('[data-field="mergeTarget"]')?.value;
        if (!targetId) { ctx.notify('請先選擇要合併進去的目標卡片', { error: true }); return; }
        await ctx.api.storyMergeFactCards(targetId, existingCard.id);
        ctx.notify('已合併卡片');
        d.close();
        refresh();
      }
    });
  }

  function openCardHistory(card) {
    const list = ctx.api.storyFactCardHistory(card.id) || [];
    openSheet(`經過 · ${card.name}`, list.length ? `<div class="story-sheet-stack">${list.map(entry => `<div class="story-draft-card">
      <div class="story-card-head"><strong>${esc(entry.label || entry.kind || '變更')}</strong><span class="story-pill">${esc(formatTime(entry.at))}</span></div>
      ${(entry.changes || []).map(ch => `<p style="margin:0;font-size:12.5px;color:var(--ink2)">${esc(ch.summary || ch.field || ch.op || '')}</p>`).join('')}
    </div>`).join('')}</div>` : '<div class="story-scene-box"><div>這張卡片還沒有歷史變更記錄。</div></div>', [
      { label: '關閉', style: 'secondary', onClick: sheet => sheet.close() },
    ]);
  }

  function openConflictsDialog() {
    const renderBody = () => {
      const list = loadSnapshot()?.facts?.conflicts || [];
      if (!list.length) return '<div class="story-scene-box"><div>所有衝突都已處理完畢。</div></div>';
      return `<div class="story-sheet-stack">${list.map(c => `<div class="story-conflict-card" data-conflict-id="${esc(c.id)}">
        <div class="story-card-head"><strong>${esc(c.name)}</strong><span class="story-pill accent">${esc(c.field)}</span></div>
        <div class="story-conflict-diff">
          <div><small>當前記錄</small>${esc(c.had || c.current || '（空）')}</div>
          <div><small>新劇情說法</small>${esc(c.says || c.proposed || '（空）')}</div>
        </div>
        <div class="story-conflict-acts">
          <button type="button" class="primary" data-conflict-choice="accept">採用新劇情</button>
          <button type="button" class="secondary" data-conflict-choice="keep">保留現狀</button>
        </div>
      </div>`).join('')}</div>`;
    };
    const d = openSheet('裁決事實衝突', renderBody(), [
      { label: '關閉', style: 'secondary', onClick: sheet => sheet.close() },
    ]);
    d.body.addEventListener('click', async e => {
      const btnEl = e.target.closest('[data-conflict-choice]');
      if (!btnEl) return;
      const id = btnEl.closest('[data-conflict-id]')?.dataset.conflictId;
      await ctx.api.storyResolveFactConflict(id, btnEl.dataset.conflictChoice);
      ctx.notify('衝突已處理');
      d.setContent(renderBody());
      refresh();
    });
  }

  function openFactsHistoryDialog() {
    const history = snap?.facts?.history || [];
    openSheet('事實變化與撤回', history.length ? `<div class="story-sheet-stack">${history.slice(0, 20).map(h => `<div class="story-draft-card">
      <div class="story-card-head"><strong>${esc(h.label || h.kind || '事實更新')}</strong><span class="story-pill">${esc(formatTime(h.at))}</span></div>
      <p style="margin:0;font-size:12.5px;color:var(--ink2)">涉及 ${(h.changes || []).length} 處改動</p>
    </div>`).join('')}</div>` : '<div class="story-scene-box"><div>還沒有整理歷史記錄。</div></div>', [
      ...(snap?.facts?.canUndo ? [{ label: '撤回上一次整理', style: 'danger', onClick: async sheet => { await ctx.api.storyUndoFacts(); ctx.notify('已撤回上一次事實整理'); sheet.close(); refresh(); } }] : []),
      { label: '關閉', style: 'secondary', onClick: sheet => sheet.close() },
    ]);
  }

  function openSettingsDialog() {
    const st = snap?.settings || {};
    const auto = st.automation || {};
    const inj = st.injection || {};
    const fs = st.facts || {};
    const vec = st.vector || {};
    const prompts = st.generationPrompts || {};

    const d = openSheet('模式與設定', `<div class="story-sheet-stack">
      ${groupTitle('執行模式（點一下即可切換）')}
      <div class="story-mode-list">
        ${MODES.map(m => `<button type="button" class="story-mode-card" data-switch-mode="${m.id}" aria-pressed="${snap?.mode === m.id}">
          <span class="story-mode-top"><strong>${esc(m.name)}</strong><span class="story-pill ${snap?.mode === m.id ? 'solid' : 'accent'}">${snap?.mode === m.id ? '當前' : esc(m.badge)}</span></span>
          <small>${esc(m.desc)}</small>
        </button>`).join('')}
      </div>
      <div class="group">
        ${toggle('injEnabled', '啟用劇情記憶注入', inj.enabled !== false)}
      </div>

      <details class="story-details"><summary>掃描與摘要來源 ${icon('down')}</summary><div class="story-details-body">
        ${field('讀取標籤（逗號分隔）', input('includeTags', st.scanRules?.includeTags || ''))}
        ${field('排除標籤（逗號分隔）', input('excludeTags', st.scanRules?.excludeTags || ''))}
        ${toggle('turnEnabled', '啟用每輪自動摘要', !!st.turnSummary?.enabled)}
        ${toggle('inlineSummary', '使用主模型隨文輸出摘要塊', !!st.inlineGeneration?.summaryEnabled)}
      </div></details>

      <details class="story-details"><summary>自動總結與篇幅 ${icon('down')}</summary><div class="story-details-body">
        ${toggle('autoSummary', '達到閾值自動觸發階段總結', !!auto.autoSummary)}
        ${toggle('autoCommit', '自動儲存總結（不進草稿箱）', !!auto.autoCommit)}
        ${field('階段總結觸發樓數', input('floorInterval', auto.floorInterval ?? 10, 'number', 'min="2" max="100"'))}
        ${field('階段總結篇幅檔位', select('summaryLength', prompts.summaryLength || 'standard', [['concise', '精簡'], ['standard', '標準'], ['detailed', '詳盡']]))}
      </div></details>

      <details class="story-details"><summary>注入位置與精簡 ${icon('down')}</summary><div class="story-details-body">
        ${field('注入深度（0 為末尾）', input('injDepth', inj.depth ?? 1, 'number', 'min="0" max="999"'))}
        ${field('注入角色', select('injRole', inj.role ?? 0, [['0', 'System'], ['1', 'User'], ['2', 'Assistant']]))}
        ${field('注入模板（需保留 {{memory}}）', textArea('injTemplate', inj.template || '', 'rows="4"'))}
      </div></details>

      <details class="story-details"><summary>劇情事實參數 ${icon('down')}</summary><div class="story-details-body">
        ${toggle('factsEnabled', '啟用劇情事實卡片', fs.enabled !== false)}
        ${toggle('factsAuto', '新摘要滿 N 條自動整理', fs.auto !== false)}
        ${toggle('factsDeepAuto', '階段總結後自動深度對賬', fs.deepAuto !== false)}
        ${toggle('factsReview', '整理結果先放入草稿稽核', !!fs.review)}
        ${field('每累積幾條摘要整理一次', input('factsEvery', fs.everySummaries ?? 6, 'number', 'min="1" max="50"'))}
        ${field('空閒幾分鐘後整理（0 關閉）', input('factsIdle', fs.idleMinutes ?? 10, 'number', 'min="0" max="240"'))}
        ${toggle('factsReflection', '同時注入主線與線索脈絡', fs.injectReflection !== false)}
        ${snap?.facts?.legacy?.available ? btn('import-legacy-facts', '匯入舊版劇情狀態/表格為卡片', 'secondary') : ''}
      </div></details>

      <details class="story-details"><summary>向量檢索與重排 ${icon('down')}</summary><div class="story-details-body">
        ${field('向量嵌入後端', select('vecProvider', vec.embeddingProvider || 'local', [
          ['phone', `複用小手機向量模型${snap?.phoneEmbedReady ? '（已就緒）' : '（未配置則自動本地回退）'}`],
          ['local', '本地輕量檢索（免配置）'],
          ['custom-openai', '獨立自定義嵌入介面'],
        ]))}
        ${field('查詢改寫方式', select('vecQueryMode', vec.queryMode || 'off', [['off', '直接按最新發言查'], ['local', '本地關鍵詞擴充套件'], ['llm', '模型改寫檢索句']]))}
        ${field('最多召回條數 (Top-K)', input('vecTopK', vec.topK ?? 4, 'number', 'min="1" max="20"'))}
        ${field('召回總字數上限', input('vecMaxChars', vec.maxInjectChars ?? 1600, 'number', 'min="200" max="12000"'))}
        ${field('自定義觸發詞', input('vecKeywords', vec.keywordTriggers || '', 'text', 'placeholder="逗號分隔"'))}
        ${field('獨立嵌入介面地址（選自定義時填寫）', input('vecCustomUrl', vec.customApi?.baseUrl || '', 'url', 'placeholder="https://.../v1"'))}
        ${field('獨立嵌入模型名', input('vecCustomModel', vec.customApi?.model || ''))}
        ${field('獨立嵌入金鑰（留空保持不變）', input('vecCustomKey', '', 'password', `placeholder="${vec.customApi?.hasKey ? '已儲存，留空不變' : '可選'}"`))}
        ${toggle('vecRerank', '啟用 /v1/rerank 精排', !!vec.rerankEnabled)}
        ${field('精排模型名', input('vecRerankModel', vec.rerankCustomApi?.model || ''))}
      </div></details>

      <details class="story-details"><summary>提示詞與獨立模型覆蓋 ${icon('down')}</summary><div class="story-details-body">
        ${field('總結與整理所用模型', select('apiProvider', auto.apiProvider || 'tavern', [
          ['tavern', '複用小手機「引擎 → 文字模型」（推薦）'],
          ['custom', '為劇情單獨指定 OpenAI 相容介面'],
        ]))}
        ${field('獨立介面地址', input('customUrl', auto.customApi?.baseUrl || '', 'url', 'placeholder="https://.../v1"'))}
        ${field('獨立模型名', input('customModel', auto.customApi?.model || ''))}
        ${field('獨立介面金鑰（留空不變）', input('customKey', '', 'password', `placeholder="${auto.customApi?.hasKey ? '已儲存，留空不變' : '可選'}"`))}
        ${toggle('customViaTavern', '獨立介面經酒館後端轉發', !!auto.customApi?.viaTavern)}
        ${field('階段總結提示詞', textArea('promptStage', prompts.stage || '', 'rows="4"'))}
        ${field('多次總結提示詞', textArea('promptEpic', prompts.epic || '', 'rows="4"'))}
        ${field('劇情事實提示詞', textArea('promptFacts', prompts.facts || '', 'rows="4"'))}
      </div></details>

      <div class="story-action-bar">
        <button type="button" class="secondary" data-cfg="export">匯出配置 JSON</button>
        <button type="button" class="secondary" data-cfg="import">匯入配置 JSON</button>
      </div>
      <button type="button" class="danger" data-cfg="disable">在當前聊天停用「劇情」</button>
    </div>`, [
      { label: '儲存設定', style: 'primary', onClick: async sheet => {
        const val = k => sheet.body.querySelector(`[data-field="${k}"]`)?.value;
        const chk = k => !!sheet.body.querySelector(`[data-field="${k}"]`)?.checked;
        const customKey = String(val('customKey') || '').trim();
        const vecKey = String(val('vecCustomKey') || '').trim();
        await ctx.api.storySaveSettings({
          scanRules: { includeTags: val('includeTags'), excludeTags: val('excludeTags') },
          turnSummary: { enabled: chk('turnEnabled') },
          inlineGeneration: { summaryEnabled: chk('inlineSummary') },
          automation: {
            autoSummary: chk('autoSummary'),
            autoCommit: chk('autoCommit'),
            floorInterval: Math.max(2, Number(val('floorInterval') || 10)),
            apiProvider: val('apiProvider') === 'custom' ? 'custom' : 'tavern',
            customApi: {
              baseUrl: String(val('customUrl') || '').trim(),
              model: String(val('customModel') || '').trim(),
              viaTavern: chk('customViaTavern'),
              ...(customKey ? { apiKey: customKey } : {}),
            },
          },
          injection: {
            enabled: chk('injEnabled'),
            depth: Math.max(0, Number(val('injDepth') || 1)),
            role: Number(val('injRole') || 0),
            template: val('injTemplate') || inj.template,
          },
          generationPrompts: {
            summaryLength: val('summaryLength') || 'standard',
            stage: val('promptStage') || prompts.stage,
            epic: val('promptEpic') || prompts.epic,
            facts: val('promptFacts') || prompts.facts,
          },
          facts: {
            enabled: chk('factsEnabled'),
            auto: chk('factsAuto'),
            deepAuto: chk('factsDeepAuto'),
            review: chk('factsReview'),
            everySummaries: Math.max(1, Number(val('factsEvery') || 6)),
            idleMinutes: Math.max(0, Number(val('factsIdle') || 0)),
            injectReflection: chk('factsReflection'),
          },
          vector: {
            embeddingProvider: val('vecProvider') || 'local',
            queryMode: val('vecQueryMode') || 'off',
            topK: Math.max(1, Number(val('vecTopK') || 4)),
            maxInjectChars: Math.max(200, Number(val('vecMaxChars') || 1600)),
            keywordTriggers: String(val('vecKeywords') || ''),
            rerankEnabled: chk('vecRerank'),
            customApi: {
              baseUrl: String(val('vecCustomUrl') || '').trim(),
              model: String(val('vecCustomModel') || '').trim(),
              ...(vecKey ? { apiKey: vecKey } : {}),
            },
            rerankCustomApi: {
              model: String(val('vecRerankModel') || '').trim(),
            },
          },
        });
        ctx.notify('劇情設定已儲存');
        sheet.close();
        refresh();
      } },
      { label: '關閉', style: 'secondary', onClick: sheet => sheet.close() },
    ]);

    d.body.addEventListener('click', async e => {
      const modeBtn = e.target.closest('[data-switch-mode]');
      if (modeBtn) {
        await ctx.api.storyApplyMode(modeBtn.dataset.switchMode);
        ctx.notify(`已切換為「${MODE_LABELS[modeBtn.dataset.switchMode]}」`);
        d.close();
        refresh();
        return;
      }
      if (e.target.closest('[data-action="import-legacy-facts"]')) {
        await ctx.api.storyImportLegacyFacts();
        ctx.notify('舊版資料已匯入為事實卡片');
        d.close();
        refresh();
        return;
      }
      const cfg = e.target.closest('[data-cfg]')?.dataset.cfg;
      if (cfg === 'export') {
        const json = ctx.api.storyExportConfig();
        await copyText(ctx.win, json);
        ctx.notify('配置 JSON 已複製到剪貼簿');
      } else if (cfg === 'import') {
        openImportConfigDialog();
      } else if (cfg === 'disable') {
        if (!await ctx.confirm('在當前聊天停用「劇情」？', '停用後不再向本聊天注入提示詞或自動總結，已有資料會保留，隨時可以重新開啟。')) return;
        await ctx.api.storyDisable();
        ctx.notify('已在當前聊天停用「劇情」');
        d.close();
        refresh();
      }
    });
  }

  function openImportConfigDialog() {
    openSheet('匯入配置 JSON', `<div class="story-sheet-stack">
      ${field('貼上之前匯出的配置 JSON', textArea('importJson', '', 'rows="8" placeholder="{ ... }"'))}
    </div>`, [
      { label: '匯入並生效', style: 'primary', onClick: async sheet => {
        const text = sheet.body.querySelector('[data-field="importJson"]')?.value || '';
        await ctx.api.storyImportConfig(text);
        ctx.notify('配置已匯入');
        sheet.close();
        refresh();
      } },
      { label: '取消', style: 'secondary', onClick: sheet => sheet.close() },
    ]);
  }

  // ---- View Event Bindings ----

  view.on('click', '[data-action="pick-mode"]', el => {
    pickedMode = el.dataset.value || 'auto';
    render();
  });

  view.on('click', '[data-action="activate"]', async el => {
    await view.busy(el, async () => {
      await ctx.api.storyActivate(pickedMode);
      ctx.notify(`已開啟「${MODE_LABELS[pickedMode] || '劇情記憶'}」`);
      refresh();
    });
  });

  view.on('click', '[data-action="tab"]', el => {
    tab = el.dataset.value || 'overview';
    render();
  });

  view.on('click', '[data-action="more"]', async () => {
    const choice = await menu(ctx, '劇情 · 更多', [
      { key: 'settings', icon: 'sliders', label: '模式與設定', note: '切換 3 種模式或展開高階參數' },
      { key: 'inspector', icon: 'eye', label: '檢視上一輪提示詞', note: '核對發給模型的記憶注入' },
      { key: 'archive', icon: 'layers', label: '傳送精簡與樓層收納', note: '省 token 與隱藏已總結樓層' },
      { key: 'disable', icon: 'stop', label: '在當前聊天停用', note: '保留資料但停止注入與後臺任務', danger: true },
    ]);
    if (choice === 'settings') openSettingsDialog();
    else if (choice === 'inspector') openPromptInspector();
    else if (choice === 'archive') openArchiveDialog();
    else if (choice === 'disable') {
      if (!await ctx.confirm('在當前聊天停用「劇情」？', '停用後不再向本聊天注入提示詞或自動總結，已有資料會保留。')) return;
      await ctx.api.storyDisable();
      ctx.notify('已在當前聊天停用「劇情」');
      refresh();
    }
  });

  view.on('click', '[data-action="scan"]', async el => {
    await view.busy(el, async () => {
      await ctx.api.storyScan();
      ctx.notify('已完成正文掃描');
      refresh();
    });
  });

  view.on('click', '[data-action="gen-stage"]', async el => {
    await view.busy(el, async () => {
      await ctx.api.storyGenerate({ kind: 'stage' });
      ctx.notify('階段總結任務已觸發');
      refresh();
    });
  });

  view.on('click', '[data-action="gen-epic"]', async el => {
    await view.busy(el, async () => {
      await ctx.api.storyGenerate({ kind: 'epic' });
      ctx.notify('多次總結任務已觸發');
      refresh();
    });
  });

  view.on('click', '[data-action="open-backfill"]', () => openBackfillDialog());
  view.on('click', '[data-action="open-drafts"]', () => openDraftsDialog());
  view.on('click', '[data-action="open-conflicts"]', () => openConflictsDialog());
  view.on('click', '[data-action="open-archive"]', () => openArchiveDialog());
  view.on('click', '[data-action="open-inspector"]', () => openPromptInspector());
  view.on('click', '[data-action="open-settings"]', () => openSettingsDialog());
  view.on('click', '[data-action="open-engines"]', () => ctx.open?.('engines'));
  view.on('click', '[data-action="preview-section"]', el => openSectionPreview(el.dataset.key));

  view.on('click', '[data-action="apply-all-drafts"]', async el => {
    await view.busy(el, async () => {
      await ctx.api.storyReviewDraft({ action: 'applyAll' });
      ctx.notify('已應用全部草稿');
      refresh();
    });
  });

  view.on('click', '[data-action="queue-pause"]', async () => { await ctx.api.storyQueueAction({ action: 'pause' }); refresh(); });
  view.on('click', '[data-action="queue-resume"]', async () => { await ctx.api.storyQueueAction({ action: 'resume' }); refresh(); });

  view.on('click', '[data-action="summary-filter"]', el => { summaryFilter = el.dataset.value || 'all'; render(); });
  view.on('input', '[data-field="summary-search"]', el => { summaryQuery = el.value; render(); });
  view.on('click', '[data-action="open-summary"]', el => openSummaryDetail(el.dataset.hash));
  view.on('click', '[data-action="undo-summary"]', async el => {
    await view.busy(el, async () => {
      await ctx.api.storyUndoSummary();
      ctx.notify('已撤回上一次總結儲存');
      refresh();
    });
  });

  view.on('click', '[data-action="fact-kind"]', el => { factKind = el.dataset.value || 'all'; render(); });
  view.on('input', '[data-field="fact-search"]', el => { factQuery = el.value; render(); });
  view.on('click', '[data-action="new-fact"]', () => openFactEditor(null));
  view.on('click', '[data-action="open-fact"]', el => {
    const card = (snap?.facts?.cards || []).find(c => c.id === el.dataset.id);
    if (card) openFactEditor(card);
  });
  view.on('click', '[data-action="open-facts-history"]', () => openFactsHistoryDialog());
  view.on('click', '[data-action="consolidate-facts"]', async el => {
    await view.busy(el, async () => {
      await ctx.api.storyConsolidateFacts({ deep: false });
      ctx.notify('已觸發劇情事實整理');
      refresh();
    });
  });
  view.on('click', '[data-action="deep-facts"]', async el => {
    await view.busy(el, async () => {
      await ctx.api.storyConsolidateFacts({ deep: true });
      ctx.notify('已觸發深度全域性對賬');
      refresh();
    });
  });

  view.on('change', '[data-field="vector-enabled"]', async el => {
    const enabled = !!el.checked;
    const provider = enabled && snap?.phoneEmbedReady && snap?.vector?.embeddingProvider === 'local' ? 'phone' : undefined;
    await ctx.api.storySaveSettings({ vector: { enabled, ...(provider ? { embeddingProvider: provider } : {}) } });
    ctx.notify(enabled ? '已開啟向量記憶' : '已關閉向量記憶');
    refresh();
  });

  view.on('click', '[data-action="vector-index"]', async el => {
    await view.busy(el, async () => {
      await ctx.api.storyVectorIndex({ rebuild: false });
      ctx.notify('向量索引已更新');
      refresh();
    });
  });
  view.on('click', '[data-action="vector-rebuild"]', async el => {
    await view.busy(el, async () => {
      await ctx.api.storyVectorIndex({ rebuild: true });
      ctx.notify('向量索引已重建');
      refresh();
    });
  });
  view.on('input', '[data-field="vector-query"]', el => { vectorQuery = el.value; });
  view.on('click', '[data-action="vector-search"]', async el => {
    await view.busy(el, async () => {
      const res = await ctx.api.storyVectorSearch(vectorQuery);
      vectorSearchHits = res?.hits || [];
      render();
    });
  });
  view.on('click', '[data-action="vector-clear-search"]', () => { vectorSearchHits = null; render(); });
  view.on('click', '[data-action="open-hit"]', el => {
    const list = vectorSearchHits !== null ? vectorSearchHits : (snap?.vector?.lastRecallHits || []);
    const hit = list[Number(el.dataset.index)];
    if (!hit) return;
    openSheet(hit.title || `樓層 #${hit.messageId}`, `<div class="story-sheet-stack">
      <div class="story-card-meta">
        <span class="story-pill accent">相關度 ${Number(hit.score || 0).toFixed(3)}</span>
        ${hit.decisionReason ? `<span>${esc(hit.decisionReason)}</span>` : ''}
      </div>
      <pre class="story-code-box">${esc(hit.text || hit.preview || '')}</pre>
    </div>`, [
      { label: '複製片段', style: 'primary', onClick: async () => { await copyText(ctx.win, hit.text || hit.preview || ''); ctx.notify('已複製'); } },
      { label: '關閉', style: 'secondary', onClick: sheet => sheet.close() },
    ]);
  });

  refresh();
  return view;
}
