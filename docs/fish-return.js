import {readFishReturn, packFishCallback} from './fish-return-code.js';

// A display-only page: no token exchange, requests, credential storage or opener
// messages. The originating tavern alone owns the PKCE verifier and consumes it.
export function mountFishReturn(win) {
  const doc = win.document, params = new URLSearchParams(win.location.search);
  try { win.history.replaceState(null, '', win.location.pathname); } catch { /* still display the result */ }
  const heading = doc.getElementById('heading'), message = doc.getElementById('message');
  let token;
  try { token = packFishCallback(readFishReturn(params)); }
  catch (error) { heading.textContent = params.size ? '這次授權未完成' : 'Fish 賬戶連線'; message.textContent = error.message; return; }
  heading.textContent = '已收到 Fish 授權';
  message.textContent = '還差一步：複製本次授權碼，回 TT 酒館貼上完成連線。';
  doc.getElementById('manual').hidden = false;
  const code = doc.getElementById('code'), button = doc.getElementById('copy'), status = doc.getElementById('copy-status');
  code.value = token;
  button.onclick = async () => {
    let copied = false;
    try { await win.navigator.clipboard.writeText(token); copied = true; } catch { /* older mobile browser */ }
    if (!copied) {
      code.focus(); code.select(); code.setSelectionRange(0, code.value.length);
      try { copied = doc.execCommand('copy') === true; } catch { /* keep the text selected */ }
    }
    button.textContent = copied ? '已複製本次授權碼' : '再試一次複製';
    status.textContent = copied ? '回到 TT 酒館，在「連線診斷」中貼上即可。' : '已選中授權碼，請長按文字選擇「複製」，再回酒館貼上。';
  };
}
if (typeof window !== 'undefined') mountFishReturn(window);
