/**
 * Reads the model's <factCards> block. Tolerates code fences, text around the block, trailing commas and
 * single-quoted keys; anything else fails the whole run so no half-read result reaches the cards.
 */
import { parseLooseObject } from '../shared/loose-json.js';

// The opening tag with no closing one: the reply stopped in the middle. Usually the output limit, also when the
// tavern's main model answered and no finish reason reached the plugin.
function cutOff(source) {
    if (!/<factCards\b/i.test(source) || /<\/factCards\s*>/i.test(source)) return null;
    const error = new Error('模型的回覆在中途斷了，多半是到了輸出上限；本次沒有改動任何卡片。這批不再自動重試，可以點“整理事實”把它減半，模型帶思考的話先關掉思考。');
    error.code = 'output_limit';
    return error;
}

export function extractFactCardsBlock(raw) {
    const source = String(raw || '');
    const tagged = source.match(/<factCards\b[^>]*>([\s\S]*?)<\/factCards\s*>/i);
    let body = tagged ? tagged[1] : source;
    body = body.replace(/```(?:json)?/gi, '').trim();
    const start = body.indexOf('{'), end = body.lastIndexOf('}');
    if (start < 0 || end <= start) throw cutOff(source) || new Error('沒有找到 <factCards> 裡的 JSON 內容。');
    return body.slice(start, end + 1);
}

export function parseFactCards(raw) {
    const json = extractFactCardsBlock(raw);
    let data;
    try { data = JSON.parse(json); }
    catch {
        try { data = parseLooseObject(json); }
        catch { throw cutOff(String(raw || '')) || new Error('整理結果的 JSON 無法解析，本次沒有改動任何卡片；可以重試。'); }
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('整理結果不是一個物件。');
    // Field values stay as written: a string replaces, null clears, a missing field keeps (the model decides).
    const cards = Array.isArray(data.cards) ? data.cards.filter(card => card && typeof card === 'object') : [];
    const names = list => (Array.isArray(list) ? list : []).map(item => typeof item === 'string' ? item : item?.name).filter(name => typeof name === 'string');
    const retired = names(data.retired);
    // Cards that ended and come back (a revival, a reopened task): only when the result names them.
    const revived = names(data.revived);
    const reflection = data.reflection && typeof data.reflection === 'object' ? data.reflection : {};
    // What the model could not settle: { name, field, says }, left to the user.
    const conflicts = (Array.isArray(data.conflicts) ? data.conflicts : [])
        .filter(item => item && typeof item === 'object' && typeof item.name === 'string' && typeof item.says === 'string')
        .map(item => ({ name: item.name, field: typeof item.field === 'string' ? item.field : '', says: item.says }));
    // Two cards confirmed to be the same entity (e.g. an early alias/disguise revealed later): { into, from }.
    const merge = (Array.isArray(data.merge) ? data.merge : [])
        .filter(item => item && typeof item === 'object' && typeof item.into === 'string' && typeof item.from === 'string')
        .map(item => ({ into: item.into, from: item.from }));
    if (!Array.isArray(data.cards) && !merge.length && !retired.length && !revived.length && !Object.keys(reflection).length && !conflicts.length) throw new Error('整理結果裡沒有 cards、retired 或 reflection。');
    return { cards, merge, retired, revived, reflection, conflicts };
}
