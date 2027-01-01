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
  for(let i=0;i<47;i++)messages.push({id:'h'+i,senderId:i%2?'u-self':'u-sam',content:'Historical fixture message '+i,createdAt:iso(43-i*.5)});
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
const clear=p=>p.evaluate(()=>window.__surfaceMotion=[]);
const records=(p,cls,name)=>p.evaluate(({cls,name})=>window.__surfaceMotion.filter(e=>e.cls.split(' ').includes(cls)&&e.name===name),{cls,name});
async function verify(p,cls,name,reduced,tag,translate=true){await p.waitForTimeout(360);const ev=await records(p,cls,name);const begin=ev.find(e=>e.type==='animationstart'),end=ev.find(e=>e.type==='animationend'),first=ev.find(e=>e.opacity<.65&&(!translate||e.y>=2));const ok=reduced?ev.length===0:ev.filter(e=>e.type==='animationstart').length===1&&ev.filter(e=>e.type==='animationend').length===1&&!!first&&begin.duration>=.2&&begin.duration<=.25&&end.opacity>.98&&Math.abs(end.y)<.2;check(tag+' actual '+cls+' '+(reduced?'reduced motion':'visible entry start/end'),ok,ev);if(!reduced)console.log('SURFACE SAMPLE',cls,{opacity:first.opacity,offsetY:first.y,duration:begin.duration,endOpacity:end.opacity,endY:end.y});}
const bounds=p=>p.evaluate(()=>Object.fromEntries(['.icon-rail','.stage-header','.composer-zone'].map(sel=>{const r=document.querySelector(sel).getBoundingClientRect();return[sel,[r.x,r.y,r.width,r.height]];})));
const close=async p=>{await p.keyboard.press('Escape');await p.locator('.oc-dialog').waitFor({state:'detached'});};
try{for(const cfg of [{width:1284,height:755,locale:'en',reduced:false},{width:960,height:640,locale:'ru',reduced:true}]){const tag=cfg.width+'-'+cfg.locale;const ctx=await browser.newContext({viewport:{width:cfg.width,height:cfg.height},permissions:['microphone','camera'],reducedMotion:cfg.reduced?'reduce':'no-preference'});const p=await ctx.newPage();await p.addInitScript(mockTauri);await p.addInitScript(locale=>{localStorage.setItem('opencord.locale',locale);localStorage.setItem('opencord.notifyPromptDismissed','1');window.__surfaceMotion=[];for(const type of ['animationstart','animationend'])document.addEventListener(type,e=>{if(!e.animationName.startsWith('oc-060-'))return;const s=getComputedStyle(e.target);window.__surfaceMotion.push({type,name:e.animationName,cls:typeof e.target.className==='string'?e.target.className:'',opacity:Number(s.opacity),y:s.transform==='none'?0:new DOMMatrixReadOnly(s.transform).m42,duration:parseFloat(s.animationDuration)});},true);const sample=()=>{for(const a of document.getAnimations()){const e=a.effect?.target;if(!(e instanceof HTMLElement)||!a.animationName?.startsWith('oc-060-'))continue;const s=getComputedStyle(e);window.__surfaceMotion.push({type:'frame',name:a.animationName,cls:e.className,opacity:Number(s.opacity),y:s.transform==='none'?0:new DOMMatrixReadOnly(s.transform).m42,duration:parseFloat(s.animationDuration)});}requestAnimationFrame(sample);};requestAnimationFrame(sample);},cfg.locale);await p.goto(URL+'?platform=desktop');await p.locator('.stream-message').first().waitFor();await p.waitForTimeout(300);const rail=p.locator('.icon-rail');const select=icon=>rail.locator('.rail-item').filter({has:p.locator('svg.lucide-'+icon)});const initial=await bounds(p);
const profile=p.locator('.stage-profile-trigger');check(tag+' one accessible profile target, no duplicate Info icon',await profile.count()===1&&await profile.getAttribute('aria-haspopup')==='dialog'&&await profile.locator('button').count()===0&&await p.locator('.stage-header svg.lucide-info').count()===1&&await p.locator('[aria-controls="oc-details-panel"]').count()===1);await clear(p);await profile.locator('.stage-avatar').click();await p.locator('.oc-dialog--peer').waitFor();await verify(p,'oc-dialog--peer','oc-060-dialog-in',cfg.reduced,tag);await close(p);check(tag+' avatar opens peer profile and Escape restores profile trigger',await profile.evaluate(e=>document.activeElement===e));
await clear(p);await profile.locator('.stage-peer-name').click();await p.locator('.oc-dialog--peer').waitFor();await verify(p,'oc-dialog--peer','oc-060-dialog-in',cfg.reduced,tag);await close(p);
await clear(p);await profile.focus();await p.keyboard.press('Enter');await p.locator('.oc-dialog--peer').waitFor();await verify(p,'oc-dialog--peer','oc-060-dialog-in',cfg.reduced,tag);await close(p);check(tag+' keyboard Enter opens peer profile, focus restored',await profile.evaluate(e=>document.activeElement===e));
const avatar=p.locator('.stream-message:not(.stream-message--mine) .stream-avatar-trigger').last();await avatar.scrollIntoViewIfNeeded();await clear(p);await avatar.click();await p.locator('.oc-dialog--peer').waitFor();await verify(p,'oc-dialog--peer','oc-060-dialog-in',cfg.reduced,tag);await close(p);
await clear(p);await p.locator('.footer-user').click();await p.locator('.oc-dialog--account').waitFor();await verify(p,'oc-dialog--account','oc-060-dialog-in',cfg.reduced,tag);await close(p);
for(const [icon,cls,sel] of [['users','friends-view','.friends-view'],['bell','notifications-view','.notifications-view'],['radio','p2p-panel','.p2p-panel'],['radio','p2p-panel','.p2p-panel']]){await clear(p);await select(icon).click();await p.locator(sel).waitFor();await verify(p,cls,'oc-060-panel-enter',cfg.reduced,tag);await clear(p);if(icon==='radio')await p.getByTestId('p2p-back-chat').click();else await p.locator(sel+' .feature-close').click();await p.locator('.stage-scroll').waitFor();await verify(p,'message-stream','oc-060-panel-enter',cfg.reduced,tag);check(tag+' no old message arrivals on section return',!(await p.evaluate(()=>window.__surfaceMotion)).some(e=>e.name==='oc-060-arrival'));}
for(const icon of ['download','shield-check','settings-2']){await clear(p);await select(icon).click();await p.locator('.oc-dialog').waitFor();await verify(p,'oc-dialog','oc-060-dialog-in',cfg.reduced,tag);await close(p);}
await p.locator('.stage-actions .stage-action').first().click();await p.locator('.call-stage').waitFor();await p.waitForTimeout(250);await p.locator('.call-control--chat').click();await p.locator('.call-chat-panel').waitFor();await p.waitForTimeout(250);const ca=p.locator('.call-chat-panel .stream-avatar-trigger').last();await ca.scrollIntoViewIfNeeded();await clear(p);await ca.click();await p.locator('.oc-dialog--peer').waitFor();await verify(p,'oc-dialog--peer','oc-060-dialog-in',cfg.reduced,tag);await close(p);await p.locator('.call-control--hangup').click();await p.locator('.call-stage').waitFor({state:'detached'});await p.waitForTimeout(300);
await clear(p);for(let i=0;i<2;i++){await select('users').click();await p.locator('.friends-view').waitFor();await p.locator('.friends-view .feature-close').click();await p.locator('.stage-scroll').waitFor();}await p.waitForTimeout(700);check(tag+' rapid back cancels pending entrance and leaves no stale animation state',await p.locator('[data-entrance]').count()===0&&!(await p.evaluate(()=>window.__surfaceMotion)).some(e=>e.name==='oc-060-arrival'));const final=await bounds(p);check(tag+' rail/header/composer return to unchanged geometry',Object.keys(initial).every(key=>initial[key].every((v,i)=>Math.abs(v-final[key][i])<1.1)),{initial,final});await ctx.close();}console.log('Visible surface/profile checks passed:',n);}finally{await browser.close();}
