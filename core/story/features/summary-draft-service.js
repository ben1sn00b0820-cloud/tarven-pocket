import {newSummaryId, getSummaryStatus, invalidateSummaryGraph, resolveSummaryGraph} from '../memory/summary-provenance.js';
import {undoSummaryChanges} from '../memory/summary-transaction.js';
export function createSummaryDraftService({
    getChat,
    ensureState,
    summarySources,
    getHash,
    getBlockTitle,
    blockTypes,
    messageHasConfiguredSummary,
    toastr,
    saveChatConditional,
    scanBakemonoBlocks,
    updateInjectionFromSummaries,
    saveState,
    renderWorkbenchScope,
    workbenchRenderScopes,
    confirmDanger,
    getSummaryTaskQueue,
    setBusy,
    processTaskQueue,
    getSourceStart,
    getSourceEnd,
    getSummaryLevel,
    sortSummariesBySource,
    unique,
    mergeBlocks,
    getKindLabel,
    runGeneration,
    callGenerationModel,
    buildEpicSystemPrompt,
    buildStageSystemPrompt,
    persistSharedConfigurationFromState,
    getFiniteMessageIds,
    formatSourceRange,
    hideChatMessageRange,
    markVectorIndexDirty,
    parseList,
    extractConfiguredSegments,
    removeExactTextBlock,
    confirm,
    onSummaryCommitted = null,
    applyFactsDraft = null,
} = {}) {
    const durableSummaryStateKeys = [
        'blocks',
        'storySummaries',
        'stageSummaries',
        'epicSummaries',
        'drafts',
        'history',
        'coveredBlockHashes',
        'coveredStageHashes',
        'generatedMemory',
        'injection',
        'autoSummaryTransactions',
    ];

    function cloneSerializable(value) {
        if (value === undefined) return undefined;
        if (typeof structuredClone === 'function') return structuredClone(value);
        return JSON.parse(JSON.stringify(value));
    }

    const snapshots = new WeakMap();
    const transactions = new WeakMap();
    const serial = operation => (...args) => {
        const state = ensureState();
        const result = (transactions.get(state) || Promise.resolve()).catch(()=>{}).then(()=>{
            if(ensureState()!==state)throw new Error('聊天已切換，操作已停止');
            return operation(...args);
        });
        transactions.set(state,result); return result;
    };

    function readSummaryState(state) {
        const snapshot = Object.fromEntries(durableSummaryStateKeys.map(key => {
            const value = state[key];
            if (value && typeof value === 'object') return [key, cloneSerializable(value)];
            return [key, value];
        }));
        snapshot.sourceLinks = cloneSerializable(state.chronicle?.links);
        return snapshot;
    }

    function captureSummaryState(state = ensureState()) {
        const snapshot=readSummaryState(state); snapshots.set(state,snapshot); return snapshot;
    }

    function restoreSummaryState(snapshot, state = ensureState()) {
        for (const key of durableSummaryStateKeys) {
            if (!Object.hasOwn(snapshot, key)) continue;
            const value = snapshot.prepared ? undoSummaryChanges(snapshot[key],snapshot.prepared[key],state[key]) : snapshot[key];
            state[key] = Array.isArray(value) ? value.slice() : value && typeof value === 'object' ? { ...value } : value;
        }
        if (state.chronicle && snapshot.sourceLinks) state.chronicle.links = snapshot.prepared
            ? undoSummaryChanges(snapshot.sourceLinks,snapshot.prepared.sourceLinks,state.chronicle.links) : snapshot.sourceLinks;
        invalidateSummaryGraph(state);
        if(ensureState()===state){ updateInjectionFromSummaries();saveState(); }
    }

    function captureMessage(message) {
        return {
            mes: message?.mes,
            swipes: cloneSerializable(message?.swipes),
        };
    }

    function restoreMessage(message, snapshot) {
        if (!message || !snapshot) return;
        message.mes = snapshot.mes;
        if (snapshot.swipes === undefined) delete message.swipes;
        else message.swipes = cloneSerializable(snapshot.swipes);
    }

    let backupNoticeShown = false;
    async function persistSummaryStateDurably(recoveryMessageIds = []) {
        const state=ensureState();
        const recovery = saveState({ recoveryMessageIds });
        if (recovery?.status === 'not-ready') throw new Error('聊天還沒載入完，這次沒有儲存，請稍後再試');
        const snapshot=snapshots.get(state);
        if(snapshot)snapshot.prepared=readSummaryState(state);
        if (recovery?.status === 'error') {
            throw new Error(`本地恢復保護寫入失敗：${recovery.error?.message || recovery.error || '儲存空間不可用'}`);
        }
        await saveChatConditional();
        if(ensureState()!==state)throw new Error('儲存期間已切換聊天，請回原聊天核對儲存結果');
        // Once per session: the save itself went through, only the extra crash copy is missing.
        if (recovery && ['quota-exceeded', 'unavailable'].includes(recovery.status) && !backupNoticeShown) {
            backupNoticeShown = true;
            toastr.warning(
                recovery.status === 'quota-exceeded'
                    ? '總結已正常存進酒館。瀏覽器本地空間滿了，這次沒能多留一份防崩潰的備份，不影響使用。'
                    : '總結已正常存進酒館。瀏覽器不讓用本地空間，這次沒能多留一份防崩潰的備份，不影響使用。',
                '劇情剪輯臺 · 沒留備份',
            );
        }
        return recovery;
    }

    function showDurableSaveFailure(error) {
        const reason = error?.message || String(error || '未知錯誤');
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, `儲存失敗，已恢復儲存前狀態：${reason}`);
        toastr.error(`沒有寫入酒館存檔，已恢復原狀態：${reason}`, '劇情剪輯臺');
    }

    function createDraft({ kind, content, sourceHashes = [], sourceStageHashes = [], sourceMessageIds = [], prompt = '', trigger = 'manual', metadata = {} }) {
        const state = ensureState();
        const createdAt = new Date().toISOString();
        const id = `draft-${newSummaryId()}`;
        const fallbackTitle = metadata?.suggestedTitle || getDefaultDraftTitle(kind, state);
        const draft = {
            id,
            kind,
            title: metadata?.lockTitle ? fallbackTitle : getBlockTitle(content, fallbackTitle),
            content,
            sourceHashes,
            sourceStageHashes,
            sourceMessageIds,
            prompt,
            trigger,
            metadata,
            createdAt,
            provider: state.automation.apiProvider || 'tavern',
        };
        state.drafts.unshift(draft);
        return draft;
    }
    
    function getDefaultDraftTitle(kind, state = ensureState()) {
        if (kind === blockTypes.STORY) {
            return `劇情摘要草稿 ${state.storySummaries.length + 1}`;
        }
        if (kind === blockTypes.EPIC) {
            return `多次總結草稿 ${state.epicSummaries.length + 1}`;
        }
        return `劇集終了草稿 ${state.stageSummaries.length + 1}`;
    }
    
    function updateChatMessageText(message, text) {
        message.mes = text;
        if (Array.isArray(message.swipes)) {
            const swipeId = Number.isFinite(Number(message.swipe_id)) ? Number(message.swipe_id) : 0;
            if (swipeId >= 0 && swipeId < message.swipes.length) {
                message.swipes[swipeId] = text;
            }
        }
    }
    
    function getMissingSummaryDraftConflict(draft, state = ensureState()) {
        const targetMessageId = Number(draft?.metadata?.targetMessageId);
        if (!Number.isFinite(targetMessageId) || !getChat()[targetMessageId]) {
            return '目標樓層不存在，可能已經被刪除。';
        }
        const message = getChat()[targetMessageId];
        if (message.is_user) {
            return '目標樓層不是助手正文。';
        }
        if (messageHasConfiguredSummary(message, state)) {
            return '目標樓層已經包含摘要塊。';
        }
        const expectedHash = String(draft?.metadata?.targetMessageHash || '');
        if (expectedHash && getHash(String(message.mes || '')) !== expectedHash) {
            return '目標樓層正文已經變化，請重新補寫。';
        }
        return '';
    }
    
    async function commitMissingSummaryDraft(draftIndex, editedContent = null, options = {}) {
        const state = ensureState();
        const draft = state.drafts[draftIndex];
        const conflict = getMissingSummaryDraftConflict(draft, state);
        if (conflict) {
            toastr.warning(conflict);
            return null;
        }
    
        const targetMessageId = Number(draft.metadata.targetMessageId);
        const message = getChat()[targetMessageId];
        const stateSnapshot = captureSummaryState(state);
        const messageSnapshot = captureMessage(message);
        const content = normalizeGeneratedBakemono(editedContent ?? draft.content);
        try {
            const original = String(message.mes || '').trimEnd();
            updateChatMessageText(message, `${original}\n\n${content}`);

            state.drafts.splice(draftIndex, 1);
            state.history.unshift({
                id: `append-missing-${getHash(`${draft.id}|${Date.now()}`)}`,
                kind: draft.kind,
                summaryHash: getHash(content),
                draft,
                summary: {
                    hash: getHash(content),
                    type: draft.kind,
                    title: draft.title || getBlockTitle(content, '補寫摘要'),
                    content,
                    sourceHashes: draft.sourceHashes || [],
                    sourceMessageIds: [targetMessageId],
                    sourceKind: 'missing_summary',
                    metadata: draft.metadata || {},
                    createdAt: new Date().toISOString(),
                    draftId: draft.id,
                },
                action: 'append_missing_summary',
                createdAt: new Date().toISOString(),
            });

            scanBakemonoBlocks({ persist: false });
            updateInjectionFromSummaries();
            await persistSummaryStateDurably([targetMessageId]);
        } catch (error) {
            restoreMessage(message, messageSnapshot);
            restoreSummaryState(stateSnapshot, state);
            showDurableSaveFailure(error);
            if (options.silent) throw error;
            return null;
        }
        if (!options.silent) {
            renderWorkbenchScope(workbenchRenderScopes.DRAFTS, `已把摘要補寫到第 ${targetMessageId} 樓。`);
            toastr.success(`已補寫到第 ${targetMessageId} 樓。`);
        }
        return content;
    }
    
    async function commitAllMissingSummaryDrafts() {
        const state = ensureState();
        const drafts = state.drafts.filter(draft => draft.metadata?.appendMode === 'missing_summary');
        if (!drafts.length) {
            toastr.info('暫無可應用的缺失摘要草稿。');
            return;
        }
    
        const ready = [];
        const conflicts = [];
        const seenTargets = new Set();
        for (const draft of drafts) {
            const conflict = getMissingSummaryDraftConflict(draft, state);
            if (conflict) {
                conflicts.push({ draft, conflict });
            } else if (seenTargets.has(Number(draft.metadata?.targetMessageId))) {
                conflicts.push({ draft, conflict: '同一樓層存在多個缺失摘要草稿，請手動處理。' });
            } else {
                seenTargets.add(Number(draft.metadata?.targetMessageId));
                ready.push(draft);
            }
        }
    
        if (!ready.length) {
            toastr.warning(`沒有無衝突草稿可應用。${conflicts[0]?.conflict || ''}`);
            return;
        }
    
        const confirmed = await confirmDanger(
            `一鍵應用 ${ready.length} 個缺失摘要草稿？`,
            [
                '外掛會把摘要追加到對應助手正文末尾，然後重新掃描登記。',
                conflicts.length ? `${conflicts.length} 個有衝突的草稿會保留，不會被自動應用。` : '所有缺失摘要草稿都會被應用。',
            ],
        );
        if (!confirmed) {
            return;
        }
    
        const toast = toastr.info(`正在批次應用 ${ready.length} 個缺失摘要...`, '劇情剪輯臺', { timeOut: 0, extendedTimeOut: 0 });
        const stateSnapshot = captureSummaryState(state);
        const messageSnapshots = new Map(ready.map(draft => {
            const messageId = Number(draft.metadata.targetMessageId);
            return [messageId, captureMessage(getChat()[messageId])];
        }));
        const appliedDraftIds = new Set();
        let applied = 0;
        const createdAt = new Date().toISOString();
        try {
            for (const draft of ready) {
                const targetMessageId = Number(draft.metadata.targetMessageId);
                const message = getChat()[targetMessageId];
                const content = normalizeGeneratedBakemono(draft.content);
                const original = String(message.mes || '').trimEnd();
                updateChatMessageText(message, `${original}\n\n${content}`);
                appliedDraftIds.add(draft.id);
                applied += 1;
                state.history.unshift({
                    id: `append-missing-${getHash(`${draft.id}|${createdAt}`)}`,
                    kind: draft.kind,
                    summaryHash: getHash(content),
                    draft,
                    summary: {
                        hash: getHash(content),
                        type: draft.kind,
                        title: draft.title || getBlockTitle(content, '補寫摘要'),
                        content,
                        sourceHashes: draft.sourceHashes || [],
                        sourceMessageIds: [targetMessageId],
                        sourceKind: 'missing_summary',
                        metadata: draft.metadata || {},
                        createdAt,
                        draftId: draft.id,
                    },
                    action: 'append_missing_summary',
                    createdAt,
                });
            }
            state.drafts = state.drafts.filter(draft => !appliedDraftIds.has(draft.id));
            scanBakemonoBlocks({ persist: false });
            updateInjectionFromSummaries();
            await persistSummaryStateDurably(ready.map(draft => Number(draft.metadata.targetMessageId)));
        } catch (error) {
            for (const [messageId, snapshot] of messageSnapshots) {
                restoreMessage(getChat()[messageId], snapshot);
            }
            restoreSummaryState(stateSnapshot, state);
            showDurableSaveFailure(error);
            throw error;
        } finally {
            toastr.clear(toast);
        }
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, `已補寫 ${applied} 個缺失摘要。${conflicts.length ? `保留 ${conflicts.length} 個衝突草稿。` : ''}`);
        toastr.success(`已補寫 ${applied} 個缺失摘要。`);
    }
    
    async function removeMissingSummaryDraftsAndTasks() {
        const state = ensureState();
        const draftCount = state.drafts.filter(draft => draft.metadata?.appendMode === 'missing_summary').length;
        const removableTaskStatuses = new Set(['queued', 'failed', 'partial', 'done']);
        const taskCount = state.taskQueue.filter(task => isMissingSummaryTask(task) && removableTaskStatuses.has(task.status)).length;
        if (!draftCount && !taskCount) {
            toastr.info('沒有可移除的缺失摘要草稿或批次任務。');
            return;
        }
        const confirmed = await confirmDanger(
            `移除 ${draftCount} 個缺失摘要草稿和 ${taskCount} 個批次任務？`,
            [
                '這隻會清理外掛裡的待確認內容和未執行/失敗/完成的補寫任務。',
                '已經追加進正文的摘要不會被刪除。',
                '正在執行中的任務會保留，避免佇列狀態損壞。',
            ],
        );
        if (!confirmed) {
            return;
        }
        state.drafts = state.drafts.filter(draft => draft.metadata?.appendMode !== 'missing_summary');
        state.taskQueue = state.taskQueue.filter(task => !(isMissingSummaryTask(task) && removableTaskStatuses.has(task.status)));
        saveState();
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, `已移除 ${draftCount} 個缺失摘要草稿和 ${taskCount} 個批次任務。`);
        toastr.success('缺失摘要待處理內容已移除。');
    }
    
    async function clearStuckQueueTasks(predicate = () => true, label = '任務') {
        const state = ensureState();
        const stuckTasks = state.taskQueue.filter(task => task.status === 'running' && predicate(task));
        if (!stuckTasks.length) {
            toastr.info(`沒有卡住的${label}。`);
            return;
        }
        const confirmed = await confirmDanger(
            `解除 ${stuckTasks.length} 個生成中的${label}？`,
            [
                '這隻會清理顯示“生成中”的佇列項，不會刪除已經生成的草稿或儲存記錄。',
                '如果舊請求稍後返回，外掛會忽略它，不再寫入草稿。',
                '解除後，後面的等待任務會繼續排隊處理。',
            ],
        );
        if (!confirmed) {
            return;
        }
        getSummaryTaskQueue().cancelTasks(stuckTasks.map(task => task.id));
        const stuckTaskIds = new Set(stuckTasks.map(task => task.id));
        state.taskQueue = state.taskQueue.filter(task => !stuckTaskIds.has(task.id));
        getSummaryTaskQueue().resetRunning();
        setBusy(false);
        saveState();
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, `已解除 ${stuckTasks.length} 個卡住的${label}。`);
        toastr.success('已解除卡住任務，佇列可以繼續。');
        processTaskQueue();
    }
    
    function clearStuckMissingSummaryTasks() {
        clearStuckQueueTasks(isMissingSummaryTask, '缺失摘要任務');
    }
    
    function isMissingSummaryTask(task) {
        return task?.trigger === 'missing_summary_batch'
            || task?.trigger === 'missing_summary'
            || task?.metadata?.appendMode === 'missing_summary'
            || task?.metadata?.appendMode === 'missing_summary_batch';
    }
    
    async function commitDraft(draftId, editedContent = null, options = {}) {
        const state = ensureState();
        const draftIndex = state.drafts.findIndex(draft => draft.id === draftId);
        if (draftIndex < 0) {
            toastr.warning('沒有找到這個草稿。');
            return;
        }
    
        const draft = state.drafts[draftIndex];
        if (draft.metadata?.appendMode === 'missing_summary') {
            return await commitMissingSummaryDraft(draftIndex, editedContent, options);
        }
        // A 整理事實 result held for review: applying it is the facts controller's job, not a summary save.
        if (draft.kind === blockTypes.FACTS) return await applyFactsDraft?.(draft.id, options);

        try { summarySources?.validate(draft.metadata?.inputSnapshot,state); }
        catch(error){
            draft.metadata ||= {}; draft.metadata.inputError=error.message;
            renderWorkbenchScope(workbenchRenderScopes.DRAFTS, `未啟用，草稿已保留：${error.message}`);
            toastr.warning(`草稿未寫入長期記憶：${error.message}`);
            return null;
        }

        const stateSnapshot = captureSummaryState(state);
    
        const content = normalizeGeneratedBakemono(editedContent ?? draft.content);
        const titleText = String(draft.title || getDefaultDraftTitle(draft.kind, state)).trim();
        const hash = newSummaryId();
        const sourceStart = getSourceStart(draft.sourceMessageIds || []);
        const sourceEnd = getSourceEnd(draft.sourceMessageIds || []);
        const sourceSortKey = Number.isFinite(Number(draft.metadata?.sourceSortKey))
            ? Number(draft.metadata.sourceSortKey)
            : sourceStart;
        const summary = {
            id: hash,
            hash,
            contentHash: getHash(content),
            provenance: cloneSerializable(draft.metadata?.inputSnapshot),
            type: draft.kind,
            title: titleText || getBlockTitle(content, getDefaultDraftTitle(draft.kind, state)),
            content,
            sourceHashes: draft.sourceHashes || [],
            sourceStageHashes: draft.sourceStageHashes || [],
            sourceMessageIds: draft.sourceMessageIds || [],
            sourceStart,
            sourceEnd,
            sourceSortKey,
            sourceKind: draft.metadata?.sourceKind || draft.trigger || 'manual',
            metadata: draft.metadata || {},
            level: draft.kind === blockTypes.EPIC ? getSummaryLevel(draft) : getSummaryLevel({ ...draft, type: draft.kind }),
            createdAt: new Date().toISOString(),
            draftId: draft.id,
        };
    
        const block = {
            id: hash,
            provenance: summary.provenance,
            hash,
            type: draft.kind,
            messageId: Number.isFinite(sourceSortKey) && sourceSortKey < Number.MAX_SAFE_INTEGER ? sourceSortKey : Number.MAX_SAFE_INTEGER,
            blockIndex: getSummaryIndexForKind(draft.kind, state) + 1,
            title: summary.title,
            content,
            sourceHashes: summary.sourceHashes,
            sourceStageHashes: summary.sourceStageHashes,
            sourceMessageIds: summary.sourceMessageIds,
            sourceSortKey,
            sourceKind: summary.sourceKind,
            level: summary.level,
            isGeneratedSummary: true,
            isHidden: false,
        };
    
        if (draft.kind === blockTypes.STORY) {
            state.storySummaries.push(summary);
            sortSummariesBySource(state.storySummaries);
        } else if (draft.kind === blockTypes.EPIC) {
            state.epicSummaries.push(summary);
            sortSummariesBySource(state.epicSummaries);
            state.coveredStageHashes = unique([...state.coveredStageHashes, ...(draft.sourceStageHashes || [])]);
        } else {
            state.stageSummaries.push(summary);
            sortSummariesBySource(state.stageSummaries);
            state.coveredBlockHashes = unique([...state.coveredBlockHashes, ...(draft.sourceHashes || [])]);
        }
    
        state.blocks = mergeBlocks(state.blocks, [block]);
        state.drafts.splice(draftIndex, 1);
        state.history.unshift({
            id: `commit-${getHash(`${draft.id}|${summary.createdAt}`)}`,
            kind: draft.kind,
            summaryHash: hash,
            draft,
            summary,
            coveredBlockHashes: draft.kind === blockTypes.STAGE ? (draft.sourceHashes || []) : [],
            coveredStageHashes: draft.kind === blockTypes.EPIC ? (draft.sourceStageHashes || []) : [],
            createdAt: summary.createdAt,
        });
        if (!options.skipInjection) {
            updateInjectionFromSummaries();
        }
        try {
            await persistSummaryStateDurably();
        } catch (error) {
            restoreSummaryState(stateSnapshot, state);
            showDurableSaveFailure(error);
            if (options.silent) throw error;
            return null;
        }
        // Only a summary that reached the chat file counts; 整理事實 queues from here.
        try { onSummaryCommitted?.(summary, draft); } catch (error) { console.warn('[劇情剪輯臺] 儲存後處理失敗', error); }
        if (!options.silent) {
            renderWorkbenchScope(workbenchRenderScopes.DRAFTS, '草稿已確認儲存。');
            const status=getSummaryStatus(state,summary);
            const commitId = state.history[0]?.id;
            toastr.success((status.valid ? `草稿已儲存${state.injection?.enabled === false ? '，注入已關閉' : '並進入有效記憶'}。` : `已儲存為待重建：${status.reason}。`) + '點這裡撤回。', '',
                { timeOut: 8000, extendedTimeOut: 4000, onclick: () => serial(undoLastCommit)({ confirmed: true, expectedCommitId: commitId }).catch(() => {}) });
        }
        return summary;
    }
    
    function getSummaryIndexForKind(kind, state = ensureState()) {
        if (kind === blockTypes.STORY) {
            return state.storySummaries.length;
        }
        if (kind === blockTypes.EPIC) {
            return state.epicSummaries.length;
        }
        return state.stageSummaries.length;
    }
    
    async function discardDraft(draftId, { confirmed: preconfirmed = false } = {}) {
        const state = ensureState();
        const index = state.drafts.findIndex(item => item.id === draftId);
        const draft = state.drafts[index];
        const confirmed = preconfirmed || await confirmDanger(
            `丟棄草稿「${draft?.title || getKindLabel(draft?.kind) || '未命名草稿'}」？`,
            ['草稿丟棄後不會寫入長期記憶。'],
        );
        if (!confirmed || index < 0) {
            return;
        }
        state.drafts.splice(index, 1);
        saveState();
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, '草稿已丟棄。');
        // Put the draft back where it was, as long as the chat has not changed in between.
        toastr.info('草稿已丟棄。點這裡撤回。', '', { timeOut: 8000, extendedTimeOut: 4000, onclick: () => {
            if (ensureState() !== state || state.drafts.some(item => item.id === draftId)) return;
            state.drafts.splice(Math.min(index, state.drafts.length), 0, draft);
            saveState();
            renderWorkbenchScope(workbenchRenderScopes.DRAFTS, '已撤回丟棄。');
        } });
    }
    
    async function regenerateDraft(draftId) {
        const state = ensureState();
        const draft = state.drafts.find(item => item.id === draftId);
        if (!draft) {
            toastr.warning('沒有找到這個草稿。');
            return;
        }
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, '正在重新總結草稿，請稍等...');
        if(draft.metadata?.appendMode!=='missing_summary')summarySources?.validate(draft.metadata?.inputSnapshot,state);
        await runGeneration('正在重新生成草稿...', async () => {
            const result = normalizeGeneratedBakemono(await callGenerationModel({
                requestKind: draft.kind,
                prompt: draft.prompt,
                systemPrompt: draft.kind === blockTypes.EPIC ? buildEpicSystemPrompt() : buildStageSystemPrompt(),
            }));
            if(ensureState()!==state)throw Error('聊天已切換，返回未寫入');
            if(draft.metadata?.appendMode!=='missing_summary')summarySources?.validate(draft.metadata?.inputSnapshot,state);
            draft.content = result;
            draft.title = draft.metadata?.lockTitle ? (draft.title || draft.metadata?.suggestedTitle || getDefaultDraftTitle(draft.kind, state)) : getBlockTitle(result, draft.title);
            draft.createdAt = new Date().toISOString();
            persistSharedConfigurationFromState(state);
            renderWorkbenchScope(workbenchRenderScopes.DRAFTS, '草稿已重新生成。');
            toastr.success('草稿已重新生成。');
        }, '草稿已重新生成', workbenchRenderScopes.DRAFTS);
    }
    
    async function undoLastCommit({ confirmed: preconfirmed = false, expectedCommitId = null } = {}) {
        const state = ensureState();
        const commit = state.history[0];
        if (!commit) {
            toastr.info('暫無可撤回的儲存記錄。');
            return;
        }
        if (expectedCommitId && commit.id !== expectedCommitId) {
            toastr.info('這次儲存之後又有新的儲存，請到“待確認 → 記錄”裡撤回。');
            return;
        }
        const confirmed = preconfirmed || await confirmDanger(
            `撤回上次儲存「${commit.summary?.title || getKindLabel(commit.kind)}」？`,
            ['已儲存摘要會從長期記憶中移除，原草稿會放回草稿箱。'],
        );
        if (!confirmed) {
            return;
        }
        const stateSnapshot = captureSummaryState(state);
        state.history.shift();
    
        removeSummaryByHash(commit.kind, commit.summaryHash);
        state.blocks = state.blocks.filter(block => block.hash !== commit.summaryHash);
        state.coveredBlockHashes = state.coveredBlockHashes.filter(hash => !(commit.coveredBlockHashes || []).includes(hash));
        state.coveredStageHashes = state.coveredStageHashes.filter(hash => !(commit.coveredStageHashes || []).includes(hash));
        state.drafts.unshift(commit.draft);
        updateInjectionFromSummaries();
        try {
            await persistSummaryStateDurably();
        } catch (error) {
            restoreSummaryState(stateSnapshot, state);
            showDurableSaveFailure(error);
            return;
        }
        renderWorkbenchScope(workbenchRenderScopes.DRAFTS, '已撤回上次儲存，原草稿已放回草稿箱。');
        toastr.success('已撤回上次儲存。');
    }
    
    function recordAutoSummaryTransaction({ task, summary, hiddenMessageIds = [], preserveRecent = 0 }) {
        if (!summary?.hash) {
            return null;
        }
        const state = ensureState();
        const sourceMessageIds = unique(getFiniteMessageIds([
            ...(task?.sourceMessageIds || []),
            ...(summary.sourceMessageIds || []),
        ]));
        const transaction = {
            id: `auto-summary-${getHash(`${summary.hash}|${Date.now()}`)}`,
            kind: summary.type || task?.kind || blockTypes.STAGE,
            summaryHash: summary.hash,
            summaryTitle: summary.title || getBlockTitle(summary.content, '自動階段總結'),
            sourceMessageIds,
            sourceStart: getSourceStart(sourceMessageIds),
            sourceEnd: getSourceEnd(sourceMessageIds),
            coveredBlockHashes: summary.type === blockTypes.EPIC ? [] : (summary.sourceHashes || task?.sourceHashes || []),
            coveredStageHashes: summary.type === blockTypes.EPIC ? (summary.sourceStageHashes || task?.sourceStageHashes || []) : [],
            hiddenMessageIds: unique(getFiniteMessageIds(hiddenMessageIds)),
            preserveRecent,
            taskId: task?.id || '',
            status: 'active',
            reason: '',
            createdAt: new Date().toISOString(),
            invalidatedAt: '',
            invalidatedMessageIds: [],
        };
        state.autoSummaryTransactions.unshift(transaction);
        state.autoSummaryTransactions = state.autoSummaryTransactions.slice(0, 50);
        saveState();
        return transaction;
    }
    
    function transactionTouchesMessage(transaction, messageIds = []) {
        const ids = getFiniteMessageIds(messageIds);
        if (!ids.length || !transaction) {
            return false;
        }
        const sourceIds = new Set(getFiniteMessageIds(transaction.sourceMessageIds || []));
        const sourceStart = Number(transaction.sourceStart);
        const sourceEnd = Number(transaction.sourceEnd);
        return ids.some(id => sourceIds.has(id) || (
            Number.isFinite(sourceStart)
            && Number.isFinite(sourceEnd)
            && id >= sourceStart
            && id <= sourceEnd
        ));
    }
    
    function markAffectedAutoSummaryTransactions(messageIds = [], reason = '訊息變更') {
        const state = ensureState();
        const ids = getFiniteMessageIds(messageIds);
        if (!ids.length || !Array.isArray(state.autoSummaryTransactions)) {
            return [];
        }
        const affected = [];
        for (const transaction of state.autoSummaryTransactions) {
            if (transaction.status === 'rolled_back' || !transactionTouchesMessage(transaction, ids)) {
                continue;
            }
            transaction.status = 'needs_review';
            transaction.reason = reason;
            transaction.invalidatedAt = new Date().toISOString();
            transaction.invalidatedMessageIds = unique([...(transaction.invalidatedMessageIds || []), ...ids]);
            affected.push(transaction);
        }
        if (affected.length) {
            saveState();
            toastr.warning(`檢測到 ${affected.length} 條自動總結覆蓋的樓層被改動，可在“待確認”的自動總結回滾裡處理。`, '劇情剪輯臺');
        }
        return affected;
    }
    
    async function rollbackAutoSummaryTransaction(transactionId) {
        const state = ensureState();
        const transaction = state.autoSummaryTransactions.find(item => item.id === transactionId);
        if (!transaction) {
            toastr.warning('沒有找到這條自動總結事務。');
            return;
        }
        const saved = findSavedSummaryByHash(transaction.summaryHash);
        const dependents = saved ? getSummaryDependents(saved.kind, transaction.summaryHash) : [];
        if (dependents.length) {
            toastr.warning('這條總結已經被上層總結引用，請先刪除上層總結後再回滾。');
            return;
        }
        const hiddenIds = unique(getFiniteMessageIds(transaction.hiddenMessageIds || []).filter(id => getChat()[id]));
        const confirmed = await confirmDanger(
            `回滾自動總結「${transaction.summaryTitle || transaction.summaryHash}」？`,
            [
                saved ? '會移除這條自動儲存的階段總結，並同步更新長期記憶。' : '這條總結已不存在，本次只會處理隱藏樓層記錄。',
                hiddenIds.length ? `會恢復這次自動總結新隱藏的 ${hiddenIds.length} 樓。` : '沒有可恢復的隱藏樓層。',
                '不會恢復更早之前已經隱藏的樓層。',
            ],
        );
        if (!confirmed) {
            return;
        }
    
        if (saved) {
            removeSummaryByHash(saved.kind, transaction.summaryHash);
            state.blocks = state.blocks.filter(block => block.hash !== transaction.summaryHash);
            state.coveredBlockHashes = state.coveredBlockHashes.filter(hash => !(transaction.coveredBlockHashes || []).includes(hash));
            state.coveredStageHashes = state.coveredStageHashes.filter(hash => !(transaction.coveredStageHashes || []).includes(hash));
            state.history = state.history.filter(item => item.summaryHash !== transaction.summaryHash);
        }
    
        for (const messageId of hiddenIds) {
            await hideChatMessageRange(messageId, messageId, true);
        }
        if (hiddenIds.length) {
            state.hiddenMessageIds = state.hiddenMessageIds.filter(id => !hiddenIds.includes(id));
            await saveChatConditional();
        }
    
        transaction.status = 'rolled_back';
        transaction.rolledBackAt = new Date().toISOString();
        state.autoSummaryTransactions = state.autoSummaryTransactions.filter(item => item.status !== 'rolled_back');
        updateInjectionFromSummaries();
        markVectorIndexDirty('自動總結已回滾', state);
        saveState();
        renderWorkbenchScope(workbenchRenderScopes.ARCHIVE, `已回滾自動總結，恢復 ${hiddenIds.length} 樓。`);
        toastr.success('自動總結已回滾。');
    }
    
    function removeSummaryByHash(kind, hash) {
        const state = ensureState();
        if (kind === blockTypes.STORY) {
            state.storySummaries = state.storySummaries.filter(summary => summary.hash !== hash);
        } else if (kind === blockTypes.EPIC) {
            state.epicSummaries = state.epicSummaries.filter(summary => summary.hash !== hash);
        } else {
            state.stageSummaries = state.stageSummaries.filter(summary => summary.hash !== hash);
        }
    }
    
    function findSavedSummaryByHash(hash) {
        const state = ensureState();
        const groups = [
            [blockTypes.STORY, state.storySummaries],
            [blockTypes.STAGE, state.stageSummaries],
            [blockTypes.EPIC, state.epicSummaries],
        ];
        for (const [kind, list] of groups) {
            const index = list.findIndex(summary => summary.hash === hash);
            if (index >= 0) {
                return { kind, list, index, summary: list[index] };
            }
        }
        return null;
    }
    
    function getSummaryDependents(kind, hash) {
        const state = ensureState();
        if (kind === blockTypes.STORY) {
            return state.stageSummaries.filter(summary => (summary.sourceHashes || []).includes(hash));
        }
        if (kind === blockTypes.STAGE) {
            return state.epicSummaries.filter(summary => [...(summary.sourceStageHashes || []), ...(summary.sourceHashes || [])].includes(hash));
        }
        return state.epicSummaries.filter(summary => summary.hash !== hash && [...(summary.sourceStageHashes || []), ...(summary.sourceHashes || [])].includes(hash));
    }
    
    async function saveEditedSummary(hash, title, content) {
        const found = findSavedSummaryByHash(hash);
        if (!found) {
            toastr.warning('沒有找到這個已儲存摘要。');
            return;
        }
        const state = ensureState();
        const stateSnapshot = captureSummaryState(state);
        const nextTitle = String(title || found.summary.title || '').trim() || found.summary.title;
        const nextSummary = {
            ...found.summary,
            title: nextTitle,
            metadata: {
                ...(found.summary.metadata || {}),
                userTitle: nextTitle,
                userTitleUpdatedAt: new Date().toISOString(),
            },
            content: normalizeGeneratedBakemono(content || found.summary.content || ''),
        };
        nextSummary.contentHash = getHash(nextSummary.content);
        found.list[found.index] = nextSummary;
        state.blocks = state.blocks.map(block => block.hash === hash ? {
            ...block,
            title: nextSummary.title,
            content: nextSummary.content,
            metadata: { ...(block.metadata || {}), userTitle: nextTitle },
        } : block);
        updateInjectionFromSummaries();
        try {
            await persistSummaryStateDurably();
        } catch (error) {
            restoreSummaryState(stateSnapshot, state);
            showDurableSaveFailure(error);
            return;
        }
        renderWorkbenchScope(workbenchRenderScopes.SUMMARY, '摘要已更新。');
        toastr.success('摘要已更新。');
    }
    
    // The last deletion, kept so the toast can put it back.
    let lastDeletion = null;

    async function deleteSavedSummary(hash, { confirmed: preconfirmed = false } = {}) {
        const found = findSavedSummaryByHash(hash);
        if (!found) {
            toastr.warning('沒有找到這個已儲存摘要。');
            return;
        }
        const dependents = getSummaryDependents(found.kind, hash);
        if (dependents.length) {
            toastr.warning(`這個摘要已被 ${dependents.length} 個上層總結引用，請先刪除上層總結。`);
            return;
        }
        const confirmed = preconfirmed || await confirm([
            `刪除已儲存的「${found.summary.title || getKindLabel(found.kind)}」？`,
            '這不會刪除聊天正文，但會更新摘要樹和注入內容。',
            '',
            '確認刪除嗎？',
        ].join('\n'));
        if (!confirmed) {
            return;
        }

        const state = ensureState();
        const stateSnapshot = captureSummaryState(state);
        const deletion = {
            kind: found.kind, index: found.index, summary: found.summary,
            blocks: state.blocks.filter(block => block.hash === hash),
            history: state.history.filter(item => item.summaryHash === hash),
        };
        removeSummaryByHash(found.kind, hash);
        recomputeCoveredHashes(state);
        state.blocks = state.blocks.filter(block => block.hash !== hash);
        state.history = state.history.filter(item => item.summaryHash !== hash);
        updateInjectionFromSummaries();
        try {
            await persistSummaryStateDurably();
        } catch (error) {
            restoreSummaryState(stateSnapshot, state);
            showDurableSaveFailure(error);
            return;
        }
        lastDeletion = { ...deletion, state };
        renderWorkbenchScope(workbenchRenderScopes.SUMMARY, '摘要已刪除。');
        toastr.success('摘要已刪除。點這裡撤回。', '', { timeOut: 8000, extendedTimeOut: 4000, onclick: () => serial(restoreDeletedSummary)().catch(() => {}) });
    }

    async function restoreDeletedSummary() {
        const deletion = lastDeletion;
        lastDeletion = null;
        const state = ensureState();
        if (!deletion || deletion.state !== state || findSavedSummaryByHash(deletion.summary.hash)) {
            toastr.info('這條摘要已經無法撤回。');
            return false;
        }
        const stateSnapshot = captureSummaryState(state);
        const list = deletion.kind === blockTypes.STORY ? state.storySummaries : deletion.kind === blockTypes.EPIC ? state.epicSummaries : state.stageSummaries;
        list.splice(Math.min(deletion.index, list.length), 0, deletion.summary);
        state.blocks = [...state.blocks, ...deletion.blocks];
        state.history = [...state.history, ...deletion.history];
        recomputeCoveredHashes(state);
        updateInjectionFromSummaries();
        try {
            await persistSummaryStateDurably();
        } catch (error) {
            restoreSummaryState(stateSnapshot, state);
            showDurableSaveFailure(error);
            return false;
        }
        renderWorkbenchScope(workbenchRenderScopes.SUMMARY, '已撤回刪除。');
        toastr.success('已撤回刪除。');
        return true;
    }

    function canRemoveScannedSummaryBlock(block) {
        return !!block
            && !block.isGeneratedSummary
            && block.sourceKind === 'tag'
            && Number.isFinite(Number(block.messageId))
            && Number(block.messageId) < Number.MAX_SAFE_INTEGER
            && !findSavedSummaryByHash(block.hash);
    }

    async function removeScannedSummaryBlock(hash) {
        const state = ensureState();
        const block = state.blocks.find(item => item.hash === hash);
        if (!canRemoveScannedSummaryBlock(block)) {
            toastr.warning('這條內容不是可清理的正文摘要塊。');
            return false;
        }
        const messageId = Number(block.messageId);
        const message = getChat()[messageId];
        const nextText = removeExactTextBlock(message?.mes || '', block.content || '');
        if (nextText === null) {
            toastr.warning('原樓層中的摘要標籤已經變化，請重新掃描後再試。');
            return false;
        }
        const confirmed = await confirmDanger(
            `從第 ${messageId} 樓正文移除「${block.title || `#${messageId}.${Number(block.blockIndex || 0) + 1}`}」？`,
            [
                '這條摘要由“掃描與識別”從聊天正文標籤讀取。',
                '刪除後會修改該樓正文，並從劇情回看中移除這條摘要。',
            ],
        );
        if (!confirmed) return false;

        const stateSnapshot = captureSummaryState(state);
        const messageSnapshot = captureMessage(message);
        try {
            updateChatMessageText(message, nextText);
            state.blocks = state.blocks.filter(item => item.hash !== hash);
            scanBakemonoBlocks({ persist: false });
            updateInjectionFromSummaries();
            await persistSummaryStateDurably([messageId]);
        } catch (error) {
            restoreMessage(message, messageSnapshot);
            restoreSummaryState(stateSnapshot, state);
            showDurableSaveFailure(error);
            return false;
        }
        renderWorkbenchScope(workbenchRenderScopes.SUMMARY, `已從第 ${messageId} 樓移除正文摘要塊。`);
        toastr.success('正文摘要已從原樓層移除。');
        return true;
    }
    
    function recomputeCoveredHashes(state = ensureState()) {
        const graph=resolveSummaryGraph(state);
        state.coveredBlockHashes=[...graph.coveredStoryHashes];
        state.coveredStageHashes=[...graph.coveredStageHashes,...graph.coveredEpicHashes];
    }
    
    function normalizeGeneratedBakemono(result) {
        const state = ensureState();
        if (state.outputMode === 'plain') {
            return String(result || '').trim();
        }
        const includeTags = unique([...parseList(state.scanRules.includeTags), 'bakemono']).join(',');
        const blocks = extractConfiguredSegments(result, {
            ...state.scanRules,
            mode: 'tag',
            includeTags,
            excludeTags: '',
        });
        if (blocks.length) {
            return blocks[0].content;
        }
        return `<bakemono>\n${String(result || '').trim()}\n</bakemono>`;
    }

    return {
        clearStuckMissingSummaryTasks,
        clearStuckQueueTasks,
        commitAllMissingSummaryDrafts,
        commitDraft: serial(commitDraft),
        commitMissingSummaryDraft: serial(commitMissingSummaryDraft),
        canRemoveScannedSummaryBlock,
        createDraft,
        deleteSavedSummary: serial(deleteSavedSummary),
        discardDraft,
        findSavedSummaryByHash,
        getDefaultDraftTitle,
        getMissingSummaryDraftConflict,
        getSummaryDependents,
        getSummaryIndexForKind,
        isMissingSummaryTask,
        markAffectedAutoSummaryTransactions,
        normalizeGeneratedBakemono,
        recomputeCoveredHashes,
        recordAutoSummaryTransaction,
        regenerateDraft,
        removeMissingSummaryDraftsAndTasks,
        removeScannedSummaryBlock: serial(removeScannedSummaryBlock),
        restoreDeletedSummary: serial(restoreDeletedSummary),
        removeSummaryByHash,
        rollbackAutoSummaryTransaction: serial(rollbackAutoSummaryTransaction),
        saveEditedSummary: serial(saveEditedSummary),
        transactionTouchesMessage,
        undoLastCommit: serial(undoLastCommit),
        updateChatMessageText,
    };
}
