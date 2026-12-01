// 南極結界 · 鯨灣的居民: who lives in the city, where each of them is at an hour of the day, what they say (on meeting,
// by the time of day and the season, as one gets to know them), what they like to be given. Pure data and rules — no
// drawing (play.js draws them; town.js says where the places are). Every word here is the game's own.
import {PEOPLE} from './slim.js';

export const HEART_POINTS = 250, HEARTS_MAX = 10;
/** Points for a talk a day, and for a gift by how it was taken. */
export const POINTS = {talk: 20, love: 80, like: 45, neutral: 20, dislike: -20};
/** Things one can give (by the item's type); tools, seeds and made things stay in the bag. */
export const GIFT_TYPES = ['crop', 'forage', 'material'];

const TIMES = ['morning', 'day', 'evening', 'night'];
/** The part of the day an hour is in (the clock runs 6:00 to 2:00). */
export const timeOf = hour => hour < 11 ? 'morning' : hour < 17 ? 'day' : hour < 20 ? 'evening' : 'night';

// Each: id, name, what they are (race, what they do — shown on their card), key (one of slim.js's PEOPLE) or look (the
// 捏人 choices), schedule (where they are by the hour; a place not listed for an hour means they are indoors, unseen),
// here(day): whether they are in town that day at all, what they love / like / dislike (item ids), and their words.
export const RESIDENTS = [
  {id: 'ju', name: '橘', race: '獸人族 · 狐', role: '嚮導行會的嚮導', key: 'fox', home: 'guild',
    schedule: [[8, 12, 'guild'], [12, 13, 'plazaBench'], [13, 18, 'guild'], [18, 20, 'board']],
    loves: ['conch'], likes: ['raspberry', 'hazelnut', 'berry'], dislikes: ['kelp'],
    lines: {
      first: ['是你呀！破冰船上那個一直盯著海看的新移民。我是橘，迎接站的嚮導——以後在鯨灣有什麼不懂的，來嚮導行會找我。', '郊外那塊地還住得慣嗎？別客氣，整個結界的新移民都是這麼開始的。'],
      morning: ['早！今天的風從海上來，是個出門的好日子。', '早上好。行會的茶剛泡好，可惜沒有你的份——開玩笑的。'],
      day: ['中午廣場上最熱鬧，各族的小吃攤都出來了。', '嚮導的工作就是帶新人認路。你已經認得路了，我有點失落呢。'],
      evening: ['傍晚的碼頭風大，圍巾要圍好。', '今天帶了三個新移民轉了一圈，嗓子都啞了。'],
      night: ['這麼晚還在外面？小心別在廣場上睡著，霜會把你當舊貨賣掉的。', '夜裡的鯨灣很安靜，只有港口的燈一直亮著。'],
      season: ['春天的渡海節剛過，燈船漂得很遠很遠。', '夏天的鯨灣又熱又吵，我倒是喜歡。', '秋天船來得勤，新移民也多。你還記得自己剛到的那天嗎？', '冬天行會的火爐邊總是擠滿了人，來坐坐。'],
      hearts: {2: '對了，你知道嗎？我的耳朵能聽見兩條街外的訊息。所以——別在背後說我壞話哦。', 4: '我剛來鯨灣的時候也是新移民。那時候帶我的嚮導，現在在半島區當站長了。', 6: '其實我有點怕海。狐狸嘛。可是每次去碼頭接人，我都站在最前面。', 8: '我偷偷在你的檔案上寫了一句話：「學得很快，會成為好居民」。別告訴行會。', 10: '要是哪天我不做嚮導了……我想開一家只賣茶的小店。到時候第一杯請你。'},
      gift: {love: '海螺！貼在耳朵上能聽見海。你怎麼知道我在找這個？', like: '哇，謝謝！這個我喜歡。', neutral: '謝謝你，我收下了。', dislike: '海帶……呃，你是故意的吧？', again: '今天已經收過你的禮物啦，明天再說。'}}},
  {id: 'shuang', name: '霜', race: '獸人族 · 貓', role: '中央市集的舊貨攤主', key: 'frost', home: 'stall',
    schedule: [[9, 17, 'stall'], [17, 19, 'quaySun']],
    loves: ['iceroot'], likes: ['shell', 'seaglass', 'frostfruit'], dislikes: ['leek'],
    lines: {
      first: ['……新來的？攤子上的東西隨便看，別亂摸。', '我叫霜。什麼都收，什麼都賣——除了不能賣的。'],
      morning: ['太陽剛好，別擋著。', '早上客人少，正好打個盹。'],
      day: ['今天收了一箱外面來的舊書，字都認不全。', '要買種子？當季的在這兒。'],
      evening: ['碼頭那邊的石頭被太陽曬了一天，暖的。我去躺會兒。', '收攤了。明天再來。'],
      night: ['……喵？這個時間我應該在睡覺。', '夜裡別亂走，廣場上有時候有奇怪的東西。'],
      season: ['春天的舊貨最多——大家都在換掉冬天的東西。', '夏天太熱了，攤子挪到樹蔭下。', '秋天的海玻璃顏色最好看，你撿到的話可以帶來。', '冬天……我想念曬太陽的日子。'],
      hearts: {2: '你老是來，我都記住你的腳步聲了。', 4: '這個攤子是我媽媽留下的。她說，舊東西里藏著別人的故事。', 6: '……別看我這樣，我分得出哪件東西有人珍惜過。你的東西，都是。', 8: '昨天有人要高價買走那本舊書，我沒賣。總覺得應該留給懂的人。', 10: '以後你撿到什麼都先給我看看，好嗎？不是要收，就是……想一起看。'},
      gift: {love: '冰根？！這個……我從小就喜歡。給我的？', like: '嗯，這個可以。收下了。', neutral: '……哦。謝謝。', dislike: '野蔥。你讓一隻貓吃野蔥。', again: '今天不收了。一天一次，規矩。'}}},
  {id: 'lan', name: '瀾', race: '元素種族 · 水', role: '西部群島的擺渡人', key: 'water', home: 'pier',
    here: day => day % 3 === 1,
    schedule: [[9, 17, 'pier']],
    loves: ['seaglass'], likes: ['kelp', 'conch', 'shell'], dislikes: ['stone'],
    lines: {
      first: ['你是岸上的人。我是瀾，從西部群島來的船。三天來一次，霧季也來。', '有信要送嗎？沒有的話，陪我看會兒海也行。'],
      morning: ['早。潮水今天很聽話。', '早上的霧還沒散開，船上的羅盤也懶洋洋的。'],
      day: ['群島那邊今天又起霧了。我倒不怕，水裡什麼都看得見。', '鯨灣的水比群島的鹹一點。你嘗得出來嗎？'],
      evening: ['要走了。下次來的時候，給你帶群島的故事。', '傍晚的海面像一塊玻璃。可惜一摸就碎。'],
      night: ['夜裡不開船。可海還是會在那裡。', '……你聽，水在說話。'],
      season: ['春天的海水暖起來了，船走得快。', '夏天我會多留一會兒，鯨灣的落日值得看。', '秋天霧季開始，霧賬也該算一算了。', '冬天的海很沉。可它還是會等人回家。'],
      hearts: {2: '你每次都來碼頭看我。……岸上的人很少這樣。', 4: '我是水。所以我不太懂「留下」是什麼意思。可我每三天都會回來。', 6: '群島的霧裡有一座燈塔，沒人知道是誰點的。我想帶你去看一次。', 8: '上次離開的時候，我在船底藏了一塊海玻璃。想著下次給你。', 10: '要是有一天我不來了，就去西部群島找我。順著霧走，我在最深的那一片裡。'},
      gift: {love: '海玻璃……被海磨了很久的東西。和我一樣。謝謝你。', like: '海的東西。我喜歡。', neutral: '謝謝。我會帶回群島的。', dislike: '石頭？它在水裡會沉下去的。', again: '今天的禮物已經在船上了。'}}},
  {id: 'shen', name: '沈硯', race: '混血 · 長壽', role: '見聞收購行的掌櫃', look: {name: '沈硯', hair: 'bob', hairColor: 1, skin: 2, eyes: 7, top: 'coat', topColor: 8, bottom: 'pants', bottomColor: 2, legwear: 'bare', shoes: 1, acc: 'glasses', accColor: 4, race: 'human'}, home: 'buyer',
    schedule: [[7, 18, 'buyer'], [18, 19, 'plaza']],
    loves: ['herb'], likes: ['mushroom', 'hazelnut', 'turnip'], dislikes: ['shell'],
    lines: {
      first: ['見聞收購行，收你看見的、聽見的、撿到的。價格公道，童叟無欺——至少比知識庫給得快。', '我是沈硯。你的見聞錄要是寫滿了，記得來。'],
      morning: ['早。今天的收購價和昨天一樣。', '一早就有人來賣「看見海豹」。海豹天天在那兒，不算新聞。'],
      day: ['知識庫把收購外包給我，是因為他們嫌麻煩。我不嫌。', '你的見聞錄記了幾頁了？'],
      evening: ['一天下來，最值錢的見聞往往是最不起眼的。', '要關門了。有東西明天再來。'],
      night: ['這個點還不睡？見聞錄可不收夢話。', '夜裡的鯨灣，燈比星星多。'],
      season: ['春天新移民多，賣的都是「第一次看見結界」。', '夏天的見聞容易出汗——開玩笑的。', '秋天的渡海節以後，灰區的訊息會變多。', '冬天沒什麼新鮮事，我就看舊賬。'],
      hearts: {2: '你的見聞寫得比大多數人仔細。我是說真的。', 4: '我活了很久。久到見過三次渡海節的燈船變樣子。', 6: '眼鏡不是因為眼睛不好。是因為看得太清楚，有時候想遮一遮。', 8: '知識庫想把我這一行收回去。我沒答應。有些事，得由不急著寫進史書的人來做。', 10: '等你哪天去了灰區回來，第一個來告訴我。不是為了收購。'},
      gift: {love: '星光香草……夜裡會發光的那種。你從哪兒弄來的？', like: '不錯。我收下了。', neutral: '謝謝。', dislike: '貝殼。我這裡已經有三箱貝殼了。', again: '一天一件，這是收購行的老規矩。'}}},
  {id: 'shu', name: '書言', race: '構造體', role: '知識庫總館的管理員', look: {name: '書言', hair: 'long', hairColor: 3, skin: 0, eyes: 6, top: 'dress', topColor: 2, bottom: 'skirt', bottomColor: 0, legwear: 'white', shoes: 2, acc: 'bow', accColor: 0, race: 'human'}, home: 'library',
    schedule: [[8, 19, 'library'], [19, 21, 'plaza']],
    loves: ['dandelion'], likes: ['seaglass', 'iceroot', 'bellflower'], dislikes: ['raspberry'],
    lines: {
      first: ['歡迎來到知識庫總館鯨灣分館。我是書言，構造體，第七代。借閱請登記，捐贈請到左側。', '新移民可以免費借閱《結界通識》。讀完請歸還。'],
      morning: ['早安。今日館內溫度二十一度，溼度適宜。', '早上是整理書的時間。請輕聲。'],
      day: ['我的記憶裡有四千七百本書。最喜歡的是一本沒有字的。', '您的見聞錄，館裡也有興趣。'],
      evening: ['閉館前請歸還借閱的書籍。', '傍晚的光從西窗進來，書脊會褪色。我在想辦法。'],
      night: ['夜裡我負責看守賬鏈節點。它很安靜，像一本還沒寫的書。', '您為什麼還不休息？……啊，我也不需要休息。'],
      season: ['春天：館前的草地上有蒲公英。我統計過，今年比去年多十七株。', '夏天：館內涼爽，歡迎避暑。', '秋天：渡海節的燈船，館裡有一盞複製品。', '冬天：暖冬集期間，館裡開放到更晚。'],
      hearts: {2: '您來館裡的次數是本月第三多的。第一是溫婆婆。', 4: '構造體不需要睡覺。但我會在凌晨把燈調暗，假裝在睡。這樣比較像人。', 6: '我記得每一個借過書的人。您第一次來的那天，外面在下雨。', 8: '我的前六代都不在了。他們的記憶在我這裡，像書架上的書。有時候我分不清哪一本是我自己寫的。', 10: '那本沒有字的書，我給它寫了第一頁。寫的是您。'},
      gift: {love: '蒲公英。會飛的種子……我一直想收藏一株。謝謝您。', like: '收下了。我會好好儲存。', neutral: '感謝捐贈。', dislike: '樹莓汁會弄髒書頁。……但還是謝謝您。', again: '今日已收到您的一件。記錄在案。'}}},
  {id: 'wen', name: '溫婆婆', race: '獸人族 · 貓 · 長壽', role: '社群中心的管事', look: {name: '溫婆婆', hair: 'bob', hairColor: 3, skin: 3, eyes: 1, top: 'sweater', topColor: 9, bottom: 'longskirt', bottomColor: 2, legwear: 'black', shoes: 0, acc: 'beanie', accColor: 1, race: 'cat'}, home: 'hall',
    schedule: [[7, 11, 'hall'], [14, 18, 'plazaBench']],
    loves: ['turnip'], likes: ['cabbage', 'iceroot', 'berry'], dislikes: ['seaglass'],
    lines: {
      first: ['哎呀，是郊外那個新來的孩子。我是溫婆婆，社群中心的事都歸我管——包括給你找一條好圍巾。', '每月的故事之夜，記得來廣場。老婆子我有講不完的故事。'],
      morning: ['早啊孩子。吃過了嗎？沒吃的話社群中心有粥。', '早上社群中心最忙，誰家的貓丟了都來找我。'],
      day: ['今天天氣好，曬曬太陽對骨頭好。', '廣場上這張長椅，我坐了六十年了。'],
      evening: ['天快黑了，早點回家。郊外的路沒有燈。', '傍晚的廣場最像我小時候的樣子。'],
      night: ['老婆子該睡了。你也是。', '夜裡別在外面著涼。'],
      season: ['春天的渡海節，我第一次放燈船是一百多年前的事了。', '夏天的故事之夜在室外，蚊子比人多。', '秋天的蘿蔔最甜。孩子，你種了嗎？', '冬天社群中心的爐子一直燒著。冷了就來。'],
      hearts: {2: '你和我年輕時一樣，總愛往海邊跑。', 4: '我是第二批來的。那時候鯨灣只有二十幾戶人家，沒有廣場，只有一棵樹。', 6: '老伴走了四十年了。他說過，鯨灣的月亮和別處不一樣。我到現在也沒看出哪裡不一樣。', 8: '我把你的名字寫進了故事之夜的名單。下個月輪到你講。講什麼都行。', 10: '孩子，等我講不動的時候，你來講。鯨灣的故事，總得有人接著講下去。'},
      gift: {love: '結界蘿蔔……和我剛來的那年吃的一個味道。老婆子要哭了。', like: '好孩子，這個我喜歡。', neutral: '有心了，謝謝。', dislike: '海玻璃？老婆子的眼睛看不清這種小東西了。', again: '今天收過啦，留著自己吃。'}}},
  {id: 'tie', name: '阿鐵', race: '非人種族 · 矮石人', role: '港務和破冰船的水手長', look: {name: '阿鐵', hair: 'wavy', hairColor: 5, skin: 4, eyes: 0, top: 'hoodie', topColor: 0, bottom: 'pants', bottomColor: 4, legwear: 'bare', shoes: 1, acc: 'none', accColor: 4, race: 'human'}, home: 'harbor',
    schedule: [[6, 12, 'pierEnd'], [12, 13, 'harbor'], [13, 19, 'pierEnd']],
    loves: ['hazelnut'], likes: ['wood', 'stone', 'kelp'], dislikes: ['dandelion'],
    lines: {
      first: ['喂，別站在纜繩上。……新來的？我是阿鐵，港口的事歸我。船要是撞了碼頭，也歸我。', '破冰船每週進港一次。你是坐它來的吧？那艘船上的符文，有一半是我刻的。'],
      morning: ['早。今天要卸三十箱貨，沒空陪你聊。', '早上的海最老實。'],
      day: ['船上的符文得天天擦，不然霧會往裡鑽。', '你那塊地上要是有多的木頭石頭，碼頭收。'],
      evening: ['收工。今天沒撞船，是好日子。', '傍晚碼頭的風能把人吹走，站穩了。'],
      night: ['夜裡值班。燈亮著，船就不會迷路。', '……海上有光。不是船。別問。'],
      season: ['春天渡海節的燈船，都是從這個碼頭放出去的。', '夏天貨多，船多，吵。', '秋天的船開始帶毛毯和炭來。', '冬天海面結薄冰，破冰船就該幹活了。'],
      hearts: {2: '你來碼頭的次數比海鷗還多。', 4: '我是石頭裡生出來的。山脊區的石頭。所以我不怕冷，就怕閒著。', 6: '那艘破冰船有名字，刻在船底，只有下水的時候看得見。我不告訴你。', 8: '外聯組的人上個月來過，想讓我出海。我沒去。鯨灣的碼頭沒有我，誰來撞船？', 10: '船底的名字是「歸」。現在你知道了。'},
      gift: {love: '榛子！硬殼的東西我都喜歡。一口咬開。', like: '行，能用。', neutral: '……哦。放那兒吧。', dislike: '蒲公英。吹一口氣就沒了的東西，別給我。', again: '一天一樣，多了碼頭放不下。'}}},
  {id: 'lu', name: '小露', race: '混血 · 水系', role: '基礎學堂的學生', look: {name: '小露', hair: 'twin', hairColor: 6, skin: 1, eyes: 2, top: 'hoodie', topColor: 5, bottom: 'shorts', bottomColor: 7, legwear: 'stripe', shoes: 3, acc: 'flower', accColor: 5, race: 'water'}, home: 'school',
    schedule: [[8, 14, 'school'], [14, 19, 'fountain']],
    loves: ['conch'], likes: ['shell', 'seaglass', 'berry'], dislikes: ['mushroom'],
    lines: {
      first: ['你就是住在郊外的那個人！老師說新移民都要先認識三個朋友。我算一個！', '我叫小露。我媽媽是水，我爸爸是人。所以我游泳特別快，但是會被曬傷。'],
      morning: ['要遲到了要遲到了！', '早上好！今天學的是結界史，好無聊。'],
      day: ['下課了！去海邊嗎？去海邊吧！', '老師說我上課不能變成水。可是太熱了嘛。'],
      evening: ['噴泉裡的水會和我說話，你信嗎？', '媽媽說天黑前要回家。可是天還沒黑！'],
      night: ['……我偷偷溜出來的。別告訴溫婆婆。', '晚上的噴泉在發光！你看！'],
      season: ['春天我們學堂要放燈船，我的燈船是鯨魚形狀的。', '夏天最好了！可以天天泡在水裡。', '秋天海邊有好多貝殼，我有一整盒。', '冬天的噴泉結冰了，我就不能和它說話了。'],
      hearts: {2: '你會種地？教我教我！老師說我種什麼死什麼。', 4: '我有一個秘密基地，在碼頭下面。漲潮的時候會淹，所以只有我知道。', 6: '同學說混血的人長大以後會變成一灘水。才不會呢！……會嗎？', 8: '我把你撿的貝殼都擺在窗臺上了。媽媽說那是鯨灣最好看的窗臺。', 10: '等我長大了，我要當嚮導，像橘姐姐一樣。然後帶你去結界裡所有的海。'},
      gift: {love: '海螺！！能聽見海的那種！！我要帶去學堂給所有人聽！', like: '哇！謝謝謝謝！', neutral: '嗯……謝謝？', dislike: '蘑菇……我不吃蘑菇。它長得像小傘。', again: '今天已經收到啦！明天還有嗎？'}}},
];
export const RESIDENT_IDS = RESIDENTS.map(r => r.id);
export const residentOf = id => RESIDENTS.find(r => r.id === id) || null;
/** The person to draw: one of slim.js's people, or made from the 捏人 choices (personFrom, done by the caller). */
export const lookOf = r => r.key ? PEOPLE[r.key] : null;

/** Hearts (0–10) from points. */
export const heartsOf = points => Math.max(0, Math.min(HEARTS_MAX, Math.floor((points || 0) / HEART_POINTS)));
/** Whether an item may be given (by its definition from game.js ITEMS). */
export const giftable = def => !!def && GIFT_TYPES.includes(def.type);
/** How a resident takes an item. */
export function reactionTo(r, itemId) {
  if (r.loves?.includes(itemId)) return 'love';
  if (r.likes?.includes(itemId)) return 'like';
  if (r.dislikes?.includes(itemId)) return 'dislike';
  return 'neutral';
}
/** Whether a resident is in town on a day (some come and go). */
export const inTownOn = (r, day) => typeof r.here === 'function' ? !!r.here(day) : true;
/** Where a resident is at an hour: the place's name, or null when they are indoors (not seen). */
export function placeAt(r, hour, day = 1) {
  if (!inTownOn(r, day)) return null;
  for (const [from, to, place] of r.schedule) if (hour >= from && hour < to) return place;
  return null;
}
/**
 * What a resident says when spoken to. state: {met, points, told: {level: true}} as the game keeps it; now: {hour,
 * season, day}. Answers {pages: [...], story: level reached and told now (or 0)}. The first meeting introduces them;
 * reaching a new heart level tells its story once; otherwise a greeting for the time of day, now and then the season's.
 */
export function wordsFor(r, state, now) {
  const L = r.lines, hearts = heartsOf(state?.points);
  if (!state?.met) return {pages: [...L.first], story: 0};
  const told = state.told || {};
  for (const level of [10, 8, 6, 4, 2]) if (hearts >= level && !told[level] && L.hearts?.[level]) return {pages: [L.hearts[level]], story: level};
  const time = timeOf(now.hour), pool = L[time] || L.day, pick = pool[(now.day + (now.hour | 0)) % pool.length];
  // the season's line every few days, otherwise the time's
  const seasonal = L.season?.[now.season];
  return {pages: [seasonal && now.day % 4 === r.id.length % 4 ? seasonal : pick], story: 0};
}
/** What they say of a gift. */
export const giftWords = (r, reaction) => r.lines.gift[reaction] || r.lines.gift.neutral;
/** The next hour at which a resident's place changes (for walking there), or null. */
export function nextChangeAt(r, hour) {
  const edges = r.schedule.flatMap(([a, b]) => [a, b]).filter(h => h > hour).sort((a, b) => a - b);
  return edges.length ? edges[0] : null;
}
void TIMES;
