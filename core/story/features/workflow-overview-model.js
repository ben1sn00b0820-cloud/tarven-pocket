import {resolveSummaryGraph} from '../memory/summary-provenance.js';
export function createWorkflowOverviewModel({
    getState,
    getChat,
    getContext,
    buildFloorMemoryIndex,
    createMemoryOrchestrationPlan,
    memoryStrategies,
    workflowModes,
    stageSourceModes,
    getStageSourceMode,
    getUnsummarizedStoryBlocks,
    getIsBusy,
    isTaskQueueRunning,
    logWarning,
}) {
    function getMemoryStrategyLabel(strategy = getState().memoryStrategy) {
        return strategy === memoryStrategies.GENERIC ? '補課摘要會臨時注入' : '普通摘要不重複注入';
    }

    function getWorkflowModeLabel(mode = getState().workflowMode) {
        if (mode === workflowModes.GENERIC) return '摘要存在外掛裡';
        if (mode === workflowModes.MIXED) return '高階自定義';
        return '摘要寫在回覆裡';
    }

    function getStageSourceModeLabel(mode = getStageSourceMode()) {
        const labels = {
            [stageSourceModes.SUMMARIES]: '讀取已有摘要',
            [stageSourceModes.BACKFILL]: '僅讀取外掛已儲存摘要',
            [stageSourceModes.RAW]: '直接讀取正文',
            [stageSourceModes.MIXED]: '摘要和正文都讀',
            [stageSourceModes.AUTO]: '自動選擇',
        };
        return labels[mode] || labels[stageSourceModes.SUMMARIES];
    }

    function getLegacyOverviewRecommendation(state = getState()) {
        const storySummaries = Array.isArray(state.storySummaries) ? state.storySummaries : [];
        const stageSummaries = Array.isArray(state.stageSummaries) ? state.stageSummaries : [];
        const drafts = Array.isArray(state.drafts) ? state.drafts : [];
        const taskQueue = Array.isArray(state.taskQueue) ? state.taskQueue : [];
        const {coveredStoryHashes,coveredStageHashes} = resolveSummaryGraph(state);
        const coveredStoryCount = storySummaries.filter(summary => summary?.hash && coveredStoryHashes.has(summary.hash)).length;
        const uncoveredStoryCount = Math.max(0, storySummaries.length - coveredStoryCount);
        const uncoveredStageCount = stageSummaries.filter(summary => summary?.hash && !coveredStageHashes.has(summary.hash)).length;
        const activeTaskCount = taskQueue.filter(task => ['queued', 'running'].includes(task?.status)).length;
        const progress = storySummaries.length
            ? Math.max(0, Math.min(100, Math.round((coveredStoryCount / storySummaries.length) * 100)))
            : 0;

        if (drafts.length) {
            return {
                stateLabel: '等待確認',
                statusLabel: `${drafts.length.toLocaleString()} 條待辦`,
                title: '先確認剛生成的內容',
                copy: '生成結果還沒有寫入長期記憶，確認後再繼續整理。',
                kind: 'nav',
                target: 'drafts',
                buttonLabel: '檢視待確認',
                icon: 'fa-inbox',
                progress,
            };
        }

        if (activeTaskCount) {
            return {
                stateLabel: '正在處理',
                statusLabel: `${activeTaskCount.toLocaleString()} 個任務`,
                title: '檢視正在處理的任務',
                copy: '任務會在後臺繼續執行，可以到待確認頁檢視進度。',
                kind: 'nav',
                target: 'drafts',
                buttonLabel: '檢視任務進度',
                icon: 'fa-list-check',
                progress,
            };
        }

        if ((state.workflowMode || workflowModes.BAKEMONO) === workflowModes.GENERIC) {
            const currentFloor = Math.max(0, (Array.isArray(getChat()) ? getChat().length : 1) - 1);
            return {
                stateLabel: '舊聊天補課',
                statusLabel: `${currentFloor.toLocaleString()} 樓`,
                title: '給舊聊天補上記憶',
                copy: '先選擇要整理的樓層範圍，再讓剪輯臺分批處理。',
                kind: 'nav',
                target: 'settings',
                buttonLabel: '設定補課範圍',
                icon: 'fa-box-archive',
                progress,
            };
        }

        if (!storySummaries.length) {
            return {
                stateLabel: '新聊天',
                statusLabel: '準備開始',
                title: '建立第一段劇情記憶',
                copy: '還沒有找到劇情摘要，先掃描一次當前聊天。',
                kind: 'action',
                target: 'scan',
                buttonLabel: '掃描當前聊天',
                icon: 'fa-magnifying-glass',
                progress: 0,
            };
        }

        if (uncoveredStoryCount) {
            return {
                stateLabel: '已有摘要',
                statusLabel: `${uncoveredStoryCount.toLocaleString()} 條待整理`,
                title: '整理下一段長期記憶',
                copy: `${uncoveredStoryCount.toLocaleString()} 條劇情摘要還沒有進入階段記憶。`,
                kind: 'action',
                target: 'generate-stage',
                buttonLabel: '生成階段總結',
                icon: 'fa-wand-magic-sparkles',
                progress,
            };
        }

        if (uncoveredStageCount >= 2) {
            return {
                stateLabel: '階段已整理',
                statusLabel: `${uncoveredStageCount.toLocaleString()} 段可彙總`,
                title: '把階段記憶串成時間線',
                copy: '已有多段階段記憶，可以繼續生成一份多次總結。',
                kind: 'action',
                target: 'generate-epic',
                buttonLabel: '生成多次總結',
                icon: 'fa-layer-group',
                progress: 100,
            };
        }

        return {
            stateLabel: '進度正常',
            statusLabel: '已經同步',
            title: '繼續整理這段劇情',
            copy: '已識別的摘要都已收入長期記憶，可以掃描最新樓層。',
            kind: 'action',
            target: 'scan',
            buttonLabel: '掃描最新劇情',
            icon: 'fa-magnifying-glass',
            progress: 100,
        };
    }

    function getCurrentFloorMemoryIndex(state = getState()) {
        const context = getContext();
        return buildFloorMemoryIndex({
            messages: context?.chat || getChat() || [],
            state,
        });
    }

    function getMemoryOrchestrationPlan(state = getState(), index = getCurrentFloorMemoryIndex(state)) {
        return createMemoryOrchestrationPlan(index, state, {
            busy: getIsBusy() || isTaskQueueRunning(),
            stageMaterialCount: getUnsummarizedStoryBlocks().length,
        });
    }

    function getOverviewRecommendation(state = getState(), index = getCurrentFloorMemoryIndex(state)) {
        try {
            return getMemoryOrchestrationPlan(state, index).recommendation;
        } catch (error) {
            logWarning('[BakemonoMemory] floor memory planning failed, using summary fallback', error);
            return getLegacyOverviewRecommendation(state);
        }
    }

    function getOverviewHealth(floorStats, state = getState()) {
        if (!state.injection?.enabled) {
            return { badge: '注入關閉', title: '長期記憶暫未注入', copy: '已儲存內容仍保留在檔案中，不會發送給模型。', tone: 'paused' };
        }
        if (floorStats.pendingDraftCount) {
            return { badge: `${floorStats.pendingDraftCount.toLocaleString()} 條待確認`, title: '有內容等待確認', copy: '草稿尚未寫入長期記憶，現有已確認內容仍正常注入。', tone: 'attention' };
        }
        if (floorStats.activeTaskCount || getIsBusy() || isTaskQueueRunning()) {
            return { badge: '正在處理', title: '記憶正在整理', copy: '後臺任務完成後，這裡的覆蓋狀態會自動更新。', tone: 'working' };
        }
        if (!floorStats.total) {
            return { badge: '等待正文', title: '等待聊天內容', copy: '當前聊天還沒有可整理的助手正文。', tone: 'idle' };
        }
        if (!floorStats.summarized) {
            return { badge: '等待摘要', title: '尚未建立摘要記憶', copy: `${floorStats.missing.toLocaleString()} 樓正文還沒有摘要。劇情狀態單獨記錄，不受影響。`, tone: 'attention' };
        }
        if (floorStats.missing) {
            const firstMissing = Number.isInteger(Number(floorStats.firstMissingFloor))
                ? `最早是第 ${Number(floorStats.firstMissingFloor).toLocaleString()} 樓，`
                : '';
            return { badge: '發現缺口', title: `有 ${floorStats.missing.toLocaleString()} 樓還沒有摘要`, copy: `${firstMissing}先補寫，再整理成階段總結。`, tone: 'attention' };
        }
        return { badge: '已同步', title: '記憶都跟上了', copy: '所有助手樓層都已有摘要。', tone: 'healthy' };
    }

    function getWorkflowStatusText(state = getState(), stats, uncoveredStory = 0) {
        if (state.workflowMode === workflowModes.GENERIC) {
            return `摘要存在外掛裡：未被階段總結覆蓋的摘要會注入。當前注入普通摘要 ${stats.story} 個，待壓縮摘要 ${uncoveredStory} 個。`;
        }
        if (state.workflowMode === workflowModes.MIXED) {
            return '高階自定義：請先確認掃描預覽和階段材料來源，再生成總結。';
        }
        return uncoveredStory
            ? `摘要寫在回覆裡：普通摘要已在聊天上下文中，不重複注入。當前有 ${uncoveredStory} 個摘要可用於生成階段總結。`
            : '摘要寫在回覆裡：適合配合正文摘要正則使用，普通摘要不重複佔用 token。';
    }

    return {
        getCurrentFloorMemoryIndex,
        getMemoryOrchestrationPlan,
        getMemoryStrategyLabel,
        getOverviewHealth,
        getOverviewRecommendation,
        getStageSourceModeLabel,
        getWorkflowModeLabel,
        getWorkflowStatusText,
    };
}
