// 生成器 (0.9.30): what the phone's text model writes for the card being played — 開場白 (versions side by side,
// 「改一改」 by a sentence, written into the chat), a User 人設 (saved as a tavern persona), 接下來的走向 (one picked
// steers the next story reply only) and 小劇場 (a script read with the roles' voices, or a card; kept). The work is
// host-generator.js; the words are the 生成器 blocks of 系統提示詞.
import {createView, esc, btn, heading, help, field, input, textArea, groupTitle, menu, copyText, select, toggle} from './common.js';
import {icon} from './icons.js';
import {generatorTemplates} from './generator-templates.js';
import {theaterMarkup} from './generator-render.js';
import {saveFile} from '../download.js';
import {OPENING_LENGTHS, PERSONA_LENGTHS, THEATER_LENGTHS} from '../core/generator.js';

const TABS = [['opening', '開場白'], ['persona', '人設'], ['direction', '走向'], ['theater', '小劇場']];
const HELP = '生成器寫和正在玩的這張卡有關的東西：用小手機的文字模型和世界書，提示詞在「預設 → 系統提示詞」的「生成器」裡能改。\n開場白：隨機或指定情境，可以寫好幾版左右比較，「改一改」照你的一句話修改。寫入聊天時，聊天裡只有開場白就加成它的新一版（左右滑能換回原來的），已經聊過會先問你再加到最後；不會改角色卡。\n人設：寫一份你在這個故事裡的人設，能直接存成酒館人設。\n走向：按最近的劇情想幾個接下來可以怎麼走，選一個，下一次正文就朝那裡寫（只這一次）。\n小劇場：一小段番外。劇本用角色的聲音念出來（旁白跟著「整篇朗讀」），或者做成一張卡片；自定義可以按完整指令寫純文字、Markdown 或 HTML。常用指令可以存模板。篇幅可不限定或自填目標字數，實際單次輸出仍受模型與介面上限影響；寫過的都留著。';
const day = at => { const d = new Date(at); return `${d.getMonth() + 1}月${d.getDate()}日`; };

export function generatorApp(ctx) {
  const {api, win} = ctx, v = createView(ctx, 'generator');
  let tab = 'opening', busy = '', steering = null, theaters = [], open = '', turn = 0;
  const o = {mode: 'random', brief: '', focus: '', length: 'medium', versions: [], at: 0, wish: ''};
  const p = {wish: '', length: 'medium', name: '', description: '', saved: null};
  const d = {wish: '', list: [], own: ''};
  const t = {kind: 'script', source: 'story', length: 'free', wish: '', focus: ''};
  const quietly = (fn, fallback) => { try { return fn() ?? fallback; } catch { return fallback; } };
  const card = () => quietly(() => api.generatorCard(), {name: '', group: false, messages: 0, greetingOnly: false});
  const seg = (action, value, label, now) => `<button type="button" data-action="${action}" data-value="${value}" aria-pressed="${value === now}">${esc(label)}</button>`;
  const segs = (action, list, now, label) => `<div class="segmented gen-seg" role="group" aria-label="${esc(label)}">${list.map(([key, name]) => seg(action, key, name, now)).join('')}</div>`;
  /** What was just written comes into view (it sits under the form). */
  const reveal = selector => v.root.querySelector(selector)?.scrollIntoView?.({block: 'start', behavior: 'smooth'});
  const go = (action, label, kind, style = 'primary') => btn(action, busy === kind ? '正在寫…' : label, style, busy ? 'disabled' : '');

  async function presetSettings() {
    let presets = [], error = '';
    try { presets = await api.assistantPresets(); } catch (e) { error = e.message; }
    const sheet = ctx.dialog('生成器設定', '');
    const selection = () => api.getState().generator || {tavernPreset: '', tavernEntries: {}};
    const draw = () => {
      const s = selection(), preset = presets.find(p => p.id === s.tavernPreset);
      sheet.body.innerHTML = field('酒館預設', select('gen-preset', s.tavernPreset, [['', '不用酒館預設'], ...presets.map(p => [p.id, p.name])]))
        + (error ? `<p class="hint">${esc(error)}</p>` : '')
        + (preset ? groupTitle('預設條目') + preset.entries.map((e, i) => toggle('gen-entry-' + i, e.title, s.tavernEntries?.[preset.id]?.[e.id] ?? e.enabled)).join('') : '');
    };
    sheet.body.addEventListener('change', e => {
      const key = e.target.dataset.field, next = api.getState(), s = selection();
      if (key === 'gen-preset') s.tavernPreset = e.target.value;
      else if (key?.startsWith('gen-entry-')) {
        const entry = presets.find(p => p.id === s.tavernPreset)?.entries[Number(key.slice(10))];
        if (!entry) return;
        s.tavernEntries ||= {}; s.tavernEntries[s.tavernPreset] ||= {};
        s.tavernEntries[s.tavernPreset][entry.id] = e.target.checked;
      } else return;
      next.generator = s; api.save(next); draw();
    });
    draw();
  }

  // ---------- pages ----------
  function openingPage() {
    const c = card(), text = o.versions[o.at] || '', can = !!c.name && !c.group;
    const where = c.name ? `<p class="gen-for">寫給「${esc(c.name)}」的第一條訊息</p>` : `<p class="gen-for none">${c.group ? '群聊沒有單獨的角色卡：開啟一張角色卡再寫' : '先在酒館裡開啟一張角色卡'}</p>`;
    return where + segs('o-mode', [['random', '隨機'], ['brief', '指定情境']], o.mode, '開場方式')
      + (o.mode === 'brief' ? field('情境', textArea('o-brief', o.brief, 'rows="3" placeholder="例如：雨後的閣樓，桌上多出一封信……"')) : '')
      + field('出場人物（選填）', input('o-focus', o.focus, 'text', 'placeholder="例如：三人同行，或由旁白開場"'))
      + `<div class="field"><span>篇幅</span>${lengthFields('o', OPENING_LENGTHS, o)}</div>`
      + `<div class="actions">${go('o-generate', o.versions.length ? '再寫一版' : '生成開場白', 'opening')}</div>`
      + (!o.versions.length ? '' : `<section class="gen-result">
        <div class="gen-versions"><button type="button" class="round-button" data-action="o-prev" aria-label="上一版"${o.at ? '' : ' disabled'}>${icon('back')}</button><span>第 ${o.at + 1}/${o.versions.length} 版</span><button type="button" class="round-button" data-action="o-next" aria-label="下一版"${o.at < o.versions.length - 1 ? '' : ' disabled'}>${icon('next')}</button>${btn('o-copy', icon('copy') + '複製', 'text-button')}</div>
        ${textArea('o-text', text, 'rows="10" aria-label="開場白"')}
        <div class="gen-revise">${input('o-wish', o.wish, 'text', 'placeholder="照這句改一改：比如 少一點旁白"')}${btn('o-revise', busy === 'opening' ? '在改…' : '改一改', 'secondary', busy ? 'disabled' : '')}</div>
        <div class="actions">${btn('o-write', '寫入聊天', 'primary', can ? '' : 'disabled')}</div>
        ${can ? `<p class="hint">${c.greetingOnly ? '會加成開場白的新一版，左右滑能換回原來的' : c.messages ? `聊天裡已經有 ${c.messages} 條訊息，寫入前會先問你` : '會成為這段聊天的第一條訊息'}</p>` : ''}</section>`);
  }
  function personaPage() {
    return field('想要什麼樣的（選填）', textArea('p-wish', p.wish, 'rows="3" placeholder="例如：和 TA 青梅竹馬的大學生，嘴硬心軟"'))
      + `<div class="field"><span>篇幅</span>${lengthFields('p', PERSONA_LENGTHS, p)}</div>`
      + `<div class="actions">${go('p-generate', p.description ? '再寫一版' : '生成人設', 'persona')}</div>`
      + (!p.description ? '' : `<section class="gen-result">${field('名字', input('p-name', p.name, 'text', 'maxlength="40"'))}${field('人設', textArea('p-text', p.description, 'rows="10"'))}
        <div class="actions">${p.saved ? btn('p-use', '換上這個人設', 'primary') : btn('p-save', '存成酒館人設', 'primary')}</div>
        ${p.saved ? `<p class="hint">已存成酒館人設「${esc(p.saved.name)}」，酒館的人設管理裡也能選</p>` : ''}</section>`);
  }
  function directionPage() {
    const picked = x => !!steering && steering.text === x.text;
    return (steering ? `<div class="gen-steer"><div><small>下一次正文會朝這裡走</small><p>${esc(steering.title ? `${steering.title}——${steering.text}` : steering.text)}</p></div>${btn('d-cancel', '取消', 'text-button')}</div>` : '')
      + field('想要（選填）', input('d-wish', d.wish, 'text', 'placeholder="例如：多一點日常，或者來點意外"'))
      + `<div class="actions">${go('d-generate', d.list.length ? '換一批' : '想想接下來', 'direction')}</div>`
      + (d.list.length ? `<div class="gen-directions">${d.list.map((x, i) => `<button type="button" class="gen-direction" data-action="d-pick" data-index="${i}" aria-pressed="${picked(x)}"><strong>${esc(x.title || `走向 ${i + 1}`)}</strong><span>${esc(x.text)}</span></button>`).join('')}</div>` : '')
      + groupTitle('自己寫一個') + `<div class="gen-revise">${input('d-own', d.own, 'text', 'maxlength="300" placeholder="比如：兩個人在雨裡吵了一架"')}${btn('d-use', '用這個', 'secondary')}</div>`;
  }
  const lengthFields = (prefix, choices, value) => segs(prefix + '-length', choices, value.length, '篇幅') + (value.length === 'custom' ? field('目標字數', input(prefix + '-words', value.words || '', 'number', 'min="1" step="1" placeholder="例如：20000"')) : '');
  const lengthValue = value => { if(value.length !== 'custom') return value.length; const n=String(value.words || '').trim(); if(!/^[1-9]\d*$/.test(n)) throw Error('請填寫目標字數'); return n; };
  const templates = generatorTemplates(ctx, () => ({...t}), form => {Object.assign(t,form);render();});
  function pieceView(x) {
    if (x.form === 'card' || x.form === 'custom') return `<section class="gen-piece"><h3>${esc(x.title)}</h3><div class="gen-card-slot" data-card="${esc(x.id)}"></div></section>`;
    return `<section class="gen-piece"><div class="gen-piece-head"><h3>${esc(x.title)}</h3>${btn('t-play', icon('play') + '念出來', 'secondary')}</div>
      <div class="gen-script">${x.lines.map(l => l.narration ? `<p class="gen-narration">${esc(l.translation || l.text)}</p>` : `<p class="gen-line"><b>${esc(l.role)}</b><span>${esc(l.translation || l.text)}</span></p>`).join('')}</div></section>`;
  }
  function theaterPage() {
    const piece = theaters.find(x => x.id === open);
    return segs('t-kind', [['script', '念出來的劇本'], ['card', '做成卡片'], ['custom', '自定義']], t.kind, '形式')
      + segs('t-source', [['story', '接著劇情'], ['card', '只用設定']], t.source, '從哪來')
      + `<div class="gen-template-tools">${btn('t-templates', icon('layers') + '指令模板', 'chip-button')}</div>`
      + field(t.kind === 'custom' ? '完整指令' : '想看什麼（選填）', textArea('t-wish', t.wish, 'rows="6" placeholder="寫下情境、格式、字數與其他要求；可直接貼上完整指令"'))
      + field('出場人物（選填）', input('t-focus', t.focus, 'text'))
      + `<div class="field"><span>篇幅</span>${lengthFields('t', THEATER_LENGTHS, t)}</div>`
      + `<div class="actions">${go('t-generate', '寫一段', 'theater')}</div>`
      + (piece ? pieceView(piece) : '')
      + (theaters.length ? groupTitle('寫過的小劇場') + `<div class="group gen-theaters">${theaters.map(x => `<div class="list-row gen-theater" data-id="${esc(x.id)}"><button type="button" class="gen-theater-main" data-action="t-open" data-id="${esc(x.id)}" aria-pressed="${x.id === open}"><strong>${esc(x.title)}</strong><small>${x.form === 'custom' ? '自定義' : x.form === 'card' ? '卡片' : '劇本'} · ${esc(day(x.at))}</small></button><button type="button" class="round-button" data-action="t-more" data-id="${esc(x.id)}" aria-label="${esc(x.title)} 的更多操作">${icon('more')}</button></div>`).join('')}</div>` : '');
  }
  function render() {
    if (v.disposed) return;
    const name = card().name;
    v.draw(heading('生成器', help(HELP) + btn('gen-settings', icon('sliders'), 'round-button', 'aria-label="生成器設定"'), name ? `Generator · ${name}` : 'Generator')
      + `<div class="segmented gen-tabs" role="group" aria-label="寫什麼">${TABS.map(([key, label]) => seg('tab', key, label, tab)).join('')}</div>`
      + ({opening: openingPage, persona: personaPage, direction: directionPage, theater: theaterPage})[tab]());
    mountCard();
  }

  // ---------- a card: the assistant's sandbox (no network, no way into the phone) ----------
  function theme() {
    const style = win.getComputedStyle(v.root), color = name => style.getPropertyValue(name).trim();
    return {theme: {'--SmartThemeBodyColor': color('--ink') || '#25314b', '--SmartThemeEmColor': color('--ink2') || '#65718a', '--SmartThemeQuoteColor': color('--accent') || '#7dadd6', '--SmartThemeUnderlineColor': color('--accent-ink') || '#2d6392', '--SmartThemeBorderColor': color('--line') || '#dce5ef', '--SmartThemeBlurTintColor': color('--card') || '#ffffff', '--SmartThemeChatTintColor': color('--card') || '#ffffff'}, dark: ctx.doc.documentElement.dataset.theme === 'dark'};
  }
  function mountCard() {
    const slot = v.root.querySelector('.gen-card-slot'), piece = slot && theaters.find(x => x.id === slot.dataset.card);
    if (!(piece?.html || piece?.body) || slot.querySelector('iframe')) return;
    import('./assistant.js').then(({assistantPreviewDocument}) => {
      if (!slot.isConnected || slot.querySelector('iframe')) return;
      const frame = ctx.doc.createElement('iframe');
      frame.className = 'gen-card-frame'; frame.title = piece.title;
      frame.setAttribute('sandbox', 'allow-scripts'); frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; autoplay 'none'");
      frame.srcdoc = assistantPreviewDocument(piece.form === 'custom' ? theaterMarkup(piece.body, ctx.doc) : piece.html, {auto: true, ...theme()});
      slot.append(frame);
    }).catch(error => ctx.notify(error.message, {error: true}));
  }
  const sized = event => {
    if (event.data?.type !== 'assistant-html-size' || !Number.isFinite(event.data.height)) return;
    for (const frame of v.root.querySelectorAll('.gen-card-frame')) if (frame.contentWindow === event.source) frame.style.height = `${Math.max(60, Math.min(20000, Math.ceil(event.data.height)))}px`;
  };
  win.addEventListener('message', sized);
  // Keep the sandbox document (and its state) alive when the phone changes theme.
  const themeObserver = new win.MutationObserver(() => {
    if (v.disposed) return;
    const update = {type: 'assistant-theme', ...theme()};
    for (const frame of v.root.querySelectorAll('.gen-card-frame')) frame.contentWindow?.postMessage(update, '*');
  });
  themeObserver.observe(ctx.doc.documentElement, {attributes: true, attributeFilter: ['data-theme', 'data-skin']});

  async function loadTheaters() {
    const ticket = ++turn, list = await api.theaters();
    if (v.disposed || ticket !== turn) return;
    theaters = list;
    if (open && !theaters.some(x => x.id === open)) open = '';
    render();
  }
  async function writeOpening() {
    const text = (o.versions[o.at] || '').trim();
    if (!text) return;
    let done = await api.generatorWriteOpening(text);
    if (done.how === 'ask') {
      if (!await ctx.confirm('加到聊天最後？', `聊天裡已經有 ${done.messages} 條訊息。把這段開場白作為角色的新訊息加在最後嗎？`)) return;
      done = await api.generatorWriteOpening(text, {append: true});
    }
    ctx.notify(done.how === 'swipe' ? `寫進去了：開場白的第 ${done.index} 版` : '寫進聊天了');
    render();
  }
  async function more(x) {
    const free = x.form === 'custom';
    const words = free ? x.body : x.form === 'card' ? x.html : x.lines.map(l => l.narration ? `（${l.translation || l.text}）` : `${l.role}：${l.translation || l.text}`).join('\n');
    const key = await menu(ctx, x.title, [ctx.makeBookFromTheater && {key:'book', icon:'book', label:'做成繪本'}, {key: 'copy', icon: 'copy', label: free ? '複製原文' : x.form === 'card' ? '複製網頁程式碼' : '複製劇本'}, (free || x.form === 'card') && {key: 'download', icon: 'download', label: '下載成網頁'}, {key: 'delete', icon: 'trash', label: '刪除', danger: true}]);
    if (key === 'book') ctx.makeBookFromTheater(x.id);
    if (key === 'copy') { await copyText(win, words); ctx.notify('複製了'); }
    if (key === 'download') {
      const {assistantPreviewDocument} = await import('./assistant.js');
      ctx.notify('已下載 ' + await saveFile(ctx.doc, new Blob([assistantPreviewDocument(free ? theaterMarkup(x.body, ctx.doc) : x.html, theme())], {type: 'text/html'}), `${x.title.replace(/[\\/:*?"<>|]+/g, '') || '小劇場'}.html`));
    }
    if (key === 'delete' && await ctx.confirm(`刪除「${x.title}」？`, '')) { await api.deleteTheater([x.id]); if (open === x.id) open = ''; }
  }

  // ---------- typing and taps ----------
  v.root.addEventListener('input', e => {
    const key = e.target.dataset?.field, value = e.target.value;
    const set = {'o-brief': () => { o.brief = value; }, 'o-focus': () => { o.focus = value; }, 'o-wish': () => { o.wish = value; }, 'o-text': () => { if (o.versions.length) o.versions[o.at] = value; },
      'p-wish': () => { p.wish = value; }, 'p-name': () => { p.name = value; }, 'p-text': () => { p.description = value; }, 'd-wish': () => { d.wish = value; }, 'd-own': () => { d.own = value; },
      'o-words': () => {o.words = value;}, 'p-words': () => {p.words = value;}, 't-words': () => {t.words = value;},
      't-wish': () => { t.wish = value; }, 't-focus': () => { t.focus = value; }}[key];
    set?.();
    // A 人設 changed after it was saved is another one: 存成酒館人設 comes back.
    if ((key === 'p-name' || key === 'p-text') && p.saved) { p.saved = null; const box = v.root.querySelector('[data-action=p-use]'); if (box) { box.dataset.action = 'p-save'; box.textContent = '存成酒館人設'; } v.root.querySelector('.gen-result .hint')?.remove(); }
  });
  v.on('click', '[data-action]', async el => {
    const action = el.dataset.action, value = el.dataset.value;
    switch (action) {
      case 'gen-settings': await presetSettings(); break;
      case 'tab': tab = value; render(); if (tab === 'theater') await loadTheaters(); break;
      case 'o-mode': o.mode = value; render(); break;
      case 'o-length': o.length = value; render(); break;
      case 'p-length': p.length = value; render(); break;
      case 't-templates': templates.open(); break;
      case 't-kind': t.kind = value; render(); break;
      case 't-source': t.source = value; render(); break;
      case 't-length': t.length = value; render(); break;
      case 'o-generate': {
        const text = await api.generatorOpening({mode: o.mode, brief: o.brief, focus: o.focus, length: lengthValue(o)});
        o.versions.push(text); o.at = o.versions.length - 1; render(); reveal('.gen-result');
        break;
      }
      case 'o-prev': case 'o-next': o.at = Math.max(0, Math.min(o.versions.length - 1, o.at + (action === 'o-next' ? 1 : -1))); render(); break;
      case 'o-copy': await copyText(win, o.versions[o.at] || ''); ctx.notify('複製了'); break;
      case 'o-revise': {
        if (!o.wish.trim()) { ctx.notify('先寫一句想怎麼改'); v.root.querySelector('[data-field=o-wish]')?.focus(); break; }
        const text = await api.generatorOpening({mode: o.mode, brief: o.brief, focus: o.focus, length: lengthValue(o), before: o.versions[o.at], wish: o.wish});
        o.versions.push(text); o.at = o.versions.length - 1; o.wish = ''; render();
        break;
      }
      case 'o-write': await writeOpening(); break;
      case 'p-generate': {
        const got = await api.generatorPersona({wish: p.wish, length: lengthValue(p)});
        p.name = got.name || p.name; p.description = got.description; p.saved = null; render(); reveal('.gen-result');
        break;
      }
      case 'p-save': p.saved = await api.generatorSavePersona({name: p.name, description: p.description}); ctx.notify(`存好了：酒館人設「${p.saved.name}」`); render(); break;
      case 'p-use': if (p.saved) { await api.generatorUsePersona(p.saved.avatarId); ctx.notify(`換成「${p.saved.name}」了`); } break;
      case 'd-generate': d.list = await api.generatorDirections({wish: d.wish}); render(); reveal('.gen-directions'); break;
      case 'd-pick': {
        const x = d.list[Number(el.dataset.index)];
        if (!x) break;
        steering = api.generatorSteer(steering?.text === x.text ? null : x);
        if (steering) ctx.notify('下一次正文會朝這裡走');
        render();
        break;
      }
      case 'd-cancel': steering = api.generatorSteer(null); render(); break;
      case 'd-use': {
        if (!d.own.trim()) { ctx.notify('先寫下想要的走向'); break; }
        steering = api.generatorSteer({title: '', text: d.own}); d.own = ''; ctx.notify('下一次正文會朝這裡走'); render();
        break;
      }
      case 't-generate': { const piece = await api.generatorTheater({...t, length: lengthValue(t)}); open = piece.id; await loadTheaters(); reveal('.gen-piece'); break; }
      case 't-open': open = open === el.dataset.id ? '' : el.dataset.id; render(); break;
      case 't-play': if (open) await api.generatorPlay(open); break;
      case 't-more': { const x = theaters.find(y => y.id === el.dataset.id); if (x) await more(x); break; }
    }
  });
  // What the tavern side says (writing, a 走向 used up by the story) and 小劇場 changed anywhere.
  v.onGenerator = event => { if ('busy' in event) busy = event.busy || ''; if ('steer' in event) steering = event.steer || null; render(); };
  v.onTheater = () => loadTheaters().catch(() => {});
  v.refresh = () => { steering = quietly(() => api.generatorSteering(), null); return loadTheaters(); };
  const dispose = v.dispose;
  v.dispose = () => { themeObserver.disconnect(); win.removeEventListener('message', sized); dispose(); };
  busy = quietly(() => api.generatorBusy(), '');
  steering = quietly(() => api.generatorSteering(), null);
  render();
  loadTheaters().catch(error => ctx.notify(error.message, {error: true}));
  return v;
}
