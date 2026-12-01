// Until 1.25.5 the built-in 多次總結 keywords and sections still carried the names of the very first prompt
// (紀元回溯·史詩簡史, 事件斷代史, 命運錨點, 靈魂蝶變, 高維觀測), which the prompt dropped long ago.
// Saved rules that are still exactly that old default move to the current one; edited rules are left alone.
const legacyEpicClassification = '多次總結, 長期總覽, 篇章總結, 紀元回溯, 史詩簡史, 事件斷代史, 命運錨點';
const legacyEpicLayout = `時間線|時間線總覽,事件斷代史|normal
錨點|關鍵錨點,命運錨點|tag
角色|角色狀態,靈魂蝶變|normal
未解|未解事項|tag
長期筆記|第四面牆·長期筆記,第四面牆·高維觀測|bubble`;

const lines = value => String(value ?? '').split('\n').map(line => line.trim()).filter(Boolean).join('\n');

export function migrateLegacyRuleDefaults(config, { classification, layouts }) {
    if (!config || typeof config !== 'object') return false;
    let changed = false;
    if (config.classificationRules && lines(config.classificationRules.epic) === legacyEpicClassification) {
        config.classificationRules.epic = classification.epic;
        changed = true;
    }
    if (config.previewLayouts && lines(config.previewLayouts.epic) === legacyEpicLayout) {
        config.previewLayouts.epic = layouts.epic;
        changed = true;
    }
    return changed;
}
