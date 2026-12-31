// OpenCord v4 checks — Friends / Notifications screens and the Account window.
// Run against the Vite dev server (npm run dev) with the seeded Tauri IPC mock.
//
//   npm run test:ui:views

import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const URL = process.env.OPENCORD_URL || 'http://127.0.0.1:1420/';
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = path.resolve(process.env.OPENCORD_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(),'opencord-audit-052-')));
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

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
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  const callbacks = new Map();
  const events = new Map();
  let nextId = 1;
  window.__emit = (event, payload) => {
    const id = events.get(event);
    const cb = callbacks.get(id);
    if (cb) cb({ event, id, payload });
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
        case 'messages_history': return [];
        case 'conversations_list':return [{conversationId:'c-1',peer,lastMessage:messages.at(-1),updatedAt:iso(1),pinned:true,clearedAt:null,pinnedMessageIds:['m1','old-pin']}];
        case 'conversation_preferences':return {pinned:true,clearedAt:null,pinnedMessageIds:['m1','old-pin']};
        case 'call_ice_config':return {iceServers:[]};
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
        case 'plugin:event|listen': events.set(args.event, args.handler); return args.handler;
        default: return null;
      }
    },
  };
}


const browser=await chromium.launch({executablePath:CHROME_PATH,headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});let n=0;
function check(label,ok){assert.ok(ok,label);console.log('PASS '+label);n++;}
const luminance=hex=>{const values=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*values[0]+.7152*values[1]+.0722*values[2];};const contrast=(a,b)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
const color=(page,selector)=>page.locator(selector).first().evaluate(e=>getComputedStyle(e).color);
const bg=(page,selector)=>page.locator(selector).first().evaluate(e=>getComputedStyle(e).backgroundColor);
const anchors=async p=>{const h=await p.locator('.stage-header').boundingBox(),c=await p.locator('.composer-zone').boundingBox();return {hy:h.y,cy:c.y+c.height};};
try{
 for(const c of [{width:960,height:640,locale:'ru',reducedMotion:'reduce'},{width:1440,height:900,locale:'en',reducedMotion:'no-preference'}]){
  const tag=c.width+'-'+c.locale;const ctx=await browser.newContext({viewport:{width:c.width,height:c.height},permissions:['microphone','camera'],reducedMotion:c.reducedMotion});const p=await ctx.newPage();await p.addInitScript(mockTauri);await p.addInitScript(locale=>{localStorage.setItem('opencord.locale',locale);localStorage.setItem('opencord.notifyPromptDismissed','1');},c.locale);await p.goto(URL+'?platform=desktop');await p.locator('.stream-message').first().waitFor();await p.waitForTimeout(300);
  const tokens=await p.evaluate(()=>{const s=getComputedStyle(document.documentElement);return Object.fromEntries(['canvas','surface','raised','border','blue','bubble-own','text-strong','text-secondary','text-muted','action','action-text'].map(k=>[k,s.getPropertyValue('--oc-'+k).trim()]));});
  check(tag+' exact shared orbital palette and readable text contrast',tokens.canvas==='#080a0f'&&tokens.surface==='#11151d'&&tokens.raised==='#171d29'&&tokens.border==='#293447'&&tokens.blue==='#82a7ff'&&tokens['bubble-own']==='#263b63'&&contrast(tokens['text-strong'],tokens.surface)>7&&contrast(tokens['text-muted'],tokens.raised)>4.5&&contrast(tokens['action-text'],tokens.action)>7);
  check(tag+' visible outgoing bubble and neutral disabled composer',await bg(p,'.stream-message--mine .stream-bubble')==='rgb(38, 59, 99)'&&await bg(p,'.composer-send')==='rgb(32, 41, 56)');
  const text=p.locator('.composer-shell textarea').first();await text.fill('Fixture');await p.waitForFunction(()=>getComputedStyle(document.querySelector('.composer-send')).backgroundColor==='rgb(240, 243, 249)');check(tag+' enabled composer uses white primary action',await p.locator('.composer-send').first().isEnabled()&&await bg(p,'.composer-send')==='rgb(240, 243, 249)');await text.fill('');
  check(tag+' self and peer online vector glyph color remains green',await color(p,'.footer-user .oc-status-glyph')==='rgb(61, 220, 132)'&&await color(p,'.stage-presence .oc-status-glyph')==='rgb(61, 220, 132)');
  const before=await anchors(p);
  // Repeated fast navigation preserves the independently anchored chat header and composer.
  for(let i=0;i<3;i++){await p.locator('.rail-item').filter({has:p.locator('svg.lucide-users')}).click();await p.locator('.friends-view .feature-close').click();}
  await p.waitForTimeout(c.reducedMotion==='reduce'?20:350);const after=await anchors(p);check(tag+' rapid back navigation preserves header and composer anchors',Math.abs(before.hy-after.hy)<=2&&Math.abs(before.cy-after.cy)<=2);
  await p.locator('.rail-item').filter({has:p.locator('svg.lucide-users')}).click();const q=p.locator('.friends-qr-actions button');const a=await q.first().boundingBox(),b=await q.last().boundingBox();check(tag+' QR actions remain equal and aligned',Math.abs(a.width-b.width)<=2&&Math.abs(a.y-b.y)<=2&&Math.abs(a.height-b.height)<=2);await p.locator('.friends-view .feature-close').click();
  await p.locator('.rail-item').filter({has:p.locator('svg.lucide-settings-2')}).click();const dialog=p.locator('.oc-dialog--av');await dialog.waitFor();const filter=await p.locator('.oc-modal-backdrop').evaluate(e=>getComputedStyle(e).backdropFilter);check(tag+' opaque AV dialog avoids live background blur',filter==='none');
  const range=dialog.locator('input[type=range]').first();for(let i=0;i<30&&!await range.evaluate(e=>document.activeElement===e);i++)await p.keyboard.press('Tab');await p.keyboard.press('ArrowLeft');const progress=await range.evaluate(e=>({value:Number(e.value),fill:e.style.getPropertyValue('--oc-range-progress'),focus:document.activeElement===e,visible:e.matches(':focus-visible'),outline:getComputedStyle(e).outlineStyle,shadow:getComputedStyle(e).boxShadow}));console.log('RANGE',tag,progress);check(tag+' keyboard slider updates exact blue-fill percentage without losing focus',progress.value<1&&Math.abs(parseFloat(progress.fill)-progress.value*100)<.01&&progress.focus&&progress.visible&&(progress.outline!=='none'||progress.shadow!=='none')); await p.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
  await ctx.close();
  const authCtx=await browser.newContext({viewport:{width:c.width,height:c.height},reducedMotion:c.reducedMotion});const auth=await authCtx.newPage();await auth.addInitScript(mockTauri);await auth.addInitScript(locale=>localStorage.setItem('opencord.locale',locale),c.locale);await auth.goto(URL+'?auth=1');await auth.locator('.auth-card').waitFor();
  const word=await auth.locator('.auth-screen').evaluate(e=>{const a=getComputedStyle(e,'::before'),b=getComputedStyle(e,'::after');return{word:a.content,pointer:a.pointerEvents,animation:a.animationName,arc:b.animationName};});check(tag+' static noninteractive login wordmark and arc',word.word.includes('OpenCord')&&word.pointer==='none'&&word.animation==='none'&&word.arc==='none');
  await auth.locator('input[autocomplete=username]').fill('fixture');await auth.locator('input[autocomplete=current-password]').fill('fixture-password');check(tag+' keyboard/form input remains usable',await auth.locator('.auth-submit').isEnabled());await auth.locator('.auth-switch').last().click();await auth.locator('.auth-foot').scrollIntoViewIfNeeded();const rect=await auth.locator('.auth-foot').boundingBox();check(tag+' registration footer reachable at available height',rect.y>=0&&rect.y+rect.height<=c.height+2);await authCtx.close();
 }
 console.log('Orbital redesign checks passed:',n);
}finally{await browser.close();}
