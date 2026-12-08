import {createHmac,randomUUID} from 'node:crypto';
import {roomAccess,blocked,fail,transaction} from './rooms.js';
import {readSite} from './site-settings.js';

const size=text=>Array.from(text).length;
const name=(env,game,player)=>'脑洞客·'+createHmac('sha256',env.SESSION_SECRET).update(game+':'+player).digest('hex').slice(0,6).toUpperCase();
function story(env,id,player,admin=false){
 if(typeof id!=='string'||id.length>80)fail('故事编号无效。');
 const game=env.DB.prepare('SELECT * FROM games WHERE id=?').bind(id).first();
 if(!game)fail('没有找到这篇故事。',404);
 const room=roomAccess(env,game.room_id,player,admin);
 return {game,room,site:readSite(env)};
}
function writeAllowed(context){
 if(context.game.status==='open')fail('故事封笔后再来评论。',409);
 if(!context.site.commentsEnabled)fail('管理员暂时关闭了评论与点赞。',403);
 if(context.site.maintenance||context.room.state!=='open')fail('当前暂停评论与点赞。',409);
}
function getComment(env,id,player,admin=false){
 if(typeof id!=='string'||id.length>80)fail('评论编号无效。');
 const comment=env.DB.prepare('SELECT * FROM comments WHERE id=?').bind(id).first();
 if(!comment)fail('评论不存在。',404);
 return {comment,...story(env,comment.game_id,player,admin)};
}
export function commentAction(env,player,action,b,admin=false){
 if(action==='moderate'&&!admin)fail('控场密码不正确。',401);
 if(action==='list'){
  const {game,room,site}=story(env,b.gameId,player,admin),offset=Number(b.offset??0),sort=b.sort??'hot';
  if(!Number.isInteger(offset)||offset<0||offset>100000||!['hot','latest'].includes(sort))fail('评论分页参数无效。');
  const total=env.DB.prepare('SELECT count(*) n FROM comments WHERE game_id=?').bind(game.id).first().n;
  const order=sort==='hot'?'likes DESC,c.created_at DESC,c.rowid DESC':'c.created_at DESC,c.rowid DESC';
  const sql='SELECT c.*,(SELECT count(*) FROM comment_likes l WHERE l.comment_id=c.id) AS likes,(SELECT count(*) FROM comment_likes l WHERE l.comment_id=c.id AND l.player=?) AS liked,p.player AS reply_player,p.hidden AS reply_hidden FROM comments c LEFT JOIN comments p ON p.id=c.reply_to WHERE c.game_id=? ORDER BY '+order+' LIMIT 30 OFFSET ?';
  const rows=env.DB.prepare(sql).bind(player,game.id,offset).all().results;
  const canReact=game.status!=='open'&&site.commentsEnabled&&!site.maintenance&&room.state==='open';
  return {gameId:game.id,roomId:room.id,total,offset,pageSize:30,canComment:canReact&&total<site.commentsPerStoryLimit,canReact,selfName:name(env,game.id,player),maxChars:site.commentMaxChars,reason:game.status==='open'?'故事还在写，封笔后开放评论。':!site.commentsEnabled?'管理员暂时关闭了评论与点赞。':site.maintenance||room.state!=='open'?'当前暂停评论与点赞。':total>=site.commentsPerStoryLimit?'本篇评论已达上限。':'',comments:rows.map(c=>({id:c.id,body:c.hidden&&!admin?'评论已被管理员收起。':c.body,author:c.hidden&&!admin?'':name(env,game.id,c.player),mine:c.player===player,createdAt:c.created_at,hidden:Boolean(c.hidden),likes:c.likes,liked:Boolean(c.liked),replyTo:c.reply_to?{id:c.reply_to,author:c.reply_hidden?'已收起的评论':name(env,game.id,c.reply_player)}:null}))};
 }
 if(action==='create'){
  const context=story(env,b.gameId,player),{game,room,site}=context;
  if(typeof b.requestId!=='string'||!/^[A-Za-z0-9_-]{8,80}$/.test(b.requestId))fail('提交编号无效。');
  const body=typeof b.body==='string'?b.body.trim():'',replyTo=b.replyTo??null;
  const old=env.DB.prepare('SELECT * FROM comments WHERE request_id=?').bind(b.requestId).first();
  if(old){if(old.player!==player||old.game_id!==game.id||old.body!==body||old.reply_to!==replyTo)fail('提交编号已使用。',409);return {created:true,duplicate:true,id:old.id,gameId:game.id,roomId:room.id}}
  writeAllowed(context);
  if(!body||size(body)>site.commentMaxChars||/[\p{Cc}\p{Cf}]/u.test(body.replaceAll('\n','')))fail('评论请写1～'+site.commentMaxChars+'字，不要带隐藏字符。');
  if(blocked(env,body.replace(/\s/gu,'')))fail('评论触发了屏蔽词，请修改。');
  if(replyTo!==null){if(typeof replyTo!=='string')fail('回复目标无效。');const target=env.DB.prepare('SELECT game_id,hidden FROM comments WHERE id=?').bind(replyTo).first();if(!target||target.game_id!==game.id)fail('只能回复本篇故事的评论。',404);if(target.hidden)fail('这条评论已收起，请直接评论文章。',409)}
  const latest=env.DB.prepare('SELECT max(created_at) time FROM comments WHERE player=?').bind(player).first();
  if(latest.time&&Date.now()-latest.time<site.commentCooldownSeconds*1000)fail('评论有点快，请间隔'+site.commentCooldownSeconds+'秒。',429);
  if(env.DB.prepare('SELECT count(*) n FROM comments WHERE game_id=?').bind(game.id).first().n>=site.commentsPerStoryLimit)fail('本篇评论已达上限。',409);
  const id=randomUUID(),now=Date.now();
  transaction(env.DB,()=>{env.DB.prepare('INSERT INTO comments(id,request_id,game_id,player,body,reply_to,created_at) VALUES(?,?,?,?,?,?,?)').bind(id,b.requestId,game.id,player,body,replyTo,now).run();env.DB.prepare('INSERT INTO room_members(room_id,player,joined_at) VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(room.id,player,now).run()});
  return {created:true,id,gameId:game.id,roomId:room.id};
 }
 if(action==='like'){
  const context=getComment(env,b.commentId,player);writeAllowed(context);
  if(typeof b.liked!=='boolean')fail('点赞参数无效。');
  if(context.comment.hidden)fail('这条评论已收起。',409);
  if(b.liked)env.DB.prepare('INSERT INTO comment_likes(comment_id,player,created_at) VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(b.commentId,player,Date.now()).run();
  else env.DB.prepare('DELETE FROM comment_likes WHERE comment_id=? AND player=?').bind(b.commentId,player).run();
  return {saved:true,liked:b.liked,gameId:context.game.id,roomId:context.room.id};
 }
 if(action==='moderate'){
  const context=getComment(env,b.commentId,player,true);if(typeof b.hidden!=='boolean')fail('管理参数无效。');
  env.DB.prepare('UPDATE comments SET hidden=? WHERE id=? AND hidden<>?').bind(+b.hidden,b.commentId,+b.hidden).run();
  return {saved:true,hidden:b.hidden,gameId:context.game.id,roomId:context.room.id};
 }
 fail('评论接口不存在。',404);
}
