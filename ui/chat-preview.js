// A chat message as one line (the chat list, the 今天 page), apart from the chat app so the home screen does not load it.
import {callSummary} from '../core/call-summary.js';
import {formatSpiritAmount} from '../core/currency.js';

export const BLESSING = '恭喜發財，大吉大利';
export const you = who => who === 'me' ? '你' : who;
// 拍一拍字尾 (0.9.36): the patted one's own words come after.
export const patText = (m, name = you) => `${name(m.from)} 拍了拍 ${name(m.target)}${m.suffix || ''}`;
export const noticeText = (m, name = you) => name(m.from) + String(m.text).replaceAll('{對方}', () => name(m.target));
/** How long a voice message lasts, from its words (about five a second). */
export const seconds = m => m.recording?.duration || m.voiceDuration || Math.max(1, Math.min(60, Math.round((m.text || '').length / 5)));
export function preview(m, name = you) {
  if (!m) return '還沒有訊息';
  switch (m.kind) {
    case 'voice': return m.translation || m.text || '[舊訊息]';
    case 'photo': return '[圖片]';
    case 'sticker': return '[表情包]';
    case 'redpacket': return '[紅包] ' + (m.text || BLESSING);
    case 'transfer': return '[轉賬] ' + formatSpiritAmount(m.amount);
    case 'gift': return '[禮物] ' + (m.gift?.name || '');
    case 'location': return '[位置] ' + m.text;
    case 'song': return '[音樂] ' + (m.song?.title || '');
    case 'file': return '[檔案] ' + m.name;
    case 'forward': return '[聊天記錄] ' + (m.title || '');
    case 'letter': return '[信件]';
    case 'post': return '[帖子] ' + (m.post?.title || m.text || '');
    case 'outfit': return '[穿搭] ' + (m.outfit?.name || '');
    case 'web': return (m.page?.mediaKind === 'video' ? '[影片] ' : '[網頁] ') + (m.page?.title || m.page?.site || m.page?.url || '');
    case 'book': return '[繪本] ' + (m.book?.title || '');
    case 'dice': return '[骰子]';
    case 'call': return `[${callSummary(m)}]`;
    case 'pat': return patText(m, name);
    case 'notice': return noticeText(m, name);
    case 'recall': return name(m.from) + ' 撤回了一條訊息';
    default: return m.text;
  }
}
