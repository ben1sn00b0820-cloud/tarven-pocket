// iPhone Safari (WebKit) drops IndexedDB connections, most often after the page sat in the background: the old
// connection then refuses every transaction ("Connection to Indexed Database server lost"). A fresh connection
// usually works again, so the stores reconnect once before giving up with this message.
export const LOST_MESSAGE = '瀏覽器斷開了本地儲存（iPhone 上頁面在後臺放久了常見），請重新整理頁面後再試';

/** Whether a failed transaction looks like a dropped connection rather than a full disk or a bad value. */
export function connectionLost(error) {
  if (!error) return false;
  if (['InvalidStateError', 'UnknownError', 'TransactionInactiveError'].includes(error.name)) return true;
  return /connection|closing|closed|server lost/i.test(String(error.message || ''));
}

/** What the browser really said, for whoever reads the report: a restart that does not help means it was not a lost connection after all. */
const rawError = error => error ? `${error.name || 'Error'}${error.message ? '：' + String(error.message).slice(0, 80) : ''}` : '';
export const lostError = cause => Object.assign(new Error(`${LOST_MESSAGE}。重啟還這樣的話，到「設定 → 自檢」看是哪裡出的問題${cause ? `（${rawError(cause)}）` : ''}`), {code: 'STORAGE_LOST', cause});
/** A moment before reconnecting: WebKit's storage process may be starting again. */
export const breath = () => new Promise(resolve => setTimeout(resolve, 150));

const STORES = {'st-tts-library-v1': '資料庫（相簿、收藏、備忘錄）', 'st-tts-audio-v1': '語音快取', 'st-iphonie-chats-v1': '聊天記錄', 'st-iphonie-moments-v1': '朋友圈', 'st-iphonie-apps-v1': '論壇、查手機、賬本', 'st-iphonie-memory-v1': '記憶', 'st-iphonie-sounds-v1': '音效', 'st-iphonie-music-v1': '音樂和寫的歌', 'st-iphonie-paint': '畫畫的作品'};
const within = async (work, ms = 4000, onLate = () => {}) => {
  let timer, expired = false;
  const watched = Promise.resolve(work).then(value => { if (expired) onLate(value); return value; });
  try { return await Promise.race([watched, new Promise((_, reject) => { timer = setTimeout(() => { expired = true; reject(Object.assign(Error('一直沒有回應'), {name: 'Timeout'})); }, ms); })]); }
  finally { clearTimeout(timer); }
};
const done = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
/** Opens a store as it is, or null when there is none. It is never made here: an empty one under that name would stay without its tables. */
function existing(factory, name) {
  return new Promise((resolve, reject) => {
    let none = false;
    const request = factory.open(name);
    request.onupgradeneeded = () => { none = true; request.transaction.abort(); };
    request.onerror = event => { event.preventDefault?.(); if (none) resolve(null); else reject(request.error); };
    request.onsuccess = () => resolve(request.result);
  });
}
/** Whether a row, and a row with a file in it, can be kept here at all, in a store made for it and then removed. */
async function canKeep(factory) {
  const name = 'st-iphonie-check-v1', opening = factory.open(name, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore('rows', {keyPath: 'id'});
  const db = await done(opening);
  try {
    const put = row => new Promise((resolve, reject) => { const tx = db.transaction('rows', 'readwrite'); tx.objectStore('rows').put(row); tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); tx.onerror = () => reject(tx.error); });
    await put({id: 'text', text: 'x'});
    let file = '';
    try {
      await put({id: 'file', blob: new Blob(['x'], {type: 'text/plain'})});
      const row = await done(db.transaction('rows').objectStore('rows').get('file'));
      if (row?.blob?.size !== 1) file = '存進去的檔案讀回來不對';
    } catch (error) { file = rawError(error); }
    return {file};
  } finally { db.close(); factory.deleteDatabase(name); }
}
/** The self-check's look at local storage: {keep, file, stores: [{name, label, error}]}; only what is wrong has an error. Changes nothing of the player's. */
export async function probeStorage(factory = globalThis.indexedDB) {
  if (!factory?.open) return null;
  const out = {keep: '', file: '', stores: []};
  try { out.file = (await within(canKeep(factory))).file; } catch (error) { out.keep = rawError(error); }
  for (const [name, label] of Object.entries(STORES)) {
    let error = '';
    try {
      const db = await within(existing(factory, name), 4000, db => db?.close());
      if (db) {
        try {
          const table = db.objectStoreNames[0];
          if (!table) error = '裡面是空的，沒有資料表';
          else await within(done(db.transaction(table).objectStore(table).count()));
        } finally { db.close(); }
      }
    } catch (failure) { error = rawError(failure); }
    out.stores.push({name, label, error});
  }
  return out;
}
