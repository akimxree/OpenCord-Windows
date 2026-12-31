import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const url=(process.env.OPENCORD_URL||'http://127.0.0.1:1420/')+'?platform=desktop';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
const output=process.env.OPENCORD_054_SCREENSHOTS; if(output)await mkdir(output,{recursive:true});
function mockTauri({locale,officialOrigin=false}) {
  localStorage.setItem('opencord.locale',locale);
  const self={id:'self-052',username:'tester',displayName:'Тестовый аккаунт',status:'online'};
  const peer={id:'peer-052',username:'renelwerfer',displayName:'Anna',status:'offline',lastSeenAt:'2025-09-30T10:00:00Z'};
  const other={id:'other-052',username:'akimxree',displayName:'Boris',status:'online'};
  const ordinary={id:'ordinary',username:'regular',displayName:'Very Long Ordinary Name Without Official Tag',status:'dnd'};
  const now='2026-01-02T10:00:00Z';
  const msg={id:'m-new',senderId:peer.id,content:'Закреплённое сообщение для проверки',createdAt:now};
  const old={id:'m-old',senderId:peer.id,content:'Старое закреплённое сообщение из архива',createdAt:'2025-12-01T10:00:00Z'};
  const messages=Array.from({length:28},(_,i)=>({id:'m'+i,senderId:i%2?self.id:peer.id,content:'Тестовое сообщение '+i+' — длительное описание для прокручиваемой переписки',createdAt:new Date(Date.parse(now)+i*1000).toISOString()}));messages.push(msg);
  const pinIds=[];
  const callbacks=new Map(),events=new Map();let next=1;
  window.calls=[];
  window.emit=(name,payload)=>{for(const id of events.get(name)||[])callbacks.get(id)?.({event:name,id,payload});};
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(name,id){events.set(name,(events.get(name)||[]).filter(v=>v!==id));}};
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(cb){const id=next++;callbacks.set(id,cb);return id;},unregisterCallback(id){callbacks.delete(id);},convertFileSrc(p){return p;},
    invoke:async(cmd,args={})=>{window.calls.push({cmd,args});
      const p=args.userId===other.id?other:args.userId===ordinary.id?ordinary:peer; const id=p===other?'c-other':p===ordinary?'c-ordinary':'c-052';
      switch(cmd){
        case 'auth_restore':return self;
        case 'server_config_get':return {current:officialOrigin?'https://akimx.duckdns.org':'https://example.invalid'};
        case 'conversations_list':return [{conversationId:'c-052',peer,lastMessage:msg,updatedAt:now,pinned:false,clearedAt:null,pinnedMessageIds:pinIds},{conversationId:'c-other',peer:other,lastMessage:null,updatedAt:now,pinned:false,clearedAt:null,pinnedMessageIds:[]},{conversationId:'c-ordinary',peer:ordinary,lastMessage:null,updatedAt:now,pinned:false,clearedAt:null,pinnedMessageIds:[]}];
        case 'messages_direct':return {conversationId:id,peer:p,messages:p===other?[]:messages};
        case 'messages_history':return [];
        case 'conversation_preferences_get':return {pinned:false,clearedAt:null,pinnedMessageIds:args.conversationId==='c-052'?pinIds:[]};
        case 'message_get':return old;
        case 'presence_list':case 'local_outbox_load':return [];
        case 'check_updates':return {available:false};
        case 'plugin:event|listen':events.set(args.event,[...(events.get(args.event)||[]),args.handler]);return args.handler;
        case 'plugin:event|unlisten':return null;
        default:return null;
      }}};
}
let passed=0;const failures=[];const check=(name,value,detail)=>{if(!value){failures.push({name,detail});console.log('FAIL',name,JSON.stringify(detail));}else{passed++;console.log('PASS',name);}};
const cases=[{width:960,height:640,locale:'ru'},{width:1085,height:775,locale:'en'},{width:1466,height:815,locale:'ru'},{width:1920,height:1080,locale:'en'}];
async function settled(page){await page.waitForTimeout(300);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));}
const badgeGap=locator=>locator.evaluate(el=>{const name=el.querySelector('strong,.stage-peer-name'),badge=el.querySelector('.oc-dev-badge'),r=name.getBoundingClientRect(),b=badge.getBoundingClientRect(),parent=el.getBoundingClientRect();return {gap:b.left-r.right,name:r.toJSON(),badge:b.toJSON(),parent:parent.toJSON(),text:name.textContent,role:badge.textContent};});
const measurePresence=page=>page.locator('.stage-presence').evaluate(el=>{
 const parent=el.getBoundingClientRect(),header=el.closest('.stage-header').getBoundingClientRect();
 const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);const texts=[];
 while(walker.nextNode()){
  const node=walker.currentNode;if(!node.textContent.trim()||!node.parentElement.getClientRects().length)continue;
  const r=document.createRange();r.selectNodeContents(node);for(const box of r.getClientRects())if(box.width&&box.height)texts.push({text:node.textContent.trim(),left:box.left,right:box.right,top:box.top,bottom:box.bottom});
 }
 return {parent:parent.toJSON(),header:header.toJSON(),texts,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth};
});
const noOverflow=(m)=>m.texts.length>0&&m.texts.every(r=>r.left>=m.parent.left-1&&r.right<=m.parent.right+1&&r.top>=m.header.top-1&&r.bottom<=m.header.bottom+1)&&m.parent.right<=m.header.right+1&&m.parent.left>=m.header.left-1;
try{
 for(const {width,height,locale,dpr=2.75} of cases){
  const tag=width+'x'+height+'-'+locale;
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
  await page.addInitScript(mockTauri,{locale,officialOrigin:true});await page.goto(url);await page.locator('.conversation-card').first().waitFor();await settled(page);
  for(const name of ['Anna','Boris']){
   const card=page.locator('.conversation-card').filter({hasText:name}).first();
   const g=await badgeGap(card.locator('.conversation-card-title'));
   check(tag+' list badge next to '+name,g.gap>=-1&&g.gap<=7&&g.badge.right<=g.parent.right+1,g);
  }
  if(output)await page.screenshot({path:output+'/'+tag+'-list.png'});
  for(const name of ['Anna','Boris']){
   await page.locator('.conversation-card').filter({hasText:name}).first().click();await page.locator('.stage-name').filter({hasText:name}).waitFor();await page.locator('.verified-mark').waitFor();await settled(page);
   const g=await badgeGap(page.locator('.stage-name'));check(tag+' header badge next to '+name,g.gap>=-1&&g.gap<=7&&g.badge.right<=g.parent.right+1&&g.name.width>=25,g);
   const m=await measurePresence(page);check(tag+' all visible status text bounded '+name,noOverflow(m),m);

   await page.locator('.verified-mark').waitFor();const checkMark=await page.locator('.verified-mark').evaluate(e=>{const r=e.getBoundingClientRect(),info=e.closest('.stage-id-text').querySelector('.plain-icon').getBoundingClientRect();return {plain:getComputedStyle(e).boxShadow==='none'&&getComputedStyle(e).filter==='none',gap:info.left-r.right};});check(tag+' official role check unlit and separated from info '+name,checkMark.plain&&checkMark.gap>=2,checkMark);
   if(output)await page.screenshot({path:output+'/'+tag+'-'+name+'-header.png'});

  }
  await page.locator('.conversation-card').filter({hasText:'Very Long Ordinary Name'}).click();await page.locator('.stage-name').filter({hasText:'Very Long Ordinary Name'}).waitFor();await settled(page);
  check(tag+' ordinary account has no verification mark',(await page.locator('.stage-name .verified-mark').count())===0);
  const ordinaryStatus=await measurePresence(page);check(tag+' long ordinary name and status bounded',noOverflow(ordinaryStatus),ordinaryStatus);
  if(output)await page.screenshot({path:output+'/'+tag+'-ordinary-header.png'});
  await page.close();
 }
 const hosted=await browser.newPage({viewport:{width:1085,height:775}});
 await hosted.addInitScript(mockTauri,{locale:'en',officialOrigin:false});await hosted.goto(url);await hosted.locator('.conversation-card').filter({hasText:'Anna'}).first().click();await settled(hosted);
 check('same FND username on nonofficial origin has no authenticity check',(await hosted.locator('.stage-name .verified-mark').count())===0);
 await hosted.close();
 console.log('IDENTITY GEOMETRY',passed,'passed, failures',failures.length);assert.equal(failures.length,0);
}finally{await browser.close();}