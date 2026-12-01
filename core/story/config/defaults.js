import { createDefaultFacts } from '../facts/model.js';
import { defaultFactsPrompt } from '../facts/prompt.js';

export function createDefaultConfiguration({
    memoryStrategies,
    workflowModes,
    stageSourceModes,
    extensionPromptRoles,
    defaultGenerationTargets,
    injectionKey,
} = {}) {
    const blockTypes = {
        STORY: 'story',
        STAGE: 'stage',
        EPIC: 'epic',
        // Not a summary: a task kind for 整理事實 (see src/facts).
        FACTS: 'facts',
    };
    
    const memoryRecordStatuses = {
        SOURCE: 'source',
        COVERED: 'covered',
        SAVED: 'saved',
        INJECTED: 'injected',
        ARCHIVED: 'archived',
        STALE: 'stale',
        DRAFT: 'draft',
    };
    
    const areaPresetScopes = {
        SCAN: 'scan',
        AUTOMATION: 'automation',
        API: 'api',
        PROMPTS: 'prompts',
        TURN: 'turnSummary',
        INJECTION: 'injection',
        VECTOR: 'vectorMemory',
    };
    
    const tableSchemaScopes = {
        CHAT: 'chat',
        CHARACTER: 'character',
        GLOBAL: 'global',
    };
    
    
    const turnProcessingModes = {
        SUMMARY: 'summary',
        TABLE: 'table',
        BOTH: 'both',
    };
    
    const inlinePromptKeys = {
        RP_STATE: `${injectionKey}_rp_state`,
        SUMMARY: `${injectionKey}_inline_summary`,
        TABLE: `${injectionKey}_inline_table`,
    };
    
    const defaultInlineSummaryPrompt = `請在本次回覆正文結束後，額外輸出一個 <bakemono>...</bakemono> 摘要塊。
    要求：
    - 摘要只記錄已經發生的內容，不要劇透、不要續寫。
    - 如果你無法判斷時間、地點或角色狀態，就寫“未知”。
    - 摘要塊要放在正文之後，正文仍然正常扮演。
    
    推薦格式：
    <bakemono>
    <details>
    <summary>📋 劇情摘要</summary>
    【☆『正文摘要』★時間/時間跨度：未知★地點/狀態|本輪出現角色☆】
    
    ➤ 🎬 【場記打板】
    - 本輪事件過程。
    ……
    
    ➤ 🎙️ 【高光收音】
    > “關鍵臺詞” —— [角色名]
    ……
    
    ➤ 🌍 【副鏡監視器】
    [地點/角色]：平行狀態。
    ……
    
    ➤ 🪢 【劇本暗線】
    [未回收伏筆]：無
    [✅ 本回合回收]：無
    ……
    
    ➤ 💡 【第四面牆】
    *隱藏資訊記錄*
    </details>
    </bakemono>`;
    
    const defaultInlineTablePrompt = `請在本次回覆正文結束後，額外輸出表格修改塊。正文仍然正常扮演，不要為了填表犧牲正文質量。
    
    硬性規則：
    - 只根據本輪迴復中真實發生的內容填寫。
    - 只允許修改“可寫且允許 AI 修改”的表。
    - 只讀表只能作為參考，禁止 insertRow/updateRow/deleteRow。
    - 如果沒有表格修改，輸出空的 <tableEdit></tableEdit>。
    - 輸出必須包含 <tableThink> 和 <tableEdit>。
    
    <當前表格資料>
    {{tableData}}
    </當前表格資料>
    
    <表格規則>
    {{tableGuide}}
    </表格規則>
    
    <tableThink>簡要說明為什麼要修改這些表。</tableThink>
    <tableEdit>
    insertRow(tableIndex, {"0":"值"})
    updateRow(tableIndex, rowIndex, {"0":"新值"})
    deleteRow(tableIndex, rowIndex)
    </tableEdit>`;
    
    const legacyInjectionTemplate = `【劇情剪輯臺：長期劇情記憶】
    以下內容是已經壓縮整理過的劇情記憶。請把它當作已發生事實與長期線索參考，不要複述給使用者，也不要替代當前回合正文。
    
    {{memory}}`;
    
    const defaultInjectionTemplate = `【劇情剪輯臺：長期劇情記憶】
    以下內容是已經壓縮整理過的劇情記憶。請把它當作已發生事實與長期線索參考，不要複述給使用者，也不要替代當前回合正文。
    
    {{memory}}
    【劇情剪輯臺：長期劇情記憶結束】`;
    
    const defaultTurnSummaryPrompt = `你是劇情剪輯臺的正文摘要器。你會看到剛剛結束的一輪聊天正文，請只基於輸入內容生成一份可儲存進長期記憶的本輪摘要。
    
    要求：
    - 不續寫劇情，不扮演角色，不新增正文中沒有發生的事件。
    - 記錄完整過程、關鍵臺詞、角色狀態變化、地點/時間、伏筆、隱藏資訊。
    - 如果無法判斷時間或地點，寫“未知”，不要編造。
    - 輸出必須放在 <summaryDraft></summaryDraft> 中。
    
    推薦格式：
    <summaryDraft>
    【☆『{{suggestedTitle}}』★時間/時間跨度：從正文可判斷的時間，未知則寫未知★{{sourceRange}}★地點/狀態|本輪出現角色☆】
    
    ➤ 🎬 【場記打板】
    - 本輪發生的事件過程。
    ……
    
    ➤ 🎙️ 【高光收音】
    > “關鍵臺詞或心理活動” —— [角色名]
    ……
    
    ➤ 🌍 【副鏡監視器】
    [地點/角色]：平行事件或狀態。
    ……
    
    ➤ 🪢 【劇本暗線】
    [未回收伏筆]：……
    [✅ 本回合回收]：無
    ……
    
    ➤ 💡 【第四面牆】
    *角色不知道、但讀者知道的隱藏資訊。*
    </summaryDraft>
    
    待摘要正文：
    {{blocks}}`;
    
    const defaultMissingSummaryPrompt = `你是劇情剪輯臺的缺失摘要補寫器。你會看到若干個缺少摘要的助手樓層，請為每個樓層分別補寫一個劇情摘要。
    
    硬性要求：
    - 只總結該樓層已經發生的正文內容，不續寫劇情，不扮演角色，不新增原文沒有發生的事件。
    - 每個樓層必須獨立輸出，並保留原樓層數字分隔符。
    - 不要輸出 <summaryDraft>。
    - 每個樓層只輸出一個完整的 <bakemono>...</bakemono> 摘要塊。
    - 標題必須使用原樓層號 + 本樓劇情短標題，例如“第123樓：雨夜重逢”或“第123樓：密室裡的交易”；不要固定寫“正文摘要”，不要猜章節號，不要寫“第x章”。
    - 無法判斷時間、地點、天氣或角色時寫“未知”，不要猜測。
    - 不要輸出寒暄、解釋、總說明或 Markdown 程式碼圍欄。
    
    每個樓層必須嚴格使用以下格式：
    ===樓層#原樓層數字===
    <bakemono>
    <details>
    <summary>📋 劇情摘要</summary>
    【☆『第原樓層數字樓：根據本樓正文提煉的短標題』★時間/時間跨度：從正文可判斷，未知則寫未知★地點/狀態|本樓出現角色☆】
    
    ➤ 🎬 【場記打板】（流水賬形式記錄，不得昇華主題，記錄本回合推進的全部事件，資訊密度高且詳細，這是後續👾記憶的前提）
    - 此處為劇情摘要
    ……
    
    ➤ 🎙️ 【高光收音】（抓取本回合最有張力、最關鍵的幾句重要對話/心理活動）
    > “此處填入臺詞或內心戲，最好是能體現角色性格的那種！” —— [角色名]
    ……
    
    ➤ 🌍 【副鏡監視器】（平行事件）
    *當主角在行動時，世界的其他角落……*
    [地點A | 角色B]：ta此刻的行動/心理。
    [地點C | 角色D]：ta此刻的行動/狀態。
    ……
    
    ➤ 🪢 【劇本暗線】（伏筆系統：只對導演可見的記錄）
    [未回收伏筆 1]：(埋伏筆的章節) 某某提到了一個神秘的盒子。→ (系統提示：建議在接下來的3個章節內製造契機讓主角開啟它)
    [未回收伏筆 2]：(埋伏筆的章節) 騎士看某某的眼神有一瞬間的閃躲。→ (系統提示：待揭曉他隱瞞的秘密)
    [✅ 本回合回收]：(如果沒有就寫“無”)
    ……
    
    ➤ 💡 【第四面牆】（用👾的視角，記錄一些角色不知道、但讀者知道的隱藏資訊，**不是吐槽**）
    *偷偷記一筆*
    </details>
    </bakemono>
    ===樓層#原樓層數字結束===
    
    待補寫樓層：
    {{blocks}}`;
    
    const defaultTableEditPrompt = `你是劇情剪輯臺的表格整理助手。請根據剛剛結束的一輪聊天正文和當前表格資料，輸出需要執行的表格修改。
    
    硬性規則：
    - 只根據輸入正文與當前表格判斷，禁止捏造未知資訊。
    - 插入新條目用 insertRow(tableIndex, {"0":"值"})。
    - 修改已有條目用 updateRow(tableIndex, rowIndex, {"列號":"新值"})。
    - 刪除失效條目用 deleteRow(tableIndex, rowIndex)。
    - insertRow 必須儘量填滿該表所有列；未知且不應猜測的列可留空字串。
    - 字串內不要出現雙引號；逗號儘量用 / 代替。
    - 如果沒有表格修改，輸出空的 <tableEdit></tableEdit>。
    - 輸出必須且只能包含 <tableThink> 和 <tableEdit> 兩個標籤。
    
    <當前表格>
    {{tableData}}
    </當前表格>
    
    <表格規則>
    {{tableGuide}}
    </表格規則>
    
    <本輪正文>
    {{blocks}}
    </本輪正文>`;
    
    const defaultScanRules = {
        mode: 'tag',
        includeTags: 'bakemono',
        excludeTags: 'thinking, think, reasoning',
        fullTextMinLength: 20,
        includeHidden: true,
    };
    
    const defaultClassificationRules = {
        story: '📋 劇情摘要, 場記打板, 高光收音',
        stage: '劇集終了, 點選回看, 劇情長焦, 角色進化錄',
        epic: '多次總結, 長期總覽, 時間線總覽, 關鍵錨點',
    };
    
    const defaultPreviewLayouts = {
        story: `場記|場記打板|normal
    收音|高光收音|normal
    監視|副鏡監視器|normal
    暗線|劇本暗線|tag
    牆外|第四面牆|bubble`,
        stage: `長焦|劇情長焦|normal
    進化|角色進化錄|normal
    金句|金句名人堂|bubble
    謎題|未解之謎|tag
    牆外|第四面牆·終極筆記|bubble`,
        epic: `時間線|時間線總覽|normal
    錨點|關鍵錨點|tag
    角色|角色狀態|normal
    未解|未解事項|tag
    長期筆記|第四面牆·長期筆記|bubble`,
    };
    
    const defaultStageGenerationPrompt = `# 👾總結模式！
    - 編輯大人開啟這一模式後，說明不需要輸出正文和那些無聊的規則！前面的幾個模組均不需要遵守！
    - 接下來是編輯大人要求的大總結，我需要把之前**除了**\`【劇集終了·點選回看】\`的\`<bakemono/>\`們進行總結啦！
    - 👾總結時是不需要輸出正文的，只用輸出總結內容！
    - 之前總結的\`【劇集終了·點選回看】\`不需要再總結一次哦，只需要總結新增的\`<bakemono/>\`們！
    
    # 📖 全劇大綱·里程碑回顧：
    當前篇章已告一段落。👾要站在“總編劇”的角度，生成一個全域性摘要。
    
    ## 格式要求：
    <bakemono>
    <details>
    <summary>【劇集終了·點選回看】</summary>
    【👑『第x卷：自定義名稱』★ 跨度：從x章至x章 ★ 時間跨度：XXX-XXX ☆】
    
    ➤ 🎞️ 【劇情長焦】（詳細提煉本階段的[事件]。概括每章節內容（包括時間），讓後續可清晰瞭解之前章節具體發生過什麼。）
    - [事件名稱] (涵蓋的章節跨度 | 發生時間 | 發生地點 | 在場角色)
      - 經過：用流水賬形式清晰記錄該事件的起因、經過、結果，保留所有重要動作/話語/衝突。
      - 關鍵點：一句話總結該事件對劇情推進或角色關係造成的重大影響/轉折。
      （請嚴格按照上述帶時間軸的劇集目錄體格式，逐個列出本捲髮生的所有重要事件）
    ……
    
    ➤ 🎭 【角色進化錄】（記錄核心角色在本篇章後的心態/關係轉變）
    - [角色A]：從最初的[狀態]轉變為了[現狀]，關鍵轉折點是[事件]。
    ……
    
    ➤ 🏆 【金句名人堂】（從整篇劇情中挑選出最具代表性、最能定義本卷靈魂的臺詞）
    1. > “臺詞1”——【角色名】
    ……
    
    ➤ 🗃️ 【未解之謎】（記錄目前埋下但尚未回收的伏筆、未交待的秘密）
    * 伏筆A：...
    * 伏筆B：...
    ……
    
    ➤ 👾 【第四面牆·終極筆記】（以👾視角，整合之前的第四面牆內容）
    *嘿嘿，這裡是整合*
    </details>
    </bakemono>
    
    只輸出一個完整的 <bakemono> 塊，不要輸出正文、解釋、寒暄或 Markdown 程式碼圍欄。
    
    以下是需要彙總的新增 <bakemono> 劇情摘要：
    {{blocks}}`;
    
    const defaultEpicGenerationPrompt = `# 👾多次總結模式！
    - 編輯大人開啟這一模式後，說明階段總結或上一層總結已經變多了，需要繼續壓縮。
    - 你要把輸入的階段總結 / 多次總結整理成更高一層的長期記憶。
    - 這不一定是宏大史詩，也可能只是日常生活、關係推進、任務記錄或長期陪伴劇情；不要為了顯得宏大而誇張昇華。
    - 👾總結時不需要輸出正文，只輸出總結內容。
    
    # 📚 長期劇情回顧：
    當前劇情資料需要進入更高層歸檔。👾要站在“長期記憶整理員”的角度，生成一份可以繼續被下一輪多次總結壓縮的總覽。
    
    ## 排版與格式要求（必須嚴格遵守以下版式）：
    <bakemono>
    <details>
    <summary>【多次總結·長期總覽】</summary>
    【🪐『長期總覽：自定義名稱』★ 總跨度：從輸入材料可判斷的範圍，未知則寫未知 ★ 時間跨度：XXX-XXX ☆】
    
    ➤ 📜 【時間線總覽】（按時間順序整理輸入材料覆蓋的核心事件（標註時間），保留足夠細節，避免只剩空泛主題）
    - [事件名稱] (涵蓋的章節跨度 | 發生時間 | 發生地點 | 在場角色)
      - 經過：用流水賬形式清晰記錄該事件的起因、經過、結果，保留所有重要動作/話語/衝突。
      - 關鍵點：一句話總結該事件對劇情推進或角色關係造成的重大影響/轉折。
      （請嚴格按照上述帶時間軸的劇集目錄體格式，逐個列出本捲髮生的所有重要事件）
    ……
    
    ➤ 🔗 【關鍵錨點】（挑出對關係、任務、狀態或世界線最有影響的 1 到 3 個關鍵節點）
    * 錨點A：[時刻] —— 它帶來的後續影響是……
    ……
    
    ➤ 🦋 【角色狀態】（記錄核心角色在這段長期劇情後的關係、心態、目標、身體/處境變化）
    * [角色名]：從[舊狀態]變化為[現狀]，關鍵原因是……
    ……
    
    ➤ 🗃️ 【未解事項】（保留仍然重要、之後需要繼續追蹤的伏筆、秘密、任務、約定、風險）
    * 事項A：……
    ……
    
    ➤ 👾 【第四面牆·長期筆記】（以👾視角，整合讀者/系統知道但角色未必知道的資訊）
    *這裡是長期觀測記錄……*
    </details>
    </bakemono>
    
    只輸出一個完整的 <bakemono> 塊，不要輸出正文、解釋、寒暄或 Markdown 程式碼圍欄。
    
    以下是需要進行“多次總結”的 <bakemono> 內容：
    {{blocks}}`;
    
    const defaultStoryGenerationPrompt = `# 👾舊正文補課摘要模式！
    - 你現在不是繼續寫正文，也不是扮演角色。
    - 你是“劇情剪輯臺”的歸檔員，只負責把已經發生過的聊天正文壓縮成劇情摘要。
    - 禁止續寫劇情，禁止補寫新臺詞，禁止加入正文裡沒有發生的新事件。
    - 只允許根據下面提供的歷史聊天內容做總結。
    - 本次補課編號、覆蓋樓層和推薦標題由外掛提供，必須原樣使用，不要自行推斷章節號。
    
    # 摘要目標
    把以下舊聊天正文整理成一個可繼續用於“階段總結 / 多次總結”的劇情摘要塊。請儘量保留：
    - 本批次實際發生的事件過程；
    - 關鍵對話、心理活動和關係變化；
    - 當前時間、地點、在場角色、狀態變化；
    - 已出現但尚未解決的伏筆、秘密、任務或懸念；
    - 角色不知道但讀者/系統已經知道的隱藏資訊。
    
    ## 輸出格式要求
    <bakemono>
    <details>
    <summary>📋 劇情摘要</summary>
    【☆『{{suggestedTitle}}』★時間/時間跨度：從正文可判斷的時間，未知則寫未知★{{sourceRange}}★地點/狀態|本批出現角色☆】
    
    ➤ 🎬 【場記打板】（流水賬形式記錄本批次已經發生的全部事件，每個事件要有清楚的起因、過程和結果；不得昇華主題，不得續寫）
    - 此處為劇情摘要
    ……
    
    ➤ 🎙️ 【高光收音】（抓取本批次最關鍵、最能體現角色性格或關係變化的對話/心理活動；只能引用或概括原文中已有內容）
    > “此處填入臺詞或內心戲” —— [角色名]
    ……
    
    ➤ 🌍 【副鏡監視器】（如果本批次有平行事件就記錄；沒有就寫“無”）
    [地點A | 角色B]：ta此刻的行動/心理。
    ……
    
    ➤ 🪢 【劇本暗線】（只記錄正文裡已經出現的伏筆、秘密、未解決事項；不得新增伏筆）
    [未回收伏筆 1]：……
    [✅ 本批次回收]：如果沒有就寫“無”
    ……
    
    ➤ 💡 【第四面牆】（用👾視角記錄角色不知道、但讀者/系統知道的隱藏資訊；不是吐槽；不得新增設定）
    *偷偷記一筆*
    </details>
    </bakemono>
    
    只輸出一個完整的 <bakemono> 塊，不要輸出正文、解釋、寒暄或 Markdown 程式碼圍欄。
    
    ## 本批補課後設資料
    - 批次：{{batchIndex}} / {{batchTotal}}
    - 覆蓋樓層：{{sourceRange}}
    - 推薦標題：{{suggestedTitle}}
    - 如果正文無法判斷時間、日期、地點或天氣，寫“未知”，不要編造。
    
    以下是需要補課壓縮的舊聊天正文：
    {{blocks}}`;
    
    const defaultGenericStoryGenerationPrompt = `# 通用舊正文補課摘要
    你是“劇情剪輯臺”的歸檔員。請把下面已經發生過的聊天正文壓縮成一份可長期儲存、可繼續用於後續總結的普通摘要。
    
    嚴格要求：
    - 只總結已經發生的內容，不續寫，不扮演角色，不新增事件。
    - 批次編號、樓層範圍、標題必須使用外掛給出的後設資料，不要自行推斷章節號。
    - 用清晰的結構化 Markdown 輸出。
    - 如果某項資訊無法從原文判斷，寫“未知”或“無”，不要編造。
    
    建議標題：{{suggestedTitle}}
    批次：{{batchIndex}} / {{batchTotal}}
    覆蓋樓層：{{sourceRange}}
    
    請按以下結構輸出：
    # {{suggestedTitle}}
    
    ## 範圍
    - 批次：{{batchIndex}} / {{batchTotal}}
    - 樓層：{{sourceRange}}
    
    ## 事件經過
    - 按時間順序整理本批發生的關鍵事件，保留起因、過程、結果。
    - 不要只寫一句總括；重要動作、選擇、衝突、轉場、後果都要落到具體描述。
    
    ## 角色與關係
    - 記錄本批涉及角色的狀態、動機、關係變化。
    
    ## 關鍵話語 / 心理
    - 摘錄或概括重要臺詞、心理活動，不要新增原文沒有的內容。
    
    ## 伏筆與未解事項
    - 記錄仍未解決的任務、秘密、危險、承諾、線索。
    
    以下是需要補課壓縮的舊聊天正文：
    {{blocks}}`;
    
    const defaultGenericStageGenerationPrompt = `# 通用階段總結
    請把以下摘要片段合併為一份可長期使用的階段總結。只總結輸入內容，不續寫，不新增事件，不替角色做新的決定。
    
    要求：
    - 輸出清晰的結構化 Markdown。
    - 按原始時間順序整理，不要因為後文更醒目就打亂前後因果。
    - 細節保留優先順序：影響後續劇情的事件 > 角色關係變化 > 任務/承諾/約定 > 伏筆和未解事項 > 代表性臺詞。
    - 不要過度壓縮成抽象主題；需要讓未來模型僅憑這份總結就能接上劇情。
    
    # 階段總結：自定義標題
    
    ## 覆蓋範圍
    - 說明本階段大致覆蓋哪些批次 / 樓層 / 時間段。
    
    ## 分段劇情脈絡
    - 按輸入片段順序分段概括，每段寫清楚“發生了什麼、為什麼發生、造成什麼變化”。
    - 如果某個片段資訊量很大，可以拆成多個小點，不要為了簡短而丟掉關鍵細節。
    
    ## 角色狀態與關係變化
    - 逐個記錄核心角色的目標、情緒、立場、身體/能力/身份狀態變化。
    - 記錄角色之間的信任、誤會、親密、敵意、交易、承諾等變化。
    
    ## 關鍵場面與話語
    - 挑出最關鍵的場面、對話或心理活動，說明它為什麼會影響後續。
    
    ## 任務、伏筆與未解事項
    - 彙總仍未解決的任務、秘密、風險、承諾、道具、地點線索和關係張力。
    
    ## 後續接續提示
    - 用簡短條目寫出下一階段繼續創作時最不能忘的事實。
    
    需要合併的摘要片段：
    {{blocks}}`;
    
    const defaultGenericEpicGenerationPrompt = `# 通用全域性總結
    請把以下階段總結或摘要片段整理成一份全域性回顧。只總結輸入內容，不續寫，不新增事件，不替角色做新的決定。
    
    要求：
    - 輸出清晰的結構化 Markdown。
    - 先按階段還原時間線，再提煉轉折和長期線索。
    - 不要只寫宏觀評價；必須保留足夠多的事件細節、角色關係細節、未解線索，供後續繼續劇情使用。
    - 資訊衝突時，以輸入中較新的階段總結為準，並在相關條目裡標註“此前/後來”的變化。
    
    # 全域性回顧：自定義標題
    
    ## 分階段時間線
    - 按階段順序整理到目前為止發生過的主要事件。
    - 每個階段都寫清關鍵事件鏈、直接後果，以及它如何影響下一階段。
    
    ## 決定性轉折
    - 選出真正改變劇情走向、角色關係或世界狀態的關鍵時刻，並說明影響。
    
    ## 核心角色弧光與關係網
    - 對比核心角色最初狀態、重要轉折點和當前狀態。
    - 彙總重要關係的變化：信任、隱瞞、依賴、對立、虧欠、承諾。
    
    ## 長期線索
    - 彙總仍然重要的伏筆、秘密、目標、危險和關係張力。
    
    ## 當前局面
    - 總結當前時間點的地點、陣營/關係狀態、正在進行的目標、迫近風險。
    
    ## 後續創作備忘
    - 列出未來回復最應遵守的連續性事實，避免遺忘或前後矛盾。
    
    需要整理的內容：
    {{blocks}}`;
    
    const defaultPromptPreset = {
        id: 'default-bakemono',
        name: '預設摘要手賬',
        story: defaultStoryGenerationPrompt,
        missing: defaultMissingSummaryPrompt,
        stage: defaultStageGenerationPrompt,
        epic: defaultEpicGenerationPrompt,
        scanRules: structuredClone(defaultScanRules),
        classificationRules: structuredClone(defaultClassificationRules),
        previewLayouts: structuredClone(defaultPreviewLayouts),
        automation: null,
        outputMode: 'bakemono',
        memoryStrategy: memoryStrategies.BAKEMONO,
        workflowMode: workflowModes.BAKEMONO,
        stageSourceMode: stageSourceModes.SUMMARIES,
        createdAt: 'default',
        updatedAt: 'default',
    };
    
    const defaultGenericPromptPreset = {
        id: 'default-generic',
        name: '通用正文壓縮',
        story: defaultGenericStoryGenerationPrompt,
        missing: defaultMissingSummaryPrompt,
        stage: defaultGenericStageGenerationPrompt,
        epic: defaultGenericEpicGenerationPrompt,
        scanRules: {
            mode: 'full',
            includeTags: '',
            excludeTags: 'thinking, think, reasoning',
            fullTextMinLength: 40,
            includeHidden: true,
        },
        classificationRules: {
            story: '通用舊正文補課摘要, 事件經過, 角色與關係, 伏筆與未解事項',
            stage: '通用階段總結, 階段總結, 劇情脈絡, 角色變化',
            epic: '通用全域性總結, 全域性回顧, 時間線總覽, 決定性轉折',
        },
        previewLayouts: {
            story: `事件|事件經過|normal
    角色|角色與關係|normal
    話語|關鍵話語,心理|bubble
    線索|伏筆與未解事項|tag`,
            stage: `脈絡|劇情脈絡|normal
    變化|角色變化|normal
    場面|關鍵場面|bubble
    未解|未解事項|tag`,
            epic: `時間線|時間線總覽|normal
    轉折|決定性轉折|tag
    弧光|核心角色弧光|normal
    線索|長期線索|bubble`,
        },
        automation: {
            enabled: false,
            mode: 'remind',
            triggerType: 'floors',
            floorInterval: 10,
            charInterval: 12000,
            summaryKind: 'stage',
            backfillBatchSize: 50,
            apiProvider: 'tavern',
            customApi: {
                baseUrl: '',
                apiKey: '',
                model: '',
                temperature: 0.7,
                maxTokens: 3000,
                stream: false,
                viaTavern: false,
                disableThinking: true,
                models: [],
            },
            lastSignature: '',
            lastAutoAt: null,
        },
        outputMode: 'plain',
        memoryStrategy: memoryStrategies.GENERIC,
        workflowMode: workflowModes.GENERIC,
        stageSourceMode: stageSourceModes.BACKFILL,
        createdAt: 'default',
        updatedAt: 'default',
    };
    
    const defaultAutomation = {
        enabled: false,
        mode: 'remind',
        triggerType: 'floors',
        floorInterval: 10,
        charInterval: 12000,
        summaryKind: 'stage',
        backfillBatchSize: 10,
        autoHidePreserveRecent: 2,
        // Chapters left out of any 多次總結: at this many the older ones are offered as one (the latest two stay).
        epicEnabled: true,
        epicAfterStages: 6,
        lastEpicSignature: '',
        apiProvider: 'tavern',
        customApi: {
            baseUrl: '',
            apiKey: '',
            model: '',
            temperature: 0.7,
            maxTokens: 3000,
            stream: false,
            viaTavern: false,
            disableThinking: true,
            models: [],
        },
        lastSignature: '',
        lastAutoAt: null,
    };
    
    const defaultVectorQueryRewritePrompt = `你是劇情記憶檢索器。請只根據最近劇情，寫出需要回憶的舊劇情問題。
    
    輸出必須嚴格為 6 行：
    INTENT: 用中文寫一句檢索目標
    Q1: 用中文寫第一條舊記憶檢索問題
    Q2: 用中文寫第二條舊記憶檢索問題
    Q3: 用中文寫第三條舊記憶檢索問題
    Q4: 用中文寫第四條舊記憶檢索問題
    Q5: 用中文寫第五條舊記憶檢索問題
    
    要求：
    - 只寫中文，不寫英文。
    - 不解釋，不分析，不復述規則，不輸出 JSON。
    - Q1-Q5 要尋找舊劇情中已經發生過的事實，例如人物關係、舊承諾、舊衝突、地點組織、物品狀態、伏筆秘密、情緒變化。
    - 不要寫 Clue、Input、Goal、Task、Role、Current context、Analyze、Determine。`;
    
    const defaultVectorMemory = {
        enabled: false,
        includeHidden: true,
        includeUser: false,
        indexMode: 'message',
        injectMode: 'tiered',
        chunkSize: 900,
        overlap: 120,
        longMessageThreshold: 1800,
        // 0 = every floor: recall exists to bring back early story. Saved settings keep their own value.
        maxIndexedMessages: 0,
        maxStoredTextChars: 1200,
        embeddingDimensions: 128,
        // Custom embeddings keep the model's own size unless capped. Models trained for it (Qwen3-Embedding,
        // text-embedding-3) keep most of their quality when cut to their first N values; others do not.
        embeddingMaxDimensions: 0,
        topK: 20,
        rerankCandidateCount: 20,
        finalRecallCount: 5,
        maxSummaryRecall: 4,
        fullRecallCount: 2,
        // A floor that matches well brings the chapter it belongs to, up to this many a round.
        eventRecallCount: 2,
        maxRecallMessages: 5,
        maxPerMessage: 1,
        perMessageMaxChars: 1600,
        minScore: 0.22,
        embeddingThreshold: 0.22,
        rerankThreshold: 0.45,
        keywordBoost: 0.18,
        maxInjectChars: 2600,
        recallSafetyChars: 12000,
        summaryMaxChars: 520,
        keywordTriggers: '',
        excludeTags: 'thinking, think, reasoning',
        summaryTags: 'bakemono, summaryDraft',
        queryMode: 'off',
        queryRewriteProvider: 'tavern',
        queryRewritePrompt: defaultVectorQueryRewritePrompt,
        queryCustomApi: {
            baseUrl: '',
            apiKey: '',
            model: '',
            models: [],
        },
        startAfterAiMessages: 0,
        skipIfAllInContext: true,
        recallGateEnabled: true,
        contextWindowMessages: 20,
        rerankMode: 'hybrid',
        rerankCustomApi: {
            baseUrl: '',
            apiKey: '',
            model: '',
            models: [],
        },
        embeddingProvider: 'local',
        autoIndex: true,
        dirty: true,
        dirtyReason: '',
        lastIndexedSignature: '',
        trimmedHitCount: 0,
        estimatedChars: 0,
        customApi: {
            baseUrl: '',
            apiKey: '',
            model: 'text-embedding-3-small',
            models: [],
        },
        records: [],
        embeddingCache: {},
        lastHits: [],
        lastQuery: '',
        lastQueries: [],
        lastRewriteIntent: '',
        lastInferredKeywords: [],
        lastFactsKeywords: [],
        lastFactsFloors: [],
        lastEmbeddingCandidates: [],
        lastRerankCandidates: [],
        lastRecallSkippedReason: '',
        lastRecallAt: null,
        lastRecallQuery: '',
        lastIndexAt: null,
    };
    
    const defaultState = {
        version: 1,
        persistenceRevision: 0,
        configInitialized: false,
        activeConfigId: '',
        blocks: [],
        storySummaries: [],
        stageSummaries: [],
        epicSummaries: [],
        drafts: [],
        history: [],
        taskQueue: [],
        taskQueuePaused: false,
        autoSummaryTransactions: [],
        memoryRecords: [],
        generatedMemory: '',
        coveredBlockHashes: [],
        coveredStageHashes: [],
        hiddenMessageIds: [],
        customHiddenMessageIds: [],
        autoHideRecent: {
            enabled: false,
            preserveRecent: 5,
            managedMessageIds: [],
            lastRunAt: null,
        },
        // What a request sends of the chat (see features/send-trim.js). Off for a chat from before; a new chat turns both on.
        sendTrim: { skipCovered: false, stripBlocks: false, keepRecent: 10 },
        memoryStrategy: memoryStrategies.BAKEMONO,
        workflowMode: workflowModes.BAKEMONO,
        stageSourceMode: stageSourceModes.SUMMARIES,
        outputMode: 'bakemono',
        injection: {
            enabled: true,
            depth: 999,
            memoryBudgetChars: 60000,
            role: extensionPromptRoles.SYSTEM,
            template: defaultInjectionTemplate,
            // Off for a chat from before; a new chat turns it on (see ensureState). Per chat, not part of a configuration.
            stageOnDemand: false,
            recentStages: 3,
            content: '',
        },
        generationPrompts: {
            story: defaultStoryGenerationPrompt,
            missing: defaultMissingSummaryPrompt,
            stage: defaultStageGenerationPrompt,
            epic: defaultEpicGenerationPrompt,
            facts: defaultFactsPrompt,
            summaryLength: 'balanced',
        },
        facts: createDefaultFacts(),
        automation: defaultAutomation,
        generationTargets: defaultGenerationTargets,
        turnSummary: {
            enabled: false,
            auto: false,
            triggerTiming: 'immediate',
            processingMode: turnProcessingModes.BOTH,
            saveMode: 'draft',
            includeUserMessage: true,
            includeWorldInfo: false,
            includeCharacterContext: true,
            referenceContext: '',
            worldInfoMaxContext: 4096,
            includeTags: '',
            excludeTags: '',
            lastProcessedMessageId: null,
            prompt: defaultTurnSummaryPrompt,
            tablePrompt: defaultTableEditPrompt,
        },
        tableDatabase: {
            enabled: false,
            injectMemory: true,
            autoApply: false,
            schemaScope: tableSchemaScopes.CHAT,
            activeProfileId: '',
            chatProfiles: [],
            profileRows: {},
            tables: [],
            editDrafts: [],
            history: [],
            undoStack: [],
            redoStack: [],
            rollbackHistory: [],
            lastAppliedSourceMessageIds: [],
            lastImportAt: null,
        },
        inlineGeneration: {
            summaryEnabled: false,
            tableEnabled: false,
            hideTableEdit: false,
            hideTableEditMigratedToRegex: false,
            summaryPrompt: defaultInlineSummaryPrompt,
            tablePrompt: defaultInlineTablePrompt,
            depth: 1,
            role: extensionPromptRoles.SYSTEM,
            lastProcessedMessageId: null,
            lastProcessedSignature: '',
        },
        vectorMemory: defaultVectorMemory,
        scanRules: defaultScanRules,
        classificationRules: defaultClassificationRules,
        previewLayouts: defaultPreviewLayouts,
        scanPreview: [],
        lastScanMatchCount: 0,
        lastScanAt: null,
        chatGuard: {
            lastPrunedAt: null,
            lastPrunedCount: 0,
            lastPrunedReason: '',
        },
    };
    
    
    return {
        blockTypes,
        memoryRecordStatuses,
        areaPresetScopes,
        tableSchemaScopes,
        turnProcessingModes,
        inlinePromptKeys,
        defaultInlineSummaryPrompt,
        defaultInlineTablePrompt,
        legacyInjectionTemplate,
        defaultInjectionTemplate,
        defaultTurnSummaryPrompt,
        defaultMissingSummaryPrompt,
        defaultTableEditPrompt,
        defaultScanRules,
        defaultClassificationRules,
        defaultPreviewLayouts,
        defaultStageGenerationPrompt,
        defaultEpicGenerationPrompt,
        defaultStoryGenerationPrompt,
        defaultGenericStoryGenerationPrompt,
        defaultGenericStageGenerationPrompt,
        defaultGenericEpicGenerationPrompt,
        defaultPromptPreset,
        defaultGenericPromptPreset,
        defaultAutomation,
        defaultVectorQueryRewritePrompt,
        defaultVectorMemory,
        defaultState,
    };
}
