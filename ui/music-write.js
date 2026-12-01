// 寫歌 in 音樂 App: the songs written (a tab of the app), a form for the text model (or nothing, to write the words oneself), and a song's
// page: its words and style, a service to sing it, the versions made, and all of it to take to Suno's site by hand.
import {esc, btn, field, input, textArea, select, toggle, heading, groupTitle, empty, help, copyText} from './common.js';
import {describeSongWorkflow} from '../core/song-comfy.js';
import {icon} from './icons.js';
import {swipeRow, mountSwipeList} from './swipe-list.js';
import {SONG_LANGUAGES, SONG_GENRES, SONG_WORDINGS, SONG_VOICES, SONG_LENGTHS, SONG_LIMITS, SONG_SECONDS, songLength, normalizeSongForm} from '../core/song.js';

const AUDIO_FILES = 'audio/*,.mp3,.m4a,.flac,.wav,.ogg,.opus,.aac';
const SUNO = 'https://suno.com/create';
const CHOICES = {language: SONG_LANGUAGES, genre: SONG_GENRES, wording: SONG_WORDINGS, voice: SONG_VOICES};
/** Language is one choice; the others can be several. */
const parts = value => String(value ?? '').split(/[、,，]/).map(s => s.trim()).filter(Boolean);
const clock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function writePanel(ctx, {v, go}) {
  const {api} = ctx;
  let drafts = [], form = null, draft = null, options = [], songs = [], swipe = null, working = '', engine = '', undo = null, shownState = '';
  // How far ComfyUI said it was ([draft id, done, of]), kept over a redraw; 唱出來 pressed and the service not asked yet.
  let stepOf = null, starting = false;
  const stateOf = d => JSON.stringify([d?.state || '', d?.note || '', d?.songs || []]);

  // ---------- The songs written ----------
  async function load(current = () => !v.disposed) { const rows = await api.listSongDrafts().catch(() => []); if (current()) drafts = rows; }
  const noteOf = d => d.state === 'singing' ? '正在唱……' : d.note ? '沒做成' : d.songs.length ? (d.songs.length > 1 ? `做好了 ${d.songs.length} 版` : '做好了') : '還沒唱';
  const draftRow = d => swipeRow(d.id, `<div class="list-row"><span><strong>${esc(d.title || '沒有名字的歌')}</strong><small>${esc([d.who, noteOf(d)].filter(Boolean).join(' · '))}</small></span>${icon('next')}</div>`,
    [{key: 'delete', label: '刪除', icon: 'trash', danger: true}], {label: d.title});
  function listHTML() {
    return `<div class="actions music-tools" style="margin-top:0">${btn('write-new', icon('edit') + '寫一首', 'primary')}</div>`
      + (drafts.length ? `<div class="group" data-draft-list>${drafts.map(draftRow).join('')}</div>`
        : empty('還沒有寫過歌', '告訴模型想寫什麼，它會寫好歌詞和風格；再選一家唱出來，或者拿去 Suno 做。', 'music'));
  }
  function dropList() { swipe?.dispose(); swipe = null; }
  function mountList() {
    dropList();
    const box = v.root.querySelector('[data-draft-list]');
    if (!box) return;
    swipe = mountSwipeList(box, {ctx, hint: '點一下開啟；左滑：刪除；右滑：多選', mouseHint: '點一下開啟；右鍵或 ⋯：刪除；按住 Ctrl 點：多選',
      onTap: id => open(id).catch(error => ctx.notify(error.message, {error: true})),
      onAction: (key, id) => remove([id]).catch(error => ctx.notify(error.message, {error: true})),
      bulk: [{key: 'delete', label: '刪除', icon: 'trash', danger: true}], onBulk: (key, ids) => remove(ids)});
  }
  async function remove(ids) {
    if (!await ctx.confirm(ids.length > 1 ? `刪除這 ${ids.length} 首？` : '刪除這首？', '只刪歌詞和風格，做好的歌還留在歌單裡。')) return;
    await api.deleteSongDrafts(ids);
    go('main');
  }

  // ---------- The form ----------
  function newForm() {
    form = {...normalizeSongForm(api.getState().music.writing), about: '', who: '', instrumental: false};
    working = '';
    go('write-form', true);
  }
  const chipField = (key, label, placeholder, info = '') => field(label,
    `${input('write-' + key, form[key], 'text', `maxlength="${SONG_LIMITS.field}" placeholder="${esc(placeholder)}" autocomplete="off"`)}<div class="write-chips" role="group" aria-label="${esc(label)}">${CHOICES[key].map(o => `<button type="button" class="combo-chip" data-action="write-chip" data-key="${key}" data-value="${esc(o)}" aria-pressed="${parts(form[key]).includes(o)}">${esc(o)}</button>`).join('')}</div>`, info);
  function renderForm() {
    const names = (api.chatContacts?.() || []).map(c => c.name), busy = working === 'write';
    v.draw(heading('寫一首', '', 'Write a song')
      + `<div class="group pad">${field('寫什麼', textArea('write-about', form.about, `rows="3" maxlength="${SONG_LIMITS.about}" placeholder="比如：下雨那天我們在書店躲雨，寫給她的。不填就讓模型自己想"`))}
        ${names.length ? field('誰的歌', select('write-who', form.who, [['', '不指定'], ...names.map(n => [n, n])]), '選了人，模型會按 TA 的人設和經歷來寫，像 TA 自己寫的歌。') : ''}
        ${toggle('write-story', '參考最近的劇情', form.story, '讓模型讀最近的正文、世界書和記憶，從裡面取細節。不想和劇情有關就關掉。')}</div>`
      + groupTitle('怎麼寫', help('這些都可以不填，模型會自己定。點下面的詞就填進框裡，也可以直接打字，寫什麼都行。'))
      + `<div class="group pad">${chipField('language', '語言', '比如：中文，也可以寫 上海話、中英混合')}
        ${form.instrumental ? '' : chipField('wording', '歌詞風格', '比如：直白口語，像發訊息')}
        ${chipField('genre', '曲風', '比如：民謠，吉他彈唱，慢一點')}
        ${form.instrumental ? '' : chipField('voice', '人聲', '比如：女聲，有點沙啞')}
        <div class="field"><span>長度</span><div class="segmented" style="margin:0" role="group" aria-label="長度">${Object.entries(SONG_LENGTHS).map(([k, l]) => `<button type="button" data-action="write-length" data-length="${k}" aria-pressed="${form.length === k}">${l.name}</button>`).join('')}</div></div>
        ${toggle('write-instrumental', '純音樂（不要歌詞）', form.instrumental)}</div>`
      + `<div class="actions">${btn('write-go', icon('star') + (busy ? '正在寫……' : '讓 AI 寫'), 'primary', busy ? 'disabled' : '')}${btn('write-self', '自己寫', 'secondary', busy ? 'disabled' : '')}</div>`
      + `<p class="hint">讓 AI 寫會呼叫一次文字模型。寫好以後可以改，改好了再唱。</p>`);
  }
  const formOut = () => ({about: form.about, who: form.who, story: form.story, instrumental: form.instrumental, language: form.language, genre: form.genre, wording: form.wording, voice: form.voice, length: form.length});

  // ---------- A song ----------
  async function open(id) {
    const row = await api.getSongDraft(id);
    if (!row) throw Error('這首歌的草稿已經刪掉了');
    draft = row; working = ''; undo = null; shownState = stateOf(row); starting = false;
    await readAround();
    go('draft', true);
  }
  /** Who can sing it and the songs it became. */
  async function readAround() {
    songs = await api.listSongs().catch(() => []);
    // Gone while that was read.
    if (v.disposed || !draft) return;
    options = api.singOptions(draft);
    // One that can sing now is picked; with none, the one used last (or the first) shows where its key goes.
    const last = api.getState().music.sing.engine, usable = options.filter(o => o.ready || o.id === 'comfy' && last === 'comfy');
    if (!usable.some(o => o.id === engine)) engine = (usable.find(o => o.id === last) || usable[0] || options.find(o => o.id === (engine || last)) || options[0])?.id || '';
  }
  const priceOf = id => options.find(o => o.id === id)?.price;
  /** One's own ComfyUI needs no key: it is set up on the way. */
  const canSing = () => engine === 'comfy' || !!options.find(o => o.id === engine)?.ready;
  function singBlock() {
    if (draft.state === 'singing') return `<p class="write-singing" role="status">${icon('music')}<span>${singingText()}</span></p><div class="actions" style="margin:6px 0 0">${btn('write-cancel', '不等了', 'secondary small')}</div>`;
    const note = draft.note ? `<p class="hint error-copy" role="alert">${esc(draft.note)}</p>` : '';
    // Every service is in the list, so none seems gone: one without its key says so, and leads to its card.
    return `${note}${field('用哪家唱', select('draft-engine', engine, options.map(o => [o.id, o.ready || o.id === 'comfy' ? o.name : o.name + ' · 沒填金鑰'])))}<p class="hint" data-sing-price>${esc(priceOf(engine)?.text || '')}</p>
      <div data-sing-extra>${singExtra()}</div>`;
  }
  /** What goes with the one chosen: how long, ComfyUI's settings, and singing, or where to fill in its key. */
  const singExtra = () => lengthRow() + comfyRow() + `<div class="actions" style="margin:6px 0 0">${canSing() ? btn('write-sing', icon('play', true) + (draft.songs.length ? '再唱一版' : '唱出來'), 'primary', working ? 'disabled' : '') : btn('write-engines', icon('next') + '去填金鑰', 'secondary')}</div>`;
  const autoLength = () => `${!draft.instrumental && draft.lyrics.trim() ? '按歌詞' : '自動'}，約 ${clock(songLength({...draft, seconds: 0}))}`;
  /** How long it is asked to be, where the service takes a length: as long as the words take, or a length chosen. */
  const lengthRow = () => {
    if (!options.find(o => o.id === engine)?.timed) return '';
    const now = draft.seconds || 0, steps = now && !SONG_SECONDS.includes(now) ? [...SONG_SECONDS, now].sort((a, b) => a - b) : SONG_SECONDS;
    return field('時長', select('draft-seconds', now, [[0, autoLength()], ...steps.map(s => [s, clock(s)])]),
      '按歌詞：估一下唱完這些詞要多久，留出前奏、間奏和結尾。\n\n比歌詞短的話，後面的詞唱不到。用自己的 ComfyUI 工作流時，工作流裡的時長也按這裡的改。');
  };
  const comfyRow = () => {
    if (engine !== 'comfy') return '';
    const s = api.getState().music.sing;
    return `<button type="button" class="list-row write-comfy" data-action="write-comfy"><span><strong>ComfyUI 設定</strong><small>${s.comfyOwn && s.comfyWorkflow ? '自己的工作流 · ' + esc(s.comfyName || '匯入的') : '自動 · 按裝的模型'}</small></span>${icon('next')}</button>`;
  };
  /** ComfyUI for singing: where it is, what it found there, and a workflow of one's own. */
  function comfySheet() {
    const d = ctx.dialog('ComfyUI 唱歌', '');
    let check = null, busy = false, list = '', runs = [];
    const sing = () => api.getState().music.sing;
    function workflowBlock() {
      const s = sing();
      if (!s.comfyOwn) return '';
      let own = null;
      try { own = s.comfyWorkflow ? describeSongWorkflow(s.comfyWorkflow, s.comfyMap) : null; } catch { /* kept from something else: imported again below */ }
      const box = (key, label, value) => field(label, select('song-map-' + key, value, [['', '沒有'], ...own.fields.map(f => [f.at, f.title])]));
      return `${own ? `<p class="hint write-own-name">${esc(s.comfyName || '匯入的工作流')}</p>${box('lyrics', '歌詞填到', own.lyrics)}${box('style', '風格填到', own.style)}
          <p class="hint${own.output ? '' : ' error-copy'}">${own.output ? `音訊從「${esc(own.output)}」取；${own.seconds ? `時長 ${own.seconds} 處按寫歌頁選的改，` : ''}種子 ${own.seeds} 處每次換，別的都照工作流。` : '這個工作流沒有儲存音訊的節點，唱不出來'}</p>` : ''}
        <div class="key-actions"><label class="file-pick"><input type="file" accept=".json,application/json" data-song-workflow-file aria-label="匯入工作流檔案"><span>${icon('add')}${own ? '換一個檔案' : '匯入檔案'}</span></label>${btn('comfy-song-list', '從 ComfyUI 讀取', 'secondary')}</div>
        <div data-song-list>${list}</div>`;
    }
    function checkLine() {
      if (busy) return '<p class="hint" role="status">正在連線……</p>';
      if (!check) return '';
      if (check.error) return `<p class="hint error-copy" role="alert">${esc(check.error)}</p>`;
      if (check.own) return check.problems?.length ? `<p class="hint error-copy" role="alert">連上了，但這個工作流跑不了：${esc(check.problems.slice(0, 3).join('；'))}</p>` : '<p class="hint write-ok" role="status">連上了，這個工作流能跑。</p>';
      if (check.problem) return `<p class="hint error-copy" role="alert">${esc(check.problem)}</p>`;
      return `<p class="hint write-ok" role="status">連上了，用${check.models.kind === 'split' ? '拆開的模型' : '這個模型'}：${esc(check.models.names.join('、'))}${check.models.unsure ? '。這個檔案如果只是擴散模型，會報沒有文本編碼器' : ''}</p>`;
    }
    const paint = () => {
      if (!d.live) return;
      const s = sing();
      d.body.innerHTML = `<div class="group pad">${field('地址', `<div class="music-selfhost">${input('comfy-song-url', api.getState().draw.comfy.url, 'url', 'autocomplete="off" placeholder="http://127.0.0.1:8188"')}${btn('comfy-song-check', '連線', 'secondary small', busy ? 'disabled' : '')}</div>`, '和繪圖的 ComfyUI 是同一個地址。手機上要填電腦的區域網地址，ComfyUI 啟動時加 --listen。\n\n寫歌要把做好的音訊讀回來，繪圖走的通道帶不了，下面有一個就行：酒館 config.yaml 裡 enableCorsProxy 改成 true；或者 ComfyUI 啟動時加 --enable-cors-header。')}${checkLine()}</div>`
        + groupTitle('工作流', help('自動：看你裝了哪些 ACE-Step 模型自己搭好。一個檔案的整合包（models/checkpoints）和拆開的模型（diffusion_models、text_encoders、vae 各一份）都認，不用複製，也不用改名。\n\n自己的：匯入一個在 ComfyUI 裡能跑的工作流，不用改它。小手機自己找到寫風格、歌詞、時長和種子的地方，認錯了在這裡選。'))
        + `<div class="group pad"><div class="segmented" style="margin:0" role="group" aria-label="工作流">${[[false, '自動'], [true, '自己的']].map(([own, label]) => `<button type="button" data-action="comfy-song-mode" data-own="${own}" aria-pressed="${s.comfyOwn === own}">${label}</button>`).join('')}</div>${workflowBlock()}</div>`;
    };
    const guard = task => Promise.resolve().then(task).catch(error => { if (d.live) ctx.notify(error.message, {error: true}); });
    async function connect() {
      busy = true; check = null; paint();
      try { check = await api.songComfyCheck(); api.saveMusic({sing: {comfyOn: true}}); }
      catch (error) { check = {error: error.message}; }
      busy = false; paint();
    }
    async function imported(name, text) {
      const plan = await api.prepareSongWorkflow({text});
      api.saveMusic({sing: {comfyOn: true, comfyOwn: true, comfyWorkflow: plan.workflow, comfyName: String(name).replace(/\.json$/i, '').trim().slice(0, 60), comfyMap: {lyrics: '', style: ''}}});
      list = ''; check = null; paint();
      if (!plan.lyrics) ctx.notify('沒認出寫歌詞的地方，在下面選一下', {error: true});
    }
    paint();
    d.onClose(() => { if (draft && !v.disposed) { if (sing().comfyOn) engine = 'comfy'; options = api.singOptions(draft); if (go.mode() === 'draft') renderDraft(); } });
    d.body.addEventListener('change', e => {
      const el = e.target, f = el.dataset.field;
      if (f === 'comfy-song-url') guard(() => { api.saveDraw({comfy: {url: el.value.trim()}}); check = null; });
      if (f === 'song-map-lyrics' || f === 'song-map-style') { const s = sing(); api.saveMusic({sing: {comfyMap: {...s.comfyMap, [f.slice(9)]: el.value}}}); }
      if (el.matches('[data-song-workflow-file]')) {
        const file = el.files?.[0];
        el.value = '';
        if (file) guard(async () => { if (file.size > 3000000) throw Error('工作流太大了（超過 3 MB）'); await imported(file.name, await file.text()); });
      }
    });
    d.body.addEventListener('click', e => {
      const b = e.target.closest('[data-action], [data-song-saved], [data-song-run]');
      if (!b || b.disabled) return;
      guard(async () => {
        if (b.dataset.songSaved) { await imported(b.dataset.songSaved.split('/').pop(), await api.comfySavedWorkflow(b.dataset.songSaved)); return; }
        if (b.dataset.songRun) { const run = runs[Number(b.dataset.songRun)]; if (run) await imported(run.label, run.graph); return; }
        if (b.dataset.action === 'comfy-song-check') { const box = d.body.querySelector('[data-field=comfy-song-url]'); if (box.value.trim() !== api.getState().draw.comfy.url) api.saveDraw({comfy: {url: box.value.trim()}}); await connect(); }
        if (b.dataset.action === 'comfy-song-mode') { api.saveMusic({sing: {comfyOn: true, comfyOwn: b.dataset.own === 'true'}}); check = null; paint(); }
        if (b.dataset.action === 'comfy-song-list') {
          const [saved, recent] = await Promise.allSettled([api.comfySavedWorkflows(), api.songRecentRuns()]);
          if (!d.live) return;
          runs = recent.status === 'fulfilled' ? recent.value : [];
          const names = saved.status === 'fulfilled' ? saved.value : [];
          const row = (attr, value, title) => `<button type="button" class="list-row" ${attr}="${esc(value)}"><span><strong>${esc(title)}</strong></span>${icon('next')}</button>`;
          list = saved.status === 'rejected' && recent.status === 'rejected' ? `<p class="hint error-copy">${esc(saved.reason?.message || '讀不到 ComfyUI')}</p>`
            : (runs.length ? groupTitle('最近做過的歌') + `<div class="group">${runs.map((run, i) => row('data-song-run', i, run.label)).join('')}</div>` : '')
              + (names.length ? groupTitle('存著的工作流') + `<div class="group">${names.map(n => row('data-song-saved', n, n.replace(/\.json$/i, ''))).join('')}</div>` : '')
              || '<p class="hint">ComfyUI 裡還沒有存過工作流，也沒有做過歌。</p>';
          d.body.querySelector('[data-song-list]').innerHTML = list;
        }
      });
    });
  }
  function madeRows() {
    const byId = new Map(songs.map(s => [s.id, s])), made = draft.songs.map(id => byId.get(id)).filter(Boolean);
    return made.length ? groupTitle('做好的歌', help('做好的歌都在「歌單」裡，在那裡可以改名字、刪掉。')) + `<div class="group">${made.map(s => `<button type="button" class="list-row" data-action="write-play" data-id="${esc(s.id)}">${icon('play', true)}<span><strong>${esc(s.title)}</strong><small>${esc(s.artist || '')}</small></span></button>`).join('')}</div>` : '';
  }
  function renderDraft() {
    const busy = working === 'rewrite', words = !draft.instrumental;
    v.draw(heading(draft.title || '寫歌', '', 'Song')
      + `<div class="group pad">${field('歌名', input('draft-title', draft.title, 'text', `maxlength="${SONG_LIMITS.title}"`))}
        ${field('風格', textArea('draft-style', draft.style, `rows="3" maxlength="${SONG_LIMITS.style}" placeholder="pop ballad, gentle piano, female vocals, 80 BPM"`), '寫給音樂服務看的，英文效果最好：曲風、情緒、速度、樂器、人聲。不能寫真實歌手和歌名，服務會拒絕。')}
        ${words ? field('歌詞', textArea('draft-lyrics', draft.lyrics, `rows="14" maxlength="${SONG_LIMITS.lyrics}" placeholder="[Verse 1]\n第一句\n第二句\n\n[Chorus]\n副歌"`), '[Verse 1]、[Chorus] 這樣的標籤單獨佔一行，用來分段，不會被唱出來。') : ''}
        <div class="write-wish"><input data-field="draft-wish" type="text" maxlength="${SONG_LIMITS.wish}" placeholder="想怎麼改？比如：副歌再甜一點" aria-label="想怎麼改" autocomplete="off">${btn('write-rewrite', icon('refresh') + (busy ? '正在改……' : '讓 AI 改'), 'secondary small', busy ? 'disabled' : '')}</div>
        ${undo ? `<div class="actions" style="margin:6px 0 0">${btn('write-undo', '改回去', 'text-button')}</div>` : ''}</div>`
      + groupTitle('唱出來') + `<div class="group pad">${singBlock()}</div>`
      + madeRows()
      + `<details data-group="draft-suno"><summary>拿去 Suno 做 ${help('Suno 沒有開放介面，外掛接不了，但可以手動做：\n1. 複製歌詞和風格，開啟 Suno，選 Custom（自定義）模式，分別貼上進去。\n2. 做好以後下載下來，再點「匯入做好的歌」，它會進歌單，歌詞按歌的長度估算時間。\n\nSuno 對下載次數有限制（免費賬號很少），以它的說明為準。')}</summary><div class="fold-body"><div class="write-copy">
          ${words ? btn('write-copy', icon('copy') + '複製歌詞', 'secondary small', 'data-what="lyrics"') : ''}${btn('write-copy', icon('copy') + '複製風格', 'secondary small', 'data-what="style"')}${btn('write-copy', icon('copy') + '複製歌名', 'secondary small', 'data-what="title"')}
          <a class="secondary small write-link" href="${SUNO}" target="_blank" rel="noopener noreferrer">${icon('next')}開啟 Suno</a>
          <label class="secondary small file-button">${icon('add')}匯入做好的歌<input type="file" data-draft-file accept="${AUDIO_FILES}" aria-label="選擇做好的歌"></label></div></div></details>`
      + `<div class="actions">${btn('write-delete', icon('trash') + '刪除這首', 'text-button danger-text')}</div>`);
  }
  /** What was typed, kept: the words are what the song is. */
  async function save() {
    if (!draft) return;
    const row = await api.saveSongDraft({id: draft.id, title: draft.title, style: draft.style, lyrics: draft.lyrics});
    if (draft && row) draft = {...draft, updatedAt: row.updatedAt};
  }
  /** Something changed behind the page: how far the singing is goes on the page, what is being typed stays. */
  async function changed() {
    if (!draft) return;
    const row = await api.getSongDraft(draft.id).catch(() => null);
    if (!row || !draft) return;
    // Read before the service was asked: it would show 唱出來 again for a moment.
    if (starting) { if (!row.state && !row.note && row.songs.length === draft.songs.length) return; starting = false; }
    const state = stateOf(row);
    if (state === shownState) return;
    shownState = state;
    Object.assign(draft, {songs: row.songs, note: row.note || ''});
    if (row.state) draft.state = row.state; else delete draft.state;
    await readAround();
    if (!v.disposed && draft && go.mode() === 'draft') renderDraft();
  }
  function fail(error) { ctx.notify(error.message, {error: true}); }

  // ---------- What is done on them ----------
  v.on('input', '[data-field^="write-"]', el => {
    const key = el.dataset.field.slice(6);
    if (!form || !(key in form) || el.type === 'checkbox') return;
    form[key] = el.value;
    if (CHOICES[key]) for (const b of el.parentElement.querySelectorAll('[data-action=write-chip]')) b.setAttribute('aria-pressed', String(parts(el.value).includes(b.dataset.value)));
  });
  v.on('change', '[data-field="write-who"]', el => { form.who = el.value; });
  v.on('change', '[data-field="write-story"]', el => { form.story = el.checked; });
  v.on('change', '[data-field="write-instrumental"]', el => { form.instrumental = el.checked; renderForm(); });
  v.on('input', '[data-field="draft-title"],[data-field="draft-style"],[data-field="draft-lyrics"]', el => { if (draft) draft[el.dataset.field.slice(6)] = el.value; });
  v.on('change', '[data-field="draft-title"],[data-field="draft-style"],[data-field="draft-lyrics"]', el => {
    save().catch(fail);
    // New words, a new length to sing them in.
    const box = v.root.querySelector('[data-field="draft-seconds"]');
    if (el.dataset.field === 'draft-lyrics' && box) box.options[0].textContent = autoLength();
  });
  v.on('change', '[data-field="draft-engine"]', el => {
    engine = el.value;
    const line = v.root.querySelector('[data-sing-price]'), extra = v.root.querySelector('[data-sing-extra]');
    if (line) line.textContent = priceOf(engine)?.text || '';
    if (extra) extra.innerHTML = singExtra();
  });
  v.on('change', '[data-field="draft-seconds"]', el => {
    if (!draft) return;
    draft.seconds = Number(el.value) || 0;
    options = api.singOptions(draft);
    const line = v.root.querySelector('[data-sing-price]');
    if (line) line.textContent = priceOf(engine)?.text || '';
    api.saveSongDraft({id: draft.id, seconds: draft.seconds}).catch(fail);
  });
  v.on('change', '[data-draft-file]', async el => {
    const file = el.files?.[0];
    el.value = '';
    if (!file || !draft) return;
    try { await save(); await api.importSongFile(draft.id, file); ctx.notify('放進歌單了'); }
    catch (error) { fail(error); }
  });
  async function click(el) {
    switch (el.dataset.action) {
      case 'write-new': newForm(); break;
      case 'write-chip': {
        const key = el.dataset.key, box = v.root.querySelector(`[data-field="write-${key}"]`), value = el.dataset.value;
        if (key === 'language') form[key] = value;
        else { const now = parts(form[key]); form[key] = (now.includes(value) ? now.filter(x => x !== value) : [...now, value]).join('、'); }
        box.value = form[key];
        for (const b of el.parentElement.children) b.setAttribute('aria-pressed', String(parts(form[key]).includes(b.dataset.value)));
        break;
      }
      case 'write-length': form.length = el.dataset.length; for (const b of el.parentElement.children) b.setAttribute('aria-pressed', String(b === el)); break;
      case 'write-go': {
        if (!api.songWrite) { ctx.notify('要在酒館裡開啟小手機，才能讓模型寫', {error: true}); break; }
        working = 'write'; renderForm();
        try { const row = await api.songWrite(formOut()); if (go.mode() === 'write-form') await open(row.id); else ctx.notify(`「${row.title}」寫好了，在「寫歌」裡`); }
        catch (error) { fail(error); }
        finally { working = ''; if (!v.disposed && go.mode() === 'write-form') renderForm(); }
        break;
      }
      case 'write-self': {
        const f = formOut();
        try {
          api.saveMusic({writing: normalizeSongForm(f)});
          const row = await api.saveSongDraft({title: '', style: [f.genre, f.voice].filter(Boolean).join(', '), lyrics: '', instrumental: f.instrumental, language: normalizeSongForm(f).language, who: f.who, about: f.about, seconds: f.instrumental ? SONG_LENGTHS[f.length].seconds : 0});
          await open(row.id);
        } catch (error) { fail(error); }
        break;
      }
      case 'write-sing': {
        try {
          await save();
          options = api.singOptions(draft);
          const price = priceOf(engine);
          if (!price) break;
          if (!price.free && !await ctx.confirm('這首要花錢', `${price.text}，確認後再做。`)) break;
          draft.state = 'singing'; delete draft.note; shownState = stateOf(draft); stepOf = null; starting = true; renderDraft();
          api.singDraft(draft.id, {engine, allowPaid: true}).catch(error => { starting = false; if (draft) { delete draft.state; draft.note = error.message; shownState = stateOf(draft); if (go.mode() === 'draft') renderDraft(); } fail(error); });
        } catch (error) { fail(error); }
        break;
      }
      case 'write-cancel': if (await ctx.confirm('不等了？', '已經發給服務的這一次，它可能還會照常扣費。')) api.cancelSing(draft.id); break;
      case 'write-rewrite': {
        const box = v.root.querySelector('[data-field="draft-wish"]'), wish = box?.value.trim();
        if (!wish) { ctx.notify('寫一下想怎麼改', {error: true}); box?.focus(); break; }
        if (!api.songRewrite) { ctx.notify('要在酒館裡開啟小手機，才能讓模型改', {error: true}); break; }
        const before = {title: draft.title, style: draft.style, lyrics: draft.lyrics}, id = draft.id;
        try {
          await save();
          working = 'rewrite'; renderDraft();
          const row = await api.songRewrite(id, wish);
          if (draft?.id === id) { undo = before; Object.assign(draft, {title: row.title, style: row.style, lyrics: row.lyrics}); }
        } catch (error) { fail(error); }
        finally { working = ''; if (!v.disposed && go.mode() === 'draft') renderDraft(); }
        break;
      }
      case 'write-undo': if (undo) { Object.assign(draft, undo); undo = null; try { await save(); } catch (error) { fail(error); } renderDraft(); } break;
      case 'write-play': { const s = songs.find(x => x.id === el.dataset.id); if (s) api.musicPlayList?.([s], 0, 'library').catch(fail); break; }
      case 'write-copy': {
        const what = el.dataset.what;
        ctx.notify(await copyText(ctx.win, draft[what] || '') ? ({lyrics: '歌詞', style: '風格', title: '歌名'}[what] + '複製好了') : '沒複製上，長按框裡的字手動複製吧');
        break;
      }
      case 'write-engines': ctx.open('engines'); ctx.editEngine?.(engine && engine !== 'comfy' ? engine : 'stepfun'); break;
      case 'write-comfy': comfySheet(); break;
      case 'write-delete': if (await ctx.confirm('刪除這首？', '只刪歌詞和風格，做好的歌還留在歌單裡。')) { await api.deleteSongDrafts([draft.id]); draft = null; go('main'); } break;
    }
  }
  const singingText = () => `正在唱……${stepOf?.[0] === draft?.id ? `第 ${stepOf[1]} / ${stepOf[2]} 步` : '通常要幾十秒到幾分鐘'}。可以先去做別的，做好了會提醒你。`;
  /** How far along it is, while ComfyUI is singing: on the page as it stands, and after it is drawn again. */
  function step({draft: id, step: [done, of]}) {
    stepOf = [id, done, of];
    if (draft?.id !== id) return;
    const line = v.root.querySelector('.write-singing span');
    if (line) line.textContent = singingText();
  }
  return {load, listHTML, mountList, dropList, renderForm, renderDraft, click, changed, step,
    open: id => open(id).catch(fail),
    /** Going back from its own pages: the song is saved first. */
    back() { const m = go.mode(); if (m !== 'draft' && m !== 'write-form') return false; if (m === 'draft') save().catch(fail); draft = null; form = null; go('main'); return true; }};
}
