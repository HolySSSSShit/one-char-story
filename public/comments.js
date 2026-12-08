(() => {
 const $=id=>document.getElementById(id),drafts=new Map();
 let view=null,data=null,offset=0,sort='hot',serial=0,sending=false,pending=null,replyTo=null,replyButtons=[];
 const size=value=>Array.from(value).length;
 const admin=()=>Boolean(view?.adminKey);
 function controls(){
  if(!view)return;
  $('comments-heading').textContent=admin()?'评论审计':'吐槽席';
  $('comment-form').hidden=admin();
  for(const {button,comment} of replyButtons)button.disabled=!data?.canComment||comment.hidden||Boolean(pending)||sending;
  $('comment-input').maxLength=(data?.maxChars||view.site?.commentMaxChars||200)*2;
  $('comment-submit').disabled=sending||(!pending&&(!data?.canComment||!$('comment-input').value.trim()));
  $('comment-submit').textContent=sending?'正在发送……':pending?'确认上次评论':'发条吐槽';
  $('comment-input').readOnly=sending||Boolean(pending);
  $('comment-reply').hidden=!replyTo;
  $('comment-reply-label').textContent=replyTo?'回复 '+replyTo.author:'';
  $('comment-cancel-reply').disabled=sending||Boolean(pending);
  $('comment-help').textContent=(data?.selfName?'你是 '+data.selfName+' · ':'')+'每条最多'+(data?.maxChars||view.site?.commentMaxChars||200)+'字。发出后不能修改。';
  $('comment-reason').textContent=data?.reason||'';
  $('comments-prev').disabled=offset===0;
  $('comments-next').disabled=!data||offset+data.pageSize>=data.total;
  $('comments-page').textContent=data&&data.total?'第 '+(Math.floor(offset/30)+1)+' 页':'';
 }
 async function request(path,body){
  const headers={};if(admin())headers['X-Admin-Key']=view.adminKey();if(body!==undefined)headers['Content-Type']='application/json';
  const response=await fetch(path,{cache:'no-store',headers,...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});
  const result=await response.json();if(!response.ok)throw Object.assign(Error(result.message||'评论暂时没有连接上。'),{status:response.status});return result;
 }
 function button(label,action){const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent=label;b.addEventListener('click',action);return b}
 function render(){
  const list=$('comment-list');replyButtons=[];list.replaceChildren();$('comments-count').textContent=data.total+' 条';
  if(!data.comments.length){const p=document.createElement('p');p.className='muted';p.textContent='还没人吐槽，你先绷一个？';list.append(p)}
  for(const c of data.comments){
   const card=document.createElement('article'),head=document.createElement('div'),author=document.createElement('strong'),time=document.createElement('time'),body=document.createElement('p'),actions=document.createElement('div');
   card.className='comment-item'+(c.hidden?' comment-hidden':'');head.className='comment-meta';author.textContent=(c.author||'匿名评论')+(c.mine?'（你）':'');time.dateTime=new Date(c.createdAt).toISOString();time.textContent=new Date(c.createdAt).toLocaleString('zh-CN',{hour12:false});head.append(author,time);body.className='comment-body';body.textContent=c.body;actions.className='comment-actions';card.append(head);
   if(c.replyTo){const reply=document.createElement('p');reply.className='comment-reference';reply.textContent='回复 '+c.replyTo.author;card.append(reply)}
   card.append(body);
   if(admin()){
    const moderate=button(c.hidden?'恢复评论':'收起评论',async()=>{moderate.disabled=true;try{await request('/api/god/comments/moderate',{commentId:c.id,hidden:!c.hidden});await load()}catch(e){$('comment-status').textContent=e.message;moderate.disabled=false}});actions.append(moderate);
   }else{
    const like=button((c.liked?'已绷不住':'绷不住了')+' · '+c.likes,async()=>{like.disabled=true;const gameId=view.game.id;try{await request('/api/comments/like',{commentId:c.id,liked:!c.liked});if(view?.game.id===gameId)await load()}catch(e){if(view?.game.id===gameId)$('comment-status').textContent=e.message;like.disabled=false}});
    like.disabled=!data.canReact||c.hidden;like.setAttribute('aria-pressed',String(c.liked));actions.append(like);
    const reply=button('回复',()=>{replyTo={id:c.id,author:c.author};controls();$('comment-input').focus()});reply.disabled=!data.canComment||c.hidden||Boolean(pending)||sending;actions.append(reply);replyButtons.push({button:reply,comment:c});
   }
   card.append(actions);list.append(card);
  }
  controls();
 }
 async function load(){
  if(!view||view.game.status==='open')return;
  const id=view.game.id,token=++serial;
  try{const next=await request('/api/comments?gameId='+encodeURIComponent(id)+'&sort='+sort+'&offset='+offset);if(token!==serial||view?.game.id!==id)return;data=next;render()}
  catch(e){if(token===serial&&view?.game.id===id)$('comment-status').textContent=e.message}
 }
 globalThis.showStoryComments=next=>{
  if(!next?.game)return;
  const changed=view?.game.id!==next.game.id,wasOpen=view?.game.status==='open',authChanged=Boolean(view?.adminKey)!==Boolean(next.adminKey);
  if(changed){
   if(view)drafts.set(view.game.id,{text:$('comment-input').value,pending,replyTo,offset,sort});
   const saved=drafts.get(next.game.id);offset=saved?.offset||0;sort=saved?.sort||'hot';pending=saved?.pending||null;replyTo=saved?.replyTo||null;$('comment-input').value=saved?.text||'';$('comments-sort').value=sort;data=null;serial++;$('comment-list').replaceChildren();$('comment-status').textContent='';
  }
  view=next;$('comments-panel').hidden=next.game.status==='open';controls();
  if(changed||wasOpen||authChanged)load();
  else if(data){data.canReact=Boolean(next.site?.commentsEnabled)&&!next.site?.maintenance&&next.room?.state==='open';data.canComment=data.canReact&&data.total<(next.site?.commentsPerStoryLimit||1000);data.maxChars=next.site?.commentMaxChars||200;data.reason=!next.site?.commentsEnabled?'管理员暂时关闭了评论与点赞。':next.site?.maintenance||next.room?.state!=='open'?'当前暂停评论与点赞。':data.total>=(next.site?.commentsPerStoryLimit||1000)?'本篇评论已达上限。':'';render()}
 };
 globalThis.refreshStoryComments=gameId=>{if(view?.game.id===gameId)load()};
 $('comment-input').addEventListener('input',controls);
 $('comment-cancel-reply').addEventListener('click',()=>{if(!pending&&!sending){replyTo=null;controls()}});
 $('comments-refresh').addEventListener('click',load);
 $('comments-sort').addEventListener('change',()=>{sort=$('comments-sort').value;offset=0;load()});
 $('comments-prev').addEventListener('click',()=>{offset=Math.max(0,offset-30);load()});
 $('comments-next').addEventListener('click',()=>{if(data&&offset+30<data.total){offset+=30;load()}});
 $('comment-form').addEventListener('submit',async event=>{
  event.preventDefault();if(sending||!view||admin()||(!pending&&!data?.canComment))return;
  const body=$('comment-input').value.trim();
  if(!pending){if(!body||size(body)>data.maxChars){$('comment-status').textContent='评论请写1～'+data.maxChars+'字。';return}pending={gameId:view.game.id,body,replyTo:replyTo?.id||null,requestId:crypto.randomUUID()}}
  const id=view.game.id,submission=pending;sending=true;controls();
  try{await request('/api/comments/create',submission);drafts.delete(id);if(view?.game.id===id){pending=null;replyTo=null;$('comment-input').value='';offset=0;$('comment-status').textContent='吐槽已落地。';await load()}}
  catch(e){const retained=e.status&&e.status<500?null:submission;if(view?.game.id===id){pending=retained;$('comment-status').textContent=e.message+(pending?' 可以再次点击确认，不会重复发送。':'')}else drafts.set(id,{text:submission.body,pending:retained,replyTo:null,offset:0,sort})}
  finally{sending=false;controls()}
 });
})();