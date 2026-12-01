import { getHash } from '../shared/text.js';
import { getSummaryStatus, resolveSummaryGraph, summarySourceFloors } from './summary-provenance.js';
import { openingFloors } from '../shared/opening.js';

function finiteIds(values = []) {
    return [...new Set((Array.isArray(values) ? values : [values])
        .map(value => Number(value))
        .filter(value => Number.isInteger(value) && value >= 0))];
}

function sourceIds(item = {}) {
    return finiteIds([
        item.messageId,
        ...(Array.isArray(item.sourceMessageIds) ? item.sourceMessageIds : []),
    ]);
}

function addToFloors(floors, ids, apply) {
    for (const id of finiteIds(ids)) {
        const floor = floors.get(id);
        if (floor) apply(floor);
    }
}

function addUnique(target, value) {
    if (value && !target.includes(value)) target.push(value);
}

export function buildFloorMemoryIndex({ messages = [], state = {} } = {}) {
    const hiddenIds = new Set(finiteIds([
        ...(state.hiddenMessageIds || []),
        ...(state.customHiddenMessageIds || []),
        ...(state.autoHideRecent?.managedMessageIds || []),
    ]));
    const floors = new Map();

    (Array.isArray(messages) ? messages : []).forEach((message, id) => {
        const text = String(message?.mes || '');
        const isManagedHidden = hiddenIds.has(id);
        if (!text.trim() || message?.is_user || (message?.is_system && !isManagedHidden)) return;
        floors.set(id, {
            id,
            fingerprint: getHash(`${id}|${message?.swipe_id ?? message?.swipeId ?? ''}|${text}`),
            hidden: !!message?.is_system || isManagedHidden,
            summaryState: 'missing',
            summarySources: [],
            coveredBy: [],
            tableState: 'none',
            tableDraftCount: 0,
            tableAppliedCount: 0,
            vectorState: state.vectorMemory?.enabled ? (state.vectorMemory?.dirty ? 'pending' : 'missing') : 'off',
            vectorRecordCount: 0,
        });
    });

    const graph = resolveSummaryGraph(state);
    const coveredHashes = graph.coveredStoryHashes;
    const blockIdsByHash = new Map();
    for (const block of state.blocks || []) {
        if (block.isGeneratedSummary) continue;
        const ids = sourceIds(block);
        if (block?.hash) blockIdsByHash.set(block.hash, ids);
        addToFloors(floors, ids, floor => {
            if (block.sourceKind !== 'raw' && floor.summaryState === 'missing') {
                floor.summaryState = coveredHashes.has(block.hash) ? 'covered' : 'saved';
            }
            if (block.sourceKind !== 'raw' && coveredHashes.has(block.hash)) floor.summaryState = 'covered';
            addUnique(floor.summarySources, block.sourceKind === 'raw' ? '正文掃描' : '摘要塊');
        });
    }

    for (const summary of state.storySummaries || []) {
        if (!getSummaryStatus(state, summary,graph).valid) continue;
        addToFloors(floors, summarySourceFloors(state, summary, graph), floor => {
            floor.summaryState = coveredHashes.has(summary?.hash) ? 'covered' : 'saved';
            addUnique(floor.summarySources, summary?.sourceKind === 'backfill' ? '補課摘要' : '已儲存摘要');
        });
    }

    for (const stage of [...(state.stageSummaries || []), ...(state.epicSummaries || [])]) {
        if (!getSummaryStatus(state, stage,graph).valid) continue;
        const ids = new Set(summarySourceFloors(state, stage, graph));
        for (const hash of stage?.sourceHashes || []) {
            for (const id of blockIdsByHash.get(hash) || []) ids.add(id);
        }
        addToFloors(floors, [...ids], floor => {
            floor.summaryState = 'covered';
            addUnique(floor.coveredBy, stage?.title || '階段總結');
        });
    }

    for (const draft of state.drafts || []) {
        addToFloors(floors, sourceIds(draft), floor => {
            if (floor.summaryState === 'missing') floor.summaryState = 'draft';
            addUnique(floor.summarySources, draft?.trigger === 'auto' ? '自動草稿' : '待確認草稿');
        });
    }

    for (const draft of state.tableDatabase?.editDrafts || []) {
        addToFloors(floors, sourceIds(draft), floor => {
            floor.tableState = floor.tableState === 'applied' ? 'applied' : 'draft';
            floor.tableDraftCount += 1;
        });
    }
    for (const history of state.tableDatabase?.history || []) {
        if (!history?.appliedAt) continue;
        addToFloors(floors, sourceIds(history), floor => {
            floor.tableState = 'applied';
            floor.tableAppliedCount += 1;
        });
    }

    for (const record of state.vectorMemory?.records || []) {
        addToFloors(floors, sourceIds(record), floor => {
            floor.vectorState = state.vectorMemory?.dirty ? 'pending' : 'indexed';
            floor.vectorRecordCount += 1;
        });
    }

    // 開場白 without a summary of its own is recorded with the first reply, so it is never a gap.
    const opening = openingFloors(Array.isArray(messages) ? messages : [], { hidden: hiddenIds });
    const firstReply = [...floors.values()].filter(floor => !opening.includes(floor.id) && floor.id > (opening.at(-1) ?? -1))
        .sort((a, b) => a.id - b.id)[0];
    for (const id of opening) {
        const floor = floors.get(id);
        if (!floor || floor.summaryState !== 'missing') continue;
        if (firstReply && firstReply.summaryState !== 'missing') {
            floor.summaryState = firstReply.summaryState;
            addUnique(floor.summarySources, '隨第一輪記下');
        } else {
            floors.delete(id);
        }
    }

    const records = [...floors.values()].sort((a, b) => a.id - b.id);
    const count = predicate => records.filter(predicate).length;
    const summarized = count(floor => ['saved', 'covered'].includes(floor.summaryState));
    const covered = count(floor => floor.summaryState === 'covered');
    const missing = count(floor => floor.summaryState === 'missing');
    const summaryDrafts = count(floor => floor.summaryState === 'draft');
    const latestReady = records.filter(floor => ['saved', 'covered'].includes(floor.summaryState)).at(-1)?.id ?? null;
    const firstMissing = records.find(floor => floor.summaryState === 'missing')?.id ?? null;
    const storySummaries = state.storySummaries || [];
    const stageSummaries = state.stageSummaries || [];
    const storyMaterials = new Map();
    for (const block of state.blocks || []) {
        if (block?.hash && block?.type === 'story' && block?.sourceKind !== 'raw') storyMaterials.set(block.hash, block);
    }
    for (const summary of storySummaries) {
        if (summary?.hash) storyMaterials.set(summary.hash, summary);
    }
    const coveredStoryCount = [...storyMaterials.keys()].filter(hash => coveredHashes.has(hash)).length;
    const uncoveredStoryCount = Math.max(0, storyMaterials.size - coveredStoryCount);
    const coveredStageHashes = graph.coveredStageHashes;
    const uncoveredStageCount = stageSummaries.filter(summary => summary?.hash && !coveredStageHashes.has(summary.hash)).length;

    return {
        records,
        byId: floors,
        latest: records.at(-1) || null,
        aggregates: {
            total: records.length,
            summarized,
            covered,
            missing,
            summaryDrafts,
            hidden: count(floor => floor.hidden),
            tableDrafts: count(floor => floor.tableState === 'draft'),
            tableApplied: count(floor => floor.tableState === 'applied'),
            vectorIndexed: count(floor => floor.vectorState === 'indexed'),
            latestFloor: records.at(-1)?.id ?? null,
            latestReadyFloor: latestReady,
            firstMissingFloor: firstMissing,
            storySummaryCount: storyMaterials.size,
            stageSummaryCount: stageSummaries.length,
            epicSummaryCount: (state.epicSummaries || []).length,
            coveredStoryCount,
            uncoveredStoryCount,
            uncoveredStageCount,
            pendingDraftCount: (state.drafts || []).length,
            activeTaskCount: (state.taskQueue || []).filter(task => ['queued', 'running'].includes(task?.status)).length,
        },
    };
}

export function createMemoryOrchestrationPlan(index, state = {}, { busy = false, stageMaterialCount } = {}) {
    const stats = index?.aggregates || {};
    const latest = index?.latest || null;
    const mode = state.turnSummary?.processingMode || 'both';
    const needsSummary = !!latest && latest.summaryState === 'missing' && mode !== 'table';
    const needsTable = !!latest && latest.tableState === 'none' && mode !== 'summary'
        && !!state.tableDatabase?.enabled && (state.tableDatabase?.tables || []).length > 0;
    const turnAlreadyProcessed = Number(state.turnSummary?.lastProcessedMessageId) === Number(latest?.id);
    const progress = stats.storySummaryCount
        ? Math.max(0, Math.min(100, Math.round((stats.coveredStoryCount / stats.storySummaryCount) * 100)))
        : 0;
    const actions = {
        captureInline: !!latest && (!!state.inlineGeneration?.summaryEnabled || !!state.inlineGeneration?.tableEnabled),
        processLatestTurn: !busy && !!state.turnSummary?.auto && !turnAlreadyProcessed && needsSummary,
        processLatestTableOnly: !busy && !!state.turnSummary?.auto && !turnAlreadyProcessed && !needsSummary && needsTable,
        runStageAutomation: !busy && !!state.automation?.enabled && (stageMaterialCount ?? stats.uncoveredStoryCount) > 0,
        balanceHiddenFloors: !!state.autoHideRecent?.enabled,
        refreshVectorIndex: !!state.vectorMemory?.enabled && !!state.vectorMemory?.dirty && state.vectorMemory?.autoIndex !== false,
    };

    let recommendation;
    if (stats.pendingDraftCount > 0) {
        recommendation = { stateLabel: '等待確認', statusLabel: `${stats.pendingDraftCount} 條待辦`, title: '先確認剛生成的內容', copy: '確認後，編排器會繼續安排下一步。', kind: 'nav', target: 'drafts', buttonLabel: '檢視待確認', icon: 'fa-inbox', progress };
    } else if (stats.activeTaskCount > 0 || busy) {
        recommendation = { stateLabel: '正在處理', statusLabel: `${Math.max(1, stats.activeTaskCount || 0)} 個任務`, title: '正在整理這段劇情', copy: '完成後會自動更新樓層記憶狀態。', kind: 'nav', target: 'drafts', buttonLabel: '檢視任務進度', icon: 'fa-list-check', progress };
    } else if (state.workflowMode === 'generic' && stats.storySummaryCount === 0) {
        recommendation = { stateLabel: '舊聊天補課', statusLabel: stats.latestFloor === null ? '等待正文' : `第 ${stats.latestFloor} 樓`, title: '給舊聊天補上記憶', copy: '先選擇要整理的樓層範圍。', kind: 'nav', target: 'settings', buttonLabel: '設定補課範圍', icon: 'fa-box-archive', progress };
    } else if (stats.storySummaryCount === 0) {
        recommendation = { stateLabel: '等待掃描', statusLabel: stats.latestFloor === null ? '準備開始' : `${stats.missing} 樓待識別`, title: '建立第一段劇情記憶', copy: '掃描後，剪輯臺會接管後續編排。', kind: 'action', target: 'scan', buttonLabel: '掃描當前聊天', icon: 'fa-magnifying-glass', progress: 0 };
    } else if (stats.missing > 0) {
        const firstMissing = Number.isInteger(Number(stats.firstMissingFloor)) ? `最早第 ${stats.firstMissingFloor} 樓` : '存在未整理樓層';
        recommendation = { stateLabel: '記憶缺口', statusLabel: `${stats.missing} 樓待補`, title: '先補齊漏掉的助手樓層', copy: `${firstMissing}；補齊後再生成階段總結。`, kind: 'nav', target: 'preview', buttonLabel: '補寫缺失摘要', icon: 'fa-triangle-exclamation', progress };
    } else if (stats.uncoveredStoryCount > 0) {
        recommendation = { stateLabel: '等待整理', statusLabel: `${stats.uncoveredStoryCount} 條摘要`, title: '整理下一段長期記憶', copy: '把尚未覆蓋的劇情摘要整理成階段記憶。', kind: 'action', target: 'generate-stage', buttonLabel: '生成階段總結', icon: 'fa-wand-magic-sparkles', progress };
    } else if (stats.uncoveredStageCount >= 2) {
        recommendation = { stateLabel: '階段已整理', statusLabel: `${stats.uncoveredStageCount} 段可彙總`, title: '把階段記憶串成時間線', copy: '已有多段階段記憶，可以繼續壓縮。', kind: 'action', target: 'generate-epic', buttonLabel: '生成多次總結', icon: 'fa-layer-group', progress: 100 };
    } else {
        recommendation = { stateLabel: '編排正常', statusLabel: stats.latestReadyFloor === null ? '等待記憶' : `已整理至 ${stats.latestReadyFloor} 樓`, title: '繼續剪輯這段劇情', copy: stats.missing > 0 ? `還有 ${stats.missing} 樓等待識別。` : '現有記憶已經同步。', kind: 'action', target: 'scan', buttonLabel: '掃描最新劇情', icon: 'fa-magnifying-glass', progress: 100 };
    }

    return { actions, recommendation, progress };
}
