import {hashText, isDeletedCharacter, normalizeValue} from '../companions/csb-character-state/src/core.js';
import {characterName, nameKey} from '../companions/csb-character-state/src/identity.js';
import {collectSources, scanLocal} from '../companions/csb-character-state/src/scan.js';
import {field, uid, valueOf} from '../companions/csb-character-state/src/schema.js';
import {sourceScope} from './source-sync.js';

const ADD_TYPES = ['text', 'longtext', 'number', 'boolean'];
const IDENTITY = {'@name':'rename', '@aliases':'aliases', '@present':'present', '@template':'template'};
const NUMERIC_RANGE = {min:-Number.MAX_VALUE, max:Number.MAX_VALUE};
const SOURCE_LABELS = {appearance:'外貌', measurements:'三圍', description:'角色卡描述', cardPersonality:'角色卡性格', scenario:'角色卡情境', persona:'聯絡人設定'};
const stale = () => Object.assign(Error('角色資料或聊天已變動，請重新讀取後再套用。'), {code:'STALE'});

function rowValue(f, value) {
  if (f.id === '@name') return characterName(value);
  if (f.id === '@aliases') {
    if (!Array.isArray(value) || value.length > 30) throw Error('別名必須是最多 30 筆的文字清單。');
    return [...new Set(value.map(v => {
      const name = characterName(v, '別名');
      if (name.length > 100) throw Error('別名過長。');
      return name;
    }))];
  }
  if (Object.hasOwn(IDENTITY, f.id) && (value === null || value === '')) throw Error(f.label + '不能留空。');
  return normalizeValue(f, value);
}

/** Validates a whole proposal without changing story data or the caller's draft. */
export function validateModifierOperations(snapshot, operations) {
  if (!Array.isArray(operations) || !operations.length) throw Error('請先加入要修改的條目。');
  const roles = new Map(snapshot.characters.map(c => [c.id, c])), seen = new Set(), types = new Map();
  return operations.map(op => {
    if (!op || typeof op !== 'object' || Array.isArray(op) || !Object.hasOwn(op,'value') || op.value === undefined) throw Error('每個條目都需要明確的值。');
    const c = roles.get(op.characterId);
    if (!c) throw Error('找不到要修改的角色。');
    let key, next;
    if (Object.hasOwn(op,'fieldId')) {
      const f = c.fields.find(f => f.id === op.fieldId);
      if (!f || Object.keys(op).some(k => !['characterId','fieldId','value'].includes(k))) throw Error('修改目標欄位不合法。');
      key = [c.id,'set',f.id];
      next = {characterId:c.id,fieldId:f.id,value:rowValue(f,op.value)};
    } else {
      if (Object.keys(op).some(k => !['characterId','label','type','value'].includes(k))) throw Error('新增條目包含不支援的設定。');
      if (typeof op.label !== 'string' || !op.label.trim() || op.label.trim().length > 80 || !ADD_TYPES.includes(op.type)) throw Error('請提供 1–80 字的欄位名稱與有效的資料類型。');
      const label = op.label.trim(), normalized = nameKey(label);
      if (c.fields.some(f => nameKey(f.label) === normalized || f.id === label)) throw Error('「' + label + '」已存在，請直接修改原欄位。');
      if (types.has(normalized) && types.get(normalized) !== op.type) throw Error('同名的新條目必須使用相同的類型。');
      types.set(normalized, op.type);
      key = [c.id,'add',normalized];
      next = {characterId:c.id,label,type:op.type,value:normalizeValue({label,type:op.type,...NUMERIC_RANGE},op.value)};
    }
    const token = JSON.stringify(key);
    if (seen.has(token)) throw Error('同一角色的同一條目不能重複修改。');
    seen.add(token);
    return next;
  });
}

function identities(c) {
  const group = '角色資料';
  return [
    {id:'@name',label:'姓名',type:'text',value:c.name,group},
    {id:'@aliases',label:'別名',type:'list',value:c.aliases ?? [],group},
    {id:'@present',label:'目前在場',type:'boolean',value:c.present,group},
    {id:'@template',label:'角色模板',type:'select',value:c.template ?? 'auto',options:['auto','common','female','male'],group}
  ];
}

function activeCards(c) {
  const group = c.groups?.find(g => g.id != null && c.groupId != null && String(g.id) === String(c.groupId));
  if (group) {
    const members = new Set(group.members);
    return Object.values(c.characters ?? {}).filter(card => card && members.has(card.avatar));
  }
  const current = c.characters?.[c.characterId];
  return current ? [current] : [];
}

/** Reuse scans of unchanged messages across CSB edits; old attributed NPCs stay discoverable. */
function narrativeReader() {
  let cache = new WeakMap(), schemaKey;
  return (chat,schema) => {
    const signature = JSON.stringify(schema.fields.map(f => [f.id,f.label,f.type,f.hidden]));
    if (schemaKey !== signature) { cache = new WeakMap(); schemaKey = signature; }
    const result = [];
    for (const message of chat) {
      if (!message || message.is_user || message.is_system || ['user','system'].includes(message.role) || message.extra?.tavern_pocket_activity) continue;
      const raw = message.mes;
      if (typeof raw !== 'string') continue;
      let cached = cache.get(message);
      if (!cached || cached.raw !== raw) {
        let rows = [];
        if (/CSB_UPDATE|name|姓名|名字|角色名|名叫|名為|自稱|我叫/i.test(raw)) {
          const {sources} = collectSources([message],{limit:1});
          rows = scanLocal(sources,schema,{assessPresence:false}).rows.filter(row => row.name);
        }
        cached = {raw,rows};
        cache.set(message,cached);
      }
      for (const row of cached.rows) result.push(row);
    }
    return result;
  };
}

function discover(c, native, profiles, narrative) {
  const names = new Map(), cards = activeCards(c), active = [];
  function candidate(rawName, source) {
    if (typeof rawName !== 'string' || !rawName.trim() || /^\{\{.*\}\}$/.test(rawName.trim())) return null;
    let name;
    try { name = characterName(rawName); } catch { return null; }
    const key = nameKey(name);
    const found = names.get(key) ?? {name, source, values:new Map()};
    names.set(key,found);
    return found;
  }
  const player = candidate(c.name1,'玩家角色');
  if (player) names.delete(nameKey(player.name));
  if (player && c.powerUserSettings?.persona_description) {
    player.values.set('playerPersona',{label:'玩家人設',value:c.powerUserSettings.persona_description});
  }
  for (const card of cards) {
    const entry = candidate(card.name || card.data?.name, '角色卡');
    if (entry) active.push({entry, card});
  }
  if (!cards.length && c.groupId == null) candidate(c.name2, '角色卡');
  for (const m of c.chat) {
    if (!m || m.is_user || m.is_system || ['user','system'].includes(m.role) || m.extra?.tavern_pocket_activity) continue;
    candidate(m.name, '正文發言');
  }

  // The existing local scanner only accepts attributed names and explicit facts.
  for (const row of narrative(c.chat,native.schema)) {
    const entry = candidate(row.name, '正文辨識');
    if (entry) for (const [id,v] of Object.entries(row.set ?? {})) entry.values.set(id, {value:v});
  }
  for (const profile of profiles) {
    if (profile.csb || profile.csbAmbiguous || profile.source?.scope && profile.source.scope !== native.scope) continue;
    const entry = candidate(profile.name, profile.source?.kind === 'status' ? '正文狀態欄' : '手機角色');
    if (!entry) continue;
    for (const [key,v] of Object.entries(profile.fields ?? {})) entry.values.set(key,{value:v,label:Object.hasOwn(SOURCE_LABELS,key)?SOURCE_LABELS[key]:undefined});
    for (const part of profile.body ?? []) if (part.name) entry.values.set('body:'+part.name, {label:part.name,value:part.value,group:'body'});
    if (profile.contact?.persona) entry.values.set('persona',{label:SOURCE_LABELS.persona,value:profile.contact.persona});
  }
  const counts = new Map();
  for (const {entry} of active) counts.set(entry,(counts.get(entry)??0)+1);
  const candidates = [];
  if (player) candidates.push({...player,identity:'player:'+nameKey(player.name),unique:!active.some(({entry})=>nameKey(entry.name)===nameKey(player.name))});
  for (const {entry,card} of active) {
    const unique = counts.get(entry) === 1 && nameKey(entry.name)!==nameKey(player?.name), values = new Map(unique ? entry.values : []);
    for (const [key,cardKey] of [['description','description'],['cardPersonality','personality'],['scenario','scenario']]) {
      const v = card[cardKey] || card.data?.[cardKey];
      if (typeof v === 'string' && v.trim()) values.set(key,{label:SOURCE_LABELS[key],value:v});
    }
    candidates.push({...entry, values, source:unique?'角色卡':'角色卡 · '+card.avatar, identity:card.avatar ? 'card:'+card.avatar : 'name:'+nameKey(entry.name),unique});
    names.delete(nameKey(entry.name));
  }
  if (player) {
    const same = names.get(nameKey(player.name));
    if (same) { for (const [key,value] of same.values) player.values.set(key,value); names.delete(nameKey(player.name)); }
  }
  for (const entry of names.values()) candidates.push({...entry,identity:'name:'+nameKey(entry.name),unique:true});
  return candidates;
}

function project(native, candidates) {
  const {schema,state,deletedCharacters} = native, groups = new Map(schema.groups.map(g => [g.id,g.label]));
  const definitions = new Map(schema.fields.map(f => [f.id,f]));
  const nativeFields = new Map(definitions);
  const labels = new Map(schema.fields.map(f => [nameKey(f.label),f]));
  const make = (f,v) => ({id:f.id,label:f.label,type:f.type,group:groups.get(f.group),groupId:f.group,
    value:v,unit:f.unit,options:f.options,min:f.min,max:f.max,description:f.description});
  const sources = new Map(), names = new Map();
  for (const c of Object.values(state.characters)) {
    for (const n of new Set([c.name,...(c.aliases ?? [])].map(nameKey))) {
      const group = names.get(n) ?? [];
      group.push(c.id); names.set(n,group);
    }
    sources.set(c.id,{c,source:'角色信息',imported:new Map(),existing:true});
  }
  // Deterministic IDs let this chat keep edits and renames for detected characters.
  const claimed = new Map();
  for (const item of candidates) {
    let id = 'c_mod_'+hashText(item.identity);
    if (claimed.has(id) && claimed.get(id) !== item.identity) throw Error('角色來源識別碼重複，請在角色信息建立明確的人物資料。');
    claimed.set(id,item.identity);
    const matches = names.get(nameKey(item.name)) ?? [];
    if (!sources.has(id) && item.unique && matches.length === 1) id = matches[0];
    if (!sources.has(id) && matches.length > 1) continue;
    if (isDeletedCharacter({id,name:item.name}, deletedCharacters)) continue;
    const data = sources.get(id) ?? {c:{id,name:item.name,values:{},present:null},source:item.source,imported:new Map(),existing:false};
    sources.set(id,data);
    for (const [key, {value:raw,label,group}] of item.values) {
      if (raw == null || raw === '' || raw === '未知') continue;
      const original = nativeFields.get(key) ?? (label && labels.get(nameKey(label)));
      let f = original;
      let v = raw;
      if (f && Object.hasOwn(data.c.values,f.id)) continue;
      if (f && ['bar','number'].includes(f.type) && typeof v === 'string') {
        let number = v.trim();
        if (f.unit && number.endsWith(f.unit)) number = number.slice(0,-f.unit.length).trim();
        if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(number)) v = Number(number);
      }
      if (f) {
        try { v = normalizeValue(f,v); } catch { f = null; }
      }
      if (!f) {
        const id = 'f_src_'+hashText(key);
        const previous = definitions.get(id);
        const title = (original ? original.label+'（原始資料）' : label || key).slice(0,80);
        if (previous && previous.label !== title) throw Error('來源欄位識別碼重複，請在角色信息中設定欄位。');
        f = previous ?? field(id,title,groups.has(group)?group:schema.groups[0].id,'longtext');
        definitions.set(id,f);
        if (Object.hasOwn(data.c.values,id)) continue;
        v = String(raw);
      }
      data.imported.set(f.id,v);
    }
  }
  const characters = [...sources.values()].map(({c,source,imported}) => {
    const rows = identities(c);
    for (const f of schema.fields) rows.push(make(f,imported.has(f.id)?imported.get(f.id):valueOf(c,f)));
    for (const [id,v] of imported) if (!nativeFields.has(id)) rows.push(make(definitions.get(id),v));
    return {id:c.id,name:c.name,present:c.present,source,fields:rows};
  });
  return {characters,sources,definitions};
}

export function createSuperModifierData({context, getApi=()=>globalThis.CSBCharacterState, getProfiles=()=>[]}) {
  const narrative = narrativeReader();
  let currentChat, currentMetadata, currentApi, previousData, previousStory = [], revision = 0;
  function read() {
    const c = context(), scope = sourceScope(c), api = getApi();
    if (!scope || !Array.isArray(c?.chat)) throw Error('請先開啟聊天。');
    if (!api?.getSnapshot || typeof api.applyModifierChanges !== 'function') throw Error('請啟用或更新小手機內建的角色信息模組，再開啟超級修改系統。');
    const native = api.getSnapshot();
    if (!native || native.scope !== scope) throw stale();
    if (!native.enabled) throw Error('請先啟用角色信息模組。');
    const candidates = discover(c,native,getProfiles(),narrative), view = project(native,candidates);
    // The CSB replay counter can advance when a background render captures an
    // identical snapshot. Compare actual edit inputs here, and pass the fresh
    // native counter to the bridge at the moment of writing.
    const inputs = candidates.map(({identity,name,source,values}) => [identity,name,source,[...values]]);
    const data = JSON.stringify([native.schema,native.state,native.locks,native.presenceOverrides,native.deletedCharacters,inputs]);
    const story = c.chat.map(m => [m,m?.mes,m?.swipe_id,m?.is_user,m?.is_system]);
    const sameStory = story.length === previousStory.length && story.every((row,i) => row.every((v,j) => v === previousStory[i][j]));
    if (currentChat !== c.chat || currentMetadata !== c.chatMetadata || currentApi !== api || data !== previousData || !sameStory) revision++;
    currentChat = c.chat; currentMetadata = c.chatMetadata; currentApi = api;
    previousData = data; previousStory = story;
    return {native,api,...view,snapshot:{scope,revision,characters:view.characters}};
  }
  const snapshot = () => read().snapshot;
  async function apply(expected,operations) {
    const {native,api,sources,definitions,snapshot:now} = read();
    const chat = currentChat, metadata = currentMetadata;
    if (!expected || now.scope !== expected.scope || now.revision !== expected.revision) throw stale();
    const validated = validateModifierOperations(now,operations), changes = new Map(), added = new Map();
    const schemaIds = new Set(native.schema.fields.map(f => f.id));
    function includeDefinition(change,f) {
      if (schemaIds.has(f.id)) return;
      schemaIds.add(f.id);
      (change.fields ??= []).push(f);
    }
    for (const op of validated) {
      const data = sources.get(op.characterId);
      let change = changes.get(op.characterId);
      if (!change) {
        change = {id:op.characterId,values:{}};
        if (!data.existing) {
          change.name = data.c.name;
          // Once adopted into CSB, the phone reads this record in preference to legacy sources.
          for (const [id,v] of data.imported) {
            const f = definitions.get(id);
            // Oversized card prose remains available from its original source until explicitly edited.
            if ((f.type === 'longtext' && typeof v === 'string' && v.length > 12000) || f.label.length > 80) continue;
            change.values[id] = v; includeDefinition(change,f);
          }
        }
        changes.set(op.characterId,change);
      }
      if (op.fieldId && Object.hasOwn(IDENTITY,op.fieldId)) change[IDENTITY[op.fieldId]] = op.value;
      else {
        let f = definitions.get(op.fieldId);
        if (!f) {
          const labelKey = nameKey(op.label);
          f = added.get(labelKey);
          if (!f) {
            f = field(uid('f_mod'),op.label,native.schema.groups[0].id,op.type,op.type === 'number' ? NUMERIC_RANGE : {});
            added.set(labelKey,f);
          }
        }
        includeDefinition(change,f);
        change.values[f.id] = op.value;
      }
    }
    for (const change of changes.values()) {
      const original = sources.get(change.id).c;
      if (change.rename && change.rename !== original.name && !Object.hasOwn(change,'aliases') && !(original.aliases ?? []).includes(original.name)) {
        if ((original.aliases ?? []).length >= 30) throw Error('角色已有 30 個別名，請一併整理別名再改名。');
        change.aliases = [...(original.aliases ?? []),original.name];
      }
    }
    await api.applyModifierChanges([...changes.values()],{scope:now.scope,revision:native.revision});
    const current = context();
    if (current?.chat !== chat || current?.chatMetadata !== metadata || sourceScope(current) !== now.scope) throw stale();
    return snapshot();
  }
  return {snapshot,apply,validate:validateModifierOperations};
}
