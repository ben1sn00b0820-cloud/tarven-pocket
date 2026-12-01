// 正文聯動手機 (its own module since 0.9.36): one sheet, opened from 設定 → 正文 and from the chat app's 聊天設定 — what
// happens on the phone in the story (messages, photos, money, presents, songs, calls, 朋友圈, group messages) really
// arrives on the phone, written by the story model at the end of its reply or, with 回覆後單獨配音 or 配圖, in that
// request; besides, every so many replies someone may text first, and by the real time (按現即時間主動找你).
import {toggle, help, esc, btn, groupTitle} from './common.js';
import {promptOn} from '../core/prompt-rules.js';

export const storyLinkNote = (s, threads = []) => `手機→正文：${threads.filter(t => t.story === true).length} 段一直帶著 · 正文→手機：${s.chat.proactive?.on ? '開' : '關'}`;

export function storyLinkSheet(ctx, {onClose = () => {}, over = false, threadId = '', onPick = null} = {}) {
  const {api} = ctx;
  const d = ctx.dialog('正文和手機', '', {over});
  let threads = [], epoch = 0;
  const label = t => t.type === 'group' ? t.name : t.members?.[0] || t.name;
  const refresh = async () => {
    const ticket = ++epoch;
    try { const next = await api.listThreads(); if (!d.live || ticket !== epoch) return; threads = next; paint(); }
    catch (error) { if (d.live) ctx.notify(error.message, {error: true}); }
  };
  const paint = () => {
    if (!d.live) return;
    const s = api.getState(), o = s.chat.proactive, after = (s.general.voiceEnabled !== false && s.general.voiceMode === 'separate') || (s.draw.enabled && s.draw.mode === 'separate');
    const current = threads.find(t => t.id === threadId), waiting = api.chatPendingBring?.(), kept = threads.filter(t => t.story === true);
    const keep = (t, field, title) => toggle(field, title, t.story === true, field === 'story-keep' ? '每次寫正文都帶上這段聊天的記憶和還沒整理的訊息，會多佔一些正文的字數。' : '');
    d.body.innerHTML = (current ? groupTitle('這段聊天') + `<div class="group pad">${onPick ? `<div class="setting-row"><span>這一次 · 選幾條${help('挑幾條訊息，原樣帶進下一次正文，用一次就沒了。再選一次會替換掉之前選的。')}</span>${btn('bring-pick', '選幾條', 'chip-button')}</div>` : ''}${keep(current, 'story-keep', '一直帶著')}</div>` : '')
      + groupTitle('手機 → 正文') + (waiting ? `<p class="hint">和${esc(waiting.name)}的聊天有 ${waiting.count} 條等著帶進下一次正文 ${btn('bring-cancel', '取消', 'text-button')}</p>` : '<p class="hint">沒有等著帶進下一次正文的訊息。</p>')
      + (kept.length ? `<p class="hint">一直帶著的聊天</p><div class="group pad">${kept.map((t, i) => keep(t, `keep-${i}`, esc(label(t)))).join('')}</div>` : '<p class="hint">在聊天裡點頂上的「帶進劇情」可以挑訊息或讓正文一直記得這段聊天。</p>')
      + groupTitle('正文 → 手機') + `<div class="group pad">${toggle('p-on', '正文裡的事發到手機', o.on, '開啟後，正文裡有人用手機聯絡你——發訊息、發照片、轉賬、發紅包、送禮物、分享歌曲、打電話，或者發了朋友圈、在群裡說話——這些事會真的出現在小手機上：訊息進聊天，電話會響，動態進朋友圈。正文裡只留一行「📱 誰給你發了訊息」。\n\n照片：能出圖時會畫出來；沒開出圖就是一張文字照片，寫著拍到了什麼，以後也能點「畫出來」。\n\n只有角色 App 裡的角色和手機裡的聯絡人能發；群訊息只發到已經有的群。什麼時候發、怎麼發，在預設 App 的聊天預設裡改「正文裡主動發訊息」這條規則（用在「正文」）。')}
      ${o.on && api.restoreLatestPhoneText ? btn('restore-text','補收最近一條手機訊息','text-button') : ''}
      ${o.on ? `<p class="hint">${after ? '現在開著「回覆後單獨配音 / 配圖」：手機上的事在那次請求裡一起寫，正文請求不變，也不多花一次請求。' : '正文模型寫回復時順手寫在最後，不多花一次請求。開了「回覆後單獨配音 / 配圖」的話，會改成在那次請求裡一起寫。'}</p>` : ''}
      <div class="field"><span>每幾條正文，手機這邊來找你一次${help('0：每條正文都可以順手用手機聯絡你，發不發由正文自己決定。設成幾：每隔這麼多條正文才有一次機會——這一條正文可以順手發；沒發的話，再單獨問一個角色（優先是當前卡的角色）這時會不會主動找你，問一次用文字模型請求一次，TA 覺得沒理由就不發。其餘幾條正文不會被告知可以用手機，所以不會每輪都來訊息（手動加的聯絡人也一樣）。什麼時候會發由聊天預設裡「正文裡主動發訊息」這條規則決定。')}</span><input data-field="p-every" type="number" min="0" max="100" value="${o.every}" ${o.on ? '' : 'disabled'}></div>
      ${toggle('time-sync', '現即時間同步', clockOn(), '控制送給模型的現即時間資訊，包括私聊、群聊、電話、帶進正文的手機聊天，以及記憶整理和回憶。關閉後不自動附上真實日期、時分和時間跨度；聊天內容中自己寫的時間仍保留。小手機介面顯示和儲存的時間照常，切換後下一次請求生效。規則文字仍可在「預設 → 系統提示詞 → 現即時間」裡修改。')}
      ${toggle('p-clock', '按現即時間主動找你', o.clock, '酒館頁面開著的時候，角色會按現實的時間自己來訊息：早上（7–10 點）、睡前（22 點以後）、很久沒聊（6 個小時沒有訊息）各最多一次，凌晨 1–7 點不來。每次單獨問一個角色（優先是當前卡的角色）這時會不會找你，一次用文字模型請求一次，TA 覺得沒理由就不發；算進下面的「每天最多」。\n\n群裡也會偶爾自己聊幾句：10–23 點之間，兩個小時沒人說話的群（也包括你不在的旁觀群），一天最多三次、隔三個小時以上，沒話題就不聊。\n\n要先開啟上面的「現即時間同步」。說什麼在「預設 → 系統提示詞 → 現即時間」的「主動找你」和「群裡自己聊」幾段裡改。')}
      ${o.clock && !clockOn() ? '<p class="hint">「現即時間同步」還關著：開啟上面的開關後，才會按時間來找你。</p>' : ''}
      <div class="field"><span>手機這邊來找你，每天最多${help('填 0 是不限。正文裡發來的、單獨問出來的和按現即時間來的都算，只算真的發來的，TA 決定不發的那次不算。到了上限，今天的正文就不再被告知可以用手機。')}</span><input data-field="p-dailyMax" type="number" min="0" max="99" value="${o.dailyMax}" ${o.on || o.clock ? '' : 'disabled'}></div></div>`;
  };
  const clockOn = () => promptOn(api.getState().promptRules, 'now');
  paint();
  refresh();
  d.onClose(() => { Promise.resolve().then(onClose).catch(error => { if (d.live) ctx.notify(error.message, {error: true}); }); });
  d.body.addEventListener('click', async e => {
    const action = e.target.closest('[data-action]')?.dataset.action;
    try {
      if (action === 'restore-text') {
        const button=e.target.closest('button');
        if(button.disabled) return;
        button.disabled=true; button.setAttribute('aria-busy','true');
        try {
          const n=await api.restoreLatestPhoneText();
          ctx.notify(n ? `已補回 ${n} 條聊天文字` : '這條回覆沒有可補回的已投遞文字');
        } finally { button.disabled=false;button.removeAttribute('aria-busy'); }
      }
      if (action === 'bring-pick' && onPick) { d.close(); onPick(); }
      if (action === 'bring-cancel') { await api.chatCancelBring?.(); ctx.notify('已取消，這次不帶聊天進正文'); await refresh(); }
    } catch (error) { ctx.notify(error.message, {error: true}); }
  });
  d.body.addEventListener('change', async e => {
    const field = e.target.dataset.field || '';
    try {
      if (field === 'story-keep' || field.startsWith('keep-')) {
        const t = field === 'story-keep' ? threads.find(t => t.id === threadId) : threads.filter(t => t.story === true)[Number(field.slice(5))];
        if (t) await api.updateThread(t.id, {story: e.target.checked});
        await refresh();
      } else if (field === 'time-sync') {
        api.savePromptRule('now', {...api.getState().promptRules?.now, enabled:e.target.checked});
        paint();
      } else if (field.startsWith('p-')) {
        const key = field.slice(2);
        api.saveChatOptions({proactive: {[key]: key === 'on' || key === 'clock' ? e.target.checked : Number(e.target.value)}});
        paint();
      }
    } catch (error) { ctx.notify(error.message, {error: true}); paint(); }
  });
  return d;
}

export const storyPhoneSheet = storyLinkSheet;
