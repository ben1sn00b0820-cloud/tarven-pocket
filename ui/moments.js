import {replacePicture} from './replace-picture.js';
// 動態 (朋友圈) in the chat app: the characters' posts, likes and comments, and the user's own posts and comments.
// New posts, reactions and replies are generated in the tavern page (host-moments.js); this panel only shows them and
// sends what the user does. It draws into the chat app's view, inside the frame the chat app gives it (tabs and all).
import {rowWindow} from './row-window.js';
import {esc, btn, empty, avatar, field, textArea, input, toggle, help} from './common.js';
import {icon} from './icons.js';
import {previewBlob} from './thumbs.js';
import {pickReplacement} from './replacement-album.js';
import {openImageViewer} from '../image-viewer.js';
import {viewerHeart} from './photo-heart.js';
import {downloadAction, shareAction} from '../download.js';
import {aura} from './aura.js';
import {editTags} from '../host-ask.js';
import {pictureInputs, photoTags, photoPicture} from '../core/draw.js';
import {momentsSeen, momentsNew, markSeen} from './moments-seen.js';
export {momentsSeen, momentsNew};

function ago(at) {
  const s = (Date.now() - at) / 1000;
  if (s < 60) return '剛剛';
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  const d = new Date(at), today = new Date(); today.setHours(0, 0, 0, 0);
  if (at >= today.getTime() - 86400000) return '昨天';
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/**
 * v: the chat app's view. frame(html): the page with the chat app's tabs. me(): {name, avatar(size)} for the user.
 * visible(): whether the 動態 tab is on screen (only then does it count as seen).
 */
export function momentsPanel(ctx, {v, frame, me, visible}) {
  const {api} = ctx, urls = new Map(), shown = new Map(), sizes = new Map();
  let epoch = 0, posts = [], author = '';
  const nameOf = who => who === 'me' ? me().name : who;
  const urlFor = async id => {
    if (urls.has(id)) return urls.get(id);
    const photo = await api.getPhoto(id);
    const url = photo ? ctx.win.URL.createObjectURL(photo.blob) : '';
    urls.set(id, url);
    return url;
  };
  // In the list a post shows its photo's middle-sized picture once one was made (ui/thumbs.js); opened, the photo itself.
  const listURL = async id => {
    if (!shown.has(id)) { const blob = await previewBlob(api, id); shown.set(id, blob ? ctx.win.URL.createObjectURL(blob) : await urlFor(id)); }
    return shown.get(id);
  };
  const face = (who, size) => who === 'me' ? me().avatar(size) : avatar(who, ctx.engineOf(who), size);

  function picture(p) {
    // A picture seen before comes with the page, in the place it had: without it the page would be shorter for a moment and lose where it was.
    const size = sizes.get(p.photoId), url = shown.get(p.photoId);
    if (p.photoId) return `<button type="button" class="moment-photo" data-action="view-photo" data-id="${esc(p.id)}"${size ? ` style="${size}"` : ''} aria-label="檢視配圖"><img data-photo="${esc(p.photoId)}"${url ? ` src="${esc(url)}"` : ''} alt="${esc(nameOf(p.author))} 的配圖"></button>`;
    if (!p.imageTags) return p.imageRemoved ? '<p class="moment-note">配圖已經從相簿刪掉了</p>' : '';
    if (p.imageState === 'waiting') {
      if (api.drawQueue?.().some(j => j.key === `moments:${p.id}`)) return '<p class="moment-note">配圖正在畫……</p>';
      return `<button type="button" class="moment-note" data-action="draw-image" data-id="${esc(p.id)}">上次配圖沒有完成 · 點一下重試</button>`;
    }
    // Without a drawing engine set up there is nothing to retry; once it is the note turns into a button again.
    if (p.imageState === 'failed' && /金鑰/.test(p.imageNote || '') && !api.drawReady()) return `<p class="moment-note">${esc(p.imageNote)}，這張配圖沒有畫</p>`;
    if (p.imageState === 'failed') return `<button type="button" class="moment-note" data-action="draw-image" data-id="${esc(p.id)}">${esc(p.imageNote || '配圖沒畫出來')} · 點一下重畫</button>`;
    return `<button type="button" class="moment-note" data-action="draw-image" data-id="${esc(p.id)}">這條動態有配圖 · 點一下畫出來</button>`;
  }
  function post(p) {
    const liked = p.likes.includes('me');
    const social = p.likes.length || p.comments.length
      ? `<div class="moment-social">${p.likes.length ? `<p class="moment-likes">${icon('heart', true)}${esc(p.likes.map(nameOf).join('、'))}</p>` : ''}${p.comments.map(c => `<button type="button" class="moment-comment" data-action="${c.from === 'me' ? 'm-my-comment' : 'm-comment'}" data-id="${esc(p.id)}" data-comment="${esc(c.id)}" data-to="${esc(c.from)}"><b>${esc(nameOf(c.from))}</b>${c.to ? ` 回覆 <b>${esc(nameOf(c.to))}</b>` : ''}：${esc(c.text)}</button>`).join('')}</div>`
      : '';
    return `<article class="moment" data-id="${esc(p.id)}"><button type="button" class="moment-av" data-action="m-author" data-name="${esc(p.author)}" aria-label="只看 ${esc(nameOf(p.author))} 的動態">${face(p.author, 42)}</button>
      <div class="moment-body"><strong class="moment-name">${esc(nameOf(p.author))}</strong>${p.text ? `<p class="moment-text">${esc(p.text)}</p>` : ''}${picture(p)}
        <div class="moment-meta"><time>${ago(p.at)}${p.source === 'chat' ? ' · 聊天時發的' : ''}</time><span class="moment-tools">${btn('m-like', icon('heart', liked), 'text-button', `data-id="${esc(p.id)}" aria-pressed="${liked}" aria-label="${liked ? '取消點贊' : '點贊'}"`)}${btn('m-comment', icon('bubble'), 'text-button', `data-id="${esc(p.id)}" aria-label="評論"`)}${btn('m-post-menu', icon('more'), 'text-button', `data-id="${esc(p.id)}" aria-label="更多"`)}</span></div>
        ${social}</div></article>`;
  }

  /** The pictures of the posts that have come on the page. */
  async function pictures(where) {
    const ticket = epoch;
    for (const img of where.querySelectorAll('img[data-photo]')) {
      const id = img.dataset.photo, url = await listURL(id);
      if (ticket !== epoch || v.disposed) return;
      if (!img.isConnected) continue;
      if (!url) { img.closest('.moment-photo')?.replaceWith(Object.assign(ctx.doc.createElement('p'), {className: 'moment-note', textContent: '配圖已經從相簿刪掉了'})); continue; }
      if (img.getAttribute('src') !== url) {
        img.addEventListener('load', () => { if (img.offsetWidth && img.offsetHeight) sizes.set(id, `width:${img.offsetWidth}px;height:${img.offsetHeight}px`); }, {once: true});
        img.src = url;
      }
    }
  }
  // The story writes these up to a few hundred: only those near the screen are on the page, and only their pictures are read.
  const feed = rowWindow({win: ctx.win, id: p => p.id, row: p => post(p), filled: el => { pictures(el).catch(() => {}); }});

  async function render() {
    const ticket = ++epoch;
    // Posts of someone the user blocked (黑名單) stay out of sight while they are blocked.
    const [list, blocked] = await Promise.all([api.listMoments(), api.blockedNames ? api.blockedNames().catch(() => []) : []]);
    if (ticket !== epoch || v.disposed) return;
    const out = new Set(blocked), all = list.filter(p => !out.has(p.author));
    posts = author ? all.filter(p => p.author === author) : all;
    const busy = api.momentsBusy?.(), who = me();
    const tools = btn('m-refresh', icon('refresh'), 'round-button', `aria-label="重新整理：讓角色發新動態" ${busy ? 'disabled' : ''}`) + btn('m-new', icon('add'), 'round-button', 'aria-label="發動態"') + btn('m-options', icon('sliders'), 'round-button', 'aria-label="動態設定"');
    const scroll = v.root.scrollTop;
    v.draw(frame(`<div class="qzone-cover">${aura('theme')}<span class="qzone-title">好友動態</span><span class="qzone-tools">${tools}</span><span class="qzone-me">${who.avatar(58)}<strong>${esc(who.name)}</strong></span></div>`
      + (author ? `<div class="banner">${icon('person')}<span>只看 ${esc(nameOf(author))} 的動態</span>${btn('m-all', '看全部', 'chip-button')}</div>` : '')
      + (busy ? '<p class="moments-busy" role="status">朋友們正在刷動態……</p>' : '')
      + (posts.length ? `<div class="moments-feed">${feed.html(posts)}</div>`
        : empty(author ? `${nameOf(author)} 還沒有發過動態` : '還沒有動態', author ? '' : '點封面右上角的重新整理，角色們就會發動態；也可以自己先發一條。每次重新整理會呼叫一次酒館當前的模型。', 'image'))));
    const box = v.root.querySelector('.moments-feed');
    if (box) feed.mount(box, v.root); else feed.stop();
    v.root.scrollTop = scroll;
    // Seen only when it is on screen: the panel also redraws in the background when new posts arrive.
    if (visible()) { markSeen(ctx.win); ctx.momentsSeen?.(); }
  }

  function sheet(title, html, handlers) {
    const d = ctx.dialog(title, html);
    d.body.addEventListener('click', e => {
      const b = e.target.closest('[data-action]');
      if (!b || b.disabled || !handlers[b.dataset.action]) return;
      e.preventDefault(); b.disabled = true;
      ctx.win.Promise.resolve().then(() => handlers[b.dataset.action](b)).catch(error => ctx.notify(error.message, {error: true})).finally(() => { if (d.live) b.disabled = false; });
    });
    return d;
  }
  /** Runs a model request in the background; the panel shows it as busy and redraws when it ends. */
  function background(job, done) {
    if (visible()) render();
    job.then(result => { if (done) ctx.notify(done(result)); }).catch(error => ctx.notify(error.message, {error: true})).finally(() => { if (visible()) render(); });
  }
  const replyOn = () => api.getState().moments.replyToMe !== false;

  function newPost() {
    let chosen = '';
    const d = sheet('發動態', `${field('這一刻的想法', textArea('text', '', 'rows="4" maxlength="2000" placeholder="寫點什麼…"'))}
      <div data-moment-attach></div>
      <div class="actions">${btn('send-post', icon('send') + '發表', 'primary')}</div>`, {
      'pick-photo': async () => {
        const id = await pickReplacement(ctx, api, {title:'選擇動態配圖', device:false, over:true, selected:chosen});
        if (id) { chosen = id; showPhoto(); }
      },
      'remove-photo': () => { chosen = ''; showPhoto(); },
      'send-post': async () => {
        const text = d.body.querySelector('[data-field=text]').value.trim();
        if (!text && !chosen) throw Error('寫點什麼，或者選一張照片');
        const made = await api.postMoment({text, ...(chosen ? {photoId: chosen} : {})});
        d.close();
        if (replyOn() && api.momentsReact) background(api.momentsReact(made.id), () => '朋友們看到了你的動態');
        else render();
      }
    });
    function showPhoto() {
      const box = d.body.querySelector('[data-moment-attach]'), id = chosen;
      box.innerHTML = `${id ? '<div class="moment-photo"><img alt="已選的配圖"></div>' : ''}
        <div class="actions">${btn('pick-photo', icon('image') + (id ? '換一張' : '選擇配圖'), 'secondary small')}${id ? btn('remove-photo', '移除配圖', 'text-button small') : ''}</div>`;
      if (id) listURL(id).then(url => {
        if (url && d.live && id === chosen) box.querySelector('img').src = url;
      }).catch(() => {});
    }
    showPhoto();
  }
  function commentOn(id, to = '') {
    const reply = to && to !== 'me';
    const d = sheet(reply ? `回覆 ${to}` : '評論', `${field('評論', textArea('text', '', `rows="3" maxlength="500" placeholder="${reply ? '回覆 ' + esc(to) : '說點什麼…'}"`))}<div class="actions">${btn('send-comment', icon('send') + '傳送', 'primary')}</div>`, {
      'send-comment': async () => {
        const text = d.body.querySelector('[data-field=text]').value.trim();
        if (!text) throw Error('寫點什麼再傳送');
        const {comment} = await api.commentMoment(id, {text, ...(reply ? {to} : {})});
        d.close();
        if (replyOn() && api.momentsReply) background(api.momentsReply(id, comment.id));
        else render();
      }
    });
    d.body.querySelector('textarea')?.focus();
  }
  function options() {
    const m = api.getState().moments;
    const d = sheet('動態設定', `<div class="group">${toggle('auto', '角色自己發動態', m.auto, '開啟後，每隔幾條正文回覆，角色們會自己發一次動態（會呼叫一次酒館當前的模型，花費和一次聊天回覆差不多）。')}
        ${field('每幾條正文回覆發一次', input('every', m.every, 'number', 'min="1" max="100" step="1"'))}
        ${field('每天最多自動發幾次', input('dailyMax', m.dailyMax, 'number', 'min="1" max="30" step="1"'))}
        ${toggle('images', '動態配圖', m.images, '有畫面感的動態會用繪圖 App 裡選的引擎畫一張配圖。只自動畫不花錢的（NovelAI 免費檔內、ComfyUI）；會扣 Anlas 或 GPT 要花錢的圖，要你點一下確認。引擎沒配好時只顯示文字。')}
        ${toggle('replyToMe', '角色回覆我', m.replyToMe, '你發動態或評論後，角色會點贊、評論和回覆（每次呼叫一次模型）。')}</div>
      <div class="actions">${btn('edit-prompt', icon('edit') + '編輯聊天預設', 'secondary')}${help('動態怎麼寫，在預設 App 的聊天預設裡：勾了「朋友圈」的規則就用在這裡。')}</div>
      <div class="actions">${btn('clear-moments', icon('trash') + '清空動態', 'danger')}</div>`, {
      'edit-prompt': () => { d.close(); ctx.open('presets'); ctx.showPresetKind?.('chat'); },
      'clear-moments': async () => { if (!await ctx.confirm('清空所有動態？', '所有動態、點贊和評論都會刪除，配圖還留在相簿裡。')) return; d.close(); await api.clearMoments(); await render(); ctx.notify('動態已清空'); }
    });
    d.body.addEventListener('change', e => {
      const el = e.target.closest('[data-field]');
      if (!el) return;
      try { api.saveMoments({[el.dataset.field]: el.type === 'checkbox' ? el.checked : Number(el.value)}); }
      catch (error) { ctx.notify(error.message, {error: true}); }
    });
  }

  /** Handles a click inside the panel; false when it is not the panel's. */
  async function click(el) {
    const id = el.dataset.id, target = posts.find(p => p.id === id);
    switch (el.dataset.action) {
      case 'm-refresh': background(api.momentsRefresh(), made => `${[...new Set(made.map(p => p.author))].join('、')} 發了新動態`); return true;
      case 'm-new': await newPost(); return true;
      case 'm-options': options(); return true;
      case 'm-all': author = ''; await render(); return true;
      case 'm-author': author = el.dataset.name; await render(); return true;
      case 'm-like': if (target) { await api.likeMoment(id, !target.likes.includes('me')); await render(); } return true;
      case 'm-comment': commentOn(id, el.dataset.to || ''); return true;
      case 'm-my-comment': if (await ctx.confirm('刪除這條評論？')) { await api.deleteMomentComment(id, el.dataset.comment); await render(); } return true;
      case 'm-post-menu': if (await ctx.confirm('刪除這條動態？', '點贊和評論會一起刪除，配圖還留在相簿裡。')) { await api.deleteMoment(id); await render(); } return true;
      case 'view-photo': {
        const img = el.querySelector('img');
        if (img?.src && target) await viewPhoto(target, img);
        return true;
      }
      case 'draw-image': {
        const paid = /Anlas|花錢/.test(target?.imageNote || ''), ask = api.paidPrompt();
        if (!paid || await ctx.confirm(ask.title, ask.text)) background(api.momentsDrawImage(id, paid));
        return true;
      }
    }
    return false;
  }
  /**
   * A post's picture, full size: the pictures drawn for it are swiped through (the one left on shows in 朋友圈), and a
   * drawn one can be drawn again, with its tags changed the way the story's pictures are (看中文, 想怎麼改).
   */
  async function viewPhoto(post, img) {
    const versions = [];
    for (const photoId of [...new Set([...(post.imageVersions || []), post.photoId].filter(Boolean))]) {
      const photo = await api.getPhoto(photoId);
      if (photo) versions.push({photoId, photo, src: await urlFor(photoId)});
    }
    if (v.disposed || !versions.length) return;
    const name = `動態 · ${nameOf(post.author)}`, drawn = !!post.imageTags && post.author !== 'me';
    const current = async () => { const now = await api.getMoment(post.id); if (!now) throw Error('這條動態已經不在了'); return now; };
    const redraw = async tags => {
      const paid = api.drawQuote?.().free === false, ask = api.paidPrompt?.();
      if (paid && ask && !await ctx.confirm(ask.title, ask.text)) return false;
      background(api.momentsDrawImage(post.id, paid, tags));
    };
    const rewrite = async () => {
      const now = await current();
      const tags = await editTags({doc: ctx.doc, text: now.imageTags || '', ask: (text, mode, wish) => api.tagText ? api.tagText(text, mode, wish) : Promise.reject(Error('看中文和改要在酒館裡用')),
        about: '這張配圖用的英文 tag。改了以後重畫也用它；之前畫的幾版還在，可以左右滑著比。'});
      if (!tags?.trim()) return false;
      return redraw(tags.trim());
    };
    const inDraw = async i => {
      const now = await current(), names = [...api.getState().routes.map(r => r.name), api.userName?.() || me().name];
      const tags = photoTags({text: now.text, tags: now.imageTags, owner: now.author, names});
      ctx.openDraw({...pictureInputs(api.getState(), photoPicture(api.getState(), {text: now.text, tags: now.imageTags, owner: now.author, names})), tag: tags, seed: Number(versions[i].photo.info?.find(row => row[0] === '種子')?.[1])});
    };
    let viewer;
    const safe = fn => async i => { viewer?.close(); try { return await fn(i); } catch (error) { ctx.notify(error.message, {error: true}); return false; } };
    const heart = await viewerHeart(api, i => versions[i].photoId, ctx.notify);
    if (v.disposed) return;
    viewer = openImageViewer({doc: ctx.doc, from: img, caption: post.text || '',
      gallery: {items: versions.map(x => ({src: x.src, alt: post.text || '', info: x.photo.info})), index: Math.max(0, versions.findIndex(x => x.photoId === post.photoId)),
        onIndex: i => api.momentsPickImage(post.id, versions[i].photoId).then(() => render(), error => ctx.notify(error.message))},
      actions: [heart, downloadAction(ctx.doc, i => ({source: versions[i].photo.blob, name}), ctx.notify), shareAction(ctx.doc, i => ({source: versions[i].photo.blob, name}), ctx.notify),
        ...(drawn ? [
          {label: '重畫', run: safe(() => redraw())},
          {label: '改提示詞再畫', run: safe(rewrite)},
          ...(ctx.openDraw ? [{label: '在繪圖中開啟', run: safe(inDraw)}] : []),
          {label: '刪除這版', danger: true, run: safe(async i => { if (!await ctx.confirm('刪除這版配圖？', versions.length > 1 ? '這條動態換成別的一版。' : '這條動態就沒有配圖了，之後可以再畫。')) return false; await api.deletePhoto(versions[i].photoId); await render(); })}
        ] : []),replacePicture(ctx,api,()=>viewer.close(),async photoId=>{await api.momentsPickImage(post.id,photoId,true);await render();})].filter(Boolean)});
  }
  return {
    render, click,
    /** Shows one person's posts (their profile's 「TA 的動態」), or everyone's. */
    only(name = '') { author = name; },
    dispose() { epoch++; feed.stop(); for (const url of new Set([...urls.values(), ...shown.values()])) if (url) ctx.win.URL.revokeObjectURL(url); urls.clear(); shown.clear(); }
  };
}
