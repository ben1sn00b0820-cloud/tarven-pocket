import test from 'node:test';
import assert from 'node:assert/strict';
import {createSuperModifierData} from '../pocket/super-modifier-data.js';
import {StateController} from '../companions/csb-character-state/src/controller.js';
import {createCharacterStateBridge} from '../companions/csb-character-state/src/bridge.js';

function fixture() {
  const context = {chatId:'story',groupId:'club',characters:[{name:'甲',avatar:'a.png',description:'舊友'},
    {name:'乙',avatar:'b.png'},{name:'別的故事',avatar:'z.png'}],groups:[{id:'club',members:['a.png','b.png']}],
    name1:'玩家',powerUserSettings:{persona_description:'讀書人'},chat:[{name:'丙',mes:'他自稱「小伍」。',is_user:false}],
    chatMetadata:{},extensionSettings:{}, saveChat:async()=>{},saveMetadata:async()=>{}};
  const controller = new StateController({context:()=>context});
  const bridge = createCharacterStateBridge({context:()=>context,snapshot:()=>controller.getSnapshot({readOnly:true}),
    applyModifierChanges:changes=>controller.applyModifierChanges(changes)});
  const profiles = [{name:'戊',source:{kind:'phone'},fields:{height:'185 cm',mood:'愉快'},body:[{name:'右臂',value:'青色刺青'}]}];
  const data = createSuperModifierData({context:()=>context,getApi:()=>bridge.api,getProfiles:()=>profiles});
  return {context,controller,api:bridge.api,data,profiles};
}
const byName = (snap,name) => snap.characters.find(c=>c.name===name);
const byLabel = (role,label) => role.fields.find(f=>f.label===label);

test('discovers scoped cards, active player persona, attributed NPCs, speakers and phone profiles without mutating them',async()=>{
  const {data,context,api} = fixture(), view=data.snapshot();
  assert.deepEqual(view.characters.map(c=>c.name).sort(), ['甲','乙','丙','小伍','玩家','戊'].sort());
  const player = byName(view,'玩家');
  assert.equal(player.source,'玩家角色');
  assert.equal(byLabel(player,'玩家人設').value,'讀書人');
  assert.equal(byLabel(byName(view,'甲'),'角色卡描述').value,'舊友');
  assert.deepEqual(context.chatMetadata,{});
  const role=byName(view,'戊');
  const result=await data.apply(view,[{characterId:role.id,fieldId:'energy',value:0},{characterId:role.id,label:'靈力',type:'number',value:-7}]);
  assert.equal(byLabel(byName(result,'戊'),'靈力').value,-7);
  assert.equal(byLabel(byName(result,'戊'),'身高').value,185);
  assert.equal(byLabel(byName(result,'戊'),'右臂').value,'青色刺青');
  assert.equal(Object.keys(api.getSnapshot().state.characters).length,1);
  const renamed=await data.apply(result,[{characterId:role.id,fieldId:'@name',value:'阿戊'}]);
  assert(!byName(renamed,'戊'));
  assert.equal(byName(renamed,'阿戊').id,role.id);
  assert.deepEqual(byLabel(byName(renamed,'阿戊'),'別名').value,['戊']);
});

test('preserves independent same-name group cards, conflicting aliases and deletion tombstones',async()=>{
  const {data,context,controller}=fixture();
  context.characters[0].name=context.characters[1].name='同名';
  context.characters[1].description='另一位';
  const db=controller.db();
  db.deletedCharacters={c_past:{character:{name:'戊',aliases:[]}}};
  db.seed.characters.c_a={id:'c_a',name:'真人甲',aliases:['丙'],values:{},present:false};
  db.seed.characters.c_b={id:'c_b',name:'真人乙',aliases:['丙'],values:{},present:false};
  const snap=data.snapshot(), twins=snap.characters.filter(c=>c.name==='同名');
  assert.equal(twins.length,2);
  assert.notEqual(twins[0].id,twins[1].id);
  assert(!byName(snap,'戊'));
  assert(!byName(snap,'丙'));
  const result=await data.apply(snap,[{characterId:twins[0].id,fieldId:'energy',value:12}]);
  assert.equal(byLabel(result.characters.find(c=>c.id===twins[1].id),'精力值').value,null);
  assert.equal(byLabel(result.characters.find(c=>c.id===twins[1].id),'角色卡描述').value,'另一位');
});

test('rejects stale source data, replaced chat identities, invalid typed batches and duplicate schema labels',async()=>{
  const {data,context,profiles,api}=fixture();
  const s=data.snapshot(),role=byName(s,'戊'),op={characterId:role.id,fieldId:'mood',value:null};
  profiles[0].fields.height='165 cm';
  await assert.rejects(data.apply(s,[op]),/變動/);
  const fresh=data.snapshot();
  await assert.rejects(data.apply(fresh,[op,{characterId:role.id,fieldId:'energy',value:101}]),/介於/);
  await assert.rejects(data.apply(fresh,[{characterId:role.id,label:'精力值',type:'text',value:'abc'}]),/已存在/);
  assert.deepEqual(api.getSnapshot().state.characters,{});
  context.chat=context.chat.slice();
  await assert.rejects(data.apply(fresh,[op]),/變動/);
});

test('clearing imported card data survives a refresh, and never changes global persona text',async()=>{
  const {data,context}=fixture(),snap=data.snapshot(),player=byName(snap,'玩家'),persona=byLabel(player,'玩家人設');
  const result=await data.apply(snap,[{characterId:player.id,fieldId:persona.id,value:null}]);
  assert.equal(byLabel(byName(result,'玩家'),'玩家人設').value,null);
  assert.equal(context.powerUserSettings.persona_description,'讀書人');
});

test('discovery keeps old explicit identities across long histories and drops identities from replaced swipes',()=>{
  const {context,data}=fixture();
  context.chat.push({name:'丙',mes:'風'.repeat(70000)});
  assert(byName(data.snapshot(),'小伍'));
  context.chat[0].mes='他自稱「小六」。';
  context.chat[0].swipe_id=1;
  const next=data.snapshot();
  assert(byName(next,'小六'));
  assert(!byName(next,'小伍'));
});

test('preserves nonnumeric source facts with an editable original-text field across promotion',async()=>{
  const {profiles,data}=fixture();
  profiles[0].fields.height='約六尺';
  let snap=data.snapshot(),role=byName(snap,'戊');
  assert.equal(byLabel(role,'身高（原始資料）').value,'約六尺');
  snap=await data.apply(snap,[{characterId:role.id,fieldId:'energy',value:3}]);
  role=byName(snap,'戊');
  assert.equal(byLabel(role,'身高（原始資料）').value,'約六尺');
});

test('a background capture of identical state between immediate saves does not invalidate the second draft',async()=>{
  const {data,controller}=fixture(), snap=data.snapshot(),role=byName(snap,'戊');
  const first=await data.apply(snap,[{characterId:role.id,fieldId:'energy',value:55}]);
  controller.getSnapshot();
  const second=await data.apply(first,[{characterId:role.id,label:'靈根純度',type:'number',value:78}]);
  assert.equal(byLabel(byName(second,'戊'),'靈根純度').value,78);
});

test('phone discovery adds only contacts assigned to the open card or group and respects removals',async()=>{
  const {createContactBridge} = await import('../pocket/contacts.js');
  const {chatContacts} = await import('../core/chat.js');
  const {context} = fixture();
  const space='group:club';
  const backend = {
    settings:{general:{defaultLanguage:'zh'},chat:{contacts:[
      {name:'手動聯絡人',space,persona:'同門'}, {name:'其他群組的人',space:'group:away'}, {name:'帳號通用'}],
      deletedContacts:[{name:'已移除'}]},
      routes:[{name:'本群聯絡人',cards:[space]}, {name:'別群聯絡人',cards:['group:away']}, {name:'已移除',cards:[space]}]},
    contacts(){return chatContacts(this.settings);},
  };
  const bridge=createContactBridge({context:()=>context,backend});
  const scoped=bridge.modifierProfiles(space);
  assert.equal(scoped.find(p=>p.name==='手動聯絡人').contact.persona,'同門');
  assert(scoped.some(p=>p.name==='本群聯絡人'));
  for(const name of ['其他群組的人','帳號通用','別群聯絡人','已移除']) assert(!scoped.some(p=>p.name===name));
  assert(!bridge.modifierProfiles('').some(p=>p.name==='手動聯絡人'));
  bridge.dispose();
});
