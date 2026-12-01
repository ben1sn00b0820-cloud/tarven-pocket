import {worldText} from './world.js';
// The self-check report: facts gathered in the tavern page become sections of findings and a plain-text report that
// can be copied and sent to whoever is helping. Nothing here reads or prints keys.

const ENGINE_NAMES = {doubao: '豆包語音', custom: '自己的介面', nai: 'NovelAI', gpt: 'GPT 生圖', llm: '文字模型'};
const DRAW_NAMES = {nai: 'NovelAI', gpt: 'GPT 生圖', comfy: 'ComfyUI'};
const MARKS = {ok: '✓', warn: '⚠', error: '✗', info: '·'};
const item = (level, label, detail = '') => ({level, label, detail: String(detail ?? '')});
const time = at => new Date(at).toLocaleString('zh-TW', {hour12: false});

/** facts → {sections: [{title, items: [{level, label, detail}]}], text, counts: {ok, warn, error, info}} */
export function buildReport(f) {
  const sections = [];
  const add = (title, items) => { if (items.length) sections.push({title, items}); };

  const copies = f.plugin?.copies || [];
  add('外掛', [
    item('info', '版本', f.plugin?.version || '讀不到'),
    ...(f.plugin?.runtime?[item(f.plugin.version&&f.plugin.version!==f.plugin.runtime?'warn':'info','實際執行版本',f.plugin.runtime+(f.plugin.version&&f.plugin.version!==f.plugin.runtime?'；與已安裝版本不同，請重新整理酒館後再檢查':''))]:[]),
    copies.length > 1
      ? item('error', `裝了 ${copies.length} 份外掛`, `同時載入了：${copies.join('、')}。只留一份，把其餘的資料夾刪掉後重新整理頁面。`)
      : f.plugin?.oldCopy
        ? item('error', '還裝著舊版 ST-TTS', worldText('「ST-TTS · 角色對白」也在執行，會搶走傳音玉符的連線（顯示“設定頁面未連線”）、重複處理正文。在擴充套件管理裡刪除它，然後重新整理頁面。'))
        : item('ok', '只裝了一份')
  ]);

  add('酒館', [
    item('info', '版本', f.tavern?.version || '讀不到'),
    f.tavern?.mode === 'hook'
      ? item('ok', '顯示方式', '訊息格式鉤子（1.19 及以上）')
      : item('ok', '顯示方式', '相容方式（1.13.2～1.18：酒館畫完回覆後再畫一次）'),
    ...(f.extensions?.length ? [item('info', '已載入的第三方外掛', f.extensions.join('、'))] : [])
  ]);

  const b = f.browser || {};
  const storage = b.storage?.quota ? b.storage.usage / b.storage.quota : null;
  add('瀏覽器', [
    b.secure === false ? item('info', '用區域網 / http 地址開啟', '大部分功能照常；只有「備份帶上金鑰」（要加密）用不了，複製按鈕在個別瀏覽器裡可能不靈。想全都能用，用 localhost 或 HTTPS 開啟酒館。') : item('ok', '安全地址'),
    b.indexedDB === false ? item('error', '本地儲存不可用', '可能開了無痕模式或停用了網站資料，角色資料、相簿和聊天記錄都存不下來。') : item('ok', '本地儲存可用'),
    ...(b.probe?.keep ? [item('error', '本地儲存寫不進去', `這個環境裡連新建一個儲存都不行：${b.probe.keep}`)] : []),
    ...(b.probe?.file ? [item('error', '本地儲存存不了檔案', `相簿、語音快取這些帶檔案的存不下來：${b.probe.file}`)] : []),
    ...(b.probe?.stores || []).filter(s => s.error).map(s => item('error', `讀不了${s.label}`, `${s.error}（${s.name}）。把這份報告發給作者看；重啟和重新整理都不好的話，多半是這個庫本身出了問題`)),
    ...(storage === null ? [] : [item(storage > 0.9 ? 'warn' : 'info', '本地儲存用量', `${mb(b.storage.usage)} / ${mb(b.storage.quota)}${storage > 0.9 ? '，快滿了，可以清理不需要的圖片或備份後刪除舊記錄' : ''}`)]),
    ...(b.localStorage ? [item(b.localStorage.bytes > 4.5 * 1024 ** 2 ? 'warn' : 'info', 'localStorage 用量', `${Math.round(b.localStorage.bytes / 1024)} KB / 約 5 MB（酒館和所有外掛共用這一份）${b.localStorage.bytes > 4.5 * 1024 ** 2 ? '，快滿了：別的外掛或酒館存了很多東西，滿了以後它們可能存不了設定' : ''}`)] : []),
    ...(b.keys === 'localStorage' ? [item('warn', '金鑰存在 localStorage', '這個瀏覽器打不開資料庫，金鑰退回存在 localStorage；它滿了的話金鑰會存不上。')] : b.keys ? [item('ok', '金鑰存在瀏覽器資料庫', '不佔 localStorage，別的外掛把它佔滿也不影響')] : []),
    ...(b.agent ? [item('info', '瀏覽器', b.agent)] : [])
  ]);

  const keys = [];
  for (const [engine, k] of Object.entries(f.keys || {})) {
    if (!Object.hasOwn(ENGINE_NAMES, engine)) continue;
    const name = ENGINE_NAMES[engine] || engine;
    if (!k.set) { if (k.needed) keys.push(item('error', `${name} 沒有金鑰`, k.needed)); continue; }
    if (k.check === 'ok') keys.push(item('ok', `${name} 金鑰可用`, k.detail));
    else if (k.check === 'error') keys.push(item('error', `${name} 金鑰檢查失敗`, k.detail));
    else keys.push(item('info', `${name} 已填寫金鑰`, k.detail || '尚未檢查連線'));
  }
  add('金鑰', keys.length ? keys : [item('info', '還沒有填寫任何金鑰')]);

  const d = f.draw;
  if (d && (d.enabled || d.engine !== 'nai')) add('繪圖', [
    item('info', '用哪個畫', DRAW_NAMES[d.engine] || d.engine),
    ...(d.comfy ? [item(d.comfy.model || d.comfy.workflow ? 'info' : 'warn', 'ComfyUI', `${d.comfy.url} · ${d.comfy.model || '還沒選模型'} · ${d.comfy.workflow ? '自定義工作流' : '預設工作流'}`)] : [])
  ]);

  const r = f.reply;
  if (!r) add('最近一條回覆', [item('info', '當前聊天還沒有角色回覆')]);
  else {
    const items = [item('info', '訊息', `#${r.id}${r.name ? ' · ' + r.name : ''}`)];
    if (r.streaming) items.push(item('info', '正在生成中', '生成結束後再查一次更準確。'));
    if (!r.inChat) items.push(item('info', '當前顯示區域沒有這條訊息', '可能未滾動到這條訊息，或使用了自定義顯示介面。'));
    add('最近一條回覆', items);
  }
  if (f.errors?.length) add('最近的提示', f.errors.slice(-10).map(e => item(e.kind === 'error' ? 'warn' : 'info', time(e.at), e.message)));

  const counts = {ok: 0, warn: 0, error: 0, info: 0};
  for (const s of sections) for (const i of s.items) counts[i.level]++;
  return {sections, counts, text: reportText(f, sections, counts)};
}

function mb(bytes) { return bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(1) + ' GB' : Math.round(bytes / 1024 ** 2) + ' MB'; }

function reportText(f, sections, counts) {
  const lines = [`ST-iPhonie 自檢報告 · ${time(f.at || Date.now())}`, `問題 ${counts.error} · 提醒 ${counts.warn} · 正常 ${counts.ok}`, ''];
  for (const s of sections) {
    lines.push(`【${s.title}】`);
    for (const i of s.items) lines.push(`${MARKS[i.level]} ${i.label}${i.detail ? '：' + i.detail.replace(/\s*\n\s*/g, ' ') : ''}`);
    lines.push('');
  }
  lines.push('（報告裡沒有金鑰。）');
  return lines.join('\n');
}
