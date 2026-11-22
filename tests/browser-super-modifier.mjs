/** Run with TP_CHROMIUM_PATH=/path/to/chromium node tests/browser-super-modifier.mjs. */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, 'playwright')); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const prefix = '/scripts/extensions/third-party/tavern-pocket';
const types = {'.html': 'text/html;charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json'};
const fixtures = new Map([
  ['/version', ['application/json', '{"pkgVersion":"1.19.0"}']],
  ['/scripts/personas.js', ['text/javascript', 'export const user_avatar="";']],
  ['/scripts/world-info.js', ['text/javascript', 'export const selected_world_info=[]; export const world_info={charLore:[]}; export async function checkWorldInfo(){return {allActivatedEntries:[]}}']],
  ['/tests/avatar.svg', ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"/>']],
]);
const server = createServer(async (request, response) => {
  try {
    const url = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const fixture = fixtures.get(url);
    if (fixture) {
      response.writeHead(200, {'Content-Type': fixture[0]}).end(fixture[1]);
      return;
    }
    const file = path.resolve(root, '.' + (url.startsWith(prefix + '/') ? url.slice(prefix.length) : url));
    if (!file.startsWith(root + path.sep)) throw Error('Invalid path');
    const bytes = await readFile(file);
    response.writeHead(200, {'Content-Type': types[path.extname(file)] || 'application/octet-stream'}).end(bytes);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser, page;
const errors = [];
try {
  browser = await playwright.chromium.launch({executablePath: process.env.TP_CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage']});
  page = await browser.newPage({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, reducedMotion: 'reduce'});
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/tests/mock-host.html`);
  await page.waitForFunction(() => typeof globalThis.CSBCharacterState?.getSnapshot === 'function' && !!qa.context.extensionSettings.csb_character_state_v1);
  const messageId = await page.evaluate(async () => {
    qa.context.extensionSettings.csb_character_state_v1.autoScan = 'off';
    const payload = {version: 1, present: ['c_yun'], characters: [
      {id: 'c_yun', name: '雲璃', set: {identity: '侍女', affection: 40}, reason: '雲璃推門入內'},
      {id: 'c_wen', name: '溫聞素', set: {identity: '醫者'}, reason: '溫聞素的身分'},
    ]};
    const id = await qa.incomingRaw('雲璃推開藥堂的大門。\n<CSB_UPDATE>' + JSON.stringify(payload) + '</CSB_UPDATE>');
    await qa.send('我向她點頭。');
    return id;
  });
  const panel = page.locator('#tp-super-modifier');
  const story = page.locator(`.mes[mesid="${messageId}"]`);
  await story.locator('#tp-super-modifier').waitFor();
  assert.equal(await panel.count(), 1);
  const originalMessages = await page.evaluate(() => qa.context.chat.map(message => message.mes));
  const open = async () => {
    const toggle = panel.getByRole('button', {name: '超級修改系統', exact: true});
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  };
  const chooseYun = async () => {
    const select = panel.getByLabel('角色', {exact: true});
    const option = select.locator('option').filter({hasText: '雲璃'});
    await option.waitFor({state: 'attached'});
    await select.selectOption(await option.getAttribute('value'));
  };
  const state = () => page.evaluate(() => CSBCharacterState.getSnapshot().state.characters.c_yun.values);
  const waitValue = (fieldId, value) => page.waitForFunction(({fieldId,value}) => CSBCharacterState.getSnapshot().state.characters.c_yun?.values[fieldId] === value, {fieldId,value});
  const byName = name => panel.getByRole('button', {name, exact: true});
  await page.locator('#sttts-floating .orb').click();
  const frame = page.frameLocator('#sttts-panel iframe');
  await frame.locator('.app-icon[data-app="supermodifier"]').click();
  await panel.getByLabel('角色', {exact: true}).waitFor();
  await chooseYun();
  assert((await panel.getByLabel('角色', {exact: true}).innerText()).includes('溫聞素'));
  assert((await panel.getByLabel('角色', {exact: true}).innerText()).includes('林知夏'));
  const geometry = await panel.evaluate(node => ({left: node.getBoundingClientRect().left, right: node.getBoundingClientRect().right, viewport: document.documentElement.clientWidth, width: node.clientWidth, contentWidth: node.scrollWidth}));
  assert(geometry.left >= -1 && geometry.right <= geometry.viewport + 1 && geometry.contentWidth <= geometry.width + 1, JSON.stringify(geometry));
  if (process.env.TP_SCREENSHOT_DIR) {
    await panel.evaluate(node => node.scrollIntoView({block:'start'}));
    await page.screenshot({path: path.join(process.env.TP_SCREENSHOT_DIR, 'tp-modifier-fields.png')});
  }
  const count = await page.evaluate(() => qa.requests.length);
  await byName('從正文辨識角色').click();
  const scanner = page.getByRole('dialog', {name:'掃描正文／AI 填表', exact:true});
  await scanner.waitFor();
  assert.equal(await page.evaluate(() => qa.requests.length), count);
  await scanner.getByRole('button', {name:'關閉', exact:true}).click();
  console.log('PASS phone opens a single mobile story panel with active and absent characters; scanner opens without sending AI requests');

  await panel.getByLabel('搜尋屬性', {exact: true}).fill('好感度');
  await byName('編輯好感度').click();
  await panel.getByLabel('屬性值', {exact: true}).fill('57');
  await byName('儲存修改').click();
  await waitValue('affection', 57);
  await panel.getByLabel('搜尋屬性', {exact: true}).fill('');
  await byName('新增條目').click();
  await panel.getByLabel('條目名稱', {exact: true}).fill('靈根純度');
  await panel.getByLabel('資料類型', {exact: true}).selectOption('number');
  await panel.getByLabel('屬性值', {exact: true}).fill('78');
  await byName('新增並儲存').click();
  await page.waitForFunction(() => {
    const {schema,state} = CSBCharacterState.getSnapshot();
    const field = schema.fields.find(item => item.label === '靈根純度');
    return field && state.characters.c_yun.values[field.id] === 78;
  });
  console.log('PASS manual edit and custom numeric entry persist to CSB');

  await byName('AI 修改').click();
  await panel.getByLabel('修改指令', {exact: true}).fill('把雲璃的好感度調到 82，新增劍意 37');
  await page.evaluate(() => { qa.nextResponse = JSON.stringify({operations: [{fieldId:'affection',value:82},{label:'劍意',type:'number',value:37}]}); });
  await byName('產生預覽').click();
  await byName('套用修改').waitFor();
  if (process.env.TP_SCREENSHOT_DIR) {
    await panel.evaluate(node => node.scrollIntoView({block:'start'}));
    await page.screenshot({path: path.join(process.env.TP_SCREENSHOT_DIR, 'tp-modifier-mobile.png')});
  }
  assert.equal((await state()).affection, 57);
  assert.equal(await page.evaluate(() => CSBCharacterState.getSnapshot().schema.fields.some(field => field.label === '劍意')), false);
  await byName('套用修改').click();
  await waitValue('affection', 82);
  const sword = await page.evaluate(() => CSBCharacterState.getSnapshot().schema.fields.find(field => field.label === '劍意').id);
  assert.equal((await state())[sword], 37);
  assert.deepEqual(await page.evaluate(() => qa.context.chat.map(message => message.mes)), originalMessages);
  console.log('PASS AI preview leaves data untouched until apply and writes both changes without editing story text');

  await page.reload();
  await story.locator('#tp-super-modifier').waitFor();
  await open();
  await chooseYun();
  assert.equal((await state()).affection, 82);
  assert.equal((await state())[sword], 37);
  await byName('AI 修改').click();
  await panel.getByLabel('修改指令', {exact: true}).fill('把好感度改成 99');
  await page.evaluate(() => { qa.nextResponse = JSON.stringify({operations:[{fieldId:'affection', value:99}]}); });
  await byName('產生預覽').click();
  await byName('套用修改').waitFor();
  assert.equal((await state()).affection, 82);
  await page.evaluate(async () => {
    qa.context.chatId = 'different-story';
    qa.context.characterId = 1;
    qa.context.name2 = '陸澤';
    qa.context.chat = [];
    qa.context.chatMetadata = {};
    document.querySelector('#chat').replaceChildren();
    await qa.emit('CHAT_CHANGED');
  });
  await page.locator('#chat > #tp-super-modifier').waitFor();
  await open();
  await panel.getByLabel('角色', {exact: true}).waitFor();
  assert(!(await panel.getByLabel('角色', {exact: true}).innerText()).includes('雲璃'));
  assert.equal(await byName('套用修改').count(), 0);
  assert.equal(await panel.count(), 1);
  assert.deepEqual(errors, []);
  console.log('PASS reload preserves edits; changing chats drops the previous roster and draft');
} catch (error) {
  console.error('Page errors:', errors);
  if (page) console.error('Role states:', await page.evaluate(() => Object.entries(globalThis.CSBCharacterState?.getSnapshot()?.state.characters ?? {}).map(([id,c]) => [id,c.name,c.values.affection])));
  if (page) console.error('Panel:', await page.locator('#tp-super-modifier').allTextContents());
  throw error;
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
