import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import {randomBytes} from 'node:crypto';
import {WebSocket} from 'ws';
import {createGameServer} from '../src/server.js';
const settings=dir=>({origin:'http://comments.test',host:'127.0.0.1',port:0,dbFile:join(dir,'runtime/game.sqlite'),snapshotDir:join(dir,'persist'),adminKey:randomBytes(24).toString('hex'),sessionSecret:randomBytes(32).toString('hex')});
function clean(dir){const p=resolve(dir);if(dirname(p)!==resolve(tmpdir())||!basename(p).startsWith('relay-comments-test-'))throw Error('Unsafe cleanup');rmSync(p,{recursive:true,force:true})}
function browser(base,cfg,cookie=''){return {get cookie(){return cookie},async api(path='/api/state',body,admin=false,binary=false){const headers={Cookie:cookie};if(body!==undefined){headers.Origin=cfg.origin;headers['Content-Type']=binary?'application/octet-stream':'application/json'}if(admin)headers['X-Admin-Key']=cfg.adminKey;const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:binary?body:JSON.stringify(body)});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return {status:r.status,body:await r.json()}}}}
const post=(id,body,replyTo=null)=>({gameId:id,body,replyTo,requestId:crypto.randomUUID()});
async function configure(c,changes){const overview=(await c.api('/api/god/overview',{},true)).body;return c.api('/api/god/site',{version:overview.configuration.site.version,values:{...overview.configuration.site,...changes},requestId:crypto.randomUUID()},true)}
async function seal(c,roomId='lobby'){const state=(await c.api('/api/state?room='+roomId,undefined,true)).body;const r=await c.api('/api/god/new',{roomId,expectedId:state.game.id,expectedCount:state.game.count,requestId:crypto.randomUUID()},true);assert.equal(r.status,200);return state.game.id}
async function socket(base,cfg,cookie,room){const messages=[],ws=new WebSocket(base.replace('http','ws')+'/api/ws?room='+room,{headers:{Origin:cfg.origin,Cookie:cookie}});ws.on('message',raw=>{if(raw.toString()!=='pong')messages.push(JSON.parse(raw.toString()))});await new Promise((ok,no)=>{ws.once('open',ok);ws.once('error',no)});return {ws,messages}}
async function waitFor(fn){const end=Date.now()+3000;while(!fn()){if(Date.now()>end)throw Error('Timed out');await new Promise(r=>setTimeout(r,10))}}

test('sealed-story comments, replies, stable anonymous names, likes, moderation and live configuration',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'relay-comments-test-')),cfg=settings(dir);let app;
 try{app=createGameServer(cfg);const addr=await app.listen(),base='http://127.0.0.1:'+addr.port,A=browser(base,cfg),B=browser(base,cfg),C=browser(base,cfg);const open=(await A.api()).body;await B.api();await C.api();
  assert.equal((await A.api('/api/comments/create',post(open.game.id,'尚未封笔'))).status,409);
  assert.equal((await A.api('/api/god/append',{gameId:open.game.id,version:0,char:'公司工资掉落了。',requestId:crypto.randomUUID()},true)).status,200);
  const id=await seal(A),payload=post(id,'找了一路孜然，笑死 😂\n剧情不错。'),first=await A.api('/api/comments/create',payload);assert.equal(first.status,200,JSON.stringify(first.body));assert.equal((await A.api('/api/comments/create',payload)).body.duplicate,true);
  assert.equal((await A.api('/api/comments/create',post(id,'发太快了'))).status,429);
  assert.equal((await configure(A,{commentCooldownSeconds:0,commentMaxChars:80})).status,200);
  assert.equal((await configure(A,{extraBlockedWords:'你妈死了'})).status,200);
  assert.equal((await B.api('/api/comments/create',post(id,'你妈死了'))).status,400);assert.equal((await B.api('/api/comments/create',post(id,'你妈\n死了'))).status,400);
  assert.equal((await B.api('/api/comments/create',post(id,'字'.repeat(81)))).status,400);
  const reply=await B.api('/api/comments/create',post(id,'<img src=x onerror=alert(1)>',first.body.id));assert.equal(reply.status,200);
  let list=(await C.api('/api/comments?gameId='+id)).body;const original=list.comments.find(c=>c.id===first.body.id),response=list.comments.find(c=>c.id===reply.body.id);assert.match(original.author,/^脑洞客·[0-9A-F]{6}$/);assert.equal(response.replyTo.author,original.author);assert.equal(response.body,'<img src=x onerror=alert(1)>');assert(!Object.hasOwn(original,'player'));assert.equal(original.mine,false);assert.equal((await A.api('/api/comments?gameId='+id)).body.comments.find(c=>c.id===first.body.id).mine,true);
  for(const player of [A,A,B])assert.equal((await player.api('/api/comments/like',{commentId:first.body.id,liked:true})).status,200);
  list=(await C.api('/api/comments?gameId='+id+'&sort=hot')).body;assert.equal(list.comments[0].id,first.body.id);assert.equal(list.comments[0].likes,2);assert.equal((await A.api('/api/comments/like',{commentId:first.body.id,liked:false})).status,200);assert.equal((await A.api('/api/comments/like',{commentId:first.body.id,liked:false})).status,200);
  assert.equal((await C.api('/api/god/comments/moderate',{commentId:first.body.id,hidden:true})).status,401);assert.equal((await A.api('/api/god/comments/moderate',{commentId:first.body.id,hidden:true},true)).status,200);
  const hidden=(await C.api('/api/comments?gameId='+id)).body;assert(!JSON.stringify(hidden).includes(payload.body));assert.equal(hidden.comments.find(c=>c.id===first.body.id).author,'');assert.equal(hidden.comments.find(c=>c.id===reply.body.id).replyTo.author,'已收起的评论');assert.equal((await C.api('/api/comments/like',{commentId:first.body.id,liked:true})).status,409);assert.equal((await C.api('/api/comments/create',post(id,'回复隐藏',first.body.id))).status,409);assert.equal((await A.api('/api/comments?gameId='+id,undefined,true)).body.comments.find(c=>c.id===first.body.id).body,payload.body);
  assert.equal((await A.api('/api/god/comments/moderate',{commentId:first.body.id,hidden:false},true)).status,200);
  const other=await seal(A);assert.equal((await B.api('/api/comments/create',post(other,'跨篇回复',first.body.id))).status,404);
  for(let i=0;i<35;i++)app.db.prepare('INSERT INTO comments(id,request_id,game_id,player,body,created_at) VALUES(?,?,?,?,?,?)').bind('fixture-'+i,'request-'+i,other,'fixture-author','评论'+i,Date.now()+i).run();
  const page1=await C.api('/api/comments?gameId='+other+'&sort=latest'),page2=await C.api('/api/comments?gameId='+other+'&sort=latest&offset=30');assert.equal(page1.body.comments.length,30);assert.equal(page2.body.comments.length,5);assert(!page2.body.comments.some(c=>page1.body.comments.some(p=>p.id===c.id)));assert.equal((await C.api('/api/comments?gameId='+other+'&offset=-1')).status,400);
  assert.equal((await configure(A,{commentsEnabled:false})).status,200);assert.equal((await B.api('/api/comments/create',post(id,'关了也写'))).status,403);assert.equal((await B.api('/api/comments?gameId='+id)).body.canReact,false);assert.equal((await A.api('/api/god/comments/moderate',{commentId:reply.body.id,hidden:true},true)).status,200);
  assert.equal(app.db.prepare('SELECT text FROM games WHERE id=?').bind(id).first().text,'公司工资掉落了。');const overview=(await A.api('/api/god/overview',{},true)).body;assert.equal(overview.statistics.comments.total,37);assert.equal(overview.statistics.comments.hidden,1);assert.equal(overview.statistics.commentLikes,1);
 }finally{await app?.close();clean(dir)}
});

test('private comments remain private in list, replies, likes, notifications, restart and import',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'relay-comments-test-')),cfg=settings(dir);let app,target,privateSocket,publicSocket;
 try{app=createGameServer(cfg);const addr=await app.listen(),base='http://127.0.0.1:'+addr.port,A=browser(base,cfg),B=browser(base,cfg),C=browser(base,cfg);await A.api();await B.api();await C.api();await configure(A,{commentCooldownSeconds:0});
  const made=await A.api('/api/rooms/create',{requestId:crypto.randomUUID(),title:'私密脑洞',topic:'保密剧情',visibility:'private',opening:'密室故事。',totalChars:20,maxChars:5,cooldownSeconds:0,allowConsecutive:false,autoNext:false});assert.equal(made.status,200);const room=made.body.room,id=await seal(A,room.id);
  assert.equal((await C.api('/api/comments?gameId='+id)).status,403);assert.equal((await C.api('/api/comments/create',post(id,'偷看'))).status,403);assert.equal((await C.api('/api/comments?gameId='+id,undefined,true)).status,200);
  await B.api('/api/rooms/join',{token:room.invitePath.split('/').pop()});privateSocket=await socket(base,cfg,B.cookie,room.id);publicSocket=await socket(base,cfg,C.cookie,'lobby');
  const created=await A.api('/api/comments/create',post(id,'私密房间的评论。'));assert.equal(created.status,200);await waitFor(()=>privateSocket.messages.some(m=>m.type==='comments'&&m.gameId===id));assert(!publicSocket.messages.some(m=>JSON.stringify(m).includes(id)));assert.equal((await C.api('/api/comments/like',{commentId:created.body.id,liked:true})).status,403);await B.api('/api/comments/like',{commentId:created.body.id,liked:true});
  const before=(await B.api('/api/comments?gameId='+id)).body,cookie=B.cookie;privateSocket.ws.terminate();publicSocket.ws.terminate();await app.close();app=null;app=createGameServer({...cfg,dbFile:join(dir,'rebuilt/game.sqlite')});const newAddr=await app.listen(),base2='http://127.0.0.1:'+newAddr.port,restored=browser(base2,cfg,cookie);const after=(await restored.api('/api/comments?gameId='+id)).body;assert.deepEqual(after.comments,before.comments);assert.equal(after.selfName,before.selfName);
  app.db.connection.exec('PRAGMA wal_checkpoint(TRUNCATE)');const bytes=readFileSync(join(dir,'rebuilt/game.sqlite')),targetConfig={...cfg,dbFile:join(dir,'import/game.sqlite'),snapshotDir:join(dir,'import-persist'),requireImport:true};target=createGameServer(targetConfig);const targetAddr=await target.listen(),importer=browser('http://127.0.0.1:'+targetAddr.port,targetConfig,cookie);const imported=await importer.api('/api/god/import',bytes,true,true);assert.equal(imported.status,200,JSON.stringify(imported.body));assert.deepEqual((await importer.api('/api/comments?gameId='+id)).body.comments,before.comments);
 }finally{privateSocket?.ws.terminate();publicSocket?.ws.terminate();await target?.close();await app?.close();clean(dir)}
});

test('unconfirmed comment is not broadcast and retry stores a single comment',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'relay-comments-test-'));let fail=false,app,connection;const cfg={...settings(dir),persistenceFault:stage=>{if(fail&&stage==='before-snapshot')throw Error('simulated snapshot failure')}};
 try{app=createGameServer(cfg);const addr=await app.listen(),base='http://127.0.0.1:'+addr.port,A=browser(base,cfg);await A.api();const id=await seal(A);connection=await socket(base,cfg,A.cookie,'lobby');const p=post(id,'评论也不能丢。');fail=true;assert.equal((await A.api('/api/comments/create',p)).status,503);assert(!connection.messages.some(m=>m.type==='comments'));fail=false;await configure(A,{commentsEnabled:false});const retry=await A.api('/api/comments/create',p);assert.equal(retry.status,200);assert.equal(retry.body.duplicate,true);assert.equal(app.db.prepare('SELECT count(*) n FROM comments').first().n,1);await waitFor(()=>connection.messages.some(m=>m.type==='comments'&&m.gameId===id));
 }finally{connection?.ws.terminate();await app?.close();clean(dir)}
});
