export function normalizeCustomApiBaseUrl(value) {
    return String(value || '').trim().replace(/\/+$/, '');
}

export function getCustomChatCompletionsUrl(baseUrl) {
    return getApiEndpoint(baseUrl, 'chat/completions');
}

export function getCustomModelsUrl(baseUrl) {
    return getApiEndpoint(baseUrl, 'models');
}

export function getCustomEmbeddingsUrl(baseUrl) {
    return getApiEndpoint(baseUrl, 'embeddings');
}

export function getCustomRerankUrl(baseUrl) {
    return getApiEndpoint(baseUrl, 'rerank');
}

// The base SillyTavern's custom chat-completion source expects: it appends /chat/completions and /models itself.
export function getCustomApiRootUrl(baseUrl) {
    const url = new URL(getApiEndpoint(baseUrl, 'chat/completions'));
    url.pathname = url.pathname.replace(/\/chat\/completions$/, '');
    return url.toString().replace(/\/+$/, '');
}

// Requests SillyTavern's server sends for us ("經酒館後端轉發"), so a provider that blocks browser requests (CORS,
// "Failed to fetch") still answers. The plugin's own key is sent as a header that replaces the key SillyTavern
// keeps for its custom source; without a key the header is empty, so that stored key is never sent elsewhere.
export function buildTavernCustomRequest(baseUrl, apiKey) {
    return {
        chat_completion_source: 'custom',
        custom_url: getCustomApiRootUrl(baseUrl),
        custom_include_headers: JSON.stringify({ Authorization: apiKey ? `Bearer ${apiKey}` : '' }),
    };
}
export const tavernChatCompletionsUrl = '/api/backends/chat-completions/generate';
export const tavernModelsUrl = '/api/backends/chat-completions/status';

// Official catalog snapshot, not an authenticated account/model-list response.
// https://cloud.baidu.com/doc/qianfan/s/Dmrabu8b6 (checked 2026-09-22)
const qianfanPersonalModels = Object.freeze([
    'qianfan-code-latest',
    'deepseek-v4-pro', 'deepseek-v4-pro-0813', 'deepseek-v4-flash', 'deepseek-v4-flash-0731',
    'glm-5.3', 'glm-5.3-flash', 'glm-5.2', 'glm-5.1', 'kimi-k2.6',
]);

export function getQianfanPersonalModelCatalog(baseUrl, purpose = 'chat') {
    let url;
    try { url = new URL(normalizeCustomApiBaseUrl(baseUrl)); } catch { return null; }
    if (url.origin !== 'https://qianfan.baidubce.com' || url.username || url.password) return null;
    const path = url.pathname.replace(/\/+$/, '');
    if (/^\/anthropic\/tokenplan\/personal(?:\/v1\/(?:messages|models))?$/.test(path)) {
        throw new Error('此處使用 OpenAI 協議，請填寫千帆個人版地址 https://qianfan.baidubce.com/v2/tokenplan/personal。');
    }
    if (!/^\/v2\/tokenplan\/personal(?:\/(?:chat\/completions|models|embeddings?|rerank))?$/.test(path)) return null;
    if (purpose === 'embedding') throw new Error('千帆 Token Plan 個人版不提供嵌入模型候選；請為向量索引配置獨立的嵌入介面。');
    if (purpose === 'rerank') throw new Error('千帆 Token Plan 個人版不提供重排模型候選；請為精排配置支援 /v1/rerank 的介面。');
    return {
        source: 'official-catalog', models: [...qianfanPersonalModels],
        notice: '已載入千帆個人版官方文件候選（2026-09-22）；未驗證介面金鑰，實際可用模型以套餐為準。',
    };
}

function getApiEndpoint(baseUrl, endpoint) {
    const url = new URL(normalizeCustomApiBaseUrl(baseUrl));
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('介面地址必須使用 http 或 https。');
    url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|embeddings?|models|rerank)$/i, '') + `/${endpoint}`;
    url.hash = '';
    return url.toString();
}

// Names are hints, not capability verification. Unknown/private models remain available.
export function extractEmbeddingModelCandidates(payload) {
    const all = extractCustomModelIds(payload);
    const candidates = all.filter(id => /embed|\bbge\b|\be5[-_]|gte[-_]|jina[-_]embeddings/i.test(id) && !/rerank/i.test(id));
    return candidates.length ? candidates : all;
}

export function extractRerankModelCandidates(payload) {
    const all = extractCustomModelIds(payload);
    const candidates = all.filter(id => /rerank|bge-reranker|bce-reranker/i.test(id));
    return candidates.length ? candidates : all;
}

export function formatApiFailure(response, action = '介面請求失敗', detail = '') {
    const status = Number(response?.status);
    const advice = {
        401: '認證失敗，請檢查此介面的金鑰；只填金鑰本身，不要附加 Bearer。',
        403: '訪問被拒絕，請檢查賬戶許可權或服務商限制。',
        404: '地址或模型不存在，請檢查基礎地址（通常以 /v1 結尾）和模型 ID。',
        429: '請求限流或額度不足，請檢查服務商額度並稍後重試。',
    }[status] || (status >= 500 ? '服務商暫時異常，請稍後重試。' : '請檢查介面配置和服務商狀態。');
    return `${action}：${status || '未知狀態'}。${advice}${detail ? `介面原話：${detail}` : ''}`;
}

export function extractCustomModelIds(payload) {
    const models = Array.isArray(payload?.data)
        ? payload.data.map(item => item?.id || item?.name).filter(Boolean)
        : [];
    return [...new Set(models.map(item => String(item).trim()).filter(Boolean))].sort();
}
