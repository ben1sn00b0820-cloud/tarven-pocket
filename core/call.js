// Text simulations of calls: request builders, history and reply parsing, without speech synthesis.
import {callClock, callSummary} from './call-summary.js';
import {promptText} from './prompt-rules.js';
import {parseDialogue} from './protocol.js';
import {languageName} from './languages.js';
import {messageLine, knowsRule, clockText, lastTheirs} from './chat.js';
export {callClock, callSummary};

// perTurn: lines kept from one answer (each is read aloud one after another); a talkative contact may say a lot.
export const CALL_LIMITS = Object.freeze({lines: 80, perTurn: 10, ring: [15, 60], history: 12});

/** auto: characters call on their own every `every` story replies, at most `dailyMax` a day; ring: seconds before a missed call;
 *  effect: a call sounds like a phone (the voice through a receiver's narrow band); off, it is the voice as made. */
export function defaultCalls() {
  return {auto: false, every: 12, dailyMax: 1, ring: 30, effect: true};
}
const count = (value, min, max, fallback) => { const n = Math.round(Number(value)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };
export function normalizeCalls(value) {
  const base = defaultCalls();
  if (!value || typeof value !== 'object') return base;
  return {auto: value.auto === true, every: count(value.every, 1, 100, base.every), dailyMax: count(value.dailyMax, 1, 10, base.dailyMax), ring: count(value.ring, ...CALL_LIMITS.ring, base.ring), effect: value.effect !== false};
}

import {fillSlots} from './prompt-rules.js';
const fill = fillSlots;
const who = (from, user) => from === 'me' ? user : from;

/** How the call reads in a transcript (the prompt of the next turn, or the chat history). */
export function callTranscript(lines, user) {
  return lines.map(l => `${who(l.from, user)}：${l.translation || l.text}`).join('\n');
}

/**
 * The request for one turn of a call.
 * mode: 'incoming' (the contact called and the user just answered), 'outgoing' (the user called and the contact just
 * picked up), 'reply' (the user said something), 'voicemail' (the user did not answer; the contact leaves a message).
 * contact: {name, persona, card, voice, language}; voiceRules: how this contact's lines are read (engine tags).
 */
export function buildCallRequest({prompts = {}, preset, mode, contact, lines = [], history = [], story = [], user = '我', userPersona = '', voiceFormat, voiceRules = '', reason = '', lore = '', memory = '', earlier = '', time = Date.now()}) {
  // Tavern Pocket: calls are text-only (no TTS); the voice preset entry stays out.
  const name = contact.name, voiced = false;
  const spoken = languageName(contact.language || 'zh');
  const values = {'使用者': user, '物件': name, '語音格式': '', '可發語音': '（只發文字）'};
  const rules = preset.entries.filter(e => e.id !== 'voice' && e.enabled && e.text.trim() && e.use.includes('call')).map(e => fill(e.text, values));
  const now = {'來電': mode === 'incoming', '去電': mode === 'outgoing', '通話中': mode === 'reply', '留言': mode === 'voicemail'};
  const system = promptText(prompts, 'call', 'system', {...now, '預設規則': rules.join('\n\n'), '使用者': user, '角色': name,
    '角色資料': (contact.persona || contact.card || '').trim() || '（沒有資料，按劇情裡的表現來）',
    '世界書': lore.trim(), '使用者設定': userPersona.trim(), '更早的劇情': earlier.trim(), '最近的劇情': story.map(s => `${s.name}：${s.text}`).join('\n'),
    '記憶': memory.trim(), '知情範圍': story.length || earlier.trim() ? knowsRule([name], user, {prompts}) : '',
    '聊天記錄': history.map(m => messageLine(m, user)).filter(Boolean).join('\n'), '原因': reason,
    '最多': CALL_LIMITS.perTurn - 1, '語音': voiced, '語音格式': voiceFormat, '語言': spoken, '不是中文': spoken !== '中文',
    '朗讀規則': voiced && voiceRules ? voiceRules : ''});
  const turn = promptText(prompts, 'call', 'turn', {...now, '使用者': user, '角色': name, '使用者剛說': lines.at(-1)?.from === 'me'});
  const said = lines.length ? `【通話內容】\n${callTranscript(lines, user)}\n\n` : '';
  // 現即時間, when turned on (core/chat.js clockText): since the contact's last message in the chat.
  const clock = clockText(prompts, {now: time, last: lastTheirs(history)});
  return [{role: 'system', content: system}, {role: 'user', content: (clock ? clock + '\n\n' : '') + said + turn}];
}

const HANGUP = /^\s*[[【(（]\s*(結束通話|掛電話|掛了|結束通話)\s*[\]】)）]\s*$/;
/**
 * The contact's lines from the model's reply: [{text, translation, emotion}] (text is what is read aloud; translation
 * is what the user reads) and whether the contact hangs up. Lines with the voice tag keep the original language.
 */
export function parseCallReply(reply, {name, user = '我', voiceFormat, voiced = false}) {
  const rawReply = String(reply ?? '').trim();
  // A gateway can return an error document with a successful HTTP status.
  if (/^(?:<!doctype html|<html[\s>])/i.test(rawReply))throw Error('通話介面返回了網頁，未收到臺詞');
  if(rawReply.startsWith('{')){
    let packet;
    try { packet=JSON.parse(rawReply); } catch { /* ordinary speech may contain braces */ }
    if(packet?.error || Array.isArray(packet?.choices))throw Error('通話介面返回了未解析的響應，未收到臺詞');
  }
  const body = rawReply.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').replace(/<think(?:ing)?>[\s\S]*$/i, '').replace(/```[a-z]*\n?|```/g, '');
  const out = [];
  let hangup = false;
  for (let raw of body.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    if (HANGUP.test(raw) || /[[【(（]\s*(結束通話|掛電話|掛了|結束通話)\s*[\]】)）]/.test(raw)) { hangup = true; raw = raw.replace(/[[【(（]\s*(結束通話|掛電話|掛了|結束通話)\s*[\]】)）]/g, ''); if (!raw.trim()) continue; }
    const named = raw.match(/^\s*(?:\*\*)?([^:：\n]{1,40}?)(?:\*\*)?\s*[:：]\s*(.*)$/);
    let content = raw;
    if (named && named[1].trim() === name) content = named[2];
    else if (named && [user, '我', '旁白'].includes(named[1].trim())) continue; // the user's line, written by mistake
    const voice = voiceFormat ? parseDialogue(content, voiceFormat)[0] : null;
    if (voice) {
      const translation = voice.translation.trim(), text = voice.text.trim();
      if (voiced && text) out.push({text, translation: translation || text, emotion: voice.emotion || 'calm'});
      else if (translation || text) out.push({text: translation || text, translation: translation || text, emotion: voice.emotion || 'calm'});
    } else {
      const plain = content.replace(/<[^>]+>/g, '').trim().replace(/^[「“"『](.*)[」”"』]$/s, '$1').trim();
      if (plain) out.push({text: plain.slice(0, 600), translation: plain.slice(0, 600), emotion: 'calm'});
    }
    if (out.length >= CALL_LIMITS.perTurn) break;
  }
  return {lines: out, hangup};
}

