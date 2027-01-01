
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
const URL=process.env.OPENCORD_URL||'http://127.0.0.1:1420/';
const executablePath=process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const now=Date.now(), iso=age=>new Date(now-age*60000).toISOString();
const alice={id:'u-alice',username:'alice',displayName:'Alice',status:'online'};
const bob={id:'u-bob',username:'bob',displayName:'Bob',status:'online'};
const data={self:{id:'u-self',username:'myaccount',displayName:'Me',status:'online'},alice,bob,
  chats:[{conversationId:'c-alice',peer:alice,messages:[{id:'m-a',content:'Secret test text',createdAt:iso(5),senderId:alice.id}]},{conversationId:'c-bob',peer:bob,messages:[]}],
};
function mock(data){
  const handlers=new Map(), listeners=new Map();let seq=0, max=false;
  const prefs=Object.fromEntries(data.chats.map(chat=>[chat.conversationId,{pinned:false,clearedAt:null,pinnedMessageIds:[]}]));
  window.__testCalls=[];window.__delays={};window.__delay=(key)=>{window.__delays[key]=true;};window.__release=key=>{window.__delays[key]=false;};const wait=async key=>{while(window.__delays[key])await new Promise(r=>setTimeout(r,20));};window.__delays.default=true;window.__emit=(event,payload)=>{for(const id of listeners.get(event)||[])handlers.get(id)?.({id,event,payload});};
  window.__remoteHide=(id)=>{prefs[id].clearedAt=new Date().toISOString();prefs[id].hiddenAt=prefs[id].clearedAt;prefs[id].pinnedMessageIds=[];window.__emit('conversation-preferences',{event:'conversation.preferences',recipientId:data.self.id,conversationId:id});};
  window.__newActivity=id=>{prefs[id].hiddenAt=null;const c=data.chats.find(x=>x.conversationId===id);c.messages.push({id:'m-new',content:'New after deletion',senderId:c.peer.id,createdAt:new Date(Date.now()+1000).toISOString()});window.__emit('message-created',{event:'message.created',conversationId:id,message:c.messages.at(-1),notify:true});};
  window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}};
  window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
    transformCallback(fn){const id=++seq;handlers.set(id,fn);return id;},unregisterCallback(id){handlers.delete(id);},convertFileSrc(p){return p;},
    invoke:async(cmd,args={})=>{window.__testCalls.push({cmd,args});
      switch(cmd){
        case 'auth_restore':return data.self;
        case 'auth_login':case 'auth_register':throw 'OPENCORD_RATE_LIMIT:3';
        case 'plugin:event|listen':listeners.set(args.event,[...(listeners.get(args.event)||[]),args.handler]);return args.handler;
        case 'plugin:event|unlisten':listeners.set(args.event,(listeners.get(args.event)||[]).filter(id=>id!==args.eventId));return null;
        case 'plugin:window|is_maximized':return max;
        case 'plugin:window|toggle_maximize':max=!max;return null;
        case 'messages_direct':{await wait(args.userId||'default');const c=data.chats.find(row=>row.peer.id===args.userId)||data.chats[0];return {...c,messages:c.messages.filter(m=>!prefs[c.conversationId].clearedAt||m.createdAt>prefs[c.conversationId].clearedAt)};}
        case 'messages_history':return [];
        case 'conversations_list':{const snapshot=structuredClone(data.chats.map(c=>({conversationId:c.conversationId,peer:c.peer,lastMessage:prefs[c.conversationId].clearedAt?null:c.messages.at(-1),updatedAt:c.messages.at(-1)?.createdAt||'2020-01-01T00:00:00Z',...prefs[c.conversationId]})));await wait('list');return snapshot;}
        case 'conversation_preferences':{const snapshot=structuredClone(prefs[args.conversationId]);await wait('prefs-'+args.conversationId);return snapshot;}
        case 'conversation_unhide':prefs[args.conversationId].hiddenAt=null;return prefs[args.conversationId];
        case 'conversation_pin':prefs[args.conversationId].pinned=args.pinned;return prefs[args.conversationId];
        case 'message_pin':prefs['c-alice'].pinnedMessageIds=args.pinned?[args.messageId]:[];return prefs['c-alice'];
        case 'conversation_clear':prefs[args.conversationId].clearedAt=new Date().toISOString();if(args.hideChat)prefs[args.conversationId].hiddenAt=prefs[args.conversationId].clearedAt;prefs[args.conversationId].pinnedMessageIds=[];return prefs[args.conversationId];
        case 'friends_overview':return {friends:[data.alice,data.bob],incoming:[],outgoing:[],blocked:[]};
        case 'friends_search':return [{...data.bob,id:'wrong',username:'bobby'},data.bob];
        case 'presence_list':case 'local_outbox_load':case 'attachments_list':case 'devices_list':return [];
        case 'check_updates':return {available:false,currentVersion:'0.5.0'};
        case 'attachments_upload_recorded':{const id='media-'+args.mimeType;window.__mediaData=args.dataBase64;const message={id,senderId:data.self.id,content:'📎 recorded.webm',createdAt:new Date().toISOString()};return {message,attachment:{id:'a-'+id,messageId:id,originalFilename:'voice-test.webm',mimeType:args.mimeType,sizeBytes:1000,createdAt:message.createdAt}};}
        case 'attachments_preview':return 'data:'+args.mimeType+';base64,'+window.__mediaData;
        default:return null;
      }
    }};
}

const browser=await chromium.launch({executablePath,headless:true});
try {
 const p=await browser.newPage({viewport:{width:1480,height:860}});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.addInitScript(()=>{localStorage.setItem('opencord.locale','en');localStorage.setItem('opencord.notifyPromptDismissed','1');});
 await p.addInitScript(mock,data);
 await p.goto(URL);
 const card=name=>p.locator('.conversation-card').filter({hasText:name});
 await card('Bob').click();await p.locator('.stage-name').getByText('Bob').waitFor();
 await p.evaluate(()=>window.__release('default'));await p.waitForTimeout(500);
 assert.ok(await p.locator('.stage-name').getByText('Bob').isVisible());
 console.log('PASS delayed default conversation cannot overwrite selected Bob');
 await p.evaluate(()=>window.__delay('u-alice'));await card('Alice').click();await p.locator('.stage-name').getByText('Alice').waitFor();await p.locator('.composer-zone textarea').fill('Draft while direct response held');await p.evaluate(()=>window.__emit('message-created',{event:'message.updated',conversationId:'c-alice',message:{id:'held-update',senderId:'u-alice',content:'Live update during held response',createdAt:new Date().toISOString(),editedAt:new Date().toISOString()},notify:false}));await p.locator('#message-held-update').waitFor();await p.evaluate(()=>window.__release('u-alice'));await p.locator('.stream-bubble').getByText('Secret test text').waitFor();assert.equal(await p.locator('.composer-zone textarea').inputValue(),'Draft while direct response held');assert.equal(await p.locator('#message-held-update').count(),1);await card('Bob').click();await p.locator('.stage-name').getByText('Bob').waitFor();await card('Alice').click();await p.locator('.stream-bubble').getByText('Secret test text').waitFor();assert.equal(await p.locator('.composer-zone textarea').inputValue(),'Draft while direct response held');await p.locator('.composer-zone textarea').fill('');await card('Bob').click();await p.locator('.stage-name').getByText('Bob').waitFor();console.log('PASS late exact direct response preserves live update and freshly typed draft; navigation restores per-chat draft');
 await p.evaluate(()=>window.__delay('u-alice'));
 await card('Alice').click();await p.locator('.stage-name').getByText('Alice').waitFor();
 await card('Bob').click();await p.evaluate(()=>window.__release('u-alice'));await p.waitForTimeout(500);
 assert.ok(await p.locator('.stage-name').getByText('Bob').isVisible());
 assert.equal(await p.locator('.stream-bubble').getByText('Secret test text').count(),0);
 console.log('PASS delayed explicit selection cannot replace subsequent selection');
 await p.evaluate(()=>{window.__delay('prefs-c-alice');window.__delay('list');});
 await card('Alice').click();await p.locator('.stream-bubble').getByText('Secret test text').waitFor();
 await p.locator('.stream-bubble').getByText('Secret test text').click({button:'right'});
 await p.getByRole('menuitem',{name:'Pin message',exact:true}).click();
 await p.locator('.pinned-message-list').getByText('Secret test text').waitFor();
 await p.evaluate(()=>{window.__release('prefs-c-alice');window.__release('list');});await p.waitForTimeout(500);
 assert.ok(await p.locator('.pinned-message-list').getByText('Secret test text').isVisible());
 console.log('PASS delayed stale preferences/list cannot remove successful pin');
 await p.mouse.move(1,1);
 await p.waitForTimeout(200);
 const pinStyle=await p.locator('.pinned-message-list .oc-btn').first().evaluate(button=>{const style=getComputedStyle(button);return {background:style.backgroundColor,color:style.color,appearance:style.appearance,radius:style.borderRadius};});
 assert.deepEqual(pinStyle,{background:'rgb(32, 41, 56)',color:'rgb(243, 245, 250)',appearance:'none',radius:'10px'});
 console.log('PASS pinned message control uses themed surface, text, rounded border, not native button styling');

 await card('Bob').click({button:'right'});
 await p.getByRole('menuitem',{name:'Delete chat for me',exact:true}).click();
 assert.equal(await p.evaluate(()=>window.__testCalls.filter(x=>x.cmd==='conversation_clear').length),0);
 await p.getByRole('dialog').getByRole('button',{name:'Cancel'}).click();
 await card('Bob').click({button:'right'});
 await p.getByRole('menuitem',{name:'Delete chat for me',exact:true}).click();
 await p.getByRole('dialog').getByRole('button',{name:'Confirm'}).click();
 await card('Bob').waitFor({state:'hidden'});
 assert.ok(await p.evaluate(()=>window.__testCalls.some(x=>x.cmd==='conversation_clear'&&x.args.conversationId==='c-bob')));
 assert.ok(await p.locator('.pinned-message-list').getByText('Secret test text').isVisible());
 console.log('PASS context-menu personal deletion targets inactive chat, cancel is non-destructive, other chat preserved');
 await card('Alice').click({button:'right'});
 await p.getByRole('menuitem',{name:'Delete chat for both',exact:true}).click();
 assert.equal(await p.evaluate(()=>window.__testCalls.filter(x=>x.cmd==='conversation_clear_both').length),0);
 await p.getByRole('dialog').getByRole('button',{name:'Cancel'}).click();
 console.log('PASS both-party deletion requires explicit second confirmation');
 await p.getByRole('button',{name:'Friends',exact:true}).click();
 await p.getByRole('button',{name:'Scan QR code'}).click();
 const image=await QRCode.toBuffer('opencord://friend/bob');
 await p.getByRole('dialog').locator('input[type=file]').setInputFiles({name:'bob.png',mimeType:'image/png',buffer:image});
 await p.waitForFunction(()=>window.__testCalls.some(x=>x.cmd==='friends_request'&&x.args.userId==='u-bob'));
 assert.equal(await p.evaluate(()=>window.__testCalls.filter(x=>x.cmd==='friends_request').length),1);
 assert.equal(await p.evaluate(()=>window.__testCalls.some(x=>x.cmd==='friends_request'&&x.args.userId==='wrong')),false);
 console.log('PASS scanned QR sends one exact friend request, not fuzzy match');
 await p.getByRole('button',{name:'Back to conversation'}).click();
 await p.evaluate(()=>window.__remoteHide('c-alice'));
 await card('Alice').waitFor({state:'hidden'});
 await p.evaluate(()=>window.__newActivity('c-alice'));
 await card('Alice').waitFor();
 await card('Alice').click();
 await p.locator('.stream-bubble').getByText('New after deletion').waitFor();
 console.log('PASS authenticated peer hide event hides deleted chat, newer message restores it');
 assert.deepEqual(errors,[]);
}finally {await browser.close();}
