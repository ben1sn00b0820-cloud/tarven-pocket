// The LoRAs of the ComfyUI scheme in use, one row each: a switch (in this picture or not), the strength and, for a
// full LoraLoader, how much it changes the reading of the prompt. Changed in place and saved at once.
import {esc, btn, field, input, select, help, groupTitle} from './common.js';
import {icon} from './icons.js';

export const shortLora = file => String(file || 'LoRA').split(/[\\/]/).pop().replace(/\.(safetensors|ckpt|pt|bin)$/i, '');
const amount = value => { const n = Number(value); return Number.isFinite(n) ? n : 1; };

export function comfyLoraPanel({ctx, api, rerender}) {
  // LoRA files read from ComfyUI (shared by every 新增 sheet while the app is open).
  let names = [], loaded = false, request = 0, controller = null, armed = '', disposed = false;
  function row(n, off) {
    const name = esc(shortLora(n.name));
    if (n.reason) return `<div class="lora-row locked"><div class="lora-head"><strong title="${esc(n.name)}">${name}</strong></div><p class="hint error-copy">${esc(n.reason)}</p></div>`;
    // −2 to 2 covers nearly every LoRA; a workflow's own stronger value widens the range instead of being cut down.
    const slider = (key, label, value) => `<label class="lora-strength"><span>${label}</span><input class="slider" type="range" min="${Math.min(-2, Math.floor(amount(value)))}" max="${Math.max(2, Math.ceil(amount(value)))}" step="0.05" value="${amount(value)}" data-lora-strength="${key}" data-id="${esc(n.id)}" aria-label="${name} ${label}"${off ? ' disabled' : ''}><output>${amount(value)}</output></label>`;
    return `<div class="lora-row${off ? ' off' : ''}">
      <div class="lora-head"><input type="checkbox" class="switch" data-lora-toggle="${esc(n.id)}" ${off ? '' : 'checked'} aria-label="使用 ${name}"><strong title="${esc(n.name)}">${name}</strong>${btn('lora-remove', armed === n.id ? '再點移除' : icon('trash'), 'text-button', `data-id="${esc(n.id)}" aria-label="從方案裡移除 ${name}"`)}</div>
      ${slider('strength_model', '強度', n.strength_model)}${n.modelOnly ? '' : slider('strength_clip', '文字', n.strength_clip)}
    </div>`;
  }
  function html(info) {
    if (!info) return '';
    const off = new Set(info.disabled), using = info.nodes.filter(n => !off.has(n.id)).length;
    return groupTitle(`LoRA · ${using}/${info.nodes.length} 在用`, help('每行一個 LoRA。開關決定這次畫不畫進去，關掉的仍留在方案裡；「強度」是對畫面的影響，「文字」是對提示詞理解的影響，1 是原樣，0 是沒有。改動馬上儲存進正在用的方案。'))
      + (info.error ? `<p class="hint error-copy">${esc(info.error)}</p>` : '')
      + (info.nodes.length ? `<div class="group pad lora-list">${info.nodes.map(n => row(n, off.has(n.id))).join('')}</div>` : '<p class="hint">這套方案裡還沒有 LoRA。</p>')
      + `<div class="actions">${btn('lora-add', icon('add') + '新增 LoRA', 'secondary', info.error ? 'disabled' : '')}</div>`;
  }
  function done(result) {
    if (result?.copied) ctx.notify(`預設工作流不會被改：已另存為「${result.name}」並換成它`);
    rerender();
  }
  const edit = change => { try { done(api.editComfyLoras(change)); } catch (error) { ctx.notify(error.message, {error: true}); rerender(); } };
  /** 新增 LoRA: a file (picked from ComfyUI's list or typed) and its strength; where it goes is worked out when it can be. */
  function addSheet() {
    const info = api.comfyLoraInfo(), c = api.getState().draw.comfy;
    const d = ctx.dialog('新增 LoRA', `
      ${field('LoRA 檔案', input('lora-file', '', 'text', 'autocomplete="off" spellcheck="false" placeholder="檔名.safetensors（可含子目錄）"'))}
      <div class="lora-picks" data-lora-picks></div>
      <div class="actions" style="margin-top:0">${btn('lora-read', icon('refresh') + (loaded ? '重新讀取 ComfyUI 裡的 LoRA' : '讀取 ComfyUI 裡的 LoRA'), 'secondary')}</div>
      <p class="hint" data-lora-status role="status"></p>
      <div class="field"><div class="meter-label"><span>強度</span><output>1</output></div><input class="slider" type="range" min="-2" max="2" step="0.05" value="1" data-lora-new aria-label="強度"></div>
      ${info.auto ? '' : field('接在哪裡', select('lora-source', '', [['', '請選擇'], ...info.sources.map(s => [s.id, s.name])]), '這個工作流有好幾條模型線路，選新 LoRA 接在哪一條後面（一般選最後一個 LoRA，或者主模型）。')}
      <details class="tool-fold"><summary>${icon('alert')}讀不到列表？</summary><div>
        ${field('讀取方式', select('lora-transport', c.loraTransport, [['tavern', '經酒館代理'], ['direct', '瀏覽器直連']]), '經酒館代理：酒館 config.yaml 裡要設 enableCorsProxy: true，改完重啟酒館。\n瀏覽器直連：ComfyUI 要用 --enable-cors-header 啟動，而且這臺裝置打得開 ComfyUI 的地址（手機打不開電腦的 127.0.0.1）。\n都不行也沒關係：直接填檔名（ComfyUI 裡 models/loras 資料夾下的名字），畫圖不受影響。')}
      </div></details>
      <div class="actions">${btn('lora-add-go', icon('add') + '加進方案', 'primary')}</div>`);
    const q = s => d.body.querySelector(s);
    function picks() {
      if (!d.live) return;
      const typed = q('[data-field=lora-file]').value.trim().toLowerCase();
      const shown = names.filter(n => !typed || n.toLowerCase().includes(typed)).slice(0, 40);
      q('[data-lora-picks]').innerHTML = shown.map(n => `<button type="button" class="chip-button" data-pick="${esc(n)}" title="${esc(n)}">${esc(shortLora(n))}</button>`).join('');
      q('[data-lora-status]').textContent = loaded ? (names.length ? `ComfyUI 裡有 ${names.length} 個 LoRA，點一個填進去，或者打字篩選。` : 'ComfyUI 裡還沒有 LoRA 檔案。') : '';
    }
    async function read() {
      const ticket = ++request;
      controller?.abort(); controller = new AbortController();
      q('[data-lora-status]').textContent = '正在讀取……';
      try { names = await api.comfyLoras({signal: controller.signal}); loaded = true; if (ticket === request) picks(); }
      catch (error) { if (d.live && ticket === request && !disposed) q('[data-lora-status]').textContent = '讀不到：' + error.message; }
    }
    picks();
    d.body.addEventListener('input', e => {
      if (e.target.matches('[data-field=lora-file]')) picks();
      if (e.target.matches('[data-lora-new]')) e.target.previousElementSibling.querySelector('output').textContent = e.target.value;
    });
    d.body.addEventListener('change', e => { if (e.target.matches('[data-field=lora-transport]')) { api.saveDraw({comfy: {loraTransport: e.target.value}}); names = []; loaded = false; picks(); } });
    d.body.addEventListener('click', e => {
      const b = e.target.closest('[data-action], [data-pick]');
      if (!b) return;
      if (b.dataset.pick) { q('[data-field=lora-file]').value = b.dataset.pick; picks(); return; }
      if (b.dataset.action === 'lora-read') { read(); return; }
      if (b.dataset.action !== 'lora-add-go') return;
      const file = q('[data-field=lora-file]').value.trim(), value = Number(q('[data-lora-new]').value), source = q('[data-field=lora-source]')?.value || '';
      if (!file) { ctx.notify('先選或填一個 LoRA 檔案'); return; }
      if (!info.auto && !source) { ctx.notify('選一下 LoRA 接在哪裡'); return; }
      try { const result = api.editComfyLoras({add: {lora_name: file, strength_model: value, strength_clip: value, ...(source ? {source} : {})}}); d.close(); done(result); }
      catch (error) { ctx.notify(error.message, {error: true}); }
    });
    d.onClose(() => { request++; controller?.abort(); });
  }
  async function click(el) {
    switch (el.dataset.action) {
      case 'lora-add': addSheet(); return true;
      case 'lora-remove':
        // Two taps: the first turns the bin into 「再點移除」.
        if (armed !== el.dataset.id) { const id = armed = el.dataset.id; rerender(); setTimeout(() => { if (armed === id && !disposed) { armed = ''; rerender(); } }, 3000); return true; }
        armed = ''; edit({remove: el.dataset.id}); return true;
    }
    return false;
  }
  function change(el) {
    if (el.matches('[data-lora-toggle]')) edit({enabled: {[el.dataset.loraToggle]: el.checked}});
    else if (el.matches('[data-lora-strength]')) edit({updates: [{id: el.dataset.id, [el.dataset.loraStrength]: Number(el.value)}]});
  }
  const slide = el => { el.nextElementSibling.textContent = el.value; };
  return {html, click, change, slide, dispose() { disposed = true; request++; controller?.abort(); }};
}
