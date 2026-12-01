/**
 * 劇情事實 (fact cards): the chat's semantic memory. Cards hold free-text fields per kind; 整理事實 rewrites the
 * cards a stage summary touched and records the diff so it can be undone. Pure: no DOM, no host, no persistence.
 */
import { getHash } from '../shared/text.js';

export const factKinds = Object.freeze(['person', 'relationship', 'place', 'item', 'thread', 'rule', 'note']);
export const factKindLabels = Object.freeze({
    person: '人物', relationship: '關係', place: '地點', item: '物品', thread: '線索', rule: '設定', note: '便籤',
});
// Field order is the order they are shown and injected: what helps the next reply first.
export const factFields = Object.freeze({
    person: ['處境', '目標', '認知', '持有', '偏好', '性格', '外貌', '備註'],
    relationship: ['雙方', '當前關係', '態度', '基礎關係'],
    place: ['描述', '常在此處'],
    item: ['持有者', '描述', '意義'],
    thread: ['內容', '狀態', '起因', '結果', '參與者', '期限'],
    rule: ['說明', '影響範圍'],
    note: ['內容'],
});
export const factFieldHints = Object.freeze({
    person: { 處境: '當前位置、傷勢、情緒、正在做什麼', 目標: '想要什麼、在追求什麼、動機', 認知: '知曉的秘密、被隱瞞或誤以為真的事', 持有: '隨身或名下的重要物品', 偏好: '喜好、習慣、雷點禁忌與相處默契', 性格: '穩定的性格特徵', 外貌: '外貌與衣著中穩定的部分', 備註: '說法、傳聞、其他' },
    relationship: { 雙方: '甲 與 乙', 當前關係: '現在的流動狀態，如冷戰中、秘密戀人', 態度: '甲對乙 / 乙對甲，分開寫', 基礎關係: '穩定身份，如繼母與繼子、同僚' },
    place: { 描述: '是什麼地方、現在的樣子', 常在此處: '經常在這裡的人' },
    item: { 持有者: '現在在誰手上、放在哪', 描述: '是什麼', 意義: '對劇情或人物的意義' },
    thread: { 內容: '約定、任務或伏筆是什麼', 狀態: '未了 / 已了 / 失效', 起因: '由哪件事或第幾樓引發', 結果: '造成的後果或後續影響', 參與者: '牽涉的人', 期限: '何時之前' },
    rule: { 說明: '設定內容', 影響範圍: '影響哪些人、地方或事' },
    note: { 內容: '只由你填寫，模型只讀' },
});
export const factSettingKeys = Object.freeze(['version', 'enabled', 'auto', 'deepAuto', 'review', 'everySummaries', 'idleMinutes', 'budgetAuto', 'budgetRatio', 'budgetChars', 'maxCards', 'recentFloors', 'materialChars', 'injectReflection', 'injectAutoDepth', 'injectDepth']);

// settings.version 2: on by default (v1.32.0). Settings saved before that carry no version and get the new default once.
// settings.version 3: the injection budget follows the model's context (v1.40.0).
export const factSettingsVersion = 3;
export function createDefaultFactSettings() {
    // everySummaries: 整理 runs once this many new 劇情摘要 have gathered; idleMinutes: or after this long without a message (0 = off).
    // deepAuto: run a global 深度整理 sweep after a 階段總結 is saved (+1 request).
    // budgetAuto: inject up to budgetRatio % of the model's context; off: up to budgetChars characters.
    // injectAutoDepth: place the section right before the unconsolidated sent messages (capped at maxAutoInjectDepth); off: fixed injectDepth.
    // injectDepth: minimum/fallback messages before the latest one (0 = after the last, 999 = before the whole chat).
    return { version: factSettingsVersion, enabled: true, auto: true, deepAuto: true, review: false, everySummaries: 6, idleMinutes: 10, budgetAuto: true, budgetRatio: 6, budgetChars: 6000,
        maxCards: 40, recentFloors: 6, materialChars: 24000, injectReflection: true, injectAutoDepth: true, injectDepth: 2 };
}
// The automatic budget in characters (Chinese text runs close to one token per character): never below `min`, never
// above `max`, and `unknown` when the model's context cannot be read. A context slider at a million says nothing about
// how much a section should take of it; more than `max` is a fixed number the user sets.
export const budgetLimits = Object.freeze({ min: 800, max: 8000, unknown: 4000 });
export const maxAutoInjectDepth = 30;
export const isSentChatMessage = message => !!message && (!message.is_system || Array.isArray(message.extra?.tool_invocations));

// Places 劇情事實 right before the sent messages newer than `lastIntegratedFloor` so the snapshot up to floor N precedes
// floor N+1's summaries and prose without duplicating them or overriding newer events. Falls back to `injectDepth` when
// auto-depth is off, `injectDepth` is 999, or no newer sent messages exist yet; capped at `maxAutoInjectDepth`.
export function resolveFactsInjectDepth(facts, chat = [], { skippedFloors = null } = {}) {
    const settings = facts?.settings || {};
    const raw = settings.injectDepth;
    const base = raw === '' || raw == null || !Number.isFinite(Number(raw)) ? 2 : Math.max(0, Math.min(999, Math.round(Number(raw))));
    if (settings.injectAutoDepth === false || base >= 999) return base;
    const cursor = Number.isInteger(facts?.lastIntegratedFloor) ? facts.lastIntegratedFloor : -1;
    if (cursor < 0 || !Array.isArray(chat) || !chat.length) return base;
    const skipped = skippedFloors instanceof Set ? skippedFloors : new Set(skippedFloors || []);
    let afterCursor = 0;
    for (let id = cursor + 1; id < chat.length; id++) {
        if (!isSentChatMessage(chat[id]) || skipped.has(id)) continue;
        afterCursor += 1;
    }
    return afterCursor > 0 ? Math.min(maxAutoInjectDepth, Math.max(base, afterCursor)) : base;
}
export function injectionBudget(settings = {}, contextTokens = 0) {
    const ratio = Number(settings.budgetRatio) || 6;
    const context = Number(contextTokens) > 0 ? Math.round(Number(contextTokens)) : 0;
    if (settings.budgetAuto === false) return { chars: Number(settings.budgetChars) || 6000, auto: false, ratio, contextTokens: context };
    const chars = context ? Math.max(budgetLimits.min, Math.min(budgetLimits.max, Math.round(context * ratio / 100))) : budgetLimits.unknown;
    return { chars, auto: true, ratio, contextTokens: context };
}
// How long a field should be, told to the model. Nothing is cut when written: a field well past its limit is asked to
// be rewritten at the next 整理. Fields the user wrote and cards just imported are left as they are.
export const factFieldLimits = Object.freeze({
    person: { 處境: 60, 目標: 60, 認知: 60, 持有: 40, 偏好: 50, 性格: 40, 外貌: 40, 備註: 120 },
    relationship: { 雙方: 20, 當前關係: 40, 態度: 60, 基礎關係: 20 },
    place: { 描述: 60, 常在此處: 30 },
    item: { 持有者: 20, 描述: 40, 意義: 40 },
    thread: { 內容: 60, 狀態: 20, 起因: 50, 結果: 50, 參與者: 30, 期限: 20 },
    rule: { 說明: 100, 影響範圍: 30 },
    note: {},
});
const pastLimit = (kind, key, value) => { const limit = factFieldLimits[kind]?.[key]; return !!limit && String(value || '').length > limit * 1.3; };
export const overlongFields = card => card.updatedBy === 'import' ? []
    : factFields[card.kind].filter(key => !card.userFields?.includes(key) && pastLimit(card.kind, key, card.fields[key]));
export const cardTextLength = card => Object.values(card?.fields || {}).reduce((sum, value) => sum + String(value || '').length, 0);

export function createDefaultFacts() {
    return { version: 1, revision: 0, cards: [], reflection: { mainline: '', threads: '', arcs: '', tensions: '', updatedAt: null },
        history: [], doneStages: [], deepDoneStages: [], settings: createDefaultFactSettings(), lastRunAt: null, lastIntegratedFloor: -1, integrated: {}, lastActivityAt: null, conflicts: [], timelineVersion: 1 };
}

const text = (value, max = 4000) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
export const clip = (value, max) => { const source = String(value ?? ''); return source.length > max ? `${source.slice(0, max)}…` : source; };
export const normalizeName = value => text(value, 200).toLowerCase().replace(/[\s「」『』“”"'·・,，。.、()（）]/g, '');

export function normalizeFactSettings(value) {
    const defaults = createDefaultFactSettings();
    const source = value && typeof value === 'object' ? value : {};
    const number = (key, min, max) => Math.max(min, Math.min(max, Number(source[key] ?? defaults[key]) || defaults[key]));
    const version = Number(source.version) || 0;
    // Before v1.40 the budget was a fixed 6000 nobody could change: that moves to the automatic budget once; another
    // number someone set (an imported configuration) stays as a fixed budget.
    const budgetAuto = version >= 3 ? source.budgetAuto !== false : !(Number(source.budgetChars) && Number(source.budgetChars) !== 6000);
    const depth = source.injectDepth === '' || source.injectDepth == null ? NaN : Number(source.injectDepth);
    return { version: factSettingsVersion, enabled: version >= 2 ? !!source.enabled : defaults.enabled, auto: source.auto !== false, deepAuto: source.deepAuto !== false, review: !!source.review,
        everySummaries: number('everySummaries', 1, 50), idleMinutes: Math.max(0, Math.min(240, Number(source.idleMinutes ?? defaults.idleMinutes) || 0)),
        budgetAuto, budgetRatio: number('budgetRatio', 1, 30),
        budgetChars: number('budgetChars', 500, 60000), maxCards: number('maxCards', 5, 200), recentFloors: number('recentFloors', 1, 50),
        materialChars: number('materialChars', 2000, 120000), injectReflection: source.injectReflection !== false,
        injectAutoDepth: source.injectAutoDepth !== false,
        injectDepth: Number.isFinite(depth) ? Math.max(0, Math.min(999, Math.round(depth))) : defaults.injectDepth };
}

export const triggerCap = 8;
export function normalizeTriggers(values, name = '', aliases = []) {
    const taken = new Set([name, ...(Array.isArray(aliases) ? aliases : [])].map(normalizeName).filter(Boolean));
    const out = [];
    for (const raw of Array.isArray(values) ? values : []) {
        const item = text(raw, 40);
        const key = normalizeName(item);
        if (!item || item.length < 2 || !key || taken.has(key)) continue;
        taken.add(key);
        out.push(item);
        if (out.length >= triggerCap) break;
    }
    return out;
}

export function normalizeCard(value, index = 0) {
    if (!value || typeof value !== 'object') return null;
    const kind = factKinds.includes(value.kind) ? value.kind : null;
    const name = text(value.name, 200);
    if (!kind || !name) return null;
    const fields = {};
    for (const key of factFields[kind]) fields[key] = text(value.fields?.[key]);
    const aliases = [...new Set((Array.isArray(value.aliases) ? value.aliases : []).map(alias => text(alias, 200)).filter(alias => alias && normalizeName(alias) !== normalizeName(name)))];
    return {
        id: typeof value.id === 'string' && value.id ? value.id : `fact-${getHash(`${kind}|${name}|${index}`)}`,
        kind, name,
        aliases,
        // Scene trigger cues (distinct from aliases: they wake up the card for injection/recall without merging by name).
        triggers: kind === 'note' ? [] : normalizeTriggers(value.triggers, name, aliases),
        triggersBy: value.triggersBy === 'user' ? 'user' : 'facts',
        fields,
        status: value.status === 'retired' ? 'retired' : 'active',
        // Who set the status last: a status the user set is not changed by 整理 (it becomes a conflict instead).
        statusBy: value.statusBy === 'user' ? 'user' : 'facts',
        pinned: !!value.pinned,
        userFields: [...new Set((Array.isArray(value.userFields) ? value.userFields : []).filter(key => factFields[kind].includes(key)))],
        updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null,
        updatedBy: ['user', 'import', 'facts'].includes(value.updatedBy) ? value.updatedBy : 'facts',
        sourceStage: typeof value.sourceStage === 'string' ? value.sourceStage : null,
        // Key transitions of this card (see recordTransition): where it was, who held it, how the relationship stood.
        timeline: (Array.isArray(value.timeline) ? value.timeline : []).filter(item => item && typeof item === 'object' && typeof item.field === 'string')
            .map(item => ({ field: item.field, from: text(item.from, 400), to: text(item.to, 400), floor: Number.isInteger(item.floor) ? item.floor : null,
                at: typeof item.at === 'string' ? item.at : null, entryId: typeof item.entryId === 'string' ? item.entryId : null, ...(item.past ? { past: true } : {}),
                ...(Array.isArray(item.floors) && item.floors.length ? { floors: floorList(item.floors, 8) } : {}) })).slice(-timelineCap),
        // The floors whose 劇情摘要 mention this card (when it was consolidated): where its facts come from, and where
        // recall can look for the old events. Floors only; the text stays in the summaries.
        floors: floorList(value.floors, cardFloorCap),
        // Optional explicit causal origin floors (also parsed dynamically from 起因 floor anchors via cardCausalFloors).
        ...(Array.isArray(value.causalFloors || value.causes) && floorList(value.causalFloors || value.causes, 16).length
            ? { causalFloors: floorList(value.causalFloors || value.causes, 16) }
            : {}),
        // From which floor each current-state field (and `__status`) holds: the first floor of the batch that set it.
        // Material from before that floor cannot replace it (see applyFactsUpdate).
        asOf: Object.fromEntries(Object.entries(value.asOf && typeof value.asOf === 'object' ? value.asOf : {})
            .filter(([key, floor]) => (key === '__status' || factFields[kind].includes(key)) && Number.isInteger(floor))),
    };
}

export const cardFloorCap = 40;
// Sorted, unique, whole floors; the latest `max` are kept.
export function floorList(values, max = cardFloorCap) {
    return [...new Set((Array.isArray(values) ? values : []).filter(Number.isInteger))].sort((a, b) => a - b).slice(-max);
}

// Extracts floor numbers referenced in causal/provenance prose (“第 12 樓”, “第12–14樓”, “#12”).
export function extractFloorRefs(textValue, { maxSpan = 6, max = 16 } = {}) {
    const source = String(textValue || '');
    if (!source) return [];
    const out = [];
    for (const match of source.matchAll(/第\s*(\d{1,6})(?:\s*[-–—~至到]\s*(\d{1,6}))?\s*樓/g)) {
        const start = Number(match[1]);
        const end = match[2] != null ? Number(match[2]) : start;
        if (!Number.isInteger(start) || !Number.isInteger(end)) continue;
        const lo = Math.min(start, end), hi = Math.max(start, end);
        if (hi - lo <= maxSpan) { for (let f = lo; f <= hi; f++) out.push(f); }
        else out.push(lo, hi);
    }
    for (const match of source.matchAll(/(?:^|[^\w])#(\d{1,6})(?!\d)/g)) {
        const floor = Number(match[1]);
        if (Number.isInteger(floor)) out.push(floor);
    }
    return floorList(out, max);
}

export function cardCausalFloors(card) {
    if (!card) return [];
    const explicit = Array.isArray(card.causalFloors) ? card.causalFloors : [];
    const fromCause = card.fields?.起因 ? extractFloorRefs(card.fields.起因) : [];
    return floorList([...explicit, ...fromCause], 16);
}

export function cardEffectFloors(card) {
    if (!card?.fields?.結果) return [];
    return extractFloorRefs(card.fields.結果);
}

// The transitions worth keeping per card: the current-state fields changing from one value to another, and the
// card ending. Capped; the oldest give way. The first value of a field is not a transition. A value is kept short:
// the whole of it is in the history entry, and 經過 goes into every request and injected line.
export const timelineCap = 12;
const transitionChars = 80;
export function recordTransition(card, { field, from = '', to = '', floor = null, at = null, entryId = null, past = false, floors = [] }) {
    if (field !== '已結束' && field !== '恢復' && !from) return null;
    const item = { field, from: clip(text(from), transitionChars), to: clip(text(to), transitionChars), floor: Number.isInteger(floor) ? floor : null, at, entryId, ...(past ? { past: true } : {}),
        ...(floors.length ? { floors: floorList(floors, 8) } : {}) };
    card.timeline = [...(card.timeline || []), item].slice(-timelineCap);
    return item;
}
const transitionFields = kind => currentStateFields[kind] || [];
function recordChangeTransitions(card, change, { floor, at, entryId, floors = [] }) {
    if (change.created) return;
    for (const field of transitionFields(card.kind)) {
        // A long value rewritten short (請精簡) says the same thing: nothing happened in the story.
        if (change.compacted?.includes(field)) continue;
        const from = change.before?.[field] || '', to = change.after?.[field] || '';
        if (from !== to) recordTransition(card, { field, from, to, floor, at, entryId, floors });
    }
    if (change.statusAfter === 'retired' && change.statusBefore !== 'retired') recordTransition(card, { field: '已結束', floor, at, entryId, floors });
    if (change.statusAfter === 'active' && change.statusBefore === 'retired') recordTransition(card, { field: '恢復', floor, at, entryId, floors });
}

// The floor from which a card's field (or `__status`) holds. Cards from before v1.38.1 have no asOf: the latest
// 整理 that changed it tells, as the first floor after what had been consolidated before it.
export function stateFloor(facts, card, field) {
    if (Number.isInteger(card.asOf?.[field])) return card.asOf[field];
    for (const entry of [...(facts.history || [])].reverse()) {
        if (entry.undone || entry.trigger === 'user') continue;
        const change = entry.changes?.find(item => item.cardId === card.id);
        if (!change) continue;
        const moved = field === '__status' ? change.statusBefore !== change.statusAfter
            : (change.before?.[field] || '') !== (change.after?.[field] || '');
        if (!moved) continue;
        if (Number.isInteger(entry.floorFrom)) return entry.floorFrom;
        if (Number.isInteger(entry.floorBefore) && Number.isInteger(entry.floorTo)) return Math.min(entry.floorTo, entry.floorBefore + 1);
        return null;
    }
    return null;
}
// Chats from before v1.36.0 have the diffs in their history but no timelines: build them once from what is there.
export function seedTimelines(facts) {
    if (facts.timelineVersion === 1) return 0;
    let count = 0;
    for (const entry of facts.history || []) {
        if (entry.undone || entry.trigger === 'user') continue;
        for (const change of entry.changes || []) {
            const card = facts.cards.find(item => item.id === change.cardId);
            if (!card) continue;
            const before = card.timeline?.length || 0;
            recordChangeTransitions(card, change, { floor: entry.floorTo ?? null, at: entry.at, entryId: entry.id });
            count += (card.timeline?.length || 0) - before;
        }
    }
    facts.timelineVersion = 1;
    return count;
}
// The timeline in story order (a value recorded later from backfilled floors sits where it happened), and how one
// item reads: a change (from → to), a value that held at an older floor (past), an end or a return.
export const storyOrder = timeline => (timeline || []).map((item, index) => ({ item, index }))
    .sort((a, b) => (a.item.floor ?? Infinity) - (b.item.floor ?? Infinity) || a.index - b.index).map(({ item }) => item);
export function describeTransition(item, { max = 0 } = {}) {
    if (item.field === '已結束' || item.field === '恢復') return item.field;
    const show = value => max ? clip(value, max) : value;
    if (item.past) return `${item.field}：${show(item.from)}（當時）`;
    return `${item.field}：${show(item.from) || '（空）'} → ${show(item.to) || '（清空）'}`;
}
// A 線索 still standing: its 狀態 does not say it ended.
export const isOpenThread = card => card.kind === 'thread' && card.status === 'active' && !/已了|失效|完成|結束|放棄|作廢|取消/.test(card.fields.狀態 || '');
// The latest floor a card was touched at, for putting recent threads first.
export const latestFloor = card => Math.max(-1, ...(card.floors || []), ...Object.values(card.asOf || {}).filter(Number.isInteger), ...(card.timeline || []).map(item => item.floor).filter(Number.isInteger));

export function normalizeFacts(value) {
    const defaults = createDefaultFacts();
    const source = value && typeof value === 'object' ? value : {};
    const seen = new Set();
    const cards = (Array.isArray(source.cards) ? source.cards : []).map(normalizeCard).filter(card => card && !seen.has(card.id) && seen.add(card.id));
    const reflection = source.reflection && typeof source.reflection === 'object' ? source.reflection : {};
    return {
        version: 1,
        revision: Number.isInteger(source.revision) ? source.revision : 0,
        cards,
        reflection: { mainline: text(reflection.mainline), threads: text(reflection.threads), arcs: text(reflection.arcs), tensions: text(reflection.tensions),
            updatedAt: typeof reflection.updatedAt === 'string' ? reflection.updatedAt : null },
        history: (Array.isArray(source.history) ? source.history : []).filter(entry => entry && typeof entry === 'object' && typeof entry.id === 'string').slice(-60),
        doneStages: [...new Set((Array.isArray(source.doneStages) ? source.doneStages : []).filter(hash => typeof hash === 'string'))],
        // Stage summaries already swept by 深度整理; null on chats from before v1.45 so existing chapters are seeded once without triggering old sweeps.
        deepDoneStages: Array.isArray(source.deepDoneStages)
            ? [...new Set(source.deepDoneStages.filter(hash => typeof hash === 'string' && hash))]
            : null,
        settings: normalizeFactSettings(source.settings),
        lastRunAt: typeof source.lastRunAt === 'string' ? source.lastRunAt : defaults.lastRunAt,
        // How far the consolidation has read, as a floor: shown to the user, and the reference point for material
        // that arrives for older floors. Progress itself is `integrated`.
        lastIntegratedFloor: Number.isInteger(source.lastIntegratedFloor) ? source.lastIntegratedFloor : -1,
        // Every 劇情摘要 consolidated so far, by its id, with the text version that was read: an edited summary
        // (same id, new text) or one written later for an older floor is pending again. null = not yet migrated
        // from the floor cursor (chats from before v1.34.1); the controller fills it once the chat is loaded.
        integrated: source.integrated && typeof source.integrated === 'object'
            ? Object.fromEntries(Object.entries(source.integrated).filter(([hash, revision]) => hash && typeof revision === 'string'))
            : null,
        // When the last message was sent or received, for the idle check after a reload or a return to the foreground.
        lastActivityAt: typeof source.lastActivityAt === 'string' ? source.lastActivityAt : null,
        // What the model could not settle, for the user to pick (see addConflict).
        conflicts: (Array.isArray(source.conflicts) ? source.conflicts : []).filter(item => item && typeof item === 'object' && typeof item.id === 'string')
            .map(item => ({ ...item, status: ['open', 'accepted', 'dismissed'].includes(item.status) ? item.status : 'open' })).slice(-40),
        // 0 = card timelines not built yet from the history (chats from before v1.36.0); seedTimelines sets 1.
        timelineVersion: source.timelineVersion === 1 ? 1 : 0,
    };
}

// Summaries that no longer exist (deleted, or rescanned under another id) leave the record.
export function pruneIntegrated(facts, knownHashes) {
    if (!facts.integrated) return 0;
    const known = knownHashes instanceof Set ? knownHashes : new Set(knownHashes);
    let dropped = 0;
    for (const hash of Object.keys(facts.integrated)) if (!known.has(hash)) { delete facts.integrated[hash]; dropped += 1; }
    return dropped;
}

export function cardMatchesName(card, name) {
    const key = normalizeName(name);
    return !!key && (normalizeName(card.name) === key || card.aliases.some(alias => normalizeName(alias) === key));
}
export function isUserPersonaCard(card, userName = '') {
    if (!card || card.kind !== 'person') return false;
    if (cardMatchesName(card, '{{user}}')) return true;
    const clean = text(userName, 200);
    return !!clean && cardMatchesName(card, clean);
}

// Kinds that name the same sort of thing: a 約定 the model calls a thread one time and a rule the next is one card.
// A person, a place and an item with the same name are three.
const kindGroup = { person: 'person', relationship: 'relationship', place: 'place', item: 'item', thread: 'thread', rule: 'thread', note: 'note' };
export function findCards(cards, name, kind = null) {
    const group = kind ? kindGroup[kind] : null;
    return cards.filter(card => cardMatchesName(card, name) && (!group || kindGroup[card.kind] === group));
}
// A name names one card within its kind's group; without a kind, any card of that name.
export function findCard(cards, name, kind = null) {
    const matches = findCards(cards, name, kind);
    return matches.find(card => card.kind === kind) || matches.find(card => card.status === 'active') || matches[0] || null;
}

// Fields that state what is the case now. Anything a character says, believes or guesses goes to the note field
// instead, marked, so the model sees it as hearsay and the current state is not rewritten by it (except 認知, which
// explicitly records a person's epistemic boundaries, secrets known, and misconceptions).
export const currentStateFields = Object.freeze({ person: ['處境', '目標', '認知', '持有'], item: ['持有者'], relationship: ['當前關係'], thread: ['狀態'], place: ['常在此處'] });
export const noteFieldOf = Object.freeze({ person: '備註', item: '描述', relationship: '態度', thread: '內容', place: '描述', rule: '說明', note: '內容' });
export const hearsayMarker = /【(?:聲稱|猜測|推測|傳聞|已推翻|秘密)】|【[^】\n]{1,12}(?:認為|知道)】/;
const escapeRegExp = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// What a current-state field must not hold even when the model left out the marks: a value that opens with hearsay
// or a hedge, or with a known person saying or believing something. Returns the mark to add, or ''. Conservative:
// a value that opens with a place or an action (在酒館聽說了…, 沈硯說服了船長) is left alone.
export function reportedSpeech(value, people = []) {
    const source = String(value || '').trim();
    if (!source) return '';
    if (/^(?:據說|聽說|傳聞|傳言|有人說|有傳言|坊間傳)/.test(source)) return '【傳聞】';
    if (/^(?:似乎|好像|也許|或許|大概|可能|疑似|估計|興許)/.test(source)) return '【猜測】';
    const names = [...new Set(people.map(name => String(name || '').trim()).filter(name => name.length >= 2))].sort((a, b) => b.length - a.length);
    if (!names.length) return '';
    const subject = `(${names.map(escapeRegExp).join('|')})`;
    if (new RegExp(`^${subject}(?:說(?![服明話笑書和情])|聲稱|自稱|堅稱|宣稱|表示|承認自己)`).test(source)) return '【聲稱】';
    const belief = new RegExp(`^${subject}(?:以為|認為|相信|懷疑|猜測|覺得|堅信)`).exec(source);
    return belief ? `【${belief[1]}認為】` : '';
}
const clearMarker = /^【?清除】?$/;
// Added text joins the field on one line: an injected card is one line.
const appendText = (base, piece) => !piece ? base : String(base || '').includes(piece) ? base : base ? `${base}；${piece}` : piece;

// Something the model could not settle: the material contradicts a card and it cannot tell which is right, or one
// name may be two things. Kept open until the user picks; the card is not changed meanwhile.
function addConflict(facts, data, { now, taskId = null, floorTo = null }) {
    facts.conflicts ||= [];
    const same = facts.conflicts.find(item => item.status === 'open' && item.cardId === data.cardId && item.field === data.field && item.says === data.says);
    if (same) return null;
    const conflict = { id: `conflict-${getHash(`${now}|${data.cardId}|${data.field}|${data.says}|${facts.conflicts.length}`)}`, ...data, at: now, taskId, floorTo, status: 'open' };
    facts.conflicts.push(conflict);
    facts.conflicts = facts.conflicts.slice(-40);
    return conflict;
}

const occurrences = (haystack, needle) => {
    if (!needle || needle.length < 2) return 0;
    let count = 0, index = 0;
    while ((index = haystack.indexOf(needle, index)) >= 0) { count += 1; index += needle.length; }
    return count;
};
export function cardMentions(card, textValue) {
    const source = String(textValue || '').toLowerCase();
    return [card.name, ...card.aliases].reduce((sum, name) => sum + occurrences(source, String(name).toLowerCase()), 0);
}
export function cardTriggerHits(card, textValue) {
    if (!card?.triggers?.length) return 0;
    const source = String(textValue || '').toLowerCase();
    return card.triggers.reduce((sum, cue) => sum + occurrences(source, String(cue).toLowerCase()), 0);
}
export const cardInvolvesPerson = (person, card) => cardMentions(person, [card.name, ...(card.aliases || []), ...Object.values(card.fields || {})].join('\n')) > 0;

// Cards to send or inject for a piece of text: the ones it names (or triggers), pinned ones, and open 線索. Notes are the
// user's own guidance and come along too. A card that ended (a death, a closed 約定) comes only when the text
// names it. Ordered by how often the text names them. `namedOnly`: just the ones it names or triggers (a 整理 request).
export function selectRelevantCards(cards, textValue, { max = 40, includeNotes = true, namedOnly = false } = {}) {
    const scored = cards.map(card => ({ card,
        score: cardMentions(card, textValue) + (card.status === 'active' ? cardTriggerHits(card, textValue) * 0.5 : 0) + (namedOnly || card.status !== 'active' ? 0
            : (card.pinned ? 1000 : 0) + (isOpenThread(card) ? 100 : 0) + (includeNotes && card.kind === 'note' ? 500 : 0)) }));
    return scored.filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, Math.max(1, max)).map(item => item.card);
}

// Incoming field values: a string replaces, null (or 【清除】) clears, an omitted or empty one keeps. `add` holds
// sentences to append instead, so a model that has one thing to add need not copy the field to say it.
const cleanIncoming = (kind, fields) => {
    const set = {}, clear = [];
    for (const key of factFields[kind]) {
        const raw = fields?.[key];
        if (raw === null) { clear.push(key); continue; }
        const value = text(raw);
        if (clearMarker.test(value)) clear.push(key);
        else if (value) set[key] = value;
    }
    return { set, clear };
};

// Writes one 整理事實 result into the cards. Fields the model leaves out or empties are unchanged (省略=保持);
// fields the user edited are kept unless `overrideUser`. `sources` are the summaries this result read
// ({ hash, revision }): they are recorded as integrated, and the history entry carries them so an undo reopens them.
// Returns the history entry; a result that changed nothing still leaves a light entry (changes: []) when it read
// anything, so "checked" and "changed" are both on record. Null only when there was nothing at all to record.
// Time order: `floorFrom`–`floorTo` are the floors the material covers. A current-state field (or the card's end)
// set from a later floor is not replaced by material from before it: the older value goes into 經過 as what was
// true then. A card's status changes only through `retired` / `revived`, never because the card was mentioned.
// `mentionFloors(card)`: the floors of this result's material that mention the card (the controller reads the
// summaries); they go onto the card and the changes in its 經過.
export function applyFactsUpdate(facts, parsed, { trigger = 'facts', stageHash = null, deepStages = [], taskId = null, floorFrom = null, floorTo = null, sources = [], mentionFloors = null, now = new Date().toISOString(), overrideUser = false } = {}) {
    const floorBefore = facts.lastIntegratedFloor ?? -1;
    const from = Number.isInteger(floorFrom) ? floorFrom : Number.isInteger(floorTo) ? floorTo : null;
    // Material older than what the field already says: its last floor is before the floor the field holds from.
    const older = (card, field) => { const since = Number.isInteger(floorTo) ? stateFloor(facts, card, field) : null; return since != null && floorTo < since ? since : null; };
    const markState = (card, fields) => { if (from == null) return; card.asOf = { ...(card.asOf || {}) }; for (const field of fields) card.asOf[field] = from; };
    const pastIds = new Set();
    // Speakers for the hearsay check: the people on record and the ones this result names.
    const people = [...facts.cards, ...(Array.isArray(parsed?.cards) ? parsed.cards : [])].filter(card => card?.kind === 'person')
        .flatMap(card => [card.name, ...(Array.isArray(card.aliases) ? card.aliases : [])]);
    const changes = [], warnings = [], conflictIds = [];
    const entryId = `facts-${getHash(`${now}|${(facts.revision || 0) + 1}|${stageHash || ''}`)}`;
    const touched = new Set();
    const conflict = data => { const made = addConflict(facts, data, { now, taskId, floorTo }); if (made) conflictIds.push(made.id); };
    (Array.isArray(parsed?.cards) ? parsed.cards : []).forEach((incoming, index) => {
        const name = text(incoming?.name, 200);
        const kind = factKinds.includes(incoming?.kind) ? incoming.kind : null;
        if (!name) { warnings.push(`第 ${index + 1} 張卡沒有名字，已跳過`); return; }
        if (kind === 'note') { warnings.push(`「${name}」是便籤，模型不能修改，已跳過`); return; }
        const aliases = (Array.isArray(incoming.aliases) ? incoming.aliases : []).map(alias => text(alias, 200)).filter(Boolean);
        // The model may lead with a new spelling and give the recorded name as an alias. A name (or the names
        // together) that could mean two cards is not guessed at: the cards stay and the user decides.
        const candidates = [...new Set([name, ...aliases].flatMap(value => findCards(facts.cards, value, kind)))];
        if (candidates.length > 1) {
            const names = candidates.map(item => item.name);
            warnings.push(`「${name}」可能指 ${names.join('、')} 中的哪一個不明確，沒有改動`);
            conflict({ cardId: candidates[0].id, name: candidates[0].name, kind: candidates[0].kind, field: '身份', current: names.join(' / '),
                says: `材料裡的「${name}」${aliases.length ? `（別名 ${aliases.join('、')}）` : ''}同時對上了 ${names.join(' 和 ')}，可能是同一個，也可能不是` });
            return;
        }
        let card = candidates[0] || null;
        if (!card && !kind) { warnings.push(`「${name}」型別不明（${String(incoming?.kind || '')}），已跳過`); return; }
        if (card?.kind === 'note') { warnings.push(`「${name}」是便籤，模型不能修改，已跳過`); return; }
        if (card && touched.has(card.id)) return;
        const targetKind = card?.kind || kind;
        const { set: fields, clear } = cleanIncoming(targetKind, incoming.fields);
        const { set: added } = cleanIncoming(targetKind, incoming.add);
        // Hearsay in a current-state field moves to the note field, marked as it came.
        const note = noteFieldOf[targetKind];
        for (const key of currentStateFields[targetKind] || []) {
            if (!note || key === note || key === '認知') continue;
            for (const incomingFields of [fields, added]) {
                if (!incomingFields[key]) continue;
                const mark = hearsayMarker.test(incomingFields[key]) ? '' : reportedSpeech(incomingFields[key], people);
                if (!mark && !hearsayMarker.test(incomingFields[key])) continue;
                if (incomingFields === fields) fields[note] = appendText(fields[note] ?? card?.fields[note] ?? '', mark + fields[key]);
                else added[note] = appendText(added[note], mark + added[key]);
                delete incomingFields[key];
                warnings.push(`「${name}」的${key}寫的是傳聞或猜測，已移到${note}`);
            }
        }
        if (!card) {
            for (const [key, value] of Object.entries(added)) fields[key] = appendText(fields[key], value);
            if (!Object.keys(fields).length) { warnings.push(`「${name}」沒有任何內容，已跳過`); return; }
            card = normalizeCard({ id: `fact-${getHash(`${kind}|${name}|${now}|${index}`)}`, kind, name, aliases, triggers: incoming.triggers, causes: incoming.causes || incoming.causalFloors, fields, updatedAt: now, sourceStage: stageHash }, index);
            markState(card, transitionFields(kind).filter(key => card.fields[key]));
            facts.cards.push(card);
            touched.add(card.id);
            changes.push({ cardId: card.id, kind: card.kind, name: card.name, created: true, before: null, after: { ...card.fields }, statusBefore: null, statusAfter: 'active', kept: [] });
            return;
        }
        const before = { ...card.fields }, kept = [];
        const metaBefore = { updatedAt: card.updatedAt, updatedBy: card.updatedBy, sourceStage: card.sourceStage, aliases: [...card.aliases], triggers: [...(card.triggers || [])], triggersBy: card.triggersBy || 'facts', ...(card.causalFloors ? { causalFloors: [...card.causalFloors] } : {}), asOf: { ...(card.asOf || {}) }, statusBy: card.statusBy };
        const after = { ...card.fields };
        const stateKeys = transitionFields(card.kind);
        const stale = (key, value) => {
            if (!stateKeys.includes(key) || (card.fields[key] || '') === value) return false;
            const since = older(card, key);
            if (since == null) return false;
            warnings.push(`「${card.name}」的${key}來自第 ${floorTo} 樓，早於現狀（第 ${since} 樓起），保留現狀${value ? '，舊的記進經過' : ''}`);
            if (value) { recordTransition(card, { field: key, from: value, to: card.fields[key] || '', floor: floorTo, at: now, entryId, past: true }); pastIds.add(card.id); }
            return true;
        };
        for (const [key, value] of Object.entries(fields)) {
            if (!overrideUser && card.userFields.includes(key) && card.fields[key] && card.fields[key] !== value) { kept.push(key); continue; }
            if (stale(key, value)) continue;
            after[key] = value;
        }
        for (const key of clear) {
            if (!card.fields[key]) continue;
            if (!overrideUser && card.userFields.includes(key)) { kept.push(key); continue; }
            if (stale(key, '')) continue;
            after[key] = '';
        }
        for (const [key, value] of Object.entries(added)) {
            if (String(after[key] || '').includes(value)) continue;
            if (!overrideUser && card.userFields.includes(key) && card.fields[key]) { kept.push(key); continue; }
            if (stale(key, value)) continue;
            after[key] = appendText(after[key], value);
        }
        // A new spelling the model led with becomes an alias; the recorded name stays the name.
        const newAliases = [...new Set([name, ...aliases])].filter(alias => !cardMatchesName(card, alias));
        const allAliases = [...new Set([...card.aliases, ...newAliases])];
        let nextTriggers = card.triggers || [];
        let triggersChanged = false;
        if (Array.isArray(incoming.triggers)) {
            if (!overrideUser && card.triggersBy === 'user') kept.push('觸發詞');
            else {
                nextTriggers = normalizeTriggers(incoming.triggers, card.name, allAliases);
                triggersChanged = JSON.stringify(nextTriggers) !== JSON.stringify(card.triggers || []);
            }
        } else if (newAliases.length && card.triggers?.length) {
            nextTriggers = normalizeTriggers(card.triggers, card.name, allAliases);
            triggersChanged = JSON.stringify(nextTriggers) !== JSON.stringify(card.triggers || []);
        }
        const incomingCauses = Array.isArray(incoming.causes || incoming.causalFloors) ? floorList(incoming.causes || incoming.causalFloors, 16) : null;
        const causesChanged = incomingCauses !== null && JSON.stringify(incomingCauses) !== JSON.stringify(card.causalFloors || []);
        const changed = Object.keys(after).some(key => after[key] !== before[key]) || newAliases.length || triggersChanged || causesChanged;
        if (!changed) return;
        const moved = Object.keys(after).filter(key => after[key] !== before[key]);
        const compacted = moved.filter(key => after[key] && pastLimit(card.kind, key, before[key]) && !pastLimit(card.kind, key, after[key]));
        card.fields = after;
        card.aliases = allAliases;
        if (triggersChanged) card.triggers = nextTriggers;
        if (causesChanged) {
            if (incomingCauses.length) card.causalFloors = incomingCauses;
            else delete card.causalFloors;
        }
        markState(card, stateKeys.filter(key => moved.includes(key) && !compacted.includes(key)));
        card.updatedAt = now;
        card.updatedBy = trigger === 'user' ? 'user' : 'facts';
        card.sourceStage = stageHash ?? card.sourceStage;
        touched.add(card.id);
        // Only the fields that changed are kept: undo, the diff and the timeline all read just those (history is part of
        // the chat file, which is written whole on every save).
        changes.push({ cardId: card.id, kind: card.kind, name: card.name, created: false, before: Object.fromEntries(moved.map(key => [key, before[key]])),
            after: Object.fromEntries(moved.map(key => [key, after[key]])), statusBefore: card.status, statusAfter: card.status, kept, metaBefore, ...(compacted.length ? { compacted } : {}) });
    });
    // Confirmed merges (e.g. an early disguise card revealed to be a named character): reversible via mergedFrom.
    for (const raw of Array.isArray(parsed?.merge) ? parsed.merge : []) {
        const intoName = text(raw?.into, 200), fromName = text(raw?.from, 200);
        if (!intoName || !fromName) continue;
        const keep = findCard(facts.cards, intoName);
        const remove = keep ? findCard(facts.cards, fromName, keep.kind) : null;
        if (!keep || !remove || keep.id === remove.id || keep.kind === 'note' || remove.kind === 'note' || kindGroup[keep.kind] !== kindGroup[remove.kind]) continue;
        if (remove.updatedBy === 'user' || remove.statusBy === 'user' || remove.userFields?.length) {
            conflict({ cardId: keep.id, name: keep.name, kind: keep.kind, field: '身份', current: `${keep.name} / ${remove.name}`,
                says: `整理認為「${remove.name}」與「${keep.name}」是同一物件；因「${remove.name}」有你的修改，保留未並，可在卡片“⋯”裡手動合併` });
            continue;
        }
        const removedSnapshot = structuredClone(remove);
        let change = changes.find(item => item.cardId === keep.id);
        if (!change) {
            change = { cardId: keep.id, kind: keep.kind, name: keep.name, created: false, before: {}, after: {}, statusBefore: keep.status, statusAfter: keep.status, kept: [],
                metaBefore: { updatedAt: keep.updatedAt, updatedBy: keep.updatedBy, sourceStage: keep.sourceStage, aliases: [...keep.aliases], triggers: [...(keep.triggers || [])], triggersBy: keep.triggersBy || 'facts', asOf: { ...(keep.asOf || {}) }, statusBy: keep.statusBy, floors: [...(keep.floors || [])] } };
            changes.push(change);
        } else if (change.metaBefore && !change.metaBefore.floors) change.metaBefore.floors = [...(keep.floors || [])];
        const note = noteFieldOf[keep.kind];
        for (const key of factFields[keep.kind]) {
            if (!keep.fields[key] && remove.fields[key]) {
                if (!change.created && !(key in change.before)) change.before[key] = '';
                keep.fields[key] = remove.fields[key];
                change.after[key] = keep.fields[key];
            } else if (key === note && remove.fields[key] && !keep.userFields?.includes(key) && !String(keep.fields[key] || '').includes(remove.fields[key])) {
                if (!change.created && !(key in change.before)) change.before[key] = keep.fields[key] || '';
                keep.fields[key] = appendText(keep.fields[key], remove.fields[key]);
                change.after[key] = keep.fields[key];
            }
        }
        keep.aliases = [...new Set([...keep.aliases, remove.name, ...remove.aliases])].filter(alias => normalizeName(alias) !== normalizeName(keep.name));
        keep.triggers = normalizeTriggers([...(keep.triggers || []), ...(remove.triggers || [])], keep.name, keep.aliases);
        keep.floors = floorList([...(keep.floors || []), ...(remove.floors || [])]);
        const mergedCauses = floorList([...(keep.causalFloors || []), ...(remove.causalFloors || [])], 16);
        if (mergedCauses.length) keep.causalFloors = mergedCauses;
        keep.pinned = keep.pinned || remove.pinned;
        keep.updatedAt = now;
        facts.cards = facts.cards.filter(card => card.id !== remove.id);
        change.mergedFrom = [...(change.mergedFrom || []), removedSnapshot];
        touched.add(keep.id);
    }
    // Status changes: an end or a return the result names, from material not older than the current status, and not
    // over a status the user set (that becomes a conflict for the user).
    const setStatus = (card, status, label) => {
        const since = older(card, '__status');
        if (since != null) { warnings.push(`「${card.name}」${label}的材料（第 ${floorTo} 樓）早於它現在的狀態（第 ${since} 樓起），沒有改`); return; }
        if (card.statusBy === 'user') {
            conflict({ cardId: card.id, name: card.name, kind: card.kind, field: status === 'active' ? '恢復' : '結束', current: card.status === 'retired' ? '已結束（你設的）' : '在場（你設的）',
                says: `第 ${floorTo ?? '?'} 樓的材料說「${card.name}」${label}` });
            return;
        }
        let change = changes.find(item => item.cardId === card.id);
        if (!change) {
            change = { cardId: card.id, kind: card.kind, name: card.name, created: false, before: {}, after: {}, statusBefore: card.status, statusAfter: card.status, kept: [],
                metaBefore: { updatedAt: card.updatedAt, updatedBy: card.updatedBy, sourceStage: card.sourceStage, aliases: [...card.aliases], asOf: { ...(card.asOf || {}) }, statusBy: card.statusBy } };
            changes.push(change);
            card.updatedAt = now;
        }
        card.status = status;
        card.statusBy = 'facts';
        markState(card, ['__status']);
        change.statusAfter = status;
        touched.add(card.id);
    };
    // The same result may give a card its last state and end it (a death with where it happened).
    for (const name of Array.isArray(parsed?.retired) ? parsed.retired : []) {
        const card = findCard(facts.cards, text(name, 200));
        if (!card || card.kind === 'note' || card.status === 'retired') continue;
        setStatus(card, 'retired', '結束');
    }
    for (const name of Array.isArray(parsed?.revived) ? parsed.revived : []) {
        const card = findCard(facts.cards, text(name, 200));
        if (!card || card.kind === 'note' || card.status !== 'retired') continue;
        setStatus(card, 'active', '恢復');
    }
    for (const raw of Array.isArray(parsed?.conflicts) ? parsed.conflicts : []) {
        const name = text(raw?.name, 200), field = text(raw?.field, 50), says = text(raw?.says, 1000);
        if (!name || !says) continue;
        const card = findCard(facts.cards, name);
        if (!card) { warnings.push(`衝突裡的「${name}」沒有對應的卡片，已跳過`); continue; }
        const key = factFields[card.kind].includes(field) ? field : noteFieldOf[card.kind];
        conflict({ cardId: card.id, name: card.name, kind: card.kind, field: key, current: card.fields[key] || '', says });
    }
    const reflectionBefore = { ...facts.reflection };
    const incomingReflection = parsed?.reflection && typeof parsed.reflection === 'object' ? parsed.reflection : {};
    let reflectionChanged = false;
    for (const key of ['mainline', 'threads', 'arcs', 'tensions']) {
        const rawValue = incomingReflection[key];
        if (rawValue === null || clearMarker.test(text(rawValue))) {
            if (facts.reflection[key]) { facts.reflection[key] = ''; reflectionChanged = true; }
            continue;
        }
        const value = text(rawValue);
        if (value && value !== facts.reflection[key]) { facts.reflection[key] = value; reflectionChanged = true; }
    }
    if (reflectionChanged) facts.reflection.updatedAt = now;
    if (stageHash && !facts.doneStages.includes(stageHash)) facts.doneStages.push(stageHash);
    const sweptStages = (Array.isArray(deepStages) ? deepStages : []).filter(hash => typeof hash === 'string' && hash);
    if (sweptStages.length) {
        facts.deepDoneStages = [...new Set([...(Array.isArray(facts.deepDoneStages) ? facts.deepDoneStages : []), ...sweptStages])];
    }
    if (Number.isInteger(floorTo) && floorTo > floorBefore) facts.lastIntegratedFloor = floorTo;
    const read = (Array.isArray(sources) ? sources : []).filter(source => source && typeof source.hash === 'string' && source.hash)
        .map(source => ({ hash: source.hash, revision: String(source.revision ?? ''), floorEnd: Number.isInteger(source.floorEnd) ? source.floorEnd : null }));
    if (read.length) {
        facts.integrated ||= {};
        for (const source of read) facts.integrated[source.hash] = source.revision;
    }
    facts.lastRunAt = now;
    if (!changes.length && !reflectionChanged && !read.length && !stageHash && !sweptStages.length && !conflictIds.length && !pastIds.size) return null;
    facts.revision += 1;
    for (const change of changes) {
        const card = facts.cards.find(item => item.id === change.cardId);
        if (!card) continue;
        let floors = [];
        try { floors = floorList(mentionFloors?.(card) || []); } catch { floors = []; }
        if (floors.length) {
            // What this 整理 added (and what the cap pushed out), so an undo takes exactly that back.
            const before = card.floors || [];
            card.floors = floorList([...before, ...floors]);
            const added = card.floors.filter(floor => !before.includes(floor)), dropped = before.filter(floor => !card.floors.includes(floor));
            if (added.length) change.floorsAdded = added;
            if (dropped.length) change.floorsDropped = dropped;
        }
        recordChangeTransitions(card, change, { floor: Number.isInteger(floorTo) ? floorTo : null, at: now, entryId, floors });
        // The undo record keeps only what this change moved (aliases, state floors, who set the status, stage).
        const meta = change.metaBefore;
        if (meta) for (const key of ['aliases', 'triggers', 'triggersBy', 'causalFloors', 'asOf', 'statusBy', 'sourceStage', 'floors']) if (JSON.stringify(meta[key] ?? null) === JSON.stringify(card[key] ?? null)) delete meta[key];
    }
    const entry = { id: entryId, at: now, trigger, stageHash, ...(sweptStages.length ? { deepStages: sweptStages } : {}), taskId, changes,
        floorBefore, floorFrom: from, floorTo: Number.isInteger(floorTo) ? floorTo : null, sources: read, conflicts: conflictIds,
        reflectionBefore, reflectionAfter: reflectionChanged ? { ...facts.reflection } : null, warnings, undone: false };
    facts.history.push(entry);
    facts.history = facts.history.slice(-60);
    return entry;
}

// Puts the cards back the way they were before one entry (the latest by default). Cards created by it are removed.
// Only the fields that entry changed go back, and a field the user edited since keeps the user's value; the
// summaries it read are pending again.
export function undoFactsUpdate(facts, entryId = null, now = new Date().toISOString()) {
    const entry = entryId ? facts.history.find(item => item.id === entryId) : [...facts.history].reverse().find(item => !item.undone);
    if (!entry || entry.undone) return null;
    for (const change of [...entry.changes].reverse()) {
        if (Array.isArray(change.mergedFrom)) {
            for (const removed of change.mergedFrom) if (removed?.id && !facts.cards.some(item => item.id === removed.id)) facts.cards.push(structuredClone(removed));
        }
        const index = facts.cards.findIndex(card => card.id === change.cardId);
        if (index < 0) continue;
        if (change.created) { facts.cards.splice(index, 1); continue; }
        const card = facts.cards[index];
        const editedSince = card.updatedBy === 'user';
        for (const key of factFields[card.kind]) {
            const before = change.before?.[key] ?? '', after = change.after?.[key] ?? '';
            if (before === after) continue;
            if (editedSince && card.userFields.includes(key) && card.fields[key] !== after) continue;
            card.fields[key] = before;
        }
        card.status = change.statusBefore || card.status;
        if (change.metaBefore && !editedSince) {
            Object.assign(card, change.metaBefore, { ...(change.metaBefore.aliases ? { aliases: [...change.metaBefore.aliases] } : {}), ...(change.metaBefore.triggers ? { triggers: [...change.metaBefore.triggers] } : {}), ...(change.metaBefore.causalFloors ? { causalFloors: [...change.metaBefore.causalFloors] } : {}), ...(change.metaBefore.asOf ? { asOf: { ...change.metaBefore.asOf } } : {}), ...(change.metaBefore.floors ? { floors: [...change.metaBefore.floors] } : {}) });
            if ('causalFloors' in change.metaBefore && !change.metaBefore.causalFloors?.length) delete card.causalFloors;
        }
        else if (!editedSince) card.updatedAt = now;
        else if (change.metaBefore?.asOf) card.asOf = { ...change.metaBefore.asOf };
        if (!change.metaBefore?.floors && (change.floorsAdded || change.floorsDropped)) card.floors = floorList([...(card.floors || []).filter(floor => !(change.floorsAdded || []).includes(floor)), ...(change.floorsDropped || [])]);
    }
    for (const card of facts.cards) if (card.timeline?.some(item => item.entryId === entry.id)) card.timeline = card.timeline.filter(item => item.entryId !== entry.id);
    if (entry.reflectionAfter) facts.reflection = { ...entry.reflectionBefore };
    if (entry.stageHash) facts.doneStages = facts.doneStages.filter(hash => hash !== entry.stageHash);
    if (entry.deepStages?.length && Array.isArray(facts.deepDoneStages)) {
        const drop = new Set(entry.deepStages);
        facts.deepDoneStages = facts.deepDoneStages.filter(hash => !drop.has(hash));
    }
    if (Number.isInteger(entry.floorBefore) && entry.floorTo != null) facts.lastIntegratedFloor = entry.floorBefore;
    if (facts.integrated) for (const source of entry.sources || []) delete facts.integrated[source.hash];
    if (entry.conflicts?.length) facts.conflicts = (facts.conflicts || []).filter(item => !entry.conflicts.includes(item.id));
    entry.undone = true;
    entry.undoneAt = now;
    facts.revision += 1;
    return entry;
}

// The user settles a conflict: `accept` writes what the material said into the field (protected like an edit);
// `dismiss` keeps the card. An identity conflict (field 身份) has nothing to write and is only closed.
export function resolveConflict(facts, conflictId, choice, now = new Date().toISOString()) {
    const conflict = (facts.conflicts || []).find(item => item.id === conflictId);
    if (!conflict || conflict.status !== 'open') return null;
    const card = facts.cards.find(item => item.id === conflict.cardId);
    if (choice === 'accept' && card && factFields[card.kind].includes(conflict.field)) {
        const from = card.fields[conflict.field] || '';
        editCard(facts, card.id, { fields: { [conflict.field]: conflict.says } }, now);
        // What the user accepted is a change in the story, not a correction: it counts as a transition.
        if (transitionFields(card.kind).includes(conflict.field) && from !== card.fields[conflict.field]) {
            recordTransition(card, { field: conflict.field, from, to: card.fields[conflict.field], floor: conflict.floorTo ?? null, at: now, entryId: facts.history.at(-1)?.id || null });
        }
    }
    if (choice === 'accept' && card && (conflict.field === '恢復' || conflict.field === '結束')) {
        editCard(facts, card.id, { status: conflict.field === '恢復' ? 'active' : 'retired' }, now);
        recordTransition(card, { field: conflict.field === '恢復' ? '恢復' : '已結束', floor: conflict.floorTo ?? null, at: now, entryId: facts.history.at(-1)?.id || null });
    }
    conflict.status = choice === 'accept' ? 'accepted' : 'dismissed';
    conflict.resolvedAt = now;
    facts.revision += 1;
    return conflict;
}

// A user edit of one card: fields are the new values; a changed field is protected from later 整理.
export function editCard(facts, cardId, { name, aliases, triggers, fields = {}, status, pinned } = {}, now = new Date().toISOString()) {
    const card = facts.cards.find(item => item.id === cardId);
    if (!card) return null;
    const before = { ...card.fields }, statusBefore = card.status;
    if (typeof name === 'string' && text(name, 200)) card.name = text(name, 200);
    if (Array.isArray(aliases)) card.aliases = [...new Set(aliases.map(alias => text(alias, 200)).filter(alias => alias && normalizeName(alias) !== normalizeName(card.name)))];
    if (Array.isArray(triggers) && card.kind !== 'note') {
        const next = normalizeTriggers(triggers, card.name, card.aliases);
        if (JSON.stringify(next) !== JSON.stringify(card.triggers || [])) { card.triggers = next; card.triggersBy = 'user'; }
    }
    for (const key of factFields[card.kind]) {
        if (!(key in fields)) continue;
        const value = text(fields[key]);
        if (value === card.fields[key]) continue;
        card.fields[key] = value;
        if (!card.userFields.includes(key)) card.userFields.push(key);
    }
    if ((status === 'active' || status === 'retired') && status !== card.status) { card.status = status; card.statusBy = 'user'; }
    if (typeof pinned === 'boolean') card.pinned = pinned;
    card.updatedAt = now;
    card.updatedBy = 'user';
    facts.revision += 1;
    const entry = { id: `facts-${getHash(`${now}|${facts.revision}|${cardId}`)}`, at: now, trigger: 'user', stageHash: null, taskId: null,
        changes: [{ cardId, kind: card.kind, name: card.name, created: false, before, after: { ...card.fields }, statusBefore, statusAfter: card.status, kept: [] }],
        reflectionBefore: { ...facts.reflection }, reflectionAfter: null, warnings: [], undone: false };
    facts.history.push(entry);
    facts.history = facts.history.slice(-60);
    return card;
}

export function createCard(facts, { kind, name, aliases = [], triggers = [], fields = {}, pinned = false }, now = new Date().toISOString()) {
    const card = normalizeCard({ kind, name, aliases, triggers, triggersBy: triggers?.length ? 'user' : 'facts', fields, pinned, updatedAt: now, updatedBy: 'user' }, facts.cards.length);
    if (!card) return null;
    card.id = `fact-${getHash(`${kind}|${name}|${now}|${facts.cards.length}`)}`;
    card.userFields = Object.keys(card.fields).filter(key => card.fields[key]);
    facts.cards.push(card);
    facts.revision += 1;
    facts.history.push({ id: `facts-${getHash(`${now}|${facts.revision}|${card.id}`)}`, at: now, trigger: 'user', stageHash: null, taskId: null,
        changes: [{ cardId: card.id, kind: card.kind, name: card.name, created: true, before: null, after: { ...card.fields }, statusBefore: null, statusAfter: 'active', kept: [] }],
        reflectionBefore: { ...facts.reflection }, reflectionAfter: null, warnings: [], undone: false });
    facts.history = facts.history.slice(-60);
    return card;
}

// Two cards were one thing: the kept card gains the other's names and empty fields; the other is removed.
export function mergeCards(facts, keepId, removeId, now = new Date().toISOString()) {
    const keep = facts.cards.find(card => card.id === keepId), remove = facts.cards.find(card => card.id === removeId);
    if (!keep || !remove || keep === remove || keep.kind !== remove.kind) return null;
    keep.aliases = [...new Set([...keep.aliases, remove.name, ...remove.aliases])].filter(alias => normalizeName(alias) !== normalizeName(keep.name));
    keep.triggers = normalizeTriggers([...(keep.triggers || []), ...(remove.triggers || [])], keep.name, keep.aliases);
    for (const key of factFields[keep.kind]) if (!keep.fields[key] && remove.fields[key]) keep.fields[key] = remove.fields[key];
    keep.pinned = keep.pinned || remove.pinned;
    keep.updatedAt = now;
    keep.updatedBy = 'user';
    facts.cards = facts.cards.filter(card => card.id !== removeId);
    facts.revision += 1;
    return keep;
}

export function removeCard(facts, cardId) {
    const before = facts.cards.length;
    facts.cards = facts.cards.filter(card => card.id !== cardId);
    if (facts.cards.length === before) return false;
    facts.revision += 1;
    return true;
}

export function describeCard(card, { separator = '；', includeEmpty = false } = {}) {
    return factFields[card.kind].filter(key => includeEmpty || card.fields[key]).map(key => `${key} ${card.fields[key]}`).join(separator);
}

export function countCardsByKind(cards) {
    const counts = Object.fromEntries(factKinds.map(kind => [kind, 0]));
    for (const card of cards) if (card.status === 'active') counts[card.kind] += 1;
    return counts;
}
