import {randomBytes,randomUUID,createHash,timingSafeEqual} from 'node:crypto';
import {containsBlocked} from './blocked-words.js';
import {appendedPunctuationViolation} from './punctuation.js';
import {readSite,publicSite,settingFields,validateSite} from './site-settings.js';

export const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
export const transaction=(db,fn)=>{db.connection.exec('BEGIN IMMEDIATE');try{const result=fn();db.connection.exec('COMMIT');return result}catch(e){db.connection.exec('ROLLBACK');throw e}};
export function isAdmin(request,env){const a=Buffer.from(request.headers.get('X-Admin-Key')||''),b=Buffer.from(env.ADMIN_KEY||'');return a.length===b.length&&b.length>=12&&timingSafeEqual(a,b)}
export function blocked(env,text){if(containsBlocked(text))return true;const normalize=x=>x.normalize('NFKC').replace(/[\p{P}\p{Z}\p{Cf}]/gu,'').toLowerCase();const words=readSite(env).extraBlockedWords.split('\n').map(normalize).filter(Boolean);const value=normalize(text);return words.some(w=>value.includes(w))}
export function roomAccess(env,id='lobby',player,admin=false,write=false){
 const r=env.DB.prepare('SELECT * FROM rooms WHERE id=?').bind(id).first();if(!r)fail('没有找到这个房间。',404);
 if(!admin){const member=env.DB.prepare('SELECT banned FROM room_members WHERE room_id=? AND player=?').bind(id,player).first();if(member?.banned)fail('你已被移出这个房间。',403);if(r.visibility==='private'&&!member)fail('请通过邀请链接加入房间。',403);if(write&&(r.state!=='open'||readSite(env).maintenance))fail('当前暂停接龙，请稍后再来。',409)}return r;
}
export function roomInfo(r,player,authorized=false){const owner=r.owner===player;return {id:r.id,title:r.title,topic:r.topic,visibility:r.visibility,state:r.state,totalChars:r.capacity,maxChars:r.max_chars,cooldownSeconds:r.cooldown_seconds,allowConsecutive:Boolean(r.allow_consecutive),autoNext:Boolean(r.auto_next),version:r.version,isOwner:owner,...(authorized||owner?{invitePath:r.visibility==='private'?'/invite/'+r.invite_token:'/room/'+r.id}:{})}}
const requestId=b=>{if(typeof b.requestId!=='string'||!/^[A-Za-z0-9_-]{8,80}$/.test(b.requestId))fail('缺少有效的提交编号。')};
function options(b,site,admin=false){
 const totalChars=b.totalChars??site.defaultTotalChars,maxChars=b.maxChars??site.defaultMaxChars,cooldownSeconds=b.cooldownSeconds??site.defaultCooldownSeconds;
 const title=typeof b.title==='string'?b.title.trim():'',topic=typeof b.topic==='string'?b.topic.trim():'';
 if(!title||Array.from(title).length>40||Array.from(topic).length>200||/[\p{Cc}\p{Cf}]/u.test(title+topic))fail('房间名1～40字，题目最多200字，不能带换行或隐藏字符。');
 if(!['public','private'].includes(b.visibility))fail('请选择公开或私密房间。');
 if(!Number.isInteger(totalChars)||totalChars<(admin?1:site.minTotalChars)||totalChars>(admin?10000:site.maxTotalChars)||!Number.isInteger(maxChars)||maxChars<(admin?1:site.minMaxChars)||maxChars>(admin?100:site.maxMaxChars)||maxChars>totalChars||!Number.isInteger(cooldownSeconds)||cooldownSeconds<0||cooldownSeconds>(admin?60:site.maxCooldownSeconds))fail('字数或间隔超出管理员允许的范围。');
 const allowConsecutive=b.allowConsecutive??site.defaultAllowConsecutive,autoNext=b.autoNext??site.defaultAutoNext;
 if(typeof allowConsecutive!=='boolean'||typeof autoNext!=='boolean')fail('轮次配置不正确。');
 return {title,topic,visibility:b.visibility,totalChars,maxChars,cooldownSeconds,allowConsecutive,autoNext};
}
export function roomList(env,player,admin=false){
 const rows=env.DB.prepare(`SELECT r.*,m.player AS member,m.banned,g.count AS current_count FROM rooms r LEFT JOIN room_members m ON m.room_id=r.id AND m.player=? LEFT JOIN games g ON g.room_id=r.id AND g.is_current=1 ORDER BY r.created_at DESC,r.rowid DESC`).bind(player).all().results;
 const visible=rows.filter(r=>admin||(!r.banned&&(r.visibility==='public'||r.owner===player||r.member)));
 const summary=r=>({...roomInfo(r,player,false),count:r.current_count||0});
 return {site:publicSite(env),public:visible.filter(r=>r.visibility==='public'&&r.state!=='closed').map(summary),created:visible.filter(r=>r.owner===player).map(summary),joined:visible.filter(r=>r.member&&r.owner!==player).map(summary),...(admin?{all:visible.map(summary)}:{})};
}
export function createRoom(env,player,b,admin=false){
 requestId(b);const fingerprint=createHash('sha256').update(JSON.stringify(b)).digest('hex'),previous=env.DB.prepare('SELECT * FROM rooms WHERE create_request_id=?').bind(b.requestId).first();
 if(previous){if(previous.owner!==player||previous.create_fingerprint!==fingerprint)fail('提交编号已经使用。',409);return {created:true,duplicate:true,room:roomInfo(previous,player,true)}}
 const site=readSite(env);if(!admin&&(!site.roomCreationEnabled||site.maintenance))fail('管理员暂时关闭了创建房间。',403);
 const o=options(b,site,admin);if(blocked(env,o.title+o.topic))fail('房间名或题目触发屏蔽词。');
 if(!admin&&!(o.visibility==='public'?site.publicRoomsEnabled:site.privateRoomsEnabled))fail('这种房间目前不允许创建。',403);
 const owned=env.DB.prepare('SELECT count(*) n,max(created_at) latest FROM rooms WHERE owner=?').bind(player).first();
 if(!admin&&(owned.n>=site.maxRoomsPerBrowser))fail('这个浏览器创建的房间已达到上限。',429);
 if(!admin&&owned.latest&&Date.now()-owned.latest<site.createCooldownSeconds*1000)fail('创建太快，请稍后再试。',429);
 const opening=b.opening??'';if(typeof opening!=='string'||Array.from(opening).length>Math.min(100,o.totalChars-1)||opening&&!/^[\p{L}\p{N}\p{P}]+$/u.test(opening))fail('开头最多100字，必须少于总字数，不接受空格、换行或表情。');
 if(opening&&(blocked(env,opening)||appendedPunctuationViolation('',opening)))fail('开头包含屏蔽词或重复标点。');
 const id=randomUUID(),now=Date.now(),game=randomUUID();
 transaction(env.DB,()=>{
  env.DB.prepare(`INSERT INTO rooms(id,title,topic,visibility,owner,invite_token,capacity,max_chars,cooldown_seconds,allow_consecutive,auto_next,created_at,updated_at,create_request_id,create_fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,o.title,o.topic,o.visibility,player,randomBytes(24).toString('base64url'),o.totalChars,o.maxChars,o.cooldownSeconds,+o.allowConsecutive,+o.autoNext,now,now,b.requestId,fingerprint).run();
  env.DB.prepare('INSERT INTO room_members(room_id,player,joined_at) VALUES(?,?,?)').bind(id,player,now).run();
  env.DB.prepare('INSERT INTO games(id,title,room_id,capacity,created_at,updated_at) VALUES(?,?,?,?,?,?)').bind(game,o.title,id,o.totalChars,now,now).run();
  if(opening)env.DB.prepare('INSERT INTO turns(request_id,game_id,position,char,player,created_at,char_count,is_admin) VALUES(?,?,1,?,?,?,?,1)').bind(randomUUID(),game,opening,player,now,Array.from(opening).length).run();
 });return {created:true,room:roomInfo(roomAccess(env,id,player),player,true)};
}
export function joinRoom(env,player,b){
 const r=b.token?env.DB.prepare('SELECT * FROM rooms WHERE invite_token=?').bind(typeof b.token==='string'&&b.token.length<=80?b.token:'').first():env.DB.prepare("SELECT * FROM rooms WHERE id=? AND visibility='public'").bind(b.roomId||'').first();
 if(!r)fail('邀请无效或房间不存在。',404);const member=env.DB.prepare('SELECT banned FROM room_members WHERE room_id=? AND player=?').bind(r.id,player).first();if(member?.banned)fail('你已被移出这个房间。',403);
 env.DB.prepare('INSERT INTO room_members(room_id,player,joined_at) VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(r.id,player,Date.now()).run();return {joined:true,roomId:r.id};
}
export function updateRoom(env,player,b,admin=false){
 requestId(b);const r=roomAccess(env,b.roomId,player,admin);if(!admin&&r.owner!==player)fail('只有房主或管理员能修改房间。',403);
 const fingerprint=createHash('sha256').update(JSON.stringify(b)).digest('hex');if(r.last_request_id===b.requestId){if(r.last_fingerprint!==fingerprint)fail('提交编号已使用。',409);return {saved:true,duplicate:true,room:roomInfo(r,player,true)}}
 if(!Number.isInteger(b.version)||b.version!==r.version)fail('房间配置已变化，请刷新。',409);
 const o=options(b,readSite(env),admin);if(blocked(env,o.title+o.topic))fail('房间名或题目触发屏蔽词。');
 // Visibility is fixed at creation: never turn a private conversation public through a settings edit.
 if(o.visibility!==r.visibility)fail('公开性在创建后不能修改，请另开房间。');
 const state=b.state??r.state;if(!['open','paused','closed'].includes(state))fail('房间状态无效。');
 const g=env.DB.prepare('SELECT * FROM games WHERE room_id=? AND is_current=1').bind(r.id).first();if(g.status==='open'&&o.totalChars<=g.count)fail('总字数必须大于当前已写字数。');
 transaction(env.DB,()=>{
  env.DB.prepare('UPDATE rooms SET title=?,topic=?,capacity=?,max_chars=?,cooldown_seconds=?,allow_consecutive=?,auto_next=?,state=?,version=version+1,updated_at=?,last_request_id=?,last_fingerprint=? WHERE id=?').bind(o.title,o.topic,o.totalChars,o.maxChars,o.cooldownSeconds,+o.allowConsecutive,+o.autoNext,state,Date.now(),b.requestId,fingerprint,r.id).run();
  if(g.status==='open')env.DB.prepare('UPDATE games SET capacity=? WHERE id=?').bind(o.totalChars,g.id).run();
 });return {saved:true,room:roomInfo(roomAccess(env,r.id,player,true),player,true)};
}
export function siteSettings(env,request,b){
 if(!isAdmin(request,env))fail('控场密码不正确。',401);if(!b)return {site:readSite(env),fields:settingFields};requestId(b);
 const value=validateSite(b.values),current=env.DB.prepare('SELECT * FROM site_config WHERE id=1').first(),body=JSON.stringify(value);
 if(current.last_request_id===b.requestId&&current.body===body)return {saved:true,duplicate:true,site:readSite(env)};
 if(b.version!==current.version)fail('全站配置已变化，请刷新后再保存。',409);
 env.DB.prepare('UPDATE site_config SET body=?,version=version+1,last_request_id=? WHERE id=1').bind(body,b.requestId).run();return {saved:true,site:readSite(env)};
}
