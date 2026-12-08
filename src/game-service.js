import {punctuationViolation,appendedPunctuationViolation} from './punctuation.js';
import {roomAccess,roomInfo,blocked,transaction} from './rooms.js';
import {readSite,publicSite} from './site-settings.js';
const ID=/^[A-Za-z0-9_-]{8,80}$/;
const headers={ 'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff' };
function json(body,status=200,extra={}){return new Response(JSON.stringify(body),{status,headers:{...headers,...extra}})}
function error(code,message,status=400){return json({error:code,message},status)}
function publicGame(g){return {id:g.id,title:g.title,text:g.text,count:g.count,status:g.status,createdAt:g.created_at,titlePending:Boolean(g.title_pending),capacity:g.capacity,roomId:g.room_id}}
export function validContribution(text,max=10){return typeof text==='string'&&Array.from(text).length>=1&&Array.from(text).length<=max&&/^[\p{L}\p{N}\p{P}]+$/u.test(text)}
export function fragments(game){const chars=Array.from(game.text),out=[];for(let end=50;end<=chars.length;end+=50)out.push({from:end-49,to:end,text:chars.slice(end-50,end).join('')});return out}
function equal(a,b){if(typeof a!=='string'||typeof b!=='string')return false;let diff=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return diff===0}
const bytesTo64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
async function signature(value,secret){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return bytesTo64(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(value)))}
export async function playerSession(request,env){
 const raw=request.headers.get('Cookie')?.match(/(?:^|;\s*)relay_player=([^;]+)/)?.[1];
 if(raw&&raw.length<200){const [id,mac,...rest]=raw.split('.');if(rest.length===0&&/^[a-z0-9-]{36}$/.test(id)&&equal(mac,await signature(id,env.SESSION_SECRET)))return {id};}
 const id=crypto.randomUUID(),mac=await signature(id,env.SESSION_SECRET);
 return {id,cookie:`relay_player=${id}.${mac}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${new URL(request.url).protocol==='https:'?'; Secure':''}`};
}
async function readBody(request){const raw=await request.text();if(new TextEncoder().encode(raw).length>4096)throw Error('body');const value=JSON.parse(raw);if(!value||typeof value!=='object'||Array.isArray(value))throw Error('body');return value}
export function readSettings(env,roomId='lobby'){return env.DB.prepare('SELECT max_chars AS maxChars,cooldown_seconds AS cooldownSeconds,allow_consecutive AS allowConsecutive,version FROM rooms WHERE id=?').bind(roomId).first()}
export async function readSnapshot(env,id,roomId='lobby'){
 const room=env.DB.prepare('SELECT * FROM rooms WHERE id=?').bind(roomId).first();if(!room)return null;
 const g=id?await env.DB.prepare('SELECT * FROM games WHERE id=? AND room_id=?').bind(id,roomId).first():await env.DB.prepare('SELECT * FROM games WHERE is_current=1 AND room_id=?').bind(roomId).first();
 if(!g)return null;
 const recent=await env.DB.prepare('SELECT id,title,count,status,is_current,title_pending,capacity FROM games WHERE room_id=? ORDER BY is_current DESC,created_at DESC,rowid DESC LIMIT 20').bind(roomId).all();
 const meta=await env.DB.prepare('SELECT revision FROM relay_meta WHERE id=1').first();
 let shareGame=g;
 const site=publicSite(env),chunk=site.shareChunkSize;
 if(g.is_current&&g.count<chunk){const completed=await env.DB.prepare("SELECT * FROM games WHERE room_id=? AND status='closed' AND count=capacity ORDER BY created_at DESC,rowid DESC LIMIT 1").bind(roomId).first();if(completed)shareGame=completed}
 const chars=Array.from(shareGame.text),items=[];for(let end=chunk;end<=chars.length;end+=chunk)items.push({from:end-chunk+1,to:end,text:chars.slice(end-chunk,end).join('')});
 const sharing={gameId:shareGame.id,title:shareGame.title,isCurrent:Boolean(shareGame.is_current),fragments:items,chunkSize:chunk,capacity:shareGame.capacity};
 return {site,_room:room,settings:readSettings(env,roomId),sharing,game:publicGame(g),lastPlayer:g.last_player,isCurrent:Boolean(g.is_current),revision:meta.revision,recent:recent.results.map(x=>({id:x.id,title:x.title,count:x.count,status:x.status,isCurrent:Boolean(x.is_current),titlePending:Boolean(x.title_pending),capacity:x.capacity}))};
}
export function forPlayer(snapshot,player,env){const {lastPlayer,_room,...data}=snapshot;const naming=!data.site.namingEnabled?null:data.game.titlePending&&data.game.count===data.game.capacity?data.game:data.recent.find(g=>g.titlePending&&g.count===g.capacity)||null;const isMember=Boolean(env?.DB.prepare('SELECT 1 FROM room_members WHERE room_id=? AND player=? AND banned=0').bind(_room.id,player).first());return {...data,room:{...roomInfo(_room,player,true),isMember},protocol:5,canSubmit:Boolean(data.isCurrent&&data.game.status==='open'&&_room.state==='open'&&!data.site.maintenance&&(_room.allow_consecutive||lastPlayer!==player)),myLast:!_room.allow_consecutive&&lastPlayer===player,naming};}
async function gameState(env,player,id,roomId,admin){roomAccess(env,roomId,player,admin);const data=await readSnapshot(env,id,roomId);return data?json(forPlayer(data,player,env)):error('NOT_FOUND','没有找到这篇故事。',404)}
function adminAllowed(request,env){return typeof env.ADMIN_KEY==='string'&&env.ADMIN_KEY.length>=12&&equal(request.headers.get('X-Admin-Key'),env.ADMIN_KEY)}
function accepted(turn,duplicate=false){return json({accepted:true,duplicate,from:turn.position,position:turn.position+turn.char_count-1,added:turn.char_count,gameId:turn.game_id})}
async function submit(request,env,player,admin=false){
 if(admin&&!adminAllowed(request,env))return error('UNAUTHORIZED','管理员密码不正确。',401);
 let b;try{b=await readBody(request)}catch{return error('BAD_BODY','提交格式不正确。')}
 const room=roomAccess(env,b.roomId||'lobby',player,admin,true),settings=readSettings(env,room.id);
 if(!validContribution(b.char,admin?100:settings.maxChars))return error('CONTRIBUTION_SIZE',admin?'每次续写 1～100 字，不接受空格、换行或表情。':'每次可以接 1～'+settings.maxChars+' 个汉字、字母、数字或标点，不接受空格、换行或表情。');
 if(typeof b.requestId!=='string'||!ID.test(b.requestId)||typeof b.gameId!=='string'||b.gameId.length>80||!Number.isInteger(b.version)||b.version<0||b.version>=10000)return error('BAD_REQUEST','提交信息不完整，请刷新后再试。');
 const size=Array.from(b.char).length;
 const existing=await env.DB.prepare('SELECT * FROM turns WHERE request_id=?').bind(b.requestId).first();
 if(existing){const old=env.DB.prepare('SELECT room_id FROM games WHERE id=?').bind(existing.game_id).first();if(old?.room_id!==room.id||existing.player!==player||existing.game_id!==b.gameId||existing.char!==b.char||Boolean(existing.is_admin)!==admin)return error('REQUEST_CONFLICT','这次提交的编号已被使用，请刷新后再试。',409);return accepted(existing,true)}
 const before=await env.DB.prepare('SELECT * FROM games WHERE id=?').bind(b.gameId).first();
 if(before&&before.room_id!==room.id)return error('NOT_FOUND','故事不属于当前房间。',404);
 if(before&&before.is_current&&before.count===b.version){
  if(size>before.capacity-before.count)return error('CAPACITY','本篇还剩 '+(before.capacity-before.count)+' 字，请缩短后再提交。');
  if(blocked(env,before.text+b.char))return error('BLOCKED','这段内容与前文组合后触发了屏蔽词，请修改。');
  if(appendedPunctuationViolation(before.text,b.char))return error('PUNCTUATION','标点不能连续重复，句号和叹号最多连续 3 个。');
 }
 // A single conditional insert appends the complete contribution, never a truncated prefix.
 const row=transaction(env.DB,()=>{const inserted=env.DB.prepare(`INSERT INTO turns(request_id,game_id,position,char,player,created_at,char_count,is_admin)
 SELECT ?,id,count+1,?,?,?,?,? FROM games
 WHERE id=? AND is_current=1 AND status='open' AND count=? AND count+?<=capacity
 AND (?=1 OR last_player IS NULL OR last_player<>?)
 AND (?=1 OR NOT EXISTS(SELECT 1 FROM turns t JOIN games g ON g.id=t.game_id WHERE t.player=? AND t.created_at>? AND g.room_id=?))
 ON CONFLICT(request_id) DO NOTHING RETURNING position,char_count,game_id`).bind(b.requestId,b.char,player,Date.now(),size,admin?1:0,b.gameId,b.version,size,admin||room.allow_consecutive?1:0,player,admin?1:0,player,Date.now()-settings.cooldownSeconds*1000,room.id).first();if(inserted&&!admin)env.DB.prepare('INSERT INTO room_members(room_id,player,joined_at) VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(room.id,player,Date.now()).run();return inserted});
 if(row)return accepted(row);
 const retry=await env.DB.prepare('SELECT * FROM turns WHERE request_id=?').bind(b.requestId).first();
 if(retry){if(retry.player===player&&retry.game_id===b.gameId&&retry.char===b.char&&Boolean(retry.is_admin)===admin)return accepted(retry,true);return error('REQUEST_CONFLICT','这次提交的编号已被使用。',409)}
 const g=await env.DB.prepare('SELECT * FROM games WHERE id=?').bind(b.gameId).first();
 if(!g||!g.is_current)return error('NEW_GAME','已经开了新局，请更新后再接。',409);
 if(g.status!=='open'||g.count>=g.capacity)return error('FINISHED','这篇故事已经封笔。',409);
 if(g.count!==b.version)return error('STALE','有人接长了前文。请确认新内容后再提交。',409);
 if(g.count+size>g.capacity)return error('CAPACITY','本篇还剩 '+(g.capacity-g.count)+' 字，请缩短后再提交。');
 if(!admin&&!room.allow_consecutive&&g.last_player===player)return error('YOUR_TURN_DONE','等待另一位玩家',409);
 return error('TOO_FAST','提交有点快，请间隔 '+settings.cooldownSeconds+' 秒再试。',429);
}
async function newGame(request,env,player,owner=false){
 const admin=adminAllowed(request,env);if(!admin&&!owner)return error('UNAUTHORIZED','管理员密码不正确。',401);
 let b;try{b=await readBody(request)}catch{return error('BAD_BODY','提交格式不正确。')}
 const room=roomAccess(env,b.roomId||'lobby',player,admin,true);if(!admin&&room.owner!==player)return error('UNAUTHORIZED','只有房主能开启下一篇。',403);
 if(typeof b.requestId!=='string'||!ID.test(b.requestId)||typeof b.expectedId!=='string'||b.expectedId.length>80||!Number.isInteger(b.expectedCount)||b.expectedCount<0||b.expectedCount>10000)return error('BAD_REQUEST','请先刷新当前故事再开新局。');
 const old=await env.DB.prepare('SELECT id,room_id FROM games WHERE id=?').bind(b.requestId).first();if(old){if(old.room_id!==room.id)return error('REQUEST_CONFLICT','编号已使用。',409);return json({created:true,gameId:old.id})}
 const now=Date.now();
 const res=await env.DB.batch([
  env.DB.prepare("UPDATE games SET is_current=0,status=CASE WHEN status='open' THEN 'archived' ELSE status END WHERE room_id=? AND is_current=1 AND id=? AND count=?").bind(room.id,b.expectedId,b.expectedCount),
  env.DB.prepare("INSERT INTO games(id,title,created_at,updated_at,room_id,capacity) SELECT ?,'第 '||(SELECT count(*)+1 FROM games WHERE room_id=?)||' 篇 · 等你落笔',?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM games WHERE room_id=? AND is_current=1)").bind(b.requestId,room.id,now,now,room.id,room.capacity,room.id)
 ]);
 if(!res[1].meta.changes)return error('STALE','故事刚有变化，请刷新确认后再开新局。',409);
 return json({created:true,gameId:b.requestId});
}
async function nameStory(request,env,player){
 let b;try{b=await readBody(request)}catch{return error('BAD_BODY','提交格式不正确。')}
 const title=typeof b.title==='string'?b.title.trim():'';
 roomAccess(env,b.roomId||'lobby',player,false,true);const site=readSite(env);if(!site.namingEnabled)return error('NAMING_DISABLED','管理员暂时关闭题名。',403);
 const game=env.DB.prepare('SELECT room_id FROM games WHERE id=?').bind(b.gameId||'').first();if(!game||game.room_id!==(b.roomId||'lobby'))return error('NOT_FOUND','没有找到房间内的故事。',404);
 if(!title||Array.from(title).length>site.titleMaxChars||/[\p{Cc}\p{Cf}]/u.test(title)||typeof b.gameId!=='string'||b.gameId.length>80||typeof b.requestId!=='string'||!ID.test(b.requestId))return error('BAD_TITLE','标题请填写 1～'+site.titleMaxChars+' 个字。');
 if(blocked(env,title))return error('BLOCKED','标题包含屏蔽词，请换一个标题。');
 if(punctuationViolation(title))return error('PUNCTUATION','标题中标点不能连续重复，句号和叹号最多连续 3 个。');
 const previous=await env.DB.prepare('SELECT * FROM games WHERE title_request_id=?').bind(b.requestId).first();
 if(previous){if(previous.id===b.gameId&&previous.title_player===player&&previous.title===title)return json({named:true,duplicate:true,gameId:previous.id,title:previous.title});return error('REQUEST_CONFLICT','提交编号已被使用。',409)}
 const result=await env.DB.prepare("UPDATE games SET title=?,title_pending=0,title_player=?,title_request_id=?,updated_at=? WHERE id=? AND count=capacity AND status='closed' AND title_pending=1 RETURNING id").bind(title,player,b.requestId,Date.now(),b.gameId).first();
 if(!result)return error('ALREADY_NAMED','这篇文章已经有人题名，或还没有写满。',409);
 return json({named:true,gameId:b.gameId,title});
}
async function saveSettings(request,env){
 if(!adminAllowed(request,env))return error('UNAUTHORIZED','管理员密码不正确。',401);
 let b;try{b=await readBody(request)}catch{return error('BAD_BODY','配置格式不正确。')}
 if(!Number.isInteger(b.maxChars)||b.maxChars<1||b.maxChars>100||!Number.isInteger(b.cooldownSeconds)||b.cooldownSeconds<0||b.cooldownSeconds>60||!Number.isInteger(b.version)||typeof b.requestId!=='string'||!ID.test(b.requestId))return error('BAD_SETTINGS','每次字数应为1～100，间隔应为0～60秒。');
 const room=roomAccess(env,b.roomId||'lobby','',true),current=readSettings(env,room.id);
 if(current.version===b.version+1&&current.maxChars===b.maxChars&&current.cooldownSeconds===b.cooldownSeconds)return json({saved:true,duplicate:true,settings:current});
 if(b.maxChars>room.capacity)return error('BAD_SETTINGS','每次字数不能超过房间总字数。');
 const row=await env.DB.prepare('UPDATE rooms SET max_chars=?,cooldown_seconds=?,version=version+1 WHERE id=? AND version=? RETURNING version').bind(b.maxChars,b.cooldownSeconds,room.id,b.version).first();
 if(!row)return error('STALE','配置已变化，请刷新后再保存。',409);
 return json({saved:true,settings:readSettings(env,room.id)});
}
export async function dispatchAction(request,env,player,onChange){
 const url=new URL(request.url);
 if(!player)return error('UNAUTHORIZED','缺少玩家身份。',401);
 if(url.pathname==='/state')return gameState(env,player,url.searchParams.get('game'),url.searchParams.get('room')||'lobby',adminAllowed(request,env));
 let result;
 if(url.pathname==='/turn'&&request.method==='POST')result=await submit(request,env,player);
 else if(url.pathname==='/append'&&request.method==='POST')result=await submit(request,env,player,true);
 else if(url.pathname==='/settings'&&request.method==='POST')result=await saveSettings(request,env);
 else if(url.pathname==='/new'&&request.method==='POST')result=await newGame(request,env,player);
 else if(url.pathname==='/room-new'&&request.method==='POST')result=await newGame(request,env,player,true);
 else if(url.pathname==='/title'&&request.method==='POST')result=await nameStory(request,env,player);
 else return error('NOT_FOUND','接口不存在。',404);
 if(result.ok)await onChange();
 return result;
}
