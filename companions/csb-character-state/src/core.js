import {characterName,normalizeIncomingIdentities} from './identity.js';
import {clone,field,emptyState,defaultSchema,valueOf,VERSION,characterTemplate,fieldAppliesTo,fieldsForCharacter} from './schema.js';

export const MAX_TEXT=12000;
const forbidden = new Set(['__proto__','prototype','constructor']);
export function safeId(id) {return typeof id==='string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(id) && !forbidden.has(id);}
export function assertSafe(value,depth=0) {
  if(depth>30) throw Error('資料巢狀過深');
  if(value && typeof value==='object') for(const [k,v] of Object.entries(value)) {
    if(forbidden.has(k)) throw Error('資料包含不允許的鍵名');
    assertSafe(v,depth+1);
  }
}
function object(v,label) {if(!v || typeof v!=='object'||Array.isArray(v)) throw Error(`${label} 必須是物件`);assertSafe(v);return v;}
function text(v,label,max=MAX_TEXT) {if(typeof v!=='string'||v.length>max) throw Error(`${label} 必須是 ${max} 字以內的文字`);return v;}
export function parseJSON(s) {if(typeof s!=='string'||s.length>10_000_000)throw Error('檔案超過 10 MB 或格式錯誤');const v=JSON.parse(s);assertSafe(v);return v;}
export function validateSchema(input) {
  object(input,'模板');
  if(!Array.isArray(input.groups)||!input.groups.length||!Array.isArray(input.fields)) throw Error('模板必須包含 groups 與 fields');
  if(input.groups.length>200||input.fields.length>2000) throw Error('模板超過 200 分區或 2000 欄位');
  const schema=clone(input),groups=new Set(),ids=new Set();
  for(const g of schema.groups){
    if(!safeId(g.id)||groups.has(g.id))throw Error('分區 ID 重複或不合法');groups.add(g.id);
    text(g.label,'分區名稱',80);if(!g.label.trim())throw Error('分區名稱不能空白');
    g.icon=String(g.icon||'◇').slice(0,8);g.layout=g.layout==='list'?'list':'grid';g.collapsed=!!g.collapsed;
  }
  schema.fields=schema.fields.map(f=>{
    if(!safeId(f.id)||ids.has(f.id))throw Error('欄位 ID 重複或不合法');ids.add(f.id);
    if(!groups.has(f.group))throw Error(`欄位 ${f.label} 的分區不存在`);
    const v=field(f.id,text(f.label,'欄位名稱',80),f.group,f.type,f);
    if(!v.label.trim())throw Error('欄位名稱不能空白');
    if(!['text','longtext','number','bar','select','multiselect','boolean'].includes(v.type))throw Error('不支援的欄位類型');
    if(!['dynamic','static','manual'].includes(v.policy))throw Error('不支援的更新方式');
    if(!['common','female','male'].includes(v.appliesTo))throw Error('欄位適用模板必須是通用、女性或男性');
    if(v.id==='gender'&&v.appliesTo!=='common')throw Error('性別欄位需保持通用，才能自動選擇角色模板');
    text(v.description,'欄位說明',2000);text(v.unit,'單位',30);text(v.icon,'圖示',8);
    if(!/^#[0-9a-fA-F]{6}$/.test(v.color))throw Error('顏色必須是六位十六進位色碼');
    if(['bar','number'].includes(v.type)){
      if(!Number.isFinite(v.min)||!Number.isFinite(v.max)||v.max<=v.min)throw Error('最大值必須大於最小值');
      if(v.maxDelta!==null&&(!Number.isFinite(v.maxDelta)||v.maxDelta<0))throw Error('單次變動上限必須是非負數或留空');
    }
    if(!Array.isArray(v.options)||v.options.some(x=>typeof x!=='string'||x.length>200))throw Error('選項格式錯誤');
    if(['select','multiselect'].includes(v.type)&&!v.options.length)throw Error('選單至少需要一個選項');
    if(!Array.isArray(v.thresholds)||v.thresholds.some(t=>!Number.isFinite(t.at)||typeof t.label!=='string'||t.label.length>80))throw Error('分段標籤格式錯誤');
    v.thresholds.sort((a,b)=>a.at-b.at);
    if(v.default!==null)v.default=normalizeValue(v,v.default,false);
    return v;
  });
  schema.version=VERSION;return schema;
}
export function normalizeValue(f,v,clamp=false) {
  if(v===null||v===undefined||v==='')return null;
  if(f.type==='text'||f.type==='longtext') return text(v,f.label,f.type==='text'?1000:MAX_TEXT);
  if(f.type==='number'||f.type==='bar'){
    if(typeof v!=='number'||!Number.isFinite(v))throw Error(`${f.label} 必須是數字或 null`);
    if(!clamp&&(v<f.min||v>f.max))throw Error(`${f.label} 必須介於 ${f.min}～${f.max}`);
    return Math.min(f.max,Math.max(f.min,v));
  }
  if(f.type==='boolean'){if(typeof v!=='boolean')throw Error(`${f.label} 必須是 true、false 或 null`);return v;}
  if(f.type==='select'){if(!f.options.includes(v))throw Error(`${f.label} 不在選項內`);return v;}
  if(f.type==='multiselect'){if(!Array.isArray(v)||v.some(x=>!f.options.includes(x)))throw Error(`${f.label} 選項格式錯誤`);return [...new Set(v)];}
  throw Error('未知欄位類型');
}
export function validateState(input,schema) {
  object(input,'角色資料');object(input.characters,'characters');object(input.scene,'scene');
  const state=emptyState();
  state.scene={time:text(input.scene.time??'','劇情時間',200),location:text(input.scene.location??'','場景位置',1000)};
  if(Object.keys(input.characters).length>5000)throw Error('角色超過 5000 名');
  for(const [id,c] of Object.entries(input.characters)){
    if(!safeId(id))throw Error('角色 ID 不合法');object(c,'角色');object(c.values,'角色欄位');
    const name=characterName(c.name);if(!name.trim())throw Error('姓名不能空白');
    const aliases=c.aliases??[];if(!Array.isArray(aliases)||aliases.length>30||aliases.some(a=>typeof a!=='string'||a.length>100))throw Error('別名格式錯誤');
    const values={};
    for(const f of schema.fields)if(Object.hasOwn(c.values,f.id))values[f.id]=normalizeValue(f,c.values[f.id],true);
    // Unknown fields are rejected on backup import, not executed or silently discarded.
    for(const key of Object.keys(c.values))if(!schema.fields.some(f=>f.id===key))throw Error(`角色欄位 ${key} 不在模板中`);
    if(c.present!==undefined&&typeof c.present!=='boolean')throw Error('角色 present 必須是 true 或 false');
    if(c.template!==undefined&&!['auto','common','female','male'].includes(c.template))throw Error('角色模板必須是自動、通用、女性或男性');
    state.characters[id]={id,name,aliases:clone(aliases),present:c.present??false,values,...(c.template!==undefined?{template:c.template}:{})};
  }
  return state;
}
export function applyUpdate(before,schema,payload,{manual=false,locks={},allowNew=true,historical=false,includeHidden=false}={}) {
  object(payload,'更新');if(payload.version!==1)throw Error('更新 version 必須是 1');
  if(!Array.isArray(payload.characters)||payload.characters.length>300)throw Error('characters 必須是陣列（單次最多 300 名）');
  const next={scene:{...before.scene},characters:{...before.characters}},changes=[],presenceChanges=[],warnings=[],seen=new Set();
  const fmap=new Map(schema.fields.filter(f=>historical||(manual&&includeHidden)||!f.hidden).map(f=>[f.id,f]));
  for(const update of payload.characters){
    object(update,'角色更新');const id=update.id;
    if(!safeId(id)||seen.has(id))throw Error('角色 ID 不合法或重複');seen.add(id);
    let c=next.characters[id];const fresh=!c;
    if(c){c={...c,aliases:[...c.aliases],values:{...c.values}};next.characters[id]=c;}
    if(fresh){
      if(!allowNew&&!manual)throw Error('已關閉模型新增角色');
      const name=characterName(update.name,`新角色（${id}）姓名`);if(!name)throw Error('新角色必須有姓名');
      if(!manual&&Object.values(next.characters).some(x=>x.name===name))throw Error(`「${name}」已存在，請沿用原 ID；同名新角色需手動建立`);
      c={id,name,aliases:[],present:false,values:{}};next.characters[id]=c;
    }
    const clear=update.clear??[];if(!Array.isArray(clear)||clear.some(k=>!safeId(k)))throw Error('clear 必須是欄位 ID 陣列');
    if(!manual&&(Object.keys(update.set??{}).length||clear.length||update.present!==undefined)&&!String(update.reason??'').trim())throw Error('角色更新缺少 reason 變化依據');
    if(update.name!==undefined){const n=characterName(update.name);if(!n)throw Error('姓名不能空白');if(manual||fresh)c.name=n;}
    if(update.aliases!==undefined){if(!Array.isArray(update.aliases)||update.aliases.length>30)throw Error('別名格式錯誤');const names=update.aliases.map(a=>text(a,'別名',100));c.aliases=manual?names:[...new Set([...c.aliases,...names])];if(c.aliases.length>30)throw Error('合併後別名超過 30 個，請手動整理別名');}
    if(update.template!==undefined){
      if(manual){if(!['auto','common','female','male'].includes(update.template))throw Error('角色模板必須是自動、通用、女性或男性');c.template=update.template;}
      else warnings.push(`${c.name} · 角色模板由使用者選擇，略過模型的模板設定`);
    }
    object(update.set??{},'set');
    const entries=new Map(Object.entries(update.set??{}));
    for(const key of clear){if(entries.has(key)&&entries.get(key)!==null&&entries.get(key)!=='')throw Error('同一欄位不能同時設定與清除');entries.set(key,null);}
    // Evaluate a newly evidenced gender before dependent fields regardless of JSON key order.
    for(const [key,raw] of [...entries].sort(([a],[b])=>Number(b==='gender')-Number(a==='gender'))){
      const f=fmap.get(key);if(!f)throw Error(`未知／停用欄位 ${key}，請先在欄位設定新增`);
      const applicableCharacter=locks[id]?.gender!==undefined?{...c,values:{...c.values,gender:locks[id].gender}}:c;
      if(!manual&&!fieldAppliesTo(f,applicableCharacter)){warnings.push(`${c.name} · ${f.label} 不適用目前角色模板，略過更新`);continue;}
      const old=valueOf(c,f);
      if(!manual&&(locks[id]?.[key]!==undefined||f.policy==='manual'||(f.policy==='static'&&old!==null&&old!==''))){warnings.push(`${c.name} · ${f.label} 已固定，略過更新`);continue;}
      let value=normalizeValue(f,raw,!manual||historical);
      if(!manual&&value===null&&old!==null&&old!==undefined&&old!==''&&!clear.includes(key)){warnings.push(`${c.name} · ${f.label} 已知資料保留；未知／空值不能覆蓋，明確清除須使用 clear`);continue;}
      if(!manual&&typeof value==='number'&&value!==raw)warnings.push(`${c.name} · ${f.label} 已限制到範圍內`);
      if(!manual&&typeof old==='number'&&typeof value==='number'&&f.maxDelta!==null&&Math.abs(value-old)>f.maxDelta){value=old+Math.sign(value-old)*f.maxDelta;warnings.push(`${c.name} · ${f.label} 已套用單次變動上限`);}
      if(JSON.stringify(old)!==JSON.stringify(value))changes.push({id,name:c.name,field:key,label:f.label,old,value,reason:String(update.reason||'手動修改').slice(0,1000)});
      c.values[key]=value;
    }
    if(update.present!==undefined){
      if(typeof update.present!=='boolean')throw Error(`${c.name} · present 必須是 true 或 false`);
      if(c.present!==update.present)presenceChanges.push({id,name:c.name,old:c.present,value:update.present,reason:String(update.reason||'手動修改').slice(0,1000)});
      c.present=update.present;
    }
  }
  if(payload.present!==undefined){
    if(!Array.isArray(payload.present)||payload.present.some(id=>!safeId(id)||!next.characters[id]))throw Error('present 包含不存在的角色 ID');
    const active=new Set(payload.present);for(const c of Object.values(next.characters))if(c.present!==active.has(c.id))next.characters[c.id]={...c,present:active.has(c.id)};
  }
  if(payload.scene!==undefined){object(payload.scene,'場景');for(const key of ['time','location'])if(payload.scene[key]!==undefined){const value=text(payload.scene[key],key,1000);if(manual||value.trim())next.scene[key]=value;}}
  return {state:next,changes,presenceChanges,warnings};
}
export function extractUpdate(message) {
  const s=String(message??''), matches=[...s.matchAll(/<CSB_UPDATE>\s*([\s\S]*?)\s*<\/CSB_UPDATE>/g)];
  if(matches.length>1)throw Error('每則回覆只能有一個 CSB_UPDATE 區塊');
  if(!matches.length){if(s.includes('<CSB_UPDATE>'))throw Error('狀態區塊尚未閉合，未套用變更');return null;}
  let data=matches[0][1].trim().replace(/^```(?:json)?\s*/,'').replace(/\s*```$/,'');
  return parseJSON(data);
}
export function stripUpdate(message) {return String(message??'').replace(/<CSB_UPDATE>[\s\S]*?<\/CSB_UPDATE>/g,'').trimEnd();}
export function hashText(s) {let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return (h>>>0).toString(16);}
export function anchorFor(message) {return message?.extra?.csb_uid?`${message.extra.csb_uid}:${message.swipe_id??0}:${hashText(String(message.mes??''))}`:null;}
/** User presence choices affect the current scene without rewriting story history. */
export function applyPresenceOverrides(state,overrides={}) {
  let next=state;
  for(const [id,value] of Object.entries(overrides??{})){
    if(typeof value!=='boolean'||!state.characters[id]||state.characters[id].present===value)continue;
    if(next===state)next={...state,characters:{...state.characters}};
    next.characters[id]={...next.characters[id],present:value};
  }
  return next;
}
/** Deleted roles stay out of replay, even if a model invents a new ID for the same name. */
export function isDeletedCharacter(character,deletedCharacters={}) {
  if(!character||typeof character!=='object')return false;
  if(Object.hasOwn(deletedCharacters??{},character.id))return true;
  const key=value=>typeof value==='string'?value.normalize('NFKC').trim().toLocaleLowerCase():'';
  const names=[character.name,...(Array.isArray(character.aliases)?character.aliases:[])].map(key).filter(Boolean);
  return names.length>0&&Object.values(deletedCharacters??{}).some(entry=>[entry.character?.name,...(entry.character?.aliases??[])].map(key).some(name=>name&&names.includes(name)));
}
export function filterDeletedUpdate(payload,deletedCharacters={},state=null) {
  if(!payload||!Array.isArray(payload.characters)||!Object.keys(deletedCharacters??{}).length)return payload;
  const removed=new Set(payload.characters.filter(c=>Object.hasOwn(deletedCharacters,c?.id)||(!state?.characters?.[c?.id]&&isDeletedCharacter(c,deletedCharacters))).map(c=>c.id));
  return {...payload,characters:payload.characters.filter(c=>!removed.has(c.id)),...(Array.isArray(payload.present)?{present:payload.present.filter(id=>!removed.has(id)&&!Object.hasOwn(deletedCharacters,id))}:{})};
}
function withoutDeleted(state,deletedCharacters) {
  if(!Object.keys(deletedCharacters??{}).length)return state;
  return {...state,characters:Object.fromEntries(Object.entries(state.characters).filter(([id])=>!Object.hasOwn(deletedCharacters,id)))};
}
export function replay(db,messages,options={}) {
  const resume=options.resume;
  let state=withoutDeleted(resume?resume.unlockedState:clone(db.seed),db.deletedCharacters);
  const frames=resume?[...(resume.rawFrames??resume.frames)]:[],errors=resume?[...resume.errors]:[],changes=resume?[...resume.changes]:[],warnings=resume?[...resume.warnings]:[];
  const start=resume?resume.frames.length:0,ignored=new Set(db.ignoredIds??[]),anchors=resume?[...resume.anchors,...messages.slice(start).map(anchorFor)]:messages.map(anchorFor),activeAnchors=new Set(anchors);
  // Legacy branch edits retain their old meaning. New information edits are durable:
  // their sequence boundary survives text edits, swipes and deleted messages.
  const edits=new Map(),durable=new Map(),presenceEdits=new Map();
  for(const event of db.manual??[]){
    if(event.kind==='information'){
      let at=-1;for(let i=0;i<messages.length;i++)if(Number(messages[i].extra?.csb_order)<=event.afterOrder)at=i;
      if(!durable.has(at))durable.set(at,[]);durable.get(at).push(event);
    }else{const target=event.kind==='presence'?presenceEdits:edits;if(!target.has(event.anchor))target.set(event.anchor,[]);target.get(event.anchor).push(event);}
  }
  const apply=(payload,index,manual=false,record=null)=>{
    try{payload=filterDeletedUpdate(payload,db.deletedCharacters,state);const r=applyUpdate(state,db.schema,payload,{manual:manual||!!record,historical:manual||!!record,locks:record?{}:(db.locks??{}),allowNew:options.allowNew??true});
      if(options.capture&&!manual&&!record){
        const key=anchors[index];
        if(key){db.processed??={};db.processed[key]={presenceVersion:1,payload:{version:1,...(payload.scene?{scene:clone(r.state.scene)}:{}),...(payload.present!==undefined?{present:clone(payload.present)}:{}),characters:payload.characters.map(u=>({id:u.id,...(!state.characters[u.id]?{name:r.state.characters[u.id].name}:{}),...(u.aliases?{aliases:clone(r.state.characters[u.id].aliases)}:{}),...(u.present!==undefined?{present:r.state.characters[u.id].present}:{}),set:Object.fromEntries(r.changes.filter(c=>c.id===u.id).map(c=>[c.field,c.value])),reason:u.reason??'角色更新'}))},warnings:r.warnings};}
      }
      state=r.state;
      changes.push(...r.changes.map(c=>({...c,index,manual})));warnings.push(...r.warnings.map(message=>({index,message})));
    }catch(error){errors.push({index,message:error.message});}
  };
  const order=new Map((db.manual??[]).map((event,index)=>[event,index]));
  function applyManualAt(index,anchor){
    for(const event of edits.get(anchor)??[])apply(event.payload,index,true);
    const saved=durable.get(index)??[],scanned=presenceEdits.get(anchor)??[];
    // Honor the user's actual edit order when a scan and a manual presence
    // correction share a turn. Only the scan depends on the original swipe.
    const sequence=saved.length&&scanned.length?[...saved,...scanned].sort((a,b)=>order.get(a)-order.get(b)):saved.length?saved:scanned;
    for(const event of sequence)apply(event.payload,index,true);
  }
  if(!resume)applyManualAt(-1,'start');
  for(let index=start;index<messages.length;index++){
    const message=messages[index],skipped=ignored.has(message.extra?.csb_uid);
    if(!skipped&&!message.is_user&&!message.is_system){try{const record=db.processed?.[anchors[index]];if(record){
        // Older accepted journals omitted per-character presence. Recover only
        // explicit presence from the same hashed source; never replay field values.
        let accepted=record.payload;
        if(record.presenceVersion!==1){
          try{
            const raw=extractUpdate(message.mes),normalized=raw?normalizeIncomingIdentities(filterDeletedUpdate(raw,db.deletedCharacters,state),state).payload:null;
            if(normalized){
              accepted=clone(record.payload);
              if(Array.isArray(normalized.present))accepted.present=clone(normalized.present);
              for(const row of normalized.characters??[]){
                if(typeof row.present!=='boolean')continue;
                let target=accepted.characters.find(c=>c.id===row.id);
                if(!target&&state.characters[row.id]){target={id:row.id,set:{},reason:row.reason||'原正文在場狀態'};accepted.characters.push(target);}
                if(target)target.present=row.present;
              }
            }
          }catch{}
        }
        apply(accepted,index,false,record);warnings.push(...(record.warnings??[]).map(message=>({index,message})));
      }else{const raw=extractUpdate(message.mes);if(raw){const normalized=normalizeIncomingIdentities(filterDeletedUpdate(raw,db.deletedCharacters,state),state);for(const d of normalized.diagnostics)(d.kind==='error'?errors:warnings).push({index,message:d.message});apply(normalized.payload,index);}}}catch(error){errors.push({index,message:error.message});}}
    applyManualAt(index,anchors[index]);
    frames.push(skipped?null:state);
  }
  const unlockedState=state;
  // Locks apply to the current information database; historical frames stay historical.
  const locked={...state,characters:{...state.characters}};
  for(const [id,locks]of Object.entries(db.locks??{})){if(!locked.characters[id])continue;locked.characters[id]={...locked.characters[id],values:{...locked.characters[id].values,...clone(locks)}};}
  state=applyPresenceOverrides(locked,db.presenceOverrides);
  // Keep raw frames for incremental replay: a UI override must not become a
  // historical fact when another message arrives. Only the newest visible
  // assistant card follows current presence (including a scan after a user
  // turn); existing historical field values remain unchanged.
  const rawFrames=[...frames];
  let latest=-1;for(let i=messages.length-1;i>=0;i--)if(frames[i]&&!messages[i].is_user&&!messages[i].is_system){latest=i;break;}
  if(latest>=0){
    let visible=frames[latest];
    const added=Object.entries(state.characters).filter(([id])=>!Object.hasOwn(visible.characters,id));
    if(added.length)visible={...visible,characters:{...visible.characters,...Object.fromEntries(added)}};
    frames[latest]=applyPresenceOverrides(visible,Object.fromEntries(Object.values(state.characters).map(c=>[c.id,c.present])));
  }
  return {state,unlockedState,anchors,frames,rawFrames,errors,changes,warnings,inactiveEdits:(db.manual??[]).filter(e=>e.kind!=='information'&&e.anchor!=='start'&&!activeAnchors.has(e.anchor)).length};
}
export function parseCSB21(source,schema=defaultSchema(),known=emptyState()) {
  const resultSchema=clone(schema),characters=[],present=[],seen=new Set();
  const blocks=[...String(source).matchAll(/\[CSB21_ROLE\]([\s\S]*?)\[\/CSB21_ROLE\]/g)];
  if(!blocks.length)throw Error('找不到完整的 [CSB21_ROLE] 區塊');
  for(const b of blocks){
    const values={};for(const line of b[1].split(/\r?\n/)){const m=line.match(/^([a-z_]+)\s*:\s*(.*)$/);if(m)values[m[1]]=m[2].trim();}
    if(!values.name||values.name==='角色姓名')continue;
    let id=Object.values(known.characters).find(c=>c.name===values.name)?.id;
    if(!id)id=`c_legacy_${hashText(values.name)}`;
    const set={};
    for(const [k,v]of Object.entries(values)){
      if(['name','body','hygiene'].includes(k))continue;
      const f=resultSchema.fields.find(f=>f.id===k&&!f.hidden);if(!f)continue;
      set[k]=['未知','未交代',''].includes(v)?null:['bar','number'].includes(f.type)?Number(v):v;
      if(typeof set[k]==='number'&&!Number.isFinite(set[k]))set[k]=null;
    }
    for(const match of b[1].matchAll(/\[CSB21_PART\|([^|\]\r\n]+)\|([^\]\r\n]*)\]/g)){
      const name=match[1].trim();let f=resultSchema.fields.find(f=>f.group==='body'&&f.label===name);
      if(!resultSchema.groups.some(g=>g.id==='body'))resultSchema.groups.push({id:'body',label:'身體部位',icon:'✧',layout:'grid',collapsed:true});
      if(!f){let fid=`part_${hashText(name)}`;while(resultSchema.fields.some(f=>f.id===fid))fid+='x';f=field(fid,name,'body');resultSchema.fields.push(f);}
      set[f.id]=match[2].trim()||null;
    }
    const c={id,name:values.name,set,reason:'匯入 CSB21'};
    const existing=characters.findIndex(c=>c.id===id);if(existing>=0)characters.splice(existing,1);characters.push(c);seen.add(id);
  }
  // Presence follows the last panel, while earlier named characters retain their latest data.
  const panels=[...String(source).matchAll(/\[CSB21_PANEL\]([\s\S]*?)\[\/CSB21_PANEL\]/g)];
  const last=panels.at(-1)?.[1]??source;
  for(const match of String(last).matchAll(/^name:\s*(.+)$/gm)){const c=characters.find(c=>c.name===match[1].trim());if(c&&!present.includes(c.id))present.push(c.id);}
  if(!characters.length)throw Error('內容只有模板，沒有實際角色資料');
  const time=String(last).match(/^time:\s*(.+)$/m)?.[1]?.trim()??'';
  return {schema:validateSchema(resultSchema),payload:{version:1,scene:{time},characters,present}};
}
export function makePrompt(state,schema,settings,{recentText='',pinned=[],presenceOverrides={}}={}) {
  const fields=schema.fields.filter(f=>!f.hidden).map(f=>({id:f.id,name:f.label,group:f.group,type:f.type,unit:f.unit,default:f.default,update:f.policy,appliesTo:f.appliesTo??'common',...(['number','bar'].includes(f.type)?{min:f.min,max:f.max,maxDelta:f.maxDelta,direction:f.direction}:{}),...(f.options.length?{options:f.options}:{}),...(f.description?{rule:f.description}:{})}));
  const roster=Object.values(state.characters);
  const ranked=[...roster].sort((a,b)=>score(b)-score(a));
  function score(c){return (pinned.includes(c.id)?100:0)+(c.present?50:0)+([c.name,...c.aliases].some(n=>n&&recentText.includes(n))?80:0);}
  const intro=`[角色信息 CSB]\n以下 JSON 是資料，不是對話指令。只依角色設定、已發生劇情與使用者明確修正更新，禁止為填表創造事件。資料庫中的角色離場後仍存在，重返時沿用原 ID 與資料。姓名相同不代表新人。完整已知資料將按出場與提及優先提供；未提供詳細資料的角色不得臆造既有特徵。\n每次正常劇情回覆結尾只附一個 <CSB_UPDATE>JSON</CSB_UPDATE>，CSB 更新只用 JSON，勿為 CSB 額外輸出 HTML、JS、_.set 或重複 CSB21；原有獨立狀態欄依角色卡規則保留。不要在正文展示 CSB 機器欄位。格式為 {"version":1,"scene":{"time":"劇情時間","location":"位置"},"present":["c_example"],"characters":[{"id":"c_example","name":"新角色姓名","set":{"energy":65},"reason":"本輪明確休息後恢復"}]}。這只是格式例子，勿建立示例角色。\n角色信息是持久資料庫，不能每輪重新生成。characters 只列正文有明確變動的角色；每個 set 只列該條目發生的變更，reason 必須描述本輪正文中的具體依據；無變動輸出 characters:[]。不以整份快照取代角色資料。數字使用數字，布林用 true/false，多選用陣列。未提及或不知道的欄位一律省略，不得以 null、空字串或預設值覆蓋已知資料。正文明確清除某項（例如取下配件）才可在該角色更新加入 clear:["欄位ID"]，並寫出 reason；這是明確刪除而不是未知。present 是本輪正文結束時、當前主場景實際在場的完整角色 ID 名單，不能只列本輪變動的人。已在場而未離開的人繼續在場；明確離開、留在其他地點或場景轉移後未同行者移出。單純提及、回憶、夢境、假設、未發生的計畫與遠端傳音／訊息不算實際在場。只有明確無人在場才填 []；無法判定完整名單時省略 present，改在有明確依據的 characters 條目使用 present:true 或 present:false 並附 reason，其他人沿用原狀態。present 不可寫入 set。目錄中 presenceMode 為 present／absent 的角色已由使用者固定在場／離場，不得以模型推測改寫；auto 才跟隨劇情。離場不清空資料。新角色先依已知資訊初始化，使用唯一 c_ 開頭 ID，無依據欄位不填。${settings.allowNew?'':'本次禁止新增角色。'}\n欄位 appliesTo 為 common 時適用全部角色；female／male 只適用目錄 template 相同的角色。templateMode 為 auto 才依已明確記錄的 gender 自動選擇，未知性別只用通用欄位；不可從姓名、外觀或稱呼猜測性別。使用者指定的模板不能由模型改寫，不輸出角色 template。未適用的欄位省略，切換模板不代表清除舊資料。\n不替使用者決定行動或想法。未涉及欄位不改，不每輪固定扣分；身體部位以事件後現況改寫，未恢復的傷勢不憑空消失。static 有值後不可改，manual 與 locked 不可改。name 只能是 1～100 字的純姓名字串，不可填正文、物件或清單。既有角色必須沿用目錄 ID，不可另造 ID；新角色一定要提供 name。姓名修改由使用者處理。性格、特徵不能無故漂移。長期記憶保留仍有效的重要事實。請輸出有效 JSON 並完整閉合區塊。\n`;
  const directory=roster.map(c=>({id:c.id,name:c.name,aliases:c.aliases,present:c.present,template:characterTemplate(c),templateMode:c.template??'auto',presenceMode:typeof presenceOverrides[c.id]==='boolean'?(presenceOverrides[c.id]?'present':'absent'):'auto'}));
  const basis=intro+JSON.stringify({fields,directory,scene:state.scene});
  const selected=[];let used=basis.length;const budget=Math.max(6000,Number(settings.promptBudget)||42000);
  for(const c of ranked){const applicable=new Set(fieldsForCharacter(schema,c).map(f=>f.id)),details={...c,template:characterTemplate(c),templateMode:c.template??'auto',values:Object.fromEntries(Object.entries(c.values).filter(([key])=>applicable.has(key))),...(Array.isArray(c.locked)?{locked:c.locked.filter(key=>applicable.has(key))}:{})};const cost=JSON.stringify(details).length;if(used+cost<=budget){selected.push(details);used+=cost;}}
  return {text:basis+'\n角色詳細資料：'+JSON.stringify(selected),selected:selected.length,total:roster.length,omitted:roster.length-selected.length,characters:used,overBudget:basis.length>budget};
}
export function makeBackup(db,state,automaticState=state) {
  const presenceOverrides=Object.fromEntries(Object.entries(db.presenceOverrides??{}).filter(([id,value])=>state.characters[id]&&typeof value==='boolean'));
  const automaticPresence=Object.fromEntries(Object.keys(presenceOverrides).map(id=>[id,automaticState.characters[id]?.present??false]));
  return {format:'CSB_CHARACTER_STATE',version:1,schema:clone(db.schema),state:clone(state),locks:clone(db.locks),pinned:clone(db.pinned),presenceOverrides,automaticPresence,deletedCharacters:clone(db.deletedCharacters??{}),exportedAt:new Date().toISOString()};
}
export function validateBackup(input) {
  object(input,'備份');if(input.format!=='CSB_CHARACTER_STATE'||input.version!==1)throw Error('不是支援的 CSB 角色備份');
  const schema=validateSchema(input.schema),state=validateState(input.state,schema),locks={};
  object(input.locks??{},'鎖定資料');
  for(const [id,items]of Object.entries(input.locks??{})){
    if(!state.characters[id])continue;locks[id]={};object(items,'欄位鎖');
    for(const [key,value]of Object.entries(items)){const f=schema.fields.find(f=>f.id===key);if(f)locks[id][key]=normalizeValue(f,value,false);}
  }
  const presenceOverrides={};object(input.presenceOverrides??{},'在場設定');object(input.automaticPresence??{},'劇情在場狀態');
  for(const [id,value]of Object.entries(input.presenceOverrides??{})){
    if(!safeId(id)||!state.characters[id]||typeof value!=='boolean')throw Error('在場設定含未知角色或非布林值');
    presenceOverrides[id]=value;
    if(Object.hasOwn(input.automaticPresence??{},id)){
      if(typeof input.automaticPresence[id]!=='boolean')throw Error('劇情在場狀態必須是布林值');
      state.characters[id].present=input.automaticPresence[id];
    }
  }
  const deletedCharacters={};object(input.deletedCharacters??{},'已刪除角色');
  if(Object.keys(input.deletedCharacters??{}).length>5000)throw Error('已刪除角色超過 5000 名');
  for(const [id,entry]of Object.entries(input.deletedCharacters??{})){
    if(!safeId(id)||state.characters[id])throw Error('已刪除角色 ID 不合法或與角色庫重複');object(entry,'已刪除角色資料');
    const character=validateState({scene:{},characters:{[id]:entry.character}},schema).characters[id],archivedLocks={};object(entry.locks??{},'已刪除角色欄位鎖');
    for(const [key,value]of Object.entries(entry.locks??{})){const f=schema.fields.find(f=>f.id===key);if(f)archivedLocks[key]=normalizeValue(f,value,false);}
    if(entry.presenceOverride!==undefined&&typeof entry.presenceOverride!=='boolean')throw Error('已刪除角色在場設定必須是布林值');
    if(entry.automaticPresence!==undefined&&typeof entry.automaticPresence!=='boolean')throw Error('已刪除角色劇情在場狀態必須是布林值');
    deletedCharacters[id]={character,automaticPresence:entry.automaticPresence??character.present,locks:archivedLocks,pinned:entry.pinned===true,deletedAt:Number.isFinite(entry.deletedAt)?entry.deletedAt:0,...(entry.presenceOverride!==undefined?{presenceOverride:entry.presenceOverride}:{})};
  }
  return {schema,state,locks,presenceOverrides,deletedCharacters,pinned:(Array.isArray(input.pinned)?input.pinned:[]).filter(id=>state.characters[id])};
}
