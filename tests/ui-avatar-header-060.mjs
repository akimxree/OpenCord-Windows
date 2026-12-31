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
        case 'presence_list':case 'local_outbox_load':return [];
        case 'check_updates':return {available:false};
        case 'plugin:event|listen':events.set(args.event,[...(events.get(args.event)||[]),args.handler]);return args.handler;
        case 'plugin:event|unlisten':return null;
        default:return null;
      }}};
}
const baseline=process.env.OPENCORD_AVATAR_BASELINE==='1';let passed=0;
function check(label,ok,data){assert.ok(ok,label+' '+JSON.stringify(data??{}));console.log('PASS '+label);passed++;}
const cases=[{width:860,height:640,locale:'en'},{width:960,height:640,locale:'ru'},{width:1284,height:755,locale:'en'},{width:1440,height:900,locale:'ru'}];
const metrics=page=>page.locator('.stage-avatar').evaluate(wrapper=>{const a=wrapper.querySelector('.oc-avatar'),im=a.querySelector('img'),identity=wrapper.closest('.stage-identity'),header=wrapper.closest('.stage-header'),title=identity.querySelector('.stage-id-text'),info=title.querySelector('.plain-icon'),status=title.querySelector('.stage-presence .oc-status');const rect=e=>e.getBoundingClientRect().toJSON();const w=rect(wrapper),r=rect(a),i=rect(identity),h=rect(header),t=rect(title);const style=getComputedStyle(a),sidebar=document.querySelector('.conversation-card .oc-avatar'),sidebarStyle=sidebar&&getComputedStyle(sidebar);const extent=parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset);const ring={left:r.left-extent,right:r.right+extent,top:r.top-extent,bottom:r.bottom+extent};return {w,r,i,h,t,ring,extent,sidebarOverflow:sidebarStyle?.overflow,sidebarOutline:sidebarStyle?.outlineStyle,identityOverflow:getComputedStyle(identity).overflow,avatarOverflow:style.overflow,outline:style.outlineStyle,outlineWidth:style.outlineWidth,outlineOffset:style.outlineOffset,radius:style.borderRadius,photo:im&&{...rect(im),natural:im.naturalWidth,radius:getComputedStyle(im).borderRadius},fallback:!im&&a.querySelector('span')?.textContent,status:status?.dataset.status,info:rect(info),role:title.querySelector('.oc-dev-badge')?.textContent,verified:!!title.querySelector('.verified-mark')};});
function contains(box,ring,margin=0){return ring.left>=box.left+margin-.1&&ring.right<=box.right-margin+.1&&ring.top>=box.top+margin-.1&&ring.bottom<=box.bottom-margin+.1;}
try{
 for(const c of cases){const page=await browser.newPage({viewport:{width:c.width,height:c.height},deviceScaleFactor:1,reducedMotion:'reduce'});await page.addInitScript(mockTauri,{locale:c.locale,officialOrigin:true});await page.goto(url);await page.locator('.stage-name').filter({hasText:'Anna'}).waitFor();await page.locator('.stage-avatar img').waitFor();await page.waitForFunction(()=>document.querySelector('.stage-avatar img')?.naturalWidth>0);await page.locator('.verified-mark').waitFor();
  for(const name of ['Anna','Boris']){if(name==='Boris'){const card=page.locator('.conversation-card').filter({hasText:name}).first();if(!await card.isVisible())await page.locator('.stage-conversations').click();await card.click();await page.locator('.stage-name').filter({hasText:name}).waitFor();await page.locator('.stage-avatar img').waitFor({state:'detached'});await page.locator('.verified-mark').waitFor();}
   await page.waitForTimeout(100);const m=await metrics(page);console.log('AVATAR GEOMETRY',c.width,name,JSON.stringify(m));
   if(baseline){check(c.width+' '+name+' reproduced clipped external stroke',m.identityOverflow==='hidden'&&!contains(m.i,m.ring),m);}
   else {
    check(c.width+' '+name+' ring fits reserved wrapper and clipping ancestors',contains(m.w,m.ring,.5)&&contains(m.i,m.ring,.5)&&contains(m.h,m.ring,.5),m);
    check(c.width+' '+name+' avatar and ring remain symmetric at original 40px, stroke1 offset3',m.r.width===40&&m.r.height===40&&m.w.width===m.w.height&&Math.abs(m.w.x+m.w.width/2-m.r.x-m.r.width/2)<.5&&Math.abs(m.w.y+m.w.height/2-m.r.y-m.r.height/2)<.5&&m.extent===4&&m.outlineWidth==='1px'&&m.outlineOffset==='3px'&&m.radius==='50%',m);
    check(c.width+' '+name+' image or fallback remains circular and clipped',m.avatarOverflow==='hidden'&&(name==='Anna'?m.photo?.natural>0&&m.photo.radius==='50%'&&contains(m.r,m.photo):!!m.fallback),m);
    check(c.width+' '+name+' role/status/info have space and remain visible',m.role&&m.verified&&!!m.status&&m.t.left>=m.ring.right+1&&m.info.width>=24&&m.info.right<=m.h.right,m);
    const info=page.locator('.stage-id-text .plain-icon');await info.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');check(c.width+' '+name+' info remains keyboard focusable with sidebar avatar ring unchanged',await info.evaluate(e=>document.activeElement===e)&&m.sidebarOverflow==='visible'&&m.sidebarOutline==='solid',m);await info.evaluate(e=>e.blur());
   }
   if(output){await page.locator('.stage-header').screenshot({path:output+'/'+c.width+'-'+name+(baseline?'-before':'-after')+'.png'});}
  }await page.close();
 }
 console.log('Header avatar regression passed:',passed);
}finally{await browser.close();}
