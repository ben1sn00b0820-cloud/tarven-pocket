// 繪本的樣子: each kind of story gets a book of its own kind — the paper, ink and accent colours, the type (a body face
// and a display face for the title and headings), and the way its pictures are drawn. The kind is guessed from the
// story (the text model's guess comes first when the book is written with it). How each one looks on the page is in
// core/book-pages.js.

const ROUND = '"YouYuan", "幼圓", "Yuanti SC", "Hiragino Maru Gothic ProN", "Varela Round", "PingFang SC", "Microsoft YaHei", sans-serif';
const KAI = '"KaiTi", "楷體", "STKaiti", "Kaiti SC", "Noto Serif SC", serif';
const BRUSH = '"STXingkai", "華文行楷", "Xingkai SC", "STKaiti", "KaiTi", "楷體", "Kaiti SC", serif';
const LI = '"STLiti", "華文隸書", "LiSu", "隸書", "Libian SC", "Baoli SC", "KaiTi", serif';
const BOLD = '"STHupo", "華文琥珀", "Wawati SC", "Hiragino Sans GB", "PingFang SC", "Microsoft YaHei", sans-serif';
const WEI = '"STXinwei", "華文新魏", "Weibei SC", "KaiTi", "楷體", serif';
const SONG = '"STZhongsong", "華文中宋", "Songti SC", "Noto Serif SC", "SimSun", "宋體", serif';
const SANS = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif';

/**
 * The themes. paper / ink / accent / soft: colours (soft: a quiet second colour); font: the words; title: the title and
 * the headings; art: how its pictures are drawn (tags in front of every prompt when 繪本畫風 is on); negative: what
 * its pictures avoid; words: what in a story points to it.
 */
export const BOOK_THEMES = Object.freeze({
  fairy: {label: '童話', paper: '#fff8ec', ink: '#5a4632', accent: '#e8835a', soft: '#f6dfc4', font: ROUND, title: ROUND,
    art: "picture book, children's book illustration, watercolor (medium), colored pencil (medium), soft pastel colors, warm lighting, whimsical", negative: 'photorealistic, 3d, dark',
    words: /童話|魔法|仙女|精靈|公主|王子|小兔|小熊|森林|城堡|許願|糖果|fairy|magic|princess|bunny/gi},
  romance: {label: '戀愛', paper: '#fff4f7', ink: '#6b3a4a', accent: '#e86a8e', soft: '#fbd9e3', font: SONG, title: BRUSH,
    art: 'picture book, watercolor (medium), soft focus, pastel pink, flower petals, bokeh, dreamy, romantic atmosphere, gentle light', negative: 'photorealistic, 3d, gore',
    words: /喜歡你|心跳|臉紅|告白|約會|親吻|擁抱|牽手|戀|愛意|害羞|心動|kiss|blush|date|love/gi},
  school: {label: '校園日常', paper: '#f7fbff', ink: '#2d3a4a', accent: '#4a90d9', soft: '#d9e8f7', font: SANS, title: BOLD,
    art: 'picture book, colored pencil (medium), crayon, bright colors, clean lines, slice of life, warm sunlight, cheerful', negative: 'photorealistic, 3d, dark',
    words: /學校|教室|同學|老師|社團|放學|作業|考試|食堂|課|宿舍|早餐|便利店|school|class|homework/gi},
  fantasy: {label: '奇幻', paper: '#f4ead5', ink: '#3d2f1f', accent: '#8a5a2b', soft: '#e3d2ad', font: SONG, title: LI,
    art: 'picture book, fantasy storybook illustration, gouache, painterly, golden hour, magical sparkles, detailed background', negative: 'photorealistic, 3d, modern',
    words: /魔王|勇者|騎士|巨龍|龍|劍|咒語|法師|魔物|冒險者|公會|王國|elf|dragon|knight|wizard|quest/gi},
  ancient: {label: '古風', paper: '#f3ece0', ink: '#2b2420', accent: '#a83232', soft: '#e2d6c1', font: KAI, title: BRUSH,
    art: 'chinese ink painting, ink wash painting, watercolor (medium), traditional media, muted colors, xieyi, paper texture, elegant', negative: 'photorealistic, 3d, modern clothes',
    words: /本宮|殿下|公子|姑娘|王爺|皇上|江湖|俠|劍客|朝堂|府|宮|將軍|師尊|仙門|修仙|靈力|古琴|長安/g},
  mystery: {label: '懸疑', paper: '#24262b', ink: '#e6e1d6', accent: '#c9a45c', soft: '#3a3d44', font: SONG, title: SONG,
    art: 'picture book, gouache, dramatic lighting, chiaroscuro, muted palette, noir, rain, cinematic angle', negative: 'photorealistic, 3d, bright colors',
    words: /線索|案件|偵探|兇手|屍體|密室|嫌疑|證據|真相|調查|警察|detective|murder|clue/gi},
  horror: {label: '恐怖', paper: '#17130f', ink: '#d9cfc4', accent: '#a62626', soft: '#2c241d', font: SONG, title: WEI,
    art: 'picture book, dark gothic illustration, ink (medium), crosshatching, desaturated, fog, eerie, limited palette', negative: 'photorealistic, 3d, cute, bright',
    words: /鬼|尖叫|恐懼|詭異|血|黑暗|怪物|陰影|惡靈|詛咒|ghost|horror|blood|curse/gi},
  scifi: {label: '科幻', paper: '#0f1626', ink: '#d6e4ff', accent: '#3fd0ff', soft: '#1c2a45', font: SANS, title: SANS,
    art: 'picture book, digital painting, neon glow, cyan and magenta lighting, futuristic, glowing particles, sleek', negative: 'photorealistic, 3d, medieval',
    words: /飛船|星艦|機甲|人工智慧|AI|賽博|太空|星球|量子|實驗室|機器人|spaceship|cyber|robot|planet/g},
  adventure: {label: '冒險', paper: '#fdf6e3', ink: '#3b2f20', accent: '#2e8b57', soft: '#e8dcb5', font: SONG, title: BOLD,
    art: 'picture book, gouache, vivid colors, wide shot, landscape, dynamic composition, sunny, adventurous', negative: 'photorealistic, 3d',
    words: /旅途|出發|地圖|寶藏|探險|山洞|大海|航行|荒野|遺蹟|treasure|journey|explore/gi},
  comedy: {label: '搞笑', paper: '#fffbe6', ink: '#333333', accent: '#ff9f1c', soft: '#ffe7a8', font: ROUND, title: BOLD,
    art: 'picture book, crayon (medium), cartoon, chibi, bold outlines, flat colors, exaggerated expressions, funny', negative: 'photorealistic, 3d, dark',
    words: /哈哈|笑死|吐槽|噗|翻白眼|無語|搞笑|蠢|傻|lol|funny/gi},
});
export const THEME_IDS = Object.freeze(Object.keys(BOOK_THEMES));

/** The kind of story a text reads as (the theme with the most of its words), 'fairy' when nothing stands out. */
export function guessTheme(text) {
  const t = String(text || '');
  let best = 'fairy', most = 2;
  for (const [id, th] of Object.entries(BOOK_THEMES)) {
    const n = (t.match(th.words) || []).length;
    if (n > most) { most = n; best = id; }
  }
  return best;
}
export const themeOf = id => BOOK_THEMES[id] || BOOK_THEMES.fairy;
