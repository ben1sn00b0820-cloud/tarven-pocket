// Fish 登入完成後回到的頁面。0.9.58: this page finishes the login itself when it can — a phone freezes the tavern tab
// while the user is logging in, so waiting for the tavern to read the mailbox often never happened.
// 0.9.59: also shows a copyable manual token ("fish1....") whenever the callback lands in an isolated browser container
// or WebView whose localStorage does not hold the tavern's pending record.
import {acceptFishCallback, readFishPending, completeFishLogin, fishCompletedScope, fishLoginLocks, fishTrace, packFishCallback} from './core/fish-oauth-flow.js';
const params = new URLSearchParams(location.search);
history.replaceState(null, '', location.pathname);

function showManual(result) {
  const token = packFishCallback(result);
  const box = document.getElementById('manual'), codeEl = document.getElementById('code'), btn = document.getElementById('copy');
  if (!token || !box || !codeEl) return;
  codeEl.textContent = token;
  box.style.display = 'block';
  if (btn) btn.onclick = async () => {
    try { await navigator.clipboard.writeText(token); btn.textContent = '已複製！去酒館「連線診斷」裡貼上'; }
    catch { btn.textContent = '請長按上方文字全選複製'; }
  };
}

async function finish() {
  const meta = document.getElementById('meta');
  if (meta) meta.textContent = `ST-iPhonie 0.9.70 · ${location.origin}`;
  const message = text => { document.getElementById('message').textContent = text; };
  let result;
  try { result = acceptFishCallback(params, localStorage, Date.now(), {publish: false}); }
  catch (error) { fishTrace(localStorage, 'callback-error', error.message); message(error.message); return; }
  fishTrace(localStorage, result.weak ? 'callback-weak' : 'callback-ok', result.state.slice(0, 6));
  if (result.error || !result.code) {
    acceptFishCallback(params, localStorage);
    try { window.opener?.postMessage(result, location.origin); } catch { /* mailbox */ }
    fishTrace(localStorage, 'callback-denied', result.error || ''); message('Fish 未授權此次連線，請返回原來的酒館頁面。'); return;
  }
  if (fishCompletedScope(localStorage, result.state) !== null) { message('這次 Fish 登入已經完成，請回到小手機。'); return; }
  const pending = readFishPending(localStorage, result.state), locks = fishLoginLocks(globalThis);
  // No pending record, or no shared lock: this page is a messenger, not another
  // exchanger. In particular it must not publish a code and then exchange it too.
  const missing = !pending?.verifier || !pending?.clientId || !pending?.redirect;
  if (missing || pending.consumer === 'host' || typeof locks?.request !== 'function') {
    acceptFishCallback(params, localStorage);
    try { window.opener?.postMessage(result, location.origin); } catch { /* mailbox or manual token */ }
    showManual(result);
    message(missing
      ? `已收到 Fish 授權（標識 ${result.state.slice(0, 6)}），但當前瀏覽器容器裡沒讀到酒館發起時的待辦記錄。請點「複製本次授權碼」，切回酒館在「連線診斷」裡貼上完成連線。`
      : '已收到 Fish 授權，請切回發起授權的酒館頁面完成連線。這個瀏覽器由原酒館頁面單獨換取憑據；如果原頁已關閉，請重新連線。');
    return;
  }
  try {
    await completeFishLogin({storage: localStorage, state: result.state, scope: pending.scope || '', result, locks, side: 'callback'});
    fishTrace(localStorage, 'callback-token-ok', result.state.slice(0, 6));
    try { window.opener?.postMessage({type: result.type, state: result.state, iss: result.iss, done: true}, location.origin); } catch { /* credentials are already in storage */ }
    message('Fish 賬戶已連線！回到小手機就能用訂閱積分了，不需要再點一次。');
  } catch (error) {
    fishTrace(localStorage, 'callback-token-fail', error.message);
    // The exchange may already have consumed the code. Do not advertise it for
    // another automatic/manual retry; a fresh login gets a fresh PKCE code.
    message(error.message);
  }
}
finish();
