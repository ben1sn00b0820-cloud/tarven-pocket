import {tavernLogin, noTavernProxy, unauthorizedBack} from './proxy-url.js';
import {FISH_RETURN_URL} from '../docs/fish-return-code.js';
// Connection capability only: no credentials, task links or request text.
export function fishRoutePreference(storage, scope = '') {
  const key = 'sttts.fishRoutes.' + scope;
  const read = () => { try { const v=JSON.parse(storage()?.getItem(key)||'{}'); return v && typeof v==='object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };
  return {get:kind=>read()[kind] === 'proxy', remember:kind=>{try { storage()?.setItem(key,JSON.stringify({...read(),[kind]:'proxy'})); } catch { /* session still uses the selected route */ }}};
}
export const fishExternalHost = win => !!(win?.__TAURITAVERN__ || win?.__TAURI_RUNNING__ || win?.__TAURI__?.core?.invoke || win?.__TAURI_INTERNALS__);
// Native WebView origins (tauri:// and http://tauri.localhost) are rejected by
// Fish DCR. The hosted page only displays a copyable code; the original pending
// PKCE owner in the tavern still performs the exchange.
export function fishLoginRedirect(win, original) {
  return fishExternalHost(win) ? FISH_RETURN_URL : original;
}
export async function openFishExternal(win, target) {
  const url = new URL(target);
  if (url.origin !== 'https://fish.audio' || url.pathname !== '/oauth/authorize') throw Error('Fish 授權網址無效');
  if (typeof win.__TAURI__?.core?.invoke === 'function') {
    await win.__TAURI__.core.invoke('plugin:opener|open_url', {url: url.href}); return;
  }
  // TT mobile intentionally returns null after opening the system browser.
  // Only open the actual HTTPS URL; about:blank is not an external link.
  win.open(url.href, '_blank', 'noopener,noreferrer');
}

/** OAuth must remain Bearer: the API-key proxy wrapper is not suitable here.
 * Never replace a Basic-login tavern's own Authorization with a Fish token. */
export function fishTavernProxy({fetcher, headers = () => ({}), page = globalThis.location} = {}) {
  return async (url, init) => {
    if (url !== 'https://api.fish.audio/mcp') throw Error('訂閱轉發只允許 Fish 官方 MCP');
    if (await tavernLogin(fetcher, page)) throw Error('當前酒館有額外的登入認證，不能把 Fish Bearer 憑據交給通用轉發；請使用可保留獨立認證的連線方式');
    const h = new Headers(headers());
    if (h.has('Authorization')) throw Error('酒館登入認證與 Fish 認證衝突，未傳送訂閱憑據');
    for (const [key,value] of new Headers(init.headers)) h.set(key,value);
    const r = await fetcher('/proxy/' + encodeURIComponent(url), {...init, credentials:'same-origin', redirect:'error', headers:h});
    const sample = await r.clone().text();
    if (/CORS proxy is disabled/i.test(sample)) throw Error('Fish 拒絕網頁來源；請在酒館 config.yaml 開啟 enableCorsProxy 並重啟，再讀取訂閱積分，無需重新登入');
    if (noTavernProxy(sample)) throw Error('當前酒館沒有可用的訂閱轉發通道；網頁登入成功仍不足以呼叫 Fish MCP');
    return unauthorizedBack(r);
  };
}
