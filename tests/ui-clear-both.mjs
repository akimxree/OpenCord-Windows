
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const url=process.env.OPENCORD_URL||'http://127.0.0.1:1420/';
const executablePath=process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const alice={id:'u-alice',username:'alice',displayName:'Alice',status:'online'};
const bob={id:'u-bob',username:'bob',displayName:'Bob',status:'online'};
const other={id:'u-other',username:'other',displayName:'Other',status:'online'};
const old={id:'m-old',senderId:alice.id,content:'Shared old message',createdAt:'2026-01-01T10:00:00Z'};
const otherMessage={id:'m-unrelated',senderId:other.id,content:'Other conversation stays',createdAt:'2026-01-01T10:01:00Z'};
function mock({self,peer,other,old,otherMessage}) {
 const handlers=new Map(), listeners=new Map();let seq=0;
 const prefs=JSON.parse(localStorage.getItem('mock-prefs')||'null')||{'c-shared':{pinned:false,clearedAt:null,pinnedMessageIds:[]},'c-unrelated':{pinned:false,clearedAt:null,pinnedMessageIds:[]}};
 const chats=JSON.parse(localStorage.getItem('mock-chats')||'null')||[{conversationId:'c-shared',peer,messages:[old]},{conversationId:'c-unrelated',peer:other,messages:[otherMessage]}];
 const persist=()=>{localStorage.setItem('mock-prefs',JSON.stringify(prefs));localStorage.setItem('mock-chats',JSON.stringify(chats));};
 const visible=c=>c.messages.filter(m=>!prefs[c.conversationId].clearedAt||Date.parse(m.createdAt)>Date.parse(prefs[c.conversationId].clearedAt));
 window.__calls=[];
 window.__emit=(event,payload)=>{for(const id of listeners.get(event)||[])handlers.get(id)?.({id,event,payload});};
 window.__clearFromPeer=(event)=>{assertRecipient(event);prefs[event.conversationId]=event.preferences;persist();window.__emit('conversation-preferences',event);};
 const assertRecipient=event=>{if(event.recipientId!==self.id)throw Error('Wrong mock recipient');};
 window.__addMockMessage=msg=>{chats[0].messages.push(msg);persist();window.__emit('message-created',{event:'message.created',conversationId:'c-shared',message:msg,notify:true});};
 window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}};
 window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
 transformCallback(fn){const id=++seq;handlers.set(id,fn);return id;},unregisterCallback(id){handlers.delete(id);},convertFileSrc(p){return p;},
 invoke:async(cmd,args={})=>{window.__calls.push({cmd,args});
 switch(cmd){
  case 'auth_restore':return self;
  case 'plugin:event|listen':listeners.set(args.event,[...(listeners.get(args.event)||[]),args.handler]);return args.handler;
  case 'plugin:event|unlisten':listeners.set(args.event,(listeners.get(args.event)||[]).filter(id=>id!==args.eventId));return null;
  case 'conversations_list':return chats.map(c=>({conversationId:c.conversationId,peer:c.peer,lastMessage:visible(c).at(-1)||null,updatedAt:visible(c).at(-1)?.createdAt||'2020-01-01T00:00:00Z',...prefs[c.conversationId]}));
  // Deliberately stale direct history to verify the authenticated preference
  // boundary still filters pre-cutoff data after an app restart.
  case 'messages_direct':return chats.find(c=>c.peer.id===args.userId)||chats[0];
  case 'messages_history':return [];
  case 'conversation_preferences':return prefs[args.conversationId];
  case 'conversation_clear_both':{
   if(args.confirmBoth!==true)throw Error('Missing explicit confirmation');
   const p={...prefs[args.conversationId],clearedAt:new Date().toISOString(),pinnedMessageIds:[]};
   prefs[args.conversationId]=p;persist();
   await window.__relayPeer({event:'conversation.preferences',recipientId:peer.id,conversationId:args.conversationId,preferences:p});
   return p;
  }
  case 'friends_overview':return {friends:[peer,other],incoming:[],outgoing:[],blocked:[]};
  case 'presence_list':case 'devices_list':case 'local_outbox_load':case 'attachments_list':return [];
  case 'check_updates':return {available:false,currentVersion:'0.5.0'};
  default:return null;
 }
 }};
}
const browser=await chromium.launch({executablePath,headless:true});
try{
 const actor=await browser.newPage({viewport:{width:1280,height:860}});
 const peer=await browser.newPage({viewport:{width:1280,height:860}});
 const errors=[];
 for(const p of [actor,peer]){p.on('pageerror',e=>errors.push(e.message));await p.addInitScript(()=>{localStorage.setItem('opencord.locale','ru');localStorage.setItem('opencord.notifyPromptDismissed','1');});}
 await actor.addInitScript(mock,{self:alice,peer:bob,other,old,otherMessage});
 await peer.addInitScript(mock,{self:bob,peer:alice,other,old,otherMessage});
 await actor.exposeFunction('__relayPeer',event=>peer.evaluate(event=>window.__clearFromPeer(event),event));
 await actor.goto(url);await peer.goto(url);
 for(const p of [actor,peer])await p.locator('.stream-bubble').getByText(old.content).waitFor();
 const before=await peer.evaluate(()=>window.__calls.filter(x=>x.cmd==='conversation_preferences').length);
 await peer.evaluate(()=>window.__emit('conversation-preferences',{event:'conversation.preferences',recipientId:'someone-else',conversationId:'c-shared',preferences:{pinned:false,clearedAt:'2099-01-01T00:00:00Z',pinnedMessageIds:[]}}));
 await peer.waitForTimeout(150);
 assert.equal(await peer.evaluate(()=>window.__calls.filter(x=>x.cmd==='conversation_preferences').length),before);
 assert.ok(await peer.locator('.stream-bubble').getByText(old.content).isVisible());
 console.log('PASS preference event for another account is ignored');
 const openBoth=async()=>{
  await actor.getByRole('button',{name:'Очистить историю',exact:true}).click();
  await actor.getByRole('dialog').getByRole('button',{name:'Очистить у обоих',exact:true}).click();
  await actor.getByRole('dialog').getByText(/исчезнет у вас и у Bob/).waitFor();
 };
 await openBoth();
 assert.equal(await actor.evaluate(()=>window.__calls.filter(x=>x.cmd==='conversation_clear_both').length),0);
 await actor.getByRole('dialog').getByRole('button',{name:'Отмена',exact:true}).click();
 assert.ok(await actor.locator('.stream-bubble').getByText(old.content).isVisible());
 console.log('PASS choosing both is not deletion; cancel preserves shared history');
 await openBoth();
 await actor.getByRole('dialog').getByRole('button',{name:'Удалить историю у обоих',exact:true}).click();
 await actor.waitForFunction(()=>!document.body.textContent.includes('Shared old message'));
 await peer.waitForFunction(()=>!document.body.textContent.includes('Shared old message'));
 assert.ok(await actor.evaluate(()=>window.__calls.some(x=>x.cmd==='conversation_clear_both'&&x.args.confirmBoth===true&&x.args.conversationId==='c-shared')));
 assert.ok(await peer.evaluate(n=>window.__calls.filter(x=>x.cmd==='conversation_preferences'&&x.args.conversationId==='c-shared').length>n,before));
 assert.equal(await peer.evaluate(()=>window.__calls.filter(x=>x.cmd==='conversation_clear_both').length),0);
 console.log('PASS clear-both sends explicit confirmation and non-requesting peer re-fetches authenticated preferences');
 for(const p of [actor,peer]){await p.locator('.conversation-card').filter({hasText:'Other'}).click();await p.locator('.stream-bubble').getByText(otherMessage.content).waitFor();}
 console.log('PASS unrelated history is not removed');
 await peer.locator('.conversation-card').filter({hasText:'Alice'}).click();
 const newMessage={id:'m-new',senderId:alice.id,content:'New after cutoff',createdAt:new Date(Date.now()+1000).toISOString()};
 await peer.evaluate(message=>window.__addMockMessage(message),newMessage);
 await peer.locator('.stream-bubble').getByText(newMessage.content).waitFor();
 await peer.evaluate(message=>window.__emit('message-created',{event:'message.created',conversationId:'c-shared',message}),{...old,id:'stale-replay'});
 await peer.waitForTimeout(150);
 assert.equal(await peer.locator('.stream-bubble').getByText(old.content).count(),0);
 await peer.reload();
 await peer.locator('.stream-bubble').getByText(newMessage.content).waitFor();
 assert.equal(await peer.locator('.stream-bubble').getByText(old.content).count(),0);
 console.log('PASS post-cutoff message survives; stale history and replay stay hidden across restart');
 await peer.evaluate(()=>window.__addMockMessage({id:'m-key-gap',senderId:'u-alice',content:'__E2EE_UNDECRYPTABLE__',createdAt:new Date(Date.now()+2000).toISOString()}));
 await peer.locator('.clear-recovery-banner').waitFor();
 assert.ok(await peer.locator('.clear-recovery-banner').getByRole('button').isVisible());
 assert.equal(await peer.evaluate(()=>window.__calls.filter(x=>x.cmd==='e2ee_reset_session').length),0);
 console.log('PASS key-gap recovery is offered without automatically resetting E2EE');
 assert.deepEqual(errors,[]);
}finally{await browser.close();}
