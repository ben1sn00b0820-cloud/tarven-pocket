import {btn,size,esc} from './common.js';
import {icon} from './icons.js';

export async function photoCleanup(ctx,done=()=>{}) {
  const plan=await ctx.api.unkeptPhotos();
  if(!plan.count){ctx.notify('沒有可清理的照片，收藏和相簿中的圖片都已保留');return;}
  const d=ctx.dialog('清理未收藏的散圖',`<p class="hint" data-keep-hint>只刪除未收藏、也未加入任何自建相簿的照片。收藏、相簿中的圖，以及正在用作桌布、圖示、頭像和聊天背景的圖都會保留。衣櫃正在用的照片和書摘插圖也會保留。</p><div class="group pad"><p><strong>${plan.count} 張 · 約 ${size(plan.bytes)}</strong></p><small class="hint">另有 ${plan.kept} 張受保護。自動按來源顯示的分類不屬於自建相簿；自己匯入的散圖也會計入。</small></div><details><summary>檢視將刪除的照片</summary><p class="help-copy">${plan.photos.slice(0,30).map(p=>esc(p.name)).join('<br>')}${plan.count>30?`<br>…共 ${plan.count} 張`:''}</p></details><div class="actions">${btn('cleanup-go',icon('trash')+`清理 ${plan.count} 張`,'danger')}</div>`);
  d.body.addEventListener('click',async e=>{
    const button=e.target.closest('[data-action=cleanup-go]');if(!button||button.disabled)return;
    button.disabled=true;
    try{
      const approved=await new Promise(resolve=>{
        const ask=ctx.dialog(`永久刪除這 ${plan.count} 張散圖？`,`<p class="help-copy" data-keep-hint>無法撤銷。收藏和相簿內的圖會再次核對並保留；聊天、朋友圈等處引用的散圖也會被移除。</p><div class="actions">${btn('cancel','取消','secondary')}${btn('confirm','確認刪除','danger')}</div>`,{over:true});
        ask.onClose(value=>resolve(value===true));
        ask.body.addEventListener('click',event=>{const action=event.target.closest('button')?.dataset.action;if(action==='confirm')ask.close(true);if(action==='cancel')ask.close(false);});
      });
      if(!approved)return;
      button.textContent='正在清理…';
      const result=await ctx.api.deleteUnkeptPhotos(plan.photos.map(p=>p.id));d.close();
      ctx.notify(`已清理 ${result.count} 張，騰出約 ${size(result.bytes)}${result.kept?`；${result.kept} 張因已收藏、已歸入相簿或已移除而跳過`:''}`);
      await done();
    }catch(error){ctx.notify(error.message,{error:true});}
    finally{if(button.isConnected){button.disabled=false;button.innerHTML=icon('trash')+`清理 ${plan.count} 張`;}}
  });
}
