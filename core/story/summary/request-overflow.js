// A request longer than the model can read: each provider words the refusal its own way. These are the wordings seen
// from the APIs people use for summaries; a message that matches none goes on as it was.
const overflowPatterns = [
    /maximum context length/i, // OpenAI, DeepSeek, vLLM, OpenRouter, Ollama
    /context[ _-]?length/i, // context_length_exceeded
    /context (?:size|window)/i, // llama.cpp
    /prompt is too long/i, // Anthropic
    /input token count.{0,40}exceeds/i, // Gemini
    /too (?:large|long) for (?:the )?model/i, // Mistral
    /exceeded model token limit/i, // Kimi
    /range of input length/i, // DashScope (Qwen)
    /上下文.{0,8}(?:超|過長|限制|上限|不足|不夠)/,
    /(?:超出|超過).{0,8}(?:上下文|最大長度|長度限制)/,
];

export function isContextOverflow(message) {
    const text = String(message || '');
    return overflowPatterns.some(pattern => pattern.test(text));
}

// What to change, by what the request was for: the panels' own words, so the user finds the switch.
const advice = {
    epic: '多次總結的材料太長，超過了模型一次能讀的長度（上下文）。請在“總結”頁重新點“生成多次總結”，在“生成幾條”裡選“分批”，每批少放幾段階段總結；也可以換一個上下文更長的模型。',
    stage: '階段總結的材料太長，超過了模型一次能讀的長度（上下文）。請在“總結”頁重新點“生成階段總結”，在“生成幾章”裡選“分批”，每批少放幾條；也可以換一個上下文更長的模型。',
    story: '補寫時一次發的樓層太長，超過了模型一次能讀的長度（上下文）。請重新補寫，把每批的樓層數調小；也可以換一個上下文更長的模型。',
};
const otherAdvice = '這次發給模型的內容太長，超過了模型一次能讀的長度（上下文）。請減少一次處理的內容，或者換一個上下文更長的模型。';

// The failure as the user reads it: what to change, then what the provider said. A custom API failure carries the
// provider's words after its own advice (formatApiFailure), and only those are quoted, since that advice was generic.
export function explainContextOverflow(message, kind) {
    const text = String(message || '');
    if (!isContextOverflow(text)) return text;
    const marker = '介面原話：';
    const quoted = text.includes(marker) ? text.slice(text.lastIndexOf(marker) + marker.length) : text;
    const said = quoted.replace(/\s+/g, ' ').trim();
    return `${advice[kind] || otherAdvice}${text.includes(marker) ? marker : '原來的報錯：'}${said.length > 240 ? `${said.slice(0, 240)}…` : said}`;
}
