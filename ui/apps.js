import {worldText} from '../core/world.js';
// App registry. Adding an app: add an entry here, register its factory in phone.js,
// and place its id on the home screen below (a reserved slot is replaced by the id).
//   colors: [tile top, tile bottom / glyph shade, glyph accent]
export const APPS = {
  supermodifier: {name: '超級修改系統', glyph: 'sliders', colors: ['#548580', '#204b47', '#ffdda4']},
  characterinfo: {name: '角色資訊', eyebrow: '人物卷宗', colors: ['#dce8d4', '#6d917d', '#ead9a5']},
  me: {get name(){return worldText('吾身錄');}, eyebrow: 'Personal', colors: ['#c9decb', '#6e9b80', '#fff0be']},
  roles: {name: '角色庫', eyebrow: 'Character', colors: ['#9ad8ff', '#4a9af0', '#ff9dbb']},
  engines: {name: '接入設定', glyph: 'settings', eyebrow: 'Connections', colors: ['#cdb6ff', '#8a6cf2', '#fff09a']},
  presets: {name: '規則集', eyebrow: 'Preset', colors: ['#ffe39c', '#ffac3f', '#ff7f86']},
  gallery: {get name(){return worldText('留影閣');}, eyebrow: 'Album', colors: ['#ffcfb0', '#ff8d69', '#8fd1ff']},
  notes: {get name(){return worldText('隨行箋');}, eyebrow: 'Memo', colors: ['#fff4b3', '#f6c53c', '#ff9d5c']},
  settings: {get name(){return worldText('玉符設定');}, eyebrow: 'Settings', colors: ['#e4e8f0', '#98a2b6', '#ffd36a']},
  draw: {get name(){return worldText('丹青閣');}, eyebrow: 'NovelAI', colors: ['#c3c3ff', '#6d6ff0', '#ffd46a']},
  chat: {get name(){return worldText('千里傳音');}, eyebrow: 'WeChat', colors: ['#a9edab', '#31b85e', '#fff6b5']},
  forum: {get name(){return worldText('論道臺');}, eyebrow: 'Forum', colors: ['#b8f0d0', '#38b07a', '#ffd36a']},
  peek: {get name(){return worldText('觀心鏡');}, eyebrow: 'Peek', colors: ['#ffc6e0', '#c85a9a', '#9fe0ff']},
  instagram: {get name(){return worldText('浮光錄');}, eyebrow: 'Social', colors: ['#ffbe91', '#d7448d', '#ffe89b']},
  diary: {get name(){return worldText('修行札記');}, eyebrow: 'Diary', colors: ['#f4d4b7', '#b37d61', '#fff3cf']},
  storyshop: {get name(){return worldText('萬寶閣');}, eyebrow: 'Wanbao Shop', colors: ['#c5b3ff', '#8260d1', '#ffe8a3']},
  pocketsettings: {get name(){return worldText('玉符接入');}, eyebrow: 'Integration', colors: ['#b8e8ed', '#398da6', '#fff0ac']},
  // From upstream ST-iPhonie 1.0.33 (voice dubbing apps 聽取／音訊收藏 left out).
  bookshelf: {name: '書架', eyebrow: 'Bookshelf', colors: ['#e8d6af', '#96724a', '#f8ecce']},
  browser: {name: '瀏覽器', eyebrow: 'Browser', colors: ['#a0dfff', '#357bd4', '#b8f5e2']},
  story: {name: '劇情記憶', eyebrow: 'Story', colors: ['#d6c7ff', '#6d57c9', '#ffd479']},
  logs: {name: '日誌', eyebrow: 'Logs', colors: ['#b9d9ed', '#557c9e', '#a7f3cb']},
  sounds: {name: '音效', eyebrow: 'Ambience', colors: ['#a8e6e0', '#2f9e95', '#ffe08a']},
  assistant: {name: '助手', eyebrow: 'Assistant', colors: ['#c1b9ff', '#7869d7', '#ffe7a4']},
  music: {name: '音樂', eyebrow: 'Music', colors: ['#ffb3c7', '#e8507a', '#ffe08a']},
  indie: {name: '大遊戲', eyebrow: 'Independent Games', colors: ['#a8d4c8', '#285c68', '#f5d69b']},
  games: {name: '小遊戲', eyebrow: 'Arcade', colors: ['#b9f3c9', '#33b36b', '#ffd36a']},
  paint: {name: '畫畫', eyebrow: 'Paint', colors: ['#ffd1e6', '#e85d9b', '#7fd0ff']},
  vn: {name: '視覺小說', eyebrow: 'Visual Novel', colors: ['#ffd49a', '#f07a45', '#fff2b8']},
  picbook: {name: '繪本', eyebrow: 'Picture Book', colors: ['#bfe6ff', '#3f8fe8', '#ffd25e']},
  ledger: {name: '用量賬本', eyebrow: 'Ledger', colors: ['#f4d9ae', '#a8692a', '#ffe9a0']},
  wardrobe: {name: '衣櫃', eyebrow: 'Wardrobe', colors: ['#f7c9d2', '#b03a5b', '#ffe3a3']},
  generator: {name: '生成器', eyebrow: 'Generator', colors: ['#e6f6b0', '#6f9a1e', '#ffc4dc']}
};

export const SLOT = null;

// Home screen: page 1 sits under the clock and widgets; later pages hold apps to come. Reserved places (SLOT) are not
// shown, and a page with only reserved places is left out.
export const HOME = {
  pages: [
    ['characterinfo', 'me', 'instagram', 'diary', 'storyshop', 'pocketsettings', 'supermodifier', 'engines'],
    ['presets', 'gallery', 'notes', 'forum', 'peek', 'story', 'assistant', 'generator'],
    ['wardrobe', 'bookshelf', 'browser', 'music', 'sounds', 'vn', 'picbook', 'paint'],
    ['games', 'indie', 'ledger', 'logs', SLOT, SLOT, SLOT, SLOT]
  ],
  dock: ['chat', 'draw', 'roles', 'settings']
};

export const appName = id => APPS[id]?.name || id;
