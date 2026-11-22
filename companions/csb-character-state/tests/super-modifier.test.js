import test from 'node:test';
import assert from 'node:assert/strict';
import {StateController, KEY} from '../src/controller.js';
import {createCharacterStateBridge} from '../src/bridge.js';
import {field} from '../src/schema.js';

function host() {
  const c = {chatId:'story', chat:[], chatMetadata:{}, extensionSettings:{}, saveMetadata:async()=>{}, saveChat:async()=>{}};
  const controller = new StateController({context:()=>c});
  const {api} = createCharacterStateBridge({context:()=>c, snapshot:()=>controller.getSnapshot({readOnly:true}),
    applyModifierChanges:changes=>controller.applyModifierChanges(changes)});
  return {c, controller, api};
}

test('a fresh chat can commit manual entries, create a field, and replay them after reopening', async () => {
  const {c, controller, api} = host();
  c.chat.push({is_user:false, mes:'你好！'});
  const initial = api.getSnapshot();
  assert.deepEqual(c.chatMetadata, {});
  assert.equal(initial.revision, api.getSnapshot().revision);
  const faction = field('f_faction', '門派', 'basic', 'select', {options:['青雲宗','玄劍宗']});
  const rows = [{id:'c_first', name:'掌門', values:{energy:0, f_faction:'青雲宗'}, fields:[faction], present:true},
    {id:'c_second', name:'師姐', values:{f_faction:'玄劍宗'}, aliases:['阿姊'], template:'female'}];
  await api.applyModifierChanges(rows, initial);
  assert.equal(c.chatMetadata[KEY].manual.length, 1);
  c.chatMetadata = structuredClone(c.chatMetadata);
  const result = controller.getSnapshot();
  assert.equal(result.state.characters.c_first.values.energy, 0);
  assert.equal(result.state.characters.c_first.present, true);
  assert.equal(result.state.characters.c_second.values.f_faction, '玄劍宗');
  assert.deepEqual(result.state.characters.c_second.aliases, ['阿姊']);
  assert.equal(result.state.characters.c_second.template, 'female');
  assert.equal(result.db.schema.fields.filter(f=>f.id === 'f_faction').length, 1);
  assert.match(controller.promptInfo().text, /玄劍宗/);
  await assert.rejects(api.applyModifierChanges(rows, initial), /變動/);
});

test('hidden, static and locked fields support explicit edits without unlocking or touching other characters', async () => {
  const {controller, api} = host();
  const db = controller.db();
  db.schema.fields.find(f=>f.id === 'trust').hidden = true;
  db.seed.characters.c_a = {id:'c_a', name:'阿甲', aliases:['甲'], values:{age:'二十', trust:1}, present:true};
  db.seed.characters.c_b = {id:'c_b', name:'阿乙', aliases:[], values:{trust:40}, present:true};
  db.locks = {c_a:{trust:10, age:'二十'}, c_b:{trust:50}};
  db.presenceOverrides = {c_a:true, c_b:true};
  await api.applyModifierChanges([{id:'c_a', values:{age:'三十', trust:0}, rename:'甲君', aliases:['阿甲'], present:false}], api.getSnapshot());
  const result = api.getSnapshot();
  assert.deepEqual(result.state.characters.c_a, {id:'c_a', name:'甲君', aliases:['阿甲'], values:{age:'三十', trust:0}, present:false});
  assert.deepEqual(result.locks, {c_a:{trust:0, age:'三十'}, c_b:{trust:50}});
  assert.deepEqual(result.presenceOverrides, {c_b:true});
  assert.equal(result.state.characters.c_b.values.trust, 50);
});

test('invalid values, unknown IDs, duplicate fields and stale scope do not partially apply a batch', async () => {
  const {controller, api} = host();
  const db = controller.db();
  db.seed.characters.c_a = {id:'c_a', name:'甲', aliases:[], values:{energy:10}, present:false};
  const next = field('luck', '運氣', 'basic', 'number');
  const rows = [{id:'c_a', fields:[next], values:{luck:5}}, {id:'c_b', name:'乙', values:{energy:140}}];
  await assert.rejects(api.applyModifierChanges(rows, api.getSnapshot()), /必須介於/);
  await assert.rejects(api.applyModifierChanges([{id:'c_a', fields:[next,next]}], api.getSnapshot()), /重複/);
  await assert.rejects(api.applyModifierChanges([{id:'wrong', name:'甲'}], api.getSnapshot()), /c_/);
  await assert.rejects(api.applyModifierChanges(rows, {...api.getSnapshot(), scope:'other'}), /變動/);
  assert.equal(api.getSnapshot().state.characters.c_a.values.energy, 10);
  assert.equal(db.manual.length, 0);
  assert.ok(!db.schema.fields.some(f=>f.id === 'luck'));
});

test('a failing async save rolls back all changes and a second simultaneous save is rejected', async () => {
  const {c, controller, api} = host();
  const db = controller.db();
  db.seed.characters.c_a = {id:'c_a', name:'甲', aliases:[], values:{energy:1}, present:false};
  db.locks = {c_a:{energy:1}};
  const schema = db.schema, locks = db.locks, journal = db.manual;
  let fail;
  c.saveMetadata = () => new Promise((_, reject)=>{fail = reject;});
  const request = [{id:'c_a', values:{energy:0, luck:8}, fields:[field('luck','運氣','basic','number')]}];
  const pending = api.applyModifierChanges(request, api.getSnapshot());
  await assert.rejects(api.applyModifierChanges(request, api.getSnapshot()), /正在保存/);
  fail(Error('磁碟已滿'));
  await assert.rejects(pending, /磁碟已滿/);
  assert.equal(db.schema, schema);
  assert.equal(db.locks, locks);
  assert.equal(db.manual, journal);
  assert.equal(api.getSnapshot().state.characters.c_a.values.energy, 1);
});

test('switching chats during persistence never writes to the newly selected chat', async () => {
  const {c, api} = host();
  let saved;
  c.saveMetadata = () => new Promise(resolve=>{saved=resolve;});
  const pending = api.applyModifierChanges([{id:'c_a', name:'甲', values:{energy:30}}], api.getSnapshot());
  c.chatMetadata = {};
  c.chatId = 'other';
  c.chat = [];
  saved();
  await assert.rejects(pending, /切換|變動/);
  assert.deepEqual(c.chatMetadata, {});
  assert.deepEqual(api.getSnapshot().state.characters, {});
});

test('a manual presence correction overrides an earlier scan, survives swipe/deletion, and yields to later story', async () => {
  const {c, controller, api} = host();
  c.chat.push({is_user:false, mes:'雲璃離開。'});
  const db = controller.db();
  db.seed.characters.c_a = {id:'c_a', name:'雲璃', aliases:[], values:{energy:80}, present:false};
  db.locks.c_a = {energy:80};
  controller.addPresence({version:1, characters:[{id:'c_a', present:false, reason:'先前掃描'}]});
  await controller.setPresence('c_a','absent');
  // The user corrects current presence and explicitly clears a locked number together.
  await api.applyModifierChanges([{id:'c_a', present:true, values:{energy:null}}], api.getSnapshot());
  assert.equal(controller.getSnapshot().result.frames[0].characters.c_a.present, true);
  assert.equal(db.manual.at(-1).kind, 'information');
  c.chat[0].swipe_id = 1;
  c.chat[0].mes = '改寫場景。';
  assert.equal(api.getSnapshot().state.characters.c_a.present, true);
  c.chat.pop();
  c.chatMetadata = JSON.parse(JSON.stringify(c.chatMetadata));
  const current = api.getSnapshot();
  assert.equal(current.state.characters.c_a.present, true);
  assert.equal(current.state.characters.c_a.values.energy, null);
  assert.deepEqual(current.locks.c_a, {energy:null});
  assert.deepEqual(current.presenceOverrides, {});
  c.chat.push({is_user:false, mes:'稍後告別。<CSB_UPDATE>{"version":1,"characters":[{"id":"c_a","present":false,"reason":"離開"}]}</CSB_UPDATE>'});
  assert.equal(controller.getSnapshot().result.frames[0].characters.c_a.present, false);
});
