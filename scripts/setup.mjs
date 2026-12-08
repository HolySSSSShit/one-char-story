import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';import {randomBytes} from 'node:crypto';
mkdirSync('secrets',{recursive:true,mode:0o700});for(const file of ['session_secret','admin_key'])if(!existsSync('secrets/'+file))writeFileSync('secrets/'+file,randomBytes(36).toString('base64url')+'\n',{flag:'wx',mode:0o600});
if(!existsSync('.env'))writeFileSync('.env',readFileSync(new URL('../.env.example',import.meta.url)),{flag:'wx',mode:0o600});console.log('已准备本地测试配置，已有密钥不会覆盖。真实部署请在魔搭 Secrets 中设置密钥。');
