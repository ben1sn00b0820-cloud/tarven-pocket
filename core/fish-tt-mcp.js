// TT's explicit testCall ABI drives its native RMCP transport. Never fall back
// after a call: outcome_unknown may already have charged the user's credits.
// TT negotiates either the modern discover lifecycle or a legacy initialize.
const ENDPOINT = 'https://api.fish.audio/mcp', PROTOCOL_PREFERENCE = 'auto';
const allowed = new Set(['get_credit_balance', 'text_to_speech']);
const queues = new WeakMap();
export function ttFishResult(value) {
  if (value?.outcome === 'not_sent') throw Error('TT 尚未傳送 Fish 請求：' + (value.message || value.code || '未傳送') + '。沒有自動重試。');
  if (value?.outcome !== 'known_response') throw Error('TT 無法確認 Fish 請求結果，可能已經執行；請先到 Fish 檢視記錄，不要重複生成。' + (value?.message || ''));
  const r = value.response;
  if (r?.kind !== 'tool_result') throw Error('Fish 已響應，但 TT 未取得可用工具結果：' + (r?.message || r?.kind || '未知格式') + '。沒有自動重試。');
  const result = {content: (r.textBlocks || []).map(b => ({type: 'text', text: String(b.text || '')}))};
  if (typeof r.structuredJson === 'string') {
    try { result.structuredContent = JSON.parse(r.structuredJson); }
    catch { throw Error('Fish 已響應，但 TT 返回的結構化結果無法解析；請先檢視 Fish 記錄，不要重複生成'); }
  }
  if (r.isError) throw Error('Fish 未完成請求：' + (result.content.map(c => c.text).join('\n') || '工具返回錯誤').slice(0, 1000));
  return result;
}

export class FishTtMcp {
  constructor({win, storage, scope = ''}) {
    this.win = win; this.storage = storage; this.key = 'sttts.fishNative.' + scope;
    this.queue = Promise.resolve(); this.epoch = 0; this.abort = new AbortController(); this.catalog = null;
  }
  enqueue(fn) {
    let tails = queues.get(this.win); if (!tails) { tails = new Map(); queues.set(this.win, tails); }
    const run = () => typeof this.win.navigator?.locks?.request === 'function' ? this.win.navigator.locks.request(this.key, fn) : fn();
    const result = (tails.get(this.key) || Promise.resolve()).then(run), tail = result.catch(() => {});
    tails.set(this.key, tail); tail.finally(() => { if (tails.get(this.key) === tail) tails.delete(this.key); });
    this.queue = tail; return result;
  }
  async api() {
    await this.win.__TAURITAVERN__?.ready;
    const api = this.win.__TAURITAVERN__?.api?.mcp;
    if (!['list','create','update','setState','discover','remove'].every(k => typeof api?.servers?.[k] === 'function') || typeof api?.tools?.testCall !== 'function') throw Error('此 TT 版本缺少 Fish 訂閱所需的原生 MCP 介面，請更新 TT 至 2.3.0 或以上。更新後可繼續使用現有 Fish 登入');
    return api;
  }
  record() {
    const text = this.storage()?.getItem(this.key);
    if (!text) return null;
    let value; try { value = JSON.parse(text); } catch { throw Error('小手機的 TT MCP 連線記錄損壞，請先在 TT MCP 管理器檢查專用連線'); }
    if (!value?.id || !value?.name) throw Error('小手機的 TT MCP 連線記錄不完整');
    return value;
  }
  async owned(api, record) {
    const {servers} = await api.servers.list(), row = servers.find(s => s.id === record.id);
    if (row && (row.displayName !== record.name || row.endpoint !== ENDPOINT)) throw Error('小手機專用 MCP 連線已被修改；為保護現有配置，本次沒有改動它，請先在 TT MCP 管理器檢查');
    return row;
  }
  async prepare(api, token, check) {
    check(); let record = this.record(), row = record && await this.owned(api, record); const created = !row; check();
    if (!row) {
      const name = 'ST-iPhonie · Fish 訂閱 · ' + crypto.randomUUID().slice(0, 8);
      row = await api.servers.create({displayName: name, endpoint: ENDPOINT, headers: {Authorization: 'Bearer ' + token}, protocolVersion: PROTOCOL_PREFERENCE});
      record = {id: row.id, name};
      try {
        const storage = this.storage(); if (!storage) throw Error('無法儲存 TT MCP 連線標識');
        storage.setItem(this.key, JSON.stringify(record));
      } catch (error) { await api.servers.remove(row.id); throw error; }
      this.catalog = null; check();
    }
    // Only our own registration is updated. Refresh tokens never leave the browser.
    if (row.headers?.Authorization !== 'Bearer ' + token || row.protocolVersion !== PROTOCOL_PREFERENCE) {
      row = await api.servers.update({registrationId: row.id, displayName: record.name, endpoint: ENDPOINT, headers: {...row.headers, Authorization: 'Bearer ' + token}, protocolVersion: PROTOCOL_PREFERENCE});
      this.catalog = null; check();
    }
    if (row.state !== 'active') {
      if (!created) throw Error('TT 的小手機專用 MCP 連線已暫停，請在 TT MCP 管理器啟用後再試');
      await api.servers.setState({registrationId: row.id, state: 'active'}); check();
    }
    if (!this.catalog || this.catalog.token !== token || this.catalog.id !== row.id) {
      const result = await api.servers.discover(row.id); check();
      if (!Array.isArray(result.tools)) throw Error('TT 沒有返回 Fish 工具列表');
      this.catalog = {id: row.id, token, tools: result.tools.map(t => ({...t, name: t.nativeName}))};
    }
    return this.catalog;
  }
  operation(token, valid, signal, fn) {
    const epoch = this.epoch, controller = this.abort;
    return this.enqueue(async () => {
      const check = () => { if (epoch !== this.epoch || !valid() || signal?.aborted) throw Error('Fish 請求已取消或賬戶已切換'); };
      check(); const api = await this.api(); check();
      const catalog = await this.prepare(api, token, check); check();
      return fn(api, catalog, check, controller.signal);
    });
  }
  discover(token, valid) { return this.operation(token, valid, null, async (_api, catalog) => catalog.tools); }
  call(name, args, token, valid, signal) {
    if (!allowed.has(name)) return Promise.reject(Error('小手機只調用 Fish 的積分與配音工具'));
    return this.operation(token, valid, signal, async (api, catalog, check, cancelled) => {
      if (!catalog.tools.some(t => t.name === name)) throw Error('TT 的 Fish 工具列表裡沒有 ' + name + '；請檢查連線許可權');
      const abort = new AbortController(), cancel = () => abort.abort();
      cancelled.addEventListener('abort', cancel, {once: true}); signal?.addEventListener('abort', cancel, {once: true});
      const timer = setTimeout(cancel, 120000);
      try {
        check();
        let value;
        try { value = await api.tools.testCall({registrationId: catalog.id, nativeName: name, argumentsJson: JSON.stringify(args)}, {signal: abort.signal}); }
        catch (error) { throw Error('TT 未能確認 Fish 呼叫結果，可能已經執行；請檢視 Fish 記錄，不要重複生成。' + (error.message || String(error))); }
        check(); return ttFishResult(value);
      } finally { clearTimeout(timer); cancelled.removeEventListener('abort', cancel); signal?.removeEventListener('abort', cancel); }
    });
  }
  disconnect() {
    this.epoch++; this.abort.abort(); this.abort = new AbortController(); this.catalog = null;
    return this.enqueue(async () => {
      const record = this.record(); if (!record) return;
      const api = await this.api(), row = await this.owned(api, record);
      if (row) {
        // Try removal even if pause/update failed. If removal fails, a successful
        // empty-header update at least removes the credential from this record.
        try { await api.servers.setState({registrationId: row.id, state: 'paused'}); } catch { /* remove below */ }
        try { await api.servers.update({registrationId: row.id, displayName: record.name, endpoint: ENDPOINT, headers: {}, protocolVersion: row.protocolVersion || PROTOCOL_PREFERENCE}); } catch { /* remove below */ }
        try { await api.servers.remove(row.id); }
        catch { throw Error('Fish 登入已斷開，但 TT 專用 MCP 連線未完全清理；請在 TT MCP 管理器刪除「' + record.name + '」'); }
      }
      this.storage()?.removeItem(this.key);
    });
  }
}
