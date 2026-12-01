const storyPromptMarkers = [
    '# 👾舊正文補課摘要模式！',
    '➤ 🎬 【場記打板】（流水賬形式記錄本批次已經發生的全部事件',
    '➤ 💡 【第四面牆】（用👾視角記錄角色不知道',
];

const missingPromptMarkers = [
    '你是劇情剪輯臺的缺失摘要補寫器',
    '每個樓層必須嚴格使用以下格式',
    '➤ 🪢 【劇本暗線】（伏筆系統',
];

const turnSummaryPromptMarkers = [
    '你是劇情剪輯臺的正文摘要器',
    '輸出必須放在 <summaryDraft>',
    '➤ 🎙️ 【高光收音】',
];

const inlineSummaryPromptMarkers = [
    '請在本次回覆正文結束後',
    '推薦格式：',
    '<summary>📋 劇情摘要</summary>',
];

const legacyVectorQueryRewritePattern = /JSON\s*字串陣列|JSON\s*物件|3\s*到\s*5\s*條.*中文查詢句|一個檢索意圖\s*\+\s*3\s*到\s*5\s*條|適合檢索舊劇情記憶|recent\s+plot|old\s+memories|create\s+queries|only\s+output\s+the\s+queries/i;

export function migrateGenerationPrompts(prompts, defaults, migrations) {
    const {
        migrateBuiltInStructuredPrompt,
        migrateEpicPromptTimeSpan,
        migrateStagePromptTimeSpan,
    } = migrations;

    if (String(prompts.story || '').includes('請把以下聊天正文壓縮成一個可繼續用於後續階段總結的劇情摘要')) {
        prompts.story = defaults.story;
    }
    if (
        String(prompts.story || '').includes('舊正文補課摘要模式')
        && String(prompts.story || '').includes('第x章：舊正文補課')
        && !String(prompts.story || '').includes('{{suggestedTitle}}')
    ) {
        prompts.story = defaults.story;
    }
    if (String(prompts.story || '').includes('可以不用 <bakemono> 標籤，也不用 HTML')) {
        prompts.story = defaults.genericStory;
        prompts.missing = defaults.missing;
        prompts.stage = defaults.genericStage;
        prompts.epic = defaults.genericEpic;
    }
    prompts.stage = migrateStagePromptTimeSpan(prompts.stage, defaults.stage);
    prompts.epic = migrateEpicPromptTimeSpan(prompts.epic, defaults.epic);
    prompts.story = migrateBuiltInStructuredPrompt(prompts.story, defaults.story, storyPromptMarkers);
    prompts.missing = migrateBuiltInStructuredPrompt(prompts.missing, defaults.missing, missingPromptMarkers);
    return prompts;
}

export function migrateTurnSummaryPrompt(turnSummary, fallback, migrateBuiltInStructuredPrompt) {
    turnSummary.prompt = migrateBuiltInStructuredPrompt(turnSummary.prompt, fallback, turnSummaryPromptMarkers);
    return turnSummary;
}

export function migrateInlineSummaryPrompt(inlineGeneration, fallback, migrateBuiltInStructuredPrompt) {
    inlineGeneration.summaryPrompt = migrateBuiltInStructuredPrompt(
        inlineGeneration.summaryPrompt,
        fallback,
        inlineSummaryPromptMarkers,
    );
    return inlineGeneration;
}

export function migrateVectorQueryRewritePrompt(vectorMemory, fallback) {
    if (legacyVectorQueryRewritePattern.test(String(vectorMemory.queryRewritePrompt || ''))) {
        vectorMemory.queryRewritePrompt = fallback;
    }
    return vectorMemory;
}

export function migratePromptPresetTimelines(preset, defaults, migrations) {
    if (preset.stage !== undefined) {
        preset.stage = migrations.migrateStagePromptTimeSpan(preset.stage, defaults.stage);
    }
    if (preset.epic !== undefined) {
        preset.epic = migrations.migrateEpicPromptTimeSpan(preset.epic, defaults.epic);
    }
    return preset;
}
