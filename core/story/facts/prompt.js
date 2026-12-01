/**
 * The 整理事實 request: the stage's material, the cards it names, the user's notes and the current reflection.
 */
import { getHash } from '../shared/text.js';
import { cardInvolvesPerson, cardMentions, cardTextLength, clip, currentStateFields, describeTransition, factFieldHints, factFieldLimits, factFields, factKindLabels, isOpenThread, isUserPersonaCard, latestFloor, overlongFields, selectRelevantCards, storyOrder } from './model.js';

export const defaultFactsPrompt = `你是劇情剪輯臺的事實整理器。請按摘要材料更新相關事實卡片。

規則：
- 只按材料裡明確發生的事更新；不續寫、不猜測、不編造。
- 只輸出有變化或新增的卡，只寫變了的欄位；沒變的勿寫勿抄。補一句寫 "add":{"備註":"新句"}。
- 卡片只寫現狀：現狀一兩句，性格外貌只寫穩定特徵，備註只留後續有用的，不超字數；事件經過交給劇情摘要。
- 不要在卡片裡留“昨天、明晚、剛才”等相對時間或當場動作；時間改樓層錨點，處境只寫跨場景狀態。
- "請精簡"的卡壓縮所列欄位到字數內（留【】標記）。"使用者填寫"的欄位不動，除非明確推翻。
- 欄位寫 null 清空失效項，勿用空串；目標換了直接寫新值，舊值自動記進“經過”，不用自寫“曾經”。“經過”只供參考勿改回。
- 現狀欄位只寫明確事實；說法猜測進備註標【聲稱】【猜測】【某某認為】，推翻標【已推翻】，隱情標【只有某某知道】【秘密】。人物（含主角）認知寫知曉秘密、被瞞或誤解（揭開寫 null）；偏好寫穩定喜好禁忌。
- 難辨真假的矛盾不改欄位，寫 conflicts：{"name":"卡名","field":"欄位","says":"說法"}。
- 按名對應已有卡，換稱呼進 aliases；不常直呼的設定線索物品可加 "triggers":["場景詞"]。確認同體的代稱馬甲寫 "merge":[{"into":"保留名","from":"舊名"}]；同名不同類分建卡，存疑寫 conflicts（field 填“身份”）。
- 死亡、了結、永久離場進 retired；已結束卡僅明確復活歸來重啟才進 revived。便籤只讀。
- 伏筆約定任務記 thread（未了/已了/失效），可記起因與結果樓層，了結改狀態勿刪。
- reflection 各一兩句，沒變留空：mainline 主線，arcs 弧線，tensions 資訊差（揭開寫 null）；推測標【推測】。
- 只輸出一個 <factCards> JSON 塊，無解釋無圍欄。

欄位說明：
{{fields}}

當前反思：
{{reflection}}

相關卡片（JSON）：
{{cards}}

未了的線索：
{{threads}}

使用者便籤：
{{notes}}

材料：
{{material}}

輸出格式：
<factCards>
{"cards":[{"kind":"person","name":"姓名","fields":{"處境":"變了的欄位"},"add":{"備註":"補一句"}}],"merge":[],"retired":[],"revived":[],"conflicts":[],"reflection":{"mainline":"","arcs":"","tensions":""}}
</factCards>`;

export const factsSystemPrompt = '你是劇情剪輯臺的事實整理器。只根據提供的材料更新事實卡片，不續寫劇情，不扮演角色，不編造材料裡沒有的事。每張卡只寫變了的欄位，不要抄沒變的內容。輸出一個 <factCards> 塊，不要解釋或 Markdown 程式碼圍欄。';

// Every default this prompt has had (hash:length of the text), the current one included. A chat or a saved configuration
// keeps the text of its day; that is not a choice anyone made, so it reads as the current default and rule changes
// reach it. A changed default goes on this list (tests/facts-request.test.mjs checks); the saved text is not rewritten.
const stockFactsPrompts = new Set(['4f89005e:1189', '02c88bcf:1382', '61dd7e4f:1517', '3a6ad119:1481', '305999cd:1319', '3797ebcb:1255', 'a73972b8:1170', '90fbac11:1066', '413617db:677']);
const promptKey = value => { const source = String(value || '').replace(/\r\n/g, '\n').trim(); return `${getHash(source)}:${source.length}`; };
export const isStockFactsPrompt = value => stockFactsPrompts.has(promptKey(value));
export const effectiveFactsPrompt = saved => !String(saved || '').trim() || isStockFactsPrompt(saved) ? defaultFactsPrompt : String(saved);

export function describeFactFields() {
    return Object.entries(factFields).filter(([kind]) => kind !== 'note').map(([kind, fields]) =>
        `- ${kind}（${factKindLabels[kind]}）：${fields.map(key => `${key}（${factFieldLimits[kind][key]} 字內）=${factFieldHints[kind][key]}`).join('；')}`).join('\n');
}

export function cardForPrompt(card) {
    const result = { kind: card.kind, name: card.name };
    if (card.aliases.length) result.aliases = card.aliases;
    if (card.triggers?.length) result.triggers = card.triggers;
    result.fields = Object.fromEntries(factFields[card.kind].filter(key => card.fields[key]).map(key => [key, card.fields[key]]));
    if (card.userFields.length) result['使用者填寫'] = card.userFields;
    if (card.status === 'retired') result['已結束'] = true;
    const past = storyOrder(card.timeline).slice(-2);
    if (past.length) result['經過'] = past.map(item => `${item.floor != null ? `第 ${item.floor} 樓 ` : ''}${describeTransition(item, { max: 20 })}`);
    const overlong = overlongFields(card);
    if (overlong.length) result['請精簡'] = overlong;
    return result;
}

// A named card the request has no more room for: what is the case now, enough to tell what changed.
function briefCard(card) {
    const result = { kind: card.kind, name: card.name };
    if (card.aliases.length) result.aliases = card.aliases;
    const state = (card.kind === 'thread' ? ['內容', '狀態'] : currentStateFields[card.kind] || []).filter(key => card.fields[key]);
    const keys = state.length ? state : factFields[card.kind].filter(key => card.fields[key]).slice(0, 1);
    result.fields = Object.fromEntries(keys.map(key => [key, clip(card.fields[key], factFieldLimits[card.kind]?.[key] || 60)]));
    if (card.userFields.length) result['使用者填寫'] = card.userFields;
    if (card.status === 'retired') result['已結束'] = true;
    return result;
}
// A long card the material does not name, along only to be rewritten: the fields past their limit.
const rewriteOnly = card => ({ kind: card.kind, name: card.name, fields: Object.fromEntries(overlongFields(card).map(key => [key, card.fields[key]])), '請精簡': overlongFields(card) });

// How much of a request the cards may take. The first card always goes whole.
const cardsBudget = 8000;
const threadRows = 40;
const directoryRows = 40;

// One-line index entry for an active card not sent as JSON (Orient): lets the model recognize aliases/pronouns and avoid duplicate cards.
export function directoryRow(card) {
    const firstKey = (currentStateFields[card.kind] || []).find(key => card.fields[key]) || factFields[card.kind].find(key => card.fields[key]);
    const gist = firstKey ? `：${clip(card.fields[firstKey], 28)}` : '';
    const aliases = card.aliases.length ? `（${clip(card.aliases.join('、'), 24)}）` : '';
    return `- [${factKindLabels[card.kind]}] ${card.name}${aliases}${gist}`;
}

export function buildFactsPrompt(facts, material, { template = defaultFactsPrompt, maxCards = facts.settings?.maxCards || 40, timeContext = '', directory = false, userName = '' } = {}) {
    const nonNotes = facts.cards.filter(card => card.kind !== 'note');
    const cleanUser = String(userName || '').trim();
    // Only what the material names goes whole, most named first; plus the active user persona card when present, and relationships whose two parties are both in the material.
    const directNamed = selectRelevantCards(nonNotes, material, { max: maxCards, includeNotes: false, namedOnly: true });
    const userCards = !cleanUser || !String(material || '').trim() ? []
        : nonNotes.filter(card => card.status === 'active' && isUserPersonaCard(card, cleanUser) && !directNamed.includes(card));
    const namedPeople = nonNotes.filter(card => card.kind === 'person' && (cardMentions(card, material) > 0 || userCards.includes(card)));
    const coRelationships = namedPeople.length < 2 ? [] : nonNotes.filter(card => card.status === 'active' && card.kind === 'relationship'
        && !directNamed.includes(card) && namedPeople.filter(person => cardInvolvesPerson(person, card)).length >= 2);
    const named = [...directNamed, ...userCards, ...coRelationships].slice(0, Math.max(1, maxCards));
    let used = 0;
    const fits = shown => { const length = JSON.stringify(shown).length; if (used && used + length > cardsBudget) return false; used += length; return true; };
    const relevant = [], shown = [];
    for (const card of named) { const whole = cardForPrompt(card); relevant.push(card); shown.push(fits(whole) ? whole : briefCard(card)); }
    // Up to two long cards the material does not name come along to be rewritten shorter, so cards do not keep
    // growing (a 整理 rewrites and merges; it does not only append). When the request is full they wait.
    const namedIds = new Set(named.map(card => card.id));
    const long = facts.cards.filter(card => card.status === 'active' && card.kind !== 'note' && !namedIds.has(card.id) && overlongFields(card).length)
        .sort((a, b) => cardTextLength(b) - cardTextLength(a)).slice(0, 2);
    for (const card of long) { const fields = rewriteOnly(card); if (fits(fields)) { relevant.push(card); shown.push(fields); } }
    const notes = facts.cards.filter(card => card.status === 'active' && card.kind === 'note' && card.fields.內容);
    const reflection = ['mainline', 'arcs', 'tensions'].filter(key => facts.reflection[key]).map(key => `${{ mainline: '主線', arcs: '弧線', tensions: '資訊差' }[key]}：${facts.reflection[key]}`).join('\n') || '（還沒有）';
    const relevantIds = new Set(relevant.map(card => card.id));
    // Other open threads, the most recent first: enough to close one by name.
    const openThreads = facts.cards.filter(card => isOpenThread(card) && !relevantIds.has(card.id))
        .map((card, index) => ({ card, index })).sort((a, b) => latestFloor(b.card) - latestFloor(a.card) || a.index - b.index).map(({ card }) => card);
    const threadIds = new Set(openThreads.map(card => card.id));
    const threadRow = card => `- ${card.name}${card.fields.內容 ? `：${clip(card.fields.內容, 40)}` : ''}${card.fields.參與者 ? `（${clip(card.fields.參與者, 30)}）` : ''}`;
    const otherActive = !directory ? [] : nonNotes.filter(card => card.status === 'active' && !relevantIds.has(card.id) && !threadIds.has(card.id))
        .sort((a, b) => latestFloor(b) - latestFloor(a));
    const directoryText = otherActive.length
        ? [...otherActive.slice(0, directoryRows).map(directoryRow), ...(otherActive.length > directoryRows ? [`另有 ${otherActive.length - directoryRows} 張`] : [])].join('\n')
        : '';
    const replacements = {
        fields: describeFactFields(),
        reflection,
        cards: shown.length ? `[\n${shown.map(item => JSON.stringify(item)).join(',\n')}\n]` : '（還沒有相關卡片，請按材料新建）',
        threads: openThreads.length ? [...openThreads.slice(0, threadRows).map(threadRow), ...(openThreads.length > threadRows ? [`另有 ${openThreads.length - threadRows} 條`] : [])].join('\n') : '（沒有別的）',
        notes: notes.length ? notes.map(card => `- ${card.name}：${card.fields.內容}`).join('\n') : '（無）',
        material: String(material || '').trim(),
    };
    let prompt = String(template || defaultFactsPrompt);
    for (const [key, value] of Object.entries(replacements)) prompt = prompt.replaceAll(`{{${key}}}`, value);
    if (directoryText) {
        const block = `已有其他卡片（只讀名錄，供核對重名與代稱；沒變化不要輸出）：\n${directoryText}`;
        prompt = prompt.includes('\n材料：') ? prompt.replace('\n材料：', `\n${block}\n\n材料：`) : `${prompt}\n\n${block}`;
    }
    if (!String(template || '').includes('{{material}}')) prompt += `\n\n材料：\n${replacements.material}`;
    const userContext = cleanUser ? `當前主角／玩家角色：${cleanUser}（材料裡的“你/我”若指主角，對應其人物卡）` : '';
    const header = [timeContext, userContext].filter(Boolean).join('\n');
    return { prompt: [header, prompt].filter(Boolean).join('\n\n'), systemPrompt: factsSystemPrompt, cardIds: relevant.map(card => card.id) };
}

export const defaultDeepFactsPrompt = `你是劇情剪輯臺的全域性記憶對賬器（深度整理）。下面是一段階段總結背景，以及目前記錄的全部在場事實卡片。請對整套卡片做一次全域性對賬、合卡與瘦身。

規則：
- 只輸出需要合併、退場、修正或精簡的內容；沒問題、沒變化的卡片和欄位一律不要輸出。
- 合併重複與馬甲（merge）：檢查全部卡片，早期代稱、馬甲或重複建卡經劇情確認與另一張同類型卡是同一物件時，寫進 "merge":[{"into":"保留卡名","from":"被併入卡名"}]；拿不準是否同一人時寫進 conflicts（field 填“身份”）。
- 清退龍套與一次性雜物（retired）：早已離場、“最後提及”遠早於當前樓層、且不牽涉任何未了線索的路人或一次性道具，把名字寫進 retired（資料保留，以後點名仍能找回）；主要角色、重要關係與核心設定不要退場。
- 消除時間腐敗與精簡（cards）：把卡片裡殘留的“昨天、明晚、三天前、正在做某動作”等過期字眼按當前進展修正或改成樓層錨點；已揭開的誤解或隱情及時更新人物「認知」（徹底解除寫 null）；標了"請精簡"的欄位壓縮到字數內（留【】標記）；標了"使用者填寫"的欄位不動。已在劇情裡兌現或失效的未了線索，把狀態改為 已了 或 失效。
- 原文證據糾錯：若下方附有「原文證據核查」，當摘要縮寫導致人物認知、物品歸屬、現狀或線索起因／結果與原文出入時，以原文片段為準糾錯；若原文自身前後矛盾則寫進 conflicts。
- 補充觸發詞（triggers）：名字不常被直呼的設定、線索、物品，可補 2–4 個場景觸發詞（聊到這些詞時應想起它，非別名）。
- 場記反思（reflection）：各一兩句，沒變留空——mainline 當前主線，arcs 人物弧線變化，tensions 當前關鍵資訊差（誰還被瞞著什麼重要事；已揭開寫 null）；推測標【推測】。便籤（note）只讀勿改。
- 只輸出一個 <factCards> JSON 塊，不要解釋或程式碼圍欄。

欄位說明：
{{fields}}

當前反思：
{{reflection}}

全部在場卡片（JSON）：
{{cards}}

未了的線索：
{{threads}}

使用者便籤：
{{notes}}

近期階段背景：
{{material}}

輸出格式：
<factCards>
{"cards":[{"kind":"person","name":"姓名","fields":{"處境":"修正後的現狀"},"triggers":["場景詞"]}],"merge":[{"into":"保留名","from":"舊卡名"}],"retired":[],"revived":[],"conflicts":[],"reflection":{"mainline":"","arcs":"","tensions":""}}
</factCards>`;

export const deepFactsSystemPrompt = '你是劇情剪輯臺的全域性記憶對賬器。請核對全部在場事實卡片，合併確認同體的重複/馬甲卡，退場早已離場且無伏筆的龍套與雜物，清理殘留的相對時間和超長欄位，更新資訊差與主線反思。只輸出有變化的部分，輸出一個 <factCards> JSON 塊，不要解釋或程式碼圍欄。';

const deepCardsBudget = 12000;

function cardForDeepPrompt(card) {
    const base = cardForPrompt(card);
    const last = latestFloor(card);
    if (last >= 0) base['最後提及'] = `第 ${last} 樓`;
    return base;
}

export function buildDeepFactsPrompt(facts, material, { currentFloor = facts.lastIntegratedFloor, timeContext = '', evidence = [], userName = '' } = {}) {
    const active = facts.cards.filter(card => card.status === 'active' && card.kind !== 'note')
        .sort((a, b) => overlongFields(b).length - overlongFields(a).length || latestFloor(b) - latestFloor(a));
    let used = 0;
    const fits = item => { const length = JSON.stringify(item).length; if (used && used + length > deepCardsBudget) return false; used += length; return true; };
    const shown = active.map(card => {
        const whole = cardForDeepPrompt(card);
        if (fits(whole)) return whole;
        const brief = briefCard(card);
        const last = latestFloor(card);
        if (last >= 0) brief['最後提及'] = `第 ${last} 樓`;
        return brief;
    });
    const openThreads = facts.cards.filter(isOpenThread)
        .sort((a, b) => latestFloor(b) - latestFloor(a));
    const threadRow = card => `- ${card.name}${card.fields.內容 ? `：${clip(card.fields.內容, 40)}` : ''}${card.fields.參與者 ? `（${clip(card.fields.參與者, 30)}）` : ''}`;
    const notes = facts.cards.filter(card => card.status === 'active' && card.kind === 'note' && card.fields.內容);
    const reflection = ['mainline', 'arcs', 'tensions'].filter(key => facts.reflection[key])
        .map(key => `${{ mainline: '主線', arcs: '弧線', tensions: '資訊差' }[key]}：${facts.reflection[key]}`).join('\n') || '（還沒有）';
    const replacements = {
        fields: describeFactFields(),
        reflection,
        cards: shown.length ? `[\n${shown.map(item => JSON.stringify(item)).join(',\n')}\n]` : '（暫無在場卡片）',
        threads: openThreads.length ? openThreads.slice(0, threadRows).map(threadRow).join('\n') : '（沒有未了線索）',
        notes: notes.length ? notes.map(card => `- ${card.name}：${card.fields.內容}`).join('\n') : '（無）',
        material: String(material || '').trim() || '（暫無階段總結，請僅對現有卡片做去重、精簡與過期清理）',
    };
    let prompt = defaultDeepFactsPrompt;
    for (const [key, value] of Object.entries(replacements)) prompt = prompt.replaceAll(`{{${key}}}`, value);
    const validEvidence = (Array.isArray(evidence) ? evidence : []).filter(item => item && Number.isInteger(item.floor) && item.text);
    if (validEvidence.length) {
        const evidenceBlock = `原文證據核查（摘要若有縮寫歧義或失真，以以下原文片段為準糾錯）：\n${validEvidence.map(item => `- 第 ${item.floor} 樓${item.role || '正文'}${item.reason ? `（${item.reason}）` : ''}：${item.text}`).join('\n')}`;
        prompt = prompt.includes('\n近期階段背景：')
            ? prompt.replace('\n近期階段背景：', `\n${evidenceBlock}\n\n近期階段背景：`)
            : `${prompt}\n\n${evidenceBlock}`;
    }
    const cleanUser = String(userName || '').trim();
    const header = [
        timeContext,
        cleanUser ? `當前主角／玩家角色：${cleanUser}` : '',
        Number.isInteger(currentFloor) && currentFloor >= 0 ? `當前已整理至：第 ${currentFloor} 樓` : '',
    ].filter(Boolean).join('\n');
    return { prompt: [header, prompt].filter(Boolean).join('\n\n'), systemPrompt: deepFactsSystemPrompt, cardIds: active.map(card => card.id), evidenceFloors: validEvidence.map(item => item.floor) };
}
