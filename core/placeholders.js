// Placeholders in templates kept in the settings ({{聊天记录}}, {译文}): the code reads them in Traditional Chinese
// since 0.18.0. Templates saved earlier (and Simplified ones pasted from ST-iPhonie) are moved over once when the
// settings are read; only the names between braces change, never the user's own words.
const MAP = Object.freeze({"下一层": "下一層", "世界书": "世界書", "主人资料": "主人資料", "主动": "主動", "书名": "書名", "人声": "人聲", "人数": "人數", "人物规则": "人物規則", "人物设定": "人物設定", "什么时候发": "什麼時候發", "从衣柜选": "從衣櫃選", "使用者刚说": "使用者剛說", "使用者设定": "使用者設定", "写什么": "寫什麼", "几个": "幾個", "几张": "幾張", "出图": "出圖", "出图数量": "出圖數量", "出图格式": "出圖格式", "出场人物": "出場人物", "分类": "分類", "分钟": "分鐘", "刚下": "剛下", "刚开始": "剛開始", "删好友": "刪好友", "剧情": "劇情", "剧本": "劇本", "剩余": "剩餘", "动态": "動態", "原来的开场白": "原來的開場白", "原来的歌": "原來的歌", "去电": "去電", "句数": "句數", "可以不选": "可以不選", "可发语音": "可發語音", "台词格式": "臺詞格式", "名单": "名單", "告诉": "告訴", "哪里": "哪裡", "回复": "回覆", "回复谁": "回覆誰", "回应": "回應", "场景": "場景", "声音": "聲音", "复读": "復讀", "外貌占用": "外貌佔用", "好友申请": "好友申請", "字数": "字數", "对方": "對方", "对方棋子": "對方棋子", "对方的": "對方的", "对话": "對話", "对象": "物件", "已有开场白": "已有開場白", "已选": "已選", "帖子数": "帖子數", "建议": "建議", "引擎规则": "引擎規則", "当前好感度数值": "當前好感度數值", "当前页": "當前頁", "心愿": "心願", "情绪": "情緒", "想怎么改": "想怎麼改", "想画的": "想畫的", "想看什么": "想看什麼", "成语": "成語", "我的网名": "我的網名", "打电话": "打電話", "批注": "批註", "接著说": "接著說", "描述句规则": "描述句規則", "提示词": "提示詞", "故事型别": "故事型別", "旁观": "旁觀", "时刻": "時刻", "曲风": "曲風", "更早的剧情": "更早的劇情", "最后一句": "最後一句", "最近的剧情": "最近的劇情", "朋友圈里的人": "朋友圈裡的人", "朗读规则": "朗讀規則", "来信": "來信", "来电": "來電", "来自剧情": "來自劇情", "标签": "標籤", "标签数": "標籤數", "棋盘": "棋盤", "歌单": "歌單", "歌词风格": "歌詞風格", "正在听": "正在聽", "正确示例": "正確示例", "每个人": "每個人", "氛围音": "氛圍音", "没后缀": "沒後綴", "没网名的人": "沒網名的人", "热搜": "熱搜", "物件资料": "物件資料", "现在": "現在", "用户": "使用者", "画面里的人": "畫面裡的人", "画风": "畫風", "画风占用": "畫風佔用", "登记的人": "登記的人", "看了什么": "看了什麼", "看图": "看圖", "知情范围": "知情範圍", "章节": "章節", "纯音乐": "純音樂", "结果": "結果", "绘图规则": "繪圖規則", "群暱称": "群暱稱", "群讯息": "群訊息", "聊天物件资料": "聊天物件資料", "聊天记录": "聊天記錄", "联络人": "聯絡人", "规则": "規則", "角色名单": "角色名單", "角色资料": "角色資料", "记忆": "記憶", "讲述者": "講述者", "论坛": "論壇", "论坛内容": "論壇內容", "论坛里的角色": "論壇裡的角色", "评论": "評論", "译文": "譯文", "语气声": "語氣聲", "语言": "語言", "语音": "語音", "语音名单": "語音名單", "语音格式": "語音格式", "语音语言": "語音語言", "谁": "誰", "谁的歌": "誰的歌", "轮到": "輪到", "轮到回复": "輪到回覆", "还差": "還差", "这一层": "這一層", "选段": "選段", "选项": "選項", "通话中": "通話中", "错误示例": "錯誤示例", "长度": "長度", "问题": "問題", "页码": "頁碼", "预设规则": "預設規則"});
const DOUBLE = /\{\{([#\/^]?)([\u4e00-\u9fff][\u4e00-\u9fff\w]*)\}\}/g, SINGLE = /\{([\u4e00-\u9fff]{1,8})\}/g;
export function migratePlaceholders(text) {
  if (typeof text !== 'string' || !text.includes('{')) return text;
  return text.replace(DOUBLE, (all, mark, name) => MAP[name] ? `{{${mark}${MAP[name]}}}` : all).replace(SINGLE, (all, name) => MAP[name] ? `{${MAP[name]}}` : all);
}
/** Every string in a settings value, placeholders moved over (a copy where something changed). */
export function migrateTemplates(value, depth = 0) {
  if (depth > 12) return value;
  if (typeof value === 'string') return migratePlaceholders(value);
  if (Array.isArray(value)) { let changed = false; const out = value.map(v => { const n = migrateTemplates(v, depth + 1); if (n !== v) changed = true; return n; }); return changed ? out : value; }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    let changed = false; const out = {};
    for (const [k, v] of Object.entries(value)) { const n = migrateTemplates(v, depth + 1); if (n !== v) changed = true; out[k] = n; }
    return changed ? out : value;
  }
  return value;
}
