import {promptText} from './prompt-rules.js';
import {currentDm} from './chats.js';

export function readingSources(settings = {}) {
  return {userPersona:settings.withUserPersona !== false, persona: settings.withPersona !== false, lore: settings.withLore === true,
    story: settings.withStory === true, history: settings.withHistory === true};
}

// Only the visible excerpt crosses into chat. Never pass the book reader, archive, or later chapters.
export function readingContext(book, {chapter = 0, page = 1, text = '', annotation = false} = {}, prompts = {}) {
  return promptText(prompts, 'reading-together', 'rule', {'書名': String(book.title).slice(0, 100), '章節': String(book.chapters[chapter]?.title || '').slice(0, 100), '頁碼': page, '當前頁': String(text).slice(0, 2200), '批註': annotation ? '這次只說一句簡短的吐槽或感想，不超過四十字。' : '像在手機私聊裡一樣回應對方對這一頁說的話。'});
}
export async function readingSend(api, book, visible, text, {blob = null, annotation = false, quote = ''} = {}) {
  if (!book.companion) throw Error('先選一個一起看書的人');
  const sources = readingSources(book.settings);
  if (annotation) return api.readingNote({sources, companion: book.companion, reading: readingContext(book, {...visible, annotation: true}, api.readState().promptRules), blob});
  const thread = currentDm(await api.listThreads(), book.companion) || await api.createThread({type: 'dm', members: [book.companion]});
  const context = readingContext(book, {...visible, annotation}, api.readState().promptRules);
  const messages = [{from: 'me', kind: 'text', text: String(text || '').trim() || '這一頁你有什麼感想？', ...(quote ? {quote: {from: `《${book.title}》`, text: String(quote).slice(0, 200)}} : {})}];
  const pageKey = JSON.stringify([book.id || book.title, visible.chapter, visible.para || 0]);
  const previous = blob ? await api.getThread(thread.id) : null;
  if (blob && !previous?.messages.some(m => m.readingPage === pageKey)) {
    const photo = await api.addPhoto({blob, name: `《${book.title}》第 ${visible.page} 頁`});
    messages.unshift({from: 'me', kind: 'photo', readingPage: pageKey, photoId: typeof photo === 'string' ? photo : photo.id});
  }
  await api.appendChat(thread.id, messages, {read: true});
  await api.chatReply(thread.id, {reading: context, sources, pageKey: blob ? pageKey : ''});
  return api.getThread(thread.id);
}
