import { formatSourceRange, getSourceEnd, getSourceStart, getSourceMessageIdsFromBlocks } from '../summary/source-metadata.js';

export function migrateStagePromptTimeSpan(prompt, fallback = '') {
    const migrated = String(prompt || fallback)
        .replace('★ 當前時間點：XXX ☆', '★ 時間跨度：XXX-XXX ☆')
        .replace('概括每章節內容，讓後續可清晰瞭解之前章節具體發生過什麼', '概括每章節內容（包括時間），讓後續可清晰瞭解之前章節具體發生過什麼');
    if (
        migrated.includes('詳細提煉本階段的“起、承、轉、合”')
        || migrated.includes('最能定義本卷靈魂的三句臺詞')
    ) {
        return fallback;
    }
    return migrated;
}

export function migrateEpicPromptTimeSpan(prompt, fallback = '') {
    const migrated = String(prompt || fallback)
        .replace('★ 當前時間點：XXX ☆', '★ 時間跨度：XXX-XXX ☆')
        .replace('按時間順序整理輸入材料覆蓋的核心事件，保留足夠細節，避免只剩空泛主題', '按時間順序整理輸入材料覆蓋的核心事件（標註時間），保留足夠細節，避免只剩空泛主題');
    if (migrated.includes('[事件一名稱]：……') || migrated.includes('[事件二名稱]：……')) {
        return fallback;
    }
    return migrated;
}

export function migrateBuiltInStructuredPrompt(prompt, fallback, legacyMarkers) {
    const current = String(prompt || fallback);
    const markers = Array.isArray(legacyMarkers) ? legacyMarkers : [legacyMarkers];
    if (!markers.every(marker => current.includes(marker))) {
        return current;
    }
    const sections = current.split(/(?=^➤)/m).slice(1);
    const hasAllContinuations = sections.every(section => (
        section.split(/\r?\n/, 1)[0].includes('第四面牆') || /^……$/m.test(section)
    ));
    return hasAllContinuations ? current : fallback;
}

export function formatBlocksForPrompt(blocks, context = {}) {
    const header = [
        context.batchIndex ? `批次：${context.batchIndex} / ${context.batchTotal || '?'}` : '',
        context.sourceRange ? `覆蓋樓層：${context.sourceRange}` : '',
        context.suggestedTitle ? `推薦標題：${context.suggestedTitle}` : '',
    ].filter(Boolean).join('\n');
    const body = blocks.map((block, index) => {
        const messageLabel = Number.isFinite(block.messageId) && block.messageId < Number.MAX_SAFE_INTEGER ? `message ${block.messageId}` : formatSourceRange(getSourceMessageIdsFromBlocks([block]));
        return `--- #${index + 1} | ${messageLabel} | ${block.title} ---\n${block.content}`;
    }).join('\n\n');
    return [header, body].filter(Boolean).join('\n\n');
}

export function renderGenerationPrompt(template, blocks, context = {}) {
    const blockText = formatBlocksForPrompt(blocks, context);
    const prompt = String(template || '').trim();
    if (!prompt) {
        return blockText;
    }
    const hadBlocksPlaceholder = prompt.includes('{{blocks}}');
    const sourceIds = getSourceMessageIdsFromBlocks(blocks);
    const sourceStart = context.sourceStart ?? getSourceStart(sourceIds);
    const sourceEnd = context.sourceEnd ?? getSourceEnd(sourceIds);
    const replacements = {
        blocks: blockText,
        batchIndex: context.batchIndex ?? '',
        batchTotal: context.batchTotal ?? '',
        sourceRange: context.sourceRange || formatSourceRange(sourceIds),
        startFloor: Number.isFinite(sourceStart) && sourceStart < Number.MAX_SAFE_INTEGER ? sourceStart : '未知',
        endFloor: Number.isFinite(sourceEnd) && sourceEnd < Number.MAX_SAFE_INTEGER ? sourceEnd : '未知',
        suggestedTitle: context.suggestedTitle || '',
    };
    let rendered = prompt;
    for (const [key, value] of Object.entries(replacements)) {
        rendered = rendered.replaceAll(`{{${key}}}`, String(value));
    }
    return hadBlocksPlaceholder ? rendered.trim() : `${rendered}\n\n${blockText}`.trim();
}

export function stripPostProcessNoise(text) {
    return String(text || '')
        .replace(/<rpEvents\b[^>]*>[\s\S]*?(?:<\/rpEvents\s*>|$)/gi, '')
        .replace(/<tableThink>[\s\S]*?<\/tableThink>/gi, '')
        .replace(/<tableEdit>[\s\S]*?<\/tableEdit>/gi, '')
        .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
        .trim();
}

export function getPromptStructureExcerpt(prompt = '') {
    const lines = String(prompt || '')
        .replaceAll('{{blocks}}', '')
        .split(/\r?\n/)
        .map(line => line.trimEnd())
        .filter(line => line.trim());
    const structural = lines.filter(line => /^(?:➤|[-*]\s|\d+[.)]\s|#{1,3}\s|<summary>|【|……|\.\.\.)/.test(line.trim())
        || /(?:經過：|關鍵點：|角色進化錄|時間線總覽|劇情長焦)/.test(line));
    const selected = structural.length >= 4 ? structural : lines;
    return selected.slice(0, 14).join('\n') || '當前提示詞沒有可預覽的結構。';
}
