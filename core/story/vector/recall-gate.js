/**
 * On-demand active recall gate (按需主動回憶門控). Pure.
 * Skips vector recall (and avoids query-rewrite / embedding / rerank API calls) on ultra-short routine
 * acknowledgements or filler turns that carry no question, no memory/callback cue, no named/triggered
 * semantic card, and no configured keyword trigger.
 */

const meaningfulText = value => String(value || '').replace(/[\s\p{P}\p{S}]/gu, '');

const recallIntentCue = /[?？]|嗎|呢|吧\?|誰|哪(?:裡|兒|個|些|邊)|什麼|怎麼|為何|為什麼|幾時|何時|多少|還記得|記不記得|記得|想起|提起|說起|當初|當年|那天|那晚|那夜|那次|以前|上次|上回|從前|過去|曾經|約定|答應|承諾|發誓|秘密|真相|來歷|下落|線索|原因|起因|後果/;

const routineFillerPattern = /^(?:嗯+|哦+|噢+|啊+|好(?:的|呀|吧|嘞|啊)?|行(?:吧|啊)?|可以|沒問題|知道了|明白|收到|原來如此|這樣啊|是嗎|哈哈+|嘿嘿+|呵呵+|晚安|早安|早上好|下午好|晚上好|再見|拜拜|謝謝|多謝|辛苦了|繼續|往下寫|接著寫|點點頭|點了點頭|搖搖頭|搖了搖頭|笑了笑|嘆了口氣|沉默不語|沒有說話|看著你|看著他|看著她|抱住你|握住你的手)$/;

export function shouldSkipRoutineRecall({
    explicitQuery = '',
    gateEnabled = true,
    userLines = [],
    factsHints = null,
    keywordTriggers = [],
} = {}) {
    if (!gateEnabled) return { skip: false, reason: '' };
    if (String(explicitQuery || '').trim()) return { skip: false, reason: '' };

    const lines = (Array.isArray(userLines) ? userLines : []).map(line => String(line || '').trim()).filter(Boolean);
    if (!lines.length) return { skip: false, reason: '' };

    const joined = lines.join('\n');
    if (recallIntentCue.test(joined)) return { skip: false, reason: '' };

    if (factsHints) {
        if ((factsHints.keywords?.length || 0) > 0 || (factsHints.floors?.length || 0) > 0 || (factsHints.named?.length || 0) > 0 || (factsHints.causalFloors?.length || 0) > 0) {
            return { skip: false, reason: '' };
        }
    }

    const triggers = (Array.isArray(keywordTriggers) ? keywordTriggers : []).map(w => String(w || '').trim().toLowerCase()).filter(Boolean);
    if (triggers.length) {
        const lower = joined.toLowerCase();
        if (triggers.some(word => lower.includes(word))) return { skip: false, reason: '' };
    }

    const compact = meaningfulText(joined);
    if (!compact) {
        return { skip: true, reason: '本輪發言不含可檢索詞句，已跳過舊記憶召回。' };
    }
    if (routineFillerPattern.test(compact) || compact.length <= 4) {
        return { skip: true, reason: '本輪為簡短寒暄或動作承接，無需翻找舊記憶。' };
    }
    return { skip: false, reason: '' };
}
