// 南極結界 · 見聞錄: what one has seen and found, page by page — places, landmarks, creatures, things gathered. Each entry:
// its kind, a name, a hint while it is still unknown, a few lines once found, and a picture (the creature's own
// sprite, the landmark's art, the item's icon). The words are the game's own. Also the little creatures' sprites.
import {LORE_ART} from './shore.js';
import {LORE_ART as TOWN_ART} from './town.js';
import {house} from './assets.js';
import {iconPixels} from './icons.js';

const hexToPacked = h => { const n = parseInt(h.slice(1), 16); return (255 << 24 | (n & 255) << 16 | (n >> 8 & 255) << 8 | n >> 16) >>> 0; };
/** A small sprite from rows of letters and a palette: {w, h, px}. */
export function grid(rows, pal) {
  const h = rows.length, w = Math.max(...rows.map(r => r.length)), px = new Uint32Array(w * h);
  rows.forEach((r, y) => [...r].forEach((ch, x) => { if (pal[ch]) px[y * w + x] = hexToPacked(pal[ch]); }));
  return {w, h, px};
}
const PAL = {k: '#2a2226', w: '#f6f4ee', g: '#a8acb6', G: '#7a7e8a', y: '#f0b43a', o: '#e8873a', r: '#d0503a', R: '#9a3424', e: '#1a1418', E: '#5a5048',
  c: '#5ae8e0', C: '#a8fff4', W: '#ffffff', p: '#f4f0ff', P: '#c8b8f0', s: '#8a8c98', S: '#6a6c78', Y: '#e8ff7a'};
// the little creatures
export const CRITTERS = {
  gullStand: grid(['....kk....', '...kwwk...', '..kwwwky..', '.kgwwwwk..', 'kggwwwwk..', '.kkwwwk...', '...o.o....'], PAL),
  gullUp: grid(['k...........k', 'kg.........gk', '.kgg.kwk.ggk.', '...kgwwwgk...', '.....kkk.....'], PAL),
  gullDown: grid(['.....kwk.....', '..kkgwwwgkk..', '.kgg.....ggk.', 'kg.........gk', 'k...........k'], PAL),
  crabA: grid(['.r.....r.', 'rk.....kr', '.rrrrrrr.', 'r.rRRRr.r', '.r.r.r.r.'], PAL),
  crabB: grid(['r.......r', '.rk...kr.', '.rrrrrrr.', '.rRRRRRr.', 'r.r...r.r'], PAL),
  seal: grid(['............kkk...', '..kkkkkkkkkkksssk..', '.kssssssssssssesk.', 'kssSsSsSsssssssssk', 'kssssssssssssssk..', '.kSSSSSSSSSSSSk...', '..kk.......kk.....'], PAL),
  jelly: grid(['..ccc..', '.cCCCc.', 'cCWWWCc', '.cCCCc.', '.c.c.c.', 'c..c..c'], PAL),
  butterfly: grid(['pp.k.pp', 'ppPkPpp', '.pPkPp.', 'pp.k.pp'], PAL),
  firefly: grid(['..Y..', '.YYY.', 'YYWYY', '.YYY.', '..Y..'], PAL),
};
const icon = id => () => { const px = new Uint32Array(256); for (const [x, y, c] of iconPixels(id)) px[y * 16 + x] = hexToPacked(c); return {w: 16, h: 16, px}; };
const caveArt = () => grid(['....kkkkkkkk....', '..kkSsssssssSkk..', '.kSsssssssssssSk.', 'kSsss.kkkkk.sssSk', 'kSss.keeeeek.ssSk', 'kSs.keeeceeek.sSk', 'kSs.keeeeeeek.sSk', 'kSs.keeeeeeek.sSk', 'kkkkkkkkkkkkkkkkk'], {...PAL, e: '#0c1416', c: '#3aa8a0'});

// ── the pages ──
export const KINDS = ['地點', '地標', '生物', '採集'];
export const LORE = {
  'place:farm': {kind: '地點', name: '鯨灣郊外', hint: '你的家。', text: '鯨灣城外的一片坡地，背靠長滿松樹的山崖，面朝大海。坡上有一間帶閣樓的小木屋——現在是你的家了。', art: () => house()},
  'place:shore': {kind: '地點', name: '東海岸', hint: '農場東邊的小路通向哪裡？', text: '農場往東，翻過沙丘就是一大片潮灘。一天兩次，海水退到很遠的地方，又慢慢漲回來，帶走一些東西，也留下一些。', art: () => LORE_ART.wreck()},
  'place:town': {kind: '地點', name: '鯨灣城', hint: '農場的小路往西走到頭。', text: '半月形的港灣，背後是山，面前是海。木頭和石頭的房子都帶著閣樓，街道從中央廣場向四面散開。破冰船在碼頭靠泊，各族的人在廣場上來來去去——這是結界裡最早的定居點之一。', art: () => TOWN_ART.hall()},
  plaza: {kind: '地標', name: '中央廣場', hint: '鯨灣城的正中間。', text: '一圈石板鋪成的廣場，中間是一座噴泉。各族群的手工藝品和食物在這裡擺攤，每週有小集，每月有一次故事之夜。廣場上的字和笑聲常常混著好幾種語言。', art: TOWN_ART.plaza},
  library: {kind: '地標', name: '知識庫總館', hint: '廣場北面的坡上，最大的那座石頭房子。', text: '知識庫在鯨灣的館舍：石牆、尖頂、高高的拱窗。它收藏結界的記憶，向所有居民開放；灰區和海邊的新發現，都會被記進這裡。', art: TOWN_ART.library},
  buyer: {kind: '地標', name: '見聞收購行', hint: '廣場西邊，門上掛著一枚錢幣的招牌。', text: '知識庫把收購見聞的差事外包給了這家小店：你在外面看見的、撿到的，寫進見聞錄，拿來這裡能換成錢。掌櫃沈硯說，最值錢的見聞往往最不起眼。', art: TOWN_ART.buyer},
  guild: {kind: '地標', name: '嚮導行會', hint: '廣場東邊，掛著羅盤招牌和一面旗。', text: '每位新居民都有一段文化適應期，由嚮導協助。嚮導行會就在廣場東邊：橘在這裡上班。以後去遠處的委託，也會貼在這裡。', art: TOWN_ART.guild},
  hall: {kind: '地標', name: '社群中心', hint: '碼頭上面，紅屋頂的大木屋。', text: '鯨灣的社群中心，門口的公告欄貼著節慶、集市和各種啟事。溫婆婆在這裡管事，誰家的貓丟了都來找她。', art: TOWN_ART.hall},
  board: {kind: '地標', name: '公告欄', hint: '廣場東側的木板上釘滿了紙。', text: '一塊釘滿紙條的木板：節慶的日子、集市的時間、知識庫轉錄的外界訊息、尋貓啟事。鯨灣的事，先在這裡知道。', art: TOWN_ART.board},
  pier: {kind: '地標', name: '碼頭', hint: '從廣場往南走到海邊。', text: '石砌的碼頭沿著港灣彎成一道弧，木棧橋伸進海里。纜樁、木箱和酒桶堆在岸邊，海鷗站在最高的那個上。', art: TOWN_ART.pier},
  ship: {kind: '地標', name: '破冰船', hint: '靠在棧橋東側的大船。', text: '船身刻滿符文的破冰船，能穿過迷霧屏障。新移民坐它來，貿易線的物資也由它運進鯨灣分發。船底刻著名字，只有下水時看得見。', art: TOWN_ART.ship},
  whalebone: {kind: '地標', name: '鯨骨拱', hint: '東海岸的沙灘高處，一道白色的拱。', text: '一副巨大的鯨骨半埋在沙裡，肋骨彎成一排拱門。孩子們說鯨灣就是因它得名——大人們笑著說不是。', art: () => LORE_ART.whalebone()},
  wreck: {kind: '地標', name: '擱淺的小船', hint: '東海岸，沙灘上有條船。', text: '船身曬成了銀灰色，船頭還掛著一盞沒了玻璃的燈。船艙裡積滿了沙，不知道它的主人後來去了哪裡。', art: () => LORE_ART.wreck()},
  marker: {kind: '地標', name: '舊觀測樁', hint: '退潮時，沙洲盡頭的小島上。', text: '一根方石樁，身上一圈圈刻度記著潮水的高低，刻著的符文還微微發著光。是知識庫的觀測樁——它好像還在工作。', art: () => LORE_ART.marker()},
  cave: {kind: '地標', name: '海蝕洞', hint: '東邊海崖的腳下，只有退潮時走得到。', text: '海崖腳下的洞口，裡面黑漆漆的，深處偶爾閃過一點藍光。漲潮時洞口會被海水淹沒。太黑了，看不清有多深，還是別貿然進去。', art: caveArt},
  gull: {kind: '生物', name: '白鷗', hint: '白天，在海邊。', text: '海風裡最吵鬧的居民。它們會盯著你手裡的東西看，看清楚不是吃的，才慢悠悠地飛走。', art: () => CRITTERS.gullStand},
  crab: {kind: '生物', name: '礁蟹', hint: '退潮後的礁石之間，跑得很快。', text: '退潮後在礁石間橫著跑的小螃蟹，殼上的花紋和礁石几乎一樣。人一靠近，就一溜煙鑽進石縫裡。', art: () => CRITTERS.crabA},
  seal: {kind: '生物', name: '斑海豹', hint: '中午前後，小島的礁石上。', text: '中午前後，小島的礁石上常有一隻斑海豹在曬太陽。它看你的眼神像是在說：這塊石頭是我的。', art: () => CRITTERS.seal},
  jelly: {kind: '生物', name: '潮光水母', hint: '夜裡退潮後的潮池中。', text: '夜裡的潮池中，有一點一點會呼吸的光。退潮把它們留在池子裡，漲潮時再把它們接回海里去。', art: () => CRITTERS.jelly},
  butterfly: {kind: '生物', name: '粉蝶', hint: '春夏的白天，在農場的花草間。', text: '春天和夏天的白天，在農場的花草間忽高忽低地飛。停下來的時候，翅膀會慢慢開合。', art: () => CRITTERS.butterfly},
  firefly: {kind: '生物', name: '螢火蟲', hint: '暖和的夜裡，在農場的草叢中。', text: '暖和的夜裡，草叢中一閃一閃的綠光。離得近了，能看見它們是一隻一隻的。', art: () => CRITTERS.firefly},
  leek: {kind: '採集', name: '野蔥', hint: '春天的坡地上。', text: '春天的坡地上冒出來的野蔥，切碎了撒在湯裡很香。', art: icon('leek')},
  dandelion: {kind: '採集', name: '蒲公英', hint: '春天的草地上。', text: '黃色的小花，葉子微苦，可以拌著吃，花可以泡茶。', art: icon('dandelion')},
  raspberry: {kind: '採集', name: '樹莓', hint: '夏天的灌木邊。', text: '夏天的樹莓酸甜，摘的時候要小心刺。', art: icon('raspberry')},
  bellflower: {kind: '採集', name: '風鈴草', hint: '夏天的草地上。', text: '紫色的小鈴鐺，風一吹好像真的會響。', art: icon('bellflower')},
  mushroom: {kind: '採集', name: '雪松菇', hint: '秋天，松樹附近。', text: '秋天長在松樹下的蘑菇，傘面上有白點，烤著吃最香。', art: icon('mushroom')},
  hazelnut: {kind: '採集', name: '榛子', hint: '秋天的地上。', text: '秋天掉在地上的榛子，硬殼裡是香香的果仁。', art: icon('hazelnut')},
  iceroot: {kind: '採集', name: '冰根', hint: '冬天的土裡。', text: '冬天才有的淡藍色根莖，涼絲絲的，煮軟了有一點甜。', art: icon('iceroot')},
  frostfruit: {kind: '採集', name: '霜晶果', hint: '冬天的草叢裡。', text: '冬天結的小果子，表面像結了一層霜，在手心裡慢慢變暖。', art: icon('frostfruit')},
  shell: {kind: '採集', name: '貝殼', hint: '沙灘上。', text: '海浪送上岸的扇貝殼，紋路一圈一圈的。', art: icon('shell')},
  seaglass: {kind: '採集', name: '海玻璃', hint: '沙灘上。', text: '被海水磨圓了邊的玻璃，對著光看是淡淡的藍。不知道它原來是什麼。', art: icon('seaglass')},
  kelp: {kind: '採集', name: '海帶', hint: '東海岸，退潮後的潮灘上。', text: '被潮水推上潮灘的海帶，滑溜溜的，帶著海的鹹味。曬乾了能放很久。', art: icon('kelp')},
  conch: {kind: '採集', name: '海螺', hint: '東海岸，退潮後的潮灘上，不常見。', text: '螺殼上一圈一圈的花紋，像是被誰細細描過。貼在耳邊，好像真能聽見海。', art: icon('conch')},
};
export const LORE_IDS = Object.keys(LORE);
