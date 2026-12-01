import {btn, esc, field, help, select} from './common.js';
import {icon} from './icons.js';

const RANGES = [['20','最近 20 條'], ['50','最近 50 條'], ['all','整個聊天'], ['pick','自選起止']];
export const BOOK_SOURCES = [['chat','當前劇情'], ['theater','小劇場'], ['paste','貼上文字']];
export const BOOK_TEXT_LIMIT = 24000;

export function bookForm(info, theater = '') {
  return {kind:theater ? 'theater' : info?.length ? 'chat' : 'paste', chat:info?.chat ?? '',
    range:info?.length > 20 ? '20' : 'all', from:Math.max(0, (info?.length || 0) - 20), to:(info?.length || 0) - 1,
    theater, text:'', mode:'retell', theme:'auto', pictures:'draw', art:'book', length:'auto', title:'',
    before:null, world:false, persona:false, names:[], skipBooks:[], skipEntries:[], removedBooks:[], extraBooks:[], refsOpen:false};
}

export const bookRange = (info, form) => form.range === 'pick' ? [form.from, form.to]
  : [form.range === 'all' ? 0 : Math.max(0, info.length - Number(form.range)), info.length - 1];

export function rangeMarkup(rows, from, to) {
  const chosen = rows.filter(row => row.id >= from && row.id <= to);
  if (!chosen.length) return '<small>沒有可用的故事內容</small>';
  const first = chosen[0], last = chosen.at(-1);
  const excerpt = row => (row.name ? row.name + ' · ' : '') + row.preview;
  return '<strong>第 ' + (first.id + 1) + ' 條至第 ' + (last.id + 1) + ' 條 · 共 ' + chosen.length + ' 條</strong>'
    + '<small>' + esc(excerpt(first)) + '</small>' + (last !== first ? '<small>' + esc(excerpt(last)) + '</small>' : '');
}

export function pickBookRange(ctx, rows, range, quick = false) {
  if (!rows.length) { ctx.notify('沒有可選的訊息'); return Promise.resolve(null); }
  const entries = rows.map(row => [row.id, (row.id + 1) + ' · ' + (row.name ? row.name + ' · ' : '') + row.preview]);
  const first = rows.find(row => row.id >= range[0])?.id ?? rows[0].id;
  const last = rows.findLast(row => row.id <= range[1])?.id ?? rows.at(-1).id;
  const d = ctx.dialog(quick ? '選擇故事範圍' : '選擇參考前情',
    (quick ? field('範圍', select('bk-quick', 'pick', RANGES)) : '')
    + field('從這條開始', select('bk-from', first, entries))
    + field('到這條結束', select('bk-to', last, entries))
    + '<div class="bk-range-preview"></div><div class="actions">' + btn('bk-range-ok', '確認範圍', 'primary') + '</div>');
  const start = d.body.querySelector('[data-field=bk-from]'), finish = d.body.querySelector('[data-field=bk-to]'), mode = d.body.querySelector('[data-field=bk-quick]');
  const preview = d.body.querySelector('.bk-range-preview');
  function paint() {
    const manual = !mode || mode.value === 'pick';
    start.disabled = finish.disabled = !manual;
    const from = manual ? Number(start.value) : mode.value === 'all' ? rows[0].id : Math.max(0, rows.at(-1).id + 1 - Number(mode.value));
    const to = manual ? Number(finish.value) : rows.at(-1).id;
    preview.innerHTML = from <= to ? rangeMarkup(rows, from, to) : '<small>終點要在起點之後</small>';
    d.body.querySelector('[data-action=bk-range-ok]').disabled = from > to;
  }
  d.body.addEventListener('change', paint);
  paint();
  return new Promise(resolve => {
    d.onClose(() => resolve(null));
    d.body.querySelector('[data-action=bk-range-ok]').addEventListener('click', () => {
      resolve({range:mode?.value || 'pick', from:Number(start.value), to:Number(finish.value)});
      d.close();
    });
  });
}

export function readBookSource(form, info, api, theaters, doc) {
  if (form.kind === 'chat') {
    if (!info || info.chat !== form.chat || !info.length) throw Error('先在酒館選好一段劇情');
    return {...api.bookSource(...bookRange(info, form)), kind:'chat'};
  }
  const base = {chat:'', from:0, to:0, user:info?.user || api.userName?.() || '', kind:form.kind};
  if (form.kind === 'paste') {
    if (!form.text.trim()) throw Error('先貼上要做成繪本的文字');
    if (form.text.length > BOOK_TEXT_LIMIT) throw Error('這段文字太長，請分成幾本繪本');
    return {...base, title:'', messages:[{id:0, steps:[{kind:'narrate', text:form.text, verbatim:true}]}]};
  }
  const theater = theaters.find(row => row.id === form.theater);
  if (!theater) throw Error('先選擇一段小劇場');
  let steps;
  if (theater.form === 'script') steps = theater.lines.map(line => ({kind:line.narration ? 'narrate' : 'say', role:line.role, text:line.translation || line.text, emotion:line.emotion, verbatim:true}));
  else {
    const raw = theater.form === 'card' ? theater.html : theater.body;
    let text = raw;
    if (theater.form === 'card' || /^\s*(?:```html\b|<[!a-z])/i.test(raw)) {
      const template = doc.createElement('template');
      template.innerHTML = raw.replace(/^\s*```html\s*|\s*```\s*$/gi,'');
      template.content.querySelectorAll('head,title,script,style,template,iframe,noscript').forEach(node => node.remove());
      template.content.querySelectorAll('p,h1,h2,h3,div,li,br,section,article').forEach(node => node.after(doc.createTextNode('\n')));
      text = template.content.textContent.trim();
    }
    if (text.length > BOOK_TEXT_LIMIT) throw Error('這段小劇場太長，可分段貼上製作');
    steps = text ? [{kind:'narrate', text, verbatim:true}] : [];
  }
  return {...base, title:theater.title, messages:steps.length ? [{id:0, steps}] : []};
}

export const bookSpeakers = source => [...new Set((source?.messages || []).flatMap(message => message.steps.filter(step => step.kind === 'say').map(step => step.role)).filter(Boolean))];

export function bookReferenceMarkup(form, rows, roles, label) {
  const summary = [form.before && '前情', form.world && '世界書', form.names.length && form.names.length + ' 位角色', form.persona && 'User 人設'].filter(Boolean);
  const toggle = (key, title) => '<label class="setting-row"><span>' + esc(title) + '</span><input class="switch" type="checkbox" data-bk-ref="' + key + '"' + (form[key] ? ' checked' : '') + '></label>';
  return '<details class="bk-references"' + (form.refsOpen ? ' open' : '') + '><summary>參考資料' + (summary.length ? ' · ' + esc(summary.join('、')) : '（選填）') + '</summary>'
    + '<div class="bk-reference-fields">'
    + (rows.length ? btn('bk-before', icon('book') + (form.before ? '調整參考前情' : '選擇參考前情'), 'text-button') : '')
    + (form.before ? '<div class="bk-range-preview">' + rangeMarkup(rows, ...form.before) + btn('bk-before-clear','移除前情','text-button') + '</div>' : '')
    + btn('bk-roles', '<span>角色設定</span><small>' + (form.names.length ? '已選 ' + form.names.length + ' 位' : '未選擇') + '</small>' + icon('next'), 'bt-lore-link', roles.length ? '' : 'disabled')
    + toggle('persona','參考 User 人設')
    + toggle('world','參考世界書')
    + (form.world ? btn('bk-world', '<span>選擇條目</span><small data-bk-lore-count>' + esc(label) + '</small>' + icon('next'), 'bt-lore-link') : '')
    + '</div></details>';
}
