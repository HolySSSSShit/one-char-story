import http from 'node:http';
import {readFileSync,writeFileSync,existsSync,unlinkSync,renameSync} from 'node:fs';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {SnapshotStore} from './persistence.js';
import {canonicalizeImport,digest,validateRecords} from './import-data.js';
import {fileURLToPath} from 'node:url';
import {resolve,dirname,join} from 'node:path';
import {WebSocketServer,WebSocket} from 'ws';
import {openDatabase} from './database.js';
import {loadConfig} from './config.js';
import {dispatchAction,playerSession,readSnapshot,forPlayer} from './game-service.js';
import {roomAccess,roomList,createRoom,joinRoom,updateRoom,siteSettings,isAdmin} from './rooms.js';
import {publicSite} from './site-settings.js';
import {commentAction} from './comments.js';

const security={
 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'same-origin',
 'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' wss: ws:; img-src 'self' data: blob:; base-uri 'none'; frame-ancestors 'self' https://modelscope.cn https://www.modelscope.cn; form-action 'self'"
};
const assetTypes={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.txt':'text/plain; charset=utf-8'};
const files={'/':'index.html','/index.html':'index.html','/room.html':'room.html','/lobby.js':'lobby.js','/branding.js':'branding.js','/comments.js':'comments.js','/god':'god.html','/god.html':'god.html','/god.js':'god.js','/app.js':'app.js','/style.css':'style.css','/share-image.js':'share-image.js','/qr-code.js':'qr-code.js','/qr-code-licenses.txt':'qr-code-licenses.txt'};
const routes={'/api/state':'/state','/api/turn':'/turn','/api/title':'/title','/api/god/new':'/new','/api/rooms/new':'/room-new','/api/god/append':'/append','/api/god/settings':'/settings'};
const roomRoutes={'/api/rooms':'list','/api/rooms/create':'create','/api/rooms/join':'join','/api/rooms/settings':'roomSettings','/api/god/overview':'overview','/api/god/site':'siteSettings','/api/god/history':'history'};
const commentRoutes={'/api/comments':'list','/api/comments/create':'create','/api/comments/like':'like','/api/god/comments/moderate':'moderate'};
function jsonResponse(body,status){return new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}})}
async function bodyOf(request,limit=4096,binary=false){
 if(Number(request.headers['content-length'])>limit){request.resume();throw Object.assign(Error('提交内容太长。'),{status:413})}
 const chunks=[];let length=0;
 for await(const chunk of request){length+=chunk.length;if(length>limit)throw Object.assign(Error('提交内容太长。'),{status:413});chunks.push(chunk)}
 const bytes=Buffer.concat(chunks);return binary?bytes:bytes.toString('utf8');
}
export function createGameServer(config){
 if(!config.sessionSecret||config.sessionSecret.length<32||!config.adminKey||config.adminKey.length<12||config.sessionSecret===config.adminKey)throw Error('请配置两个独立且足够长的密钥。');
 const origin=new URL(config.origin).origin;if(origin!==config.origin)throw Error('站点来源不正确。');
 const persistence=new SnapshotStore({directory:config.snapshotDir,runtimeFile:config.dbFile,fault:config.persistenceFault});persistence.recover();
 let db=openDatabase(config.dbFile);const env={DB:db,SESSION_SECRET:config.sessionSecret,ADMIN_KEY:config.adminKey};
 const activity=new Map();
 function statistics(){const now=Date.now(),connected=new Set(),onlineRooms=new Set();for(const ws of wss.clients)if(ws.readyState===WebSocket.OPEN){connected.add(ws.player);onlineRooms.add(ws.roomId)}const active=[...activity.values()].filter(t=>now-t<15*60*1000).length;return {rooms:db.prepare('SELECT count(*) total,sum(visibility=\'public\') public,sum(visibility=\'private\') private,sum(state=\'paused\') paused,sum(state=\'closed\') closed FROM rooms').first(),games:db.prepare("SELECT count(*) total,sum(status='closed') completed,sum(count) characters FROM games").first(),turns:db.prepare('SELECT count(*) total,(SELECT count(*) FROM (SELECT player FROM turns UNION SELECT player FROM comments)) players FROM turns').first(),comments:db.prepare('SELECT count(*) total,sum(hidden) hidden FROM comments').first(),commentLikes:db.prepare('SELECT count(*) total FROM comment_likes').first().total,activeRooms:active,onlineRooms:onlineRooms.size,onlineBrowsers:connected.size,activityWindowMinutes:15,activitySince:startedAt};}
 const startedAt=Date.now();
 const imported=()=>Boolean(db.prepare('SELECT source_hash FROM migration_state WHERE id=1').first());
 const needsImport=()=>Boolean(config.requireImport&&!imported());
 function admin(req){const value=req.headers['x-admin-key'];if(typeof value!=='string')return false;const a=Buffer.from(value),b=Buffer.from(config.adminKey);return a.length===b.length&&timingSafeEqual(a,b)}
 async function importData(bytes){
  const hash=digest(bytes),existing=db.prepare('SELECT source_hash FROM migration_state WHERE id=1').first();
  if(existing){if(existing.source_hash===hash){await persistence.save(db);return {imported:true,duplicate:true,...validateRecords(db.connection)}}throw Object.assign(Error('已导入过数据，拒绝覆盖现有库。'),{status:409})}
  const games=db.prepare('SELECT count(*) n FROM games').first().n,turns=db.prepare('SELECT count(*) n FROM turns').first().n,current=db.prepare('SELECT count FROM games WHERE is_current=1').first();
  if(games!==1||turns!==0||current?.count!==0||db.prepare('SELECT count(*) n FROM rooms').first().n!==1)throw Object.assign(Error('新站已有内容，拒绝覆盖。'),{status:409});
  if(bytes.subarray(0,16).toString('binary')!=='SQLite format 3\0')throw Object.assign(Error('请上传经过转换的 SQLite 迁移文件。'),{status:400});
  const id=randomUUID(),source=join(dirname(config.dbFile),'upload-'+id+'.sqlite'),target=join(dirname(config.dbFile),'import-'+id+'.sqlite');
  let report;try{writeFileSync(source,bytes,{flag:'wx',mode:0o600});report=canonicalizeImport(source,target,hash)}catch(e){e.status=400;throw e}finally{if(existsSync(source))unlinkSync(source)}
  db.connection.exec('PRAGMA wal_checkpoint(TRUNCATE)');db.close();
  const previous=join(dirname(config.dbFile),'before-import-empty-'+id+'.sqlite');renameSync(config.dbFile,previous);
  try{renameSync(target,config.dbFile);db=openDatabase(config.dbFile);env.DB=db}catch(e){if(existsSync(config.dbFile))renameSync(config.dbFile,join(dirname(config.dbFile),'failed-import-'+id+'.sqlite'));renameSync(previous,config.dbFile);db=openDatabase(config.dbFile);env.DB=db;throw e}
  await persistence.save(db,{force:true});await broadcast();return {imported:true,...report};
 }
 const assets=new Map(Object.entries(files).map(([route,file])=>[route,{body:readFileSync(new URL('../public/'+file,import.meta.url)),type:assetTypes[file.slice(file.lastIndexOf('.'))]}]));
 let tail=Promise.resolve(),closing=false;
 const enqueue=fn=>{const result=tail.then(fn);tail=result.catch(()=>{});return result};
 const wss=new WebSocketServer({noServer:true,maxPayload:1024,perMessageDeflate:false});
 async function broadcast(){const snapshots=new Map();for(const client of wss.clients){if(client.readyState!==WebSocket.OPEN)continue;try{roomAccess(env,client.roomId,client.player);if(client.bufferedAmount>256*1024){client.close(1013,'Slow connection');continue}if(!snapshots.has(client.roomId))snapshots.set(client.roomId,await readSnapshot(env,null,client.roomId));const snapshot=snapshots.get(client.roomId);if(snapshot)client.send(JSON.stringify({type:'state',...forPlayer(snapshot,client.player,env)}))}catch{client.close(1008,'Room access revoked')}}}
 async function send(response,res,cookie,head=false){const h={...security,...Object.fromEntries(response.headers)};if(cookie)h['Set-Cookie']=cookie;res.writeHead(response.status,h);res.end(head?undefined:Buffer.from(await response.arrayBuffer()))}
 const server=http.createServer(async(req,res)=>{
  try{
   if(closing){await send(jsonResponse({message:'服务正在重启，请稍后重试。'},503),res);return}
   if(!req.url?.startsWith('/')||req.url.startsWith('//')){await send(jsonResponse({message:'请求地址无效。'},400),res);return}
   const url=new URL(req.url,origin);
   if(url.pathname==='/healthz'&&req.method==='GET'){const ok=!persistence.lastError;await send(jsonResponse({ok,requiresImport:needsImport()},ok?200:503),res);return}
   if(url.pathname==='/api/site'&&req.method==='GET'){await enqueue(async()=>{await persistence.save(db);await send(jsonResponse(publicSite(env),200),res)});return}
   if(!url.pathname.startsWith('/api/')){
    if(!['GET','HEAD'].includes(req.method)){await send(jsonResponse({message:'请求方法不正确。'},405),res);return}
    const roomPage=/^\/(?:room|invite)\/[A-Za-z0-9_-]{1,80}$/.test(url.pathname);
    const asset=assets.get(roomPage?'/room.html':url.pathname);if(!asset){await send(jsonResponse({message:'页面不存在。'},404),res);return}
    res.writeHead(200,{...security,'Content-Type':asset.type,'Cache-Control':'no-cache'});res.end(req.method==='HEAD'?undefined:asset.body);return;
   }
   const action=routes[url.pathname],roomAction=roomRoutes[url.pathname],commentRoute=commentRoutes[url.pathname],isImport=url.pathname==='/api/god/import',isStorage=url.pathname==='/api/god/storage';
   if(!action&&!roomAction&&!commentRoute&&!isImport&&!isStorage){await send(jsonResponse({message:'接口不存在。'},404),res);return}
   if(req.method!==(action==='/state'||roomAction==='list'||commentRoute==='list'?'GET':'POST')){await send(jsonResponse({message:'请求方法不正确。'},405),res);return}
   if(req.method==='POST'){
    if(req.headers.origin!==origin){await send(jsonResponse({message:'请从游戏页面提交。'},403),res);req.resume();return}
    if(!req.headers['content-type']?.toLowerCase().startsWith(isImport?'application/octet-stream':'application/json')){await send(jsonResponse({message:'需要 JSON 格式。'},415),res);req.resume();return}
   }
   if(isImport||isStorage){
    if(!admin(req)){await send(jsonResponse({message:'控场密码不正确。'},401),res);req.resume();return}
    if(isImport){const bytes=await bodyOf(req,32*1024*1024,true);const result=await enqueue(()=>importData(bytes));await send(jsonResponse(result,200),res);return}
    await enqueue(()=>persistence.save(db));await send(jsonResponse({storage:persistence.status(),requiresImport:needsImport(),records:validateRecords(db.connection)},200),res);req.resume();return;
   }
   if(action==='/state'&&url.searchParams.get('game')?.length>80){await send(jsonResponse({message:'故事编号无效。'},400),res);return}
   const body=req.method==='POST'?await bodyOf(req,roomAction||commentRoute?16384:4096):undefined;
   const request=new Request(origin+(action||url.pathname)+url.search,{method:req.method,headers:req.headers,body});
   const session=await playerSession(request,env);
   const response=await enqueue(async()=>{
    await persistence.save(db);if(needsImport())return jsonResponse({message:'站点正在迁移，导入原有数据后才开放接龙。'},503);
    if(commentRoute){
     let b=Object.fromEntries(url.searchParams);if(body){try{b=JSON.parse(body);if(!b||typeof b!=='object'||Array.isArray(b))throw Error()}catch{throw Object.assign(Error('提交格式不正确。'),{status:400})}}
     const administrator=isAdmin(request,env),result=commentAction(env,session.id,commentRoute,b,administrator);
     await persistence.save(db);
     if(commentRoute!=='list')for(const client of wss.clients){if(client.roomId!==result.roomId||client.readyState!==WebSocket.OPEN)continue;try{roomAccess(env,client.roomId,client.player);if(client.bufferedAmount>256*1024)client.close(1013,'Slow connection');else client.send(JSON.stringify({type:'comments',gameId:result.gameId}))}catch{client.close(1008,'Room access revoked')}}
     if(!administrator)activity.set(result.roomId,Date.now());return jsonResponse(result,200);
    }
    if(roomAction){
     let b={};if(body){try{b=JSON.parse(body);if(!b||typeof b!=='object'||Array.isArray(b))throw Error()}catch{throw Object.assign(Error('提交格式不正确。'),{status:400})}}
     const administrator=isAdmin(request,env);let result;
     if(roomAction==='list')result=roomList(env,session.id);
     if(roomAction==='create')result=createRoom(env,session.id,b,administrator);
     if(roomAction==='join')result=joinRoom(env,session.id,b);
     if(roomAction==='roomSettings')result=updateRoom(env,session.id,b,administrator);
     if(roomAction==='overview'){if(!administrator)return jsonResponse({message:'控场密码不正确。'},401);result={...roomList(env,session.id,true),configuration:siteSettings(env,request),statistics:statistics()}}
     if(roomAction==='siteSettings')result=siteSettings(env,request,b);
     if(roomAction==='history'){if(!administrator)return jsonResponse({message:'控场密码不正确。'},401);roomAccess(env,b.roomId,session.id,true);const cursor=b.cursor??Number.MAX_SAFE_INTEGER;if(!Number.isSafeInteger(cursor)||cursor<1)return jsonResponse({message:'分页参数无效。'},400);const rows=db.prepare('SELECT rowid AS sequence,id,title,count,capacity,status FROM games WHERE room_id=? AND rowid<? ORDER BY rowid DESC LIMIT 101').bind(b.roomId,cursor).all().results;result={games:rows.slice(0,100),nextCursor:rows.length>100?rows[99].sequence:null};}
     await persistence.save(db);if(!['list','overview','history'].includes(roomAction))await broadcast();return jsonResponse(result,200);
    }
    const response=await dispatchAction(request,env,session.id,async()=>{await persistence.save(db);await broadcast()});
    if(response.ok&&!isAdmin(request,env)){let roomId=url.searchParams.get('room')||'lobby';if(body){try{roomId=JSON.parse(body).roomId||'lobby'}catch{}}activity.set(roomId,Date.now())}return response;
   });
   await send(response,res,session.cookie);
  }catch(e){console.error('request_error',e.message);if(!res.headersSent)await send(jsonResponse({message:e.status?e.message:'暂时没有连接上，请稍后重试。'},e.status||503),res);else res.end()}
 });
 server.requestTimeout=30000;server.headersTimeout=15000;
 function reject(socket,status,message){socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)}
 server.on('upgrade',(req,socket,head)=>{
  socket.on('error',()=>{});
  enqueue(async()=>{
   if(closing||!req.url?.startsWith('/')||req.url.startsWith('//'))return reject(socket,503,'Unavailable');
   const url=new URL(req.url,origin);if(url.pathname!=='/api/ws')return reject(socket,404,'Not Found');
   if(req.headers.origin!==origin)return reject(socket,403,'Forbidden');
   if(wss.clients.size>=1000)return reject(socket,429,'Too Many Connections');
   const session=await playerSession(new Request(origin+'/ws',{headers:req.headers}),env);
   await persistence.save(db);if(needsImport())return reject(socket,503,'Migration Pending');
   const roomId=url.searchParams.get('room')||'lobby';try{roomAccess(env,roomId,session.id)}catch{return reject(socket,403,'Forbidden')}
   const snapshot=await readSnapshot(env,null,roomId);
   req.sessionCookie=session.cookie;
   wss.handleUpgrade(req,socket,head,ws=>{
    ws.player=session.id;ws.roomId=roomId;ws.alive=true;activity.set(roomId,Date.now());
    ws.on('pong',()=>{ws.alive=true});
    ws.on('message',data=>{if(data.toString()==='ping'){ws.alive=true;activity.set(roomId,Date.now());ws.send('pong')}else ws.close(1008,'Only story updates')});
    ws.on('error',()=>{});
    if(snapshot)ws.send(JSON.stringify({type:'state',...forPlayer(snapshot,session.id,env)}));
   });
  }).catch(e=>{console.error('upgrade_error',e.message);if(!socket.destroyed)reject(socket,503,'Unavailable')});
 });
 wss.on('headers',(headers,req)=>{if(req.sessionCookie)headers.push('Set-Cookie: '+req.sessionCookie)});
 const heartbeat=setInterval(()=>{for(const ws of wss.clients){if(!ws.alive){ws.terminate();continue}ws.alive=false;ws.ping()}},30000);heartbeat.unref();
 return {server,get db(){return db},persistence,async listen(){await persistence.save(db,{force:true});await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(config.port??3000,config.host||'0.0.0.0',resolve)});return server.address()},async close(){closing=true;clearInterval(heartbeat);for(const ws of wss.clients)ws.terminate();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));wss.close();await tail;db.close()}};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const config=loadConfig(),app=createGameServer(config);await app.listen();console.log(`一字接龙已启动：${config.origin}`);console.log('控场入口：/god；数据保存在配置的 SQLite 文件。');let stopped=false;const stop=()=>{if(stopped)return;stopped=true;app.close().then(()=>process.exit(0),()=>process.exit(1))};process.on('SIGINT',stop);process.on('SIGTERM',stop)}
 catch(e){console.error('启动失败：'+e.message);process.exit(1)}
}
