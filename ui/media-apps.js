import {worldText} from '../core/world.js';
import {createView, esc, btn, heading, empty, size, field, input, textArea, help} from './common.js';
import {icon} from './icons.js';
import {swipeRow, mountSwipeList} from './swipe-list.js';
import {rowWindow} from './row-window.js';
import {saveFile, zipFiles} from '../download.js';
import {remindLabel} from '../core/remind.js';

const NOTE_COLORS = ['#fff4b0', '#ffd9e6', '#d9ecff', '#e3f5d9', '#efe0ff', '#ffe6cc'];
const hash = text => [...String(text)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
/** Saves the picture a backend call returns ({blob, name}) and says under which name. */
const saveAs = async (ctx, file) => { const {blob, name} = await file; ctx.notify('已下載 ' + await saveFile(ctx.doc, blob, name)); };
// One formatter for every row: making one costs far more than using it.
const DAY = new Intl.DateTimeFormat('zh-TW', {month: 'numeric', day: 'numeric'});
const dateLabel = time => { const d = new Date(time); return Number.isNaN(d.getTime()) ? '' : DAY.format(d); };

export function notesApp(ctx) {
  const {api} = ctx, v = createView(ctx, 'notes'), drafts = new Map(), bases = new Map();
  let current = null, epoch = 0;
  const color = id => NOTE_COLORS[hash(id || 'new') % NOTE_COLORS.length];
  // 備忘錄 × 聊天 (0.9.35): a note a contact wrote down for the user, reminded at its time.
  // On a card only when (it is narrow); on the note itself who wrote it down too.
  const remindHTML = (n, full = false) => n.remind ? `<em class="note-remind${n.remind.done ? ' done' : ''}">${icon('clock')}${n.remind.done && !full ? '已提醒' : esc(remindLabel(n.remind.at))}${full && n.remind.from ? ' · ' + esc(n.remind.from) + '提醒' : ''}${full && n.remind.done ? ' · 已提醒' : ''}</em>` : '';
  async function render() {
    const ticket = ++epoch;
    if (current) {
      v.draw(heading(current.id ? '備忘錄' : '新備忘錄', '', 'Memo')
        + remindHTML(current, true) + `<div class="note-paper" style="--nc:${color(current.id)}">${field('標題', input('title', current.title, 'text', 'maxlength="200" placeholder="標題"'))}${field('正文', textArea('text', current.text, 'rows="12" placeholder="寫點什麼…"'))}</div>
          <div class="savebar"><span class="save-state" data-save-state>草稿</span>${btn('save-note', '儲存', 'primary')}</div>
          ${current.id ? `<div class="actions">${btn('delete-note', icon('trash') + '刪除備忘錄', 'danger')}</div>` : ''}`);
      return;
    }
    const rows = await api.listNotes();
    if (v.disposed || ticket !== epoch) return;
    v.draw(heading(worldText('隨行箋'), btn('add-note', icon('add'), 'round-button', 'aria-label="新增備忘錄"'), `Memo · ${rows.length}`) + (rows.length
      ? `<div class="notes-grid">${rows.map((n, i) => `<button class="note-card" style="--nc:${color(n.id)};--r:${(hash(n.id) % 5 - 2) * .6}deg" data-action="edit-note" data-id="${esc(n.id)}"><strong>${esc(n.title || '未命名')}</strong><small>${esc(n.text.slice(0, 80) || '空白備忘錄')}</small><small>${dateLabel(n.updatedAt)}</small>${remindHTML(n)}</button>`).join('')}</div>`
      : empty('隨手記下這一刻', '自己隨手記；聊天裡 TA 也會幫你記下要做的事，到時間在手機上提醒你。備忘錄不會寫進提示詞。', 'edit')));
  }
  v.back = () => { if (!current) return false; current = null; render().catch(e => ctx.notify(e.message)); return true; };
  v.refresh = () => { if (!current) return render(); };
  v.on('input', '[data-field]', el => {
    current[el.dataset.field] = el.value;
    const s = v.root.querySelector('[data-save-state]');
    if (s) s.textContent = '未儲存';
  });
  v.on('click', '[data-action]', async el => {
    switch (el.dataset.action) {
      case 'add-note': current = drafts.get('new') || {title: '', text: ''}; drafts.set('new', current); await render(); break;
      case 'edit-note': {
        const rows = await api.listNotes(), saved = rows.find(r => r.id === el.dataset.id);
        if (!saved) return;
        const draft = drafts.get(saved.id), base = bases.get(saved.id);
        current = {...saved};
        if (draft && base) for (const key of ['title', 'text']) if (draft[key] !== base[key]) current[key] = draft[key];
        bases.set(saved.id, structuredClone(saved));
        drafts.set(saved.id, current);
        await render();
        break;
      }
      case 'save-note':
        await v.busy(el, async () => {
          // Only what the user edits goes back: a saved note also carries its dates, which saveNote does not take.
          const target = current, saved = await api.saveNote({...(target.id ? {id: target.id} : {}), title: target.title, text: target.text});
          drafts.delete(target.id || 'new');
          bases.delete(saved.id);
          if (current === target) { current = saved; await render(); v.root.querySelector('[data-save-state]').textContent = '已儲存'; }
          ctx.notify('備忘錄已儲存');
        });
        break;
      case 'delete-note': if (await ctx.confirm('刪除這條備忘錄？')) { await api.deleteNote(current.id); drafts.delete(current.id); current = null; await render(); } break;
    }
  });
  render().catch(e => ctx.notify(e.message));
  return v;
}
// 聽取 and 音訊收藏 (voice dubbing) are not part of Tavern Pocket.
