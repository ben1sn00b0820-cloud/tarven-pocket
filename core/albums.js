// 相簿的分類: 收藏 and the 相簿 one makes. They only say which photos are in them (ids, the last one added first), apart from
// the pictures: a heart or a whole 相簿 moved writes no picture again, and 儲存到酒館 sends a line of text, not a file.
// Where a photo came from (繪圖, 正文, 聊天 …) goes by its name, as pictures have always been named when they are made.

export const FAVORITES = 'albums:favorites';
export const ALBUM_LIMITS = Object.freeze({albums: 100, name: 30});
/** The photos the phone drew, told apart by the name they are given: [key, label, pattern]. */
export const DRAWN_SOURCES = Object.freeze([
  ['draw', '繪圖 App', /^(?:NovelAI|GPT ?生圖|ComfyUI)-\d+\.(?:png|jpe?g|webp)$/],
  ['chat', '正文圖片', /^chat-\d+\.(?:png|jpe?g|webp)$/],
  ['peek', '查手機', /^查手機-.+-\d+\.(?:png|jpe?g|webp)$/],
  ['moments', '朋友圈', /^朋友圈-.+-\d+\.(?:png|jpe?g|webp)$/],
  ['assistant', '助手生圖', /^assistant-\d+\.(?:png|jpe?g|webp)$/],
  ['chatapp', '聊天圖片', /^聊天-.+-\d+\.(?:png|jpe?g|webp)$/],
  ['book', '繪本插圖', /^繪本-.+-\d+\.(?:png|jpe?g|webp)$/],
  ['wardrobe', '衣櫃試穿', /^衣櫃試穿-.+-\d+\.(?:png|jpe?g|webp)$/],
  ['plugin', '其他外掛', /^外掛-\d+\.(?:png|jpe?g|webp)$/],
]);
/** What the drawing app's tools make (放大, 去背景, 網格 …) is the drawing app's too, though 清除繪圖 has never counted it. */
const FROM_DRAW = /^(?:NovelAI|GPT ?生圖|ComfyUI)-/;
export const OWN_SOURCE = Object.freeze(['own', '自己匯入的']);
/**
 * Photos kept by an app, told apart the same way, that 清除繪圖 never counts: the 衣櫃's are the user's own clothes; a
 * role's 表情包 are what that role sends (gone, their stickers would be empty); 聊天長圖 are the user's own (0.9.33).
 */
export const KEPT_SOURCES = Object.freeze([['sprite', '立繪', /^立繪-\d+\.(?:png|jpe?g|webp)$/], ['trial', '試畫', /^試畫-.+-\d+\.(?:png|jpe?g|webp)$/], ['cover', '畫風效果圖', /^效果圖-.+-\d+\.(?:png|jpe?g|webp)$/], ['closet', '衣櫃', /^衣櫃-.+-\d+\.(?:png|jpe?g|webp)$/], ['stickers', '表情包', /^表情包-.+-\d+\.(?:png|jpe?g|webp|gif)$/], ['longshot', '聊天長圖', /^聊天長圖-\d{8}-\d{6}\.(?:png|jpe?g)$/]]);
const SOURCES = [...DRAWN_SOURCES, ...KEPT_SOURCES];
/** Where a photo came from, by its name. */
export function sourceOf(name) {
  const text = String(name || '');
  return SOURCES.find(([, , pattern]) => pattern.test(text))?.[0] || (FROM_DRAW.test(text) ? 'draw' : OWN_SOURCE[0]);
}
/** The photos by where they came from, those with any: [{key, label, rows}], in the order of the table. */
export function photoSources(rows) {
  const by = new Map();
  for (const row of rows) { const key = sourceOf(row.name); if (!by.has(key)) by.set(key, []); by.get(key).push(row); }
  return [...SOURCES.map(([key, label]) => [key, label]), OWN_SOURCE].filter(([key]) => by.has(key)).map(([key, label]) => ({key, label, rows: by.get(key)}));
}

const WEEK = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
/** The day a photo was kept, as a phone's album says it. */
export function dayLabel(time, now = Date.now()) {
  const day = new Date(time), today = new Date(now), start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const at = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime(), ago = Math.round((start - at) / 864e5);
  if (ago === 0) return '今天';
  if (ago === 1) return '昨天';
  if (ago > 1 && ago < 7) return WEEK[day.getDay()];
  return `${day.getFullYear() === today.getFullYear() ? '' : day.getFullYear() + '年'}${day.getMonth() + 1}月${day.getDate()}日`;
}
const timeOf = row => row.createdAt || row.updatedAt || 0;
/** The newest first (a photo made smaller or synced keeps when it was made). */
export const byNewest = rows => [...rows].sort((a, b) => timeOf(b) - timeOf(a));
/** Rows in the order given, under the day each was kept: [{label, rows}]. */
export function photoDays(rows, now = Date.now()) {
  const out = [];
  for (const row of rows) {
    const label = dayLabel(timeOf(row), now), last = out.at(-1);
    if (last?.label === label) last.rows.push(row); else out.push({label, rows: [row]});
  }
  return out;
}
/** A name for a 相簿: one line, not too long. Empty when there is nothing in it. */
export const albumName = value => [...String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()].slice(0, ALBUM_LIMITS.name).join('');
/** The 相簿 in order: 收藏 first, then as they were put; a photo that is gone (deleted on another device) is not counted. */
export function albumsInOrder(list, known = null) {
  const rows = known ? list.map(row => ({...row, photos: (row.photos || []).filter(id => known.has(id))})) : list.map(row => ({...row, photos: row.photos || []}));
  const place = row => row.id === FAVORITES ? -Infinity : Number.isFinite(row.order) ? row.order : row.at || 0;
  return rows.sort((a, b) => place(a) - place(b));
}
