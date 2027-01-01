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
const glyphs=locator=>locator.evaluateAll(icons=>icons.map(icon=>{const svg=icon.querySelector('svg'),r=svg?.getBoundingClientRect(),style=getComputedStyle(icon),shape=svg&&getComputedStyle(svg);return {status:icon.dataset.status,label:icon.getAttribute('aria-label'),width:r?.width,height:r?.height,stroke:svg?.getAttribute('stroke-width'),cap:svg?.getAttribute('stroke-linecap'),viewBox:svg?.getAttribute('viewBox'),ring:svg?.querySelector('circle')?.getAttribute('r'),dot:svg?.querySelector('circle+circle')?.getAttribute('r'),path:svg?.querySelector('path')?.getAttribute('d'),shadow:style.boxShadow,filter:shape?.filter,color:shape?.color,contained:r&&r.left>=icon.getBoundingClientRect().left&&r.right<=icon.getBoundingClientRect().right};}));
function glyphShape(g,size){return g.color===({'online':'rgb(61, 220, 132)','do-not-disturb':'rgb(246, 90, 102)','playing':'rgb(32, 184, 238)','offline':'rgb(135, 148, 168)','invisible':'rgb(135, 148, 168)'})[g.status]&&g.label&&g.width===size&&g.height===size&&g.stroke==='1.7'&&g.cap==='round'&&g.viewBox==='0 0 16 16'&&g.shadow==='none'&&g.filter==='none'&&g.contained&&(g.status==='invisible'?!g.ring&&g.path?.startsWith('M2 2l12 12'):g.ring==='6.25'&&(g.status==='online'?g.dot==='2.15'&&!g.path:g.status==='offline'?!g.dot&&!g.path:g.status==='do-not-disturb'?g.path==='M5.2 8h5.6'&&!g.dot:g.path==='m6.8 5.3 4.1 2.7-4.1 2.7z'&&!g.dot));}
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
  const rail=await glyphs(page.locator('.rail-status > .oc-status'));
  check(tag+' distinct self-status line icons',rail.map(g=>g.status).join(',')==='online,do-not-disturb,invisible'&&rail.every(g=>glyphShape(g,16)),rail);
  const list=await glyphs(page.locator('.conversation-card-status .oc-status'));
  check(tag+' remote list icons never reveal invisible state',list.length===3&&list.every(g=>glyphShape(g,12)&&g.status!=='invisible'),list);
  if(output)await page.screenshot({path:output+'/'+tag+'-list.png'});
  await page.locator('.rail-status--offline').click();await page.locator('.footer-user .oc-status[data-status=invisible]').waitFor();
  check(tag+' local invisible status sends only offline',await page.evaluate(()=>window.calls.some(c=>c.cmd==='presence_set'&&c.args.status==='offline')));
  const footer=await glyphs(page.locator('.footer-user .oc-status'));
  check(tag+' own invisible badge stays visible and distinct',footer.length===1&&glyphShape(footer[0],12),footer);
  if(output)await page.screenshot({path:output+'/'+tag+'-invisible.png'});
  for(const name of ['Anna','Boris']){
   await page.locator('.conversation-card').filter({hasText:name}).first().click();await page.locator('.stage-name').filter({hasText:name}).waitFor();await page.locator('.verified-mark').waitFor();await settled(page);
   const g=await badgeGap(page.locator('.stage-name'));check(tag+' header badge next to '+name,g.gap>=-1&&g.gap<=7&&g.badge.right<=g.parent.right+1&&g.name.width>=25,g);
   const m=await measurePresence(page);check(tag+' all visible status text bounded '+name,noOverflow(m),m);

   await page.locator('.verified-mark').waitFor();const checkMark=await page.locator('.verified-mark').evaluate(e=>{const r=e.getBoundingClientRect(),info=e.closest('.stage-header').querySelector('[aria-controls="oc-details-panel"]').getBoundingClientRect();return {plain:getComputedStyle(e).boxShadow==='none'&&getComputedStyle(e).filter==='none',gap:info.left-r.right};});check(tag+' official role check unlit and separated from chat details '+name,checkMark.plain&&checkMark.gap>=2,checkMark);
   if(output)await page.screenshot({path:output+'/'+tag+'-'+name+'-header.png'});

  }
  await page.locator('.conversation-card').filter({hasText:'Very Long Ordinary Name'}).click();await page.locator('.stage-name').filter({hasText:'Very Long Ordinary Name'}).waitFor();await settled(page);
  check(tag+' ordinary account has no verification mark',(await page.locator('.stage-name .verified-mark').count())===0);
  const ordinaryStatus=await measurePresence(page);check(tag+' long ordinary name and status bounded',noOverflow(ordinaryStatus),ordinaryStatus);
  for(const [remote,tone] of [['dnd','do-not-disturb'],['playing','playing'],['online','online'],['offline','offline']]){
   await page.evaluate(status=>window.emit('presence-updated',{event:'presence.updated',userId:'ordinary',status,lastSeenAt:null}),remote);
   await page.locator('.stage-presence .oc-status[data-status='+tone+']').waitFor();await settled(page);
   const icons=await glyphs(page.locator('.stage-identity .oc-status'));
   check(tag+' header '+tone+' single distinct 12px glyph',icons.length===1&&icons[0].status===tone&&glyphShape(icons[0],12),icons);
   check(tag+' header '+tone+' text remains bounded',noOverflow(await measurePresence(page)));
   if(output)await page.screenshot({path:output+'/'+tag+'-'+tone+'-header.png'});
  }
  await page.close();
 }
 const hosted=await browser.newPage({viewport:{width:1085,height:775}});
 await hosted.addInitScript(mockTauri,{locale:'en',officialOrigin:false});await hosted.goto(url);await hosted.locator('.conversation-card').filter({hasText:'Anna'}).first().click();await settled(hosted);
 check('same FND username on nonofficial origin has no authenticity check',(await hosted.locator('.stage-name .verified-mark').count())===0);
 await hosted.close();
 console.log('IDENTITY GEOMETRY',passed,'passed, failures',failures.length);assert.equal(failures.length,0);
}finally{await browser.close();}