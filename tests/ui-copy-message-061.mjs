// Actual message-copy UI, synthetic clipboard (never the host clipboard).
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


const browser=await chromium.launch({executablePath:CHROME_PATH,headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});let n=0;
function check(label,ok,data){assert.ok(ok,label+' '+JSON.stringify(data??{}));console.log('PASS '+label);n++;}
try{for(const cfg of [{width:1284,height:755,locale:'en'},{width:960,height:640,locale:'ru'}]){const tag=cfg.width+'-'+cfg.locale;const ctx=await browser.newContext({viewport:{width:cfg.width,height:cfg.height},permissions:['microphone','camera'],reducedMotion:'reduce'});const p=await ctx.newPage();await p.addInitScript(mockTauri);await p.addInitScript(locale=>{localStorage.setItem('opencord.locale',locale);localStorage.setItem('opencord.notifyPromptDismissed','1');window.__copied=[];window.__clipboardMode='api';Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{if(window.__clipboardMode==='api'){window.__copied.push({text,method:'api'});return;}throw new Error('simulated unavailable');}}});document.execCommand=cmd=>{if(cmd==='copy'&&window.__clipboardMode==='fallback'&&document.activeElement instanceof HTMLTextAreaElement){window.__copied.push({text:document.activeElement.value,method:'fallback'});return true;}return false;};},cfg.locale);await p.goto(URL+'?platform=desktop');await p.locator('#message-copy-exact').waitFor();await p.waitForTimeout(300);
const exact=p.locator('#message-copy-exact'),copy=exact.getByTestId('copy-message');await copy.focus();await p.keyboard.press('Enter');await p.waitForFunction(()=>window.__copied.length===1);check(tag+' keyboard copy preserves exact Unicode/newlines/whitespace',await p.evaluate(()=>window.__copied[0].text===window.__copyExpected&&window.__copied[0].method==='api'));check(tag+' localized success toast',await p.locator('.toast').getAttribute('data-visible')==='true'&&/copied|скопировано/i.test(await p.locator('.toast').innerText()));
const own=p.locator('#message-copy-ordinary');await own.locator('.stream-bubble').click({button:'right'});const menu=p.locator('.message-context-menu').filter({has:p.getByTestId('copy-message-menu')});await menu.waitFor();await p.waitForTimeout(200);const bounds=await menu.boundingBox();check(tag+' own text context copy fits window',bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=cfg.width+1&&bounds.y+bounds.height<=cfg.height+1,bounds);await p.getByTestId('copy-message-menu').click();await p.waitForFunction(()=>window.__copied.length===2);check(tag+' context action copies exact own text',await p.evaluate(()=>window.__copied[1].text==='Ordinary final line'));
for(const id of ['copy-deleted','copy-attachment','copy-control','copy-marker','copy-placeholder','copy-code'])check(tag+' no copy action for '+id,await p.locator('#message-'+id).getByTestId('copy-message').count()===0);
await p.evaluate(()=>window.__clipboardMode='fallback');await copy.focus();await p.keyboard.press('Enter');await p.waitForFunction(()=>window.__copied.length===3);check(tag+' denied Clipboard API uses exact text-only fallback and restores focus',await p.evaluate(()=>window.__copied[2].method==='fallback'&&window.__copied[2].text===window.__copyExpected&&document.activeElement?.getAttribute('data-testid')==='copy-message'));
await p.evaluate(()=>window.__clipboardMode='denied');await copy.focus();await p.keyboard.press('Enter');await p.waitForFunction(()=>/Could not copy|Не удалось скопировать/i.test(document.querySelector('.toast').textContent));check(tag+' denied fallback reports failure, never false success',await p.evaluate(()=>window.__copied.length===3));await p.evaluate(()=>window.__clipboardMode='api');
await p.locator('.stage-actions .stage-action').first().click();await p.locator('.call-stage').waitFor();await p.locator('.call-control--chat').click();await p.locator('.call-chat-panel').waitFor();const callCopy=p.locator('.call-chat-panel #message-copy-exact').getByTestId('copy-message');await callCopy.focus();await p.keyboard.press('Enter');await p.waitForFunction(()=>window.__copied.length===4);check(tag+' call chat copies same user text',await p.evaluate(()=>window.__copied[3].text===window.__copyExpected));check(tag+' call chat also excludes control and attachment',await p.locator('.call-chat-panel #message-copy-control').getByTestId('copy-message').count()===0&&await p.locator('.call-chat-panel #message-copy-attachment').getByTestId('copy-message').count()===0);await p.locator('.call-control--hangup').click();await p.locator('.call-stage').waitFor({state:'detached'});
await p.locator('.rail-item').filter({has:p.locator('svg.lucide-radio')}).click();await p.locator('.p2p-home').waitFor();await p.locator('.p2p-home input').fill('Synthetic copy room');await p.getByTestId('p2p-create').click();await p.getByTestId('p2p-tab-members').waitFor();await p.locator('.p2p-compose input:not([type=file])').fill('Community copy fixture');await p.locator('.p2p-compose button[type=submit]').click();const community=p.getByTestId('p2p-message').filter({hasText:'Community copy fixture'});await community.waitFor();await community.getByTestId('p2p-copy-message').click();await p.waitForFunction(()=>window.__copied.length===5&&/copied|скопировано/i.test(document.querySelector('.toast')?.textContent??''));check(tag+' community message button copies plain text and shows success',await p.evaluate(()=>window.__copied[4].text==='Community copy fixture')&&/copied|скопировано/i.test(await p.locator('.toast').innerText()));
await ctx.close();}console.log('Clipboard UI checks passed:',n);}finally{await browser.close();}
