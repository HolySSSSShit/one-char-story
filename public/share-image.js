// Purely local export: no screenshots, remote images, or upload service required.
globalThis.renderShareImage=async function({title,text,from,to,url,maxChars=10,totalChars=500,siteName='一字接龙'}){
 if(document.fonts?.ready)await document.fonts.ready;
 const gameUrl=new URL(url).origin+new URL(url).pathname;
 const qr=createShareQr(gameUrl);
 const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1200;
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('浏览器不支持图片导出，请使用文字复制。');
 const font='"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';
 function lines(value,width){const out=[];let line='';for(const char of value){if(line&&ctx.measureText(line+char).width>width){out.push(line);line=char}else line+=char}if(line)out.push(line);return out}
 function round(x,y,w,h,r,color){ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();ctx.fillStyle=color;ctx.fill()}
 ctx.font='600 36px '+font;const titleLines=lines(title,840);
 ctx.font='48px '+font;const textLines=lines(text,840);
 const bodyTop=350+titleLines.length*51,paperBottom=Math.max(820,bodyTop+textLines.length*82+72);
 canvas.height=paperBottom+340;
 ctx.fillStyle='#1c1d25';ctx.fillRect(0,0,canvas.width,canvas.height);
 ctx.fillStyle='#f4f5ee';ctx.font='800 48px '+font;ctx.fillText(siteName,70,99,660);
 ctx.fillStyle='#aeb3bc';ctx.font='25px '+font;ctx.fillText(totalChars+'字限字作文 · 每人每次1～'+maxChars+'字',72,147);
 ctx.save();ctx.translate(890,95);ctx.rotate(0.09);round(-105,-43,210,65,7,'#e8ff8e');ctx.fillStyle='#292c26';ctx.font='600 31px '+font;ctx.textAlign='center';ctx.fillText('歪一下？',0,0);ctx.restore();
 round(61,204,966,paperBottom-195,24,'#a58ec13b');round(54,196,966,paperBottom-196,22,'#f4f5ee');
 round(108,240,245,48,8,'#e4eacb');ctx.fillStyle='#586342';ctx.font='24px '+font;ctx.fillText('第 '+from+'～'+to+' 字',125,273);
 ctx.fillStyle='#252f2a';ctx.font='600 36px '+font;titleLines.forEach((line,i)=>ctx.fillText(line,112,335+i*51));
 ctx.strokeStyle='#d4d9cf';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(112,bodyTop-20);ctx.lineTo(952,bodyTop-20);ctx.stroke();
 ctx.font='48px '+font;ctx.fillStyle='#27312a';textLines.forEach((line,i)=>ctx.fillText(line,112,bodyTop+65+i*82));
 ctx.fillStyle='#7f887c';ctx.font='23px '+font;ctx.fillText((to-from+1)+'字片段 / 集体创作现场',112,paperBottom-34);
 ctx.fillStyle='#e8ff8e';ctx.font='600 31px '+font;ctx.fillText('这一段，已经开始不对劲了。',72,paperBottom+79);
 ctx.fillStyle='#a9afba';ctx.font='24px '+font;ctx.fillText('接下来怎么写？轮到你了。',72,paperBottom+128);
 ctx.font='22px '+font;const urlLines=lines(new URL(url).origin.replace(/^https?:\/\//,''),630);urlLines.slice(0,2).forEach((line,i)=>ctx.fillText(line,72,paperBottom+187+i*30));
 // Integer-sized modules and a four-module quiet zone keep compressed images scannable.
 const moduleSize=Math.floor(240/(qr.size+8)),side=(qr.size+8)*moduleSize,x=1008-side,y=paperBottom+42;
 ctx.fillStyle='#ffffff';ctx.fillRect(x,y,side,side);ctx.fillStyle='#000000';
 for(let row=0;row<qr.size;row++)for(let col=0;col<qr.size;col++)if(qr.isDark(row,col))ctx.fillRect(x+(col+4)*moduleSize,y+(row+4)*moduleSize,moduleSize,moduleSize);
 ctx.fillStyle='#dfe5d3';ctx.font='22px '+font;ctx.textAlign='center';ctx.fillText('扫码进来，接着写',x+side/2,y+side+36);ctx.textAlign='left';
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('图片生成失败，请使用文字复制。')),'image/png'));
};
