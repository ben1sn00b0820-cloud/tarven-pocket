// The menus: title, the list of worlds, a new world, settings, textures from the player's own game, pause, death,
// loading. Plain DOM over the game; buttons are reachable with keys and pads (arrow / d-pad moves, Enter / A presses).
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);
const SPLASHES = ['也能在小手機裡玩！', '方塊！', '一格一格來', '別在晚上挖到岩漿', '先擼一棵樹', '天亮了嗎？', '手機橫過來玩', '手柄也行！', '種點小麥吧', '鑽石在深處'];

export class Screens {
  constructor(root, api) { this.root = root; this.api = api; this.current = null; this.focus = 0; }
  show(html, cls = 'dirt', on = {}) {
    this.root.innerHTML = `<div class="screen ${cls}">${html}</div>`;
    this.current = this.root.firstElementChild; this.handlers = on; this.focus = 0;
    this.current.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) { this.api.sound('click'); on[b.dataset.a]?.(b, e); } });
    this.current.addEventListener('input', e => on.input?.(e.target, e));
    this.markFocus();
  }
  hide() { this.root.innerHTML = ''; this.current = null; }
  get open() { return !!this.current; }
  buttons() { return this.current ? [...this.current.querySelectorAll('[data-a]:not([disabled]), input[type=range]')] : []; }
  markFocus() { const b = this.buttons(); b.forEach((x, i) => x.classList.toggle('focus', i === this.focus && this.api.padMode())); }
  /** Keys and pads: up / down / left / right / ok / back. */
  nav(dir) {
    const b = this.buttons();
    if (!b.length) return;
    if (dir === 'ok') { const x = b[this.focus]; if (x?.dataset.a) x.click(); return; }
    if (dir === 'back') { this.handlers.back?.(); return; }
    const x = b[this.focus];
    if (x?.type === 'range' && (dir === 'left' || dir === 'right')) { x.value = Number(x.value) + (dir === 'right' ? 1 : -1) * Number(x.step || 1); x.dispatchEvent(new Event('input', {bubbles: true})); return; }
    this.focus = (this.focus + (dir === 'down' || dir === 'right' ? 1 : -1) + b.length) % b.length;
    this.markFocus();
    b[this.focus].scrollIntoView?.({block: 'nearest'});
  }

  title() {
    const splash = SPLASHES[Math.floor(Math.random() * SPLASHES.length)];
    this.show(`<div class="title">方塊世界</div><div class="sub">${esc(splash)}</div>
      <button class="btn" data-a="worlds">單人遊戲</button>
      <div class="btns"><button class="btn half" data-a="settings">設定</button><button class="btn half" data-a="pack">材質</button></div>
      ${this.api.inTavern() ? '<button class="btn" data-a="leave">離開遊戲</button>' : ''}
      <p class="note">${esc(this.api.packLabel() ? `材質：${this.api.packLabel()}（只在這臺裝置上）` : '材質：方塊世界自己畫的')}</p>`, 'dirt', {
      worlds: () => this.worlds(), settings: () => this.settings(() => this.title()), pack: () => this.pack(() => this.title()), leave: () => this.api.leave(),
      back: () => this.api.inTavern() && this.api.leave(),
    });
  }
  async worlds() {
    const list = await this.api.listWorlds();
    let sel = list[0]?.id || null;
    const draw = () => this.show(`<h2>選擇世界</h2>
      <div class="list">${list.length ? list.map(w => `<div class="it${w.id === sel ? ' on' : ''}" data-a="pick" data-id="${esc(w.id)}"><div><b>${esc(w.name)}</b><small>${w.mode === 'creative' ? '創造模式' : '生存模式'} · 第 ${Math.floor((w.time || 0) / 24000) + 1} 天 · ${new Date(w.played || w.created).toLocaleString()}</small></div></div>`).join('') : '<div class="it"><small>還沒有世界，新建一個吧。</small></div>'}</div>
      <div class="btns"><button class="btn half" data-a="play"${sel ? '' : ' disabled'}>進入</button><button class="btn half" data-a="create">新建世界</button></div>
      <div class="btns"><button class="btn half" data-a="del"${sel ? '' : ' disabled'}>刪除</button><button class="btn half" data-a="back">返回</button></div>`, 'dirt', {
      pick: b => { if (sel === b.dataset.id) { this.api.play(list.find(w => w.id === sel)); return; } sel = b.dataset.id; draw(); },
      play: () => this.api.play(list.find(w => w.id === sel)),
      create: () => this.create(),
      del: () => this.confirm(`刪除「${list.find(w => w.id === sel)?.name}」？`, '刪掉以後找不回來。', async () => { await this.api.deleteWorld(sel); this.worlds(); }, () => draw()),
      back: () => this.title(),
    });
    draw();
  }
  create() {
    let mode = 'survival', difficulty = 'normal';
    const DIFF = [['peaceful', '和平'], ['easy', '簡單'], ['normal', '普通'], ['hard', '困難']];
    const draw = () => this.show(`<h2>新建世界</h2><div class="form">
      <label>世界名字<input type="text" class="wname" maxlength="32" value="新的世界"></label>
      <label>種子（不填就隨機）<input type="text" class="wseed" maxlength="40" placeholder=""></label>
      <div class="seg"><button class="btn${mode === 'survival' ? ' sel' : ''}" data-a="mode" data-m="survival">生存</button><button class="btn${mode === 'creative' ? ' sel' : ''}" data-a="mode" data-m="creative">創造</button></div>
      <p class="note">${mode === 'survival' ? '收集材料、合成工具，會餓也會受傷。' : '所有方塊隨便拿，可以飛，不會受傷。'}</p>
      <div class="seg">${DIFF.map(([k, zh]) => `<button class="btn${difficulty === k ? ' sel' : ''}" data-a="diff" data-d="${k}">${zh}</button>`).join('')}</div>
      <p class="note">${{peaceful: '沒有怪物，不會餓，血會自己回來。', easy: '怪物傷害小一些，餓也只會餓到剩半血。', normal: '和原版的普通一樣。', hard: '怪物傷害更高，會被餓死。'}[difficulty]}</p>
      </div><div class="btns"><button class="btn half" data-a="go">建立</button><button class="btn half" data-a="back">取消</button></div>`, 'dirt', {
      mode: b => { const name = this.current.querySelector('.wname').value, seed = this.current.querySelector('.wseed').value; mode = b.dataset.m; draw(); this.current.querySelector('.wname').value = name; this.current.querySelector('.wseed').value = seed; },
      diff: b => { const name = this.current.querySelector('.wname').value, seed = this.current.querySelector('.wseed').value; difficulty = b.dataset.d; draw(); this.current.querySelector('.wname').value = name; this.current.querySelector('.wseed').value = seed; },
      go: () => this.api.createWorld({name: this.current.querySelector('.wname').value.trim() || '新的世界', seed: this.current.querySelector('.wseed').value.trim(), mode, difficulty}),
      back: () => this.worlds(),
    });
    draw();
    this.current.querySelectorAll('input').forEach(i => i.addEventListener('keydown', e => e.stopPropagation()));
  }
  confirm(title, text, yes, no) {
    this.show(`<h2>${esc(title)}</h2><p class="note">${esc(text)}</p><div class="btns"><button class="btn half" data-a="yes">確定</button><button class="btn half" data-a="no">取消</button></div>`, 'dirt', {yes, no, back: no});
  }
  settings(back, inGame = false) {
    const s = this.api.settings();
    const slider = (key, label, min, max, step, fmt) => `<label class="slider"><span>${label}：<b data-v="${key}">${fmt(s[key])}</b></span><input type="range" data-k="${key}" min="${min}" max="${max}" step="${step}" value="${s[key]}"></label>`;
    const toggle = (key, label) => `<button class="btn" data-a="toggle" data-k="${key}">${label}：${s[key] ? '開' : '關'}</button>`;
    // choices that go round when pressed: 光影 and how far the distant view reaches
    const CHOICES = {shaders: [['off', '關'], ['low', '低'], ['mid', '中'], ['high', '高']], lod: [[0, '關'], [24, '24 區塊'], [48, '48 區塊'], [96, '96 區塊'], [160, '160 區塊']]};
    const named = (k, v) => (CHOICES[k].find(o => o[0] === v) || CHOICES[k][0])[1];
    const cycle = (key, label) => `<button class="btn" data-a="cycle" data-k="${key}">${label}：${named(key, s[key])}</button>`;
    const fmts = {dist: v => `${v} 區塊`, fov: v => `${v}°`, sens: v => `${Math.round(v * 100)}%`, gamma: v => v <= 0 ? '昏暗' : v >= 1 ? '明亮' : `${Math.round(v * 100)}%`, volume: v => `${Math.round(v * 100)}%`, scale: v => `${Math.round(v * 100)}%`};
    this.show(`<h2>設定</h2><div class="grid2">
      ${slider('dist', '視野距離', 2, 16, 1, fmts.dist)}${slider('fov', '視角', 50, 110, 1, fmts.fov)}
      ${slider('sens', '靈敏度', 0.2, 3, 0.05, fmts.sens)}${slider('gamma', '亮度', 0, 1, 0.05, fmts.gamma)}
      ${slider('volume', '音量', 0, 1, 0.05, fmts.volume)}${slider('scale', '畫面清晰度', 0.4, 1, 0.05, fmts.scale)}
      ${cycle('shaders', '光影')}${cycle('lod', '遠景')}
      ${toggle('wave', '草木搖動')}${toggle('clouds', '雲')}${toggle('bob', '走路晃動')}${toggle('autoJump', '觸屏自動跳')}
      </div><p class="note">光影：低是光照、水面、天空和一層柔和的雲（夜裡有星雲，雪地的夜裡有極光），礦石在暗處發光，草會給人讓開；中再加陽光的影子、有厚度的雲（積雲、成片的層積雲，雷雨天長成高高的積雨雲，高處還有捲雲、卷積雲和帶日暈的卷層雲）和雲影、泛光、方塊的凹凸、角落的陰影、空氣裡看得見的光柱（有些早晨起霧時最明顯）和柔和的鏡頭眩光，水能看到底下、越深越藍、水底有晃動的光紋，在水下抬頭能看到水面外的天和太陽、有從水面照下來的光；高的影子更柔和、雲更細，水面倒映岸上的東西。遠景：視野外的地形用大一點的方塊畫出來，能看到很遠的山。光影開著時卡了會自動降一點清晰度。手機上視野距離和畫面清晰度調低會更流暢。</p><button class="btn" data-a="back">完成</button>`, inGame ? 'dim' : 'dirt', {
      cycle: b => { const k = b.dataset.k, opts = CHOICES[k], i = opts.findIndex(o => o[0] === this.api.settings()[k]), next = opts[(i + 1) % opts.length]; this.api.setSetting(k, next[0]); b.textContent = b.textContent.replace(/：.*/, `：${next[1]}`); },
      toggle: b => { const k = b.dataset.k; this.api.setSetting(k, !this.api.settings()[k]); b.textContent = b.textContent.replace(/：.*/, `：${this.api.settings()[k] ? '開' : '關'}`); },
      input: el => { if (!el.dataset.k) return; const k = el.dataset.k, v = Number(el.value); this.api.setSetting(k, v); this.current.querySelector(`[data-v="${k}"]`).textContent = fmts[k](v); },
      back: () => back(),
    });
  }
  pack(back, inGame = false) {
    const label = this.api.packLabel();
    this.show(`<h2>材質</h2>
      <p class="note">現在用的：${esc(label || '方塊世界自己畫的材質')}</p>
      ${label && this.api.packStale?.() ? '<p class="note" style="color:#ffd76a">這份是以前的版本匯入的，只存了當時用到的貼圖：後來加的方塊和物品、箱子、床這些還是自帶的畫法。重新選一次同一個 jar（或資源包）就都換上了。</p>' : ''}
      <p class="note">有正版《我的世界》Java 版的話，可以用它自己的材質：選遊戲資料夾裡 <b>versions/版本號/版本號.jar</b>（比如 .minecraft/versions/26.3/26.3.jar），或者一個資源包 .zip。只讀取用得到的貼圖，存在這臺裝置的瀏覽器裡，不會上傳，也不會分享給別人；別的裝置要用得在那臺裝置上再選一次。</p>
      <div class="btns"><button class="btn half" data-a="pick">選擇檔案…</button>${label ? '<button class="btn half" data-a="remove">換回自己的</button>' : ''}</div>
      <div class="bar" hidden><i></i></div><p class="note msg"></p>
      <button class="btn" data-a="back">完成</button>
      <p class="note" style="opacity:.7">Minecraft 是 Mojang Studios 的商標。方塊世界不是官方作品，和 Mojang、微軟沒有關係；它自帶的材質都是自己畫的。</p>`, inGame ? 'dim' : 'dirt', {
      pick: () => {
        const f = document.createElement('input'); f.type = 'file'; f.accept = '.jar,.zip,application/java-archive,application/zip';
        f.onchange = async () => {
          const file = f.files?.[0]; if (!file) return;
          const bar = this.current.querySelector('.bar'), msg = this.current.querySelector('.msg');
          bar.hidden = false; msg.textContent = '讀取中…';
          try {
            const label2 = await this.api.importPack(file, (d, t) => { bar.firstElementChild.style.width = `${Math.round(d / t * 100)}%`; });
            msg.textContent = `好了：${label2}`;
            setTimeout(() => this.pack(back, inGame), 900);
          } catch (e) { msg.textContent = `沒讀成：${e.message || e}`; bar.hidden = true; }
        };
        f.click();
      },
      remove: async () => { await this.api.removePack(); this.pack(back, inGame); },
      back: () => back(),
    });
  }
  pause() {
    this.show(`<h2>遊戲選單</h2>
      <button class="btn" data-a="resume">回到遊戲</button>
      <div class="btns"><button class="btn half" data-a="settings">設定</button><button class="btn half" data-a="pack">材質</button></div>
      <div class="btns"><button class="btn half" data-a="pregen">預生成地形</button><button class="btn half" data-a="diff">難度：${{peaceful: '和平', easy: '簡單', normal: '普通', hard: '困難'}[this.api.difficulty()] || '普通'}</button></div>
      <div class="btns">${this.api.canFull() ? `<button class="btn half" data-a="full">${this.api.isFull() ? '退出全屏' : '全屏'}</button>` : ''}<button class="btn half" data-a="mode">${this.api.mode() === 'creative' ? '換成生存模式' : '換成創造模式'}</button></div>
      <button class="btn" data-a="quit">儲存並回到標題</button>
      ${this.api.inTavern() ? '<button class="btn" data-a="leave">儲存並離開遊戲</button>' : ''}`, 'dim', {
      resume: () => this.api.resume(), settings: () => this.settings(() => this.pause(), true), pregen: () => this.pregen(() => this.pause()), pack: () => this.pack(() => this.pause(), true),
      mode: () => { this.api.toggleMode(); this.pause(); }, diff: () => { this.api.cycleDifficulty(); this.pause(); }, quit: () => this.api.quit(), leave: () => this.api.leave(), back: () => this.api.resume(),
      full: async () => { await this.api.fullscreen(); this.pause(); },
    });
  }
  /** Making the land ahead of time (like Chunky): a radius, how far it has got, stopping. */
  pregen(back) {
    const sizes = [8, 16, 32];
    this.show(`<h2>預生成地形</h2>
      <p class="note">先把你周圍的地形生成好、壓縮存起來（只存在這臺裝置的瀏覽器裡），之後走過去直接讀取，不用現場生成，手機上走得更順。半徑越大越久、越佔地方：每個區塊大約 16 KB，32 區塊的半徑要五十多 MB。可以一邊玩一邊生成，離開遊戲就停。</p>
      <div class="btns">${sizes.map(r => `<button class="btn third" data-a="go" data-r="${r}">${r} 區塊</button>`).join('')}</div>
      <div class="bar" hidden><i></i></div><p class="note msg"></p>
      <div class="btns"><button class="btn half" data-a="stop">停止</button><button class="btn half" data-a="back">返回</button></div>`, 'dim', {
      go: b => { this.api.pregen(Number(b.dataset.r)); this.current.querySelector('.bar').hidden = false; this.current.querySelector('.msg').textContent = '開始生成…'; },
      stop: () => this.api.pregenStop(),
      back: () => { this.api.onPregen(null); back(); },
    });
    this.api.onPregen(m => {
      const bar = this.current?.querySelector('.bar'), msg = this.current?.querySelector('.msg');
      if (!bar || !msg) return;
      bar.hidden = false; bar.firstElementChild.style.width = `${m.total ? Math.round(m.done / m.total * 100) : 100}%`;
      msg.textContent = m.finished ? `好了：周圍 ${m.total} 個區塊都生成好了` : m.stopped ? `停下了：${m.done} / ${m.total}` : !m.total ? '周圍都已經生成過了' : `生成中：${m.done} / ${m.total}`;
    });
  }
  dead(reason) {
    this.show(`<div class="title">你死了！</div><p class="note">${esc(reason)}</p><button class="btn" data-a="respawn">重生</button><button class="btn" data-a="quit">回到標題</button>`, 'dead', {respawn: () => this.api.respawn(), quit: () => this.api.quit()});
  }
  loading(text, part = 0) {
    if (!this.current?.classList.contains('loading')) this.show(`<h2 class="lt"></h2><div class="bar"><i></i></div>`, 'dirt loading');
    this.current.querySelector('.lt').textContent = text;
    this.current.querySelector('.bar i').style.width = `${Math.round(part * 100)}%`;
  }
}
