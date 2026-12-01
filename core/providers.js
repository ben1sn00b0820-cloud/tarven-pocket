import {parseVoiceModels, mergeVoiceModels, voiceModelId, voiceTransport} from './model-catalog.js';
import {elevenTurboSpeech} from './eleven-dialogue.js';
import {buildDoubaoRequest,doubaoAudio,DOUBAO_VOICES} from './doubao.js';
import {proxyAddress, noTavernProxy, tavernLogin} from './proxy-url.js';
import { validateKey, MULTI_KEY, keyTail, parseTextKeys } from './keys.js';
import { languageCode } from './languages.js';
import { TTSParameters as P, CUSTOM_NO_PROXY, FISH_PROXY_NOTE, FISH_NATIVE_REFS, FISH_API, FISH_TAURI_NOTE, FISH_PROXY_PAGE, DOUBAO_PROXY_NOTE, DOUBAO_DIRECT_NOTE, DOUBAO_RELAY_NOTE, DOUBAO_PROXY_PAGE, tauriTavern, setFishCompat, roleSpeechSpeed } from './parameters.js';
import { speakable } from './voice-fx.js';
import { buildCustomRequest, customInit, readCustomAnswer, customVoices, catalogOptions, catalogPage, gradioRoot, referenceFile, serviceSaid, usesId, customSetOf, customParams, CUSTOM_DEFAULT } from './custom-voice.js';
import { unpacked, audioKind } from './audio-bytes.js';
const names={fish:'Fish Audio',mini:'MiniMax',eleven:'ElevenLabs',mimo:'小米 MiMo',doubao:'豆包語音',custom:'自己的介面'};
export const miniBase=c=>'https://'+(c.region==='cn'?'api.minimaxi.com':c.region==='uw'?'api-uw.minimax.io':'api.minimax.io');
const object=value=>Object.prototype.toString.call(value)==='[object Object]';
function checkedConnection(engine,connection,route,line,references,options){
 if(!Object.hasOwn(P.catalogs,engine))throw Error('引擎無效');
 if(!object(connection)||!object(connection.params))throw Error('引擎設定格式無效，請重新儲存引擎設定');
 if(!object(route)||route.voice!==undefined&&typeof route.voice!=='string'||route.model!==undefined&&typeof route.model!=='string'||route.language!==undefined&&typeof route.language!=='string')throw Error('角色配音設定無效');
 if(!object(line)||typeof line.text!=='string'||!line.text.trim())throw Error('朗讀文字不能為空');
 if(!references||typeof references.get!=='function')throw Error('參考音訊資料無效，請重新選擇檔案');
 const model=route.model||connection.model;
 if(typeof model!=='string'||!voiceModelId(engine, model))throw Error('請選擇當前引擎支援的模型');
 let c;try{c=structuredClone(connection);}catch{throw Error('引擎設定格式無效，請重新儲存引擎設定');}
 c.model=model;c.params={...P.defaults(engine),...c.params};
 if (Number.isFinite(route.bindings?.[engine]?.speed)) {
  const speed = roleSpeechSpeed({...route, engine, model}, c, options);
  if (speed) c.params[speed.key] = engine === 'doubao' ? Math.round((speed.value - 1) * 100) : speed.value;
 }
 for(const field of P.catalogs[engine].groups.flatMap(group=>group.fields)){
  const value=c.params[field.key],invalid=()=>{throw Error(field.label+'格式無效，請檢查此項設定');};
  if(field.type==='rows'){
   if(!Array.isArray(value))invalid();
   for(const row of value){
    if(!object(row))invalid();
    for(const column of field.columns){
     const cell=row[column.key];
     if(cell===undefined&&column.optional)continue;
     if(column.type==='boolean'&&typeof cell!=='boolean'||column.type==='number'&&typeof cell!=='number'||!['number','boolean'].includes(column.type)&&typeof cell!=='string')invalid();
    }
   }
  }else if(field.type==='boolean'&&typeof value!=='boolean'||field.type==='number'&&typeof value!=='number'&&value!==''||field.type==='select'&&!['string','number'].includes(typeof value)||['text','textarea','lines'].includes(field.type)&&typeof value!=='string')invalid();
 }
 return c;
}
export function buildRequest(engine,connection,route,line,references=new Map(),options={}){line=speakable(line);// 心聲/電話 are played, not read: off the emotion before the engine sees it.
 // 自己的介面: the user's templates (core/custom-voice.js).
 // One of several sets: the role's own, else the one in use. A set other than the first says which (its key is its own),
 // so a request of the first set is what it always was and its saved audio is still found.
 if(engine==='custom'){if(!object(connection)||!object(connection.params))throw Error('引擎設定格式無效，請重新儲存引擎設定');const set=customSetOf(connection,route?.model),request=buildCustomRequest({...connection,params:{...P.defaults('custom'),...customParams(connection,set)}},route,line);return set===CUSTOM_DEFAULT?request:{...request,config:set};}
 const c=checkedConnection(engine,connection,route,line,references,options);
 if(engine==='doubao'){P.normalize(engine,c);const error=P.validate(engine,c);if(error)throw Error(error);return buildDoubaoRequest(c,route,line);}
 // MiMo's preset model knows only its own voices. A 音色 that names a clone sample is drawn with the clone model;
 // any other name is explained here instead of MiMo's English "Unknown voice".
 if(engine==='mimo'&&P.mimoMode(c.model)==='preset'&&route.voice?.trim()){const v=route.voice.trim();if(!P.vocab.MIMO_VOICES.some(([id])=>id===v)){if((c.params.samples||[]).some(x=>String(x.name).trim()===v))c.model=P.catalogs.mimo.models.find(m=>P.mimoMode(m)==='clone');else throw Error('小米 MiMo：「'+v+'」不是預置音色（預置音色有：'+P.vocab.MIMO_VOICES.map(([id])=>id).join('、')+'）。想用自己的聲音，就在 MiMo 引擎的「克隆樣本」裡上傳一段，名字填「'+v+'」；想用文字描述聲音，就把這個角色的模型換成 voicedesign，音色裡寫描述。');}}
 P.normalize(engine,c);const error=P.validate(engine,c);if(error)throw Error(error);
 if(engine==='mimo'&&!route.voice?.trim()){const mode=P.mimoMode(c.model);throw Error(mode==='design'?'請先在角色裡填寫音色描述':mode==='clone'?'請先在角色裡填寫克隆樣本的名字':'請先選擇角色音色');}
 if(!route.voice?.trim()&&!(engine==='fish'&&c.params.references.length)&&!(engine==='mini'&&c.params.timbre_weights.length))throw Error('請先選擇角色音色');
 // The 情緒 field becomes the model's own opening tag (Fish, Eleven v3/v4) unless the text already starts with one.
 const request=P.requestPreview(engine,c,route.voice,P.emotionTag(engine,c.model,line.emotion,line.text),c.model);
 if(engine==='fish'&&request.native&&c.params.references.length)throw Error(FISH_NATIVE_REFS);
 if(engine==='fish'&&c.params.references.length){request.body.provider.options['fish-audio'].references=c.params.references.map(r=>{const audio=references.get(r.audio);if(typeof audio!=='string'||!audio)throw Error('請在引擎設定重新選擇參考音訊：'+r.audio);return {audio,text:r.text};});}
 // MiniMax takes a fixed emotion list: Chinese or English words map onto it; anything else lets the model choose.
 if(engine==='mini'&&!request.body.voice_setting.emotion){const emotion=P.miniEmotion(c.model,line.emotion);if(emotion)request.body.voice_setting.emotion=emotion;else delete request.body.voice_setting.emotion;}
 // MiMo voice clone: the role's 音色 names an uploaded sample, sent as a data URI (mp3 or wav, at most 10 MB once encoded).
 if(engine==='mimo'&&P.mimoMode(c.model)==='clone'){const name=route.voice.trim(),sample=c.params.samples.find(x=>String(x.name).trim()===name);if(!sample)throw Error('找不到名叫「'+name+'」的克隆樣本，請在 MiMo 引擎裡上傳');const audio=references.get(sample.audio);if(typeof audio!=='string'||!audio)throw Error('請在引擎設定重新選擇克隆樣本：'+name);if(audio.length>10*1024*1024)throw Error('克隆樣本「'+name+'」太大：編碼後不能超過 10 MB，換一段短一點的');const type=audio.startsWith('UklGR')?'audio/wav':/^(SUQz|\/\/)/.test(audio)?'audio/mpeg':'';if(!type)throw Error('克隆樣本「'+name+'」不是 mp3 或 wav');request.body.audio.voice='data:'+type+';base64,'+audio;}
 if(engine==='eleven'&&!request.body.language_code&&c.model!=='eleven_multilingual_v2'){const code=languageCode(route.language).split('-')[0];if(/^[a-z]{2,3}$/.test(code))request.body.language_code=code;}
 // A relay in OpenAI's form (/v1/audio/speech): the standard fields only. What Fish itself would get is kept, so the
 // cache (core/cache.js requestHash) finds the same line whichever way it went.
 let official=null,extra={};
 if(request.native){official=request.compat;extra={headers:request.headers,...(P.fishBase(c)===FISH_API?{viaTavern:true}:{})};}
 if(engine==='fish'&&P.fishOpenAI(c)){
  if(c.params.references.length)throw Error('這個中轉是 OpenAI 格式，不能帶參考音訊：在 Fish 引擎裡去掉參考音訊，角色的「音色」填 Fish 的音色 ID');
  const fish=request.body.provider?.options?.['fish-audio']||{},speed=Number(fish.prosody?.speed);
  official={url:request.url,body:request.body};
  request.url=P.openaiSpeech(P.fishBase(c));
  request.body={model:c.model,input:request.body.input,voice:request.body.voice,response_format:request.body.response_format,...(Number.isFinite(speed)&&speed!==1?{speed}:{})};
 }
 const transport=voiceTransport(engine,c.model);
 const url=new URL(request.url,globalThis.location?.href);for(const [k,v] of Object.entries(request.query||{}))url.searchParams.set(k,String(v));
 return {engine,transport,url:url.href,body:request.body,voice:route.voice,...(official?{official}:{}),...extra,format:engine==='mimo'?'wav':engine==='fish'?c.params.format:engine==='mini'?c.params['audio_setting.format']:c.params.output_format,sampleRate:engine==='mimo'?24000:engine==='fish'?c.params.sample_rate:engine==='mini'?c.params['audio_setting.sample_rate']:Number(c.params.output_format.split('_')[1]),channels:engine==='mini'?c.params['audio_setting.channel']:1};
}
export function hexBytes(hex){if(typeof hex!=='string'||!hex.length||hex.length%2||!/^[\da-f]+$/i.test(hex))throw Error('返回的音訊資料無效');return Uint8Array.from(hex.match(/../g),x=>parseInt(x,16));}
export function wavePCM(bytes,rate=24000,channels=1){if(bytes.length%2||!Number.isFinite(rate)||rate<8000||rate>192000||![1,2].includes(channels))throw Error('PCM 音訊參數無效');const out=new Uint8Array(44+bytes.length),v=new DataView(out.buffer),ascii=(p,s)=>[...s].forEach((x,i)=>v.setUint8(p+i,x.charCodeAt(0)));ascii(0,'RIFF');v.setUint32(4,36+bytes.length,true);ascii(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,channels,true);v.setUint32(24,rate,true);v.setUint32(28,rate*channels*2,true);v.setUint16(32,channels*2,true);v.setUint16(34,16,true);ascii(36,'data');v.setUint32(40,bytes.length,true);out.set(bytes,44);return out;}
function g711(bytes,alaw){const out=new Uint8Array(bytes.length*2),v=new DataView(out.buffer);bytes.forEach((b,i)=>{let n;if(alaw){b^=0x55;const seg=(b&112)>>4;n=(b&15)<<4;if(seg===0)n+=8;else{n+=264;if(seg>1)n<<=seg-1;}n=b&128?n:-n;}else{b=~b&255;n=(((b&15)<<3)+132)<<((b&112)>>4);n=(b&128)?132-n:n-132;}v.setInt16(i*2,n,true);});return out;}
export function audioBlob(bytes,request){let format=request.format.split('_')[0];if(request.format==='pcmu_raw'||format==='ulaw'||format==='alaw'){bytes=g711(bytes,format==='alaw');format='pcm';}if(format==='pcm'){bytes=wavePCM(bytes,request.sampleRate,request.channels);format='wav';}if(!bytes.length)throw Error('語音介面沒有返回音訊');return new Blob([bytes],{type:({mp3:'audio/mpeg',wav:'audio/wav',pcmu:'audio/wav',opus:'audio/ogg',flac:'audio/flac'})[format]||'application/octet-stream'});}
const limit=64*1024*1024;
export async function limitedBytes(response){const reader=response.body?.getReader();if(!reader){const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length>limit)throw Error('單段音訊過大，請縮短臺詞');return bytes;}const chunks=[];let size=0;try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw Error('單段音訊過大，請縮短臺詞');chunks.push(value);}}catch(e){await reader.cancel().catch(()=>{});throw e;}const out=new Uint8Array(size);let at=0;for(const c of chunks){out.set(c,at);at+=c.length;}return out;}
async function fetchWithPolicy(fetcher,url,init,signal){const requestSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(120000)]):AbortSignal.timeout(20000);try{return await fetcher(url,{...init,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:requestSignal});}catch(e){if(signal?.aborted)throw new DOMException('已停止','AbortError');if(e.name==='TimeoutError'||requestSignal.reason?.name==='TimeoutError')throw Error('請求超時，請稍後手動重試');throw Error('無法連線語音服務，請檢查網路或瀏覽器跨域限制');}}
function checkMini(json){const code=json.base_resp?.status_code;if(code!==undefined&&code!==0)throw Error('MiniMax 返回錯誤 '+code+'；請檢查賬戶、模型與音色設定');}
export async function decodeMini(response,request,fetcher,signal){
 const raw=new TextDecoder().decode(await limitedBytes(response));let chunks=[],last;
 if(request.body.stream){for(const event of raw.split(/\r?\n\r?\n/)){const data=event.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trim()).join('\n');if(!data||data==='[DONE]')continue;let item;try{item=JSON.parse(data);}catch{throw Error('MiniMax 流式響應不完整');}checkMini(item);last=item;if(item.data?.audio){const bytes=hexBytes(item.data.audio);if(item.data.status===2&&!request.body.stream_options?.exclude_aggregated_audio)chunks=[bytes];else chunks.push(bytes);}}if(last?.data?.status!==2)throw Error('MiniMax 音訊流未完整結束');}
 else{let json;try{json=JSON.parse(raw);}catch{throw Error('MiniMax 返回了無效響應');}checkMini(json);if(request.body.output_format==='url'){let url;try{url=new URL(json.data?.audio);}catch{throw Error('MiniMax 未返回音訊地址');}if(url.protocol!=='https:')throw Error('音訊下載地址必須使用 HTTPS');const downloaded=await fetchWithPolicy(fetcher,url.href,{},signal);if(!downloaded.ok)throw Error('音訊下載失敗：HTTP '+downloaded.status);return audioBlob(await limitedBytes(downloaded),request);}chunks=[hexBytes(json.data?.audio)];}
 const bytes=new Uint8Array(chunks.reduce((n,c)=>n+c.length,0));let at=0;for(const c of chunks){bytes.set(c,at);at+=c.length;}return audioBlob(bytes,request);
}
/** MiMo answers like OpenAI chat completions: the audio is base64 in choices[0].message.audio.data. */
export async function decodeMimo(response,request){let json;try{json=JSON.parse(new TextDecoder().decode(await limitedBytes(response)));}catch{throw Error('小米 MiMo 返回了無效響應');}
 if(json.error)throw Error('小米 MiMo：'+(json.error.message||'請求失敗'));const message=json.choices?.[0]?.message,data=message?.audio?.data;
 if(typeof data!=='string'||!data)throw Error('小米 MiMo 沒有返回音訊'+(typeof message?.content==='string'&&message.content?'：'+message.content.slice(0,100):''));
 let bytes;try{bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));}catch{throw Error('小米 MiMo 返回的音訊資料無效');}return audioBlob(bytes,request);}
// What a failed request means, from the error code the service sends back (ElevenLabs: detail.code / detail.status).
const REASONS={
 detected_unusual_activity:'免費賬戶被判定為異常使用（最常見的原因是開著 VPN 或代理），ElevenLabs 停用了這個賬戶的免費 API。換一個網路環境再試，或者升級到付費檔。',
 missing_permissions:'這把金鑰沒有開對應的許可權：試聽要「文字轉語音」，讀取音色列表要「音色」讀取，查額度要「使用者」讀取。在 ElevenLabs 的 API Keys 頁面編輯這把金鑰的許可權，或者新建一把不限許可權的金鑰。',
 insufficient_permissions:'這把金鑰沒有開對應的許可權：試聽要「文字轉語音」，讀取音色列表要「音色」讀取，查額度要「使用者」讀取。在 ElevenLabs 的 API Keys 頁面編輯這把金鑰的許可權，或者新建一把不限許可權的金鑰。',
 invalid_api_key:'金鑰無效。請重新完整複製金鑰，注意不要帶空格。',
 invalid_key:'金鑰無效。請重新完整複製金鑰，注意不要帶空格。',
 missing_api_key:'沒有帶上金鑰，請在引擎卡片裡重新儲存金鑰。',
 paid_plan_required:'免費賬戶不能通過 API 使用音色庫（Voice Library）裡的音色。換成「我的音色」裡自己的或預設的音色，或者升級到付費檔。',
 payment_required:'這個功能或音色需要付費檔。免費賬戶不能通過 API 使用音色庫裡的音色，換成自己的或預設的音色試試。',
 subscription_required:'這個功能需要付費檔。',
 feature_not_available:'當前檔位不能用這個功能。',
 voice_access_denied:'這個賬戶沒有這個音色的使用許可權，換一個音色試試。',
 model_access_denied:'這個賬戶不能用這個模型，換一個模型試試。',
 unsupported_model:'這個模型不支援請求裡的某個模型或設定，看括號裡的說明。',
 quota_exceeded:'額度用完了。',
 insufficient_credits:'額度用完了。',
 voice_not_found:'找不到這個音色：音色 ID 填錯了、已經刪除，或者不屬於這個金鑰的賬號。',
 invalid_voice_id:'音色 ID 格式不對，請重新選擇音色。',
 invalid_voice_settings:'音色設定裡有這個模型不接受的數值。eleven_v3 的穩定性只能是 0、0.5 或 1。',
 text_too_long:'這句臺詞太長了。',
 max_character_limit_exceeded:'這句臺詞太長了。',
 rate_limit_exceeded:'請求太頻繁，稍等一會兒再試。',
 concurrent_limit_exceeded:'同時生成的太多了，等前面的生成完再試。',
 too_many_concurrent_requests:'同時生成的太多了，等前面的生成完再試。',
 system_busy:'服務正忙，稍後再試。'
};
const FALLBACK={400:'請求裡有服務不接受的內容',401:'金鑰沒有通過驗證。請回官網重新複製金鑰，粘貼後點「儲存金鑰」；卡片上顯示已儲存金鑰的末尾 4 位，可以和官網的對一下',402:'需要付費檔或額度不足',403:'這個賬戶沒有許可權',404:'找不到這個音色或模型',422:'請求裡有服務不接受的內容',429:'請求太頻繁或額度不足，稍後再試'};
/**
 * An Error that says what the service reported: our explanation of its code, then its own code and message.
 * The service's text never shows a key: `secrets` and anything shaped like a key are replaced with ***.
 */
/** A Fish request that went through a relay (not to api.fish.audio itself). */
const viaRelay=(engine,url)=>engine==='fish'&&typeof url==='string'&&!url.startsWith('https://api.fish.audio/');
export async function httpError(engine,response,what='',secrets=[],relay=false){
 let detail={};
 try{const text=(await response.text()).slice(0,4000);try{const json=JSON.parse(text);const d=json.detail??json.error??json;detail=typeof d==='string'?{message:d}:Array.isArray(d)?{message:d.map(x=>x.msg||x.message).filter(Boolean).join('；')}:d||{};if(!detail.message&&json.message)detail.message=json.message;}catch{detail={message:text.trim()};}}catch{}
 const code=[detail.code,detail.status,detail.type].find(x=>typeof x==='string'&&REASONS[x])||(typeof detail.code==='string'?detail.code:typeof detail.status==='string'?detail.status:'');
 // 「Providing X is not supported with the 'M' model」names the field: say that plainly.
 const refused=typeof detail.message==='string'&&detail.message.match(/Providing (\S+) is not supported with the '([^']+)' model/);
 if(/CORS proxy is disabled/i.test(detail.message||''))return Error(engine==='doubao'?DOUBAO_PROXY_NOTE:'酒館的跨域代理未開啟：把 config.yaml 的 enableCorsProxy 改成 true 後重啟酒館');
 const reason=refused?`${refused[2]} 不接受 ${refused[1]} 這一項設定`:REASONS[code]||FALLBACK[response.status]||'請求失敗';
 const hide=text=>secrets.filter(k=>typeof k==='string'&&k.length>=4).reduce((t,k)=>t.split(k).join('***'),String(text)).replace(/[A-Za-z0-9_-]{24,}/g,t=>/\d/.test(t)&&/[A-Za-z]/.test(t)?'***':t);
 const said=hide([code,typeof detail.message==='string'?detail.message.slice(0,200):'',detail.param?'參數 '+detail.param:''].filter(Boolean).join('：'));
 // Through a relay its own words are the reason ("no key left in the shared pool"): a general explanation of the
 // status would point at the wrong thing.
 const relayWords=relay&&typeof detail.message==='string'&&detail.message.trim()?hide(detail.message.trim().slice(0,300)):'';
 // Fish cannot find the voice id: a wrong id, a deleted voice, or someone's private voice (a relay asks with its own key).
 if(engine==='fish'&&/reference not found/i.test(String(detail.message||'')))return Object.assign(Error(names[engine]+(relay?' 中轉':'')+'：找不到這個音色（Reference not found）。音色 ID 填錯了，或者這個音色已經刪掉、是別人賬號的私有音色'+(relay?'；用中轉時，私有音色只有中轉用你自己的金鑰才看得到':'')+'。換一個公開音色試試就知道是不是這個原因'),{status:response.status,code:'reference_not_found',refusedField:'',relay});
 if(relayWords)return Object.assign(Error(names[engine]+' 中轉'+(what?' '+what:'')+'：HTTP '+response.status+' · 中轉說：'+relayWords),{status:response.status,code,refusedField:'',relay:true});
 return Object.assign(Error(names[engine]+(what?' '+what:'')+'：HTTP '+response.status+' · '+reason+(said?'（'+said+'）':'')),{status:response.status,code,refusedField:refused?.[1]||''});
}
const KEY_SWITCH=new Set([401,402,403,429]);
const KEY_BEHIND_LOGIN='這個酒館開了密碼登入：帶金鑰的請求經酒館轉發會頂掉登入（瀏覽器會一直要密碼），所以沒有轉發。這個服務要自己允許網頁直接訪問（跨域 CORS），或者換一個沒開密碼登入的酒館';
const originOf=target=>{try{return new URL(target,globalThis.location?.href).origin;}catch{return '';}};
/** A pause that ends early, as stopped, when the signal says so. */
const pause=(ms,signal)=>new Promise((resolve,reject)=>{if(signal?.aborted){reject(new DOMException('已停止','AbortError'));return;}const t=setTimeout(()=>{signal?.removeEventListener('abort',stop);resolve();},ms),stop=()=>{clearTimeout(t);reject(new DOMException('已停止','AbortError'));};signal?.addEventListener('abort',stop,{once:true});});
export class Providers{
 // refused: fields a model said it does not take (model -> Set), left out of later requests while the page is open.
 constructor(fetcher=globalThis.fetch.bind(globalThis)){this.fetcher=fetcher;this.keys=new Map();this.references=new Map();this.refused=new Map();this.pools=new Map();
  // 自己的介面: the {{id}} of lines that got no answer (sent again with it), the services only the tavern's proxy reaches.
  this.unsettled=new Map();this.customVia=new Set();this.page=globalThis.location;
  // 自己的介面's keys, one per set (the backend keeps them).
  this.customKeys=new Map();this.modelCache=new Map();}
 setKey(engine,key){key=validateKey(engine,key);
  // 自己的介面: one key a set (lines of "<set id><tab><key>"); a plain key is the first set's, as one saved before sets.
  if(engine==='custom'){this.customKeys=key.includes('	')?parseTextKeys(key):key?new Map([[CUSTOM_DEFAULT,key]]):new Map();return;}
  if(key)this.keys.set(engine,key);else{this.keys.delete(engine);this.pools.delete(engine);}}
 // Several keys (one per line): the one in use and those refused while this page is open, remembered by the keys
 // themselves, so adding or deleting a key keeps both.
 pool(engine){const keys=(this.keys.get(engine)||'').split('\n').filter(Boolean);let p=this.pools.get(engine);if(!p){p={current:'',refused:new Set()};this.pools.set(engine,p);}
  for(const key of p.refused)if(!keys.includes(key))p.refused.delete(key);if(!keys.includes(p.current))p.current=keys.find(key=>!p.refused.has(key))||keys[0]||'';return {keys,p};}
 currentKey(engine){return this.pool(engine).p.current;}
 /** 自己的介面: a set's key ('' without one). */
 customKey(set=CUSTOM_DEFAULT){return this.customKeys.get(set||CUSTOM_DEFAULT)||'';}
 /** {count, current (1-based), refused} for an engine with keys, else null. */
 keyPool(engine){const {keys,p}=this.pool(engine);return keys.length?{count:keys.length,current:keys.indexOf(p.current)+1,refused:p.refused.size}:null;}
 /** Each saved key as the UI may show it: its last characters, whether it is in use, whether it was refused this time. */
 keyList(engine){const {keys,p}=this.pool(engine);return keys.map(key=>({tail:keyTail(key)||'••••',current:key===p.current,refused:p.refused.has(key)}));}
 /** Marks the key in use as refused and moves to the next one not refused yet; false when every key has been refused (they are all tried again next time). */
 nextKey(engine){const {keys,p}=this.pool(engine);p.refused.add(p.current);const at=keys.indexOf(p.current);for(let i=1;i<keys.length;i++){const key=keys[(at+i)%keys.length];if(!p.refused.has(key)){p.current=key;try{this.onKeySwitch?.(engine);}catch{}return true;}}p.refused.clear();return false;}
 /** Uses this saved key from now on (the user picked it); it is no longer counted as refused. */
 useKey(engine,key){const {keys,p}=this.pool(engine);if(!keys.includes(key))throw Error('這個金鑰已經不在了');p.refused.delete(key);if(p.current!==key){p.current=key;try{this.onKeySwitch?.(engine);}catch{}}}
 headers(engine){const key=this.currentKey(engine);if(!key)throw Error('請先填寫 '+names[engine]+' 的 API Key');return engine==='eleven'?{'xi-api-key':key}:engine==='doubao'?{'X-Api-Key':key}:{Authorization:'Bearer '+key};}
 async fetch(url,init,signal){return fetchWithPolicy(this.fetcher,url,init,signal);}
 /**
  * One synthesis request. When ElevenLabs answers 400 「Providing X is not supported with the 'M' model」 for a field
  * we sent, that field is dropped and the request is sent once more; the model is remembered so later lines skip it.
  */
 async synthesize(request,signal){
  if(request.engine==='fish'&&this.fishMcp?.status().connected){const blob=await this.fishMcp.speak(request,signal);this.onSpend?.('fish');return blob;}
  if(request.engine==='custom')return this.speakCustom(request,signal);
  if(request.engine==='eleven' && request.transport==='eleven-dialogue-ws'){
   const blob=await elevenTurboSpeech(request,this.currentKey('eleven'),signal);
   try{this.onSpend?.('eleven');}catch{}
   return blob;
  }
  const model=request.body?.model_id,body={...request.body};
  for(const field of this.refused.get(model)||[])delete body[field];
  let response=await this.post(request,body,signal);
  // Several keys: a key that is refused (401/403), out of credit (402) or rate-limited (429) gives way to the next one.
  const count=MULTI_KEY.has(request.engine)?this.keyPool(request.engine)?.count||0:0;let tried=1,exhausted=false;
  while(!response.ok&&count>1&&KEY_SWITCH.has(response.status)){if(!this.nextKey(request.engine)){exhausted=true;break;}await response.body?.cancel?.().catch(()=>{});tried++;response=await this.post(request,body,signal);}
  // Keys refused earlier while the page is open are not tried again in the same go: say that every key is used up.
  if(!response.ok&&(tried>1||exhausted)){const error=await httpError(request.engine,response,'',this.keys.get(request.engine).split('\n'),viaRelay(request.engine,request.url));error.message+=tried>=count?'（'+count+' 個金鑰都試過了）':'（'+count+' 個金鑰這次都被拒過了，下次會全部重新試）';throw error;}
  if(!response.ok){
   const error=await httpError(request.engine,response,'',this.keys.get(request.engine).split('\n'),viaRelay(request.engine,request.url));
   const field=error.refusedField;
   if(request.engine!=='eleven'||response.status!==400||!field||!Object.hasOwn(body,field)||field==='text'||field==='model_id')throw error;
   if(!this.refused.has(model))this.refused.set(model,new Set());
   this.refused.get(model).add(field);
   delete body[field];
   response=await this.post(request,body,signal);
   if(!response.ok)throw await httpError(request.engine,response,'',this.keys.get(request.engine).split('\n'),viaRelay(request.engine,request.url));
  }
  // A new audio was paid for: the balance shown on the engine card is out of date.
  try{this.onSpend?.(request.engine);}catch{}
  // A tavern without a proxy (an app tavern) answers /proxy/ with its own page.
  if(request.engine==='doubao'&&proxyAddress(request.url)&&/text\/html/i.test(response.headers.get('Content-Type')||'')){await response.body?.cancel?.().catch(()=>{});throw Error(DOUBAO_PROXY_PAGE);}
  if(request.engine==='doubao'){try{return audioBlob(doubaoAudio(await limitedBytes(response)),request);}catch(error){for(const key of (this.keys.get('doubao')||'').split('\n').filter(Boolean))error.message=error.message.split(key).join('***');throw error;}}
  if(request.engine==='mimo')return decodeMimo(response,request);
  if(request.engine==='mini')return decodeMini(response,request,this.fetcher,signal);if(response.headers.get('Content-Type')?.includes('json'))throw Error(names[request.engine]+' 未返回音訊');const bytes=await limitedBytes(response);return audioBlob(await unpacked(bytes)||bytes,request);}
 /**
  * 自己的介面: the request as the templates say, the key (optional) put in now. A service that does not let web pages
  * ask it (no CORS) is asked again through the tavern's own proxy (this.proxy, set by the backend), and there at once
  * from then on.
  */
 async speakCustom(request,signal){
  // One at a time: a model is switched for this line and must not be switched again by another before it is said.
  const turn=(this.customTurn||Promise.resolve()).catch(()=>{}).then(()=>this.speakCustomNow(request,signal));
  this.customTurn=turn;return turn;
 }
 async speakCustomNow(request,signal){
  const key=this.customKey(request.config),audio=request.refFile?this.references.get(request.refFile):'';
  if(request.refFile&&!audio)throw Error('參考音訊讀不出來了：在引擎 App「自己的介面」的音色裡重新上傳一段');
  const uploaded=audio&&request.answer==='gradio'?await this.gradioUpload(request,audio,signal):'';
  // {{id}}: a line that got no answer last time goes again with the same one, so a service that keeps them
  // (Idempotency-Key) answers with what it made instead of making and charging it twice. An answered line gets a new one.
  const which=JSON.stringify([request.url,request.headers,request.body??null]),id=this.unsettled.get(which)||crypto.randomUUID();
  const {url,init}=customInit(request,key,{audio,uploaded,id});
  // Links and later steps are read with the same headers, less the head of a body they do not have.
  const asked=Object.fromEntries(Object.entries(init.headers).filter(([h])=>h.toLowerCase()!=='content-type'));
  // What came through the tavern's proxy, asked by the plugin or written in the address: a tavern with none answers with its own page.
  const passed=async r=>{const said=await r.clone().text().catch(()=>'');if(/CORS proxy is disabled/i.test(said))throw Error('自己的介面不讓網頁直接訪問：在酒館的 config.yaml 裡把 enableCorsProxy 改成 true 再重啟酒館');if(noTavernProxy(said))throw Error(CUSTOM_NO_PROXY);return r;};
  const tavern=async(target,how)=>{
   // The tavern's proxy passes JSON on and nothing else.
   if(how.body&&typeof how.body!=='string')throw Error('連不上自己的介面。這種介面收表單或檔案，酒館的轉發傳不了：服務開著嗎？地址和埠對嗎？它要自己允許跨域');
   const relayed=await this.tavern(target,how,signal).catch(error=>{if(error?.login||signal?.aborted)throw error;return null;});if(!relayed)throw Error('連不上自己的介面：地址不對、服務沒開，或者它不讓網頁直接訪問（可以在酒館的 config.yaml 裡把 enableCorsProxy 改成 true 再重啟酒館）');
   return passed(relayed);};
  // A service only the tavern's proxy reaches is asked there at once from then on (while the page is open).
  const send=async(target,how=init)=>{const at=originOf(target);if(this.proxy&&at&&this.customVia.has(at))return tavern(target,how);
   let r;try{r=await fetchWithPolicy(this.fetcher,target,how,signal);}catch(error){if(signal?.aborted||!this.proxy||!/無法連線/.test(error.message))throw error;const relayed=await tavern(target,how);if(at)this.customVia.add(at);return relayed;}
   return proxyAddress(target)?passed(r):r;};
  // 換模型: only when this voice's model is not the one loaded last.
  const loaded=(request.before||[]).join('\n');
  if(loaded&&this.customLoaded!==loaded){this.customLoaded='';for(const step of request.before){const {url:target,init:get}=customInit({...request,url:step,method:'GET',body:undefined},key,{id});const r=await send(target,get).catch(e=>{throw Error('換模型失敗：'+e.message);});
   if(!r.ok){const said=(await r.text().catch(()=>'')).replace(/\s+/g,' ').slice(0,160);throw Error('換模型失敗（HTTP '+r.status+'）'+(said?'：'+said:'')+'：檢查音色裡模型的路徑');}await r.body?.cancel?.().catch(()=>{});}this.customLoaded=loaded;}
  let answered=false;
  try{
   let response=await send(url);
   // Given up on by the service while it was still being made (504): with an id it is asked again after a pause, and a
   // service that keeps ids answers with what it made.
   for(const wait of this.retryWaits||[5000,10000,20000,40000]){if(response.status!==504||!usesId(request))break;await response.body?.cancel?.().catch(()=>{});await pause(wait,signal);response=await send(url);}
   if(response.status===504&&usesId(request)){await response.body?.cancel?.().catch(()=>{});throw Error('自己的介面那邊排隊太久：等了好幾分鐘還沒做好，這句先跳過。過一會兒再播，會用同一個編號去要，不用重做');}
   answered=true;
   // A signed download URL can point at a separate media host. Service credentials belong to the API origin.
   const load = link => send(link, {method: 'GET', headers: originOf(link) === originOf(url) ? asked : {}});
   const blob=await readCustomAnswer(response,request,{read:limitedBytes,load,wave:wavePCM});
   this.unsettled.delete(which);return blob;
  }catch(error){
   if(request.answer==='gradio')this.gradioFiles?.clear();
   // No answer, or not the end of one (cut off, stopped, still being made): the same id next time.
   this.unsettled.delete(which);if(!answered){this.unsettled.set(which,id);if(this.unsettled.size>100)this.unsettled.delete(this.unsettled.keys().next().value);}
   throw error;
  }
 }
 /**
  * The tavern's proxy, for 自己的介面. A key sent as Authorization through a tavern behind a password login takes the
  * login's place, and the browser asks for the tavern's password again and again: such a request is not sent.
  */
 async tavern(url,init,signal){if(Object.keys(init?.headers||{}).some(h=>/^authorization$/i.test(h))&&await(this.behindLogin??=tavernLogin(this.fetcher,this.page)))throw Object.assign(Error(KEY_BEHIND_LOGIN),{login:true});return this.proxy(url,init,signal);}
 /** How a service is asked while it is being set up (core/custom-detect.js): quickly, with the key if there is one. */
 customTools(set){const key=this.customKey(set),headers=key?{Authorization:'Bearer '+key}:{};
  return {direct:(url,init={})=>this.fetcher(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(init.mode?2500:6000),...init,...(init.mode?{}:{headers:{...headers,...init.headers}})}),
   proxy:this.proxy?(url,init={})=>this.tavern(url,{method:'GET',...init,headers:{...headers,...init.headers}},AbortSignal.timeout(8000)):null};}
 /** A Gradio app takes a reference audio by where it keeps it: uploaded once a page, asked again after anything failed. */
 async gradioUpload(request,audio,signal){
  const root=gradioRoot(request.url),slot=root+'|'+request.refFile;this.gradioFiles??=new Map();
  if(this.gradioFiles.has(slot))return this.gradioFiles.get(slot);
  const form=new FormData();form.append('files',referenceFile(audio));
  const r=await fetchWithPolicy(this.fetcher,root+'/upload',{method:'POST',body:form},signal).catch(()=>{throw Error('參考音訊傳不上去：連不上 Gradio 的上傳地址，它要能被網頁直接訪問（這一步酒館轉發不了）');});
  if(!r.ok)throw Error(`參考音訊傳不上去（HTTP ${r.status}）：${serviceSaid(await r.text().catch(()=>''))}`);
  const path=(await r.json().catch(()=>[]))?.[0];if(typeof path!=='string'||!path)throw Error('參考音訊傳上去了，但 Gradio 沒說放在哪');
  this.gradioFiles.set(slot,path);return path;
 }
 /** 自己的介面's voices: the ones added by hand, and (音色列表地址) the ones the service lists. */
 async customVoiceList(connection,search='',page=0,token='',kind='voice'){
  const models=kind==='model',set=customSetOf(connection,connection?.model);
  const params={...P.defaults('custom'),...customParams(connection,set)};
  const local=models ? String(params.modelChoices||'').split(/[,\s]+/).filter(Boolean).map(id=>({id,name:id}))
    : customVoices({params});
  const address=models?params.modelUrl:params.listUrl;
  let result={voices:[],more:false,token:''},note='',failed=false,remoteSearch=false;
  if(address){
    try {
      const options=catalogOptions(models?params.modelCatalog:params.voiceCatalog);
      const query=new URLSearchParams();
      if(options.search && search){query.set(options.search,search);remoteSearch=true;}
      if(options.cursor && token)query.set(options.cursor,token);
      if(options.page)query.set(options.page,String(page+1));
      const suffix=query.size?(address.includes('?')?'&':'?')+query:'';
      const headers=String(params.headers||'').split('\n').filter(line=>!/\{\{\s*model\s*\}\}/.test(line)).join('\n');
      const {url,init}=customInit({url:address+suffix,method:'GET',headers},this.customKey(set));
      let response=await fetchWithPolicy(this.fetcher,url,init).catch(()=>null);
      if(!response && this.proxy){
        response=await this.tavern(url,init).catch(()=>null);
        if(response && noTavernProxy(await response.clone().text().catch(()=>'')))response=null;
      }
      if(!response)throw Error((models?'模型':'音色')+'列表地址連不上');
      if(!response.ok)throw Error([401,403].includes(response.status)?'目錄訪問被拒絕，請檢查金鑰和讀取許可權（HTTP '+response.status+'）':'讀取目錄失敗（HTTP '+response.status+'）');
      let json;
      try {json=await response.json();} catch {throw Error('目錄返回的內容不是 JSON');}
      result=catalogPage(json,models?'':params.listPath,options,{token});
    } catch(error){note=error.message;failed=true;}
  }else if(!local.length){note=models?'服務沒有配置模型目錄，可以手填模型 ID':'還沒有音色：可以手填音色 ID，或在自己的接口裡配置音色列表地址';}
  const all=new Map();
  const q=search.trim().toLowerCase();
  const matches=row=>!q || [row.id,row.name,row.info].join(' ').toLowerCase().includes(q);
  for(const row of page?[]:local)if(matches(row))all.set(row.id,row);
  for(const row of result.voices)if((remoteSearch || matches(row)) && !all.has(row.id))all.set(row.id,row);
  const voices=[...all.values()];
  return {...result,voices,...(failed?{error:note}:{}),note:note||(!voices.length?'沒有找到匹配項':models?'':`自己新增的 ${local.length} 個，服務列出的 ${result.voices.length} 個`)};
 }
 /** ElevenLabs 音效 (text to sound effects): an English description to an MP3. seconds 0: ElevenLabs picks; loop: an ambience that loops seamlessly. */
 async soundEffect(options,signal=new AbortController().signal){return (await this.soundEffectTake(options,signal)).blob;}
 /**
  * One take of an effect, and what it cost (the character-cost header, when ElevenLabs lets the page read it; else null).
  * model: eleven_text_to_sound_v3 unless said (v2 goes on 2027-03-01); influence: how closely it follows the prompt (0–1);
  * format: an output_format (mp3_44100_192 needs Creator, wav_48000 Pro).
  */
 async soundEffectTake({text,seconds=0,loop=false,influence=.3,model='eleven_text_to_sound_v3',format='mp3_44100_128'},signal=new AbortController().signal){
  const weight=Number(influence);
  const body={text:String(text||'').slice(0,450),model_id:String(model||'eleven_text_to_sound_v3'),prompt_influence:Number.isFinite(weight)?Math.min(1,Math.max(0,weight)):.3,...(seconds?{duration_seconds:Math.min(30,Math.max(.5,Number(seconds)))}:{}),...(loop?{loop:true}:{})};
  if(!body.text.trim())throw Error('音效描述是空的');
  const url=P.elevenBase(this.elevenConnection?.() || {})+'/v1/sound-generation?output_format='+encodeURIComponent(String(format||'mp3_44100_128')),send=()=>this.fetch(url,{method:'POST',headers:{...this.headers('eleven'),'Content-Type':'application/json'},body:JSON.stringify(body)},signal);
  let response=await send();const count=this.keyPool('eleven')?.count||0;
  for(let tried=1;!response.ok&&count>1&&tried<count&&KEY_SWITCH.has(response.status);tried++){if(!this.nextKey('eleven'))break;await response.body?.cancel?.().catch(()=>{});response=await send();}
  if(!response.ok)throw await httpError('eleven',response,'音效生成失敗',[this.currentKey('eleven')]);
  try{this.onSpend?.('eleven');}catch{}
  const cost=Number(response.headers?.get?.('character-cost'));
  const bytes=await limitedBytes(response);if(!bytes.length)throw Error('ElevenLabs 沒有返回聲音');
  return {blob:new Blob([bytes],{type:/^wav_/.test(String(format))?'audio/wav':/^opus_/.test(String(format))?'audio/ogg':'audio/mpeg'}),cost:Number.isFinite(cost)&&cost>=0?cost:null};}
 post(request,body,signal){if(request.engine==='doubao'){const key=this.currentKey('doubao'),headers={'Content-Type':'application/json','X-Api-Resource-Id':request.resourceId,'X-Api-Request-Id':crypto.randomUUID(),...(request.appId?{'X-Api-App-Id':request.appId,'X-Api-Access-Key':key}:{'X-Api-Key':key})};if(!key)throw Error('請先填寫豆包語音的 API Key');return this.fetch(request.url,{method:'POST',headers,body:JSON.stringify(body)},signal).catch(error=>{if(!/無法連線/.test(error.message)||proxyAddress(request.url))throw error;throw Error(/^https?:\/\/openspeech\.bytedance\.com\//i.test(request.url)?DOUBAO_DIRECT_NOTE:DOUBAO_RELAY_NOTE);});}
 const init={method:'POST',headers:{...this.headers(request.engine),'Content-Type':'application/json',...request.headers},body:JSON.stringify(body)};return request.viaTavern?this.viaTavern(request.url,init,signal):this.fetch(request.url,init,signal);}
 /** Fish's own /v1/tts lets no web page call it: asked through the tavern's proxy, which must be switched on. */
 async viaTavern(url,init,signal){if(!this.proxy)throw Error(FISH_PROXY_NOTE);const r=await this.proxy(url,init,signal).catch(error=>{if(signal?.aborted)throw error;throw Error('連不上酒館的轉發。'+FISH_PROXY_NOTE);});
  if(r.redirected||r.status===401&&/text\/html/i.test(r.headers?.get('content-type')||''))throw Object.assign(Error('酒館轉發返回了登入頁面，可能是雲酒館登入失效或轉發介面限制；這不是音色不存在。請先重新登入酒館，仍失敗時檢視日誌中的酒館轉發請求'),{code:'TAVERN_AUTH',status:r.status});
  // TauriTavern is asked all the same: once it has a /proxy/ of its own, drama-3 works there without an update.
  const none=Object.assign(Error(tauriTavern()?FISH_TAURI_NOTE:FISH_PROXY_PAGE),{code:'TAVERN_PROXY'});
  if(!r.ok){const said=await r.clone().text().catch(()=>'');if(/CORS proxy is disabled/i.test(said))throw Error(FISH_PROXY_NOTE);if(tauriTavern()&&/Unsupported endpoint/i.test(said))throw none;}
  // A tavern without the proxy (an app's tavern) answers its own page or script instead: words, not a sound (JSON is
  // Fish's own answer, said as such further on).
  if(r.ok&&!/json/i.test(r.headers?.get('content-type')||'')&&audioKind(new Uint8Array(await r.clone().arrayBuffer().catch(()=>new ArrayBuffer(0))).subarray(0,64))==='text')throw none;
  return r;}
 /** Shared discovery entry: official catalog when it exists, otherwise verified presets.
  * In-memory caching avoids repeated requests; failure never destroys the last useful list. */
 async voiceModels(engine, connection = {}, refresh = false) {
  if(!['fish','mini','eleven','mimo','doubao'].includes(engine)) throw Error('引擎不支援模型發現');
  const fallback=P.catalogs[engine].models;
  const saved=connection.model||'';
  const cached=this.modelCache.get(engine);
  if(!refresh && cached && Date.now()-cached.at<30*60*1000)
    return {...cached, models:mergeVoiceModels(engine,fallback,cached.models,saved)};
  if(engine!=='fish' && engine!=='eleven')
    return {models:mergeVoiceModels(engine,fallback,[],saved),source:'preset',note:'服務暫無已適配的模型目錄介面，可手動填寫新模型 ID'};
  try {
   const base=engine==='eleven'?P.elevenBase(connection):P.fishBase(connection);
   if(engine==='fish' && P.fishOpenAI(connection))
     throw Error('OpenAI 格式中轉不提供 Fish 官方模型目錄');
   const url=base+(engine==='eleven'?'/v1/models':'/compat/v1/models');
   const headers=engine==='eleven'?this.headers('eleven'):{};
   const response=await this.fetch(url,{headers});
   if(!response.ok)throw Error('HTTP '+response.status);
   const models=parseVoiceModels(engine,await response.json());
   if(!models.length)throw Error('未返回可識別的語音模型');
   const entry={models,source:'official',at:Date.now(),note:''};
   this.modelCache.set(engine,entry);
   return {...entry,models:mergeVoiceModels(engine,fallback,models,saved)};
  } catch(error) {
   const previous=cached?.models||[];
   return {models:mergeVoiceModels(engine,fallback,previous,saved),source:cached?'cache':'preset',note:'模型目錄讀取失敗：'+error.message};
  }
 }
 /** The models Fish's compat endpoint serves (no key needed), read once a page and again after half an hour; true when what goes where changed. */
 fishCatalog(){const now=Date.now();if(this.catalogRead&&now-this.catalogAt<30*60*1000)return this.catalogRead;this.catalogAt=now;
  return this.catalogRead=fetchWithPolicy(this.fetcher,FISH_API+'/compat/v1/models',{}).then(async r=>{if(!r.ok)throw Error('HTTP '+r.status);const json=await r.json();return setFishCompat((json?.data||[]).map(m=>m?.id).filter(id=>typeof id==='string'));}).catch(()=>{this.catalogRead=null;return false;});}
 /** What a voice list says about a voice besides its name (description, tags, gender and age, languages), for picking one. */
 static voiceInfo(engine,v){const list=x=>Array.isArray(x)?x.filter(y=>typeof y==='string'):[];const parts=engine==='fish'?[v.description,list(v.tags).join(' '),list(v.languages).join('/')]:engine==='mini'?[Array.isArray(v.description)?list(v.description).join('；'):v.description]:[Object.values(v.labels&&typeof v.labels==='object'?v.labels:{}).filter(x=>typeof x==='string').join(' '),v.description];return parts.filter(x=>typeof x==='string'&&x.trim()).map(x=>x.trim().replace(/\s+/g,' ')).join(' · ').slice(0,240);}
 async voices(engine,c,{search='',page=0,token='',kind='voice'}={}){
  if(engine==='doubao'){const q=search.trim().toLowerCase(),saved=(c.params.voices||[]).filter(v=>v.id?.trim()).map(v=>({id:v.id.trim(),name:v.name.trim()||v.id.trim()})),all=[...saved,...(c.model==='seed-tts-2.0'?DOUBAO_VOICES:[])].filter((v,i,rows)=>rows.findIndex(x=>x.id===v.id)===i);return {voices:all.filter(v=>!q||(v.id+' '+v.name).toLowerCase().includes(q)),more:false,token:'',note:'本地音色列表；可直接貼上控制台的音色 ID，這裡不校驗金鑰或音色授權'};}
  if(engine==='custom')return this.customVoiceList(c,search,page,token,kind);
  if(engine==='fish'&&P.fishOpenAI(c))throw Error('這個中轉（OpenAI 格式）沒有音色列表：在角色的「音色」裡直接填 Fish 的音色 ID（fish.audio 網站上音色頁面地址裡那串字母數字）');
  if(engine==='mimo'){const mode=P.mimoMode(c.model),q=search.trim().toLowerCase();const all=mode==='preset'?P.vocab.MIMO_VOICES.map(([id,name])=>({id,name})):mode==='clone'?c.params.samples.filter(x=>String(x.name).trim()).map(x=>({id:String(x.name).trim(),name:String(x.name).trim()+' · 克隆樣本'})):[];
   return {voices:q?all.filter(v=>v.name.toLowerCase().includes(q)):all,more:false,token:'',note:mode==='design'?'音色設計模型沒有音色列表：在「音色」一欄寫音色描述':mode==='clone'?'克隆樣本在 MiMo 引擎裡上傳':'MiMo 內建音色'};}
  const headers=this.headers(engine);let url,init={headers};if(engine==='fish'){url=new URL(P.fishBase(c)+'/model');url.searchParams.set('page_size','50');url.searchParams.set('page_number',String(page+1));if(search)url.searchParams.set('title',search);}else if(engine==='mini'){url=miniBase(c)+'/v1/get_voice';init={method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({voice_type:'all'})};}else{url=new URL(P.elevenBase(c)+'/v2/voices');url.searchParams.set('page_size','100');if(search)url.searchParams.set('search',search);if(token)url.searchParams.set('next_page_token',token);}
 const response=await this.fetch(String(url),init);if(!response.ok)throw await httpError(engine,response,'音色讀取失敗',[this.currentKey(engine)],viaRelay(engine,String(url)));const data=await response.json();if(engine==='mini')checkMini(data);const source=engine==='fish'?data.items:engine==='mini'?[...(data.system_voice||[]),...(data.voice_cloning||[]),...(data.voice_generation||[])]:data.voices;if(!Array.isArray(source))throw Error('音色列表格式不符');return {voices:source.map(v=>({id:v._id||v.voice_id,name:v.title||v.voice_name||v.name||v.voice_id,info:Providers.voiceInfo(engine,v),likes:Number(v.like_count)||0})).filter(v=>typeof v.id==='string'),more:engine==='fish'?source.length===50:!!data.has_more,token:data.next_page_token||'',note:engine==='fish'?'已讀取公開音色；此結果不能確認金鑰有效':'音色列表已讀取'};}
 /**
  * What is left on the account. ElevenLabs: {kind:'characters', used, limit, left, resetAt, tier, status} from
  * /v1/user/subscription (credits of the current period). Fish: {kind:'credit', credit, free} from /wallet/self/api-credit.
  */
 async balance(engine,c={}){
  if(!['eleven','fish'].includes(engine))throw Error('這家引擎沒有提供餘額查詢');
  const headers=this.headers(engine),key=this.currentKey(engine);
  if(engine==='eleven'){
   const response=await this.fetch(P.elevenBase(c)+'/v1/user/subscription',{headers});
   if(!response.ok)throw await httpError(engine,response,'額度讀取失敗',[key]);
   const d=await response.json(),used=Number(d.character_count)||0,limit=Number(d.character_limit)||0;
   return {engine,kind:'characters',used,limit,left:Math.max(0,limit-used),resetAt:Number(d.next_character_count_reset_unix)>0?Number(d.next_character_count_reset_unix)*1000:null,tier:String(d.tier||''),status:String(d.status||'')};
  }
  if(engine==='fish'){
   if(P.fishOpenAI(c))throw Error('這個中轉不提供餘額查詢，額度以中轉網站上顯示的為準');
   const response=await this.fetch(P.fishBase(c)+'/wallet/self/api-credit?check_free_credit=true',{headers});
   if(!response.ok)throw await httpError(engine,response,'餘額讀取失敗',[key],viaRelay(engine,P.fishBase(c)+'/'));
   const d=await response.json(),credit=Number(d.credit);
   if(!Number.isFinite(credit))throw Error('Fish Audio 返回的餘額格式不符');
   return {engine,kind:'credit',credit,free:d.has_free_credit===true};
  }
 }
 /**
  * Checks a Fish relay (or Fish itself): the speech path with an empty request (400/422 means it is there and read the
  * request) and the voice list. status 0: no answer at all (wrong address, no CORS, http from an https page).
  */
 async probeFish(c){
  const base=P.fishBase(c),headers=this.headers('fish'),status=async(url,init)=>{try{const r=await this.fetch(url,init);return {status:r.status,ok:r.ok};}catch{return {status:0,ok:false};}};
  const post=path=>status(path.startsWith('http')?path:base+path,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}'}),there=r=>r.status!==0&&r.status!==404;
  const compat=await post('/compat/v1/audio/speech'),relay=base!==P.fishBase({});
  // A relay without Fish's path may speak OpenAI's: /v1/audio/speech.
  const openai=relay&&!there(compat)?await post(P.openaiSpeech(base)):{status:0,ok:false};
  const detected=there(compat)?'fish':there(openai)?'openai':'';
  const voices=detected==='openai'?{status:0,ok:false}:await status(base+'/model?page_size=1',{headers});
  return {relay,base,openaiUrl:P.openaiSpeech(base),api:P.fishOpenAI(c)?'openai':'fish',detected,speech:detected==='openai'?openai:compat,compat,openai,voices};
 }
 clear(){this.keys.clear();this.references.clear();this.refused.clear();this.pools.clear();this.modelCache.clear();}
}
