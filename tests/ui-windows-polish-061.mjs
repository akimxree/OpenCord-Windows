// Real Windows view geometry, pointer/context-menu actions, resize and animation.
// Clipboard stays in a synthetic fixture; no host clipboard access.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const URL=process.env.OPENCORD_URL||'http://127.0.0.1:1420/';
const executablePath=process.env.CHROME_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
function mockTauri() {
  window.__OPEN_CORD_TEST_P2P__=true;
  const now = Date.now();
  const iso = (min) => new Date(now - min * 60_000).toISOString();
  const self = { id: 'u-self', username: 'alex', displayName: 'Alexandria Very Long Account Display Name', status: 'online', bio: 'Designing quiet software.', showBio: true, showAvatar: true, showBanner: true, showLastSeen: true };
  const peer = { id: 'u-sam', username: 'sam', displayName: 'Sam Very Long Contact Display Name with Spaces', status: 'online' };
  const messages = [
    { id: 'm1', senderId: 'u-sam', content: 'Hey! The new layout is looking sharp. Are we still on for the walkthrough at six?', createdAt: iso(53) },
    { id: 'm2', senderId: 'u-self', content: 'Yes — I’ll send the link in a few minutes.', createdAt: iso(49) },
    { id: 'm3', senderId: 'u-sam', content: 'Perfect. Does the conversation list still cover everything when the window gets small?', createdAt: iso(44) },
  ];
  const copyText='  Проверка 👋\nSecond line  ';
  const control={v:1,kind:'invite',roomId:'a'.repeat(24),senderId:'u-sam',targetId:'u-self',exchangeId:'b'.repeat(24),expiresAt:now+60000,code:'ocp2p1:fixture-control-only'};
  messages.push({id:'copy-exact',senderId:'u-sam',content:copyText,createdAt:iso(30)},{id:'copy-deleted',senderId:'u-self',content:'Deleted fixture',createdAt:iso(29),deletedAt:iso(20)},{id:'copy-attachment',senderId:'u-sam',content:'📎 example.txt',createdAt:iso(28)},{id:'copy-control',senderId:'u-sam',content:'[Community invitation]',communityControl:control,createdAt:iso(27)},{id:'copy-marker',senderId:'u-sam',content:'OCP2P-CTRL1:fixture-only',createdAt:iso(26)},{id:'copy-placeholder',senderId:'u-sam',content:'__E2EE_UNDECRYPTABLE__',createdAt:iso(25)},{id:'copy-code',senderId:'u-self',content:'Legacy ocp2p1:fixture-only code',createdAt:iso(24)},{id:'copy-ordinary',senderId:'u-self',content:'Ordinary final line',createdAt:iso(1)});
  window.__copyExpected=copyText;
  const older={id:'older-page',senderId:'u-sam',content:'Loaded older fixture message',createdAt:iso(1000)};
  window.__history=messages;
  window.__sendId=0;
  const friend = (id, username, displayName, status) => ({ id, username, displayName, status });
  const overview = {
    friends: [friend('u-mira', 'mira', 'Mira Chen', 'online'), friend('u-noor', 'noor', 'Noor Haddad', 'playing'), friend('u-ilya', 'ilya', 'Ilya Moroz', 'offline')],
    incoming: [friend('u-lev', 'lev', 'Lev Antonov', 'online')],
    outgoing: [friend('u-tomas', 'tomas', 'Tomás Rivera', 'offline')],
    blocked: [friend('u-kim', 'kim', 'Kim Sato', 'offline')],
  };
  const search = [friend('u-ada', 'ada', 'Ada Lovelace', 'online'), friend('u-jon', 'jon', 'Jon Park', 'offline')];
  let current = { ...self };
  window.__mockCalls = [];window.__ttlCalls=[];window.__ttlEntries=[];window.__ttlFail=false;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener(name,id){events.set(name,(events.get(name)||[]).filter(v=>v!==id));} };
  const callbacks = new Map();
  const events = new Map();
  let nextId = 1;
  window.__emit = (event, payload) => {
    for(const id of events.get(event)||[])callbacks.get(id)?.({event,id,payload});
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback(cb) { const id = nextId++; callbacks.set(id, cb); return id; },
    unregisterCallback(id) { callbacks.delete(id); },
    convertFileSrc(p) { return p; },
    invoke: async (cmd, args) => {
      window.__mockCalls.push(cmd);
      switch (cmd) {
        case 'protected_capture_set':return true;
        case 'auth_restore': return location.search.includes('auth=1')?null:current;
        case 'p2p_ttl_load':return window.__ttlEntries.filter(e=>e.expiresAt>Date.now());
        case 'p2p_ttl_accept':{const r=args.request;window.__ttlCalls.push({id:r.clientId,text:r.text,ttl:r.ttlSeconds});if(window.__ttlFail)throw Error('Synthetic TTL storage unavailable');const {loadIdentity}=await import('/src/features/p2p/crypto.ts');const protocol=await import('/src/features/p2p/protocol.ts');const identity=await loadIdentity(args.accountId);if(!protocol.validTtlRequest(r)||!(await identity.verify(r.senderPub,protocol.ttlRequestPayload(r),r.signature)))throw Error('Bad fixture signature');const now=Date.now();const entry={id:'ttl:'+r.clientId,from:r.senderPub,name:args.senderName,ts:now,text:r.text,expiresAt:now+r.ttlSeconds*1000,ttlSeconds:r.ttlSeconds,senderAccountId:r.senderAccountId,ttlHostProof:''};entry.ttlHostProof=await identity.sign(protocol.ttlEntryPayload(r.roomId,entry));window.__ttlEntries.push(entry);return {entry,fresh:true};}
        case 'p2p_controls_load':return [{conversationId:'c-1',messageId:'copy-control',senderId:'u-sam',createdAt:iso(27),control}];
        case 'server_config_get':return {current:'https://fixture.invalid'};
        case 'messages_direct': return { conversationId: 'c-1', peer, messages };
        case 'messages_history': return args.before?[older]:messages;
        case 'messages_send': {const msg={id:'sent-'+(++window.__sendId),senderId:'u-self',content:args.content,createdAt:new Date().toISOString(),replyToMessageId:args.replyToMessageId};messages.push(msg);return msg;}
        case 'conversations_list':return [{conversationId:'c-1',peer,lastMessage:messages.at(-1),updatedAt:iso(1),pinned:true,clearedAt:null,pinnedMessageIds:['m1','old-pin']}];
        case 'conversation_preferences':return {pinned:true,clearedAt:null,pinnedMessageIds:['m1','old-pin']};
        case 'call_ice_config':return {iceServers:[]};
        case 'call_signal':return null;
        case 'attachments_list':return args.messageId==='copy-attachment'?[{id:'attach1',messageId:'copy-attachment',originalFilename:'example.txt',mimeType:'text/plain',sizeBytes:12,createdAt:iso(28)}]:[];
        case 'message_get':return {id:args.messageId,senderId:'u-sam',content:'Historical pinned message',createdAt:iso(123)};
        case 'attachments_gallery':{const item=(id,mime,name,available=true)=>({available,attachment:{id,messageId:'m-old',originalFilename:name,mimeType:mime,sizeBytes:2048,createdAt:iso(120)}});return args.cursor?{items:[item('old-doc','application/pdf','Archived project file.pdf'),item('key-missing','application/octet-stream','',false)],nextCursor:null}:{items:[item('recent-image','image/png','Snapshot.png')],nextCursor:'historical-page'};}
        case 'attachments_preview':return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR9sAAAAASUVORK5CYII=';
        case 'messages_reactions': return [];
        case 'messages_receipts': return [];
        case 'presence_list': return [{ userId: 'u-sam', status: 'online' }];
        case 'local_outbox_load': return [];
        case 'friends_overview': return overview;
        case 'conversation_safety_number':return {code:'12345 67890 12345 67890'};
        case 'remote_audit_list':return [];
        case 'friends_search': return search;
        case 'profile_get': return { id: 'u-sam', username: 'sam', displayName: 'Sam', status: 'dnd', bio: 'Building calm tools and long walks.' };
        case 'profile_update': current = { ...current, displayName: args.displayName, bio: args.bio, showBio: args.showBio, showAvatar: args.showAvatar, showBanner: args.showBanner, showLastSeen: args.showLastSeen }; return current;
        case 'devices_list': return [{id:'d1',name:'Very long desktop device name with multiple device properties',platform:'windows',current:true,createdAt:iso(2),lastSeenAt:iso(1)},{id:'d2',name:'Android phone with long device name',platform:'android',createdAt:iso(5),lastSeenAt:iso(3)}];
        case 'check_updates': return { available: false, currentVersion: '0.2.0', latestVersion: '0.2.0', notes: '', url: '', sha256: '', pubDate: iso(0) };
        case 'profile_avatar_get': case 'profile_banner_get': case 'local_history_load': return null;
        case 'plugin:event|listen': events.set(args.event,[...(events.get(args.event)||[]),args.handler]);return args.handler;
        case 'plugin:event|unlisten':return null;
        default: return null;
      }
    },
  };
}



const browser=await chromium.launch({executablePath,headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
let n=0;function check(label,ok,data){assert.ok(ok,label+' '+JSON.stringify(data??{}));console.log('PASS '+label);n++;}
async function fits(page,menu,label){
 await menu.waitFor();await page.waitForTimeout(100);
 const d=await menu.evaluate(el=>{const r=el.getBoundingClientRect(),v=visualViewport;return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height,v:{left:v.offsetLeft,top:v.offsetTop,right:v.offsetLeft+v.width,bottom:v.offsetTop+v.height},scrollHeight:el.scrollHeight,clientHeight:el.clientHeight,overflow:getComputedStyle(el).overflowY};});
 check(label,d.x>=d.v.left-1&&d.y>=d.v.top-1&&d.right<=d.v.right+1&&d.bottom<=d.v.bottom+1,d);
 return d;
}
async function footer(page,tag){
 const toggle=page.locator('.stage-conversations');
 if(await toggle.count()&&await toggle.getAttribute('aria-expanded')==='false'){await toggle.click();await page.waitForTimeout(400);}
 const d=await page.locator('.inbox-footer').evaluate(el=>{
  const box=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
  const plan=el.querySelector('.footer-plan'),card=el.querySelector('.footer-user'),avatar=card.querySelector('.oc-avatar'),status=avatar.querySelector('.oc-avatar__status'),parent=el.closest('.inbox-panel');
  return {outer:box(el),plan:box(plan),card:box(card),avatar:box(avatar),status:status?box(status):null,parent:box(parent),outline:parseFloat(getComputedStyle(avatar).outlineOffset)||0};
 });
 check(tag+' explicit footer connection/profile gap',d.card.y-d.plan.bottom>=7,d);
 check(tag+' profile, connection and avatar inside border',d.card.x>=d.parent.x+4&&d.card.right<=d.parent.right-4&&d.card.bottom<=d.parent.bottom-3&&d.avatar.x-d.card.x>=8+d.outline&&d.avatar.y-d.card.y>=7&&d.avatar.bottom<d.card.bottom-6,d);
 check(tag+' status badge stays within profile border',d.status&&d.status.x>=d.card.x+4&&d.status.right<=d.card.right-4&&d.status.bottom<=d.card.bottom-4,d);
 const header=await page.locator('.pc-sidebar-workspace').evaluate(el=>{
   const rect=node=>{const r=node.getBoundingClientRect();return [r.x,r.y,r.width,r.height,r.right,r.bottom];};
   const bar=el.closest('.inbox-panel');
   return{rail:document.querySelectorAll('.rail-brand img').length,duplicates:bar.querySelectorAll('img[src$="opencord-icon.png"]').length,head:rect(el),name:rect(el.querySelector('strong')),subtitle:rect(el.querySelector('small')),decorativeDropdown:el.querySelectorAll('svg.lucide-chevron-down').length,channel:rect(bar.querySelector('.pc-channel-title > span')),search:rect(bar.querySelector('.conversation-search'))};
 });
 check(tag+' exactly one upper-left logo remains in the rail',header.rail===1&&header.duplicates===0,header);
 check(tag+' workspace name/subtitle align with channel inset and decorative chevron is gone',Math.abs(header.name[0]-header.subtitle[0])<.5&&Math.abs(header.name[0]-header.channel[0])<.5&&header.decorativeDropdown===0&&header.head[2]>header.name[2]&&header.head[3]>=43,header);
 await page.mouse.move(header.head[4]-12,header.head[1]+header.head[3]/2);await page.waitForTimeout(180);
 const after=await page.locator('.pc-sidebar-workspace').evaluate(el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height,r.right,r.bottom];});
 check(tag+' workspace header does not jump on pointer hover',after.every((v,i)=>Math.abs(v-header.head[i])<.5),{header,after});
 if(await toggle.count()&&await toggle.getAttribute('aria-expanded')==='true'){await page.keyboard.press('Escape');await page.waitForTimeout(300);}
}
async function details(page,tag,reduced){
 const toggle=page.locator('[aria-controls="oc-details-panel"]'),panel=page.locator('#oc-details-panel');
 if(await toggle.getAttribute('aria-expanded')==='true'){if(await panel.getAttribute('role')==='dialog')await page.keyboard.press('Escape');else await toggle.click();await page.waitForTimeout(400);}
 await page.evaluate(()=>{
  window.detailsFrames=[];window.detailsEvents=[];
  const event=e=>{if(e.animationName==='oc-060-details-enter')window.detailsEvents.push({type:e.type,elapsed:e.elapsedTime});};
  document.addEventListener('animationstart',event);document.addEventListener('animationend',event);
  const started=performance.now();const tick=()=>{
    const panel=document.querySelector('#oc-details-panel'),stage=document.querySelector('.conversation-stage');
    if(panel?.classList.contains('context-panel--open')){
      const s=getComputedStyle(panel),r=panel.getBoundingClientRect(),b=stage.getBoundingClientRect();
      window.detailsFrames.push({opacity:Number(s.opacity),offset:parseFloat(s.translate)||0,layout:{panel:[panel.offsetWidth,panel.offsetHeight],stage:[b.x,b.y,b.width,b.height]},rect:[r.x,r.y,r.width,r.height],animation:s.animationName});
    }
    if(performance.now()-started<1200)requestAnimationFrame(tick);
  };requestAnimationFrame(tick);
 });
 await toggle.click();await page.waitForTimeout(430);
 const d=await page.evaluate(()=>({frames:window.detailsFrames,events:window.detailsEvents}));
 const last=d.frames.at(-1),first=d.frames[0];
 check(tag+' details real entrance / reduced-motion preference',reduced?d.events.length===0&&d.frames.every(f=>f.opacity>.98):d.events.filter(e=>e.type==='animationstart').length===1&&d.events.some(e=>e.type==='animationend'&&e.elapsed>=.18&&e.elapsed<=.22)&&d.frames.some(f=>f.opacity<.65&&f.offset>=2)&&d.frames.some(f=>f.opacity>.65&&f.opacity<.98),d);
 check(tag+' animation settles at opacity 1 with unchanged layout footprint',last.opacity>.98&&Math.abs(last.offset)<.2&&d.frames.every(f=>JSON.stringify(f.layout)===JSON.stringify(first.layout)),d);
 const rects=await panel.locator('.shared-stat--action').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect(),icon=el.querySelector('.shared-stat-icon').getBoundingClientRect(),arrow=el.lastElementChild.getBoundingClientRect(),s=getComputedStyle(el);return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,w:r.width,iconLeft:icon.x-r.x,arrowRight:r.right-arrow.right,padding:[s.paddingLeft,s.paddingRight]};}));
 check(tag+' files/media evenly spaced with symmetric inset',rects.length===2&&rects[1].y-rects[0].bottom>=7&&rects.every(r=>r.iconLeft>=11&&Math.abs(r.iconLeft-r.arrowRight)<=1&&r.padding[0]===r.padding[1])&&Math.abs(rects[0].iconLeft-rects[1].iconLeft)<1,rects);
 if(await panel.getAttribute('role')==='dialog')await page.keyboard.press('Escape');else await toggle.click();await page.waitForTimeout(400);
}
// Arm before the actual click: a slow browser-driver round trip may return after the 180ms transition.
async function armReplyMotion(wrap,open){
 await wrap.evaluate((e,open)=>{
  const points=[],events=[];let start=null;
  const probe=window.__replyMotionProbe={points,events,done:false};
  const event=ev=>{if(ev.target===e)events.push({type:ev.type,property:ev.propertyName,elapsed:ev.elapsedTime});};
  for(const name of ['transitionrun','transitionstart','transitionend','transitioncancel'])e.addEventListener(name,event);
  const sample=()=>{const s=getComputedStyle(e);points.push({h:e.getBoundingClientRect().height,opacity:Number(s.opacity)});};
  const begin=()=>{if(start===null&&e.classList.contains('is-open')===open){start=performance.now();sample();}};
  const observer=new MutationObserver(begin);observer.observe(e,{attributes:true,attributeFilter:['class']});
  const tick=()=>{begin();if(start!==null){sample();if(performance.now()-start>=350){observer.disconnect();for(const name of ['transitionrun','transitionstart','transitionend','transitioncancel'])e.removeEventListener(name,event);probe.done=true;return;}}requestAnimationFrame(tick);};
  requestAnimationFrame(tick);
 },open);
}
async function replyMotionResult(page){
 await page.waitForFunction(()=>window.__replyMotionProbe?.done,null,{timeout:5000});
 return page.evaluate(()=>window.__replyMotionProbe);
}
async function replyMotion(page,scope,tag,reduced){
 const zone=scope.locator('.composer-zone'),wrap=zone.locator('.composer-reply-transition'),input=zone.locator('textarea'),row=scope.locator('#message-copy-ordinary .stream-bubble');
 await input.fill('Draft stays');const old=await wrap.evaluate(e=>e.getBoundingClientRect().height);
 await row.click({button:'right'});await armReplyMotion(wrap,true);await page.locator('.message-context-menu [role=menuitem]').filter({has:page.locator('svg.lucide-reply')}).click();
 const {points,events}=await replyMotionResult(page);
 const last=points.at(-1);check(tag+' reply bar expands smoothly / reduced motion',old<1&&last.h>25&&last.opacity>.98&&(reduced?points.every(p=>p.opacity>.98)&&events.length===0:points.some(p=>p.h>1&&p.h<last.h-1&&p.opacity<.98)&&events.some(e=>e.type==='transitionend'&&e.property==='grid-template-rows'&&e.elapsed>=.17&&e.elapsed<=.19)),{points,events});
 check(tag+' reply selection keeps draft and input focused',await input.inputValue()==='Draft stays'&&await input.evaluate(e=>e===document.activeElement));
 await armReplyMotion(wrap,false);await wrap.locator('button').click();const {points:exit,events:exitEvents}=await replyMotionResult(page);
 check(tag+' reply bar collapses cleanly with input focus and no layout residue',exit.at(-1).h<1&&await input.evaluate(e=>e===document.activeElement)&&await input.inputValue()==='Draft stays'&&(reduced?exit.every(p=>p.h<1)&&exitEvents.length===0:exit.some(p=>p.h>1&&p.h<last.h-1)&&exitEvents.some(e=>e.type==='transitionend'&&e.property==='grid-template-rows'&&e.elapsed>=.17&&e.elapsed<=.19)),{exit,events:exitEvents});await input.fill('');
}
try{
 for(const cfg of [{width:1440,height:900,reduced:false,locale:'en'},{width:1284,height:755,reduced:false,locale:'ru'},{width:960,height:640,reduced:false,locale:'en'},{width:800,height:520,reduced:true,locale:'ru'}]){
  const tag=cfg.width+'x'+cfg.height,ctx=await browser.newContext({viewport:{width:cfg.width,height:cfg.height},permissions:['microphone'],reducedMotion:cfg.reduced?'reduce':'no-preference'});const p=await ctx.newPage(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));await p.addInitScript(mockTauri);await p.addInitScript(locale=>{localStorage.setItem('opencord.locale',locale);localStorage.setItem('opencord.notifyPromptDismissed','1');window.__copied=[];Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.__copied.push(text)},configurable:true});},cfg.locale);
  await p.goto(URL+'?platform=desktop');await p.locator('#message-copy-ordinary').waitFor();await p.waitForTimeout(400);
  const railGeometry=await p.locator('.icon-rail').evaluate(e=>{const r=e.getBoundingClientRect();return [...e.querySelectorAll('button.rail-item,button.rail-status')].every(b=>{const x=b.getBoundingClientRect();return x.top>=r.top-1&&x.bottom<=r.bottom+1;});});check(tag+' every rail icon including schedule and Sign out fits without clipping',railGeometry);
  await footer(p,tag);await details(p,tag,cfg.reduced);await replyMotion(p,p.locator('.conversation-stage'),tag+' direct',cfg.reduced);check(tag+' decorative details footer removed',await p.locator('.context-bottom').count()===0);
  // Lowest own bubble, using actual mouse pointer at the bottom/right corner.
  const row=p.locator('#message-copy-ordinary .stream-bubble');
  await row.scrollIntoViewIfNeeded();const box=await row.boundingBox();await p.mouse.click(box.x+box.width-3,box.y+box.height-3,{button:'right'});
  const menu=p.locator('.message-context-menu').filter({has:p.getByTestId('copy-message-menu')});await fits(p,menu,tag+' lower-right direct context menu fits');
  await menu.locator('.message-menu-more').click();await fits(p,menu,tag+' expanded emoji context menu fits');
  await p.setViewportSize({width:530,height:245});const small=await fits(p,menu,tag+' same open menu reclamps after narrow short resize');
  check(tag+' short menu scrolls rather than overflowing',small.scrollHeight>small.clientHeight&&small.overflow==='auto',small);
  await menu.getByTestId('copy-message-menu').scrollIntoViewIfNeeded();await menu.getByTestId('copy-message-menu').click();await p.waitForFunction(()=>window.__copied.length===1);check(tag+' clamped scroll menu still copies',await p.evaluate(()=>window.__copied[0]==='Ordinary final line'));
  await p.setViewportSize({width:cfg.width,height:cfg.height});await p.waitForTimeout(400);
  // In-call context menu now reaches the same safe-positioning and copy action.
  await p.locator('.stage-actions .stage-action').first().click();await p.locator('.call-stage').waitFor();await p.locator('.call-control--chat').click();await p.locator('.call-chat-panel').waitFor();
  await replyMotion(p,p.locator('.call-chat-panel'),tag+' in-call',cfg.reduced);const callComposer=p.locator('.call-chat-panel .composer-shell');const composeGeometry=await callComposer.evaluate(e=>{const r=e.getBoundingClientRect();const tools=[...e.querySelectorAll('.composer-tool,.composer-send,textarea')].map(n=>n.getBoundingClientRect());return tools.every(b=>b.x>=r.x-1&&b.right<=r.right+1&&b.y>=r.y-1&&b.bottom<=r.bottom+1);});check(tag+' five composer tools and send remain inside in-call composer',composeGeometry);
  await callComposer.locator('textarea').fill('Call scheduled fixture');await callComposer.locator('.composer-tool--schedule').click();const scheduledDialog=p.locator('.oc-dialog--schedule');await scheduledDialog.waitFor();check(tag+' call chat opens correct prefilled schedule without ending call',await scheduledDialog.locator('textarea').inputValue()==='Call scheduled fixture'&&await p.locator('.call-stage').isVisible());await scheduledDialog.locator('.oc-dialog__close').click();await scheduledDialog.waitFor({state:'hidden'});await callComposer.locator('textarea').fill('');
  const callRow=p.locator('.call-chat-panel #message-copy-ordinary .stream-bubble');await callRow.click({button:'right'});await fits(p,menu,tag+' lower in-call context menu fits');
  await p.setViewportSize({width:530,height:245});await fits(p,menu,tag+' in-call context menu fits after resize');await p.keyboard.press('Escape');await p.setViewportSize({width:cfg.width,height:cfg.height});await p.locator('.call-control--hangup').click();await p.locator('.call-stage').waitFor({state:'detached'});
  // Community context menu is a real portal: not clipped by the room scroller.
  await p.locator('.rail-item').filter({has:p.locator('svg.lucide-radio')}).click();await p.locator('.p2p-home').waitFor();await p.locator('.p2p-home input').fill('Synthetic menu room');await p.getByTestId('p2p-create').click();await p.getByTestId('p2p-tab-members').waitFor();
  const communityComposer=p.locator('.p2p-compose');await communityComposer.locator('input:not([type=file])').fill('Community scheduled fixture');const communityBounds=await communityComposer.evaluate(e=>{const r=e.getBoundingClientRect(),t=e.querySelector('.p2p-ttl-tool').getBoundingClientRect(),a=e.querySelector('.p2p-schedule-tool').getBoundingClientRect(),b=e.querySelector('button[type=submit]').getBoundingClientRect();return t.left>=r.left-1&&b.right<=r.right+1&&t.right<=a.left+1&&a.right<=b.left+1&&Math.abs(a.y-b.y)<8;});check(tag+' community timer, schedule and Send buttons fit without overlap',communityBounds);await communityComposer.locator('.p2p-schedule-tool').click();await scheduledDialog.waitFor();check(tag+' community opens schedule for exact room and draft',await scheduledDialog.locator('textarea').inputValue()==='Community scheduled fixture'&&(await scheduledDialog.innerText()).includes('Synthetic menu room'));await scheduledDialog.locator('.oc-dialog__close').click();await scheduledDialog.waitFor({state:'hidden'});check(tag+' cancelled scheduling preserves community draft',await communityComposer.locator('input:not([type=file])').inputValue()==='Community scheduled fixture');
  await communityComposer.locator('input:not([type=file])').fill('Disappearing synthetic text');await communityComposer.locator('.p2p-ttl-tool').click();const ttlPanel=p.locator('.p2p-ttl-panel');await ttlPanel.waitFor();await ttlPanel.locator('input[type=number]').fill('4');check(tag+' TTL custom value below minimum rejected',await ttlPanel.locator('.p2p-ttl-actions .is-selected').isDisabled());await ttlPanel.locator('input[type=number]').fill('5');await ttlPanel.locator('.p2p-ttl-actions .is-selected').click();check(tag+' active TTL disables file and scheduling actions',await communityComposer.locator('input[type=file]').isDisabled()&&await communityComposer.locator('.p2p-schedule-tool').isDisabled());
  await p.evaluate(()=>window.__ttlFail=true);await communityComposer.locator('button[type=submit]').click();await p.waitForFunction(()=>window.__ttlCalls.length===1);await p.locator('[role=alert]').filter({hasText:/Disappearing message delivery is unconfirmed|Доставка исчезающего сообщения не подтверждена/}).first().waitFor({state:'visible',timeout:8000});check(tag+' failed host acceptance preserves draft without ordinary fallback',await communityComposer.locator('input:not([type=file])').inputValue()==='Disappearing synthetic text'&&await p.getByTestId('p2p-message').filter({hasText:'Disappearing synthetic text'}).count()===0);await p.evaluate(()=>window.__ttlFail=false);await communityComposer.locator('button[type=submit]').click();const ttlMessage=p.getByTestId('p2p-message').filter({hasText:'Disappearing synthetic text'});await ttlMessage.waitFor();check(tag+' confirmed TTL has countdown and no ordinary copy action',await ttlMessage.locator('.p2p-ttl-badge').isVisible()&&await ttlMessage.getByTestId('p2p-copy-message').count()===0);await ttlMessage.locator('.p2p-msg-text').click({button:'right'});check(tag+' disappearing text opens no copy menu',await p.locator('.p2p-message-menu').count()===0);check(tag+' retry uses same signed occurrence identity',await p.evaluate(()=>window.__ttlCalls.length===2&&window.__ttlCalls[0].id===window.__ttlCalls[1].id));await ttlMessage.waitFor({state:'detached',timeout:12000});check(tag+' TTL removes message from visible history',await ttlMessage.count()===0);await p.locator('.p2p-compose input:not([type=file])').fill('Community context fixture');await p.locator('.p2p-compose button[type=submit]').click();
  const community=p.getByTestId('p2p-message').filter({hasText:'Community context fixture'});await community.locator('.p2p-msg-text').click({button:'right'});const cm=p.locator('.p2p-message-menu');await fits(p,cm,tag+' community context menu fits');await p.setViewportSize({width:530,height:245});await fits(p,cm,tag+' community portal remains within resized viewport');await cm.getByRole('menuitem',{name:/Copy message|Копировать сообщение/i}).click();await p.waitForFunction(()=>window.__copied.length===2);check(tag+' community right-click copies exact plain text',await p.evaluate(()=>window.__copied[1]==='Community context fixture'));
  check(tag+' no page errors',errors.length===0,errors);await ctx.close();
 }
 console.log('Windows polish checks passed:',n);
}finally{await browser.close();}