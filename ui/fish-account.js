import {esc, btn, groupTitle} from './common.js';
import {icon} from './icons.js';
const num = n => Number(n).toLocaleString('zh-CN');
export function fishAccountFacts(value) {
  const a = value?.account; if (!a) return '';
  const date = new Date(a.cycleEndsAt), cycle = a.cycleEndsAt && Number.isFinite(date.getTime()) ? date.toLocaleDateString('zh-CN') : '';
  const fields = [['團隊',a.team],['套餐',a.plan],['訂閱包',a.package == null ? '' : num(a.package)],['額外積分',a.extra == null ? '' : num(a.extra)],['本期結束',cycle]];
  return `<dl class="fish-account-facts">${fields.filter(([,v])=>v!=null&&v!=='').map(([k,v])=>`<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
}
export function fishAccount(status, credits) {
  const connected = !!status?.connected;
  return groupTitle('訂閱賬戶') + `<section class="group pad fish-account">
    <div class="fish-account-head"><span class="fish-account-icon">${icon('wave')}</span><div><strong>Fish 網頁訂閱</strong><small>${connected ? status.transport === 'tt-mcp' ? '通過 TT 內建 MCP' : '訂閱積分已啟用' : '連線後可用訂閱積分配音'}</small></div><span class="fish-account-badge${connected ? ' on' : ''}">${connected ? '已連線' : '未連線'}</span></div>
    ${connected ? `<div data-fish-account-facts>${fishAccountFacts(credits?.value)}</div><p class="hint" data-fish-credit-note></p>` : '<p class="hint">在 Fish 官方頁面授權並選擇團隊。配音使用 Drama 3。</p>'}
    <div class="actions">${connected ? btn('fish-refresh',icon('refresh')+'重新整理積分','secondary',credits?.loading?'disabled':'')+btn('fish-account-menu','管理連線','text-button') : btn('fish-subscription','連線 Fish 賬戶','primary')+btn('fish-diagnose','連線診斷','text-button')}</div>
    <details class="fish-account-help"><summary>連線說明</summary><p class="help-copy">${status?.transport === 'tt-mcp' ? '積分和配音通過 TT 內建 MCP 使用。短期訪問憑據儲存在 TT 專用連線的本地配置中，可能隨 TT 資料備份儲存；重新整理時更新，斷開時清理。已有登入可以直接重新整理積分，無需重新授權。' : '訂閱積分與 API 美元餘額分開。連線訂閱賬戶後使用訂閱積分；斷開後恢復 API 連線。ST 遇到來源拒絕時需要管理員開啟酒館轉發。'}授權完成不代表訂閱呼叫一定成功；遇到錯誤請檢視連線診斷。</p></details>
  </section>`;
}
