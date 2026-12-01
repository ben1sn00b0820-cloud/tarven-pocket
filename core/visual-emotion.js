// Local visual interpretation only. Never rewrites the emotion or text sent to a speech engine.
const RULES = [
  ['angry', /冷笑|嘲笑|譏笑|獰笑|嗤笑/gi],
  ['sad', /苦笑|慘笑/gi],
  ['nervous', /乾笑|假笑|賠笑|訕笑/gi],
  ['happy', /tears? of joy|crying (?:with|for) joy|喜極而泣|笑出眼淚/gi],
  ['happy', /\b(?:happy|joy(?:ful)?|cheer(?:ful|ing)?|laugh(?:ing|s)?|smil(?:e|ing)|giggl(?:e|ing)|delight(?:ed|ful)?|playful|teas(?:e|ing)|proud|smug|excited|sing(?:ing)?)\b|開心|高興|愉快|雀躍|得意|歡喜|俏皮|調侃|笑/gi],
  ['angry', /\b(?:angry|annoy(?:ed|ing)?|furious|rage|irritat(?:ed|ing)|mad|shout(?:ing)?|yell(?:ing)?)\b|生氣|憤怒|憤|惱|不滿|煩躁|不耐煩|怒|吼|兇/gi],
  ['sad', /\b(?:sad(?:ly)?|unhappy|cry(?:ing)?|tears?|tearful|sob(?:bing)?|sorrow(?:ful)?|grief|hurt|lonely|melanchol(?:y|ic)|whimper(?:ing)?)\b|難過|傷心|哭|淚|悲|委屈|失落|沮喪|心酸|哽咽/gi],
  ['surprised', /\b(?:surpris(?:e|ed)|shock(?:ed)?|startl(?:ed|ing)|amaz(?:ed|ing)|astonish(?:ed)?|gasp(?:ing)?)\b|驚訝|驚|嚇了一跳|震驚|愣/gi],
  ['shy', /\b(?:shy|blush(?:ing)?|embarrass(?:ed)?|fluster(?:ed)?|bashful|timid)\b|害羞|臉紅|羞|不好意思|扭捏|侷促/gi],
  ['nervous', /\b(?:nervous(?:ly)?|anxious|uneasy|awkward|tense|sweat(?:ing)?)\b|緊張|不安|忐忑|尷尬|心虛|冒汗/gi],
  ['fearful', /\b(?:scared|afraid|fear(?:ful)?|terrifi(?:ed)|panic(?:ked)?)\b|害怕|恐懼|驚恐|慌|發抖|顫抖/gi],
  ['tired', /\b(?:exhaust(?:ed)?|tired|weary|sigh(?:ing|s)?|whining)\b|疲憊|疲倦|筋疲力盡|累|嘆氣|嘆息|無奈/gi],
  ['confused', /\b(?:confus(?:ed|ion)|puzzled|perplexed|speechless|silent|deadpan|blank)\b|困惑|疑惑|不解|無語|沉默|呆/gi],
  ['tender', /\b(?:tender(?:ly)?|gentle|gently|warm(?:ly)?|affection(?:ate)?|loving|love|adore|flirt(?:ing)?)\b|溫柔|溫暖|深情|寵溺|愛意|喜歡|心動|撒嬌/gi],
  ['sulky', /\b(?:sulky|sulking|pouting|resentful)\b|鬧彆扭|賭氣|嘟嘴|慪氣/gi],
  ['worried', /\b(?:worried|worry(?:ing)?|concern(?:ed)?)\b|擔心|擔憂|憂慮|憂心/gi],
  ['curious', /\b(?:curious|inquisitive|curiosity)\b|好奇|探究/gi],
  ['moved', /\b(?:moved|touched|grateful)\b|感動|動容|感激/gi],
  ['neutral', /\b(?:calm|neutral|relaxed|composed)\b|平靜|冷靜|放鬆|淡然/gi],
];

function negated(text, at) {
  const prefix=text.slice(Math.max(0,at-60),at).split(/[，。！？,;.!?；]|\b(?:but|however|yet)\b|但是|但|卻/i).at(-1);
  return /\b(?:not|never|no|without|hardly|isn't|wasn't|don't|doesn't)\s+(?:(?:very|really|so|quite|particularly|at all)\s+)*$/i.test(prefix)||/(?:不|沒有|並非|不是|毫無|不再|未)(?:太|很|再|怎麼|那麼|一點也)?$/.test(prefix);
}

/** First non-negated feeling wins; a specific phrase owns its words (tears of joy is not sadness). */
export function visualEmotion(value) {
  const text=String(value||'').toLowerCase(), matches=[];
  for(const [id,re] of RULES)for(const m of text.matchAll(re))if(!negated(text,m.index))matches.push({id,at:m.index,end:m.index+m[0].length});
  // The first rule contains the compound phrases, which may start before the word of another category.
  matches.sort((a,b)=>a.at-b.at||b.end-a.end);
  return matches[0]?.id||'';
}

/** Custom triggers respect English word boundaries, case and negation just like built-in expressions. */
export function matchesVisualWord(value, word) {
  const text=String(value||'').toLowerCase(), needle=String(word||'').trim().toLowerCase();if(!needle)return false;
  let at=-1;
  while((at=text.indexOf(needle,at+1))>=0){
    if(/[a-z0-9]/.test(needle[0])&&/[a-z0-9]/.test(text[at-1]||''))continue;
    if(/[a-z0-9]/.test(needle.at(-1))&&/[a-z0-9]/.test(text[at+needle.length]||''))continue;
    if(!negated(text,at))return true;
  }
  return false;
}

// A Chinese trigger also matches with a few characters between its own, within one clause:
// 抱臂 → 抱著手臂、抱起雙臂; 揮手 → 揮了揮手; 雙臂交叉 → 雙臂在胸前交叉.
const HAN=/^[㐀-鿿]{2,8}$/, GAP='[^，。！？、；：,.!?;:\\s「」『』“”"]{0,3}';
const escapeRe=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
/** Every place a trigger is found in a text: [{at, end, text}] (exact or, for Chinese, with a few characters between). */
export function visualWordHits(value, word) {
  const text=String(value||''), lower=text.toLowerCase(), needle=String(word||'').trim().toLowerCase(), out=[];
  if(!needle)return out;
  if(HAN.test(needle)){
    for(const m of lower.matchAll(new RegExp([...needle].map(escapeRe).join(GAP),'g')))if(!negated(lower,m.index))out.push({at:m.index,end:m.index+m[0].length,text:text.slice(m.index,m.index+m[0].length)});
    return out;
  }
  let at=-1;
  while((at=lower.indexOf(needle,at+1))>=0){
    if(/[a-z0-9]/.test(needle[0])&&/[a-z0-9]/.test(lower[at-1]||''))continue;
    if(/[a-z0-9]/.test(needle.at(-1))&&/[a-z0-9]/.test(lower[at+needle.length]||''))continue;
    if(!negated(lower,at))out.push({at,end:at+needle.length,text:text.slice(at,at+needle.length)});
  }
  return out;
}

/**
 * Whether what is at `at` in a text is done by `self`: the last name in the same sentence before it is theirs, or no
 * name is there (她、他: the one speaking). names: everyone who may be named (a name such as 凱西&諾亞 also by its parts).
 */
export function doneBy(value, at, self, names = []) {
  const text=String(value||''), from=Math.max(0,...['。','！','？','\n','!','?','…'].map(c=>text.lastIndexOf(c,at-1)+1));
  const clause=text.slice(from,at), parts=n=>[n,...String(n).split(/[&＆·・、,，/\s]+/)].map(x=>x.trim()).filter(x=>x.length>=1);
  const mine=new Set(parts(self)); let best=null;
  for(const n of new Set([...names,self].flatMap(parts))){const i=clause.lastIndexOf(n);if(i>=0&&(!best||i>best.i||i===best.i&&n.length>best.n.length))best={i,n};}
  return !best||mine.has(best.n);
}

/** Only whole aliases share a category; a custom phrase such as "nervous laugh" stays specific. */
export function visualWordEmotion(value) {
  const text=String(value||'').trim().toLowerCase();
  for(const [id,re] of RULES)for(const m of text.matchAll(re))if(m.index===0&&m[0].length===text.length)return id;
  return '';
}

// How each feeling is staged, like a film rather than a comic: the person moves (move), the camera pushes in, snaps,
// sways or tilts toward them (camera), light gathers around them (burst: warm glints or soft bokeh), the edge of the
// picture takes a colour (tint), lines rush in (lines: 'light' or 'dark').
const EFFECTS = {
  happy:{move:'bounce',burst:'glints',tint:'warm'}, angry:{move:'shake',camera:'snap',tint:'red',lines:'dark'},
  sad:{move:'sink',camera:'push',tint:'blue'}, surprised:{move:'hop',camera:'snap',lines:'light'},
  shy:{burst:'bokeh',tint:'pink'}, nervous:{move:'tremble',camera:'sway'},
  fearful:{move:'tremble',camera:'sway',tint:'dark'}, tired:{move:'sink',tint:'dark'},
  confused:{camera:'tilt'}, tender:{camera:'push',burst:'bokeh',tint:'pink'},
  sulky:{camera:'tilt'},worried:{camera:'sway'},curious:{camera:'tilt'},moved:{camera:'push',burst:'glints',tint:'warm'},
};
export function visualEffects(value) {return {move:'',camera:'',burst:'',tint:'',lines:'',...EFFECTS[visualEmotion(value)]};}
