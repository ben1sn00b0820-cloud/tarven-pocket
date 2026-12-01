import {worldText} from '../core/world.js';
// 論道臺: a public board next to 朋友圈. The feed (熱搜 on top, then posts), a post with its replies as floors, and the
// user's own posts and replies. New posts, replies and the 熱搜 are generated in the tavern page (host-apps.js).
import {rowWindow} from './row-window.js';
import {createView, esc, btn, field, input, textArea, toggle, heading, avatar, avatarPicture, empty, menu} from './common.js';
import {icon} from './icons.js';
import {shareToChat} from './share-to-chat.js';
import {forumAvatar} from '../core/forum.js';
import {pickReplacement} from './replacement-album.js';

function ago(at) {
  const s = (Date.now() - at) / 1000;
  if (s < 60) return '剛剛';
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  const d = new Date(at);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
const count = n => n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, '') + '萬' : String(n);

export function forumApp(ctx) {
  const {api} = ctx, v = createView(ctx, 'forum');
  let open = '', epoch = 0, posts = [], roles = new Set();
  const myName = () => api.readState().chat.profile?.name || api.userName?.() || '我';
  // 網名: everyone shows by their screen name on the board (the user's, set in 論壇 → … → 網名; characters' given or made up once).
  const net = () => api.readState().chat.netNames || {};
  const nameOf = who => who === 'me' ? net().me || myName() : net()[who] || who;
  const characters = () => new Set((api.chatContacts?.() || []).map(c => c.name));
  // 網名頭像 (0.9.47, 論壇 → ⋯ → 網名): its first character (default), a picture the user set for it, or the person's own.
  const faceMode = () => api.readState().chat.netFace || 'initial';
  const own = (who, size) => who === 'me' ? avatar(myName(), 'none', size, 'me') : avatar(who, ctx.engineOf(who), size);
  const face = (who, size) => {
    const screen = nameOf(who), mode = faceMode();
    if (!net()[who] || mode === 'role') return own(who, size);
    if (mode === 'own' && avatarPicture('net:' + who)) return avatar(screen, 'none', size, 'net:' + who);
    return `<img class="forum-net-avatar" width="${size}" height="${size}" src="${esc(forumAvatar(screen))}" alt="網名頭像" style="border-radius:50%;flex-shrink:0">`;
  };
  const badge = (who, roles) => who === 'me' ? '<span class="forum-tag me">我</span>' : roles.has(who) ? '<span class="forum-tag">角色</span>' : '';
  const busy = () => api.forumBusy?.();

  function card(p, roles) {
    return `<button type="button" class="forum-card" data-action="open-post" data-id="${esc(p.id)}">
      <span class="forum-author">${face(p.author, 28)}<b>${esc(nameOf(p.author))}</b>${badge(p.author, roles)}<time>${ago(p.at)}</time></span>
      ${p.title ? `<strong class="forum-title">${esc(p.title)}</strong>` : ''}<span class="forum-excerpt">${esc(p.text)}</span>
      <span class="forum-meta"><span>${icon('eye')}${count(p.heat)}</span><span>${icon('bubble')}${p.replies.length}</span><span${p.liked ? ' class="on"' : ''}>${icon('heart', p.liked)}${count(p.likes)}</span></span></button>`;
  }
  // Up to a couple of hundred posts: only those near the screen are on the page.
  const feed = rowWindow({win: ctx.win, id: p => p.id, row: p => card(p, roles)});
  async function renderList(ticket) {
    const [all, hot] = await Promise.all([api.listForum(), api.forumHot()]);
    if (v.disposed || ticket !== epoch) return;
    posts = all;
    roles = characters();
    const tools = btn('forum-refresh', icon('refresh'), 'round-button', worldText`aria-label="重新整理：看看論道臺上的新帖子" ${busy() ? 'disabled' : ''}`) + btn('forum-new', icon('add'), 'round-button', 'aria-label="發帖"') + btn('forum-options', icon('more'), 'round-button', worldText('aria-label="論道臺設定"'));
    v.draw(heading(worldText('論道臺'), tools, `Forum · ${posts.length}`)
      + (hot.length ? `<div class="forum-hot"><strong>${icon('star')}熱搜</strong><ol>${hot.map((t, i) => `<li><span class="rank${i < 3 ? ' top' : ''}">${i + 1}</span>${esc(t)}</li>`).join('')}</ol></div>` : '')
      + (busy() ? worldText('<p class="moments-busy" role="status">論道臺正在重新整理……</p>') : '')
      + (posts.length ? `<div class="forum-feed">${feed.html(posts)}</div>`
        : empty(worldText('論道臺還沒有帖子'), '點右上角的重新整理，角色和路人網友就會發帖、上熱搜；也可以自己先發一個。每次重新整理會呼叫一次模型。', 'bubble')));
    const box = v.root.querySelector('.forum-feed');
    if (box) feed.mount(box, v.root); else feed.stop();
  }
  async function renderPost(ticket) {
    const p = await api.getForumPost(open);
    if (v.disposed || ticket !== epoch) return;
    if (!p) { open = ''; return renderList(ticket); }
    feed.stop();
    const roles = characters();
    v.draw(heading('帖子', '', 'Forum')
      + `<article class="forum-post"><div class="forum-author">${face(p.author, 36)}<b>${esc(nameOf(p.author))}</b>${badge(p.author, roles)}<time>${ago(p.at)}</time></div>
        ${p.title ? `<h3 class="forum-title">${esc(p.title)}</h3>` : ''}<p class="forum-text">${esc(p.text)}</p>
        <div class="forum-meta"><span>${icon('eye')}${count(p.heat)} 熱度</span>${btn('forum-like', icon('heart', p.liked) + count(p.likes), 'text-button' + (p.liked ? ' on' : ''), `aria-pressed="${p.liked}" aria-label="${p.liked ? '取消點贊' : '點贊'}"`)}${btn('forum-reply', icon('bubble') + '回覆', 'text-button', `data-to=""`)}${btn('forum-more', icon('more'), 'text-button', 'aria-label="轉發或刪除"')}</div></article>`
      + (busy() ? '<p class="moments-busy" role="status">大家正在回覆……</p>' : '')
      + `<div class="forum-floors">${p.replies.map((r, i) => `<button type="button" class="forum-floor" data-action="${r.from === 'me' ? 'forum-my-reply' : 'forum-reply'}" data-to="${esc(r.from)}" data-reply="${esc(r.id)}">
          ${face(r.from, 30)}<span class="floor-body"><span class="floor-head"><b>${esc(nameOf(r.from))}</b>${badge(r.from, roles)}${r.from === p.author ? '<span class="forum-tag op">樓主</span>' : ''}<span class="floor-no">${i + 1}樓</span></span>
          <span class="floor-text">${r.to ? `回覆 <b>${esc(nameOf(r.to))}</b>：` : ''}${esc(r.text)}</span></span>${r.from === 'me' ? '<span aria-label="回覆選單">⋯</span>' : ''}</button>`).join('') || '<p class="hint">還沒有回覆。</p>'}</div>`);
  }
  async function render() {
    const ticket = ++epoch;
    return open ? renderPost(ticket) : renderList(ticket);
  }

  /** Runs a model request in the background; the app shows it as busy and redraws when it ends. */
  function background(job, done) {
    render();
    job.then(result => { if (done) ctx.notify(done(result)); }).catch(error => ctx.notify(error.message, {error: true})).finally(() => render());
  }
  function sheet(title, html, action, run) {
    const d = ctx.dialog(title, html);
    d.body.addEventListener('click', e => {
      const b = e.target.closest(`[data-action="${action}"]`); if (!b || b.disabled) return;
      e.preventDefault(); b.disabled = true;
      Promise.resolve().then(() => run(d)).catch(error => ctx.notify(error.message, {error: true})).finally(() => { if (d.live) b.disabled = false; });
    });
    d.body.querySelector('input,textarea')?.focus();
    return d;
  }
  /** 網名: the user's and the characters' screen names on the board; empty ones are made up on the next refresh. And how they
   *  look (0.9.47): the first character of the 網名, a picture the user picks for each, or the person's own picture. */
  function netNames() {
    const names = net(), people = ['me', ...(api.chatContacts?.() || []).map(c => c.name)];
    let mode = faceMode();
    const d = ctx.dialog('網名', '');
    const paint = () => {
      const typed = Object.fromEntries([...d.body.querySelectorAll('[data-field^="net-"]')].map(el => [el.dataset.field.slice(4), el.value]));
      const row = who => {
        const value = typed[who] ?? names[who] ?? '', label = who === 'me' ? '我的網名' : who;
        const pic = mode === 'own' ? `<button type="button" class="net-face" data-action="net-face" data-who="${esc(who)}" aria-label="給${esc(label)}換頭像">${avatarPicture('net:' + who) ? avatar(value || label, 'none', 36, 'net:' + who) : `<img width="36" height="36" src="${esc(forumAvatar(value || label))}" alt="" style="border-radius:50%">`}<small>換</small></button>` : '';
        return `<div class="net-row">${pic}${field(label, input('net-' + who, value, 'text', `maxlength="30" placeholder="${who === 'me' ? `空著就顯示「${esc(myName())}」` : '空著就讓它起一個'}"`))}</div>`;
      };
      d.body.innerHTML = `<p class="help-copy">論壇上大家都用網名，路人和角色只看得到網名，不知道背後是誰。角色的網名空著的話，下次重新整理論壇時會按人設起一個，之後一直用它。</p>
        <div class="field"><span>網名頭像</span><div class="segmented" style="margin:0">${[['initial', '網名首字'], ['own', '自己設'], ['role', '本人頭像']].map(([k, t]) => `<button type="button" data-action="net-mode" data-mode="${k}" aria-pressed="${mode === k}">${t}</button>`).join('')}</div></div>
        ${mode === 'role' ? '<p class="hint" data-keep-hint>網名照樣顯示，但頭像是本人的，一眼就認得出是誰。</p>' : mode === 'own' ? '<p class="hint" data-keep-hint>點左邊的頭像換一張；沒換的還是網名首字。</p>' : ''}
        <div class="group pad">${people.map(row).join('')}</div>
        <div class="actions">${btn('net-save', '儲存', 'primary')}</div>`;
    };
    paint();
    d.body.addEventListener('click', async e => {
      const b = e.target.closest('[data-action]');
      if (!b) return;
      if (b.dataset.action === 'net-mode') { mode = b.dataset.mode; api.saveChatOptions({netFace: mode}); paint(); render(); return; }
      if (b.dataset.action === 'net-face') { const id = await pickPicture(); if (id) { api.saveChatOptions({avatars: {['net:' + b.dataset.who]: {kind: 'photo', photoId: id}}}); ctx.win.setTimeout(paint, 400); } return; }
      if (b.dataset.action !== 'net-save') return;
      const patch = {};
      for (const el of d.body.querySelectorAll('[data-field^="net-"]')) patch[el.dataset.field.slice(4)] = el.value.trim() || null;
      try { api.saveChatOptions({netNames: patch}); d.close(); ctx.notify('網名已儲存'); render(); } catch (error) { ctx.notify(error.message, {error: true}); }
    });
  }
  async function pickPicture() {
    const selected = await pickReplacement(ctx, api, {title:'選一張頭像', accept:'image/*', over:true});
    if (!selected || typeof selected === 'string') return selected;
    if (!/^image\//.test(selected.type)) { ctx.notify('請選擇圖片檔案'); return null; }
    return (await api.addPhoto({name:selected.name, blob:selected})).id;
  }
  function newPost() {
    const d = sheet('發帖', `<p class="hint forum-as">以「${esc(nameOf('me'))}」發帖 ${btn('net-names', '改網名', 'text-button')}</p>${field('標題', input('title', '', 'text', 'maxlength="60" placeholder="一句話說清楚想聊什麼"'))}${field('正文', textArea('text', '', 'rows="5" maxlength="2000" placeholder="寫點什麼…"'))}
      <div class="actions">${btn('send-post', icon('send') + '釋出', 'primary')}</div>`, 'send-post', async d => {
      const title = d.body.querySelector('[data-field=title]').value.trim(), text = d.body.querySelector('[data-field=text]').value.trim();
      if (!text) throw Error('正文寫點什麼再發');
      const post = await api.postForum({title, text});
      d.close(); open = post.id;
      if (api.forumReact) background(api.forumReact(post.id), () => '有人回覆了你的帖子'); else render();
    });
    d.body.addEventListener('click', e => { if (e.target.closest('[data-action=net-names]')) { e.preventDefault(); d.close(); netNames(); } });
  }
  function replyTo(to = '') {
    const named = to && to !== 'me';
    sheet(named ? `回覆 ${nameOf(to)}` : '回覆', `${field('回覆', textArea('text', '', `rows="3" maxlength="500" placeholder="${named ? '回覆 ' + esc(nameOf(to)) : '說點什麼…'}"`))}<div class="actions">${btn('send-reply', icon('send') + '傳送', 'primary')}</div>`, 'send-reply', async d => {
      const text = d.body.querySelector('[data-field=text]').value.trim();
      if (!text) throw Error('寫點什麼再傳送');
      const {reply} = await api.replyForum(open, {text, ...(named ? {to} : {})});
      d.close();
      if (api.forumReply) background(api.forumReply(open, reply.id)); else render();
    });
  }
  async function options() {
    const picked = await menu(ctx, worldText('論道臺'), [
      {key: 'net-names', icon: 'edit', label: '網名', note: worldText('你和角色在論道臺上用的名字')},
      {key: 'auto-forum', icon: 'refresh', label: '自動重新整理', note: '按正文回覆間隔生成新帖子，與朋友圈一樣可設定每日上限'},
      {key: 'edit-prompt', icon: 'edit', label: '帖子怎麼寫', note: worldText('聊天預設裡勾了「論道臺」的規則（預設是「論道臺口吻」）')},
      {key: 'clear-forum', icon: 'trash', label: worldText('清空論道臺'), note: '所有帖子、回覆和熱搜', danger: true}]);
    if (picked === 'edit-prompt') { ctx.open('presets'); ctx.showPresetKind?.('chat'); }
    if (picked === 'net-names') netNames();
    if (picked === 'auto-forum') {
      const o=api.getState().forum||{auto:false,every:8,dailyMax:4};
      const d=ctx.dialog(worldText('論道臺自動重新整理'),`<div class="group pad">${toggle('forum-auto',worldText('自動重新整理論道臺'),o.auto,'開啟後，每隔幾條正文回覆生成一次新帖子和熱搜，會呼叫文字模型並消耗額度。')}${field('每幾條正文回覆重新整理一次',input('forum-every',o.every,'number','min="1" max="100" step="1"'))}${field('每天最多自動重新整理幾次',input('forum-dailyMax',o.dailyMax,'number','min="1" max="30" step="1"'))}</div>`);
      d.body.addEventListener('change',e=>{const el=e.target.closest('[data-field]');if(!el?.dataset.field.startsWith('forum-'))return;try{api.saveForum({[el.dataset.field.slice(6)]:el.type==='checkbox'?el.checked:Number(el.value)});}catch(error){ctx.notify(error.message,{error:true});}});
    }
    if (picked === 'clear-forum' && await ctx.confirm(worldText('清空論道臺？'), '所有帖子、回覆和熱搜都會刪除。')) { await api.clearForum(); open = ''; await render(); ctx.notify(worldText('論道臺已清空')); }
  }

  v.back = () => { if (!open) return false; open = ''; render(); return true; };
  /** A post shared into a chat, opened from there (gone since: the list). */
  v.openPost = id => { open = String(id || ''); render().then(() => { v.root.scrollTop = 0; }).catch(() => {}); };
  v.refresh = () => render();
  v.on('click', '[data-action]', async el => {
    const post = posts.find(p => p.id === open);
    switch (el.dataset.action) {
      case 'forum-refresh': background(api.forumRefresh(), made => `刷出了 ${made.length} 個新帖子`); break;
      case 'forum-new': newPost(); break;
      case 'forum-options': options(); break;
      case 'net-names': netNames(); break;
      case 'open-post': open = el.dataset.id; await render(); v.root.scrollTop = 0; break;
      case 'forum-like': { const p = await api.getForumPost(open); if (p) { await api.likeForum(open, !p.liked); await render(); } break; }
      case 'forum-reply': replyTo(el.dataset.to || ''); break;
      case 'forum-my-reply': {
        const id = open, replyId = el.dataset.reply;
        const picked = await menu(ctx, '我的回覆', [{key: 'retry', icon: 'refresh', label: '重試', note: '讓大家再回一次'}, {key: 'delete', icon: 'trash', label: '刪除', danger: true}]);
        if (picked === 'retry' && api.forumReply) background(api.forumReply(id, replyId));
        if (picked === 'delete' && await ctx.confirm('刪除這條回覆？')) { await api.deleteForumReply(id, replyId); await render(); }
        break;
      }
      // 0.9.35: 轉發 to a chat (論壇 × 聊天) and 刪除 live under ⋯.
      case 'forum-more': {
        const p = post || await api.getForumPost(open);
        if (!p) break;
        const picked = await menu(ctx, p.title || '帖子', [{key: 'share', icon: 'share', label: '轉發', note: '發給聯絡人或群，TA 讀得到帖子'}, {key: 'delete', icon: 'trash', label: '刪除', note: '帖子和下面的回覆', danger: true}]);
        if (picked === 'share') await shareToChat(ctx, {title: '轉發給…', what: '帖子', message: {kind: 'post', post: {id: p.id, title: p.title || '', author: nameOf(p.author), text: String(p.text || '').slice(0, 600)}}});
        if (picked === 'delete' && await ctx.confirm('刪除這個帖子？', '帖子和下面的回覆會一起刪除。')) { await api.deleteForum(open); open = ''; await render(); }
        break;
      }
    }
  });
  render().catch(error => ctx.notify(error.message));
  return v;
}
