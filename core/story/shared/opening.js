// 開場白: the character messages before the first user message. The card wrote them, not the model, so they carry
// no summary, table edits or state events of their own. They are recorded together with the first reply instead.

// Only once the user has written something: until then a lone character message is simply the latest reply.
// `hidden`: floors the plugin hid (樓層收納). SillyTavern marks a hidden message as a system one, but a hidden
// 開場白 is still the 開場白.
export function openingFloors(chat = [], { hidden = null } = {}) {
    const floors = [];
    for (let index = 0; index < chat.length; index++) {
        const message = chat[index];
        if (!message) continue;
        if (message.is_user) return floors;
        if ((!message.is_system || hidden?.has(index)) && String(message.mes || '').trim()) floors.push(index);
    }
    return [];
}

export function firstUserFloor(chat = []) {
    return chat.findIndex(message => message?.is_user);
}

export function isOpeningFloor(chat = [], floor) {
    return openingFloors(chat).includes(Number(floor));
}

// True while the first reply is being written or re-rolled: nothing but that reply follows the first user message.
export function isFirstReplyTurn(chat = []) {
    const first = firstUserFloor(chat);
    if (first < 0 || !openingFloors(chat).length) return false;
    const after = chat.slice(first + 1).filter(message => message && !message.is_system);
    return !after.length || (after.length === 1 && !after[0].is_user);
}

export function openingText(chat = [], clean = value => String(value || '')) {
    return openingFloors(chat).map(floor => clean(chat[floor].mes)).filter(text => text.trim()).join('\n\n');
}

export function openingNote(part) {
    return `上面第一條角色訊息是開場白，它的${part}還沒有記錄。本輪請連同開場白裡已經發生的內容一起記上，不要單獨重複。`;
}
