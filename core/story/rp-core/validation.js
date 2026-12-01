const requirements = {
    person_created: ['id', 'name'], person_renamed: ['id', 'name'], person_trait_recorded: ['id', 'trait'],
    person_registered: ['id', 'name'], person_merged: ['id', 'into'], relationship_recorded: ['id', 'from', 'to', 'kind'], scene_recorded: ['location'],
    person_age_recorded: ['id', 'age'], person_moved: ['id', 'location'],
    person_state_started: ['id', 'stateId', 'description'], person_state_ended: ['id', 'stateId'],
    relationship_established: ['id', 'from', 'to', 'kind'], relationship_ended: ['id'],
    relationship_conflict: ['id', 'description'], relationship_milestone: ['id', 'description'],
    plan_proposed: ['id', 'title', 'participants'], promise_created: ['id', 'title', 'participants'],
    plan_accepted: ['id'], plan_modified: ['id'], plan_completed: ['id'], plan_cancelled: ['id'], plan_failed: ['id'],
    item_acquired: ['id', 'name'], item_registered: ['id', 'name'], item_lent: ['id', 'from', 'to', 'loanId'], item_gifted: ['id', 'from', 'to'],
    item_returned: ['id', 'loanId'], item_placed: ['id', 'from', 'location'], item_consumed: ['id', 'quantity'],
    item_quantity_changed: ['id', 'delta'], item_damaged: ['id'], item_destroyed: ['id'],
    location_created: ['id', 'name'], location_reparented: ['id', 'parent'],
    clock_set: [], clock_advanced: ['from', 'days', 'to'],
    person_state_revised: ['id', 'stateId'], person_trait_removed: ['id', 'trait'], plan_reopened: ['id'], item_restored: ['id'],
};
const contexts = new Set(['current', 'dream', 'hypothetical', 'flashback']);
const strings = ['id', 'into', 'name', 'trait', 'stateId', 'description', 'from', 'to', 'kind', 'title', 'loanId', 'owner', 'holder', 'location', 'parent', 'outcome', 'dueDescription'];
const reject = reason => ({ status: 'rejected', reason });
const pending = reason => ({ status: 'pending', reason });

// Structural rejection is separate from replay-time business prerequisites.
export function classifyCandidate(event) {
    const context = event.context ?? 'current';
    if (!contexts.has(context)) return reject('不支援的敘事上下文');
    if (event.track !== 'facts') return { status: 'valid' };
    if (context !== 'current') return reject('夢境、假設或回憶不能直接成為當前事實；請保留為觀察資料');
    if (event.action === 'state_updated') return ['model', 'user'].includes(event.origin?.kind) && event.data?.values && typeof event.data.values === 'object'
        ? { status: 'valid' } : reject('狀態更新缺少受控寫入來源');
    if (!Object.hasOwn(requirements, event.action)) return reject('不支援的事實行為');
    const data = event.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return reject('行為參數結構無效');
    if (data.visibility != null && !['observable', 'private', 'author'].includes(data.visibility)) return reject('狀態可見性無效');
    if (data.target != null && typeof data.target !== 'string') return reject('狀態指向物件無效');
    if (data.present != null && (!Array.isArray(data.present) || data.present.some(id => typeof id !== 'string' || !id))) return reject('在場人物無效');
    for (const key of strings) {
        if (data[key] != null && (typeof data[key] !== 'string' || data[key].length > 4000)) return reject('行為參數型別無效：' + key);
    }
    for (const key of ['quantity', 'delta', 'days', 'age']) {
        if (data[key] != null && !Number.isFinite(data[key])) return reject('行為數值無效：' + key);
    }
    if (data.quantity != null && (data.quantity < 0 || (event.action === 'item_consumed' && data.quantity === 0))) return reject('物品數量必須合法且消耗量大於零');
    if (data.age != null && (!Number.isSafeInteger(data.age) || data.age < 0)) return reject('年齡必須為非負整數');
    if (data.days != null && !Number.isSafeInteger(data.days)) return reject('相對天數必須為整數');
    if (data.mutual != null && typeof data.mutual !== 'boolean') return reject('雙方確認欄位型別無效');
    if (data.participants != null && (!Array.isArray(data.participants) || data.participants.some(id => typeof id !== 'string' || !id.trim()))) return reject('參與者結構無效');
    const nullable = new Set(event.action === 'person_moved' ? ['location'] : event.action === 'location_reparented' ? ['parent'] : []);
    for (const key of requirements[event.action]) {
        if (!Object.hasOwn(data, key) || (!nullable.has(key) && (data[key] == null || data[key] === '' || (Array.isArray(data[key]) && !data[key].length)))) return pending('缺少明確的行為資訊：' + key);
    }
    return { status: 'valid' };
}
