export function createSummaryTaskQueue({
    getState: ensureState,
    getHash,
    getKindLabel,
    saveState,
    renderWorkbenchScope,
    renderTaskQueueProgress,
    workbenchRenderScopes,
    getIsBusy,
    setBusy,
    toastr,
    callGenerationModel,
    parseMissingSummaryBatchResult,
    normalizeGeneratedBakemono,
    createMissingSummaryDraftFromBatchItem,
    createDraft,
    commitDraft,
    blockTypes,
    defaultAutomation,
    hideCoveredMessages,
    recordAutoSummaryTransaction,
    switchWorkbenchTab,
    confirmDanger,
    historyState,
    getTaskSourceSignature = () => '',
    summarySources,
    rebuildMissingTask,
    // Task kinds whose result is not a summary draft (整理事實): the handler consumes the raw reply.
    resultHandlers = {},
    // A failure as the user reads it (summary/request-overflow.js says what to change when the request was too long).
    explainFailure = error => error?.message || String(error),
} = {}) {
    let isQueueRunning = false;
    let runVersion = 0;
    let activeController = null;
    let activeState = null;
    const retrying = new Set();
    const cancelledQueueTaskIds = new Set();
    let savePending = false;
    function saveSoon() {
        if (savePending) return;
        savePending = true;
        queueMicrotask(() => { savePending = false; saveState(); });
    }

    function enqueueSummaryTask({ kind, prompt, systemPrompt, sourceHashes = [], sourceStageHashes = [], sourceMessageIds = [], trigger = 'manual', label = '', metadata = {}, autoStart = true, silent = false }) {
        const state = ensureState();
        const task = {
            id: `task-${getHash(`${kind}|${Date.now()}|${prompt}`)}`,
            kind,
            label: label || getKindLabel(kind),
            prompt,
            systemPrompt,
            sourceHashes,
            sourceStageHashes,
            sourceMessageIds,
            trigger,
            metadata,
            status: 'queued',
            error: '',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        };
        task.metadata = { ...metadata, sourceFingerprint: getTaskSourceSignature(task) };
        state.taskQueue.push(task);
        // Batches queue several tasks in one go; one save after the loop is enough.
        if (silent && !autoStart) saveSoon();
        else saveState();
        if (!silent) {
            renderWorkbenchScope(workbenchRenderScopes.DRAFTS, '任務已加入佇列。');
        }
        if (autoStart) {
            processTaskQueue();
        }
        return task;
    }
    
    async function processTaskQueue() {
        const state = ensureState();
        if (state.taskQueuePaused || isQueueRunning || getIsBusy?.() || !state.taskQueue.some(task => task.status === 'queued')) {
            return;
        }
    
        isQueueRunning = true;
        activeState = state;
        const run = ++runVersion;
        const isCurrentRun = () => run === runVersion && ensureState() === state;
        setBusy(true);
        const toast = toastr.info('正在處理總結任務佇列...', '劇情剪輯臺', { timeOut: 0, extendedTimeOut: 0 });
        let createdDrafts = 0;
        let autoCommitted = 0;
        let handled = 0;
        try {
            while (true) {
                if (!isCurrentRun()) return;
                if (state.taskQueuePaused) break;
                const task = state.taskQueue.find(item => item.status === 'queued');
                if (!task) {
                    break;
                }
    
                task.status = 'running';
                task.metadata ||= {};
                task.updatedAt = new Date().toISOString();
                saveState();
                renderTaskQueueProgress(`正在處理任務：${task.label}`);
    
                try {
                    const saved = [...(state.storySummaries || []), ...(state.stageSummaries || []), ...(state.epicSummaries || [])]
                        .find(summary => summary.metadata?.queueTaskId === task.id);
                    if (saved) {
                        task.status = 'done';
                        task.error = '';
                        saveState();
                        continue;
                    }
                    const inputSnapshot = task.metadata?.inputSnapshot;
                    // An automatic task whose source moved on (a reroll, an edit) is dropped without a draft and
                    // without pausing the queue: the next automatic run picks the material again from the chat.
                    // 整理事實 started by count or by idle time is automatic in the same sense; a manual one waits.
                    const automatic = task.trigger === 'auto' || /^facts_(auto|idle|deep)$/.test(String(task.trigger || ''));
                    const sourceMoved = message => {
                        if (!automatic) { state.taskQueuePaused=true; return new Error(message); }
                        return new Error(resultHandlers[task.kind]
                            ? '材料摘要在整理期間有變化（被改過或刪除），這次結果沒有儲存；之後會按新內容重新整理。'
                            : '來源樓層在總結期間有變化（例如重 roll），這次結果沒有儲存；之後的自動總結會按新內容重新整理。');
                    };
                    try { if(inputSnapshot)summarySources?.validate(inputSnapshot,state); }
                    catch(error) { throw sourceMoved(error.message); }
                    const sourceSignature = getTaskSourceSignature(task);
                    if (!inputSnapshot && task.metadata?.sourceFingerprint && task.metadata.sourceFingerprint !== sourceSignature) {
                        throw sourceMoved('任務排隊後來源正文已變化，請重新選擇材料生成，不要重試舊提示詞。');
                    }
                    const existingDraft = (state.drafts || []).find(draft => draft.metadata?.queueTaskId === task.id);
                    activeController = new AbortController();
                    const controller = activeController;
                    const rawResult = existingDraft ? existingDraft.content : await callGenerationModel({
                        requestKind: task.kind,
                        prompt: task.prompt,
                        systemPrompt: task.systemPrompt,
                        signal: controller.signal,
                        onUsage: usage => { task.metadata = { ...(task.metadata || {}), usage }; },
                    });
                    if (!isCurrentRun()) {
                        cancelledQueueTaskIds.delete(task.id);
                        task.status = 'failed';
                        task.error = '聊天或佇列已切換，本次返回未寫入；請回原聊天檢查後重試。';
                        return;
                    }
                    if (controller.signal.aborted) throw new Error('當前任務已停止，返回內容未寫入；可以稍後重試。');
                    let inputError = '';
                    try { if(inputSnapshot)summarySources?.validate(inputSnapshot,state); }
                    catch(error) { inputError = error.message; }
                    if (!inputSnapshot && sourceSignature !== getTaskSourceSignature(task)) {
                        throw sourceMoved('生成期間來源正文或回覆版本已變化，本次返回未寫入，請重新選擇材料生成。');
                    }
                    if (cancelledQueueTaskIds.has(task.id)) {
                        cancelledQueueTaskIds.delete(task.id);
                        task.status = 'cancelled';
                        task.error = '任務已被手動解除。';
                        task.updatedAt = new Date().toISOString();
                        saveState();
                        renderTaskQueueProgress();
                        continue;
                    }
                    if (automatic && inputError) throw sourceMoved(inputError);
                    if (resultHandlers[task.kind]) {
                        await resultHandlers[task.kind](rawResult, task);
                        if (!isCurrentRun()) return;
                        handled += 1;
                        task.status = 'done';
                        task.error = '';
                        task.updatedAt = new Date().toISOString();
                        saveState();
                        renderTaskQueueProgress(`已處理任務：${task.label}`);
                        continue;
                    }
                    if (task.trigger === 'missing_summary_batch') {
                        const items = parseMissingSummaryBatchResult(rawResult, task, normalizeGeneratedBakemono);
                        if (!items.length) {
                            throw new Error('這一批沒有解析出任何樓層摘要。請檢查模型是否按“===樓層#數字===”分隔輸出。');
                        }
                        const createdMessageIds = new Set(task.metadata?.completedMessageIds || []);
                        for (const item of items) {
                            if (createdMessageIds.has(Number(item.target.messageId))) continue;
                            createMissingSummaryDraftFromBatchItem(item, task);
                            createdMessageIds.add(Number(item.target.messageId));
                            task.metadata.completedMessageIds = [...createdMessageIds];
                        }
                        task.metadata.completedMessageIds = [...createdMessageIds];
                        createdDrafts += items.length;
                        const expectedCount = Array.isArray(task.metadata?.missingTargets) ? task.metadata.missingTargets.length : 0;
                        let partial = false;
                        if (expectedCount) {
                            const expectedIds = task.metadata.missingTargets.map(target => Number(target.messageId));
                            const missed = expectedIds.filter(id => !createdMessageIds.has(id));
                            partial = missed.length > 0;
                            task.error = partial ? `部分完成：缺少 ${missed.map(id => `#${id}`).join(', ')}；重試只補這些樓層。` : '';
                        } else {
                            task.error = '';
                        }
                        task.status = partial ? 'partial' : 'done';
                        task.updatedAt = new Date().toISOString();
                        saveState();
                        renderTaskQueueProgress(`已處理任務：${task.label}`);
                        continue;
                    }
    
                    const result = normalizeGeneratedBakemono(rawResult);
                    const draft = existingDraft || createDraft({
                        kind: task.kind,
                        content: result,
                        sourceHashes: task.sourceHashes || [],
                        sourceStageHashes: task.sourceStageHashes || [],
                        sourceMessageIds: task.sourceMessageIds || [],
                        prompt: task.prompt,
                        trigger: task.trigger || 'manual',
                        metadata: { ...task.metadata, queueTaskId: task.id },
                    });
                    if (inputError) {
                        state.taskQueuePaused=true;
                        if(!existingDraft)createdDrafts+=1;
                        draft.metadata.inputError = inputError;
                        saveState();
                        throw new Error(`${inputError}；生成結果已保留為草稿，請從失效的下層材料重建。`);
                    }
                    saveState();
                    if (task.trigger === 'auto' && state.automation.mode === 'commit_hide' && task.kind === blockTypes.STAGE) {
                        const summary = await commitDraft(draft.id, draft.content, { silent: true });
                        if (!isCurrentRun()) return;
                        if (!summary) throw new Error('草稿尚未儲存，已停止覆蓋和自動隱藏；請檢查來源狀態。');
                        autoCommitted += 1;
                        const preserveRecent = Math.max(0, Number(state.automation.autoHidePreserveRecent ?? defaultAutomation.autoHidePreserveRecent));
                        task.metadata = {
                            ...(task.metadata || {}),
                            autoCommitted: true,
                            autoHiddenPreserveRecent: preserveRecent,
                        };
                        const hiddenBefore = new Set(state.hiddenMessageIds || []);
                        const hiddenIds = await hideCoveredMessages({ confirm: false, preserveRecent, silent: true }) || [];
                        if (!isCurrentRun()) return;
                        const newlyHiddenIds = hiddenIds.filter(id => !hiddenBefore.has(id));
                        recordAutoSummaryTransaction({
                            task,
                            summary,
                            hiddenMessageIds: newlyHiddenIds,
                            preserveRecent,
                        });
                        toastr.info(`自動階段總結已儲存進長期記憶，並已隱藏被覆蓋樓層（保留最近 ${preserveRecent} 樓）。`, '劇情剪輯臺');
                    } else {
                        createdDrafts += 1;
                    }
                    task.status = 'done';
                    task.error = '';
                    task.updatedAt = new Date().toISOString();
                    if (task.trigger === 'auto') {
                        state.automation.lastAutoAt = new Date().toISOString();
                    }
                } catch (error) {
                    if (!isCurrentRun()) return;
                    task.status = 'failed';
                    task.error = explainFailure(error, task);
                    task.errorCode = error?.code || '';
                    task.updatedAt = new Date().toISOString();
                    toastr.error(task.error, '任務失敗');
                }
                saveState();
                renderTaskQueueProgress();
            }
            if (createdDrafts) {
                switchWorkbenchTab('drafts');
            }
            const message = state.taskQueuePaused
                ? createdDrafts ? '佇列已暫停，已生成的草稿保留；請先核對任務來源狀態。' : '佇列已暫停，本次沒有生成草稿，請檢視任務進度與失敗原因。'
                : autoCommitted && !createdDrafts
                ? `任務佇列處理完成，已自動儲存 ${autoCommitted} 個階段總結並收納舊樓層。`
                : autoCommitted
                    ? `任務佇列處理完成，已自動儲存 ${autoCommitted} 個階段總結，另有 ${createdDrafts} 個草稿待確認。`
                    : createdDrafts ? '任務佇列處理完成，生成結果已進入草稿箱。'
                    : handled ? '任務佇列處理完成。' : '本次沒有生成草稿，請檢視任務中的失敗原因。';
            renderWorkbenchScope(workbenchRenderScopes.DRAFTS, message);
        } finally {
            toastr.clear(toast);
            if (run === runVersion) {
                isQueueRunning = false;
                activeController = null;
                activeState = null;
                setBusy(false);
                renderTaskQueueProgress();
            }
        }
    }
    
    async function retryQueueTask(taskId) {
        const state = ensureState();
        const task = state.taskQueue.find(item => item.id === taskId);
        if (!task || isQueueRunning || getIsBusy?.() || retrying.has(taskId) || !['failed', 'partial'].includes(task.status)) {
            return;
        }
        retrying.add(taskId);
        try {
        if (task.trigger === 'missing_summary_batch') {
            task.metadata ||= {};
            task.metadata.completedMessageIds = [...new Set([
                ...(task.metadata.completedMessageIds || []),
                ...(state.drafts || []).filter(draft => draft.metadata?.missingBatchTaskId === task.id)
                    .map(draft => Number(draft.metadata.targetMessageId)),
            ])];
        }
        if (task.trigger === 'missing_summary_batch' && task.metadata?.completedMessageIds?.length) {
            if (!rebuildMissingTask) throw new Error('請重新選擇缺失樓層進行補寫。');
            const replacement = await rebuildMissingTask(task);
            if (ensureState() !== state || !state.taskQueue.includes(task)) return;
            Object.assign(task, replacement);
            task.metadata.sourceFingerprint = getTaskSourceSignature(task);
        }
        task.status = 'queued';
        task.error = '';
        task.updatedAt = new Date().toISOString();
        saveState();
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, state.taskQueuePaused ? '任務已重新排隊；點選繼續佇列開始處理。' : '任務已重新排隊。');
        await processTaskQueue();
        } catch (error) {
            if (ensureState() === state) {
                task.error = error?.message || String(error);
                renderWorkbenchScope(workbenchRenderScopes.DRAFTS, task.error);
                toastr.error(task.error);
            }
        } finally { retrying.delete(taskId); }
    }

    function pauseQueue() {
        const state = ensureState();
        state.taskQueuePaused = true;
        saveState();
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, isQueueRunning ? '當前任務完成後暫停，後續任務暫不傳送。' : '佇列已暫停。');
    }

    function resumeQueue() {
        const state = ensureState();
        recoverInterruptedTasks(state);
        state.taskQueuePaused = false;
        saveState();
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, '佇列已繼續；失敗或部分完成的專案請單獨重試。');
        return processTaskQueue();
    }

    function stopCurrentTask() {
        pauseQueue();
        activeController?.abort();
    }

    function recoverInterruptedTasks(state = ensureState()) {
        if (activeState === state && isQueueRunning) return;
        if (activeState && activeState !== state && isQueueRunning) {
            resetRunning();
            setBusy(false);
        }
        let changed = false;
        for (const task of state.taskQueue || []) {
            if (task.status !== 'running') continue;
            task.metadata ||= {};
            if (task.trigger === 'missing_summary_batch') {
                task.metadata.completedMessageIds = [...new Set([
                    ...(task.metadata.completedMessageIds || []),
                    ...(state.drafts || []).filter(draft => draft.metadata?.missingBatchTaskId === task.id)
                        .map(draft => Number(draft.metadata.targetMessageId)),
                ])];
            }
            task.status = 'failed';
            task.error = '上次處理被中斷，請檢查已有草稿後重試。';
            changed = true;
        }
        if (changed) {
            state.taskQueuePaused = true;
            saveState();
        }
    }
    
    async function removeQueueTask(taskId) {
        const state = ensureState();
        const task = state.taskQueue.find(item => item.id === taskId);
        const isRunningTask = task?.status === 'running';
        const confirmed = await confirmDanger(
            `${isRunningTask ? '強制移除卡住任務' : '移除任務'}「${task?.label || '未命名任務'}」？`,
            [
                '任務移除後不會刪除已儲存摘要，但這個佇列項無法從佇列中恢復。',
                ...(isRunningTask ? [
                    '如果舊請求稍後返回，外掛會忽略它，不再寫入草稿。',
                    '會嘗試停止自定義介面請求；酒館主模型能否停止由酒館決定，服務商仍可能計費。',
                ] : []),
            ],
        );
        if (!confirmed) {
            return;
        }
        if (isRunningTask) {
            activeController?.abort();
            cancelledQueueTaskIds.add(task.id);
            runVersion += 1;
            isQueueRunning = false;
            setBusy(false);
        }
        state.taskQueue = state.taskQueue.filter(task => task.id !== taskId);
        saveState();
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, isRunningTask ? '已解除卡住的佇列任務。' : '任務已從佇列移除。');
        processTaskQueue();
    }
    
    async function clearFinishedQueueTasks() {
        const state = ensureState();
        const count = state.taskQueue.filter(task => ['done', 'failed'].includes(task.status)).length;
        if (!count) {
            toastr.info('沒有可清理的完成/失敗佇列記錄。');
            return;
        }
        const confirmed = await confirmDanger(
            `清理 ${count} 條完成/失敗佇列記錄？`,
            ['只會清理佇列記錄，不會刪除已儲存摘要。'],
        );
        if (!confirmed) {
            return;
        }
        state.taskQueue = state.taskQueue.filter(task => !['done', 'failed'].includes(task.status));
        saveState();
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, '已清理完成/失敗的佇列記錄。');
    }
    
    async function clearHistoryRecords() {
        const state = ensureState();
        if (!state.history.length) {
            toastr.info('暫無儲存記錄可清理。');
            return;
        }
        const confirmed = await confirmDanger('清理儲存記錄？', ['只清理儲存記錄列表，已儲存的總結和注入的記憶不受影響。']);
        if (!confirmed) {
            return;
        }
        state.history = [];
        historyState.page = 0;
        saveState();
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, '儲存記錄已清理。');
        toastr.success('儲存記錄已清理。');
    }
    

    function isRunning() {
        return isQueueRunning;
    }

    function cancelTasks(taskIds = []) {
        for (const taskId of taskIds) cancelledQueueTaskIds.add(taskId);
    }

    function resetRunning() {
        activeController?.abort();
        runVersion += 1;
        isQueueRunning = false;
        activeController = null;
        activeState = null;
    }

    return {
        cancelTasks,
        clearFinishedQueueTasks,
        clearHistoryRecords,
        enqueueSummaryTask,
        isRunning,
        processTaskQueue,
        removeQueueTask,
        resetRunning,
        retryQueueTask,
        pauseQueue,
        resumeQueue,
        stopCurrentTask,
        recoverInterruptedTasks,
    };
}
