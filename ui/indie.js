// 大遊戲: the shelf for the bigger games. Each opens over the whole tavern page (the phone closes meanwhile) and keeps its
// own save in this browser: 方塊世界 (a block world made from scratch) and 南極結界 · 鯨灣郊外 (a farm, on hold).
import {createView, heading, esc, help} from './common.js';

const GAMES = [
  {id: 'blocks', name: '方塊世界', tag: '新 · 測試中', text: '從零做起的方塊世界：無限的地形、山脈河流、十幾種生物群系、洞穴和礦石，晝夜交替、下雨打雷、雪地會積雪，挖方塊、放方塊、合成、熔爐、種田，蓋房子、睡覺，動物成群、夜裡有怪物，穿盔甲打怪、射箭、炸 TNT，攢經驗附魔、用鐵砧修裝備、釣魚，搭傳送門去下界闖要塞，釀藥水，找村莊和村民做交易，去叢林和原始針葉林看二三十格高的巨樹、順著藤蔓往上爬，還能切到第三人稱看自己，開光影看夕陽和影子、遠遠望見天邊的雪山。生存模式會餓會受傷，創造模式隨便拿還能飛。有正版《我的世界》Java 版的話，可以在遊戲裡匯入它自己的材質（只存在這臺裝置上）。鍵盤滑鼠、手柄、觸屏都能玩，手機豎著拿也會自動橫過來。'},
  {id: 'antarctic', name: '南極結界', tag: '測試中', text: '剛到鯨灣的新移民，在城外有一座小農場。捏一個自己、養一隻寵物，種田、砍樹、採集、製作，去東海岸趕潮、撿海貨、觀察生物、記滿見聞錄。鍵盤、手柄、觸屏都能玩，手機請橫屏。'},
];

export function indieApp(ctx) {
  const v = createView(ctx, 'indie');
  const inTavern = () => typeof ctx.api.gameStart === 'function';
  // What each game is: under the heading's 小 i, as the other apps have it (0.9.39; a note under each game folded into
  // its own 「說明」 chip before).
  v.draw(heading('大遊戲', help(GAMES.map(g => `${g.name}：${g.text}`).join('\n\n')), 'Independent Games')
    + GAMES.map(g => `<div class="group pad"><p style="margin:0 0 10px"><b>${esc(g.name)}</b> <span class="hint">${esc(g.tag)}</span></p>`
      + `<button type="button" class="primary" data-game="${esc(g.id)}"${inTavern() ? '' : ' disabled'}>開始</button>`
      + (inTavern() ? '' : '<p class="hint" style="padding:0;margin:8px 0 0">要在酒館裡開啟小手機才能玩。</p>') + '</div>').join(''));
  v.on('click', '[data-game]', el => { ctx.api.gameStart(el.dataset.game); });
  return v;
}
