import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {createHash} from 'node:crypto';

export function openDatabase(filename){
 if(filename!==':memory:')mkdirSync(dirname(filename),{recursive:true});
 const connection=new DatabaseSync(filename);
 try{
  connection.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
  connection.exec('CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY,checksum TEXT NOT NULL,applied_at INTEGER NOT NULL)');
  const dir=new URL('../migrations/',import.meta.url);
  for(const name of readdirSync(dir).filter(x=>x.endsWith('.sql')).sort()){
   const sql=readFileSync(new URL(name,dir),'utf8'),hash=createHash('sha256').update(sql).digest('hex');
   const applied=connection.prepare('SELECT checksum FROM schema_migrations WHERE name=?').get(name);
   if(applied){if(applied.checksum!==hash)throw Error(`已执行的迁移 ${name} 被修改，请恢复文件。`);continue}
   connection.exec('BEGIN IMMEDIATE');
   try{connection.exec(sql);connection.prepare('INSERT INTO schema_migrations VALUES(?,?,?)').run(name,hash,Date.now());connection.exec('COMMIT')}
   catch(e){connection.exec('ROLLBACK');throw e}
  }
 }catch(e){connection.close();throw e}
 return {
  connection,
  prepare(sql){let values=[];const statement={bind(...v){values=v;return statement},first(){return connection.prepare(sql).get(...values)||null},all(){return {results:connection.prepare(sql).all(...values)}},run(){const r=connection.prepare(sql).run(...values);return {meta:{changes:Number(r.changes)}}}};return statement},
  batch(statements){connection.exec('BEGIN IMMEDIATE');try{const results=statements.map(s=>s.run());connection.exec('COMMIT');return results}catch(e){connection.exec('ROLLBACK');throw e}},
  close(){connection.close()}
 };
}
