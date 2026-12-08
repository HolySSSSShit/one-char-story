export const settingFields=[
 ['siteName','站点名称','text','一字接龙',1,30],['announcement','大厅公告','text','',0,300],
 ['maintenance','暂停玩家写入（管理操作仍可用）','boolean',false],
 ['roomCreationEnabled','允许玩家创建房间','boolean',true],['publicRoomsEnabled','允许新建公开房间','boolean',true],['privateRoomsEnabled','允许新建私密房间','boolean',true],
 ['maxRoomsPerBrowser','每个浏览器最多创建房间数','number',10,1,100],['createCooldownSeconds','创建房间间隔（秒）','number',10,0,600],
 ['defaultTotalChars','新房间默认总字数','number',500,1,10000],['minTotalChars','房主可选总字数下限','number',20,1,10000],['maxTotalChars','房主可选总字数上限','number',2000,1,10000],
 ['defaultMaxChars','默认每次最多字数','number',10,1,100],['minMaxChars','每次最多字数的可选下限','number',1,1,100],['maxMaxChars','每次最多字数的可选上限','number',100,1,100],
 ['defaultCooldownSeconds','默认提交间隔（秒）','number',3,0,60],['maxCooldownSeconds','房主可选提交间隔上限（秒）','number',60,0,60],
 ['defaultAllowConsecutive','默认允许自己连续接','boolean',false],['defaultAutoNext','默认写满后自动下一篇','boolean',false],
 ['namingEnabled','允许为写满的文章题名','boolean',true],['titleMaxChars','题名最多字数','number',20,1,80],
 ['commentsEnabled','允许评论与点赞','boolean',true],['commentMaxChars','每条评论最多字数','number',200,10,1000],
 ['commentCooldownSeconds','评论发送间隔（秒）','number',5,0,60],['commentsPerStoryLimit','每篇评论数量上限（含收起）','number',1000,10,10000],
 ['shareChunkSize','分享片段字数','number',50,10,500],['extraBlockedWords','额外屏蔽词（每行一个）','text','',0,4000]
].map(([key,label,type,value,min,max])=>({key,label,type,value,min,max}));
export const defaults=Object.fromEntries(settingFields.map(f=>[f.key,f.value]));
export function readSite(env){const row=env.DB.prepare('SELECT * FROM site_config WHERE id=1').first();return {...defaults,...JSON.parse(row.body),version:row.version}}
export function publicSite(env){const {extraBlockedWords,...site}=readSite(env);return site}
export function validateSite(input){
 const value={};for(const f of settingFields){const v=input[f.key];if(f.type==='boolean'?typeof v!=='boolean':f.type==='number'?(!Number.isInteger(v)||v<f.min||v>f.max):(typeof v!=='string'||Array.from(v).length<f.min||Array.from(v).length>f.max||/[\p{Cc}\p{Cf}]/u.test(v.replaceAll('\n',''))))throw Object.assign(Error('配置不合法：'+f.label),{status:400});value[f.key]=v}
 for(const [low,def,high] of [['minTotalChars','defaultTotalChars','maxTotalChars'],['minMaxChars','defaultMaxChars','maxMaxChars']])if(value[low]>value[def]||value[def]>value[high])throw Object.assign(Error('默认值必须位于允许范围内。'),{status:400});
 if(value.defaultMaxChars>value.defaultTotalChars||value.defaultCooldownSeconds>value.maxCooldownSeconds)throw Object.assign(Error('每次字数不能超过默认总字数，默认间隔不能超过上限。'),{status:400});
 return value;
}
