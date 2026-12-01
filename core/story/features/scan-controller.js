export function createScanController({
    getState,
    getContext,
    getFallbackChat,
    extractConfiguredSegments,
    getSegmentSourceKind,
    getMessageVariantKey,
    getHash,
    classifyBlock,
    getBlockTitle,
    shouldPersistScannedBlock,
    toPlainPreview,
    mergeBlocks,
    unique,
    maxStoredScanPreviewItems,
    saveState,
    syncInjection,
    renderWorkbenchScope,
    workbenchRenderScopes,
    query,
    persistSharedConfigurationFromState,
    confirmDanger,
    defaultScanRules,
    defaultClassificationRules,
    defaultPreviewLayouts,
}) {
    let cachedState = null;
    let cachedRules = '';
    let messageCache = [];
    function scanBakemonoBlocks({ persist = true, render = persist } = {}) {
        const state = getState();
        const scanned = [];
        const scannedForBlocks = [];
        const preview = [];
        const context = getContext();
        const sourceChat = context.chat || getFallbackChat() || [];
        const rules = state.scanRules;
        const rulesKey = JSON.stringify([rules, state.classificationRules, state.previewLayouts]);
        if (cachedState !== state || rulesKey !== cachedRules) {
            messageCache = [];
            cachedState = state;
            cachedRules = rulesKey;
        }
        const includeHidden = rules.includeHidden !== false;

        sourceChat.forEach((message, messageId) => {
            if (!message?.mes || (message.is_system && !includeHidden)) {
                return;
            }
            const variantKey = getMessageVariantKey(message);
            let cached = messageCache[messageId];
            if (!cached || cached.text !== message.mes || cached.variant !== variantKey || cached.hidden !== !!message.is_system) {
                cached = { text: message.mes, variant: variantKey, hidden: !!message.is_system,
                    blocks: extractConfiguredSegments(message.mes, rules).map((segment, blockIndex) => {
                const content = segment.content;
                const sourceKind = getSegmentSourceKind(segment);
                const hash = getHash(`${segment.mode}|${segment.matchedTag}|${sourceKind}|${messageId}|${variantKey}|${blockIndex}|${content}`);
                const type = classifyBlock(content);
                const block = {
                    hash,
                    type,
                    messageId,
                    blockIndex,
                    title: getBlockTitle(content, `#${messageId}.${blockIndex + 1}`),
                    content,
                    matchedTag: segment.matchedTag,
                    scanMode: segment.mode,
                    sourceKind,
                    sourceIdentity: `${messageId}:${variantKey}:${segment.mode}:${segment.matchedTag}:${blockIndex}`,
                    isHidden: !!message?.is_system,
                };
                return block;
                    }),
                };
                messageCache[messageId] = cached;
            }
            cached.blocks.forEach(block => {
                const { content, hash, type, blockIndex, matchedTag, scanMode, sourceKind } = block;
                scanned.push(block);
                if (shouldPersistScannedBlock(block, state)) {
                    scannedForBlocks.push(block);
                }
                preview.push({
                    hash,
                    type,
                    messageId,
                    blockIndex,
                    matchedTag,
                    scanMode,
                    sourceKind,
                    title: block.title,
                    isHidden: !!message?.is_system,
                    preview: toPlainPreview(content, 180),
                });
            });
        });
        messageCache.length = sourceChat.length;

        state.blocks = mergeBlocks(state.blocks, scannedForBlocks, state, { replaceScanned: true });
        state.scanPreview = preview.slice(-maxStoredScanPreviewItems);
        state.lastScanMatchCount = scanned.length;
        state.lastScanAt = new Date().toISOString();

        if (persist) {
            saveState();
        }

        syncInjection();
        if (render) {
            renderWorkbenchScope(workbenchRenderScopes.SCAN, `掃描完成：找到 ${scanned.length} 個可總結片段。`);
        }
        return state.blocks;
    }

    function bindEvents() {
        query('#bakemono-memory-reset-rules').off('click').on('click', async () => {
            const confirmed = await confirmDanger(
                '恢復預設掃描與預覽規則？',
                ['當前掃描標籤、排除標籤、分類關鍵詞和手賬分段規則會被預設值覆蓋。'],
            );
            if (!confirmed) return;
            const state = getState();
            state.scanRules = structuredClone(defaultScanRules);
            state.classificationRules = structuredClone(defaultClassificationRules);
            state.previewLayouts = structuredClone(defaultPreviewLayouts);
            scanBakemonoBlocks({ persist: false });
            persistSharedConfigurationFromState(state);
            renderWorkbenchScope(workbenchRenderScopes.SCAN, '掃描規則已恢復預設。');
        });
    }

    return { bindEvents, scanBakemonoBlocks };
}
