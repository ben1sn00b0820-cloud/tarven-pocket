// The host owns audio resources; the reading view stops them on exit.
import {bedtimeRequest, parseBedtime, createBedtimePlayer} from './core/bedtime.js';
import {worldInfoFor, loreOptions} from './host-lore.js';
import {activeChatPreset} from './core/chat.js';
import {modelRules} from './core/state.js';
import {soundNames} from './core/sounds.js';
import {openBook as openReadingBook} from './core/bookshelf.js';
import {createSoundHost} from './host-sounds.js';
import {createMusicHost} from './host-music.js';

export function createBedtimeHost({context, settings, backend, doc = globalThis.document, lore = worldInfoFor, storyContext, soundFactory = createSoundHost, musicFactory = createMusicHost}) {
  let playTurn = 0, revealed = -1;
  let busy = false, sound = null, music = null, level = 1, voiceVolume = 1, closed = false, playbackRole = null;
  const lowSettings = () => ({...settings(), sounds: {...settings().sounds, enabled: true, generate: false, ambienceVolume: .12 * level, sfxVolume: .25 * level}, music: {...settings().music, volume: .12 * level, mode: 'one'}});
  const emit = status => backend.emit('bedtime', {...status, index: revealed});
  const player = createBedtimePlayer({
    read: async line => {
      await backend.player.start([{...line, role: playbackRole.name}], () => !closed, {...settings(), routes: [playbackRole]}, {
        onStart() { const now = player.status(); revealed = now.index; emit(now); },
      });
      if (backend.player.phase === 'error') throw Error(backend.player.message || '故事播放失敗');
    },
    cue: step => sound?.cue(step),
    gain: value => { level = value; backend.player.sink.setVolume?.(voiceVolume * value); sound?.refresh(); music?.level?.(); },
    stopAudio: () => { backend.player.stop(); sound?.close(); sound = null; music?.close(); music = null; }, onChange: emit,
  });
  function stop() { playTurn++; if (player.status().playing) player.stop(); }
  const roles = () => settings().routes.filter(r => r.name !== '旁白' && r.voice);
  function narrator(book) {
    const all = backend.settings?.routes || settings().routes;
    const matches = all.filter(r => book.bedtime.roleId ? r.id === book.bedtime.roleId : r.name === book.bedtime.role);
    if (matches.length > 1) throw Error('有多個同名講述者，請在角色 App 確認原故事的講述者');
    if (!matches[0]?.voice) throw Error('講述者的聲音已移除，請先在角色 App 選好聲音');
    return matches[0];
  }
  async function source(id, chapter = 0) {
    const row = await backend.bookshelf.get(id), file = await backend.bookshelf.files.get(id);
    if (!row || !file?.blob || row.type === 'comic') throw Error('請選擇書架裡的文字書');
    const opened = await openReadingBook(file.blob, row.name || row.title, doc?.defaultView?.DOMParser || globalThis.DOMParser);
    const index = Math.max(0, Math.min(opened.chapters.length - 1, Number(chapter) || 0)), part = await opened.chapter(index);
    return {title: row.title, chapter: index, chapters: opened.chapters.map(c => c.title), paragraphs: part.text.split(/\n\s*\n|\n/).filter(x => x.trim())};
  }
  async function create(form = {}) {
    if (busy) throw Error('故事正在寫，請稍等');
    const role = roles().find(r => r.name === form.role);
    if (!role) throw Error('先在角色 App 為講故事的人選好聲音');
    busy = true; emit({busy: true});
    try {
      const s = structuredClone(settings()), sounds = soundNames(await backend.listSounds()), format = backend.voiceFormat(), rules = modelRules(s);
      const ctx = context(), preset = activeChatPreset(s.chat);
      const chat = ctx.chat, chatId = ctx.getCurrentChatId?.();
      let reference = '';
      if (!form.sourceId && form.plot === 'story') {
        if (ctx.streamingProcessor && !ctx.streamingProcessor.isFinished) throw Error('請等正文生成結束再開始故事');
        const snapshot = await storyContext(ctx, {settings:s});
        reference = snapshot.messages.map(m => typeof m.content === 'string' ? m.content : (Array.isArray(m.content) ? m.content.filter(p=>p.type==='text').map(p=>p.text).join(' ') : '')).filter(Boolean).join('\n\n');
        if (!reference.trim()) throw Error('沒有可用的正文文字，請先生成一條正文或選擇獨立故事');
        reference = '【正文參考資料，僅參考人物、記憶和情節】\n' + reference;
      } else if (!form.sourceId && form.world !== false) {
        const world = await lore(() => ctx, {...loreOptions(preset), texts:[], extraBooks:[...new Set([...(preset.loreExtraBooks || []), ...(form.extraBooks || [])])], skipBooks:form.skipBooks || [], skipEntries:form.skipEntries || [], strictFilter:true,
          always: [role.name, form.kind, form.wish], characters: role.persona || ''});
        if (world) reference = '【世界書】\n' + world;
      }
      if (context().chat !== chat || context().getCurrentChatId?.() !== chatId) throw Error('聊天已切換，請重新開始');
      const request = original => bedtimeRequest({settings: s, role, kind: form.kind, minutes: form.minutes, wish: String(form.wish || '').slice(0, 500), format, rules, sounds, original, reference});
      let steps = [], title = '', position = {};
      const ask = async original => {
        const text = await backend.generateText(ctx, {use: 'book', prompt: request(original), trimNames: false, responseLength: original ? 8192 : Number(form.minutes) === 15 ? 16000 : 8192});
        if (closed) throw Error('睡前故事已關閉');
        return {text, steps: parseBedtime(text, {format, role: role.name, sounds, original})};
      };
      if (form.sourceId) {
        const part = await source(form.sourceId, form.chapter), start = Math.max(0, Math.trunc(Number(form.paragraph) || 0));
        const paragraphs = part.paragraphs.slice(start);
        if (!paragraphs.length) throw Error('這個起點後面沒有文字');
        // Annotate a bounded listening session paragraph by paragraph; every saved character is checked.
        let count = 0; const target = ([3, 8, 15].includes(Number(form.minutes)) ? Number(form.minutes) : 3) * 180;
        for (const original of paragraphs) { steps.push(...(await ask(original)).steps); count += original.length; if (count >= target) break; }
        title = part.title; position = {sourceId: form.sourceId, chapter: part.chapter, paragraph: start};
      } else {
        const got = await ask(''); steps = got.steps;
        title = got.text.match(/<title>([^<]+)<\/title>/)?.[1] || `${role.name}的睡前故事`;
      }
      const book = await backend.library.saveBook({id: 'b-' + crypto.randomUUID(), title, author: role.name, spreads: [], bedtime: {role: role.name, roleId: role.id, kind: form.kind, minutes: form.minutes, steps, ...position}});
      backend.emit('library', {collection: 'books'}); return book;
    } finally { busy = false; emit({busy: false}); }
  }
  let mix = {song: '', effects: true}, mixRevision = 0;
  async function adjust(options) {
    const turn = ++mixRevision;
    mix = {...mix, ...options};
    if (!player.status().playing) return;
    if (!mix.effects) { sound?.close(); sound = null; }
    if ('song' in options) { music?.close(); music = null; }
    if (mix.effects && !sound) {
      const own = sound = soundFactory({context, settings: lowSettings, backend, doc});
      await own.unlock();
      if (own === sound) await own.reload();
    }
    if (turn !== mixRevision || !player.status().playing || music || !mix.song) return;
    const track = (await backend.listSongs()).find(s => s.id === mix.song);
    if (track && turn === mixRevision && player.status().playing) {
      music = musicFactory({context, settings: lowSettings, backend, doc});
      await music.play({...track, bg: true});
    }
  }
  async function play(id, {timer = 0, song = '', effects = true} = {}) {
    const turn = ++playTurn;
    const book = await backend.library.getBook(id);
    if (closed || turn !== playTurn) return;
    if (!book?.bedtime?.steps.length) throw Error('這個故事沒有可播放的臺詞');
    const role = narrator(book);
    if (!player.status().playing) voiceVolume = backend.player.sink.getVolume?.() ?? 1;
    player.stop();
    revealed = -1; playbackRole = role;
    return player.play(book, timer, () => adjust({song, effects}));
  }
  async function audio(id) {
    const book = await backend.library.getBook(id);
    if (!book?.bedtime?.steps.length) throw Error('這個故事沒有可下載的臺詞');
    const role = narrator(book), s = {...settings(), routes: [role]}, clips = [];
    for (const step of book.bedtime.steps) {
      if (step.kind !== 'say') continue;
      const made = await backend.player.make({...step, role: role.name}, role, s, new AbortController().signal);
      if (!made?.blob) throw Error('故事聲音未能完整匯出，請重試');
      clips.push(made.blob);
    }
    return clips;
  }
  return {create, roles, source, play, adjust, audio, stop, status: () => ({...player.status(), index:revealed, busy}), close() { closed = true; stop(); }};
}
