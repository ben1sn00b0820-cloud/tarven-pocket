import test from 'node:test';
import assert from 'node:assert/strict';
import { createSuperModifierAI } from '../pocket/super-modifier-ai.js';

const character = {
    id: 'char_a', name: '雲璃', present: false, source: '角色庫',
    fields: [
        { id: 'energy', label: '精力', group: '狀態', type: 'bar', value: 50, min: 0, max: 100 },
        { id: 'mood', label: '心情', group: '狀態', type: 'text', value: '好' }
    ]
};

function fixture(response, selected = 'tavern') {
    const calls = [];
    const answer = () => typeof response === 'function' ? response() : response;
    const context = {
        chatId: 'chat-a',
        chat: [{ mes: 'PRIVATE_CHAT_SENTINEL' }],
        extensionSettings: { connectionManager: { profiles: [{ id: 'my-profile', api: 'openai', model: 'model-a' }] } },
        CONNECT_API_MAP: { openai: { selected: 'openai', source: 'openai' } },
        ConnectionManagerRequestService: {
            async sendRequest(profileId, messages) {
                calls.push({ profileId, messages });
                return { content: await answer() };
            }
        },
        async generateRaw({ prompt }) {
            calls.push({ profileId: 'tavern', messages: prompt });
            return answer();
        }
    };
    const backend = { settings: { aiModels: { characters: selected } } };
    return { context, calls, propose: createSuperModifierAI({ context: () => context, backend }) };
}

test('超級修改系統 uses the chosen character model and only proposes validated changes', async () => {
    const h = fixture('```json\n{"operations":[{"fieldId":"energy","value":55},{"label":"劍術","type":"number","value":3}]}\n```', 'profile:my-profile');
    const before = structuredClone(character);
    const changes = await h.propose(character, '精力加五，劍術設為 3');
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].profileId, 'my-profile');
    const payload = JSON.parse(h.calls[0].messages.at(-1).content);
    assert.equal(payload.character.fields[0].value, 50);
    assert.doesNotMatch(JSON.stringify(h.calls), /PRIVATE_CHAT_SENTINEL/);
    assert.equal(changes[0].fieldId, 'energy');
    assert.equal(changes[0].value, 55);
    assert.equal(changes[1].label, '劍術');
    assert.equal(changes[1].value, 3);
    assert.ok(changes.every(change => change.characterId === character.id));
    assert.deepEqual(character, before);
});

test('超級修改系統 rejects malformed or misdirected proposals, including partially valid batches', async () => {
    for (const bad of [
        { fieldId: 'energy', value: 101 },
        { fieldId: 'energy', value: '99' },
        { fieldId: 'unlisted', value: 1 },
        { characterId: 'char_b', fieldId: 'energy', value: 60 },
        { fieldId: 'energy', value: 5, op: 'delete' }
    ]) {
        const h = fixture(JSON.stringify({ operations: [{ fieldId: 'mood', value: '平靜' }, bad] }));
        await assert.rejects(h.propose(character, '改精力'));
    }
    for (const reply of ['無法修改', '{"operations":[]}', '{"operations":[{"__proto__":{},"fieldId":"energy","value":1}]}']) {
        await assert.rejects(fixture(reply).propose(character, '改精力'));
    }
    assert.equal(character.fields[1].value, '好');
});

test('超級修改系統 discards a response after switching chats', async () => {
    let finish;
    const h = fixture(() => new Promise(resolve => { finish = resolve; }));
    const pending = h.propose(character, '精力改成 55');
    h.context.chatId = 'chat-b';
    finish('{"operations":[{"fieldId":"energy","value":55}]}');
    await assert.rejects(pending, /聊天已切換/);
});
