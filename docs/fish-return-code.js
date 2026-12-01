// Shared by the hosted, display-only return page and the tavern's OAuth flow.
export const FISH_RETURN_URL = 'https://hey8v0.github.io/ST-iPhonie/';
export function packFishCallback(result) {
  if (!result?.state || !result?.code) return '';
  const raw = JSON.stringify({state: result.state, code: result.code, ...(result.iss ? {iss: result.iss} : {})});
  return 'fish1.' + btoa(unescape(encodeURIComponent(raw))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function readFishReturn(params) {
  for (const key of ['state', 'code', 'iss', 'error']) if (params.getAll(key).length > 1) throw Error('授權結果不完整，請回到發起連線的酒館檢查。');
  if (!/^[A-Za-z0-9_-]{43}$/.test(params.get('state') || '')) throw Error('沒有收到有效的授權結果，請從酒館的小手機發起連線。');
  const iss = params.get('iss');
  if (iss && iss !== 'https://api.fish.audio') throw Error('授權來源不符，請回到發起連線的酒館檢查。');
  if (params.has('error')) throw Error('Fish 沒有授權此次連線，請回到酒館。');
  const code = params.get('code');
  if (!code || code.length > 8192) throw Error('沒有收到有效的授權碼，請回到酒館檢查。');
  return {state: params.get('state'), code, ...(iss ? {iss} : {})};
}
