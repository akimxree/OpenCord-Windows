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


fs.mkdirSync(SHOTS,{recursive:true});
const fakeDir=fs.mkdtempSync(path.join(os.tmpdir(),'opencord-windows-recording-'));
const cameraFile=path.join(fakeDir,'camera-720p30.y4m');const fd=fs.openSync(cameraFile,'w');try{fs.writeSync(fd,'YUV4MPEG2 W1280 H720 F30:1 Ip A1:1 C420jpeg\n');const frame=Buffer.alloc(1280*720*3/2,128);for(let n=0;n<10;n++){for(let y=0;y<720;y++)for(let x=0;x<1280;x++)frame[y*1280+x]=36+(((x+n*7)^(y*5))%180);fs.writeSync(fd,'FRAME\n');fs.writeSync(fd,frame);}}finally{fs.closeSync(fd);}
const browser=await chromium.launch({executablePath:CHROME_PATH,headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-video-capture='+cameraFile]});
const report=[];
async function shot(page,label){
 await page.waitForTimeout(170);
 await page.screenshot({path:path.join(SHOTS,label+'.png')});
 const findings=await page.evaluate(()=>{
  const visible=e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&Number(cs.opacity)>0&&r.bottom>0&&r.top<innerHeight;};
  return Array.from(document.querySelectorAll('button,input,select,textarea')).filter(visible).map(e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return {label:(e.getAttribute('aria-label')||e.title||e.textContent||e.className).trim().slice(0,70),cls:e.className,x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),background:cs.backgroundColor,appearance:cs.appearance,scroll:e.scrollWidth>e.clientWidth+3};}).filter(r=>r.x<0||r.x+r.w>innerWidth+2||r.scroll||(/rgb\((?:192|239|240), (?:192|239|240), (?:192|239|240)\)/.test(r.background)&&r.appearance==='auto'));
 });
 report.push({label,findings});console.log(label,JSON.stringify(findings));
}
async function close(page){await page.locator('.oc-dialog__close').last().click();}
try{

 // Regression checks for reported Windows 0.5.2 layouts, including exact viewport sizes.
 const layoutErrors=[];
 for(const [w,h,locale] of [[960,640,'ru'],[1085,775,'ru'],[1466,815,'ru'],[1920,1080,'en']]){
  const context=await browser.newContext({viewport:{width:w,height:h},permissions:['microphone','camera'],reducedMotion:'reduce'});
  const page=await context.newPage();await page.addInitScript(mockTauri);await page.addInitScript(locale=>{localStorage.setItem('opencord.locale',locale);localStorage.setItem('opencord.notifyPromptDismissed','1');localStorage.setItem('opencord.call.chatWidth','416');},locale);
  await page.goto(URL+'?platform=desktop');await page.locator('.stream-message').first().waitFor();
  await page.locator('.rail-item').filter({has:page.locator('svg.lucide-users')}).click();await page.locator('.friends-view').waitFor();
  const search=await page.locator('.friends-search-panel').boundingBox(),qr=await page.locator('.friends-qr-actions').boundingBox(),first=await page.locator('.friends-qr-actions button').first().boundingBox(),last=await page.locator('.friends-qr-actions button').last().boundingBox();
  const qrOK=Math.abs(search.x-qr.x)<=2&&Math.abs(qr.x-first.x)<=2&&Math.abs(first.width-last.width)<=2&&Math.abs(first.height-last.height)<=2&&Math.abs(first.y-last.y)<=2&&last.x+last.width<=search.x+search.width+2;
  console.log('QR layout', w, JSON.stringify({search,qr,first,last,ok:qrOK}));if(!qrOK)layoutErrors.push('QR symmetry and alignment at '+w);
  await shot(page,w+'-regression-qr');await page.locator('.friends-qr-actions button').first().click();await page.locator('.friend-qr').waitFor();await close(page);await page.locator('.friends-qr-actions button').last().click();await page.getByRole('dialog').waitFor();await close(page);
  await page.locator('.friends-view .feature-close').click();await page.locator('.stage-actions .stage-action').first().click();await page.locator('.video-call-panel').waitFor();await page.locator('.call-control--chat').click();await page.locator('.call-chat-panel').waitFor();
  const resize=page.locator('.call-chat-resizer');
  for(const size of ['default','Home','End']){
   if(size!=='default'){await resize.focus();await resize.press(size);}
   await page.waitForTimeout(100);
   const p=await page.locator('.call-chat-panel').boundingBox(),z=await page.locator('.call-chat-panel .composer-zone').boundingBox(),s=await page.locator('.call-chat-panel .composer-shell').boundingBox(),t=await page.locator('.call-chat-panel textarea').boundingBox(),send=await page.locator('.call-chat-panel .composer-send').boundingBox(),tools=await page.locator('.call-chat-panel .composer-tools').boundingBox();
   const ok=Math.abs(z.width-p.width)<=4&&Math.abs(z.x-p.x)<=2&&s.width>=p.width-26&&t.width>=Math.min(105,p.width-65)&&t.x>=s.x-1&&send.x+send.width<=s.x+s.width+1&&t.x+t.width<=send.x+1&&tools.x>=s.x-1&&tools.x+tools.width<=s.x+s.width+1&&s.y+s.height<=p.y+p.height+1&&(p.width>=392?(Math.abs(t.y-send.y)<=2&&tools.x+tools.width<=t.x+1&&s.height<=58):(tools.y+tools.height<=t.y+1&&s.height<=92));
   console.log('Call composer layout',w,size,JSON.stringify({p,z,s,t,send,tools,ok}));if(!ok)layoutErrors.push('call composer at '+w+' '+size);
   await page.locator('.call-chat-panel textarea').fill('Regression message');assert(await page.locator('.call-chat-panel .composer-send').isEnabled());await page.locator('.call-chat-panel textarea').fill('');
   await shot(page,w+'-regression-call-'+size);
  }
  await context.close();
 }
 assert.deepEqual(layoutErrors,[],'Reported layout regressions');

 for(const [w,h,locale] of (process.env.OPENCORD_LAYOUT_ONLY ? [] : [[960,640,'ru'],[1284,755,'en'],[1920,1080,'en']]).filter(v=>!process.env.OPENCORD_AUDIT_WIDTH||v[0]===Number(process.env.OPENCORD_AUDIT_WIDTH))){
  const context=await browser.newContext({viewport:{width:w,height:h},permissions:['microphone','camera'],reducedMotion:'reduce'});
  const page=await context.newPage();await page.addInitScript(mockTauri);await page.addInitScript(()=>{const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);const Recorder=window.MediaRecorder;window.mediaAudit={requests:[],streams:[],recorder:[]};navigator.mediaDevices.getUserMedia=async constraints=>{window.mediaAudit.requests.push(constraints);const stream=await get(constraints);window.mediaAudit.streams.push(stream);return stream;};window.MediaRecorder=class extends Recorder{constructor(stream,options){super(stream,options);window.mediaAudit.recorder.push(options);}};});await page.addInitScript(locale=>{localStorage.setItem('opencord.locale',locale);localStorage.setItem('opencord.notifyPromptDismissed','1');},locale);
  const label=w+'-'+locale;
  await page.goto(URL+'?platform=desktop');await page.locator('.stream-message').first().waitFor();
  await page.getByText('Historical pinned message').waitFor();
  const pin=await page.locator('.pinned-message-list').boundingBox(),history=await page.locator('.stage-scroll').boundingBox();assert(pin.y+pin.height<=history.y+2,'Pins must precede scrollable history');assert.equal(await page.locator('.pinned-message-row').count(),2);await shot(page,label+'-chat');
  await page.locator('.stage-actions .stage-action').filter({has:page.locator('svg.lucide-paperclip')}).click();await page.locator('.gallery-item').first().waitFor();assert.equal(await page.locator('.gallery-item').count(),1);await page.locator('.gallery-more').click();await page.getByText('Archived project file.pdf').waitFor();assert.equal(await page.locator('.gallery-item').count(),3);await shot(page,label+'-gallery');await page.locator('.gallery-item').first().locator('button').first().click();await page.locator('.gallery-preview img').waitFor();await shot(page,label+'-gallery-preview');await close(page);
  const details=page.locator('.stage-action[aria-controls="oc-details-panel"]');if(await details.getAttribute('aria-expanded')!=='true')await details.click();await page.locator('#oc-details-panel .context-header .plain-icon').waitFor();await shot(page,label+'-details');await page.locator('#oc-details-panel .context-header .plain-icon').click();
  if(!await page.locator('.footer-user').isVisible())await page.locator('.stage-conversations').click();await page.locator('.footer-user').click();await page.locator('.oc-dialog--account').waitFor();await shot(page,label+'-account');await page.locator('.account-link').first().click();await page.getByRole('dialog').waitFor();await shot(page,label+'-password');await close(page);
  await page.locator('.footer-user').click();await page.locator('.oc-dialog--account').waitFor();await page.locator('button.account-link').nth(2).click();await page.getByRole('dialog').waitFor();await shot(page,label+'-transfer');await close(page);
  await page.locator('.rail-item').filter({has:page.locator('svg.lucide-settings-2')}).click();await page.locator('.oc-dialog--av').waitFor();await shot(page,label+'-settings');await close(page);
  await page.locator('.rail-item').filter({has:page.locator('svg.lucide-users')}).click();await page.locator('.friends-view').waitFor();await shot(page,label+'-friends');await page.locator('.friends-search-panel input').fill('ada');await page.locator('.friends-search-panel input').press('Enter');await page.getByText('Ada Lovelace').waitFor();await shot(page,label+'-friend-search');await page.locator('.friends-tabs button').nth(1).click();await shot(page,label+'-friend-requests');
  await page.locator('.friends-qr-actions button').first().click();await page.locator('.friend-qr').waitFor();await shot(page,label+'-qr');await close(page);
  await page.locator('.friends-qr-actions button').last().click();await page.getByRole('dialog').waitFor();await shot(page,label+'-qr-scan');await close(page);await page.locator('.friends-view .feature-close').click();
  await page.locator('.rail-item').filter({has:page.locator('svg.lucide-bell')}).click();await page.locator('.notifications-view').waitFor();await shot(page,label+'-notifications');await page.locator('.notifications-view .feature-close').click();
  await page.locator('.stage-id-text .plain-icon').click();await page.getByRole('dialog').waitFor();await shot(page,label+'-peer');await close(page);
  await page.locator('.rail-item').filter({has:page.locator('svg.lucide-shield-check')}).click();await page.getByRole('dialog').waitFor();await shot(page,label+'-security');await close(page);
  await page.locator('.rail-item').filter({has:page.locator('svg.lucide-download')}).click();await page.getByRole('dialog').waitFor();await shot(page,label+'-updates');await close(page);
  await page.locator('.rail-item').filter({has:page.locator('svg.lucide-radio')}).click();await page.locator('.p2p-home').waitFor();await shot(page,label+'-community');await page.locator('.p2p-ghost').first().click();
  await page.locator('.stream-message').first().click({button:'right'});await page.getByRole('menu').waitFor();await shot(page,label+'-message-menu');await page.keyboard.press('Escape');
  await page.locator('.stage-actions .stage-action').filter({has:page.locator('svg.lucide-trash-2')}).click();await page.getByRole('dialog').waitFor();await shot(page,label+'-clear-confirm');await close(page);
  await page.locator('.composer-tools .composer-tool').first().click();await page.getByRole('dialog').waitFor();await shot(page,label+'-record-voice');if(locale==='en'&&w===1284){const modal=page.getByRole('dialog');await modal.getByRole('button',{name:'Record',exact:true}).click();await modal.getByRole('button',{name:'Stop',exact:true}).waitFor();await page.waitForTimeout(1200);await modal.getByRole('button',{name:'Stop',exact:true}).click();await modal.locator('.oc-media-player').waitFor();assert.equal(await modal.locator('audio[controls]').count(),0);await page.waitForFunction(()=>document.querySelector('.oc-media-player audio')?.readyState>=2);await modal.locator('.oc-media-player__play').click();await page.waitForFunction(()=>{const v=document.querySelector('.oc-media-player audio');return v&&!v.paused&&v.currentTime>0.1;});await modal.locator('.oc-media-player__play').click();await shot(page,label+'-audio-player');}await close(page);
  await page.locator('.composer-tools .composer-tool').nth(1).click();await page.getByRole('dialog').waitFor();await shot(page,label+'-record-video');if(locale==='en'&&w===1284){const modal=page.getByRole('dialog');await modal.getByRole('button',{name:'Record',exact:true}).click();await modal.getByRole('button',{name:'Stop',exact:true}).waitFor();await page.waitForFunction(()=>{const v=document.querySelector('.media-recorder video');return v&&v.readyState>=2&&v.videoWidth>0;});await page.waitForTimeout(3000);const info=await page.evaluate(()=>({constraints:window.mediaAudit.requests.at(-1),options:window.mediaAudit.recorder.at(-1)}));assert.equal(info.constraints.video.width.ideal,1280);assert.equal(info.constraints.video.height.ideal,720);assert.equal(info.constraints.video.frameRate.ideal,30);assert.equal(info.options.videoBitsPerSecond,2100000);await modal.getByRole('button',{name:'Stop',exact:true}).click();await modal.locator('.oc-media-player').waitFor().catch(async error=>{console.error('Recording state',await modal.innerText(),await page.evaluate(()=>window.mediaAudit.recorder));throw error;});assert.equal(await modal.locator('video[controls],audio[controls]').count(),0);await page.waitForFunction(()=>document.querySelector('.oc-media-player video')?.readyState>=2);const dimensions=await modal.locator('video').evaluate(v=>({width:v.videoWidth,height:v.videoHeight}));assert.deepEqual(dimensions,{width:1280,height:720});await modal.locator('.oc-media-player__play').click();await page.waitForFunction(()=>{const v=document.querySelector('.oc-media-player video');return v&&!v.paused&&v.currentTime>0.1;});await modal.locator('.oc-media-player__play').click();assert(await modal.locator('video').evaluate(v=>v.paused));const range=modal.locator('input[type=range]');assert.equal(await range.evaluate(el=>getComputedStyle(el).appearance),'none');await range.focus();const beforeSeek=Number(await range.inputValue());await range.press('ArrowRight');assert(Number(await range.inputValue())>=beforeSeek,'Keyboard seek must remain operable under custom styling');assert(await page.evaluate(()=>window.mediaAudit.streams.at(-1).getTracks().every(t=>t.readyState==='ended')));await shot(page,label+'-video-player');}
  await close(page);
  await page.locator('.stage-actions .stage-action').first().click();await page.locator('.video-call-panel').waitFor();await shot(page,label+'-call');
  await page.locator('.call-control--chat').click();await page.locator('.call-chat-panel').waitFor();await shot(page,label+'-call-chat');
  await page.locator('.call-control--options').click();await page.locator('.oc-dialog--av').waitFor();await shot(page,label+'-call-gear');await close(page);assert(await page.locator('.video-call-panel').isVisible());
  await context.close();
  const authContext=await browser.newContext({viewport:{width:w,height:h}});const auth=await authContext.newPage();await auth.addInitScript(mockTauri);await auth.addInitScript(locale=>localStorage.setItem('opencord.locale',locale),locale);await auth.goto(URL+'?auth=1');await auth.locator('.auth-card').waitFor();await shot(auth,label+'-login');await auth.locator('.auth-switch').first().click();await shot(auth,label+'-recovery');await auth.locator('.auth-switch').last().click();await auth.locator('.auth-switch').last().click();await shot(auth,label+'-registration');await auth.locator('.auth-foot').scrollIntoViewIfNeeded();assert(await auth.locator('.auth-foot').isVisible());await authContext.close();
 }
} finally {fs.writeFileSync(path.join(SHOTS,'findings.json'),JSON.stringify(report,null,2));await browser.close();fs.rmSync(cameraFile,{force:true});fs.rmdirSync(fakeDir);}
