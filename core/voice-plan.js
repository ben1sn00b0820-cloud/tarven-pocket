import {storyScope, storyText} from './story-scope.js';
// 回覆後單獨配音: the story model writes the reply without any voice rule; afterwards the plugin asks the model once
// more, with the voice preset's rules, to voice the lines already in it. The answer is one row per spoken line, the
// line as the reply has it and the same line in the preset's 臺詞格式; the plugin puts each in place of its line.
// With 回覆後單獨配圖 on too, both go in one request (combinedRequest).
import {parseDialogue, formatExample, isFreeFormat} from './protocol.js';

const OPEN = '“"「『‘\'', CLOSE = '”"」』’\'';
export const VOICE_ARROW = '⇒';

/** What the model is told to do, after the voice preset's own rules (format, reading rules, 硬性規則). */
export function voicePlanRule(format) {
  const sample = formatExample(format, {譯文: '今天天氣真好', 角色: '小林', 情緒: '開心', 文本: '今天天氣真好'});
  return ['【單獨配音】',
    '下面這段正文已經寫好了。不改正文、不續寫，只給裡面的臺詞配音。',
    '找出正文裡每一句角色真正說出口的臺詞（一般在引號裡）；旁白、動作、心理描寫和沒說出口的話都不要。',
    `每句臺詞輸出一行：先寫正文裡這句臺詞的原話（一字不差，不帶引號），然後寫「 ${VOICE_ARROW} 」，再按上面的臺詞格式寫這句臺詞。一句很長的話可以在 ${VOICE_ARROW} 後面寫成好幾組，但左邊始終是正文裡的整句原話。`,
    `例：今天天氣真好 ${VOICE_ARROW} ${sample}`,
    '按正文裡的先後順序，一句一行，只輸出這些行，不要標題、解釋或別的內容。正文裡沒有臺詞就只輸出「無」。'].join('\n');
}
const voiceSystem = (rules, format) => [String(rules || '').trim(), voicePlanRule(format)].filter(Boolean).join('\n\n');
const story = (message, before) => (before.length ? `【前情】\n${before.map(m => `${m.name}：${m.text}`).join('\n')}\n\n` : '') + `【這段正文】\n${String(message).trim()}`;

// Validate the same scoped text that is offered to the model, after any old voice tags were removed.
export function voicePlanBody(message, scope) {
  const text = storyText(message, scope).trim();
  const length = text.replace(/<[^>]+>/g, '').replace(/&(?:nbsp|#160|#xa0);/gi, ' ').replace(/[\u200b\ufeff]/g, '').trim().length;
  return {text, length};
}
export const emptyVoiceBody = '正文範圍內沒有可配音的文字，請檢查「正文標籤」與「排除的內容」是否把臺詞排除了。';

/** The request for voicing a reply: rules = the voice preset's prompt for the speakers (promptPlan), joined. */
export function voicePlanRequest({rules, format, message, before = [], scope = {}, body = voicePlanBody(message, scope)}) {
  if (!body.length) throw Error(emptyVoiceBody);
  return [{role: 'system', content: voiceSystem(rules, format)}, {role: 'user', content: `${story(body.text, before)}\n\n（只輸出臺詞行。）`}];
}

/** Voice and pictures in one request: the picture planner's request (planRequest) with the voicing put in front. */
export function combinedRequest({rules, format, pictures}) {
  const [system, user] = pictures;
  const count = String(user.content).match(/（請輸出 (\d+) 個出圖塊。）\s*$/)?.[1] || '1';
  return [{role: 'system', content: `${voiceSystem(rules, format)}\n\n${system.content}\n\n【這次兩件事一起做】先寫一行「【臺詞】」，下面一句一行給臺詞配音；再寫一行「【配圖】」，下面輸出出圖塊。`},
    {role: 'user', content: String(user.content).replace(/（請輸出 \d+ 個出圖塊。）\s*$/, `（先在【臺詞】下面一句一行給臺詞配音；再在【配圖】下面輸出 ${count} 個出圖塊。）`)}];
}

/** The rows of an answer: [said, voiced] where voiced reads as at least one line in the format. */
export function voicedRows(reply, format) {
  const rows = [];
  for (const raw of String(reply).split(/\r?\n/)) {
    const m = raw.match(/^\s*(?:[-*•·]|\d+[.、)）])?\s*(.+?)\s*(?:⇒|=>|→|➡)\s*(.+?)\s*$/);
    if (!m) continue;
    const said = m[1].replace(new RegExp(`^[${OPEN}]+|[${CLOSE}]+$`, 'g'), '').trim(), voiced = m[2].trim();
    if (said && parseDialogue(voiced, format).length) rows.push([said, voiced]);
  }
  return rows;
}

/**
 * Puts each voiced line in place of its line in the reply (the quotes around it go too, the format brings its own).
 * Lines are looked for in order, each after the one before; one not found after it is looked for from the start,
 * outside the places already taken. Returns {text, count}.
 */
export function insertVoiced(message, reply, format, scope = {}) {
  const source = String(message), taken = [], spans = [], {contains} = storyScope(message, scope);
  const free = (a, b) => !taken.some(([x, y]) => a < y && b > x);
  const find = (said, from) => {
    for (const text of [said, said.replace(/[。！？!?…~～，,、]+$/, '')]) {
      if (!text) continue;
      for (let at = source.indexOf(text, from); at >= 0; at = source.indexOf(text, at + 1)) {
        let a = at, b = at + text.length;
        if (OPEN.includes(source[a - 1] || '\0') && CLOSE.includes(source[b] || '\0')) { a--; b++; }
        else if (OPEN.includes(source[a - 1] || '\0') && CLOSE.includes(source[b + 1] || '\0') && /[。！？!?…~～，,]/.test(source[b])) { a--; b += 2; }
        if (isFreeFormat(format)) { const tail=/^\s*[（(][^()（）\n]{1,2000}[）)]/.exec(source.slice(b)); if(tail)b+=tail[0].length; }
        if (contains(a, b) && free(a, b)) return [a, b];
      }
    }
    // Only accept a unique whitespace-normalized quotation inside the configured story range.
    let match=null;
    for (const q of source.matchAll(/[“「『"]([^”」』"\n]+)[”」』"]/g)) {
      const a=q.index,b=a+q[0].length;
      if(q[1].replace(/\s+/g,'')!==said.replace(/\s+/g,'') || !contains(a,b) || !free(a,b)) continue;
      if(match || isFreeFormat(format)) return null;
      match=[a,b];
    }
    return match;
  };
  let cursor = 0;
  for (const [said, voiced] of voicedRows(reply, format)) {
    const span = find(said, cursor) || find(said, 0);
    if (!span) continue;
    taken.push(span); spans.push([...span, isFreeFormat(format)?source.slice(span[0],span[1])+voiced:voiced]);
    if (span[0] >= cursor) cursor = span[1];
  }
  let out = '', at = 0;
  for (const [a, b, voiced] of spans.sort((x, y) => x[0] - y[0])) { out += source.slice(at, a) + voiced; at = b; }
  return {text: out + source.slice(at), count: spans.length};
}
