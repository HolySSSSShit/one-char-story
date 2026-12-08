import {test} from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';
function harness(admin=false){
 const nodes={},calls=[],tags=[];function el(tag='div'){tags.push(tag);const node={tagName:tag,value:'',textContent:'',disabled:false,hidden:false,readOnly:false,children:[],events:{},append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items},addEventListener(name,fn){this.events[name]=fn},setAttribute(name,value){this[name]=value},focus(){}};Object.defineProperty(node,'innerHTML',{set(){throw Error('Comment content must not be inserted as HTML')}});return node}const get=id=>nodes[id]??=el();
 let comments=[{id:'first-comment',author:'脑洞客·ABC123',body:'<img src=x onerror=alert(1)>',createdAt:1000,likes:0,liked:false,hidden:false,mine:false,replyTo:null}];
 const state={game:{id:'sealed-story',status:'archived'},room:{state:'open'},site:{commentsEnabled:true,commentMaxChars:200,commentsPerStoryLimit:1000},...(admin?{adminKey:()=> 'test-admin-key'}:{})};
 const context={console,Date,URL,crypto,document:{getElementById:get,createElement:el},fetch:async(path,options={})=>{calls.push({path,options});if(path.startsWith('/api/comments?'))return Response.json({gameId:state.game.id,total:comments.length,pageSize:30,maxChars:200,canComment:true,canReact:true,selfName:'脑洞客·DEF456',comments});
 if(path==='/api/comments/create'){const b=JSON.parse(options.body);comments.push({id:'new-comment',author:'脑洞客·DEF456',body:b.body,createdAt:2000,likes:0,liked:false,hidden:false,mine:true,replyTo:{id:b.replyTo,author:comments[0].author}});return Response.json({created:true})}
 if(path==='/api/comments/like'){const b=JSON.parse(options.body);comments[0].liked=b.liked;comments[0].likes=+b.liked;return Response.json({saved:true})}
 if(path==='/api/god/comments/moderate'){comments[0].hidden=JSON.parse(options.body).hidden;return Response.json({saved:true})}
 throw Error('Unexpected path '+path)}};
 vm.createContext(context);vm.runInContext(readFileSync(new URL('../public/comments.js',import.meta.url),'utf8'),context);const tick=()=>new Promise(r=>setImmediate(r));return {context,get,calls,tags,state,tick};
}
test('comment UI safely renders text, replies, likes and live disabled state',async()=>{
 const {context,get,calls,tags,state,tick}=harness();context.showStoryComments(state);await tick();assert.equal(get('comments-panel').hidden,false);const card=get('comment-list').children[0];assert.equal(card.children[1].textContent,'<img src=x onerror=alert(1)>');assert(!tags.includes('img'));
 card.children.at(-1).children[1].events.click();assert.equal(get('comment-reply').hidden,false);assert(get('comment-reply-label').textContent.includes('ABC123'));get('comment-input').value='那主角还能找回工资吗？';get('comment-input').events.input();await get('comment-form').events.submit({preventDefault(){}});const submitted=JSON.parse(calls.find(c=>c.path==='/api/comments/create').options.body);assert.equal(submitted.replyTo,'first-comment');assert.equal(get('comment-input').value,'');assert.equal(get('comment-list').children.length,2);assert.equal(get('comment-list').children[0].children.at(-1).children[1].disabled,false,'reply controls must unlock after sending');
 await get('comment-list').children[0].children.at(-1).children[0].events.click();assert(get('comment-list').children[0].children.at(-1).children[0].textContent.includes('已绷不住'));
 context.showStoryComments({...state,site:{...state.site,commentsEnabled:false}});assert.equal(get('comment-submit').disabled,true);assert(get('comment-reason').textContent.includes('关闭'));assert(get('comment-list').children[0].children.at(-1).children[0].disabled);
 context.showStoryComments({...state,game:{id:'new-open-story',status:'open'}});assert.equal(get('comments-panel').hidden,true);
});
test('God comment UI provides reversible moderation with admin header',async()=>{
 const {context,get,calls,state,tick}=harness(true);context.showStoryComments(state);await tick();assert.equal(get('comment-form').hidden,true);assert.equal(get('comments-heading').textContent,'评论审计');const button=get('comment-list').children[0].children.at(-1).children[0];assert.equal(button.textContent,'收起评论');await button.events.click();const request=calls.find(c=>c.path==='/api/god/comments/moderate');assert.equal(request.options.headers['X-Admin-Key'],'test-admin-key');assert.equal(JSON.parse(request.options.body).hidden,true);assert.equal(get('comment-list').children[0].children.at(-1).children[0].textContent,'恢复评论');
});

test('an unconfirmed comment can still be confirmed after comments are disabled',async()=>{
 const {context,get,state,tick}=harness();context.showStoryComments(state);await tick();
 const originalFetch=context.fetch;let first=true;
 context.fetch=async(path,options={})=>{
  if(path==='/api/comments/create'){if(first){first=false;await originalFetch(path,options);return Response.json({message:'暂时保存失败'}, {status:503})}return Response.json({created:true,duplicate:true})}
  return originalFetch(path,options);
 };
 get('comment-input').value='这条需要确认。';await get('comment-form').events.submit({preventDefault(){}});assert.equal(get('comment-submit').textContent,'确认上次评论');
 context.showStoryComments({...state,site:{...state.site,commentsEnabled:false}});assert.equal(get('comment-submit').disabled,false);
 await get('comment-form').events.submit({preventDefault(){}});assert.equal(get('comment-input').value,'');assert.equal(get('comment-submit').textContent,'发条吐槽');
});
