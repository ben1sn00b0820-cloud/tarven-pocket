const labels = {
    rewrite: '查詢改寫', story: '單獨摘要／補寫', stage: '階段總結', epic: '多次總結',
    facts: '整理事實', embedding: 'Embedding', rerank: '向量精排',
};

export function createRequestCounts() {
    const chats = new WeakMap();
    function counts(state) {
        if (!chats.has(state)) chats.set(state, { total: 0, round: null, before: {} });
        return chats.get(state);
    }
    function begin(state, type = 'normal') {
        if (['normal', 'regenerate', 'swipe', 'continue', 'impersonate', ''].includes(type)) counts(state).round = {};
    }
    function record(state, kind) {
        const chat = counts(state);
        const group = chat.round ?? chat.before;
        group[kind] = (group[kind] || 0) + 1;
        chat.total++;
    }
    function describe(state) {
        const chat = counts(state);
        const items = Object.entries(chat.round ?? chat.before).map(([kind, n]) => (labels[kind] || '其他生成') + ' ' + n + ' 次');
        const period = chat.round ? '自本輪發送起' : '首次傳送前';
        return '剪輯臺額外請求 · ' + period + '：' + (items.join('、') || '0 次') + '。當前聊天本頁累計 ' + chat.total + ' 次（含重試）。';
    }
    return { begin, record, describe };
}
