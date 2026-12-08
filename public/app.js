const $=id=>document.getElementById(id);
const route=new URL(location.href).pathname.split('/');let roomId=route[1]==='room'?route[2]:'lobby';
let state=null,pending=null,sending=false,reading=false,composing=false,selected=null,draft=null;
let socket=null,reconnectTimer=null,reconnectAttempt=0,lastPong=0,revision=-1,viewSerial=0,queued=null,namingBusy=false,namePending=null;
let PK='relay-pending-v2:'+roomId;
try{pending=JSON.parse(sessionStorage.getItem(PK));if(!pending||typeof pending.char!=='string'||!pending.requestId)pending=null}catch{}
const contributionSize=x=>Array.from(x).length;
const maxChars=()=>state?.settings?.maxChars||10;
const siteName=()=>state?.site?.siteName||'一字接龙';
const capacity=()=>state?.game.capacity||500;
const titleLimit=()=>state?.site?.titleMaxChars||20;
const shareLink=()=>new URL(state?.room?.invitePath||'/room/'+roomId,location.href).href;
let ownerDirty=false,ownerVersion=-1,ownerBusy=false;
function renderOwner(){const r=state.room;$('owner-panel').hidden=!r?.isOwner;if(!r?.isOwner||ownerDirty||ownerVersion===r.version)return;ownerVersion=r.version;for(const [id,value] of [['owner-title',r.title],['owner-topic',r.topic],['owner-total',r.totalChars],['owner-max',r.maxChars],['owner-cooldown',r.cooldownSeconds],['owner-state',r.state]])$(id).value=value;$('owner-consecutive').checked=r.allowConsecutive;$('owner-auto').checked=r.autoNext;const s=state.site;$('owner-total').min=s.minTotalChars;$('owner-total').max=s.maxTotalChars;$('owner-max').min=s.minMaxChars;$('owner-max').max=s.maxMaxChars;$('owner-cooldown').min=0;$('owner-cooldown').max=s.maxCooldownSeconds;}
async function roomAction(path,body){const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),data=await response.json();if(!response.ok)throw Error(data.message);return data}
for(const id of ['owner-title','owner-topic','owner-total','owner-max','owner-cooldown','owner-state','owner-consecutive','owner-auto'])$(id).addEventListener('input',()=>{ownerDirty=true});
$('owner-form').addEventListener('submit',async e=>{e.preventDefault();if(ownerBusy||!state?.room?.isOwner)return;ownerBusy=true;try{await roomAction('/api/rooms/settings',{roomId,requestId:crypto.randomUUID(),version:ownerVersion,visibility:state.room.visibility,title:$('owner-title').value,topic:$('owner-topic').value,totalChars:Number($('owner-total').value),maxChars:Number($('owner-max').value),cooldownSeconds:Number($('owner-cooldown').value),allowConsecutive:$('owner-consecutive').checked,autoNext:$('owner-auto').checked,state:$('owner-state').value});ownerDirty=false;ownerVersion=-1;await refresh();$('owner-status').textContent='已保存并实时生效。'}catch(e){$('owner-status').textContent=e.message+' 如配置已变化，请刷新页面后重试。'}finally{ownerBusy=false}});
$('owner-new').addEventListener('click',async()=>{if(ownerBusy||!state?.room?.isOwner||!confirm('归档当前故事并开启下一篇？原文保留。'))return;ownerBusy=true;try{await roomAction('/api/rooms/new',{roomId,expectedId:state.game.id,expectedCount:state.game.count,requestId:crypto.randomUUID()});selected=null;await refresh();$('owner-status').textContent='已开启下一篇。'}catch(e){$('owner-status').textContent=e.message}finally{ownerBusy=false}});
$('invite-copy').addEventListener('click',()=>copyText(shareLink(),state?.room?.visibility==='private'?'邀请链接已复制，拿到链接的人可加入。':'房间链接已复制。'));
$('room-join').addEventListener('click',async()=>{if(!state?.room)return;$('room-join').disabled=true;try{await roomAction('/api/rooms/join',{roomId});await refresh();toast('已加入“我参与的”，下次从大厅回来。')}catch(e){toast(e.message)}finally{$('room-join').disabled=false}});
const validChar=x=>contributionSize(x)>=1&&contributionSize(x)<=maxChars()&&/^[\p{L}\p{N}\p{P}]+$/u.test(x);
let shareGameId=null,shareEnd=null,shareMax=0,shareImageUrl=null;
function remember(){try{pending?sessionStorage.setItem(PK,JSON.stringify(pending)):sessionStorage.removeItem(PK)}catch{}}
function toast(text){$('toast').textContent=text;$('toast').classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').classList.remove('show'),3600)}
function formState(){
 const retry=Boolean(pending),can=state&&state.isCurrent&&state.canSubmit&&state.game.status==='open';
 const changed=draft&&state&&(draft.id!==state.game.id||draft.version!==state.game.count);
 $('char').disabled=sending||(!retry&&!can);$('char').readOnly=retry;
 $('submit').disabled=sending||reading||(!retry&&(!can||!validChar($('char').value)||contributionSize($('char').value)>capacity()-state.game.count));
 $('submit').textContent=sending?'正在落子……':retry?'确认上次落子':changed?'看看新剧情':'接上这一段';
 if(retry){$('char').value=pending.char;$('hint').textContent='上一字还没确认，重试不会写出双胞胎。';return}
 if(!state){$('hint').textContent='故事还在路上，请稍等或更新内容。';return}
 if(!state.isCurrent)$('hint').textContent='这篇已收录，回到当前故事接着编。';
 else if(state.game.status==='closed')$('hint').textContent='这篇已成篇，下一篇已经开场。';
 else if(state.site?.maintenance||state.room?.state!=='open'&&state.room)$('hint').textContent='当前暂停接龙，可以先看看剧情。';
 else if(state.myLast)$('hint').textContent='等待另一位玩家';
 else if($('char').value&&!validChar($('char').value))$('hint').textContent='每次 1～'+maxChars()+' 字，别偷偷夹带小作文。';
 else if(contributionSize($('char').value)>capacity()-state.game.count)$('hint').textContent='本篇只剩 '+(capacity()-state.game.count)+' 字，请缩短内容。';
 else if(changed)$('hint').textContent='剧情刚被接走了，先看看再落子。';
 else $('hint').textContent='落子无悔。';
}
function renderHistory(){const list=$('history');list.replaceChildren();for(const item of state.recent){const b=document.createElement('button'),title=document.createElement('strong'),meta=document.createElement('span');b.type='button';title.textContent=item.title;meta.textContent=(item.isCurrent?'正在编 · ':item.titlePending?'待题名 · ':'')+item.count+' 字';b.append(title,meta);b.setAttribute('aria-current',String(item.id===state.game.id));b.addEventListener('click',()=>{if(pending){toast('先确认上一字有没有落下，再去翻旧账。');return}selected=item.isCurrent?null:item.id;viewSerial++;$('char').value='';draft=null;refresh().then(()=>$('story-title').scrollIntoView?.({behavior:'smooth',block:'start'}))});list.append(b)}}
function renderNaming(){const item=state.naming;$('naming-card').hidden=!item;if(!item)return;const changed=$('name-form').dataset.game!==item.id;if(changed&&!namePending){$('name-input').value='';$('name-status').textContent='一人写完整标题，先提交成功的生效。'}$('name-form').dataset.game=item.id;$('name-story-label').textContent=item.title+' · 已写满';$('name-input').placeholder='一个人写完整标题，最多 '+titleLimit()+' 字';$('name-input').maxLength=titleLimit()*2;$('name-input').disabled=namingBusy; $('name-submit').disabled=namingBusy;$('name-submit').textContent=namingBusy?'正在挂牌……':namePending?'确认上次题名':'就叫这个名';}
function renderSharing(){const source=state.sharing,items=source?.fragments||[];$('share-card').hidden=!items.length;if(!items.length){shareGameId=null;shareEnd=null;shareMax=0;return}const max=items.at(-1).to;if(shareGameId!==source.gameId||shareEnd===shareMax||!items.some(x=>x.to===shareEnd))shareEnd=max;shareGameId=source.gameId;shareMax=max;$('share-source').textContent=(source.isCurrent?'当前故事':'已成篇故事')+' · '+source.title;const select=$('share-select');select.replaceChildren();for(const item of items){const option=document.createElement('option');option.value=String(item.to);option.textContent='第 '+item.from+'～'+item.to+' 字';select.append(option)}select.value=String(shareEnd);showFragment()}
function showFragment(){const source=state?.sharing,item=source?.fragments.find(x=>x.to===shareEnd);if(!item)return;const key=JSON.stringify([source.gameId,source.title,item.to,item.text,siteName()]);if($('share-preview').dataset.key!==key){$('share-preview').hidden=true;$('share-preview').dataset.key=key;if(shareImageUrl){URL.revokeObjectURL(shareImageUrl);shareImageUrl=null;$('share-preview-image').removeAttribute('src')}}$('share-text').textContent=item.text;$('share-range').textContent='第 '+item.from+'～'+item.to+' 字 · '+(item.to-item.from+1)+'字片段'}

function render(next){
 state=next;globalThis.applySiteBrand?.(state.site);document.title=(state.room?.title||state.game.title)+' · '+(state.site?.siteName||'一字接龙');$('game-description').textContent=capacity()+'字限字作文，每次可以写1到'+maxChars()+'个字。';$('char').placeholder='1～'+maxChars()+'字';revision=Math.max(revision,next.revision??0);const g=state.game;
 $('room-topic').textContent=state.room?.topic?'本局题目：'+state.room.topic:'';$('privacy-note').hidden=state.room?.visibility!=='private';$('invite-note').textContent=state.room?.visibility==='private'?'私密房间，转发链接或分享图即邀请。':'';$('capacity-label').textContent=' / '+capacity()+' 字';$('progress').setAttribute('aria-valuemax',capacity());renderOwner();$('room-join').hidden=!state.room||state.room.visibility!=='public'||state.room.isMember||state.room.isOwner;
 $('char').setAttribute('aria-label','你要接的1到'+maxChars()+'个字');$('rule-line').textContent='汉字、字母、数字、标点均算一字。'+(state.room?.allowConsecutive?'本房间允许连续接自己；':'不能连续接自己的字；')+'不接受空格、换行、表情。内容与标题都会检查屏蔽词。';$('share-eyebrow').textContent='每 '+(state.site?.shareChunkSize||50)+' 字，截个小现场';
 $('story-title').textContent=g.title;$('round-status').textContent=state.isCurrent?'正在集体胡编':'已收录 · '+(g.titlePending?'等一个好名字':'全员精神状态存档');
 $('count').textContent=g.count;$('progress').setAttribute('aria-valuenow',g.count);$('progress-fill').style.width=(g.count/capacity()*100)+'%';
 const story=$('story');story.replaceChildren();if(g.text){const chars=Array.from(g.text),last=document.createElement('span');last.className='last-char';last.textContent=chars.pop();story.append(document.createTextNode(chars.join('')),last)}
 $('empty').hidden=Boolean(g.text);$('copy').disabled=!g.text;$('write-label').textContent=g.count===capacity()?'本篇已下班':'还剩 '+(capacity()-g.count)+' 字，别急着收尾';
 $('write-card').hidden=!state.isCurrent||g.status!=='open';globalThis.showStoryComments?.({game:g,site:state.site,room:state.room});
 renderHistory();renderNaming();renderSharing();formState();
}
function receive(data){
 if(!data?.game||!Number.isInteger(data.revision)||data.revision<revision)return;
 if(sending){if(!queued||queued.revision<=data.revision)queued=data;return}
 if(selected){refresh();return}
 const previous=state?.game.id;render(data);if(previous&&previous!==data.game.id)toast('新故事已开场，上一篇收录了。');
}
async function refresh(force=false){
 if(reading||(sending&&!force))return;reading=true;formState();$('refresh').disabled=true;const serial=viewSerial,view=selected;
 try{const response=await fetch('/api/state?room='+encodeURIComponent(roomId)+(view?'&game='+encodeURIComponent(view):''),{cache:'no-store'}),body=await response.json();if(!response.ok){$('access-error').textContent=body.message||'读取失败';throw Error(body.message||'读取失败')}$('access-error').textContent='';if(serial!==viewSerial||(!view&&body.revision<revision))return;render(body)}
 catch(e){$('hint').textContent=e.message||'网络开小差了，再试一下。';}
 finally{reading=false;$('refresh').disabled=false;formState()}
}
function connect(){
 clearTimeout(reconnectTimer);if(socket&&[WebSocket.OPEN,WebSocket.CONNECTING].includes(socket.readyState))return;
 const url=new URL('/api/ws',location.href);url.searchParams.set('room',roomId);url.protocol=url.protocol==='https:'?'wss:':'ws:';
 const ws=new WebSocket(url);socket=ws;
 ws.addEventListener('open',()=>{if(socket!==ws)return;reconnectAttempt=0;lastPong=Date.now();});
 ws.addEventListener('message',event=>{if(socket!==ws)return;if(event.data==='pong'){lastPong=Date.now();return}try{const data=JSON.parse(event.data);if(data.type==='comments')globalThis.refreshStoryComments?.(data.gameId);if(data.type==='state'){lastPong=Date.now();receive(data)}}catch{}});
 ws.addEventListener('close',()=>{if(socket!==ws)return;const delay=Math.min(30000,1000*2**Math.min(reconnectAttempt++,5))+Math.floor(Math.random()*500);reconnectTimer=setTimeout(connect,delay)});
 ws.addEventListener('error',()=>{if(socket===ws)ws.close()});
}
function trackDraft(){if(!$('char').value)draft=null;else if(!draft&&state)draft={id:state.game.id,version:state.game.count};formState()}
$('char').addEventListener('compositionstart',()=>{composing=true});$('char').addEventListener('compositionend',()=>{composing=false;trackDraft()});$('char').addEventListener('input',()=>{if(!composing)trackDraft()});
$('turn-form').addEventListener('submit',async event=>{
 event.preventDefault();if(composing||sending||reading||!state)return;
 if(!pending){if(draft&&(draft.id!==state.game.id||draft.version!==state.game.count)){draft={id:state.game.id,version:state.game.count};formState();toast('新剧情已确认，再点一次落子。');return}if(!state.isCurrent||!state.canSubmit||!validChar($('char').value))return;pending={roomId,char:$('char').value,gameId:state.game.id,version:state.game.count,requestId:crypto.randomUUID()};remember()}
 sending=true;formState();const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
 try{const response=await fetch('/api/turn',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pending),signal:controller.signal}),body=await response.json();if(!response.ok){if(response.status<500){pending=null;remember();toast(body.message);await refresh(true)}else throw Error(body.message);return}pending=null;remember();draft=null;$('char').value='';toast(body.position===capacity()?'本篇已写满，故事收录了。':'已接上 '+(body.added||1)+' 字，故事写到第 '+body.position+' 字。');selected=null;viewSerial++;await refresh(true)}
 catch(e){toast(e.name==='AbortError'?'网络超时，重试确认一下，别急着重写。':'还没确认落子结果，可以安全重试。')}
 finally{clearTimeout(timeout);sending=false;if(queued){const data=queued;queued=null;receive(data)}formState()}
});
$('name-form').addEventListener('submit',async event=>{
 event.preventDefault();if(namingBusy||!state?.naming)return;const title=$('name-input').value.trim();if(!title||Array.from(title).length>titleLimit()){$('name-status').textContent='标题请写 1～'+titleLimit()+' 个字。';return}
 if(!namePending)namePending={roomId,gameId:state.naming.id,title,requestId:crypto.randomUUID()};namingBusy=true;renderNaming();$('name-input').readOnly=true;
 try{const response=await fetch('/api/title',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(namePending)}),body=await response.json();if(!response.ok){if(response.status<500)namePending=null;throw Error(body.message)}namePending=null;$('name-input').value='';toast('题名成功，就叫“'+body.title+'”。');await refresh()}
 catch(e){$('name-status').textContent=e.message+(namePending?' 可以再次点击安全重试。':'');if(!namePending)await refresh()}
 finally{namingBusy=false;$('name-input').readOnly=Boolean(namePending);renderNaming()}
});
$('refresh').addEventListener('click',()=>{refresh();connect()});
async function copyText(text,success){let ok=false;try{await navigator.clipboard.writeText(text);ok=true}catch{}if(!ok){$('manual-copy').value=text;$('manual').hidden=false;$('manual-copy').focus();$('manual-copy').select();$('manual-copy').setSelectionRange(0,text.length);try{ok=document.execCommand('copy')}catch{}}if(ok){$('manual').hidden=true;toast(success)}else toast('请手动复制下方选中的文字。')}
$('copy').addEventListener('click',()=>{if(!state?.game.text)return;const g=state.game;copyText('【'+siteName()+'｜'+g.title+'】\n'+g.text+'\n\n'+g.count+' / '+capacity()+' 字\n'+shareLink(),'全文已复制，谁也别想赖账。')});
$('share-select').addEventListener('change',()=>{shareEnd=Number($('share-select').value);showFragment()});
$('share-copy').addEventListener('click',()=>{const source=state?.sharing,item=source?.fragments.find(x=>x.to===shareEnd);if(!item)return;copyText('【'+siteName()+'｜'+source.title+'】\n第 '+item.from+'～'+item.to+' 字\n\n'+item.text+'\n\n'+shareLink(),'片段已复制。')});

setInterval(()=>{if(socket?.readyState===WebSocket.OPEN){if(Date.now()-lastPong>75000)socket.close();else socket.send('ping')}},25000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden){refresh();connect()}});
async function boot(){if(route[1]==='invite'){$('privacy-note').hidden=false;try{const response=await fetch('/api/rooms/join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:route[2]})}),d=await response.json();if(!response.ok)throw Error(d.message);roomId=d.roomId;PK='relay-pending-v2:'+roomId;pending=null;history.replaceState(null,'','/room/'+roomId)}catch(e){$('access-error').textContent=e.message;return}}formState();await refresh();if(state)connect()}
boot();

$('share-image').addEventListener('click',async()=>{const source=state?.sharing,item=source?.fragments.find(x=>x.to===shareEnd);if(!item)return;const key=$('share-preview').dataset.key;$('share-image').disabled=true;$('share-image').textContent='正在生成……';try{const blob=await renderShareImage({title:source.title,text:item.text,from:item.from,to:item.to,url:shareLink(),maxChars:maxChars(),totalChars:state.sharing.capacity||capacity(),siteName:siteName()});if($('share-preview').dataset.key!==key){toast('片段已更新，请重新生成。');return}if(shareImageUrl)URL.revokeObjectURL(shareImageUrl);shareImageUrl=URL.createObjectURL(blob);$('share-preview-image').src=shareImageUrl;$('share-preview').hidden=false;const a=document.createElement('a');a.href=shareImageUrl;a.download=siteName()+'-'+item.from+'-'+item.to+'.png';document.body.append(a);a.click();a.remove();toast('分享图已生成，可以下载或长按保存。')}catch(e){toast(e.message||'图片生成失败，可以先复制文字。')}finally{$('share-image').disabled=false;$('share-image').textContent='保存分享图'}});
