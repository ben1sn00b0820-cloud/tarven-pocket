import {migratePlaceholders} from './placeholders.js';
export const DEFAULT_PROMPT = "正常續寫正文與敘事，不要改變角色人設或寫作風格。\n每一次角色真正說出口的臺詞，都必須完整寫成 {{格式}}，不得留下沒有語音標籤的對白。標籤前的譯文是完整、自然的中文；標籤內的文本是同一句臺詞的完整原語言版本，逐句對應、語義與資訊完全一致，不概括、不漏譯、不額外擴寫。\n角色、情緒、譯文和文本都必須填寫實際內容。臺詞語言遵循：{{語言}}。旁白、動作、環境和心理描寫繼續寫成普通正文。\n不要解釋規則或輸出程式碼塊，不為未說出口的內容生成語音標籤。";
export const isPlaceholderRole=name=>/^\{\{?\s*(?:角色|角色名|role|speaker|char)\s*\}?\}$/iu.test(String(name).trim());
// Plain paired tags (no attributes), so other plugins that exclude <tag></tag> blocks can drop the voice text.
export const DEFAULT_FORMAT = '“{譯文}”<tts>{角色}|{情緒}|{文本}</tts>';
// Free prose stays byte-for-byte as written; only this tag becomes an audio control.
export const FREE_FORMAT='<tts>{角色}|{情緒}|{文本}</tts>';
export const isFreeFormat = format => format === FREE_FORMAT || format === shortVoiceFormat(FREE_FORMAT);
export function shortVoiceFormat(format) { return format.replaceAll('<tts>', '<i-tts>').replaceAll('</tts>', '</i-tts>'); }
export function builtinVoiceFormat(format, short) {
  for (const base of [DEFAULT_FORMAT, FREE_FORMAT]) if (format === base || format === shortVoiceFormat(base)) return short ? shortVoiceFormat(base) : base;
  return format;
}
export const FREE_PROMPT='正常續寫正文與敘事，不改變角色人設和文風。正文中的對白按角色卡和使用者要求自由顯示，可用英文、中文、雙語、括號或美化格式，不強制寫中文譯文。每段真正說出口的臺詞後緊接 {{格式}}，標籤內填實際角色、簡短情緒和同一句完整的朗讀原文；朗讀語言遵循 {{語言}}。不把旁白、動作和未說出口的心理活動放進配音標籤，不輸出規則解釋或程式碼塊。';
export const FREE_CONTRACT_PROMPT='【自由正文配音】正文顯示與配音標籤分開：保留正文原來的語言、引號、翻譯括號與排版，不為外掛強制改成中文。每段發言之後附一個 {{格式}}，角色、情緒和朗讀原文完整填寫，內容與對應的發言一致。換說話者另起標籤。臺詞外的敘述繼續照常輸出，不寫進 tts 標籤。不要在朗讀原文裡重複顯示用的譯文。';
// Earlier default; replies written with it keep their waves.
export const LEGACY_FORMATS = Object.freeze(['“{譯文}”<tts role="{角色}" emotion="{情緒}">{文本}</tts>']);
/** Formats tried when reading a reply: the active preset first, then the other presets, then the built-in ones. */
export function knownFormats(settings){const p=settings.presets.find(p=>p.id===settings.activePreset);return [...new Set([p?.format,...settings.presets.map(p=>p.format),DEFAULT_FORMAT,...LEGACY_FORMATS].filter(Boolean))];}
const fields=['譯文','角色','情緒','文本'];
export const escapeHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function decodeText(s){return s.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi,m=>{const names={'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"};if(names[m.toLowerCase()])return names[m.toLowerCase()];const hex=m[2].toLowerCase()==='x',n=parseInt(m.slice(hex?3:2,-1),hex?16:10);return n>0&&n<=0x10ffff?String.fromCodePoint(n):m;});}
export function compileFormat(format){if(typeof format!=='string'||format.length>2000)throw Error('臺詞格式無效');format=migratePlaceholders(format);const required=isFreeFormat(format)?fields.filter(f=>f!=='譯文'):fields;const tokens=[...format.matchAll(/\{(譯文|角色|情緒|文本)\}/g)];if(tokens.length!==required.length||required.some(f=>tokens.filter(t=>t[1]===f).length!==1))throw Error('臺詞格式需各保留一次 {譯文}、{角色}、{情緒}、{文本}');const literals=[],names=[];let at=0;for(const t of tokens){literals.push(format.slice(at,t.index));names.push(t[1]);at=t.index+t[0].length;}literals.push(format.slice(at));if(literals.some(x=>!x.length))throw Error('臺詞格式的欄位之間、開頭和結尾需要固定分隔文字');return {literals,names};}
/** Code blocks and inline code: voice tags inside them are examples, not lines. */
function codeSpans(message){return [...message.matchAll(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`/g)].map(m=>[m.index,m.index+m[0].length]);}
/** The “{譯文}”<tts>{角色}|{情緒}|{文本}</tts> shape, whose common slips can still be read. */
const tagFamily=format=>format.replace(/\s+/g,'')==='“{譯文}”<tts>{角色}|{情緒}|{文本}</tts>';
// Repairs that keep every character in place, so positions found in the repaired text hold in the original:
// <TTS> in capitals, a full-width ｜ inside a tag, *“…”* in italics (the marks go inside the quotes and are dropped
// from the translation), and "…" 「…」 『…』 ＂…＂ around the translation instead of “…”.
// A 心聲 written in marks instead of quotes (*想的話*<tts>A|心聲·…|…</tts>, also （…）) is the translation of that tag:
// its first and last mark become the quotes. Only before a tag whose 情緒 says 心聲 (many presets write actions in *…*).
const INNER_BEFORE=/(\*{1,3}|_{1,2})([^*_\n“”"「」]{1,1000}?)\1(?=<tts>[^<|]{1,100}\|\s*心聲)|（([^（）\n“”"]{1,1000})）(?=<tts>[^<|]{1,100}\|\s*心聲)/gi;
const innerQuoted=message=>message.replace(INNER_BEFORE,(m,mark,said,paren)=>paren!==undefined?'“'+paren+'”':'“'+mark.slice(1)+said+mark.slice(1)+'”');
function repaired(message){return innerQuoted(message.replace(/<\/?tts\b/gi,m=>m.toLowerCase())).replace(/(\*{1,3}|_{1,2})(["「『＂“])([^"「」『』＂“”\n]{1,1000})(["」』＂”])\1(?=<tts>)/gi,'$2$1$3$1$4').replace(/<tts>[^<]{0,6000}<\/tts>/g,m=>m.replace(/｜/g,'|')).replace(/(["「『＂])([^"「」『』＂“”\n]{1,1000})(["」』＂])(?=<tts>)/g,(m,a,t)=>'“'+t+'”');}
function exactLines(message,literals,names,excluded){const result=[];let cursor=0,tries=0;while(cursor<message.length&&result.length<500&&tries++<2000){const start=message.indexOf(literals[0],cursor);if(start<0)break;const hidden=excluded.find(([a,b])=>a<=start&&start<b);if(hidden){cursor=hidden[1];continue;}let at=start+literals[0].length,valid=true,values={};for(let i=0;i<4;i++){const end=message.indexOf(literals[i+1],at);if(end<0){valid=false;break;}values[names[i]]=decodeText(message.slice(at,end));at=end+literals[i+1].length;}if(valid&&message.slice(start+literals[0].length,at).includes(literals[0]))valid=false;cursor=valid?at:start+literals[0].length;if(!valid||excluded.some(([a,b])=>start<b&&at>a)||fields.some(f=>!values[f]?.trim())||values.角色.length>100||values.情緒.length>100||isPlaceholderRole(values.角色))continue;
// A line quoted twice (““你好””<tts>…) matches from the inner quote: the outer opening quote is left in front and the
// outer closing one ends the translation. Both belong to the line; quotes around the whole translation are dropped.
let from=start,said=values.譯文;const lead=literals[0],close=literals[1]?.[0];if(lead&&close&&start>=lead.length&&message.slice(start-lead.length,start)===lead&&said.endsWith(close)&&(result.at(-1)?.end??0)<=start-lead.length){from=start-lead.length;said=said.slice(0,-close.length);}
const bare=said.replace(/^\s*[“"]\s*([\s\S]*?)\s*[”"]\s*$/,'$1');if(bare.trim())said=bare;
const plain=said.replace(/^(\*{1,3}|_{1,2})(?=\S)([\s\S]*?\S)\1$/,'$2');if(plain.trim())said=plain;
result.push({start:from,end:at,translation:said,role:values.角色.trim(),emotion:values.情緒.trim(),text:values.文本});}return result;}
/** What is read out without the engine's voice tags ([sigh], <break>, (laughs)), for showing. */
const voiceOnly=t=>String(t).replace(/\[[^\]]*\]|<[^>]*>|\((?:[a-z][a-z\s'-]*)\)/gi,'');
// Voice tags the exact reading skipped but that are still clear: two fields (角色|原文, the emotion is left to the
// engine), and tags with no quoted translation in front (the original text is shown instead). Others stay problems.
function looseLines(message,found,excluded){const out=[];for(const m of message.matchAll(/<tts>([^<]{1,6000}?)<\/tts>/g)){const at=m.index,end=at+m[0].length;if(found.some(l=>at<l.end&&end>l.start)||excluded.some(([a,b])=>at<b&&end>a))continue;const parts=m[1].split('|');if(parts.length<2||parts.length>3)continue;const role=decodeText(parts[0]).trim(),emotion=parts.length===3?decodeText(parts[1]).trim():'',text=decodeText(parts.at(-1)).trim();if(!role||role.length>100||emotion.length>100||isPlaceholderRole(role)||!text.trim())continue;
const before=Math.max(0,...found.map(l=>l.end).filter(e=>e<=at),...out.map(l=>l.end)),quoted=/“([^“”]{1,2000})”\s*$/.exec(message.slice(before,at));
out.push({start:quoted?at-quoted[0].length:at,end,translation:(quoted?decodeText(quoted[1]):voiceOnly(text)).trim()||text,role,emotion,text});}return out;}
// A Chinese line the model split in two — the beginning quoted, the rest only in the tag (“今天天氣真不錯”<tts>澄音|開心|
// 我們出去約會吧！</tts>) — or quoted only partly (the tag holds the whole line): the whole line is shown and spoken.
// Only for a Chinese tag (Han characters, no kana, hangul or Latin words): a translation of another language is left
// alone, and so is a Chinese pair that says the same thing in other words (they share most characters, Cantonese too).
const coreText=t=>voiceOnly(t).replace(/[\s\p{P}\p{S}]/gu,'');
const chineseText=t=>{const c=coreText(t);return /\p{Script=Han}/u.test(c)&&!/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c)&&!/[a-z]{3,}/i.test(c);};
export function mendLine(line){const t=coreText(line.translation),x=coreText(line.text);
if(!t||!x||t===x||t.includes(x)||!chineseText(line.text)||!chineseText(line.translation))return line;
if(x.includes(t))return {...line,translation:voiceOnly(line.text).trim()};
const a=new Set(t),b=new Set(x),shared=[...a].filter(c=>b.has(c)).length/Math.min(a.size,b.size);
if(shared>=0.3)return line;
const head=line.translation.trim(),joint=/[\p{P}]$/u.test(head)?'':'，';
return {...line,translation:head+joint+voiceOnly(line.text).trim(),text:head+joint+line.text.trim()};}
/** Valid paired tags are independent of the preceding prose in free mode. */
function freeLines(message) {
 const excluded=codeSpans(message), out=[];
 for(const m of message.matchAll(/<tts>([\s\S]{1,6000}?)<\/tts>/gi)) {
  if(out.length>=500)break;
  const start=m.index,end=start+m[0].length;
  if(excluded.some(([a,b])=>start<b&&end>a)||/<\/?tts\b/i.test(m[1]))continue;
  const parts=m[1].replace(/｜/g,'|').split('|');if(parts.length<2||parts.length>3)continue;
  const role=decodeText(parts[0]).trim(),emotion=parts.length===3?decodeText(parts[1]).trim():'',text=decodeText(parts.at(-1)).trim();
  if(!role||role.length>100||emotion.length>100||!text||isPlaceholderRole(role))continue;
  const before=message.slice(out.at(-1)?.end||0,start);
  const inner=/^\s*心聲/.test(parts.length===3?parts[1]:'')&&/(\*{1,3}|_{1,2})([^*_\n“”"「」]{1,1000}?)\1\s*$|（([^（）\n“”"]{1,1000})）\s*$/.exec(before);
  const visible=inner||/(\*{0,3}|_{0,2})(?:“[^“”\n]+”|"[^"\n]+"|「[^「」\n]+」|『[^『』\n]+』)(?:\s*[（(][^()（）\n]*[）)])?\1\s*$/.exec(before);
  out.push({start,end,translation:visible?decodeText(inner?(inner[2]??inner[3]).trim():visible[0].trim().replace(/^[*_]+|[*_]+$/g,'')):voiceOnly(text).trim()||text,role,emotion,text,tagOnly:true,...(visible?{displayStart:start-visible[0].length}:{})});
 }
 return out;
}
export function parseDialogue(message,format=DEFAULT_FORMAT){
 const original=String(message), builtin=builtinVoiceFormat(format,false);
 if (original.length>500000) return [];
 if ((builtin===DEFAULT_FORMAT || builtin===FREE_FORMAT) && /<\/?i-tts(?=[\s>])/i.test(original)) {
   // Reuse the repairs for quotes, inner speech and free prose. Return offsets in the original message.
   const offsets=[];
   const normalized=original.replace(/<(\/?)i-tts(?=[\s>])/gi,(tag,slash,at)=>{
     offsets.push(at+1+slash.length-2*offsets.length);
     return '<'+slash+'tts';
   });
   const restore=pos=>{
     let low=0,high=offsets.length;
     while(low<high){const mid=(low+high)>>>1;if(offsets[mid]<pos)low=mid+1;else high=mid;}
     return pos+2*low;
   };
   return parseDialogue(normalized,builtin).map(line=>({...line,start:restore(line.start),end:restore(line.end),...(line.displayStart===undefined?{}:{displayStart:restore(line.displayStart)})}));
 }
 format=builtin;
format=migratePlaceholders(format);const {literals,names}=compileFormat(format);message=String(message);if(message.length>500000)return [];if(isFreeFormat(format))return freeLines(message);
// A straight quote right outside a curly one ("“你好”"<tts>…) counts as a second curly quote. Same length, so positions hold.
if(literals[0]==='“')message=message.replace(/"(?=“)/g,'“').replace(/”"/g,'””');
const family=tagFamily(format);if(family)message=repaired(message);
const excluded=codeSpans(message),found=exactLines(message,literals,names,excluded);
return (family?[...found,...looseLines(message,found,excluded)].sort((a,b)=>a.start-b.start):found).map(mendLine);}
/** Voice tags in a reply that were not read as lines (lines: what was read), each with why, for the hint under the
 *  reply and the self-check. */
export function dialogueProblems(message,lines=[]){const text=String(message);if(!/<(?:i-tts|tts)(?=[\s/>])/i.test(text)||text.length>500000)return [];const fixed=repaired(text.replace(/"(?=“)/g,'“').replace(/”"/g,'””')),excluded=codeSpans(fixed),problems=[];
for(const m of fixed.matchAll(/<(?:i-tts|tts)(?=[\s/>])[^>]*>/gi)){const at=m.index;if(lines.some(l=>at>=l.start&&at<l.end)||excluded.some(([a,b])=>at>=a&&at<b))continue;
const tag=m[0].match(/^<([\w-]+)/)[1],close=fixed.indexOf('</'+tag+'>',at),next=fixed.indexOf('<'+tag,at+m[0].length),open=close<0||(next>=0&&next<close);
const inner=open?'':fixed.slice(at+m[0].length,close),parts=inner.split('|'),role=decodeText(open?fixed.slice(at+m[0].length).split(/[|<\n]/)[0]:parts[0]).trim();
let reason;if(open)reason='標籤沒有閉合，少了 </'+tag+'>';else if(m[0]!=='<'+tag+'>')reason='標籤寫法不對，應該是 <'+tag+'>角色|情緒|原文</'+tag+'>';else if(parts.length<2)reason='缺少分隔符 |，應該寫成 角色|情緒|原文';else if(parts.length>3)reason=`分成了 ${parts.length} 段，應該是 角色|情緒|原文 三段`;else if(!role)reason='沒有寫角色名';else if(isPlaceholderRole(role))reason=`角色名還是佔位符 ${role}`;else if(!parts.at(-1).trim())reason='沒有寫原文';else reason='格式沒認出來';
problems.push({at,role:role.slice(0,40),reason,snippet:text.slice(at,Math.min(open?at+80:close+tag.length+3,at+120))});}return problems;}
export function renderDialogue(message,format,marker,inner=[]){const lines=parseDialogue(message,format);let out='',at=0;lines.forEach((line,index)=>{out+=message.slice(at,line.start);out+=`<span class="sttts-utterance" data-sttts-line="${index}" data-sttts-token="${marker}"${inner[index]?' data-sttts-inner':''}><span class="sttts-translation" data-sttts-translation>${line.tagOnly?'':inner[index]?escapeHTML(line.translation):'“'+escapeHTML(line.translation)+'”'}</span> <button type="button" class="sttts-play" data-sttts-action="line" data-sttts-state="ungenerated" aria-label="生成並朗讀 ${escapeHTML(line.role)} 的臺詞"><span data-sttts-wave aria-hidden="true"><i data-sttts-bar></i><i data-sttts-bar></i><i data-sttts-bar></i><i data-sttts-bar></i><i data-sttts-bar></i></span></button></span>`;at=line.end;});return out+message.slice(at);}
/** Voice switched off: each tagged line shows only its Chinese translation, without the tag or the wave button. */
export function plainDialogue(message,format){const lines=parseDialogue(message,format);let out='',at=0;for(const line of lines){out+=message.slice(at,line.start)+(line.tagOnly?'':'“'+escapeHTML(line.translation)+'”');at=line.end;}return out+message.slice(at);}
export function validatePreset(p){compileFormat(p.format);if(!p.entries?.some(e=>e.enabled&&e.text?.trim()))throw Error('請啟用至少一條提示詞');const text=p.entries.filter(e=>e.enabled).map(e=>e.text).join('\n');if(!text.includes('{{格式}}')||!text.includes('{{語言}}'))throw Error('提示詞需要 {{格式}} 與 {{語言}}');for(const i of [p.injection,...p.entries.filter(e=>e.injection).map(e=>e.injection)]){if(!i||!['in_chat','in_prompt','before_prompt'].includes(i.position)||!['system','user','assistant'].includes(i.role)||!Number.isInteger(i.depth)||i.depth<0||i.depth>10000)throw Error('提示詞插入設定無效');}}
// 對白輸出硬性規則: an entry of the voice preset (id 'contract') the user may edit. {{格式}} is the preset's 臺詞格式, and
// {{錯誤示例}} {{正確示例}} are filled in that format, so changing the format never leaves the rules showing another one.
export const CONTRACT_PROMPT=['【對白輸出硬性規則】',
'每一次真正說出口的臺詞都必須使用這一完整格式：{{格式}}',
'完整覆蓋：問候、短答、感嘆、打斷、對白中的連續句子都要帶標籤；不要只給部分對白加標籤。旁白、動作、環境和未說出口的心理活動保持普通正文。',
'一一配對：一組中文譯文緊接一個語音標籤，二者對應同一個說話者的同一段連續發言。每句意思、事實、稱呼、否定、提問和先後順序都必須完整對應。譯文不能只譯開頭、概括大意、截短或用省略號代替剩餘內容；朗讀文本不得增加譯文中沒有的句子、解釋或情節。',
'分段對應：長臺詞按句或短意群拆成多組，每組都保留完整中文譯文及對應原語言文本。換說話者或中間插入動作/旁白時另起一組，不把多個人的發言塞進同一個標籤。',
'中文臺詞（最容易出錯，務必遵守）：原語言就是中文時，譯文和朗讀文本寫的是同一整句話，把整句完整寫兩遍（去掉引擎聲音標籤和停頓標記後，兩邊一字不差）。絕不能把一句話拆成兩半——前半句放譯文裡、後半句只放朗讀文本里——那樣讀者只看得到前半句。錯誤：{{錯誤示例}}；正確：{{正確示例}}。句子太長就拆成幾組，每組譯文和朗讀文本各自完整。其他語言使用忠實、完整的自然中文翻譯，不按字數比例機械刪減。',
'發聲範圍：語氣詞和停頓僅使用該角色引擎/模型支援的寫法，不把動作或心理描寫夾進朗讀文本。角色欄位填寫實際姓名，不能照抄 {角色} 或 {{角色}} 等佔位符。',
'格式完整：每一組都填寫譯文、角色、情緒、文本，格式寫完整（有成對的標籤就要閉合）；欄位內的特殊分隔符用 HTML 實體轉義（例如 &quot;、&lt;、&gt;、&amp;），完整的一組不要寫進程式碼塊。',
'輸出前自行核對：每段發聲是否都有完整格式；每組譯文與朗讀內容是否逐句對應且無漏譯、無增寫；所有標籤是否閉合。在心裡核對就好，不寫出核對過程。'
].join('\n');
/** The sentence the rules ended with before 0.7.78, and what replaces it in saved presets. Read as "output only the body",
 *  it made models leave out what the card or preset asks for after it (thinking, MVU 狀態列, 選項). */
export const CONTRACT_OLD_END='直接輸出檢查後的正文，不輸出核對過程。',CONTRACT_NEW_END='在心裡核對就好，不寫出核對過程。';
/** Said after everything the plugin adds to a story request: the rules only add to the reply, never cut it down. */
export const KEEP_REPLY='【以上是外掛補充的寫法】這些規則只管臺詞、插圖、手機這些內容怎麼寫，不改變回復的其他部分：預設和角色卡要求的思考過程、狀態列、選項、變數更新等內容，照常按它們原來的要求完整輸出，不要省略。';
/** 朗讀規則: the voice preset's entry (id 'reading') where each speaker's engine rules go ({{朗讀規則}}). */
export const READING_PROMPT='{{朗讀規則}}';
/** One line in the preset's format, for the examples of the rules. */
export const formatExample=(format,values)=>String(format).replace(/\{(譯文|角色|情緒|文本)\}/g,(m,key)=>values[key]??m);
/** The rules' placeholders filled for a preset's format. */
export function fillContract(text,format){const half='今天天氣真不錯',whole='今天天氣真不錯，我們出去約會吧，那一定很棒！';
 return String(text).replaceAll('{{格式}}',format).replaceAll('{{錯誤示例}}',formatExample(format,{譯文:half,角色:'小林',情緒:'開心',文本:'我們出去約會吧，那一定很棒！'})).replaceAll('{{正確示例}}',formatExample(format,{譯文:whole,角色:'小林',情緒:'開心',文本:whole}));}
export function dialogueContract(format,template=CONTRACT_PROMPT){return fillContract(template,format);}
/** Prompt entries for the story request. only: names of this chat's speakers; the language line lists just them. */
export function promptPlan(settings,rules,only=null){const p=settings.presets.find(p=>p.id===settings.activePreset);if(!p)return [];validatePreset(p);const named=(()=>{const all=settings.routes.filter(r=>!isPlaceholderRole(r.name));if(!Array.isArray(only))return all;const wanted=new Set(only.map(n=>String(n).trim()));return all.filter(r=>wanted.has(r.name));})();const language='預設臺詞語言：'+settings.general.defaultLanguage+(named.length?'；'+named.map(r=>`${r.name}：${r.language||settings.general.defaultLanguage}`).join('；'):'');const entries=p.entries.filter(e=>e.enabled&&e.text.trim())
// The rules are entries of their own (朗讀規則, 對白輸出硬性規則) since 0.7.58; a preset without them (made elsewhere and not
// opened since) still gets them after its first entry, as before.
const own=p.entries.some(e=>e.id==='contract'||e.id==='reading'||/\{\{朗讀規則\}\}/.test(e.text));const plan=entries.map((e,index)=>{const i=e.injection||p.injection;return {key:'sttts.entry.'+String(index).padStart(4,'0'),text:fillContract(e.text.replaceAll('{{朗讀規則}}',rules),p.format).replaceAll('{{語言}}',language),position:{in_chat:1,in_prompt:0,before_prompt:2}[i.position],depth:i.position==='in_chat'?i.depth:0,role:i.position==='in_chat'?{system:0,user:1,assistant:2}[i.role]:0};});const tail=plan[0];if(tail&&!own)tail.text+='\n\n'+rules+'\n\n'+dialogueContract(p.format);return plan;}
// 前端美化 cards: their regex may put the reply into a code block or a whole HTML page that 酒館助手 draws in a frame of
// its own, where the plugin's styles and clicks do not reach. The waves that landed in such places are taken back out,
// leaving the translation as written, so the card looks as it was made (the lines still play from 整條播放 and 聽取).
const FRAMED = /```[\s\S]*?(?:```|$)|<(?:!doctype\s+html|html)\b[\s\S]*?(?:<\/html\s*>|$)/gi;
const WAVE = /<span class="sttts-utterance"[^>]*><span class="sttts-translation"[^>]*>([\s\S]*?)<\/span> <button type="button" class="sttts-play"[^>]*>[\s\S]*?<\/button><\/span>/g;
export function unwaveFramed(text){return String(text).replace(FRAMED,block=>unmark(block.replace(WAVE,'$1')));}
// Marks before markup: a 前端美化 card's regex often wraps runs of plain text (each paragraph in its own card); a wave
// button put in before the regex is a tag in the middle of the run and cuts the card in two. So before the regex each
// line is only “譯文” between invisible marks (Unicode private use: OPEN, the line's number, MID … CLOSE), which the
// regex and Markdown read as ordinary text; once they have run, waveMarks turns the marks into the wave.
const ch = n => String.fromCharCode(n), MARK_OPEN = ch(0xE000), MARK_MID = ch(0xE001), MARK_CLOSE = ch(0xE002), MARK_BASE = 0xE100;
const MARKED = new RegExp(`${MARK_OPEN}([${ch(0xE100)}-${ch(0xE8FF)}])${MARK_MID}([^]*?)${MARK_CLOSE}`, 'g'), MARK_LEFT = new RegExp(`${MARK_OPEN}[${ch(0xE100)}-${ch(0xE8FF)}]?${MARK_MID}?|${MARK_CLOSE}`, 'g');
const waveButton = role => `<button type="button" class="sttts-play" data-sttts-action="line" data-sttts-state="ungenerated" aria-label="生成並朗讀 ${escapeHTML(role)} 的臺詞"><span data-sttts-wave aria-hidden="true"><i data-sttts-bar></i><i data-sttts-bar></i><i data-sttts-bar></i><i data-sttts-bar></i><i data-sttts-bar></i></span></button>`;
/** Each tagged line as its “translation” between marks, for the stage before a card's regex. inner: per line, whether it
 *  is a 心聲 (shown without quotes, in the italics of the story's thoughts: see waveMarks). */
export function markDialogue(message, format, inner = []) {
  const lines = parseDialogue(message, format); let out = '', at = 0;
  lines.forEach((line, index) => { out += message.slice(at, line.start) + MARK_OPEN + String.fromCharCode(MARK_BASE + index) + MARK_MID + (line.tagOnly?'':inner[index]?escapeHTML(line.translation):`“${escapeHTML(line.translation)}”`) + MARK_CLOSE; at = line.end; });
  return out + message.slice(at);
}
/** Whether html has a tag without its pair (line breaks aside): pairs are taken out from the inside until none are left. */
function cutInto(html) {
  let t = String(html).replace(/<br\s*\/?>/gi, ''), before;
  do { before = t; t = t.replace(/<([A-Za-z][\w-]*)(?:\s[^<>]*)?>([^<]*)<\/\1\s*>/g, '$2'); } while (t !== before);
  return t.includes('<');
}
/** After the regex and Markdown: the marks become the waves (roles: the lines' speakers, for the button's label). Marks a
 *  card's regex pulled apart are only taken away. */
export function waveMarks(html, marker, roles = [], inner = []) {
  return String(html).replace(MARKED, (m, n, text) => { const index = n.charCodeAt(0) - MARK_BASE;
    // A line the regex cut into (a tag left open or closed inside it) keeps its text and gets no wave. Whole pairs are
    // fine: the tavern puts every “quote” in <q>, Markdown adds <em> and <strong>.
    if (cutInto(text)) return text;
    return `<span class="sttts-utterance" data-sttts-line="${index}" data-sttts-token="${marker}"${inner[index] ? ' data-sttts-inner' : ''}><span class="sttts-translation" data-sttts-translation>${text}</span> ${waveButton(roles[index] || '')}</span>`; }).replace(MARK_LEFT, '');
}
/** Marks without their waves (inside a framed block, or when nothing turns them into waves). */
export const unmark = text => String(text).replace(MARKED, '$2').replace(MARK_LEFT, '');
