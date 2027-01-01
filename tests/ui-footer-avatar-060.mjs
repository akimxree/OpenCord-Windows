import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
const url=(process.env.OPENCORD_URL||'http://127.0.0.1:1420/')+'?platform=desktop';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
const output=process.env.OPENCORD_AVATAR_SHOTS; if(output)await mkdir(output,{recursive:true});
function mockTauri({locale,officialOrigin=false,photo=false,longName=false}) {
  localStorage.setItem('opencord.locale',locale);
  const self={id:"self-052",username:longName?"renelwerfer":"tester",displayName:longName?"Very Long Synthetic Account Name with Additional Words":"QA PC",status:"online"};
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
        case 'profile_avatar_get':return (args.userId===peer.id||(photo&&args.userId===self.id))?'data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="140" height="100" viewBox="0 0 140 100"><rect width="140" height="100" fill="#375b99"/><circle cx="70" cy="34" r="22" fill="#b7d1ff"/><path d="M25 100c0-50 90-50 90 0" fill="#e6eeff"/></svg>'):null;
        case 'presence_list':case 'local_outbox_load':return [];
        case 'check_updates':return {available:false};
        case 'plugin:event|listen':events.set(args.event,[...(events.get(args.event)||[]),args.handler]);return args.handler;
        case 'plugin:event|unlisten':return null;
        default:return null;
      }}};
}
const baseline=process.env.OPENCORD_AVATAR_BASELINE==='1';let passed=0;
function check(label,ok,data){assert.ok(ok,label+' '+JSON.stringify(data??{}));console.log('PASS '+label);passed++;}
const cases=[{width:860,height:640,scale:1,locale:'en'},{width:960,height:640,scale:1.25,locale:'ru'},{width:1284,height:755,scale:1,locale:'en'},{width:1440,height:900,scale:1.5,locale:'ru'}];
const metrics=page=>page.locator('.footer-user').evaluate(b=>{const a=b.querySelector('.oc-avatar'),im=a.querySelector('img'),status=a.querySelector('.oc-status'),label=b.querySelector('div'),name=label.querySelector('strong'),text=label.querySelector(':scope > span:last-child'),chevron=b.querySelector(':scope > svg');const rect=e=>e.getBoundingClientRect().toJSON();const r=rect(a),c=rect(b),st=rect(status),l=rect(label),n=rect(name),t=rect(text),ch=rect(chevron);const style=getComputedStyle(a),button=getComputedStyle(b),extent=parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset);const ring={left:r.left-extent,right:r.right+extent,top:r.top-extent,bottom:r.bottom+extent};return {r,c,st,l,n,t,ch,ring,extent,padding:[button.paddingTop,button.paddingRight,button.paddingBottom,button.paddingLeft],photo:im&&{...rect(im),natural:im.naturalWidth,radius:getComputedStyle(im).borderRadius},fallback:!im&&a.querySelector('span')?.textContent,status:status.dataset.status,glyph:getComputedStyle(status.querySelector('svg')).color,overflow:style.overflow,nameScroll:name.scrollWidth,nameClient:name.clientWidth,footerScroll:b.scrollWidth,footerClient:b.clientWidth,focus:button.outlineStyle};});
function contains(box,r,m=0){return r.left>=box.left+m-.2&&r.right<=box.right-m+.2&&r.top>=box.top+m-.2&&r.bottom<=box.bottom-m+.2;}
try{for(const c of cases){for(const photo of [false,true]){const longName=photo;const page=await browser.newPage({viewport:{width:c.width,height:c.height},deviceScaleFactor:c.scale,reducedMotion:'reduce'});await page.addInitScript(mockTauri,{locale:c.locale,officialOrigin:true,photo,longName});await page.goto(url);await page.locator('.stage-name').filter({hasText:'Anna'}).waitFor();const footer=page.locator('.footer-user');if(!await footer.isVisible())await page.locator('.stage-conversations').click();await footer.waitFor();await footer.scrollIntoViewIfNeeded();if(photo)await page.waitForFunction(()=>document.querySelector('.footer-user img')?.naturalWidth>0);await page.waitForTimeout(100);const m=await metrics(page);const label=c.width+' @'+c.scale+' '+(photo?'photo long':'initials');console.log('FOOTER GEOMETRY',label,JSON.stringify(m));if(baseline){check(label+' reproduced insufficient ring/status margin',!contains(m.c,m.ring,3)||!contains(m.c,m.st,3),m);}else{check(label+' ring and complete status have breathing room',contains(m.c,m.ring,3)&&contains(m.c,m.st,3)&&m.extent===3,m);check(label+' symmetric vertical card padding and centered row',m.padding[0]===m.padding[2]&&m.padding[1]===m.padding[3]&&Math.abs((m.c.top+m.c.bottom)-(m.r.top+m.r.bottom))<1&&Math.abs((m.c.top+m.c.bottom)-(m.ch.top+m.ch.bottom))<1,m);check(label+' unclipped photo or initials and status',m.r.width===m.r.height&&m.overflow==='visible'&&(photo?m.photo?.natural>0&&m.photo.radius==='50%'&&contains(m.r,m.photo):!!m.fallback)&&!!m.status,m);check(label+' text and chevron neither overlap nor overflow',m.l.left>=m.ring.right+3&&m.l.right<=m.ch.left-3&&contains(m.c,m.ch,3)&&contains(m.c,m.t,3)&&m.footerScroll<=m.footerClient+1,m);await page.keyboard.press("Tab");await footer.focus();check(label+' keyboard focus visible',await footer.evaluate(e=>document.activeElement===e&&getComputedStyle(e).outlineStyle==='solid'));await footer.evaluate(e=>e.blur());}if(output)await page.locator('.inbox-footer').screenshot({path:output+'/'+c.width+'-'+(photo?'photo':'initials')+(baseline?'-before':'-after')+'.png'});if(!baseline){await footer.click();await page.locator('.oc-dialog--account').waitFor();check(label+' account still opens',await page.locator('.oc-dialog--account').isVisible());}await page.close();}}console.log('Footer regression passed:',passed);}finally{await browser.close();}
