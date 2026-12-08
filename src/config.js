import {existsSync,readFileSync} from 'node:fs';import {resolve} from 'node:path';
export function loadConfig(){
 if(existsSync('.env'))process.loadEnvFile('.env');
 const secret=key=>{if(process.env[key])return process.env[key];if(process.env[key+'_FILE'])return readFileSync(resolve(process.env[key+'_FILE']),'utf8').trim();throw Error('缺少 '+key+'，请在魔搭环境变量的 Secret 中设置。')};
 const origin=process.env.PUBLIC_ORIGIN||(process.env.STUDIO_HOST?'https://'+process.env.STUDIO_HOST:null);if(!origin)throw Error('请设置 PUBLIC_ORIGIN 为应用独立访问地址。');const url=new URL(origin);if(!['http:','https:'].includes(url.protocol)||url.origin!==origin||url.username||url.password)throw Error('PUBLIC_ORIGIN 必须是不带路径和末尾斜杠的站点地址。');
 const port=Number(process.env.PORT||7860);if(!Number.isInteger(port)||port<1||port>65535)throw Error('端口配置无效。');
 const adminKey=secret('ADMIN_KEY'),sessionSecret=secret('SESSION_SECRET');if(adminKey.length<12||sessionSecret.length<32||adminKey===sessionSecret)throw Error('请分别设置管理员密码（至少12字）与会话密钥（至少32字）。');
 const dbFile=resolve(process.env.DB_PATH||'/tmp/one-char-game/game.sqlite'),snapshotDir=resolve(process.env.SNAPSHOT_DIR||'/mnt/workspace/one-char-game');if(dbFile.startsWith(snapshotDir+'/')||dbFile===snapshotDir)throw Error('运行库不能放在持久化快照目录中。');
 return {origin,port,host:'0.0.0.0',dbFile,snapshotDir,adminKey,sessionSecret,requireImport:process.env.REQUIRE_IMPORT!=='false'};
}
