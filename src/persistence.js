import {existsSync,mkdirSync,readdirSync,readFileSync,writeFileSync,openSync,fsyncSync,closeSync,unlinkSync,copyFileSync,renameSync} from 'node:fs';
import {resolve,dirname,join,relative,isAbsolute,sep} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const sha=buffer=>createHash('sha256').update(buffer).digest('hex');
const commitPattern=/^commit-(\d{12})-([a-f0-9-]{36})\.json$/;
const snapshotPattern=/^snapshot-\d{12}-[a-f0-9-]{36}\.sqlite$/;
function durableWrite(file,bytes){const fd=openSync(file,'wx',0o600);try{writeFileSync(fd,bytes);fsyncSync(fd)}finally{closeSync(fd)}}
function checkDatabase(file){const db=new DatabaseSync(file,{readOnly:true});try{if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('SQLite integrity check failed');if(db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Foreign key check failed');if(!db.prepare('SELECT revision FROM relay_meta WHERE id=1').get())throw Error('Game metadata missing')}finally{db.close()}}

export class SnapshotStore{
 constructor({directory,runtimeFile,keep=3,fault}={}){this.directory=resolve(directory);this.runtimeFile=resolve(runtimeFile);const rel=relative(this.directory,this.runtimeFile);if(!rel||(!isAbsolute(rel)&&rel.split(sep)[0]!=='..'))throw Error('运行库不能放在快照目录中。');this.keep=keep;this.fault=fault;this.sequence=0;this.savedRevision=null;this.warning=null;this.lastError=null;mkdirSync(this.directory,{recursive:true});mkdirSync(dirname(this.runtimeFile),{recursive:true});}
 commits(){return readdirSync(this.directory).filter(x=>commitPattern.test(x)).sort().reverse()}
 validate(name){const raw=readFileSync(join(this.directory,name),'utf8');if(raw.length>2048)throw Error('Invalid commit');const m=JSON.parse(raw);if(m.format!==1||!snapshotPattern.test(m.file)||!Number.isSafeInteger(m.sequence)||m.sequence!==Number(commitPattern.exec(name)[1])||!Number.isSafeInteger(m.revision))throw Error('Invalid commit metadata');const file=join(this.directory,m.file),bytes=readFileSync(file);if(bytes.length!==m.bytes||sha(bytes)!==m.sha256)throw Error('Snapshot checksum mismatch');checkDatabase(file);return {...m,name,path:file}}
 recover(){
  const names=this.commits();this.sequence=names.reduce((n,x)=>Math.max(n,Number(commitPattern.exec(x)[1])),0);
  if(!names.length)return false;
  const errors=[];let selected=null;
  for(const name of names){try{selected=this.validate(name);break}catch(e){errors.push(name+': '+e.message)}}
  if(!selected)throw Error('已有持久化记录，但所有快照均无效；拒绝创建空数据库。请使用独立备份恢复。');
  if(errors.length)this.warning='最新快照异常，已恢复最近有效快照。请检查备份；被跳过的文件保留原样。';
  const temp=join(dirname(this.runtimeFile),'restore-'+randomUUID()+'.sqlite');copyFileSync(selected.path,temp);
  for(const suffix of ['-wal','-shm'])if(existsSync(this.runtimeFile+suffix))unlinkSync(this.runtimeFile+suffix);
  renameSync(temp,this.runtimeFile);this.savedRevision=selected.revision;return true;
 }
 async save(db,{force=false}={}){
  const revision=db.prepare('SELECT revision FROM relay_meta WHERE id=1').first().revision;
  if(!force&&revision===this.savedRevision&&!this.lastError)return;
  const sequence=this.sequence+1,id=randomUUID(),tag=String(sequence).padStart(12,'0'),file='snapshot-'+tag+'-'+id+'.sqlite',manifest='commit-'+tag+'-'+id+'.json';
  const local=join(dirname(this.runtimeFile),'checkpoint-'+id+'.sqlite');
  try{
   db.connection.prepare('VACUUM INTO ?').run(local);checkDatabase(local);const bytes=readFileSync(local),hash=sha(bytes);
   this.fault?.('before-snapshot');durableWrite(join(this.directory,file),bytes);if(sha(readFileSync(join(this.directory,file)))!==hash)throw Error('Persistent snapshot readback failed');this.fault?.('after-snapshot');
   const metadata={format:1,sequence,revision,file,bytes:bytes.length,sha256:hash,createdAt:Date.now()};durableWrite(join(this.directory,manifest),JSON.stringify(metadata));this.validate(manifest);this.fault?.('after-commit');
   this.sequence=sequence;this.savedRevision=revision;this.lastError=null;this.prune();
  }catch(e){this.lastError=e.message;throw Error('持久化未确认，尚未向玩家确认成功。请重试原提交。')}
  finally{if(existsSync(local))unlinkSync(local)}
 }
 prune(){let valid=0;for(const name of this.commits()){let m;try{m=this.validate(name)}catch{continue}if(++valid<=this.keep)continue;try{unlinkSync(join(this.directory,name));unlinkSync(join(this.directory,m.file))}catch{ /* Retaining an extra backup is safe. */ }}}
 status(){return {sequence:this.sequence,savedRevision:this.savedRevision,warning:this.warning,lastError:this.lastError,retainedCommits:this.commits().length}}
}
