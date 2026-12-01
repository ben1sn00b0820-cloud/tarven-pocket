import {resolveSummaryGraph, summarySourceFloors} from '../memory/summary-provenance.js';
export function createArchiveController({
    query,
    getChat,
    getContext,
    scanBakemonoBlocks,
    ensureState,
    blockTypes,
    getFiniteMessageIds,
    unique,
    renderWorkbenchScope,
    workbenchRenderScopes,
    toastr,
    confirmDanger,
    hideChatMessageRange,
    saveChatConditional,
    saveState,
    defaultState,
    memoryStrategies,
    confirm,
    logError,
    // What this round sends of the chat (send-trim): the line under its switches.
    getSendTrimSummary = () => ({ text: '' }),
    getSkippedFloorIds = () => new Set(),
} = {}) {
    let autoHideRecentTimer = null;

    async function hideCoveredMessages(options = {}) {
        scanBakemonoBlocks({ persist: false });
        const state = ensureState();
        const graph = resolveSummaryGraph(state);
        const covered = graph.coveredStoryHashes;
        const summaryMessageIds = unique(state.blocks
            .filter(block => block.type === blockTypes.STORY && covered.has(block.hash))
            .flatMap(block => summarySourceFloors(state, block, graph)));
        const preserveRecent = Math.max(0, Number(options.preserveRecent || 0));
        const maxHideId = (getChat()?.length || 0) - preserveRecent - 1;
        const messageIds = collectHideMessageIds(summaryMessageIds)
            .filter(messageId => preserveRecent <= 0 || messageId <= maxHideId);
    
        if (!messageIds.length) {
            if (!options.silent) {
                renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, '沒有可隱藏的已總結樓層。');
                toastr.info('沒有可隱藏的已總結樓層。');
            }
            return;
        }
    
        if (options.confirm !== false) {
            const confirmed = await confirmDanger(
                `隱藏 ${messageIds.length} 個已總結樓層？`,
                [
                    '這些樓層不會被刪除，可以用“恢復外掛隱藏樓層”找回。',
                    '如果階段總結不完整，隱藏後可能影響後續上下文。',
                    preserveRecent ? `本次會保留最近 ${preserveRecent} 樓不隱藏。` : '',
                ],
            );
            if (!confirmed) {
                renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, '已取消隱藏樓層。');
                return;
            }
        }
    
        for (const messageId of messageIds) {
            await hideChatMessageRange(messageId, messageId, false);
        }
    
        state.hiddenMessageIds = unique([...state.hiddenMessageIds, ...messageIds]);
        await saveChatConditional();
        saveState();
        scanBakemonoBlocks({ persist: false });
        if (!options.silent) {
            renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, `已隱藏 ${messageIds.length} 個已總結樓層。`);
            toastr.success(`已隱藏 ${messageIds.length} 個樓層。`);
        }
        return messageIds;
    }
    
    function collectHideMessageIds(summaryMessageIds) {
        const ids = new Set();
        for (const messageId of summaryMessageIds) {
            if (!getChat()[messageId]) {
                continue;
            }
    
            ids.add(messageId);
            const pairedUserId = findPairedUserMessageId(messageId);
            if (pairedUserId !== null) {
                ids.add(pairedUserId);
            }
        }
    
        return [...ids].sort((a, b) => a - b);
    }
    
    function findPairedUserMessageId(messageId) {
        for (let index = messageId - 1; index >= 0; index--) {
            const message = getChat()[index];
            if (!message) {
                continue;
            }
            if (message.is_user) {
                return index;
            }
            if (!message.is_system) {
                return null;
            }
        }
        return null;
    }
    
    async function restoreHiddenMessages() {
        const state = ensureState();
        const messageIds = unique(state.hiddenMessageIds).filter(messageId => getChat()[messageId]);
    
        if (!messageIds.length) {
            state.hiddenMessageIds = [];
            saveState();
            renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, '沒有可恢復的隱藏樓層。');
            toastr.info('沒有可恢復的隱藏樓層。');
            return;
        }
    
        const confirmed = await confirmDanger(
            `恢復 ${messageIds.length} 個外掛隱藏樓層？`,
            ['恢復後這些樓層會重新進入聊天上下文，可能增加 token。'],
        );
        if (!confirmed) {
            renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, '已取消恢復隱藏樓層。');
            return;
        }
    
        for (const messageId of messageIds) {
            await hideChatMessageRange(messageId, messageId, true);
        }
    
        state.hiddenMessageIds = [];
        await saveChatConditional();
        saveState();
        scanBakemonoBlocks({ persist: false });
        renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, `已恢復 ${messageIds.length} 個樓層。`);
        toastr.success(`已恢復 ${messageIds.length} 個樓層。`);
    }
    
    function getActualHiddenMessageIds() {
        const sourceChat = getContext()?.chat || getChat() || [];
        return sourceChat
            .map((message, index) => ({ message, index }))
            .filter(({ message }) => message?.is_system)
            .map(({ index }) => index);
    }
    
    function parseMessageRangeInput(value) {
        const maxId = Math.max(0, (getChat()?.length || 1) - 1);
        const ids = new Set();
        const invalid = [];
        for (const rawPart of String(value || '').split(/[,，\s]+/).map(item => item.trim()).filter(Boolean)) {
            const match = rawPart.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
            if (!match) {
                invalid.push(rawPart);
                continue;
            }
            let start = Number(match[1]);
            let end = Number(match[2] || match[1]);
            if (start > end) {
                [start, end] = [end, start];
            }
            start = Math.max(0, start);
            end = Math.min(maxId, end);
            for (let id = start; id <= end; id++) {
                if (getChat()[id]) {
                    ids.add(id);
                }
            }
        }
        return { ids: [...ids].sort((a, b) => a - b), invalid };
    }
    
    function getSummaryCoveredMessageIds() {
        const state = ensureState();
        const ids = new Set();
        for (const summary of [...state.storySummaries, ...state.stageSummaries, ...state.epicSummaries]) {
            for (const id of getFiniteMessageIds(summary.sourceMessageIds || [])) {
                ids.add(id);
            }
        }
        for (const stage of state.stageSummaries) {
            for (const hash of stage.sourceHashes || []) {
                const story = state.storySummaries.find(item => item.hash === hash);
                for (const id of getFiniteMessageIds(story?.sourceMessageIds || [])) {
                    ids.add(id);
                }
            }
        }
        for (const epic of state.epicSummaries) {
            for (const hash of [...(epic.sourceStageHashes || []), ...(epic.sourceHashes || [])]) {
                const stage = state.stageSummaries.find(item => item.hash === hash);
                const story = state.storySummaries.find(item => item.hash === hash);
                for (const id of getFiniteMessageIds([...(stage?.sourceMessageIds || []), ...(story?.sourceMessageIds || [])])) {
                    ids.add(id);
                }
            }
        }
        return ids;
    }
    
    function getRangePreviewText(ids, invalid = []) {
        if (!ids.length) {
            return invalid.length ? `沒有有效樓層。無法識別：${invalid.join(', ')}` : '沒有有效樓層。';
        }
        const hidden = ids.filter(id => getChat()[id]?.is_system).length;
        const coveredIds = getSummaryCoveredMessageIds();
        const covered = ids.filter(id => coveredIds.has(id)).length;
        const parts = [
            `範圍內 ${ids.length} 樓`,
            `已隱藏 ${hidden} 樓`,
            `已有摘要覆蓋 ${covered} 樓`,
            `未覆蓋 ${ids.length - covered} 樓`,
        ];
        if (invalid.length) {
            parts.push(`無法識別：${invalid.join(', ')}`);
        }
        return parts.join(' · ');
    }
    
    function previewMessageRange() {
        const { ids, invalid } = parseMessageRangeInput(query('#bakemono-memory-range-input').val());
        const text = getRangePreviewText(ids, invalid);
        query('#bakemono-memory-range-preview').text(text);
        renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, text);
    }
    
    function getVisibleMessageIds() {
        return (getChat() || [])
            .map((message, index) => ({ message, index }))
            .filter(({ message }) => message && !message.is_system)
            .map(({ index }) => index);
    }
    
    function getHideBeforeRecentIds(preserveRecent = 2) {
        const keep = Math.max(0, Number(preserveRecent || 0));
        const visibleIds = getVisibleMessageIds();
        if (!visibleIds.length) {
            return [];
        }
        const cutoffPosition = Math.max(0, visibleIds.length - keep);
        return visibleIds.slice(0, cutoffPosition);
    }
    
    function getAutoHideRecentPlan(preserveRecent = defaultState.autoHideRecent.preserveRecent, state = ensureState()) {
        const keep = Math.max(0, Number(preserveRecent || 0));
        const managedSet = new Set(getFiniteMessageIds(state.autoHideRecent?.managedMessageIds || []));
        const sourceChat = getContext()?.chat || getChat() || [];
        const sourceIds = sourceChat
            .map((message, index) => ({ message, index }))
            .filter(({ message, index }) => message?.mes && (!message.is_system || managedSet.has(index)))
            .map(({ index }) => index);
        const keepIds = keep > 0 ? sourceIds.slice(-keep) : [];
        const keepSet = new Set(keepIds);
        const hideIds = sourceIds.filter(id => !keepSet.has(id) && !sourceChat?.[id]?.is_system);
        const restoreIds = keepIds.filter(id => managedSet.has(id) && sourceChat?.[id]?.is_system);
        return { sourceIds, keepIds, hideIds, restoreIds };
    }
    
    function getAutoHideRecentPreviewText(preserveRecent = defaultState.autoHideRecent.preserveRecent, state = ensureState()) {
        const { sourceIds, keepIds, hideIds, restoreIds } = getAutoHideRecentPlan(preserveRecent, state);
        const keepText = keepIds.length ? `${keepIds[0]}-${keepIds.at(-1)}` : '無';
        return `當前可收納正文 ${sourceIds.length} 樓；將保留最近 ${preserveRecent} 樓（${keepText}），隱藏 ${hideIds.length} 樓，恢復 ${restoreIds.length} 樓。`;
    }
    
    function readAutoHideRecentFieldsFromUi(state = ensureState()) {
        if (!query('#bakemono-memory-preserve-recent-input').length) {
            return state;
        }
        state.autoHideRecent.enabled = query('#bakemono-memory-auto-hide-enabled').prop('checked');
        const preserveValue = query('#bakemono-memory-preserve-recent-input').val();
        state.autoHideRecent.preserveRecent = Math.max(0, Number(preserveValue === '' ? defaultState.autoHideRecent.preserveRecent : preserveValue));
        return state;
    }
    
    // 傳送時精簡: the switches save at once, like the rest of this page.
    function readSendTrimFieldsFromUi(state = ensureState()) {
        if (!query('#bakemono-memory-send-trim-skip').length) return state;
        const keep = Math.round(Number(query('#bakemono-memory-send-trim-keep').val()));
        state.sendTrim = { ...state.sendTrim, skipCovered: !!query('#bakemono-memory-send-trim-skip').prop('checked'), stripBlocks: !!query('#bakemono-memory-send-trim-strip').prop('checked'),
            keepRecent: Math.max(2, Math.min(200, keep || defaultState.sendTrim?.keepRecent || 10)) };
        return state;
    }

    function renderSendTrimPanel(state = ensureState()) {
        const own = state.sendTrim || {};
        query('#bakemono-memory-send-trim-skip').prop('checked', own.skipCovered === true);
        query('#bakemono-memory-send-trim-strip').prop('checked', own.stripBlocks === true);
        query('#bakemono-memory-send-trim-keep').val(own.keepRecent ?? defaultState.sendTrim?.keepRecent ?? 10);
        query('#bakemono-memory-send-trim-status').text(getSendTrimSummary(null, state)?.text || '還沒有可以精簡的樓層。');
    }

    function renderAutoHideRecentPanel(state = ensureState()) {
        renderSendTrimPanel(state);
        query('#bakemono-memory-auto-hide-enabled').prop('checked', !!state.autoHideRecent.enabled);
        query('#bakemono-memory-preserve-recent-input').val(state.autoHideRecent.preserveRecent ?? defaultState.autoHideRecent.preserveRecent);
        query('#bakemono-memory-auto-hide-options').prop('hidden', !state.autoHideRecent.enabled);
        // A floor counts as hidden when the host marks it or the plugin recorded hiding it.
        const recorded = new Set(getFiniteMessageIds([...(state.hiddenMessageIds || []), ...(state.customHiddenMessageIds || []), ...(state.autoHideRecent.managedMessageIds || [])]));
        // A floor 傳送時精簡 leaves out is in the chat but not in what the model is sent.
        const skipped = getSkippedFloorIds(state) || new Set();
        const chat = (getContext()?.chat || getChat() || [])
            .map((message, id) => message && String(message.mes || '').trim() ? { hidden: !!message.is_system || recorded.has(id), skipped: skipped.has(id) } : null)
            .filter(Boolean);
        const hiddenCount = chat.filter(message => message.hidden).length;
        query('#bakemono-memory-archive-title').text(state.autoHideRecent.enabled
            ? `只留最近 ${state.autoHideRecent.preserveRecent} 樓，已隱藏 ${hiddenCount} 樓`
            : hiddenCount ? `已隱藏 ${hiddenCount} 樓` : '沒有隱藏樓層');
        // Consecutive floors merge into one run, so a long chat is a few segments, not hundreds of cells.
        const runs = [];
        for (const message of chat) {
            const kind = message.hidden ? 'is-hidden' : message.skipped ? 'is-skipped' : 'is-visible';
            if (runs.at(-1)?.kind === kind) runs.at(-1).count++;
            else runs.push({ kind, count: 1 });
        }
        query('#bakemono-memory-archive-reel').html(runs.map(run => `<i class="${run.kind}" style="flex-grow:${run.count}"></i>`).join(''));
        query('#bakemono-memory-archive-legend-skipped').prop('hidden', !chat.some(message => message.skipped && !message.hidden));
        const managedCount = getFiniteMessageIds(state.autoHideRecent.managedMessageIds || []).length;
        query('#bakemono-memory-auto-hide-status').text(state.autoHideRecent.lastRunAt
            ? `自動收納管著 ${managedCount} 樓 · 上次整理 ${new Date(state.autoHideRecent.lastRunAt).toLocaleString()}` : '');
    }
    
    function previewPreserveRecentMessages() {
        const preserve = Math.max(0, Number(query('#bakemono-memory-preserve-recent-input').val() || 0));
        const previewText = getAutoHideRecentPreviewText(preserve);
        query('#bakemono-memory-range-preview').text(previewText);
        renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, previewText);
    }
    
    async function applyAutoHideRecentBalance({ silent = false, confirm = false } = {}) {
        const state = ensureState();
        const preserve = Math.max(0, Number(state.autoHideRecent?.preserveRecent ?? defaultState.autoHideRecent.preserveRecent));
        const { hideIds, restoreIds } = getAutoHideRecentPlan(preserve, state);
        if (!hideIds.length && !restoreIds.length) {
            const text = getAutoHideRecentPreviewText(preserve, state);
            query('#bakemono-memory-range-preview').text(text);
            if (!silent) {
                renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, text);
                toastr.info(text);
            } else {
                renderAutoHideRecentPanel(state);
            }
            return;
        }
        if (confirm) {
            const confirmed = await confirm([
                `自動收納將保留最近 ${preserve} 樓正文。`,
                `本次會隱藏 ${hideIds.length} 樓，恢復 ${restoreIds.length} 樓。`,
                '',
                '確認繼續嗎？',
            ].join('\n'));
            if (!confirmed) {
                return;
            }
        }
        for (const id of restoreIds) {
            await hideChatMessageRange(id, id, true);
        }
        for (const id of hideIds) {
            await hideChatMessageRange(id, id, false);
        }
        state.hiddenMessageIds = unique([
            ...state.hiddenMessageIds.filter(id => !restoreIds.includes(id)),
            ...hideIds,
        ]);
        const sourceChat = getContext()?.chat || getChat() || [];
        const currentManaged = getFiniteMessageIds(state.autoHideRecent.managedMessageIds || [])
            .filter(id => sourceChat?.[id]?.mes && !restoreIds.includes(id));
        state.autoHideRecent.managedMessageIds = unique([...currentManaged, ...hideIds]);
        state.autoHideRecent.lastRunAt = new Date().toISOString();
        await saveChatConditional();
        saveState();
        scanBakemonoBlocks({ persist: false });
        const text = `自動收納已整理：隱藏 ${hideIds.length} 樓，恢復 ${restoreIds.length} 樓，保留最近 ${preserve} 樓正文。`;
        query('#bakemono-memory-range-preview').text(text);
        if (!silent) {
            renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, text);
            toastr.success(text);
        } else {
            renderAutoHideRecentPanel(state);
        }
    }
    
    async function hideBeforeRecentMessages({ silent = false, fromAuto = false } = {}) {
        const state = ensureState();
        if (!fromAuto) {
            readAutoHideRecentFieldsFromUi(state);
        }
        if (fromAuto) {
            await applyAutoHideRecentBalance({ silent });
            return;
        }
        const fallbackPreserve = query('#bakemono-memory-preserve-recent-input').val();
        const preserve = Math.max(0, Number(state.autoHideRecent?.preserveRecent ?? fallbackPreserve ?? 0));
        const ids = getHideBeforeRecentIds(preserve);
        if (!ids.length) {
            const text = `無需隱藏：當前可見正文不超過 ${preserve} 樓。`;
            query('#bakemono-memory-range-preview').text(text);
            if (!silent) {
                toastr.info(text);
                renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, text);
            }
            return;
        }
        const coveredIds = getSummaryCoveredMessageIds();
        const uncovered = ids.filter(id => !coveredIds.has(id));
        const confirmed = fromAuto || await confirm([
            `只保留最近 ${preserve} 樓正文？`,
            `將隱藏更早的 ${ids.length} 樓，範圍約 ${ids[0]}-${ids.at(-1)}。`,
            uncovered.length ? `其中 ${uncovered.length} 樓沒有已儲存摘要覆蓋，可能導致模型遺忘。` : '這些樓層已有摘要覆蓋。',
            '',
            '確認繼續嗎？',
        ].join('\n'));
        if (!confirmed) {
            return;
        }
        for (const id of ids) {
            await hideChatMessageRange(id, id, false);
        }
        state.hiddenMessageIds = unique([...state.hiddenMessageIds, ...ids]);
        if (fromAuto) {
            state.autoHideRecent.managedMessageIds = unique([...(state.autoHideRecent.managedMessageIds || []), ...ids]);
            state.autoHideRecent.lastRunAt = new Date().toISOString();
        } else {
            state.customHiddenMessageIds = unique([...state.customHiddenMessageIds, ...ids]);
        }
        await saveChatConditional();
        saveState();
        scanBakemonoBlocks({ persist: false });
        const text = `已隱藏 ${ids.length} 樓，只保留最近 ${preserve} 樓正文。`;
        query('#bakemono-memory-range-preview').text(text);
        if (!silent) {
            renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, text);
            toastr.success(text);
        } else {
            renderAutoHideRecentPanel(state);
        }
    }
    
    async function applyAutoHideRecentSettings() {
        const state = ensureState();
        readAutoHideRecentFieldsFromUi(state);
        saveState();
        if (!state.autoHideRecent.enabled) {
            renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, '自動收納已關閉。');
            toastr.info('自動收納已關閉。');
            return;
        }
        await hideBeforeRecentMessages({ fromAuto: true });
    }
    
    function scheduleAutoHideRecent(reason = 'auto') {
        const state = ensureState();
        if (!state.autoHideRecent?.enabled) {
            return;
        }
        clearTimeout(autoHideRecentTimer);
        autoHideRecentTimer = setTimeout(async () => {
            try {
                await hideBeforeRecentMessages({ silent: true, fromAuto: true, reason });
            } catch (error) {
                console.warn('[BakemonoMemory] auto hide recent failed', error);
                toastr.warning(`自動收納失敗：${error?.message || error}`);
            }
        }, 900);
    }
    
    async function restoreAutoHiddenMessages() {
        const state = ensureState();
        const ids = getFiniteMessageIds(state.autoHideRecent?.managedMessageIds || []);
        if (!ids.length) {
            toastr.info('沒有由自動收納隱藏的樓層。');
            return;
        }
        const confirmed = await confirm([
            `恢復自動收納隱藏的 ${ids.length} 樓？`,
            `範圍約 ${ids[0]}-${ids.at(-1)}。`,
            '',
            '確認繼續嗎？',
        ].join('\n'));
        if (!confirmed) {
            return;
        }
        for (const id of ids) {
            await hideChatMessageRange(id, id, true);
        }
        state.hiddenMessageIds = state.hiddenMessageIds.filter(id => !ids.includes(id));
        state.autoHideRecent.enabled = false;
        state.autoHideRecent.managedMessageIds = [];
        state.autoHideRecent.lastRunAt = null;
        await saveChatConditional();
        saveState();
        scanBakemonoBlocks({ persist: false });
        const text = `已恢復自動收納隱藏的 ${ids.length} 樓。`;
        query('#bakemono-memory-range-preview').text(text);
        renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, text);
        toastr.success(text);
    }
    
    async function setMessageRangeHidden(unhide = false) {
        const state = ensureState();
        const { ids, invalid } = parseMessageRangeInput(query('#bakemono-memory-range-input').val());
        if (!ids.length) {
            const text = getRangePreviewText(ids, invalid);
            query('#bakemono-memory-range-preview').text(text);
            toastr.warning(text);
            return;
        }
    
        const coveredIds = getSummaryCoveredMessageIds();
        const uncovered = ids.filter(id => !coveredIds.has(id));
        const strategyHint = state.memoryStrategy === memoryStrategies.GENERIC
            ? '通用模式：普通補課摘要可以臨時承擔記憶，但仍建議之後生成階段總結壓縮 token。'
            : '摘要塊手賬模式：普通摘要通常不注入，建議只隱藏已經被階段總結覆蓋的樓層。';
        const warning = uncovered.length
            ? `其中 ${uncovered.length} 樓沒有任何已儲存摘要覆蓋，隱藏後可能導致模型遺忘。`
            : '這些樓層已有摘要覆蓋。';
        const confirmed = await confirm([
            `${unhide ? '恢復' : '隱藏'} ${ids.length} 個樓層？`,
            getRangePreviewText(ids, invalid),
            warning,
            strategyHint,
            '',
            '確認繼續嗎？',
        ].join('\n'));
        if (!confirmed) {
            return;
        }
    
        for (const id of ids) {
            await hideChatMessageRange(id, id, unhide);
        }
        if (unhide) {
            state.hiddenMessageIds = state.hiddenMessageIds.filter(id => !ids.includes(id));
            state.customHiddenMessageIds = state.customHiddenMessageIds.filter(id => !ids.includes(id));
        } else {
            state.hiddenMessageIds = unique([...state.hiddenMessageIds, ...ids]);
            state.customHiddenMessageIds = unique([...state.customHiddenMessageIds, ...ids]);
        }
        await saveChatConditional();
        saveState();
        scanBakemonoBlocks({ persist: false });
        const text = `${unhide ? '已恢復' : '已隱藏'} ${ids.length} 個樓層。`;
        query('#bakemono-memory-range-preview').text(text);
        renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, text);
        toastr.success(text);
    }

    function bindEvents(rootSelector = '#bakemono-workbench-root') {
        const root = query(rootSelector);
        root.off('change.bakemonoSendTrim').on('change.bakemonoSendTrim', '#bakemono-memory-send-trim-skip, #bakemono-memory-send-trim-strip, #bakemono-memory-send-trim-keep', () => {
            const state = ensureState();
            readSendTrimFieldsFromUi(state);
            saveState();
            renderSendTrimPanel(state);
        });
        root.off('change.bakemonoAutoArchiveToggle').on('change.bakemonoAutoArchiveToggle', '#bakemono-memory-auto-hide-enabled', async () => {
            try {
                await applyAutoHideRecentSettings();
            } catch (error) {
                logError('[BakemonoMemory] auto archive toggle failed', error);
                toastr.error(error?.message || String(error), '劇情剪輯臺');
            }
        });
        root.off('change.bakemonoAutoArchiveCount').on('change.bakemonoAutoArchiveCount', '#bakemono-memory-preserve-recent-input', async () => {
            const state = ensureState();
            readAutoHideRecentFieldsFromUi(state);
            saveState();
            if (!state.autoHideRecent.enabled) {
                renderAutoHideRecentPanel(state);
                return;
            }
            try {
                await applyAutoHideRecentBalance({ silent: false });
            } catch (error) {
                logError('[BakemonoMemory] auto archive count failed', error);
                toastr.error(error?.message || String(error), '劇情剪輯臺');
            }
        });
    }

    return {
        bindEvents,
        applyAutoHideRecentBalance,
        applyAutoHideRecentSettings,
        getActualHiddenMessageIds,
        getAutoHideRecentPlan,
        getAutoHideRecentPreviewText,
        getSummaryCoveredMessageIds,
        hideBeforeRecentMessages,
        hideCoveredMessages,
        parseMessageRangeInput,
        previewMessageRange,
        previewPreserveRecentMessages,
        readAutoHideRecentFieldsFromUi,
        readSendTrimFieldsFromUi,
        renderAutoHideRecentPanel,
        renderSendTrimPanel,
        restoreAutoHiddenMessages,
        restoreHiddenMessages,
        scheduleAutoHideRecent,
        setMessageRangeHidden,
    };
}
