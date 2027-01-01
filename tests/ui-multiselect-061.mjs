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
  messages.push({id:'copy-exact',senderId:'u-sam',content:copyText,createdAt:iso(30)},{id:'copy-deleted',senderId:'u-self',content:'Deleted fixture',createdAt:iso(29),deletedAt:iso(20)},{id:'copy-attachment',senderId:'u-sam',content:'📎 example.txt',createdAt:iso(28)},{id:'copy-control',senderId:'u-sam',content:'[Community invitation]',communityControl:control,createdAt:iso(27)},{id:'copy-marker',senderId:'u-sam',content:'OCP2P-CTRL1:fixture-only',createdAt:iso(26)},{id:'copy-placeholder',senderId:'u-sam',content:'__E2EE_UNDECRYPTABLE__',createdAt:iso(25)},{id:'copy-code',senderId:'u-self',content:'Legacy ocp2p1:fixture-only code',createdAt:iso(24)},{id:'copy-protected',senderId:'u-sam',content:'Message 0.6.1',createdAt:iso(23)},{id:'copy-ordinary',senderId:'u-self',content:'Ordinary final line',createdAt:iso(1)});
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
  const destination={id:"u-bob",username:"bob",displayName:"Bob",status:"online"};const forwarded=[];window.__forwardCalls=[];window.__forwardFailSecond=false;window.__communityForward=[];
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
        case 'p2p_scheduled_load':return window.__communityForward.map(x=>x.entry);case 'p2p_scheduled_accept':{const r=args.request,old=window.__communityForward.find(x=>x.request.clientId===r.clientId);if(old)return {entry:old.entry,fresh:false};const {loadIdentity}=await import('/src/features/p2p/crypto.ts');const protocol=await import('/src/features/p2p/protocol.ts');const id=await loadIdentity(args.accountId);if(!protocol.validScheduledRequest(r)||!(await id.verify(r.senderPub,protocol.scheduledPayload(r),r.signature)))throw Error('Invalid fixture signature');const entry={id:'scheduled:'+r.clientId,from:r.senderPub,name:args.senderName,ts:Date.now(),text:r.text};window.__communityForward.push({request:r,entry});return {entry,fresh:true};}
        case 'p2p_controls_load':return [{conversationId:'c-1',messageId:'copy-control',senderId:'u-sam',createdAt:iso(27),control}];
        case 'server_config_get':return {current:'https://fixture.invalid'};
        case 'messages_direct':return args.userId==='u-bob'?{conversationId:'c-2',peer:destination,messages:forwarded}:{conversationId:'c-1',peer,messages};
        case 'messages_history': return args.before?[older]:messages;
        case 'messages_forward':{window.__forwardCalls.push({...args});if(window.__forwardFailSecond&&window.__forwardCalls.length===2)throw Error('Synthetic transient failure');let existing=forwarded.find(m=>m.clientId===args.clientId);if(existing)return existing;const msg={id:'forwarded-'+args.clientId,clientId:args.clientId,senderId:self.id,content:args.content,forwarded:{senderDisplayName:args.sourceSenderDisplayName},createdAt:new Date().toISOString()};forwarded.push(msg);return msg;}
        case 'messages_send': {const msg={id:'sent-'+(++window.__sendId),senderId:'u-self',content:args.content,createdAt:new Date().toISOString(),replyToMessageId:args.replyToMessageId};messages.push(msg);return msg;}
        case 'conversations_list':return [{conversationId:'c-1',peer,lastMessage:messages.at(-1),updatedAt:iso(1),pinned:true,clearedAt:null,pinnedMessageIds:['m1','old-pin']},{conversationId:'c-2',peer:destination,lastMessage:forwarded.at(-1),updatedAt:iso(0),pinned:false,pinnedMessageIds:[]}];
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


const browser=await chromium.launch({executablePath:CHROME_PATH,headless:true,args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});let n=0;const check=(label,ok)=>{assert.ok(ok,label);console.log('PASS '+label);n++;};
try{for(const cfg of [{width:1284,height:755,locale:'en'},{width:960,height:640,locale:'ru'}]){const p=await browser.newPage({viewport:{width:cfg.width,height:cfg.height},permissions:['microphone'],reducedMotion:'reduce'});await p.addInitScript(mockTauri);await p.addInitScript(locale=>{localStorage.setItem('opencord.locale',locale);localStorage.setItem('opencord.notifyPromptDismissed','1');window.__copied=[];Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.__copied.push(text)},configurable:true});},cfg.locale);await p.goto(URL+'?platform=desktop');await p.locator('#message-copy-ordinary').waitFor();const a=p.locator('#message-copy-exact'),b=p.locator('#message-copy-ordinary');await b.locator('.stream-bubble').click({button:'right'});await p.getByTestId('select-message-menu').click();await a.getByTestId('message-select-toggle').click();for(const id of ['copy-deleted','copy-attachment','copy-control','copy-marker','copy-placeholder','copy-code','copy-protected'])check(cfg.width+' ineligible '+id,await p.locator('#message-'+id).getByTestId('message-select-toggle').count()===0);await p.getByTestId('multi-copy').click();await p.waitForFunction(()=>window.__copied.length===1);check(cfg.width+' copy order equals visible chronology not click order',await p.evaluate(()=>window.__copied[0]===window.__copyExpected+'\n\nOrdinary final line'));await b.locator('.stream-bubble').click({button:'right'});await p.getByTestId('select-message-menu').click();await a.getByTestId('message-select-toggle').click();await p.getByTestId('multi-forward').click();const modal=p.getByRole('dialog').last();await modal.waitFor();check(cfg.width+' explicit target defaults empty and no send',await p.getByTestId('forward-confirm').isDisabled()&&await p.evaluate(()=>window.__forwardCalls.length===0));await p.getByTestId('forward-target').selectOption('c-2');await p.evaluate(()=>window.__forwardFailSecond=true);await p.getByTestId('forward-confirm').click();await modal.getByRole('alert').waitFor();check(cfg.width+' anonymous first send no attribution',await p.evaluate(()=>window.__forwardCalls[0].sourceSenderDisplayName===null&&window.__forwardCalls[0].sourceConversationId==='c-1'&&window.__forwardCalls[0].sourceMessageId==='copy-exact'));await p.getByTestId('forward-confirm').click();await modal.waitFor({state:'hidden'});check(cfg.width+' retry preserves order and stable failed client id',await p.evaluate(()=>window.__forwardCalls.length===3&&window.__forwardCalls[0].content===window.__copyExpected&&window.__forwardCalls[1].content==='Ordinary final line'&&window.__forwardCalls[1].clientId===window.__forwardCalls[2].clientId&&window.__forwardCalls.every(c=>c.conversationId==='c-2'&&c.ownerId==='u-self')));await p.locator('.conversation-card').filter({hasText:'Bob'}).click();await p.locator('.oc-forward-label').first().waitFor();check(cfg.width+' typed metadata displays informational anonymous label',await p.locator('.oc-forward-label').count()===2);await p.locator('.conversation-card').filter({hasText:'Sam Very Long'}).click();await p.locator('#message-copy-exact').waitFor();await p.locator('.stage-actions .stage-action').first().click();await p.locator('.call-stage').waitFor();await p.locator('.call-control--chat').click();await p.locator('.call-chat-panel').waitFor();const call=p.locator('.call-chat-panel');await call.locator('#message-copy-exact .stream-bubble').click({button:'right'});await p.getByTestId('select-message-menu').click();check(cfg.width+' call chat selection active',await call.getByTestId('message-select-toggle').count()>0);await call.getByTestId('multi-forward').click();await p.getByTestId('forward-target').selectOption('c-2');await p.locator('.oc-forward-options input[type=checkbox]').check();await p.getByTestId('forward-confirm').click();await p.locator('.oc-forward-options').waitFor({state:'hidden'});check(cfg.width+' in-call attributed send and call persists',await p.evaluate(()=>window.__forwardCalls.at(-1).sourceSenderDisplayName.includes('Sam'))&&await p.locator('.call-stage').isVisible());await p.locator('.call-control--hangup').click();await p.locator('.call-stage').waitFor({state:'detached'});
await p.locator('.rail-item').filter({has:p.locator('svg.lucide-radio')}).click();await p.locator('.p2p-home').waitFor();await p.locator('.p2p-home input').fill('Forward synthetic room');await p.getByTestId('p2p-create').click();await p.getByTestId('p2p-tab-members').waitFor();for(const txt of ['Community ordinary one','Community ordinary two']){await p.locator('.p2p-compose input:not([type=file])').fill(txt);await p.locator('.p2p-compose button[type=submit]').click();await p.getByTestId('p2p-message').filter({hasText:txt}).waitFor();}const one=p.getByTestId('p2p-message').filter({hasText:'Community ordinary one'}),two=p.getByTestId('p2p-message').filter({hasText:'Community ordinary two'});await two.locator('.p2p-msg-text').click({button:'right'});await p.getByTestId('select-message-menu').click();await one.getByTestId('message-select-toggle').click();await p.getByTestId('multi-copy').click();await p.waitForFunction(()=>window.__copied.length===2);check(cfg.width+' community multi-copy chronology',await p.evaluate(()=>window.__copied.at(-1)==='Community ordinary one\n\nCommunity ordinary two'));await two.locator('.p2p-msg-text').click({button:'right'});await p.getByTestId('select-message-menu').click();await one.getByTestId('message-select-toggle').click();await p.getByTestId('multi-forward').click();await p.getByTestId('forward-target').selectOption('c-2');await p.getByTestId('forward-confirm').click();await p.locator('.oc-forward-options').waitFor({state:'hidden'});check(cfg.width+' community to direct uses typed IPC and order',await p.evaluate(()=>window.__forwardCalls.slice(-2).map(c=>c.content).join('|')==='Community ordinary one|Community ordinary two'&&window.__forwardCalls.slice(-2).every(c=>c.sourceConversationId===null&&c.sourceMessageId===null)));
await p.locator('.rail-item').filter({has:p.locator('svg.lucide-message-circle')}).click();await p.locator('#message-copy-exact').waitFor();await p.locator('#message-copy-exact .stream-bubble').click({button:'right'});await p.getByTestId('select-message-menu').click();await p.getByTestId('multi-forward').click();const roomOption=p.getByTestId('forward-target').locator('option').filter({hasText:'Forward synthetic room'});await roomOption.waitFor({state:'attached'});await p.getByTestId('forward-target').selectOption(await roomOption.getAttribute('value'));await p.getByTestId('forward-confirm').click();await p.locator('.oc-forward-options').waitFor({state:'hidden'});check(cfg.width+' direct to active community receives confirmed signed wrapper',await p.evaluate(()=>window.__communityForward.length===1&&window.__communityForward[0].entry.text.startsWith('OCFWD1:')&&JSON.parse(window.__communityForward[0].entry.text.slice(7)).senderDisplayName===null));await p.locator('.rail-item').filter({has:p.locator('svg.lucide-radio')}).click();await p.locator('.p2p-msg .oc-forward-label').waitFor();check(cfg.width+' authenticated forwarded community renders decoded text not envelope',await p.locator('.p2p-msg .oc-forward-label').count()===1&&!await p.locator('.p2p-messages').innerText().then(x=>x.includes('OCFWD1:')));await p.close();}console.log('Multi-select checks:',n);}finally{await browser.close()}
