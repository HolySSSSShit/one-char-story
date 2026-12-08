import {DatabaseSync} from 'node:sqlite';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {openDatabase} from './database.js';

export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export function validateRecords(connection){
 if(connection.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||connection.prepare('PRAGMA foreign_key_check').all().length)throw Error('数据库完整性校验失败。');
 const games=connection.prepare('SELECT * FROM games ORDER BY rowid').all(),turns=connection.prepare('SELECT * FROM turns ORDER BY game_id,position').all();
 const hasRooms=Boolean(connection.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rooms'").get());
 const rooms=hasRooms?connection.prepare('SELECT id FROM rooms').all():[{id:'lobby'}];
 if(!games.length||rooms.some(r=>games.filter(g=>(g.room_id||'lobby')===r.id&&g.is_current===1).length!==1))throw Error('每个房间必须且只能有一篇当前故事。');
 const groups=new Map(games.map(g=>[g.id,[]]));
 for(const turn of turns){if(!groups.has(turn.game_id))throw Error('提交所属故事不存在。');const n=Array.from(turn.char).length;if(n!==turn.char_count||n<1||n>100)throw Error('提交字数不一致。');groups.get(turn.game_id).push(turn)}
 let characters=0;
 for(const game of games){const list=groups.get(game.id);let position=1,text='';for(const turn of list){if(turn.position!==position)throw Error('提交位置不连续。');position+=turn.char_count;text+=turn.char}const cap=game.capacity??500;if(text!==game.text||game.count!==Array.from(game.text).length||position-1!==game.count||game.count>cap)throw Error('原文、字数和提交记录不一致。');if(game.is_current&&(game.status==='archived'||(game.status==='open'&&game.count>=cap)))throw Error('当前故事状态无效。');characters+=game.count;}
 if(hasRooms&&connection.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='comments'").get()){
  if(connection.prepare('SELECT count(*) n FROM comments c JOIN comments p ON p.id=c.reply_to WHERE c.game_id<>p.game_id').get().n)throw Error('评论回复跨越故事。');
  for(const c of connection.prepare('SELECT body FROM comments').all())if(!c.body||Array.from(c.body).length>1000)throw Error('评论内容无效。');
 }
 return {stories:games.length,turns:turns.length,characters};
}
export function canonicalizeImport(sourceFile,destinationFile,sourceHash=digest(readFileSync(sourceFile))){
 if(existsSync(destinationFile))throw Error('导入目标必须是新文件。');
 const source=new DatabaseSync(sourceFile,{readOnly:true});let target;
 try{
  source.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;');
  if(source.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('导入文件损坏。');
  const games=source.prepare('SELECT rowid AS __rowid,* FROM games ORDER BY rowid').all(),turns=source.prepare('SELECT rowid AS __rowid,* FROM turns ORDER BY rowid').all();
  target=openDatabase(destinationFile);const db=target.connection,triggerSql=db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger'").all();
  db.exec('BEGIN IMMEDIATE');
  try{
   for(const trigger of triggerSql)db.exec('DROP TRIGGER "'+trigger.name.replaceAll('"','""')+'"');
   db.exec('DELETE FROM comment_likes; DELETE FROM comments; DELETE FROM turns; DELETE FROM games;');
   function insert(table,rows){const allowed=db.prepare('PRAGMA table_info('+table+')').all().map(c=>c.name);for(const row of rows){const keys=allowed.filter(k=>Object.hasOwn(row,k));if(Object.hasOwn(row,'__rowid'))keys.unshift('rowid');const values=keys.map(k=>k==='rowid'?row.__rowid:row[k]);db.prepare('INSERT INTO '+table+'('+keys.join(',')+') VALUES('+keys.map(()=>'?').join(',')+')').run(...values)}}
   const hasTable=name=>Boolean(source.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
   if(hasTable('rooms')){db.exec('DELETE FROM room_members; DELETE FROM rooms;');insert('rooms',source.prepare('SELECT * FROM rooms').all());insert('room_members',source.prepare('SELECT * FROM room_members').all());}
   if(hasTable('site_config')){db.exec('DELETE FROM site_config');insert('site_config',source.prepare('SELECT * FROM site_config').all());}
   insert('games',games);insert('turns',turns);
   if(hasTable('comments'))insert('comments',source.prepare('SELECT * FROM comments ORDER BY rowid').all());
   if(hasTable('comment_likes'))insert('comment_likes',source.prepare('SELECT * FROM comment_likes').all());
   if(source.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='relay_meta'").get()){const meta=source.prepare('SELECT revision FROM relay_meta WHERE id=1').get();if(meta)db.prepare('UPDATE relay_meta SET revision=? WHERE id=1').run(meta.revision)}
   if(hasTable('game_settings')){const settings=source.prepare('SELECT * FROM game_settings WHERE id=1').get();if(settings)db.prepare("UPDATE rooms SET max_chars=?,cooldown_seconds=?,version=? WHERE id='lobby'").run(settings.max_chars,settings.cooldown_seconds,settings.version)}
   db.prepare('INSERT INTO migration_state VALUES(1,?,?)').run(sourceHash,Date.now());
   for(const trigger of triggerSql)db.exec(trigger.sql);
   const report=validateRecords(db);if(report.stories!==games.length||report.turns!==turns.length)throw Error('导入记录数变化。');
   db.exec('COMMIT');db.exec('PRAGMA wal_checkpoint(TRUNCATE)');return {...report,sourceHash};
  }catch(e){db.exec('ROLLBACK');throw e}
 }finally{source.close();target?.close()}
}
