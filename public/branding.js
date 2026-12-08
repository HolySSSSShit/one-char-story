// One site-name renderer for the lobby, rooms and management page.
let brandVersion=-1;
globalThis.applySiteBrand=site=>{
 if(!site||typeof site.siteName!=='string'||!site.siteName)return;
 const version=Number.isInteger(site.version)?site.version:0;if(version<brandVersion)return;brandVersion=version;
 const characters=Array.from(site.siteName);
 for(const brand of document.querySelectorAll('.brand')){
  const parts=[document.createTextNode(characters[0])];
  if(characters.length>1){const accent=document.createElement('span');accent.textContent=characters[1];parts.push(accent,document.createTextNode(characters.slice(2).join('')))}
  brand.replaceChildren(...parts);brand.setAttribute('aria-label',site.siteName);
 }
 const path=new URL(location.href).pathname;
 if(path==='/god'||path==='/god.html')document.title=site.siteName+' · 控场';
 else if(path==='/'||path==='/index.html')document.title=site.siteName+' · 房间大厅';
};
// Public configuration is enough to display the brand before admin authentication.
fetch('/api/site',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(site=>globalThis.applySiteBrand(site)).catch(()=>{});
