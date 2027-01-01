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
  const protectedFixture={id:'protected-preview',senderId:'u-sam',content:'SYNTHETIC_PROTECTED_SECRET',createdAt:iso(0),messageLifecycle:{kind:'view_once',expiresAt:new Date(now+600000).toISOString(),consumedAt:null,mediaKind:'photo'}};
  const messages = [
    { id: 'm1', senderId: 'u-sam', content: 'Hey! The new layout is looking sharp. Are we still on for the walkthrough at six?', createdAt: iso(53) },
    { id: 'm2', senderId: 'u-self', content: 'Yes — I’ll send the link in a few minutes.', createdAt: iso(49) },
    { id: 'm3', senderId: 'u-sam', content: 'Perfect. Does the conversation list still cover everything when the window gets small?', createdAt: iso(44) },
  ];
  const copyText='  Проверка 👋\nSecond line  ';
  const control={v:1,kind:'invite',roomId:'a'.repeat(24),senderId:'u-sam',targetId:'u-self',exchangeId:'b'.repeat(24),expiresAt:now+60000,code:'ocp2p1:fixture-control-only'};
  messages.push({id:'copy-exact',senderId:'u-sam',content:copyText,createdAt:iso(30)},{id:'copy-deleted',senderId:'u-self',content:'Deleted fixture',createdAt:iso(29),deletedAt:iso(20)},{id:'copy-attachment',senderId:'u-sam',content:'📎 example.txt',createdAt:iso(28)},{id:'copy-control',senderId:'u-sam',content:'[Community invitation]',communityControl:control,createdAt:iso(27)},{id:'copy-marker',senderId:'u-sam',content:'OCP2P-CTRL1:fixture-only',createdAt:iso(26)},{id:'copy-placeholder',senderId:'u-sam',content:'__E2EE_UNDECRYPTABLE__',createdAt:iso(25)},{id:'copy-code',senderId:'u-self',content:'Legacy ocp2p1:fixture-only code',createdAt:iso(24)},{id:'copy-ordinary',senderId:'u-self',content:'Ordinary final line',createdAt:iso(1)});
  const rawCaptions=['[Community invitation]','[Community connection request]','[Community connection response]','[Community deletion notice]','[Community control message]','[Community control unavailable]'];window.__rawCaptions=rawCaptions;
  rawCaptions.forEach((content,i)=>messages.push({id:'legacy-control-'+i,senderId:'u-sam',content,createdAt:iso(15-i)}));messages.push({id:'ordinary-caption-like',senderId:'u-sam',content:'User wrote [Community connection request] in a sentence',createdAt:iso(8)});
  window.__lateControlReceipt=false;window.__deliverLateReceipt=()=>{window.__lateControlReceipt=true;window.__emit('message-created',{event:'message.created',conversationId:'c-1',message:{...messages.find(m=>m.id==='legacy-control-0'),communityControl:control},notify:false});};
  messages.push(protectedFixture);window.__copyExpected=copyText;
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
        case 'p2p_controls_load':return [{conversationId:'c-1',messageId:'copy-control',senderId:'u-sam',createdAt:iso(27),control},...(window.__lateControlReceipt?[{conversationId:'c-1',messageId:'legacy-control-0',senderId:'u-sam',createdAt:iso(15),control}]:[])];
        case 'server_config_get':return {current:'https://fixture.invalid'};
        case 'server_probe':return {ready:window.__probeReady!==false,ok:window.__probeReady!==false,status:window.__probeReady===false?503:200,message:'Untranslated synthetic response'};
        case 'local_history_save':window.__savedHistory=args.cache;return null;
        case 'messages_direct': return { conversationId: 'c-1', peer, messages };
        case 'messages_history': return args.before?[older]:messages;
        case 'messages_send': {const msg={id:'sent-'+(++window.__sendId),senderId:'u-self',content:args.content,createdAt:new Date().toISOString(),replyToMessageId:args.replyToMessageId};messages.push(msg);return msg;}
        case 'conversations_list':return [{conversationId:'c-1',peer,lastMessage:messages.at(-1),updatedAt:iso(1),pinned:true,clearedAt:null,pinnedMessageIds:['m1','old-pin']},{conversationId:'c-2',peer:{id:'u-bob',username:'bob',displayName:'Bob Fixture',status:'online'},lastMessage:{...protectedFixture,id:'inactive-protected',senderId:'u-bob'},updatedAt:iso(2),pinned:false}];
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



const browser=await chromium.launch({executablePath,headless:true});let n=0;const check=(label,ok)=>{assert.ok(ok,label);console.log('PASS '+label);n++;};
try{for(const cfg of [{width:1284,height:755,locale:'ru'},{width:960,height:640,locale:'en'}]){const p=await browser.newPage({viewport:{width:cfg.width,height:cfg.height},reducedMotion:'reduce'});await p.addInitScript(mockTauri);await p.addInitScript(locale=>{if(!localStorage.getItem('opencord.locale'))localStorage.setItem('opencord.locale',locale);localStorage.setItem('opencord.notifyPromptDismissed','1');},cfg.locale);await p.goto(new globalThis.URL('/tests/fixtures/locale-server-061.html',URL).href);await p.getByTestId('server-picker').waitFor();await p.locator('.server-picker-toggle').click();const initial=cfg.locale==='ru';check(cfg.width+' localized server labels',await p.getByRole('button',{name:initial?'Проверить':'Check',exact:true}).isVisible()&&await p.getByRole('button',{name:initial?'Сохранить':'Save',exact:true}).isVisible());await p.getByRole('button',{name:initial?'Проверить':'Check',exact:true}).click();await p.locator('.server-picker-ok').waitFor();check(cfg.width+' structured ready status',await p.locator('.server-picker-ok').innerText()===(initial?'Сервер готов к работе.':'Server is ready.'));await p.locator('.language-switch button').filter({hasText:initial?'English':'Русский'}).click();await p.waitForTimeout(100);check(cfg.width+' existing server status switches language',await p.locator('.server-picker-ok').innerText()===(initial?'Server is ready.':'Сервер готов к работе.'));await p.evaluate(()=>window.__probeReady=false);await p.getByRole('button',{name:initial?'Check':'Проверить',exact:true}).click();await p.locator('.server-picker .auth-error').waitFor();check(cfg.width+' HTTP probe error localized and retains code',await p.locator('.server-picker .auth-error').innerText()===(initial?'Server returned HTTP 503.':'Сервер ответил HTTP 503.'));
 await p.goto(URL+'?platform=desktop');await p.locator('#message-protected-preview').waitFor();const before=initial?'Protected message':'Защищённое сообщение';const after=initial?'Защищённое сообщение':'Protected message';const cards=p.locator('.conversation-card');await cards.filter({hasText:'Bob Fixture'}).waitFor();check(cfg.width+' both active/inactive protected previews localized',await cards.filter({hasText:before}).count()===2);check(cfg.width+' protected raw source not rendered',!(await p.locator('body').innerText()).includes('SYNTHETIC_PROTECTED_SECRET')&&!(await p.locator('body').innerText()).includes('[Protected message]'));check(cfg.width+' static workspace chevron removed',await p.locator('.pc-sidebar-workspace svg.lucide-chevron-down').count()===0&&await p.locator('.footer-user').count()===1);const verifyLegacy=async()=>{const expected=await p.evaluate(async()=>{const l=await import('/src/localization/index.ts');return window.__rawCaptions.map(c=>l.t(l.communityControlCaptionKey(c)));});for(let i=0;i<6;i++)check(cfg.width+' exact reserved caption '+i+' localized display only',await p.locator('#message-legacy-control-'+i+' .stream-bubble').innerText().then(x=>x.trim()===expected[i])&&await p.locator('#message-legacy-control-'+i).getByTestId('copy-message').count()===0);check(cfg.width+' ordinary substring remains exact user text',await p.locator('#message-ordinary-caption-like .stream-bubble').innerText().then(x=>x.trim()==='User wrote [Community connection request] in a sentence'));};await verifyLegacy();check(cfg.width+' legacy invitation has no action without receipt',await p.locator('#message-legacy-control-0 .community-message-accept').count()===0);
 await p.evaluate(()=>{window.__emit('message-created',{event:'message.created',conversationId:'c-2',notify:true,message:{id:'notification-protected',senderId:'u-bob',content:'SYNTHETIC_PROTECTED_SECRET',createdAt:new Date().toISOString(),messageLifecycle:{kind:'view_once',expiresAt:new Date(Date.now()+300000).toISOString(),consumedAt:null,mediaKind:'photo'}}});window.__emit('message-created',{event:'message.created',conversationId:'c-2',notify:true,message:{id:'notification-control',senderId:'u-bob',content:'[Community connection request]',createdAt:new Date().toISOString()}});window.__emit('message-created',{event:'message.created',conversationId:'c-2',notify:true,message:{id:'notification-user',senderId:'u-bob',content:'Ordinary user text survives locale',createdAt:new Date().toISOString()}});});await p.locator('.rail-item').filter({has:p.locator('svg.lucide-bell')}).click();await p.locator('.notif-item').filter({hasText:before}).waitFor();check(cfg.width+' notification protected preview localized',await p.locator('.notif-item').filter({hasText:before}).count()===1);await p.locator('.footer-user').click();await p.locator('.language-switch button').filter({hasText:initial?'Русский':'English'}).click();await p.keyboard.press('Escape');await p.locator('.notif-item').filter({hasText:after}).waitFor();check(cfg.width+' existing system notification changes locale',await p.locator('.notif-item').filter({hasText:before}).count()===0&&await p.locator('.notif-item').filter({hasText:'Ordinary user text survives locale'}).count()===1);const localeOffer=await p.evaluate(async()=>{const l=await import('/src/localization/index.ts');return l.t('community.control.offer')});check(cfg.width+' retained native caption notification relocalizes',await p.locator('.notif-item').filter({hasText:localeOffer}).count()===1);await p.locator('.rail-item').filter({has:p.locator('svg.lucide-message-circle')}).click();await p.locator('#message-legacy-control-0 .stream-bubble').waitFor();await verifyLegacy();await p.evaluate(()=>window.__deliverLateReceipt());await p.locator('#message-legacy-control-0 .community-message-accept').waitFor();check(cfg.width+' late authenticated receipt alone enables correct typed invitation',await p.locator('#message-legacy-control-0 .community-message-card').count()===1&&await p.locator('#message-legacy-control-0 .stream-bubble').count()===0);await p.waitForTimeout(600);check(cfg.width+' raw reserved history captions unchanged',await p.evaluate(()=>window.__rawCaptions.every((caption,i)=>window.__savedHistory?.messages?.find(m=>m.id==='legacy-control-'+i)?.content===caption)));check(cfg.width+' accessible Communities rail localized',await p.locator('.rail-item').filter({has:p.locator('svg.lucide-radio')}).getAttribute('title')===(initial?'Сообщества':'Communities'));check(cfg.width+' display-only placeholder; cache sentinel retained',await p.evaluate(()=>window.__savedHistory?.messages?.filter(x=>x.messageLifecycle).every(x=>x.content==='[Protected message]')??false));const diag=await p.evaluate(async()=>{const l=await import('/src/localization/index.ts');return [l.localizeError('No ICE candidates gathered. Check the network and retry.'),l.localizeError('WebRTC-соединение не установлено. Проверьте сеть и повторите подключение.'),l.localizeError('Unknown diagnostic ABC')];});check(cfg.width+' known diagnostics localized; unknown preserved',diag[2]==='Unknown diagnostic ABC'&&(initial?diag[0].includes('ICE-кандидаты'):diag[1].startsWith('WebRTC connection')));await p.close();}console.log('Locale polish checks:',n);}finally{await browser.close();}
