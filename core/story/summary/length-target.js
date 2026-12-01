/**
 * How long a 階段總結 or 多次總結 should come out. Pure. Left to itself a summary keeps every detail the template asks for,
 * and every saved chapter goes out with each message. A share of the material, with a ceiling per kind, because a share
 * of a long chapter is still long; within that the words go by weight: what changed things is told whole, the rest is
 * brief. Appended after the prompt, so a prompt the user wrote gets it too.
 */
export const summaryLengthModes = Object.freeze({
    concise: { label: '精簡', ratio: 1 / 5, stage: 800, epic: 1200, big: [60, 120], normal: [20, 40] },
    balanced: { label: '適中', ratio: 1 / 3, stage: 1500, epic: 2500, big: [100, 200], normal: [30, 60] },
    detailed: { label: '詳細', ratio: 1 / 2, stage: 3000, epic: 5000, big: [150, 300], normal: [50, 100] },
});
export const defaultSummaryLength = 'balanced';

// Below this there is nothing to shorten.
const minMaterial = 300;

// The target in characters; 0 when no target applies (no such mode, or too little material).
export function summaryLengthChars(kind, materialChars, mode) {
    const spec = summaryLengthModes[mode];
    const material = Math.max(0, Number(materialChars) || 0);
    if (!spec || !spec[kind] || material < minMaterial) return 0;
    return Math.min(spec[kind], Math.max(100, Math.round(material * spec.ratio / 50) * 50));
}

export function summaryLengthNote(kind, materialChars, mode) {
    const chars = summaryLengthChars(kind, materialChars, mode);
    if (!chars) return '';
    const { big, normal } = summaryLengthModes[mode];
    return `【篇幅要求，優先於上面模板裡“保留所有細節”一類的說法】
材料約 ${Number(materialChars).toLocaleString('en-US')} 字，這份總結寫到 ${chars.toLocaleString('en-US')} 字以內。字數按事情的分量分配：
- 改變局面、關係或留下伏筆的大事：寫完整，起因、經過、結果和人物反應，每件 ${big[0]} 到 ${big[1]} 字；
- 一般的事：${normal[0]} 到 ${normal[1]} 字，寫清發生了什麼和結果；
- 瑣事：合併成一句，或者不寫。
模板裡哪一欄沒有內容，就寫一句話帶過，不要湊字。`;
}

// How much material one summary request can carry, in characters. The model reads the prompt and writes the summary in
// one context window, and Chinese runs about a token a character, more with some tokenizers: the material gets 40% of
// the window. A window the plugin cannot read (a custom API) counts as 32k.
export function summaryMaterialBudget(contextTokens = 0) {
    const tokens = Number(contextTokens) > 0 ? Number(contextTokens) : 32768;
    return Math.max(4000, Math.min(60000, Math.round(tokens * 0.4)));
}
