import {clone} from './schema.js';

export const BRIDGE_VERSION = 1;
export const CHANGE_EVENT = 'csb:changed';

/** Match the host's story identity, including group and character avatar. */
export function characterStateScope(c) {
  if (!c) return '';
  const chatId = c.getCurrentChatId?.() ?? c.chatId;
  if (chatId === undefined || chatId === null || chatId === '') return '';
  return JSON.stringify([c.groupId ?? null, c.characters?.[c.characterId]?.avatar ?? c.characterId ?? null, chatId]);
}

/** Detached snapshots and chat-scoped operations on the owning controller. */
export function createCharacterStateBridge({context, snapshot, openEditor, openManager, openScanner, mountView, setInlineCards, setPresence, setCurrentPresence:changeCurrentPresence, deleteCharacter, restoreCharacter, applyModifierChanges, target = globalThis, onError = () => {}}) {
  let alive = true, signature;
  const listeners = new Set(), mounts = new Set();
  const stale = () => Object.assign(Error('角色狀態或對話已變動，請重新開啟角色資料。'), {code:'STALE'});
  function getSnapshot() {
    if (!alive) return null;
    const c = context(), scope = characterStateScope(c);
    if (!scope || !c?.chatMetadata || !Array.isArray(c.chat)) return null;
    const current = snapshot();
    const now = context();
    if (!alive || characterStateScope(now) !== scope || now.chatMetadata !== c.chatMetadata || now.chat !== c.chat) throw stale();
    return clone({scope, revision:current.revision??0, enabled:current.settings?.enabled !== false, inlineCards:current.settings?.inlineCards !== false,
      schema:current.db.schema, state:current.state, locks:current.db.locks ?? {}, pinned:current.db.pinned ?? [], presenceOverrides:current.db.presenceOverrides ?? {}, deletedCharacters:current.db.deletedCharacters ?? {}});
  }
  function edit(id, {scope:expectedScope} = {}) {
    const c = context(), current = getSnapshot();
    if (!alive || !current || (expectedScope !== undefined && current.scope !== expectedScope)) throw stale();
    if (!current.enabled) throw Error('角色狀態工坊已停用，請先啟用後再編輯。');
    if (typeof id !== 'string' || !Object.hasOwn(current.state.characters, id)) throw Error('找不到這個角色，請重新讀取角色資料。');
    if (context().chatMetadata !== c.chatMetadata || context().chat !== c.chat || characterStateScope(context()) !== current.scope) throw stale();
    openEditor(id, {scope:current.scope, metadata:c.chatMetadata, chat:c.chat});
    return true;
  }
  function getRevision(){if(!alive)return '';const c=context(),scope=characterStateScope(c);if(!scope||!c?.chatMetadata||!Array.isArray(c.chat))return '';const current=snapshot();if(characterStateScope(context())!==scope||context().chatMetadata!==c.chatMetadata)throw stale();return `${scope}:${current.revision??JSON.stringify([current.db.schema,current.state,current.settings])}`;}
  function subscribe(listener) {
    if (!alive) return () => {};
    if (typeof listener !== 'function') throw TypeError('狀態訂閱者必須是函式');
    listeners.add(listener);
    return () => listeners.delete(listener);
  }
  function manage({scope:expectedScope} = {}) {
    const current = getSnapshot();
    if (!current || (expectedScope !== undefined && current.scope !== expectedScope)) throw stale();
    if (typeof openManager !== 'function') throw Error('目前環境無法開啟角色管理介面。');
    openManager({scope:current.scope});
    return true;
  }
  function scan(options={}) {
    const current=getSnapshot();
    if(!current||(options.scope!==undefined&&options.scope!==current.scope))throw stale();
    if(!current.enabled)throw Error('角色信息已停用，請先啟用');
    if(typeof openScanner!=='function')throw Error('請更新 CSB 至 1.2.0 以使用掃描與 AI 填表');
    openScanner({...options,scope:current.scope});return true;
  }
  function notify() {
    if (!alive) return false;
    const next=getRevision();
    if (signature === next) return false;
    signature = next;
    const detail = Object.freeze({scope:characterStateScope(context())});
    for (const listener of [...listeners]) { try { listener(detail); } catch (error) { onError(error); } }
    if (typeof target?.dispatchEvent === 'function' && typeof target?.CustomEvent === 'function') {
      target.dispatchEvent(new target.CustomEvent(CHANGE_EVENT, {detail}));
    }
    return true;
  }
  async function setInline(enabled,{scope:expectedScope}={}){const current=getSnapshot();if(!current||(expectedScope!==undefined&&current.scope!==expectedScope))throw stale();if(typeof setInlineCards!=='function')throw Error('目前環境未提供正文顯示設定');if(typeof enabled!=='boolean')throw TypeError('正文顯示必須是布林值');return setInlineCards(enabled,{scope:current.scope});}
  async function setCurrentPresence(id,mode,{scope:expectedScope,revision:expectedRevision}={}){
    const c=context(),metadata=c?.chatMetadata,chat=c?.chat,current=getSnapshot();
    if(!current||(expectedScope!==undefined&&current.scope!==expectedScope)||(expectedRevision!==undefined&&current.revision!==expectedRevision))throw stale();
    if(!current.enabled)throw Error('角色信息已停用，請先啟用');
    if(typeof id!=='string'||!Object.hasOwn(current.state.characters,id))throw Error('找不到這個角色，請重新讀取角色資料');
    if(!['auto','present','absent'].includes(mode))throw TypeError('在場設定格式錯誤');
    if(typeof setPresence!=='function')throw Error('目前版本未提供在場設定，請更新角色信息');
    const value=await setPresence(id,mode,{scope:current.scope,revision:current.revision});
    if(!alive||context()?.chatMetadata!==metadata||context()?.chat!==chat||characterStateScope(context())!==current.scope)throw stale();
    notify();return value;
  }
  function mount(container,options={}){const current=getSnapshot();if(!current||(options.scope!==undefined&&current.scope!==options.scope))throw stale();if(typeof mountView!=='function')throw Error('目前環境未提供內嵌角色信息');const view=mountView(container,api,options);const wrapped={refresh:()=>view.refresh(),dispose(){view.dispose();mounts.delete(wrapped);}};mounts.add(wrapped);return wrapped;}
  async function mutateCharacter(action,id,value,options={}){
    const c=context(),current=getSnapshot();
    if(!current||(options.scope!==undefined&&current.scope!==options.scope)||(options.revision!==undefined&&current.revision!==options.revision))throw stale();
    if(!current.enabled)throw Error('角色信息已停用，請先啟用');
    const collection=action===restoreCharacter?current.deletedCharacters:current.state.characters;
    if(typeof id!=='string'||!Object.hasOwn(collection,id))throw Error('找不到這個角色，請重新讀取角色資料');
    if(typeof action!=='function')throw Error('目前版本未提供這個角色操作，請更新插件');
    const result=await action(id,value);
    if(!alive||context()?.chatMetadata!==c.chatMetadata||context()?.chat!==c.chat||characterStateScope(context())!==current.scope)throw stale();
    notify();return result;
  }
  const api = Object.freeze({apiVersion:BRIDGE_VERSION,runtimeVersion:'1.7.0',getSnapshot,getRevision,openEditor:edit,openManager:manage,openScanner:scan,subscribe,mount,setInlineCards:setInline,setPresence:setCurrentPresence,
    async applyModifierChanges(changes, {scope, revision} = {}) {
      const c = context(), metadata = c?.chatMetadata, chat = c?.chat, current = getSnapshot();
      if (!current || scope !== current.scope || revision !== current.revision) throw stale();
      if (!current.enabled) throw Error('角色信息已停用，請先啟用');
      if (typeof applyModifierChanges !== 'function') throw Error('請更新角色信息以使用超級修改系統');
      const result = await applyModifierChanges(changes);
      const now = context();
      if (!alive || now?.chatMetadata !== metadata || now?.chat !== chat || characterStateScope(now) !== scope) throw stale();
      notify();
      return result;
    },
    setCurrentPresence(id,present,options={}){if(typeof present!=='boolean')throw TypeError('目前在場必須是布林值');return mutateCharacter(changeCurrentPresence,id,present,options);},
    deleteCharacter:(id,options={})=>mutateCharacter(deleteCharacter,id,undefined,options),
    restoreCharacter:(id,options={})=>mutateCharacter(restoreCharacter,id,undefined,options)});
  return {api, notify, dispose() {alive=false;for(const view of [...mounts])view.dispose();mounts.clear();listeners.clear();signature=undefined;}};
}
