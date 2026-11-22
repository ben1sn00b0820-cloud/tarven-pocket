import {ScanService} from './scan.js';
import {clone,uid,newDatabase,defaultSettings} from './schema.js';
import {validateSchema,validateState,applyUpdate,replay,anchorFor,makePrompt,makeBackup,validateBackup,parseCSB21,isDeletedCharacter,assertSafe,safeId} from './core.js';
export const KEY='csb_character_state_v1';

export class StateController {
  constructor(adapter){this.adapter=adapter;this.scanner=new ScanService(this);this.onChange=()=>{};this.mvuMessage='尚未同步';this.pendingChats=new WeakSet();this.cache=null;this.revision=0;this.stats={replays:0,resumedMessages:0,cacheHits:0};}
  invalidate(){this.cache=null;this.revision++;}
  context(){const c=this.adapter.context();if(!c?.chatMetadata||!Array.isArray(c.chat))throw Error('請先開啟一個聊天');return c;}
  settings(){const c=this.context();if(!c.extensionSettings[KEY])c.extensionSettings[KEY]=defaultSettings();return c.extensionSettings[KEY];}
  db(){const c=this.context();if(!c.chatMetadata[KEY])c.chatMetadata[KEY]=newDatabase(this.settings().template);return c.chatMetadata[KEY];}
  getSnapshot({readOnly=false}={}){
    const c=this.context();
    const settings=readOnly?(c.extensionSettings?.[KEY]??(this.readOnlySettings??=defaultSettings())):this.settings();
    let db=readOnly?c.chatMetadata[KEY]:this.db();
    // Keep the revision stable when opening two read-only views of an uninitialized chat.
    if(!db){
      if(this.emptyChat?.metadata!==c.chatMetadata||this.emptyChat.template!==settings.template){
        this.emptyChat={metadata:c.chatMetadata,template:settings.template,db:newDatabase(settings.template)};
      }
      db=this.emptyChat.db;
    }else{this.emptyChat=null;}
    if(!readOnly){if(this.ensureIds(c))this.pendingChats.add(c.chatMetadata);this.migrateInformation(c,db);}
    const entries=c.chat.map(m=>[m,m.mes,m.swipe_id??0,!!m.is_user,!!m.is_system,m.extra?.csb_uid,m.extra?.csb_order]);
    const prior=this.cache,refs=[db,db.seed,db.schema,db.schema.fields.length,db.schema.groups.length,db.manual,db.manual.length,db.locks,db.presenceOverrides,JSON.stringify(db.presenceOverrides??{}),db.pinned,db.ignoredIds,db.deletedCharacters,settings.allowNew,settings.enabled,settings.inlineCards];
    const sameRefs=prior&&refs.every((v,i)=>v===prior.refs[i])&&(!readOnly?prior.capture:true);
    const prefix=sameRefs&&prior.entries.length<=entries.length&&prior.entries.every((row,i)=>row.every((v,j)=>v===entries[i][j]));
    if(prefix&&prior.entries.length===entries.length){this.stats.cacheHits++;return {...prior.snapshot,settings};}
    const result=replay(db,c.chat,{capture:!readOnly,allowNew:settings.allowNew,...(prefix?{resume:prior.snapshot.result}:{})});
    this.stats.replays++;if(prefix)this.stats.resumedMessages+=entries.length-prior.entries.length;
    const snapshot={db,settings,result,state:result.state,revision:++this.revision};
    this.cache={refs,entries,snapshot,capture:!readOnly};return snapshot;
  }
  migrateInformation(c,db){
    if(db.informationVersion===1)return;
    if(db.manual?.length){
      db.legacyManualBackup??=clone(db.manual);
      const orders=new Map(c.chat.map(m=>[m.extra.csb_uid,m.extra.csb_order]));
      for(const event of db.manual){
        if(event.kind==='information'||event.kind==='presence')continue;
        const id=event.anchor?.split(':')[0];
        event.kind='information';event.afterOrder=event.anchor==='start'?0:(orders.get(id)??Math.max(0,...orders.values()));
      }
    }
    db.informationVersion=1;this.invalidate();
  }
  assertContext(c){if(this.context().chatMetadata!==c.chatMetadata)throw Error('聊天已切換，取消對原聊天的操作');}
  contextGuard(c=this.context()){
    const metadata=c.chatMetadata,chat=c.chat,scope=JSON.stringify([c.groupId??null,c.characters?.[c.characterId]?.avatar??c.characterId??null,c.getCurrentChatId?.()??c.chatId]);
    return ()=>{const now=this.context();if(now.chatMetadata!==metadata||now.chat!==chat||JSON.stringify([now.groupId??null,now.characters?.[now.characterId]?.avatar??now.characterId??null,now.getCurrentChatId?.()??now.chatId])!==scope)throw Error('聊天已切換，取消對原聊天的操作');};
  }
  async flush(c=this.context(),messagesChanged=false){const guard=this.contextGuard(c);guard();const metadata=c.chatMetadata;if(messagesChanged||this.pendingChats.has(metadata)){await c.saveChat();guard();this.pendingChats.delete(metadata);}guard();await c.saveMetadata();guard();}
  async persist(c=this.context(),messagesChanged=false){this.invalidate();await this.flush(c,messagesChanged);this.onChange();}
  ensureIds(c){let changed=false;const db=this.db();let order=Math.max(db.nextOrder??1,1,...c.chat.map(m=>Number.isSafeInteger(m.extra?.csb_order)?m.extra.csb_order+1:1));for(const m of c.chat){m.extra??={};if(!m.extra.csb_uid){m.extra.csb_uid=uid('m');changed=true;}if(!Number.isSafeInteger(m.extra.csb_order)||m.extra.csb_order<1){m.extra.csb_order=order++;changed=true;}}db.nextOrder=order;return changed;}
  addManual(payload){const c=this.context(),db=this.db();const changed=this.ensureIds(c);const anchor=c.chat.length?anchorFor(c.chat.at(-1)):'start';const afterOrder=Math.max(0,...c.chat.map(m=>m.extra.csb_order));db.manual.push({id:uid('e'),kind:'information',anchor,afterOrder,payload:clone(payload),createdAt:Date.now()});this.invalidate();return changed;}
  addPresence(payload){
    const c=this.context(),db=this.db(),changed=this.ensureIds(c),anchor=c.chat.length?anchorFor(c.chat.at(-1)):'start';
    db.manual.push({id:uid('e'),kind:'presence',anchor,payload:clone(payload),createdAt:Date.now()});this.invalidate();return changed;
  }
  presenceMode(mode){if(!['auto','present','absent'].includes(mode))throw Error('在場設定必須是跟隨劇情、固定在場或固定離場');return mode;}
  async setPresence(id,mode){
    this.presenceMode(mode);if(this.presenceSaving)throw Error('正在保存角色在場設定，請稍後');
    const c=this.context(),guard=this.contextGuard(c),{db,state}=this.getSnapshot();
    if(!Object.hasOwn(state.characters,id))throw Error('找不到這個角色，請重新開啟角色資料');
    const before=db.presenceOverrides,next={...(before??{})};
    if(mode==='auto')delete next[id];else next[id]=mode==='present';
    if(JSON.stringify(before??{})===JSON.stringify(next))return state.characters[id].present;
    this.presenceSaving=true;db.presenceOverrides=next;this.invalidate();
    try{await this.flush(c);guard();this.onChange();return this.getSnapshot().state.characters[id]?.present??false;}
    catch(error){if(db.presenceOverrides===next){if(before===undefined)delete db.presenceOverrides;else db.presenceOverrides=before;}this.invalidate();this.onChange();throw error;}
    finally{this.presenceSaving=false;}
  }
  async setCurrentPresence(id,present){
    if(typeof present!=='boolean')throw Error('目前在場狀態必須是 true 或 false');
    if(this.presenceSaving)throw Error('正在保存角色資料，請稍後');
    const c=this.context(),guard=this.contextGuard(c),{db,state}=this.getSnapshot();
    if(!Object.hasOwn(state.characters,id))throw Error('找不到這個角色，請重新開啟角色資料');
    const before={manual:db.manual,presenceOverrides:db.presenceOverrides};db.manual=[...db.manual];db.presenceOverrides={...(db.presenceOverrides??{})};delete db.presenceOverrides[id];
    const changed=this.addManual({version:1,characters:[{id,present,reason:'使用者調整目前在場狀態'}]});
    const staged={manual:db.manual,presenceOverrides:db.presenceOverrides};this.presenceSaving=true;
    try{await this.persist(c,changed);guard();return present;}
    catch(error){for(const key of Object.keys(before))if(db[key]===staged[key]){if(before[key]===undefined)delete db[key];else db[key]=before[key];}this.invalidate();this.onChange();throw error;}
    finally{this.presenceSaving=false;}
  }
  async deleteCharacter(id){
    if(this.presenceSaving)throw Error('正在保存角色資料，請稍後');
    const c=this.context(),guard=this.contextGuard(c),{db,state,result}=this.getSnapshot(),character=state.characters[id];
    if(!character)throw Error('找不到這個角色，請重新開啟角色資料');
    const before={deletedCharacters:db.deletedCharacters,locks:db.locks,pinned:db.pinned,presenceOverrides:db.presenceOverrides};
    db.deletedCharacters={...(db.deletedCharacters??{}),[id]:{character:clone(character),automaticPresence:result.unlockedState.characters[id]?.present??character.present,locks:clone(db.locks[id]??{}),pinned:db.pinned.includes(id),deletedAt:Date.now(),...(typeof db.presenceOverrides?.[id]==='boolean'?{presenceOverride:db.presenceOverrides[id]}:{})}};
    db.locks={...db.locks};delete db.locks[id];db.pinned=db.pinned.filter(value=>value!==id);db.presenceOverrides={...(db.presenceOverrides??{})};delete db.presenceOverrides[id];
    const staged=Object.fromEntries(Object.keys(before).map(key=>[key,db[key]]));this.presenceSaving=true;
    try{await this.persist(c);guard();return true;}
    catch(error){for(const key of Object.keys(before))if(db[key]===staged[key]){if(before[key]===undefined)delete db[key];else db[key]=before[key];}this.invalidate();this.onChange();throw error;}
    finally{this.presenceSaving=false;}
  }
  async restoreCharacter(id){
    if(this.presenceSaving)throw Error('正在保存角色資料，請稍後');
    const c=this.context(),guard=this.contextGuard(c),{db,state}=this.getSnapshot(),entry=db.deletedCharacters?.[id];
    if(!entry)throw Error('找不到這份已刪除角色資料');
    if(state.characters[id])throw Error('角色 ID 已存在，無法還原');
    const before={deletedCharacters:db.deletedCharacters,manual:db.manual,locks:db.locks,pinned:db.pinned,presenceOverrides:db.presenceOverrides};
    db.deletedCharacters={...db.deletedCharacters};delete db.deletedCharacters[id];db.manual=[...db.manual];db.locks={...db.locks,[id]:clone(entry.locks??{})};db.pinned=db.pinned.filter(value=>value!==id);if(entry.pinned)db.pinned.push(id);
    db.presenceOverrides={...(db.presenceOverrides??{})};if(typeof entry.presenceOverride==='boolean')db.presenceOverrides[id]=entry.presenceOverride;
    const archived=entry.character,changed=this.addManual({version:1,characters:[{id,name:archived.name,aliases:archived.aliases,...(archived.template!==undefined?{template:archived.template}:{}),set:clone(archived.values),present:entry.automaticPresence??archived.present,reason:'使用者還原已刪除角色'}]});
    const staged=Object.fromEntries(Object.keys(before).map(key=>[key,db[key]]));this.presenceSaving=true;
    try{await this.persist(c,changed);guard();return true;}
    catch(error){for(const key of Object.keys(before))if(db[key]===staged[key]){if(before[key]===undefined)delete db[key];else db[key]=before[key];}this.invalidate();this.onChange();throw error;}
    finally{this.presenceSaving=false;}
  }
  async saveCharacter(update,locks,pinned,isNew,presenceMode){
    if(this.presenceSaving)throw Error('正在保存角色資料，請稍後');
    if(presenceMode!==undefined)this.presenceMode(presenceMode);
    const c=this.context(),guard=this.contextGuard(c),{db,state}=this.getSnapshot();
    // Editing an unrelated field must not convert the displayed scene state
    // into a durable presence event. New UI supplies a separate explicit mode.
    const edit={...update};if(presenceMode!==undefined)delete edit.present;
    if(isNew&&isDeletedCharacter(edit,db.deletedCharacters))throw Error('這個角色已刪除，請從「已刪除角色」還原後編輯');
    const verified=applyUpdate(state,db.schema,{version:1,characters:[edit]},{manual:true});
    if(isNew&&Object.hasOwn(state.characters,edit.id))throw Error('角色 ID 已存在');
    for(const key of Object.keys(locks))if(!db.schema.fields.some(f=>f.id===key))throw Error('鎖定欄位不存在');
    const before={seed:db.seed,manual:db.manual,locks:db.locks,pinned:db.pinned,presenceOverrides:db.presenceOverrides};
    db.seed={...db.seed,characters:{...db.seed.characters}};db.manual=[...db.manual];db.locks={...db.locks};
    if(isNew){db.seed.characters[edit.id]=clone(verified.state.characters[edit.id]);db.seed.characters[edit.id].present=false;}
    const durableUpdate={...edit,name:edit.name??verified.state.characters[edit.id].name};
    const changed=this.addManual({version:1,characters:[durableUpdate]});db.locks[edit.id]=clone(locks);
    db.pinned=db.pinned.filter(id=>id!==edit.id);if(pinned)db.pinned.push(edit.id);
    if(presenceMode!==undefined){db.presenceOverrides={...(db.presenceOverrides??{})};if(presenceMode==='auto')delete db.presenceOverrides[edit.id];else db.presenceOverrides[edit.id]=presenceMode==='present';}
    const staged=Object.fromEntries(Object.keys(before).map(key=>[key,db[key]]));
    this.presenceSaving=true;
    try{await this.persist(c,changed);guard();}
    catch(error){for(const key of Object.keys(before))if(db[key]===staged[key]){if(before[key]===undefined)delete db[key];else db[key]=before[key];}this.invalidate();this.onChange();throw error;}
    finally{this.presenceSaving=false;}
  }
  async applyModifierChanges(changes) {
    if (this.presenceSaving || this.scanner.pending?.committing) throw Error('正在保存角色資料，請稍後');
    if (!Array.isArray(changes) || !changes.length || changes.length > 300) throw Error('單次修改需包含 1～300 位角色');
    assertSafe(changes);
    const c = this.context(), guard = this.contextGuard(c);
    const {db, state, settings} = this.getSnapshot();
    if (settings.enabled === false) throw Error('角色信息已停用，請先啟用');

    const newFields = [], characters = [];
    for (const change of changes) {
      if (!change || typeof change !== 'object' || !safeId(change.id)) throw Error('角色 ID 不合法');
      if (change.values !== undefined && (!change.values || typeof change.values !== 'object' || Array.isArray(change.values) || Object.values(change.values).some(value=>value===undefined))) {
        throw Error('角色欄位需提供明確的值，清空欄位請使用 null');
      }
      const existing = Object.hasOwn(state.characters, change.id) ? state.characters[change.id] : null;
      if (!existing && (!change.id.startsWith('c_') || !change.name)) throw Error('新角色需要 c_ 開頭的 ID 與姓名');
      if (change.fields !== undefined) {
        if (!Array.isArray(change.fields)) throw Error('新增欄位格式錯誤');
        newFields.push(...change.fields);
      }
      // Keep an explicit name on every durable row so it can survive a later swipe
      // or deletion of the original message that introduced the character.
      const update = {id:change.id, name:change.rename ?? existing?.name ?? change.name,
        set:change.values ?? {}, reason:'使用者確認超級修改系統的修改'};
      for (const key of ['aliases','template','present']) if (Object.hasOwn(change, key)) update[key] = change[key];
      if (!existing && (isDeletedCharacter(change, db.deletedCharacters) || isDeletedCharacter(update, db.deletedCharacters))) throw Error('請先還原已刪除的角色');
      characters.push(update);
    }
    const schema = newFields.length ? validateSchema({...db.schema, fields:[...db.schema.fields, ...newFields]}) : db.schema;
    const payload = {version:1, characters};
    const verified = applyUpdate(state, schema, payload, {manual:true, includeHidden:true});
    const before = {schema:db.schema, manual:db.manual, locks:db.locks, presenceOverrides:db.presenceOverrides};
    const locks = {...db.locks}, overrides = {...db.presenceOverrides};
    for (const row of characters) {
      // A manual change to a locked field updates its locked value too. All
      // unrelated field locks and fixed presence choices retain their meaning.
      if (locks[row.id]) {
        const editedLocks = {...locks[row.id]};
        for (const key of Object.keys(row.set)) if (Object.hasOwn(editedLocks, key)) editedLocks[key] = verified.state.characters[row.id].values[key];
        locks[row.id] = editedLocks;
      }
      if (Object.hasOwn(row,'present')) delete overrides[row.id];
    }

    const staged = {schema, manual:[...db.manual], locks, presenceOverrides:overrides};
    this.presenceSaving = true;
    try {
      Object.assign(db, staged);
      const changed = this.addManual(payload);
      await this.persist(c, changed);
      guard();
      return true;
    } catch (error) {
      for (const key of Object.keys(before)) {
        if (db[key] !== staged[key]) continue;
        if (before[key] === undefined) delete db[key];
        else db[key] = before[key];
      }
      this.invalidate();
      this.onChange();
      throw error;
    } finally {
      this.presenceSaving = false;
    }
  }
  async saveSchema(schema){if(this.presenceSaving)throw Error('正在保存角色資料，請稍後');const c=this.context(),next=validateSchema(schema),db=this.db();
    // Configuration edits do not rewrite stored snapshots. Validate conversions against live data.
    const old=this.getSnapshot().state;
    for(const f of next.fields){const prev=db.schema.fields.find(p=>p.id===f.id);if(prev&&prev.type!==f.type)throw Error('不能直接變更既有欄位類型，請新增欄位');}
    for(const f of db.schema.fields)if(!next.fields.some(n=>n.id===f.id))throw Error('請使用停用欄位保留資料，不能直接刪除欄位 ID');
    validateState(old,next);db.schema=next;await this.persist(c);
  }
  async saveTemplate(schema){const c=this.context();this.settings().template=validateSchema(schema);await c.saveSettingsDebounced();this.onChange();}
  async saveSettings(settings){const c=this.context();this.getSnapshot();if(!Number.isFinite(settings.promptBudget)||settings.promptBudget<6000||settings.promptBudget>500000)throw Error('提示預算需介於 6000～500000 字元');c.extensionSettings[KEY]=clone(settings);await c.saveSettingsDebounced();await this.persist(c);}
  async importTemplate(schema){const next=validateSchema(schema),old=this.db().schema,merged=clone(old);
    for(const g of next.groups){const i=merged.groups.findIndex(x=>x.id===g.id);if(i<0)merged.groups.push(g);else merged.groups[i]=g;}
    for(const f of next.fields){const i=merged.fields.findIndex(x=>x.id===f.id);if(i<0)merged.fields.push(f);else merged.fields[i]=f;}
    await this.saveSchema(merged);
  }
  exportBackup(){const {db,state,result}=this.getSnapshot();return makeBackup(db,state,result.unlockedState);}
  validateImport(data){return validateBackup(data);}
  async importBackup(data){if(this.presenceSaving)throw Error('正在保存角色資料，請稍後');const valid=validateBackup(data),c=this.context();const changed=this.ensureIds(c),db=newDatabase(valid.schema);
    db.seed=valid.state;db.locks=valid.locks;db.pinned=valid.pinned;db.presenceOverrides=valid.presenceOverrides;db.deletedCharacters=valid.deletedCharacters;db.ignoredIds=c.chat.map(m=>m.extra.csb_uid);
    c.chatMetadata[KEY]=db;await this.persist(c,changed);
  }
  async importLegacy(source){if(this.presenceSaving)throw Error('正在保存角色資料，請稍後');const c=this.context(),s=this.getSnapshot(),converted=parseCSB21(source,s.db.schema,s.state);
    // Validate before schema or journal mutation, preserving existing data on malformed imports.
    applyUpdate(s.state,converted.schema,converted.payload,{manual:true});s.db.schema=converted.schema;
    const changed=this.addManual(converted.payload);await this.persist(c,changed);
  }
  legacyFromChat(){return this.context().chat.filter(m=>!m.is_user).map(m=>m.mes).join('\n');}
  promptInfo(){const {db,state,settings}=this.getSnapshot();const copy=clone(state);for(const c of Object.values(copy.characters))c.locked=Object.keys(db.locks[c.id]??{});
    return makePrompt(copy,db.schema,settings,{recentText:this.context().chat.slice(-4).map(m=>m.mes).join('\n'),pinned:db.pinned,presenceOverrides:db.presenceOverrides??{}});
  }
  scan(options){return this.scanner.run(options);}
  scanPreview(){return this.scanner.preview();}
  applyScan(token,selections){return this.scanner.apply(token,selections);}
  cancelScan(){this.scanner.cancel();}
  async rebuild(){this.invalidate();await this.persist();}
  async setInlineCards(enabled){if(typeof enabled!=='boolean')throw Error('正文顯示必須是布林值');await this.saveSettings({...this.settings(),inlineCards:enabled});return enabled;}
  mvu(){const m=this.adapter.getMvu?.();return m&&typeof m.getMvuData==='function'&&typeof m.replaceMvuData==='function'?m:null;}
  mvuStatus(){return this.mvu()?`已偵測到 MVU · ${this.mvuMessage}`:'未偵測到 MVU；內建變量功能可獨立使用。';}
  async pushMvu(){
    const m=this.mvu();if(!m)throw Error('未偵測到已啟動的 MVU');const c=this.context();if(!c.chat.length)throw Error('至少需要一則訊息才能同步到 MVU');
    const index=c.chat.length-1,swipe=c.chat[index].swipe_id??0,mes=c.chat[index].mes;
    const opts={type:'message',message_id:index};const previous=await m.getMvuData(opts);this.assertContext(c);
    if((c.chat[index]?.swipe_id??0)!==swipe||c.chat[index]?.mes!==mes)throw Error('回覆已變更，取消 MVU 同步');
    if(!previous||typeof previous!=='object'||!previous.stat_data||typeof previous.stat_data!=='object')throw Error('MVU 尚未初始化此訊息的 stat_data');
    const data=clone(previous);data.stat_data.csb=this.exportBackup();
    await m.replaceMvuData(data,opts);this.assertContext(c);this.mvuMessage='已同步角色資料';
  }
  async pullMvu(){
    const m=this.mvu();if(!m)throw Error('未偵測到已啟動的 MVU');const c=this.context();if(!c.chat.length)throw Error('沒有可讀取的 MVU 訊息');
    const data=await m.getMvuData({type:'message',message_id:c.chat.length-1});this.assertContext(c);
    if(this.presenceSaving)throw Error('正在保存角色資料，請稍後');
    const valid=validateBackup(data?.stat_data?.csb);
    // Pull as a manual, branch-local update; no unrelated MVU namespace is consumed.
    const merged=clone(this.db().schema);
    for(const g of valid.schema.groups)if(!merged.groups.some(x=>x.id===g.id))merged.groups.push(g);
    for(const f of valid.schema.fields){const old=merged.fields.find(x=>x.id===f.id);if(old&&old.type!==f.type)throw Error('MVU 模板與本地欄位類型衝突');if(!old)merged.fields.push(f);}
    const payload={version:1,scene:valid.state.scene,present:Object.values(valid.state.characters).filter(c=>c.present).map(c=>c.id),characters:Object.values(valid.state.characters).map(c=>({id:c.id,name:c.name,aliases:c.aliases,...(c.template!==undefined?{template:c.template}:{}),set:Object.fromEntries(Object.entries(c.values).filter(([key])=>!merged.fields.find(f=>f.id===key)?.hidden)),reason:'從 MVU 讀回'}))};
    applyUpdate(this.getSnapshot().state,merged,payload,{manual:true});this.db().schema=validateSchema(merged);this.db().presenceOverrides={...valid.presenceOverrides,...(this.db().presenceOverrides??{})};const changed=this.addManual(payload);await this.persist(c,changed);this.mvuMessage='已讀回角色資料（本地鎖定優先）';
  }
}
