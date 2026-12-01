// 系統提示詞: what the plugin itself tells the model, one block per kind of request, each part editable.
import {popupSelect, bindPopupSelect} from './popup-select.js';
import {pictureTemplate} from '../core/output-tags.js';
import {PROMPT_BLOCKS, promptOn} from '../core/prompt-rules.js';
import {esc, field, textArea, toggle} from './common.js';
import {icon} from './icons.js';

export function promptRulesSheet(ctx) {
  let group = '全部', query = '';
  const groups = ['全部', ...new Set(PROMPT_BLOCKS.map(b => b.group))];
  const shippedText = (block, part) => block === 'draw-story'
    ? pictureTemplate({general: ctx.api.getState().general}, part.text, part.key)
    : part.text;
  const status = (b, saved) => {
    if(b.id==='now')return saved?.parts&&Object.keys(saved.parts).length?'規則已修改':'預設規則';
    const on = promptOn(saved ? {[b.id]: saved} : {}, b.id);
    return [!on ? '已關閉' : b.off ? '已開啟' : '', saved?.parts && Object.keys(saved.parts).length ? '已修改' : ''].filter(Boolean).join('、') || '預設';
  };
  function list() {
    const d = ctx.dialog('系統提示詞', `<input class="search" type="search" data-rules-search aria-label="搜尋系統提示詞" placeholder="搜尋…" value="${esc(query)}"><div class="prompt-rule-filter">${popupSelect('rule-group', group, groups.map(g => [g, g]), '分類')}</div><div data-rule-list></div>`);
    const paint = () => {
      const overrides = ctx.api.getState().promptRules || {}, q = query.toLowerCase();
      const rows = PROMPT_BLOCKS.filter(b => (group === '全部' || b.group === group) && [b.title, b.note, ...b.parts.map(p => overrides[b.id]?.parts?.[p.key] ?? shippedText(b.id, p))].join('\n').toLowerCase().includes(q)).map(b =>
        `<button class="list-row" data-rule-id="${esc(b.id)}"><span><strong>${esc(b.title)}</strong><small>${esc(b.group)} · ${status(b, overrides[b.id])} · ${esc(b.id==='now'?'日期、時間與主動訊息的規則文字':b.note)}</small></span>${icon('next')}</button>`);
      const legacy = overrides.legacy || [];
      if (legacy.length && group === '全部' && !q) rows.push(`<button class="list-row" data-rule-legacy><span><strong>舊版逐句修改（${legacy.length} 條）</strong><small>0.8.22 以前按句改過的提示詞，已經不再生效，可以照著改進上面的塊裡</small></span>${icon('next')}</button>`);
      d.body.querySelector('[data-rule-list]').innerHTML = rows.join('') || '<p class="hint">沒有匹配的提示詞</p>';
    };
    const picker = bindPopupSelect(d.body, (key, value) => { group = value; d.body.querySelector('.prompt-rule-filter').innerHTML = popupSelect('rule-group', group, groups.map(g => [g, g]), '分類'); paint(); });
    d.onClose(() => picker.dispose());
    d.body.querySelector('[data-rules-search]').addEventListener('input', e => { query = e.target.value; paint(); });
    d.body.addEventListener('click', e => {
      const b = e.target.closest('[data-rule-id]');
      if (b) edit(b.dataset.ruleId);
      else if (e.target.closest('[data-rule-legacy]')) legacyList();
    });
    paint();
  }
  function edit(id) {
    const block = PROMPT_BLOCKS.find(b => b.id === id), saved = ctx.api.getState().promptRules?.[id];
    const d = ctx.dialog(block.title + ' · 系統提示詞', `<div class="group pad"><p class="hint">${esc(block.note)}</p>`
      + (id === 'now' ? '<p class="hint">同步開關在「設定 → 正文 → 正文和手機 → 現即時間同步」，這裡修改規則文字。</p>' : block.optional ? toggle('rule-enabled', '啟用', promptOn(saved ? {[id]: saved} : {}, id)) : '')
      + block.parts.map(p => {
        const text = saved?.parts?.[p.key] ?? shippedText(id, p), rows = Math.min(14, Math.max(3, Math.ceil(text.length / 24) + text.split('\n').length));
        return field(p.label, textArea('part-' + p.key, text, `rows="${rows}" spellcheck="false"`));
      }).join('')
      + `<p class="hint">{{名字}} 由外掛填進去；{{#名字}}…{{/名字}} 有內容時才保留，{{^名字}}…{{/名字}} 沒有時才保留。</p><p class="hint">${esc(block.fills)}</p></div>`
      + `<div class="actions"><button class="secondary" data-rule-back>返回</button><button class="secondary" data-rule-reset>恢復預設</button><button class="primary" data-rule-save>儲存</button></div>`);
    d.body.querySelector('[data-rule-back]').onclick = list;
    d.body.querySelector('[data-rule-reset]').onclick = () => { ctx.api.savePromptRule(id, id==='now'?{enabled:promptOn(ctx.api.getState().promptRules,'now')}:null); edit(id); };
    d.body.querySelector('[data-rule-save]').onclick = () => {
      // Only parts that differ from the shipped text are kept, so the others follow later updates.
      const parts = {};
      for (const p of block.parts) {
        const text = d.body.querySelector(`[data-field="part-${p.key}"]`).value;
        if (text !== shippedText(id, p)) parts[p.key] = text;
      }
      const enabled = d.body.querySelector('[data-field=rule-enabled]');
      try { ctx.api.savePromptRule(id, {...(id==='now'?{enabled:promptOn(ctx.api.getState().promptRules,'now')}:enabled ? {enabled: enabled.checked} : {}), parts}); ctx.notify('已儲存'); list(); }
      catch (error) { ctx.notify(error.message, {error: true}); }
    };
  }
  function legacyList() {
    const legacy = ctx.api.getState().promptRules?.legacy || [];
    const d = ctx.dialog('舊版逐句修改', `<div class="group pad"><p class="hint">0.8.23 起系統提示詞合成了上面那些塊，這些按句改過的內容不再生效。需要的話複製下來，改進對應的塊裡。</p>`
      + legacy.map(x => field(x.id + (x.enabled ? '' : '（當時關掉了）'), textArea('legacy-' + x.id, x.text, 'rows="4" readonly'))).join('')
      + `</div><div class="actions"><button class="secondary" data-rule-back>返回</button><button class="danger" data-rule-clear>不再保留</button></div>`);
    d.body.querySelector('[data-rule-back]').onclick = list;
    d.body.querySelector('[data-rule-clear]').onclick = () => { ctx.api.savePromptRule('legacy', null); ctx.notify('已清掉舊版修改'); list(); };
  }
  list();
}
