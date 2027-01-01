import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const url=(process.env.OPENCORD_URL||'http://127.0.0.1:1420/')+'?platform=desktop';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
const output=process.env.OPENCORD_AVATAR_SHOTS; if(output)await mkdir(output,{recursive:true});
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
        case 'profile_avatar_get':return args.userId===peer.id?'data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="140" height="100" viewBox="0 0 140 100"><rect width="140" height="100" fill="#375b99"/><circle cx="70" cy="34" r="22" fill="#b7d1ff"/><path d="M25 100c0-50 90-50 90 0" fill="#e6eeff"/></svg>'):null;
        case 'devices_list':return [];
        case 'call_ice_config':return {iceServers:[]};
        case 'presence_list':case 'local_outbox_load':case 'scheduled_list':return [];
        case 'conversation_safety_number':return {code:'12345 67890 12345 67890'};
        case 'friends_overview':return {friends:[],incoming:[],outgoing:[],blocked:[]};
        case 'check_updates':return {available:false};
        case 'plugin:event|listen':events.set(args.event,[...(events.get(args.event)||[]),args.handler]);return args.handler;
        case 'plugin:event|unlisten':return null;
        default:return null;
      }}};
}
const baseline=process.env.OPENCORD_RAIL_BASELINE==='1';let pass=0;
const check=(label,ok,m)=>{assert.ok(ok,label+' '+JSON.stringify(m??{}));console.log('PASS '+label);pass++;};
const metric=button=>button.evaluate(b=>{const box=b.getBoundingClientRect(),icon=b.querySelector('svg').getBoundingClientRect(),style=getComputedStyle(b);return {cx:icon.x+icon.width/2,cy:icon.y+icon.height/2,w:icon.width,h:icon.height,bx:box.x+box.width/2,by:box.y+box.height/2,bw:box.width,bh:box.height,transform:style.transform,position:b.querySelector('i')&&getComputedStyle(b.querySelector('i')).position,display:b.querySelector('i')&&getComputedStyle(b.querySelector('i')).display,active:b.classList.contains('rail-item--active')};});
const center=(a,b)=>Math.abs(a.cx-b.cx)<.6&&Math.abs(a.cy-b.cy)<.6;
const boxSame=(a,b)=>center(a,b)&&Math.abs(a.w-b.w)<.5&&Math.abs(a.h-b.h)<.5&&Math.abs(a.bw-b.bw)<.5&&Math.abs(a.bh-b.bh)<.5;
const centered=m=>Math.abs(m.cx-m.bx)<.6&&Math.abs(m.cy-m.by)<.6;
try {for(const [width,height,locale,motion] of [[960,640,'ru','no-preference'],[1284,755,'en','no-preference'],[1440,900,'ru','reduce']]){const page=await browser.newPage({viewport:{width,height},permissions:['microphone','camera'],reducedMotion:motion});await page.addInitScript(mockTauri,{locale,officialOrigin:true});await page.goto(url);await page.locator('.stage-name').filter({hasText:'Anna'}).waitFor();await page.waitForTimeout(300);const rail=page.locator('.icon-rail');const chat=rail.locator('.rail-item').filter({has:page.locator('svg.lucide-message-circle')});const friends=rail.locator('.rail-item').filter({has:page.locator('svg.lucide-users')});const a=await metric(chat);await friends.click();await page.locator('.friends-view').waitFor();await page.waitForTimeout(200);const i=await metric(chat);console.log('CHAT ACTIVE/INACTIVE',width,a,i);if(baseline){check(width+' active/inactive movement reproduced',!center(a,i),{a,i});await page.close();continue;}check(width+' active/inactive chat geometry stationary',boxSame(a,i)&&centered(a)&&centered(i),{a,i});await chat.click();await page.locator('.stage-scroll').waitFor();if(await page.locator('.oc-sheet--overlay .oc-sheet-close').first().isVisible())await page.locator('.oc-sheet--overlay .oc-sheet-close').first().click();await page.mouse.move(width-2,2);await page.waitForTimeout(240);
const buttons=rail.locator('button.rail-item,button.rail-status');for(const b of await buttons.all()){const label=await b.getAttribute('aria-label');const start=await metric(b);await b.hover();await page.waitForTimeout(180);const hover=await metric(b);await page.mouse.down();await page.waitForTimeout(180);const down=await metric(b);await page.mouse.move(width-2,2);await page.mouse.up();await page.waitForTimeout(160);const up=await metric(b);check(width+' '+label+' stationary hover/down/cancel release',boxSame(start,hover)&&boxSame(start,down)&&boxSame(start,up)&&centered(start),{start,hover,down,up});}
// Check the selected state for every view that can be opened in the fixture.
for(const [icon,dialog] of [['bell','.notifications-view'],['radio','.p2p-home'],['calendar-clock','.oc-scheduled-page'],['settings-2','.oc-dialog--av']]){const b=rail.locator('.rail-item').filter({has:page.locator('svg.lucide-'+icon)});const m=await metric(b);await b.click();await page.waitForTimeout(250);await page.locator(dialog).waitFor();await page.waitForTimeout(200);const n=await metric(b);check(width+' '+icon+' active state center stable',boxSame(m,n)&&centered(n),{m,n});if(icon==='settings-2')await page.locator('.oc-dialog__close').click();else await chat.click();await page.locator('.stage-scroll').waitFor();if(await page.locator('.oc-sheet--overlay .oc-sheet-close').first().isVisible())await page.locator('.oc-sheet--overlay .oc-sheet-close').first().click();}
// Action-button press effects may scale about center, but never move the center or overlap neighbors.
async function representative(selector,group){for(const b of await page.locator(selector).all()){if(!await b.isVisible()||await b.isDisabled()||!await b.locator('svg').count())continue;const start=await metric(b);await b.hover();await page.waitForTimeout(180);const hover=await metric(b);await page.mouse.down();await page.waitForTimeout(180);const down=await metric(b);await page.mouse.move(width-2,2);await page.mouse.up();await page.waitForTimeout(180);const end=await metric(b);check(width+' '+group+' '+(await b.getAttribute('aria-label')||await b.getAttribute('title'))+' center stable',center(start,hover)&&center(start,down)&&center(start,end)&&hover.w<=start.w+.5&&down.w<=start.w+.5&&hover.h<=start.h+.5&&down.h<=start.h+.5,{start,hover,down,end});}}
await representative('.stage-actions .stage-action','header');await representative('.composer-tools .composer-tool','composer');await page.locator('.stage-actions .stage-action').first().click();await page.locator('.video-call-panel').waitFor();await page.waitForTimeout(600);await representative('.video-call-dock .call-control','call');await page.close();}console.log('Rail and representative action geometry:',pass,'passed');}finally{await browser.close();}
