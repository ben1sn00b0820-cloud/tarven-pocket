import {fishExternalHost, fishRoutePreference} from './fish-transport.js';
import {noTavernProxy, tavernLogin} from './proxy-url.js';
import {fishTtAudio} from './fish-tt-audio.js';
// Only the official task CDN may be fetched by the server-side fallback. The
// audio GET carries neither Fish OAuth nor API credentials.
export function fishTaskAudio(value) {
  try { const u = new URL(value); return u.protocol === 'https:' && u.hostname === 'platform.r2.fish.audio' && !u.port && !u.username && !u.password && !u.hash && /^\/tasks\/.+\.(?:mp3|wav|ogg|flac|m4a)$/i.test(u.pathname); } catch { return false; }
}
export function fishAudioProxy({fetcher, headers = () => ({}), page = globalThis.location}) {
  return async (url, signal) => {
    if (!fishTaskAudio(url)) throw Error('音訊轉發只允許 Fish 官方任務 CDN');
    const own = new Headers(headers());
    if (own.has('Authorization') || await tavernLogin(fetcher, page)) throw Error('Fish 已生成聲音，但當前酒館的額外登入認證不適合通用音訊轉發；為避免把登入認證傳送到 CDN，本次沒有轉發');
    const safe = new Headers(); if (own.has('X-CSRF-Token')) safe.set('X-CSRF-Token', own.get('X-CSRF-Token'));
    return fetcher('/proxy/' + encodeURIComponent(url), {method:'GET',signal,credentials:'same-origin',redirect:'error',headers:safe});
  };
}
export function fishAudioDownload({fetcher, proxy, win = globalThis, storage = () => win.localStorage, scope = '', notice}) {
  const native=fishExternalHost(win)?fishTtAudio({win,allowed:fishTaskAudio,notice}):null;
  const preference=fishRoutePreference(storage,scope);
  const proxied=new WeakSet();
  let viaProxy=!!proxy && !fishExternalHost(win) && preference.get('audio');
  const download=async (url, signal) => {
    if(native && fishTaskAudio(url))return native.download(url,signal);
    if (viaProxy && fishTaskAudio(url)) {
      const r=await proxy(url,signal);
      if (!r.ok) throw Error(`Fish 已生成聲音，但已選酒館下載通道失敗（${r.status}）；音訊連結已保留，不會重新生成`);
      proxied.add(r);
      return r;
    }
    let direct;
    try {
      direct = await fetcher(url, {method:'GET', signal, credentials:'omit', referrerPolicy:'no-referrer'});
      if (direct.ok) return direct;
    } catch (error) { if (signal?.aborted || error.name === 'AbortError') throw error; }
    if (signal?.aborted) throw signal.reason || Error('音訊下載已取消');
    if (!fishTaskAudio(url)) throw Error('Fish 已生成聲音，但下載失敗；該音訊網址不能使用官方任務下載轉發。請檢視 Fish 記錄，不要重新生成');
    if (fishExternalHost(win)) throw Error('Fish 已生成聲音；TT 內建 MCP 已完成配音，但當前 TT 沒有可用的 Fish 音訊下載轉發，瀏覽器也未能讀取 CDN 檔案。音訊連結已保留，請到 Fish 下載或直接開啟連結收聽，不要重新生成');
    if (!proxy) throw Error('Fish 已生成聲音，但下載失敗；未提供酒館下載轉發。請到 Fish 下載，不要重新生成');
    const r = await proxy(url, signal);
    if (!r.ok) {
      const text = (await r.clone().text()).slice(0,4000);
      if (/CORS proxy is disabled/i.test(text)) throw Error('Fish 已生成聲音；請開啟酒館 enableCorsProxy 並重啟，再重試取回已有音訊，不要重新生成');
      if (noTavernProxy(text)) throw Error('Fish 已生成聲音，但當前酒館沒有音訊下載轉發；請到 Fish 下載，不要重新生成');
      throw Error(`Fish 已生成聲音，但酒館下載轉發失敗（${r.status}）；音訊連結已保留，不要重新生成`);
    }
    proxied.add(r);
    return r;
  };
  download.confirm=response=>{if(proxied.has(response)){viaProxy=true;preference.remember('audio');}};
  download.prepare=signal=>native?.prepare(signal);
  return download;
}
