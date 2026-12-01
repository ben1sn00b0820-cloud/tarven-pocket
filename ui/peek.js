import {worldText} from '../core/world.js';
// 查手機: pick a contact and look into their phone — their chats with other people, searches, notes and album, made up
// by the model (host-apps.js) from who they are and what has happened. One snapshot per contact; looking again replaces it.
import {replacePicture} from './replace-picture.js';
import {editTags} from '../host-ask.js';
import {downloadAction} from '../download.js';
// 查手機: pick a contact and pick up their phone — a phone of their own (ui/peek-phone.js) with a lock screen, a home
// screen and their chats with other people, album, notes, searches and shopping cart, made up by the model (host-apps.js)
// from who they are and what they know. One snapshot per contact; looking again replaces it.
import {objectURLs} from './object-urls.js';
import {createView, esc, btn, heading, avatar, empty, help} from './common.js';
import {icon} from './icons.js';
import {openImageViewer} from '../image-viewer.js';
import {peekPhone} from './peek-phone.js';

function ago(at) {
  const s = (Date.now() - at) / 1000;
  if (s < 3600) return s < 60 ? '剛剛' : `${Math.floor(s / 60)} 分鐘前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  const d = new Date(at);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function peekApp(ctx) {
  const {api} = ctx, v = createView(ctx, 'peek');
  let who = '', epoch = 0, device = null, pickUp = false;
  const busy = () => api.peekBusy?.();
  const face = (name, size) => avatar(name, ctx.engineOf(name), size);

  async function renderList(ticket) {
    const [contacts, peeks] = await Promise.all([api.chatContacts?.() || [], api.listPeeks()]);
    if (v.disposed || ticket !== epoch) return;
    const seen = new Map(peeks.map(p => [p.name, p]));
    v.draw(heading(worldText('觀心鏡'), help('拿起 TA 的手機：鎖屏、桌面，能點開 TA 和別人的聊天、相簿、備忘錄、瀏覽器裡的搜尋記錄和購物車。內容由模型按人設、世界書和 TA 知道的劇情編出來：TA 不在場的事、你心裡想的，都不會出現在 TA 的手機裡。看一次呼叫一次模型。'), 'Peek')
      + worldText`<p class="hint">選一個人，偷看 TA 的傳音玉符。</p>`
      + (contacts.length ? `<div class="peek-people">${contacts.map(c => `<button type="button" class="peek-person" data-action="peek-open" data-name="${esc(c.name)}">${face(c.name, 52)}<b>${esc(c.name)}</b><small>${seen.has(c.name) ? '看過 · ' + ago(seen.get(c.name).at) : '還沒看過'}</small></button>`).join('')}</div>`
        : empty('還沒有聯絡人', '先在角色 App 裡新增角色，或者在聊天裡新增聯絡人。', 'person')));
  }
  async function renderPerson(ticket) {
    const s = await api.getPeek(who);
    if (v.disposed || ticket !== epoch) return;
    const working = busy();
    if (device) { device.update(s); if (!s) { device.close(); } }
    const counts = s ? [['聊天', s.chats.length], ['照片', s.photos.length], ['備忘錄', s.notes.length], ['搜尋', s.searches.length], ['購物車', s.cart?.length || 0]].filter(([, n]) => n) : [];
    v.draw(heading(worldText`${who} 的傳音玉符`, s ? btn('peek-look', icon('refresh'), 'round-button', `aria-label="再看一次" ${working ? 'disabled' : ''}`) : '', s ? `Peek · ${ago(s.at)}` : 'Peek')
      + `<div class="peek-lock">${face(who, 72)}
        <p>${s ? worldText`${esc(who)} 的傳音玉符，上次看到：${counts.map(([k, n]) => `${k} ${n}`).join(' · ')}` : worldText`${esc(who)} 的傳音玉符就放在桌上……`}</p>
        ${working ? '<p class="moments-busy" role="status">正在偷看……</p>' : ''}
        ${s ? btn('peek-pick', icon('eye') + '拿起來', 'primary', working ? 'disabled' : '') : btn('peek-look', working ? '正在偷看……' : icon('eye') + '拿起來看看', 'primary', working ? 'disabled' : '')}</div>`
      + (s ? `<div class="actions">${btn('peek-forget', icon('trash') + '忘掉看到的', 'text-button')}</div>` : ''));
    if (s && pickUp && !working) { pickUp = false; pick(s); }
  }
  const urls = objectURLs(ctx.win);
  const urlFor = id => urls.load(id, async () => (await api.getPhoto(id))?.blob);
  async function render() {
    const ticket = ++epoch;
    await (who ? renderPerson(ticket) : renderList(ticket));
  }
  /** Draws album photos (index 'wallpaper': the wallpaper) one after another (the drawing queue spaces them); asks
   *  first when one would cost Anlas. */
  async function draw(indexes, options = {}, owner = who) {
    for (const index of indexes) {
      if(v.disposed || who!==owner)return;
      try { await api.peekDraw(owner, index, false, options); }
      catch (error) {
        if (error.code !== 'PAID' && !/扣 Anlas|花錢/.test(error.message)) { ctx.notify(error.message, {error: true}); continue; }
        const ask = api.paidPrompt();
        if (await ctx.confirm(ask.title, ask.text) && !v.disposed && who===owner) await api.peekDraw(owner, index, true, options).catch(e => ctx.notify(e.message, {error: true}));
        else break;
      }
    }
    await render();
  }
  async function viewPhoto(img, key) {
    const name=who,current=()=>api.getPeek(name).then(s=>({snap:s,picture:key==='wallpaper'?s?.wallpaper:s?.photos?.[key]}));
    const {snap,picture}=await current();if(!picture || v.disposed)return;
    const ids=[...new Set([...(picture.imageVersions||[]),picture.photoId].filter(Boolean))],versions=[];
    for(const id of ids){const photo=await api.getPhoto(id);if(photo?.blob)versions.push({id,photo,src:await urlFor(id)});}
    if(!versions.length || v.disposed || who!==name || !img.isConnected)return;
    const expected={id:snap.id,at:snap.at,text:picture.text,tags:picture.tags};
    let viewer;
    const redraw=async edit=>{
      const now=await current();if(v.disposed || who!==name || now.snap?.at!==snap.at || now.picture?.text!==picture.text || now.picture?.tags!==picture.tags)throw Error('手機內容已變化，請重新開啟圖片');
      let prompt;
      if(edit){prompt=await editTags({doc:ctx.doc,text:now.picture.tags,ask:(text,mode,wish)=>api.tagText?api.tagText(text,mode,wish):Promise.reject(Error('請在酒館中使用')),about:'改這張照片的提示詞再畫，之前的版本保留。'});if(!prompt?.trim())return false;}
      const fresh=await current();if(v.disposed || who!==name || fresh.snap?.at!==snap.at || fresh.picture?.tags!==picture.tags || fresh.picture?.photoId!==now.picture.photoId)throw Error('手機內容已變化，請重新開啟圖片');
      viewer?.close();await draw([key],{prompt,expected},name);return true;
    };
    const safe=fn=>async()=>{try{return await fn();}catch(error){ctx.notify(error.message,{error:true});return false;}};
    let picking=Promise.resolve();
    viewer=openImageViewer({doc:ctx.doc,from:img,caption:picture.text,
      gallery:{items:versions.map(x=>({src:x.src,alt:picture.text,info:x.photo.info})),index:Math.max(0,versions.findIndex(x=>x.id===picture.photoId)),
        onIndex:i=>{picking=picking.then(()=>api.peekDraw(name,key,false,{version:versions[i].id,expected})).catch(error=>ctx.notify(error.message,{error:true}));}},
      actions:[downloadAction(ctx.doc,i=>({source:versions[i].photo.blob,name:versions[i].photo.name}),ctx.notify),...(picture.tags && api.peekDraw?[{label:'重畫',run:safe(async()=>{await picking;return redraw(false);})},{label:'改提示詞再畫',run:safe(async()=>{await picking;return redraw(true);})}]:[]),replacePicture(ctx,api,()=>viewer.close(),async replacement=>{await picking;await api.peekDraw(name,key,false,{replacement,expected});await render();})]});
  }
  /** Picks up the phone: the owner's own phone over the whole screen. */
  function pick(s) {
    device?.close();
    const host = ctx.doc.querySelector('.screen') || v.root;
    // 查手機 × 聊天 (0.9.35): once the phone was unlocked, its owner may notice (told in the next private chat with them).
    const seen = new Set(), name = who;
    let unlocked = false;
    device = peekPhone(ctx, {host, snap: s, canDraw: () => api.drawReady(), draw, photo: urlFor,
      view: (img,key)=>viewPhoto(img,key).catch(error=>ctx.notify(error.message,{error:true})),
      play: song => { ctx.notify(`正在找「${song.title}」……`); api.musicPlay?.({...song, from: 'share'}).catch(error => ctx.notify(error.message, {error: true})); },
      see: part => { if (part === 'home') unlocked = true; else { unlocked = true; seen.add(part); } },
      close: () => { device = null; if (unlocked) { try { api.markPeeked?.(name, [...seen].slice(0, 6).join('、')); } catch { /* not worth a word */ } } if (!v.disposed) render().catch(() => {}); }});
  }
  function look(keep = false) {
    const job = api.peekLook(who, keep), name = who;
    pickUp = true;
    render();
    job.then(() => ctx.notify(`拿到了 ${name} 的手機`)).catch(error => { pickUp = false; ctx.notify(error.message, {error: true}); }).finally(() => render());
  }
  v.back = () => {
    if (device) return device.back();
    if (!who) return false;
    who = ''; pickUp = false; render(); return true;
  };
  v.refresh = () => render();
  const dispose = v.dispose;
  v.dispose = () => { dispose.call(v); device?.close(); device = null; urls.dispose(); };
  v.on('click', '[data-action]', async el => {
    switch (el.dataset.action) {
      case 'peek-open': {
        who = el.dataset.name; await render(); v.root.scrollTop = 0;
        const s = await api.getPeek(who);
        if (s && !busy()) pick(s);
        break;
      }
      case 'peek-pick': { const s = await api.getPeek(who); if (s) pick(s); break; }
      case 'peek-look': {
        if (!await api.getPeek(who)) { look(); break; }
        const d = ctx.dialog('再看一次', `<p class="hint">都會呼叫一次模型。</p><div class="pick-list">
          <button class="list-row" data-look="keep">${icon('add')}<span><strong>接著上次看</strong><small>上次看到的都留著，只加上這段時間新多出來的聊天、搜尋、照片，購物車換成現在的樣子</small></span></button>
          <button class="list-row" data-look="new">${icon('refresh')}<span><strong>重新編一份</strong><small>現在看到的會被換掉</small></span></button></div>`);
        d.body.addEventListener('click', e => {
          const b = e.target.closest('[data-look]');
          if (!b) return;
          d.close();
          look(b.dataset.look === 'keep');
        });
        break;
      }
      case 'peek-forget': if (await ctx.confirm('忘掉看到的？', `${who} 手機裡的這些內容會刪掉。`)) { await api.deletePeek(who); await render(); } break;
    }
  });
  render().catch(error => ctx.notify(error.message));
  return v;
}
