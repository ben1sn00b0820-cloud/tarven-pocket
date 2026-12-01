import {activeStoryCoverage, isMemoryCurrent} from '../memory/story-state.js';
import {resolveSummaryGraph, getSummaryStatus, summarySourceFloors} from '../memory/summary-provenance.js';
import {inspectSummaryMaterials} from '../summary/material-quality.js';
import {openingFloors} from '../shared/opening.js';
export function createSummaryBackfillController({
    query,
    getIsBusy,
    getState,
    summarySources,
    getContext,
    getFallbackChat,
    parseList,
    stripConfiguredTags,
    extractConfiguredTagBlocks,
    stripPostProcessNoise,
    unique,
    getHash,
    getMessageVariantKey,
    getFiniteMessageIds,
    formatSourceRange,
    getSourceStart,
    getSourceEnd,
    blockTypes,
    defaultAutomation,
    defaultMissingSummaryPrompt,
    buildStoryUserPrompt,
    buildStageSystemPrompt,
    buildTurnReferenceSystemPrompt,
    createDraft,
    enqueueSummaryTask,
    parseMessageRangeInput,
    saveState,
    renderWorkbenchScope,
    workbenchRenderScopes,
    toastr,
    confirmDanger,
    confirm,
}) {
    function makeBackfillBatchMetadata(blocks, index, total) {
        const sourceMessageIds = blocks.map(block => block.messageId).filter(Number.isFinite);
        const batchIndex = index + 1;
        const sourceRange = formatSourceRange(sourceMessageIds);
        return {
            batchIndex,
            batchTotal: total,
            sourceRange,
            sourceStart: getSourceStart(sourceMessageIds),
            sourceEnd: getSourceEnd(sourceMessageIds),
            sourceSortKey: getSourceStart(sourceMessageIds),
            suggestedTitle: `舊正文補課 第${batchIndex}批（${sourceRange}）`,
            lockTitle: true,
            sourceKind: 'backfill',
            trigger: 'backfill',
        };
    }

    function buildBackfillBatches(options = {}) {
        const state = getState();
        const sourceChat = getContext().chat || getFallbackChat() || [];
        const excludeTags = parseList(state.scanRules.excludeTags);
        const includeHidden = state.scanRules.includeHidden !== false;
        const batchSize = Math.max(1, Number(state.automation.backfillBatchSize || defaultAutomation.backfillBatchSize));
        const rangeIds = options.rangeIds instanceof Set ? options.rangeIds : null;
        summarySources?.refresh(state);
        const covered = new Set([
            ...activeStoryCoverage(state),
            ...state.storySummaries.filter(summary=>isMemoryCurrent(state,summary)).flatMap(summary => summary.sourceHashes || []),
        ]);
        const coveredMessageIds = new Set(state.storySummaries.filter(summary=>isMemoryCurrent(state,summary)).flatMap(summary => getFiniteMessageIds(summary.sourceMessageIds || [])));
        const rawBlocks = [];

        sourceChat.forEach((message, messageId) => {
            if (rangeIds && !rangeIds.has(messageId)) {
                return;
            }
            if (!message?.mes || (message.is_system && !includeHidden)) {
                return;
            }
            const text = stripConfiguredTags(message.mes, excludeTags).trim();
            if (!text) {
                return;
            }
            const hash = getHash(`backfill|${messageId}|${text}`);
            if (covered.has(hash) || coveredMessageIds.has(messageId)) {
                return;
            }
            rawBlocks.push({
                hash,
                type: blockTypes.STORY,
                messageId,
                blockIndex: 0,
                title: message.is_user ? `使用者 #${messageId}` : `助手 #${messageId}`,
                content: text,
                sourceKind: 'raw',
            });
        });

        const batches = [];
        for (let index = 0; index < rawBlocks.length; index += batchSize) {
            batches.push({ blocks: rawBlocks.slice(index, index + batchSize) });
        }
        const total = batches.length;
        batches.forEach((batch, index) => {
            batch.metadata = makeBackfillBatchMetadata(batch.blocks, index, total);
        });
        return batches;
    }

    function getConfiguredSummaryTags(state = getState()) {
        const nonSummaryTags = new Set(['content', 'thinking', 'think', 'reasoning', 'tableedit', 'tablethink', 'rpevents', 'rpstate']);
        const scanSummaryTags = parseList(state.scanRules.includeTags)
            .filter(tag => tag && !nonSummaryTags.has(String(tag).trim().toLowerCase()));
        return unique([
            ...scanSummaryTags,
            ...parseList(state.vectorMemory?.summaryTags || ''),
            'bakemono',
            'summaryDraft',
        ].filter(tag => tag && !nonSummaryTags.has(String(tag).trim().toLowerCase())));
    }

    function messageHasConfiguredSummary(message, state = getState()) {
        return extractConfiguredTagBlocks(message?.mes || '', getConfiguredSummaryTags(state))
            .some(block => !inspectSummaryMaterials([block]).invalid.length);
    }

    function buildMissingSummaryTargets(options = {}) {
        const state = getState();
        const sourceChat = getContext().chat || getFallbackChat() || [];
        const includeHidden = state.scanRules.includeHidden !== false;
        const rangeIds = options.rangeIds instanceof Set ? options.rangeIds : null;
        const excludeTags = unique([...parseList(state.scanRules.excludeTags), ...getConfiguredSummaryTags(state)]);
        summarySources?.refresh(state);
        const graph = resolveSummaryGraph(state);
        const rememberedFloors = new Set(graph.nodes.filter(node => node.saved
            && getSummaryStatus(state, node, graph).valid && !inspectSummaryMaterials([node]).invalid.length)
            .flatMap(node => summarySourceFloors(state, node, graph)));
        const pending = [
            ...state.drafts.filter(draft => !draft.metadata?.inputError && !inspectSummaryMaterials([draft]).invalid.length),
            ...state.taskQueue.filter(task => ['queued', 'running'].includes(task.status)),
        ].filter(item => item.kind === blockTypes.STORY);
        const existingSourceHashes = new Set();
        for (const item of pending) {
            const snapshot = item.metadata?.inputSnapshot;
            if (snapshot && summarySources?.validate) {
                try {
                    summarySources.validate(snapshot, state);
                    for (const id of summarySourceFloors(state, { provenance: snapshot }, graph)) rememberedFloors.add(id);
                } catch { /* Stale pending work must not hide a missing floor. */ }
            } else {
                // Missing-summary tasks bind exact source hashes; completed/failed tasks are not coverage.
                for (const hash of item.sourceHashes || []) existingSourceHashes.add(hash);
            }
        }
        const targets = [];
        // 開場白 is recorded with the first reply, so the floor index never counts it as missing; neither does 補寫,
        // unless the range names it.
        const pluginHidden = new Set([...(state.hiddenMessageIds || []), ...(state.customHiddenMessageIds || []),
            ...(state.autoHideRecent?.managedMessageIds || [])].map(Number));
        const opening = new Set(openingFloors(sourceChat, { hidden: pluginHidden }));

        sourceChat.forEach((message, messageId) => {
            if (rangeIds && !rangeIds.has(messageId)) {
                return;
            }
            if (!message?.mes || message.is_user || (message.is_system && !includeHidden)) {
                return;
            }
            if (opening.has(messageId) && !rangeIds) {
                return;
            }
            if (rememberedFloors.has(messageId) || messageHasConfiguredSummary(message, state)) {
                return;
            }
            const rawText = String(message.mes || '');
            const cleaned = stripConfiguredTags(stripPostProcessNoise(rawText), excludeTags).trim();
            if (!cleaned) {
                return;
            }
            const sourceHash = getHash(`missing-summary|${messageId}|${getMessageVariantKey(message)}|${cleaned}`);
            if (existingSourceHashes.has(sourceHash)) {
                return;
            }
            targets.push({
                hash: sourceHash,
                type: blockTypes.STORY,
                messageId,
                blockIndex: 0,
                title: `助手 #${messageId}`,
                content: cleaned,
                sourceKind: 'missing_summary',
                targetMessageHash: getHash(rawText),
            });
        });

        return targets;
    }

    function buildMissingSummaryBatches(targets, batchSize) {
        const size = Math.max(1, Number(batchSize || 1));
        const batches = [];
        for (let index = 0; index < targets.length; index += size) {
            const blocks = targets.slice(index, index + size);
            const ids = blocks.map(block => block.messageId).filter(Number.isFinite);
            batches.push({
                blocks,
                metadata: {
                    batchIndex: batches.length + 1,
                    batchTotal: Math.ceil(targets.length / size),
                    sourceRange: formatSourceRange(ids),
                    sourceStart: getSourceStart(ids),
                    sourceEnd: getSourceEnd(ids),
                    sourceSortKey: getSourceStart(ids),
                    sourceKind: 'missing_summary_batch',
                    trigger: 'missing_summary',
                },
            });
        }
        return batches;
    }

    function buildMissingSummaryBatchPrompt(blocks, metadata = {}, state = getState()) {
        const basePrompt = state.generationPrompts?.missing || defaultMissingSummaryPrompt;
        const template = String(basePrompt || '').trim();
        const blockText = blocks.map(block => [
            `===樓層#${block.messageId}===`,
            block.content,
            `===樓層#${block.messageId}結束===`,
        ].join('\n')).join('\n\n');
        const sourceStart = getSourceStart(blocks.map(block => block.messageId));
        const sourceEnd = getSourceEnd(blocks.map(block => block.messageId));
        const replacements = {
            blocks: blockText,
            batchIndex: metadata.batchIndex ?? '',
            batchTotal: metadata.batchTotal ?? '',
            sourceRange: metadata.sourceRange || formatSourceRange(blocks.map(block => block.messageId)),
            startFloor: Number.isFinite(sourceStart) && sourceStart < Number.MAX_SAFE_INTEGER ? sourceStart : '未知',
            endFloor: Number.isFinite(sourceEnd) && sourceEnd < Number.MAX_SAFE_INTEGER ? sourceEnd : '未知',
            suggestedTitle: metadata.suggestedTitle || '補寫缺失摘要',
        };
        let rendered = template || defaultMissingSummaryPrompt;
        const hadBlocksPlaceholder = rendered.includes('{{blocks}}');
        for (const [key, value] of Object.entries(replacements)) {
            rendered = rendered.replaceAll(`{{${key}}}`, String(value));
        }
        if (!hadBlocksPlaceholder) {
            rendered = `${rendered}\n\n待補寫樓層：\n${blockText}`;
        }
        return rendered.trim();
    }

    async function rebuildMissingTask(task) {
        const state = getState();
        const sourceChat = getContext().chat || getFallbackChat() || [];
        const completed = new Set((task.metadata?.completedMessageIds || []).map(Number));
        const targets = (task.metadata?.missingTargets || []).filter(target => !completed.has(Number(target.messageId)));
        if (!targets.length) throw new Error('這一批已沒有缺失樓層，請檢查草稿箱。');
        const excludeTags = unique([...parseList(state.scanRules.excludeTags), ...getConfiguredSummaryTags(state)]);
        const blocks = targets.map(target => {
            const raw = String(sourceChat[target.messageId]?.mes || '');
            if (!raw || !target.targetMessageHash || getHash(raw) !== target.targetMessageHash) {
                throw new Error(`第 ${target.messageId} 樓正文已變化，請重新選擇缺失樓層補寫。`);
            }
            const content = stripConfiguredTags(stripPostProcessNoise(raw), excludeTags).trim();
            if (!content) throw new Error(`第 ${target.messageId} 樓沒有可補寫的正文。`);
            return { ...target, type: blockTypes.STORY, content };
        });
        const ids = blocks.map(block => block.messageId);
        const metadata = { ...task.metadata, missingTargets: targets,
            sourceRange: formatSourceRange(ids), sourceStart: getSourceStart(ids),
            sourceEnd: getSourceEnd(ids), sourceSortKey: getSourceStart(ids) };
        return { prompt: buildMissingSummaryBatchPrompt(blocks, metadata, state),
            systemPrompt: await buildTurnReferenceSystemPrompt(blocks, 'summary', state),
            sourceHashes: blocks.map(block => block.hash), sourceMessageIds: ids, metadata };
    }

    function createMissingSummaryDraftFromBatchItem(item, task) {
        return createDraft({
            kind: blockTypes.STORY,
            content: item.content,
            sourceHashes: [item.target.hash],
            sourceMessageIds: [item.target.messageId],
            prompt: task.prompt,
            trigger: task.trigger || 'missing_summary',
            metadata: {
                ...(task.metadata || {}),
                sourceKind: 'missing_summary',
                sourceRange: formatSourceRange([item.target.messageId]),
                sourceSortKey: item.target.messageId,
                targetMessageId: item.target.messageId,
                targetMessageHash: item.target.targetMessageHash,
                appendMode: 'missing_summary',
                suggestedTitle: `補寫摘要 #${item.target.messageId}`,
                missingBatchTaskId: task.id,
                missingBatchRange: task.metadata?.sourceRange || '',
                missingBatchIndex: task.metadata?.batchIndex || '',
                missingBatchTotal: task.metadata?.batchTotal || '',
            },
        });
    }

    function getBatchSummaryRangeIdsFromUi() {
        const raw = String(query('#bakemono-memory-batch-summary-range').val() || '').trim();
        if (!raw) {
            return { ids: null, invalid: [] };
        }
        const parsed = parseMessageRangeInput(raw);
        return { ids: new Set(parsed.ids), invalid: parsed.invalid || [] };
    }

    function readBatchSummarySettingsFromUi(state = getState()) {
        const input = query('#bakemono-memory-batch-summary-size');
        if (input.length) {
            state.automation.backfillBatchSize = Math.max(1, Number(input.val() || state.automation.backfillBatchSize || defaultAutomation.backfillBatchSize));
            saveState();
        }
        return state;
    }

    async function generateBatchSummaryQueue() {
        readBatchSummarySettingsFromUi();
        const mode = String(query('#bakemono-memory-batch-summary-mode').val() || 'missing');
        const { ids, invalid } = getBatchSummaryRangeIdsFromUi();
        if (invalid.length) {
            toastr.warning(`這些範圍沒有識別：${invalid.join(', ')}`);
        }
        if (mode === 'backfill') {
            await generateBackfillQueue({ rangeIds: ids });
            return;
        }
        await generateMissingSummaryQueue({ rangeIds: ids });
    }

    async function generateMissingSummaryQueue(options = {}) {
        if (getIsBusy()) {
            toastr?.info?.('上一個任務還在進行，完成後再試。');
            return;
        }

        const state = getState();
        const targets = buildMissingSummaryTargets(options);
        if (!targets.length) {
            renderWorkbenchScope(workbenchRenderScopes.SUMMARY, '沒有找到缺失摘要的助手樓層。');
            toastr.info('沒有找到缺失摘要的助手樓層。');
            return;
        }

        const batchSize = Math.max(1, Number(state.automation.backfillBatchSize || defaultAutomation.backfillBatchSize));
        const batches = buildMissingSummaryBatches(targets, batchSize);
        const confirmed = await confirmDanger(
            `補寫 ${targets.length} 個缺失摘要？`,
            [
                `將按每批 ${batchSize} 樓加入 ${batches.length} 個批次任務。`,
                `預計最多呼叫 ${batches.length} 次生成 API，而不是 ${targets.length} 次。`,
                '每個批次會返回多個樓層摘要；外掛會拆成逐樓草稿，確認儲存後才會追加回原正文。',
                `範圍：${formatSourceRange(targets.map(block => block.messageId))}`,
            ],
        );
        if (!confirmed) {
            renderWorkbenchScope(workbenchRenderScopes.SUMMARY, '已取消補寫缺失摘要。');
            return;
        }

        for (const [index, batch] of batches.entries()) {
            const prompt = buildMissingSummaryBatchPrompt(batch.blocks, batch.metadata, state);
            enqueueSummaryTask({
                kind: blockTypes.STORY,
                label: `補寫缺失摘要 第 ${index + 1}/${batches.length} 批（${batch.metadata.sourceRange}）`,
                prompt,
                systemPrompt: await buildTurnReferenceSystemPrompt(batch.blocks, 'summary', state),
                sourceHashes: batch.blocks.map(block => block.hash),
                sourceMessageIds: batch.blocks.map(block => block.messageId),
                trigger: 'missing_summary_batch',
                metadata: {
                    ...batch.metadata,
                    appendMode: 'missing_summary_batch',
                    missingTargets: batch.blocks.map(block => ({
                        hash: block.hash,
                        messageId: block.messageId,
                        targetMessageHash: block.targetMessageHash,
                        title: block.title,
                    })),
                },
            });
        }
        renderWorkbenchScope(workbenchRenderScopes.SUMMARY, `已加入 ${batches.length} 個缺失摘要批次任務。`);
        toastr.success(`已加入 ${batches.length} 個補寫批次任務。`);
    }

    async function generateBackfillQueue(options = {}) {
        if (getIsBusy()) {
            toastr?.info?.('上一個任務還在進行，完成後再試。');
            return;
        }

        const batches = buildBackfillBatches(options);
        if (!batches.length) {
            renderWorkbenchScope(workbenchRenderScopes.SUMMARY, '沒有找到可補課的舊正文。');
            toastr.info('沒有找到可補課的舊正文。');
            return;
        }

        const confirmed = await confirm([
            `將按 ${batches.length} 批加入舊正文摘要任務。`,
            '佇列會逐個生成草稿，生成後仍需要你確認儲存。',
            '繼續嗎？',
        ].join('\n'));
        if (!confirmed) {
            return;
        }

        for (const [index, batch] of batches.entries()) {
            const prompt = buildStoryUserPrompt(batch.blocks, batch.metadata);
            enqueueSummaryTask({
                kind: blockTypes.STORY,
                label: `舊正文補課 ${index + 1}/${batches.length}`,
                prompt,
                systemPrompt: buildStageSystemPrompt(),
                sourceHashes: batch.blocks.map(block => block.hash),
                sourceMessageIds: batch.blocks.map(block => block.messageId),
                trigger: 'backfill',
                metadata: {...batch.metadata,inputSnapshot:summarySources?.capture(batch.blocks)},
            });
        }
        renderWorkbenchScope(workbenchRenderScopes.SUMMARY, `已加入 ${batches.length} 箇舊正文補課任務。`);
    }

    return {
        rebuildMissingTask,
        buildBackfillBatches,
        buildMissingSummaryBatches,
        buildMissingSummaryBatchPrompt,
        buildMissingSummaryTargets,
        createMissingSummaryDraftFromBatchItem,
        generateBackfillQueue,
        generateBatchSummaryQueue,
        generateMissingSummaryQueue,
        getConfiguredSummaryTags,
        makeBackfillBatchMetadata,
        messageHasConfiguredSummary,
        readBatchSummarySettingsFromUi,
    };
}
