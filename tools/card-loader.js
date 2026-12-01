// 小手機（ST-iPhonie）載入器 —— 把這一整段放進角色卡的「酒館助手」腳本里：
// 先開啟這張卡，擴充套件 → 酒館助手 →「指令碼」頁 →「+ 指令碼」→ 選「角色指令碼庫」→ 整段粘進「指令碼內容」→ 確認；
// 再把「角色指令碼」那一欄右邊的開關開啟（自己新建的卡，這個開關一開始是關的）。
//
// 卡里不放小手機的程式碼，只放這一小段：
// · 玩家還沒裝小手機：先問要不要裝，同意了就用酒館自己的「安裝擴充套件」從 GitHub 裝上，再提示重新整理頁面。
//   只問一次，玩家說不裝就不會每次開啟卡都問。
// · 已經裝了：直接用玩家自己的小手機，它跟著酒館的擴充套件更新走，一直是最新版。
// · 下面 CARD 裡可以寫這張卡給小手機的建議（都可以不寫）。加之前都會先問玩家，已經有的名字不會重複加。
//
// 卡里的人放哪一欄，由你決定：
// · roles（角色）：放進小手機的「角色 App」，整部手機都認得——聊天、朋友圈、論壇、畫圖、衣櫃、查手機……
//   appearance 是畫圖用的英文 tag（髮色、瞳色、髮型、衣著這類，不寫也行），畫到這個人時會自動帶上。
//   之後玩家可以在角色 App 裡給 TA 配音色。
// · contacts（聯絡人）：只在聊天 App 裡能聊的人（同學、店員、網友……），不進角色 App。
//
// 自己除錯：把 debug 改成 true，儲存指令碼，重新整理頁面再開啟這張卡——
// · 每一步會在酒館右上角提示一下（找沒找到小手機、加了幾個角色和聯絡人……），瀏覽器控制台裡也有「[小手機載入器]」開頭的記錄；
// · 不記「已經問過」：每次開啟卡都會重新問，方便反覆試。要從頭再試一遍，先在角色 App / 聊天 App 裡把加過的人刪掉。
// · 釋出前改回 false。
//
// 別的功能（音色、主題、預設……）玩家在小手機裡自己設；卡作者想改小手機本身，請到 GitHub 提建議，
// 改這段指令碼只會改到這張卡自己。
//
// （整段放在一對大括號裡：同一個頁面裡跑第二次也不會衝突。）

{
const CARD = {
  // 這張卡的名字（問玩家時顯示），不寫就叫「這張卡」
  name: '',
  // 角色：進角色 App，整部手機都認得。例子：
  // roles: [{name: '名字', persona: '人設：性格、身份、和你的關係、說話方式……', appearance: '1girl, long black hair, red eyes, school uniform'}],
  roles: [],
  // 聯絡人：只在聊天 App 裡能聊。例子：
  // contacts: [{name: '名字', persona: '人設：性格、和你的關係、說話方式……'}],
  contacts: [],
  // 開啟卡以後直接開啟小手機的哪個 App：'' 不開啟，'chat' 聊天，'wardrobe' 衣櫃，'generator' 生成器，'music' 音樂……
  open: '',
  // 除錯：true 時每一步都提示，也不記「問過了」（見上面「自己除錯」）。釋出前改回 false。
  debug: false,
};

(async () => {
  const REPO = 'https://github.com/hey8v0/ST-iPhonie';
  // 酒館助手的指令碼可能跑在頁面裡的一個框中：小手機和酒館都在外面那一層。
  const top = (() => { try { return window.parent && window.parent.SillyTavern ? window.parent : window; } catch { return window; } })();
  const ctx = top.SillyTavern && top.SillyTavern.getContext ? top.SillyTavern.getContext() : null;
  const say = text => (top.toastr ? top.toastr.info(text) : console.info(text));
  const step = text => { if (!CARD.debug) return; console.info('[小手機載入器] ' + text); say('小手機載入器：' + text); };
  if (!ctx) { step('沒找到酒館（SillyTavern.getContext）'); return; }
  const ask = async (title, text) => {
    if (typeof ctx.callGenericPopup !== 'function') return top.confirm(`${title}\n\n${text}`);
    const box = top.document.createElement('div'), h = top.document.createElement('h3'), p = top.document.createElement('p');
    h.textContent = title; p.textContent = text; box.append(h, p);
    return await ctx.callGenericPopup(box, ctx.POPUP_TYPE.CONFIRM) === ctx.POPUP_RESULT.AFFIRMATIVE;
  };
  const who = String(CARD.name || '').trim() || '這張卡';
  const list = value => (Array.isArray(value) ? value : []).filter(x => x && String(x.name || '').trim());
  step('開始');

  // A slow start is not the same as a disabled extension.
  let phone = null;
  for (let i = 0; i < 60 && !(phone = top.stIphonie); i++) await new Promise(r => setTimeout(r, 500));

  if (!phone) {
    step('沒找到小手機');
    // Discover every installed third-party folder, including manually renamed ZIP installs.
    // If discovery cannot be trusted, leave installation to the extension panel rather than risk a duplicate.
    let there = !!top.__stIphonieCopies?.size;
    if (!there) {
      try {
        const response = await fetch('/api/extensions/discover', {cache: 'no-store', headers: ctx.getRequestHeaders()});
        if (!response.ok) throw Error('discover');
        const all = await response.json();
        if (!Array.isArray(all)) throw Error('discover');
        const folders = [...new Set(all.map(row => typeof row === 'string' ? row : row?.name).filter(name => typeof name === 'string' && /^third-party\/[^/\\?#]+$/.test(name) && !['.', '..'].includes(name.split('/')[1])))];
        let unknown = false;
        for (let at = 0; at < folders.length && !there; at += 4) {
          const results = await Promise.all(folders.slice(at, at + 4).map(async name => {
            try {
              const r = await fetch('/scripts/extensions/' + name.split('/').map(encodeURIComponent).join('/') + '/manifest.json', {cache: 'no-store'});
              if (!r.ok) throw Error('manifest');
              const manifest = await r.json();
              return manifest?.display_name === 'ST-iPhonie';
            } catch { unknown = true; return false; }
          }));
          there = results.some(Boolean);
        }
        if (!there && unknown) throw Error('manifest');
      } catch {
        if (top.stIphonie) phone = top.stIphonie;
        else { say('沒能確認小手機是否已安裝，請先在酒館的「擴充套件」面板檢視，避免重複安裝。'); return; }
      }
    }
    // It may have finished starting while discovery was in flight.
    phone = top.stIphonie || phone;
    if (!phone) {
      if (there) { say('小手機（ST-iPhonie）已安裝，但還沒啟動起來：請檢查擴充套件開關、酒館版本或頁面裡的啟動提示。'); return; }
      const asked = 'sttts.loader.asked:' + who;
      if (!CARD.debug) { try { if (top.localStorage.getItem(asked)) return; top.localStorage.setItem(asked, '1'); } catch { /* 這次照問 */ } }
    if (!await ask(`${who}要用小手機`, '還沒有裝小手機（ST-iPhonie）。現在裝嗎？會用酒館自己的「安裝擴充套件」從 GitHub 下載，裝好後重新整理一下頁面就能用，以後跟著酒館的擴充套件更新。')) { step('玩家沒裝'); return; }
    const r = await fetch('/api/extensions/install', {method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({url: REPO, global: false})});
    if (!r.ok) { say('小手機沒裝上：' + (await r.text()).slice(0, 200)); return; }
    if (await ask('小手機裝好了', '重新整理頁面以後就能用。現在重新整理嗎？')) top.location.reload();
    return;
    }
  }

  step(`找到了小手機（介面第 ${phone.apiVersion} 版）`);
  const roles = list(CARD.roles), contacts = list(CARD.contacts);
  if (roles.length) {
    if (typeof phone.suggestRoles === 'function') step(`角色：加了 ${await phone.suggestRoles(roles, {from: who, debug: CARD.debug})} 個（已經有的、玩家不要的不算）`);
    else say('這張卡想往小手機的角色 App 里加人，但玩家的小手機版本太舊：請在酒館的擴充套件面板裡更新小手機。');
  }
  if (contacts.length && typeof phone.suggestContacts === 'function') step(`聯絡人：加了 ${await phone.suggestContacts(contacts, {from: who, debug: CARD.debug})} 個（已經有的、玩家不要的不算）`);
  if (CARD.open && typeof phone.open === 'function') { phone.open(CARD.open); step('打開了 ' + CARD.open); }
  step('完成');
})();
}
