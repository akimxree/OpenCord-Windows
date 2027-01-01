// Live-only desktop message and surface motion; synthetic IPC, real browser animation events.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const URL = process.env.OPENCORD_URL || 'http://127.0.0.1:1420/';
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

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
  // Normal motion needs scrollable history, not a loaded-runner stress paint.
  const historyCount=location.search.includes('long-history=1')?47:16;
  for(let i=0;i<historyCount;i++)messages.push({id:'h'+i,senderId:i%2?'u-self':'u-sam',content:'Historical fixture message '+i,createdAt:iso(43-i*.5)});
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
  window.__mockCalls = [];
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
        case 'auth_restore': return location.search.includes('auth=1')?null:current;
        case 'messages_direct': return { conversationId: 'c-1', peer, messages };
        case 'messages_history': return args.before?[older]:messages;
        case 'messages_send': {const msg={id:'sent-'+(++window.__sendId),senderId:'u-self',content:args.content,createdAt:new Date().toISOString(),replyToMessageId:args.replyToMessageId};messages.push(msg);return msg;}
        case 'conversations_list':return [{conversationId:'c-1',peer,lastMessage:messages.at(-1),updatedAt:iso(1),pinned:true,clearedAt:null,pinnedMessageIds:['m1','old-pin']}];
        case 'conversation_preferences':return {pinned:true,clearedAt:null,pinnedMessageIds:['m1','old-pin']};
        case 'call_ice_config':return {iceServers:[]};
        case 'call_signal':return null;
        case 'attachments_list':return [];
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


const browser=await chromium.launch({executablePath:CHROME_PATH,headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});let n=0;
function check(label,ok,data){assert.ok(ok,label+' '+JSON.stringify(data??{}));console.log('PASS '+label);n++;}
const events=p=>p.evaluate(()=>window.__motionEvents);
const arrivals=async(p,id)=>(await events(p)).filter(e=>e.name==='oc-060-arrival'&&e.id==='message-'+id&&e.type==='animationstart');
async function paintReady(p){await p.bringToFront();await p.waitForFunction(()=>document.visibilityState==='visible'&&document.hasFocus());await p.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});}
async function waitArrival(p,id,reduced){await p.locator('#message-'+id).waitFor();if(!reduced){await p.waitForFunction(id=>window.__motionEvents.some(e=>e.id==='message-'+id&&e.name==='oc-060-arrival'&&e.type==='animationend'),id,{timeout:5000});const end=(await events(p)).filter(e=>e.id==='message-'+id&&e.name==='oc-060-arrival'&&e.type==='animationend');assert.equal(end.length,1,'one actual animation completion');assert.ok(Math.abs(end[0].elapsed-.15)<.02,'arrival duration remains about 150ms');}else await p.waitForTimeout(170);await p.waitForTimeout(100);}
const surfaceEvents=async(p,cl)=>(await events(p)).filter(e=>e.type==='animationstart'&&e.cls.split(' ').includes(cl)&&e.name.startsWith('oc-060-'));
const anchors=p=>p.evaluate(()=>{const selectors=['.icon-rail','.stage-header','.stage-scroll','.composer-zone'];return selectors.map(s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.x,r.y,r.width,r.height];});});
function same(a,b,t=.5){return a.every((r,i)=>r.every((v,j)=>Math.abs(v-b[i][j])<=t));}
const emit=async(p,id,content='new message',senderId='u-sam',type='message.created',stallMs=0)=>p.evaluate(({id,content,senderId,type,stallMs})=>{const msg={id,content,senderId,createdAt:new Date().toISOString(),reactions:[],receipts:[]};if(type==='message.created'&&!window.__history.some(m=>m.id===id))window.__history.push(msg);window.__emit('message-created',{event:type,conversationId:'c-1',message:msg});const start=performance.now();while(performance.now()-start<stallMs){}return performance.now()-start;},{id,content,senderId,type,stallMs});
try{for(const cfg of [{width:1284,height:755,locale:'en',reduced:false},{width:960,height:640,locale:'ru',reduced:true}]){const tag=cfg.width+'-'+cfg.locale;const ctx=await browser.newContext({viewport:{width:cfg.width,height:cfg.height},permissions:['microphone','camera'],reducedMotion:cfg.reduced?'reduce':'no-preference'});const p=await ctx.newPage();await p.addInitScript(mockTauri);await p.addInitScript(locale=>{localStorage.setItem('opencord.locale',locale);localStorage.setItem('opencord.notifyPromptDismissed','1');window.__motionEvents=[];for(const type of ['animationstart','animationend','animationcancel'])document.addEventListener(type,e=>window.__motionEvents.push({type,name:e.animationName,id:e.target.closest('article')?.id||'',cls:typeof e.target.className==='string'?e.target.className:'',elapsed:e.elapsedTime}),true);},cfg.locale);await p.goto(URL+'?platform=desktop');await p.locator('.stream-message').first().waitFor();await paintReady(p);
check(tag+' initial history never animates per message',!(await events(p)).some(e=>e.id && e.type==='animationstart'));
const scroll=p.locator('.stage-scroll');check(tag+' normal fixture remains genuinely scrollable',await scroll.evaluate(e=>e.scrollHeight>e.clientHeight+150));
await scroll.evaluate(e=>e.scrollTop=0);await paintReady(p);const before=await anchors(p);await emit(p,'receive-1','Live peer message');await waitArrival(p,'receive-1',cfg.reduced);const after=await anchors(p);check(tag+' received message animates exactly once or skips in reduced motion',(await arrivals(p,'receive-1')).length===(cfg.reduced?0:1));check(tag+' no scroll or anchor movement while reading older messages',same(before,after)&&await scroll.evaluate(e=>e.scrollTop<2),{before,after});
await emit(p,'receive-1','Edited live message','u-sam','message.updated');await emit(p,'receive-1','Duplicate live message');await p.evaluate(()=>window.__emit('message-action-event',{event:'message.reaction_added',messageId:'receive-1',userId:'u-sam',emoji:'👍'}));await p.waitForTimeout(250);check(tag+' duplicates, edits and reactions don’t replay arrival',(await arrivals(p,'receive-1')).length===(cfg.reduced?0:1));
await p.evaluate(()=>{window.__history.push({id:'refetched-only',senderId:'u-sam',content:'History reconciliation only',createdAt:new Date(Date.now()-86400000).toISOString()});window.__emit('ws-status','connected');});await p.locator('#message-refetched-only').waitFor();await paintReady(p);await p.waitForTimeout(200);check(tag+' reconnect history refetch never animates',!(await events(p)).some(e=>e.id==='message-refetched-only'&&e.type==='animationstart'));
const text=p.locator('.composer-shell textarea');await text.fill('Sent live fixture');await paintReady(p);await p.locator('.composer-send').click();await waitArrival(p,'sent-1',cfg.reduced);check(tag+' sent message animates exactly once or skips in reduced motion',(await arrivals(p,'sent-1')).length===(cfg.reduced?0:1));await emit(p,'sent-1','Sent live fixture','u-self');await p.waitForTimeout(250);check(tag+' echo does not replay sent animation',(await arrivals(p,'sent-1')).length===(cfg.reduced?0:1));
const rail=p.locator('.icon-rail'),friend=rail.locator('.rail-item').filter({has:p.locator('svg.lucide-users')}),chat=rail.locator('.rail-item').filter({has:p.locator('svg.lucide-message-circle')});const railBefore=await chat.boundingBox();await friend.click();await p.locator('.friends-view').waitFor();await p.waitForTimeout(250);check(tag+' section opening uses one modest fade or reduced motion',(await surfaceEvents(p,'friends-view')).length===(cfg.reduced?0:1));await p.locator('.friends-view .feature-close').click();await scroll.waitFor();await p.waitForTimeout(250);const railAfter=await chat.boundingBox();check(tag+' section return preserves stationary chat rail and no old arrival replay',same([[railBefore.x,railBefore.y,railBefore.width,railBefore.height]],[[railAfter.x,railAfter.y,railAfter.width,railAfter.height]])&&(await arrivals(p,'receive-1')).length===(cfg.reduced?0:1));
await rail.locator('.rail-item').filter({has:p.locator('svg.lucide-settings-2')}).click();await p.locator('.oc-dialog--av').waitFor();await p.waitForTimeout(250);check(tag+' settings dialog has modest opening animation, no blur',(await surfaceEvents(p,'oc-dialog')).length===(cfg.reduced?0:1)&&await p.locator('.oc-modal-backdrop').evaluate(e=>getComputedStyle(e).backdropFilter==='none'));await p.keyboard.press('Escape');await p.locator('.oc-dialog--av').waitFor({state:'detached'});
await p.locator('.stage-actions .stage-action').first().click();await p.locator('.video-call-panel').waitFor();await p.waitForTimeout(260);check(tag+' outgoing call entrance fade runs once or skips',(await surfaceEvents(p,'call-stage')).length===(cfg.reduced?0:1));const dock=p.locator('.video-call-dock');const d=await dock.boundingBox();await p.waitForTimeout(350);const d2=await dock.boundingBox();check(tag+' call dock remains anchored after entrance',same([[d.x,d.y,d.width,d.height]],[[d2.x,d2.y,d2.width,d2.height]]));
await p.locator('.call-control--chat').click();await p.locator('.call-chat-panel').waitFor();await p.waitForTimeout(250);await paintReady(p);await emit(p,'call-receive','In-call peer message');await waitArrival(p,'call-receive',cfg.reduced);check(tag+' new in-call chat message animates once',(await arrivals(p,'call-receive')).length===(cfg.reduced?0:1));await p.locator('.call-control--chat').click();await p.locator('.call-chat-panel').waitFor({state:'detached'});await p.locator('.call-control--chat').click();await p.locator('.call-chat-panel').waitFor();await p.waitForTimeout(250);check(tag+' reopening call chat does not replay arrivals',(await arrivals(p,'call-receive')).length===(cfg.reduced?0:1));await p.locator('.call-control--hangup').click();await p.locator('.video-call-panel').waitFor({state:'detached'});await p.evaluate(()=>window.__emit('call-event',{event:'call.signal',callId:'incoming-fixture',conversationId:'c-1',fromUserId:'u-sam',targetUserId:'u-self',signalType:'invite',payload:{media:'audio'}}));await p.locator('.call-control--incoming-accept').waitFor();await p.waitForTimeout(200);check(tag+' incoming call entrance fade runs only on opening',(await surfaceEvents(p,'call-stage')).length===(cfg.reduced?0:2));await p.locator('.call-control--incoming-reject').click();await p.locator('.video-call-panel').waitFor({state:'detached'});
check(tag+' arrival class is cleaned up',await p.locator('.oc-message-arrival').count()===0);await ctx.close();}
 // Independent long-history stress path: a delayed first paint beyond the intentional
 // stale-marker horizon must not replay old animation after the renderer resumes.
 const stalledContext=await browser.newContext({viewport:{width:1284,height:755},reducedMotion:'no-preference'});const stalled=await stalledContext.newPage();
 await stalled.addInitScript(mockTauri);await stalled.addInitScript(()=>{localStorage.setItem('opencord.locale','en');localStorage.setItem('opencord.notifyPromptDismissed','1');window.__motionEvents=[];for(const type of ['animationstart','animationend','animationcancel'])document.addEventListener(type,e=>window.__motionEvents.push({type,name:e.animationName,id:e.target.closest('article')?.id||'',elapsed:e.elapsedTime}),true);});
 await stalled.goto(URL+'?platform=desktop&long-history=1');await stalled.locator('.stream-message').first().waitFor();await paintReady(stalled);const stalledScroll=stalled.locator('.stage-scroll');
 check('stalled fixture keeps original long scrollable history',await stalled.locator('.stream-message').count()===50&&await stalledScroll.evaluate(e=>e.scrollHeight>e.clientHeight+150));
 await stalledScroll.evaluate(e=>e.scrollTop=0);await paintReady(stalled);const stalledBefore=await anchors(stalled);
 const elapsed=await emit(stalled,'stalled-1','Delayed live fixture','u-sam','message.created',680);await stalled.locator('#message-stalled-1').waitFor();await paintReady(stalled);await stalled.waitForTimeout(250);
 const motion=async id=>(await events(stalled)).filter(e=>e.id==='message-'+id&&e.name==='oc-060-arrival');const staticRow=id=>stalled.locator('#message-'+id+' .stream-message-body').evaluate(e=>!e.classList.contains('oc-message-arrival')&&getComputedStyle(e).animationName==='none'&&getComputedStyle(e).transform==='none'&&e.getAnimations().length===0);
 const firstMotion=await motion('stalled-1'),starts=firstMotion.filter(e=>e.type==='animationstart'),ends=firstMotion.filter(e=>e.type==='animationend');
 // The timer and renderer can resume in either order; a single initial 150ms
 // arrival is allowed, but after settling no stale animation or marker remains.
 check('deliberately stalled paint past 600ms settles static after at most one arrival',elapsed>=680&&(firstMotion.length===0||(starts.length===1&&ends.length===1&&firstMotion.length===2&&Math.abs(ends[0].elapsed-.15)<.02))&&await staticRow('stalled-1'),{elapsed,firstMotion});
 check('stalled arrival preserves reading position and geometry',same(stalledBefore,await anchors(stalled))&&await stalledScroll.evaluate(e=>e.scrollTop<2));
 await emit(stalled,'stalled-1','Duplicate delayed live fixture');await emit(stalled,'stalled-1','Edited delayed live fixture','u-sam','message.updated');await stalled.evaluate(()=>{window.__emit('message-action-event',{event:'message.reaction_added',messageId:'stalled-1',userId:'u-sam',emoji:'👍'});window.__emit('message-action-event',{event:'message.receipt_updated',messageId:'stalled-1',recipientId:'u-self',readAt:new Date().toISOString()});});await stalled.waitForTimeout(250);
 check('delayed duplicate, edit, receipt and reaction never replay expired motion',(await motion('stalled-1')).length===firstMotion.length&&await staticRow('stalled-1')&&await stalled.locator('.oc-message-arrival').count()===0);
 // With the chat hidden while the original long history remains, the marker
 // timer can expire normally. Reopening must never animate a stale arrival.
 await stalled.locator('.icon-rail .rail-item').filter({has:stalled.locator('svg.lucide-users')}).click();await stalled.locator('.friends-view').waitFor();await stalledScroll.waitFor({state:'hidden',timeout:5000});await emit(stalled,'hidden-1','Arrival while chat hidden');await stalled.waitForTimeout(700);await paintReady(stalled);
 await stalled.locator('.friends-view .feature-close').click();await stalled.locator('#message-hidden-1').waitFor();await paintReady(stalled);await stalled.waitForTimeout(250);
 check('reopening long chat after marker expiry renders hidden arrival static without animation',(await motion('hidden-1')).length===0&&await staticRow('hidden-1')&&same(stalledBefore,await anchors(stalled)));
 await emit(stalled,'hidden-1','Duplicate hidden arrival');await stalled.waitForTimeout(250);check('reopened stale arrival never replays',(await motion('hidden-1')).length===0&&await staticRow('hidden-1')&&await stalled.locator('.oc-message-arrival').count()===0);
 await stalledContext.close();console.log('Motion regression checks passed:',n);}finally{await browser.close();}
