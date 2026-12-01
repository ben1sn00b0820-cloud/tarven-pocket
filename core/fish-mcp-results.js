// Read only explicit credit balances. Never mistake a plan limit, text limit, date or price for credits left.
const number = value => {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !/^\s*\d+(?:,\d{3})*(?:\.\d+)?\s*$/.test(value)) return null;
  const n = Number(typeof value === 'string' ? value.replace(/,/g, '') : value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
export function fishCreditBalance(result) {
  const texts = (Array.isArray(result?.content) ? result.content : []).filter(c => c.type === 'text' && typeof c.text === 'string').map(c => c.text);
  const values = [result?.structuredContent];
  for (const text of texts) { try { values.push(JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))); } catch { /* plain text is checked by its label below */ } }
  const read = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 4) return null;
    // Fish get_credit_balance returns the plan package and extra package separately.
    // api_credit_usd in the same object is a different wallet, never subscription credits.
    if (Object.hasOwn(value, 'package_balance')) {
      const base = number(value.package_balance), extra = Object.hasOwn(value, 'package_extra_balance') ? number(value.package_extra_balance) : 0;
      return base !== null && extra !== null && Number.isFinite(base + extra) ? base + extra : null;
    }
    for (const key of ['remaining_credits', 'remainingCredits', 'credits_remaining', 'available_credits', 'availableCredits', 'credit_balance', 'creditBalance', 'credits', 'balance']) {
      const n = number(value[key]); if (n !== null) return n;
    }
    for (const key of ['credits', 'credit_balance', 'creditBalance', 'balance']) {
      const nested = value[key];
      if (nested && typeof nested === 'object') for (const field of ['remaining', 'available', 'balance']) {
        const n = number(nested[field]); if (n !== null) return n;
      }
    }
    for (const key of ['data', 'result', 'account', 'subscription']) { const n = read(value[key], depth + 1); if (n !== null) return n; }
    return null;
  };
  let remaining = null;
  for (const value of values) { remaining = read(value); if (remaining !== null) break; }
  if (remaining === null) for (const text of texts) {
    const clean = text.replace(/[*_`]/g, '');
    const match = /(?:remaining\s+credits|credits\s+(?:remaining|balance)|credit\s+balance|剩餘積分|可用積分)\s*[:：=]\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i.exec(clean)
      || /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s+credits?\s+(?:remaining|available)\b/i.exec(clean);
    if (match) { remaining = number(match[1]); break; }
  }
  const detail = texts.join('\n') || (result?.structuredContent ? JSON.stringify(result.structuredContent) : '服務沒有返回積分明細');
  const accountOf = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 4) return null;
    if (Object.hasOwn(value, 'package_balance')) {
      const label = v => typeof v === 'string' ? v.slice(0, 120) : '';
      return {package: number(value.package_balance), extra: number(value.package_extra_balance), team: label(value.team_name), plan: label(value.plan), cycleEndsAt: label(value.package_cycle_ends_at), textLimit: number(value.tts_max_text_bytes_per_call)};
    }
    for (const key of ['data', 'result', 'account', 'subscription']) { const found = accountOf(value[key], depth + 1); if (found) return found; }
    return null;
  };
  const account = values.map(v => accountOf(v)).find(Boolean);
  return {remaining, detail: detail.slice(0, 12000), ...(account ? {account} : {})};
}

export function fishSafeText(value, secrets = []) {
  let text = String(value ?? '');
  for (const secret of secrets.filter(s => typeof s === 'string' && s.length >= 4)) text = text.split(secret).join('[已隱藏]');
  return text.replace(/\bBearer\s+[^\s"',}]+/gi, 'Bearer [已隱藏]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[已隱藏]')
    .replace(/((?:access_token|refresh_token|code_verifier|authorization|api[-_]?key)\s*[=:]\s*)[^\s,;}]+/gi, '$1[已隱藏]');
}
export function fishMcpStep(method, tool) {
  if (method === 'initialize') return '連線訂閱介面';
  if (method === 'notifications/initialized') return '完成訂閱握手';
  if (method === 'tools/list') return '讀取訂閱工具';
  if (tool === 'get_credit_balance') return '讀取訂閱積分';
  if (tool === 'text_to_speech') return '訂閱配音';
  return '訂閱請求';
}
/** Keep the upstream reason and stage, but never echo login credentials into toasts, diagnostics or logs. */
export async function fishMcpHttpError(response, {method, tool, secrets = []} = {}) {
  let text = ''; try { text = (await response.text()).slice(0, 4000); } catch { /* status is still useful */ }
  let said = text.trim(), code = '';
  try {
    const json = JSON.parse(text), detail = json.error ?? json.detail ?? json;
    code = typeof detail === 'object' ? String(detail?.code || detail?.type || '') : typeof json.error === 'string' ? json.error : String(json.code || '');
    said = typeof detail === 'string' ? json.error_description || json.message || detail : Array.isArray(detail) ? detail.map(d => d.msg || d.message || '').filter(Boolean).join('；') : detail?.message || detail?.error_description || json.error_description || json.message || code;
  } catch { if (/<(?:!doctype|html|body)\b/i.test(said)) said = /cloudflare|challenge/i.test(said) ? '服務返回了網頁驗證頁面' : '服務返回了錯誤網頁'; }
  said = fishSafeText(said, secrets).replace(/\s+/g, ' ').slice(0, 260);
  code = fishSafeText(code, secrets).slice(0, 80);
  const status = Number(response.status), why = `${code} ${said}`;
  const reason = /(?:invalid|untrusted|disallowed).?origin|origin.{0,60}(?:not allowed|forbidden|invalid|not permitted)/i.test(why)
    ? '服務拒絕了當前網頁來源；這不是積分不足，重複登入通常不能解決'
    : /insufficient_scope|missing.scope/i.test(why) ? '這次授權缺少訂閱介面許可權，需要重新授權'
    : /(?:invalid|expired|revoked).?token|token.{0,20}(?:expired|revoked)/i.test(why) || status === 401 ? '登入憑據失效或沒有通過驗證，請重新連線訂閱賬戶'
    : /insufficient.credits|quota.exceeded/i.test(why) || status === 402 ? '當前團隊的訂閱積分不足'
    : status === 403 ? '服務拒絕訪問；可能與賬戶、所選團隊或請求來源有關，不能僅憑 403 判斷'
    : status === 429 ? '請求過於頻繁，請稍後再試'
    : status >= 500 ? 'Fish 服務暫時出錯，請稍後再試' : '服務沒有接受這次請求';
  const step = fishMcpStep(method, tool);
  return Object.assign(Error(`Fish ${step}失敗（${status}）：${reason}${said ? `。服務說明：${said}` : ''}。沒有自動重試，也不會改用 API 餘額。`), {status, code, step, detail: said});
}

/** OAuth failures happen before MCP, and are not all expired logins. */
export async function fishOAuthHttpError(response, {step = '連線賬戶', secrets = []} = {}) {
  const error = await fishMcpHttpError(response, {secrets});
  const why = /invalid_redirect_uri|https required|redirect.uri/i.test(error.code + ' ' + error.detail)
    ? 'Fish 不接受當前回撥地址；重複登入或傳送驗證碼不能解決'
    : error.status === 429 ? '請求過於頻繁，請稍後再試'
    : /invalid_grant/i.test(error.code + ' ' + error.detail) ? '本次授權碼無效、已用過或已過期，請發起一次新的授權'
    : '服務未接受本次請求';
  error.step = step;
  error.message = `Fish ${step}失敗（${error.status}）：${why}${error.detail ? '。服務說明：' + error.detail : ''}`;
  return error;
}
