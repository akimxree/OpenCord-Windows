import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const url=process.env.OPENCORD_URL||'http://127.0.0.1:1420/';
const executablePath=process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
function fixture(){
 const A={id:'account-a',username:'alice',displayName:'Account A',status:'online'},B={id:'account-b',username:'bob',displayName:'Account B',status:'online'},peer={id:'private-contact',username:'privatefriend',displayName:'Private Friend A',status:'online'};
 let user=A,seq=0,online=true,releaseFriends;const callbacks=new Map(),events=new Map(),history={},outbox={'account-a':[{clientId:'queued-a',conversationId:'conversation-a',content:'Pending A only',createdAt:'2026-01-01T10:01:00Z'}]};
 window.__calls=[];let oldMessageCallbacks=[];window.__captureOldMessageCallbacks=()=>{oldMessageCallbacks=(events.get('message-created')||[]).map(id=>callbacks.get(id)).filter(Boolean);};window.__lateAUpdate=()=>{for(const cb of oldMessageCallbacks)cb({event:'message-created',payload:{event:'message.updated',conversationId:'conversation-a',message:{id:'late-a-event',senderId:peer.id,content:'Late A private event',createdAt:new Date().toISOString(),editedAt:new Date().toISOString()}}});};window.__releaseFriends=()=>releaseFriends?.();
 const assertOwner=args=>{if(args.ownerId!==user?.id)throw Error('Owner mismatch');};
 window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}};
 window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
 transformCallback(cb){const id=++seq;callbacks.set(id,cb);return id;},unregisterCallback(id){callbacks.delete(id);},convertFileSrc(p){return p;},
 invoke:async(cmd,args={})=>{window.__calls.push({cmd,args});
 switch(cmd){
 case 'auth_restore':return user;
 case 'auth_logout':user=null;return null;
 case 'auth_login':user=args.username==='alice'?A:B;online=false;return user;
 case 'plugin:event|listen':events.set(args.event,[...(events.get(args.event)||[]),args.handler]);return args.handler;
 case 'plugin:event|unlisten':return null;
 case 'messages_direct':if(!online)throw Error('network offline');return {conversationId:'conversation-a',peer,messages:[{id:'m-a',content:'History A only',senderId:peer.id,createdAt:'2026-01-01T10:00:00Z'}]};
 case 'conversations_list':return user?.id===A.id?[{conversationId:'conversation-a',peer,updatedAt:'2026-01-01T10:00:00Z'}]:[];
 case 'conversation_preferences':return {pinned:false,clearedAt:null,pinnedMessageIds:[]};
 case 'local_history_save':assertOwner(args);history[user.id]=structuredClone(args.cache);return null;
 case 'local_history_load':assertOwner(args);return history[user.id]??null;
 case 'local_outbox_save':assertOwner(args);outbox[user.id]=structuredClone(args.entries);return null;
 case 'local_outbox_load':assertOwner(args);return outbox[user.id]??[];
 case 'friends_overview':if(user?.id===A.id){await new Promise(r=>releaseFriends=r);return {friends:[peer],incoming:[],outgoing:[],blocked:[]};}return {friends:[],incoming:[],outgoing:[],blocked:[]};
 case 'presence_list':case 'devices_list':case 'attachments_list':case 'messages_history':return [];
 case 'check_updates':return {available:false,currentVersion:'0.5.1'};
 default:return null;
 }}
 };
}
const browser=await chromium.launch({executablePath,headless:true});
try {
 const p=await browser.newPage({viewport:{width:1480,height:860}});
 const errors=[];p.on('pageerror',error=>errors.push(error.message));
 await p.addInitScript(()=>localStorage.setItem('opencord.locale','en'));
 await p.addInitScript(fixture);await p.goto(url);
 await p.locator('.stream-bubble').getByText('History A only').waitFor();
 await p.getByText('Pending A only',{exact:true}).first().waitFor();
 await p.waitForFunction(()=>window.__calls.some(c=>c.cmd==='local_history_save'&&c.args.ownerId==='account-a'));
 await p.getByRole('button',{name:'Friends',exact:true}).click();
 await p.waitForFunction(()=>window.__calls.some(c=>c.cmd==='friends_overview'));
 await p.evaluate(()=>window.__captureOldMessageCallbacks());await p.getByRole('button',{name:'Sign out',exact:true}).click();
 await p.locator('input[autocomplete=username]').waitFor();
 await p.locator('input[autocomplete=username]').fill('bob');await p.locator('input[type=password]').fill('test-pass-123');
 await p.locator('.auth-submit').click();
 await p.waitForFunction(()=>window.__calls.some(c=>c.cmd==='local_outbox_load'&&c.args.ownerId==='account-b')&&window.__calls.some(c=>c.cmd==='local_history_load'&&c.args.ownerId==='account-b'));
 assert.equal(await p.getByText('History A only',{exact:true}).count(),0);
 assert.equal(await p.getByText('Pending A only',{exact:true}).count(),0);await p.evaluate(()=>window.__lateAUpdate());await p.waitForTimeout(100);assert.equal(await p.getByText('Late A private event',{exact:true}).count(),0);
 await p.getByRole('button',{name:'Friends',exact:true}).click();
 await p.evaluate(()=>window.__releaseFriends());await p.waitForTimeout(500);
 assert.equal(await p.locator('.friend-card').filter({hasText:'Private Friend A'}).count(),0);
 console.log('PASS delayed A friend response/message update and A scoped history/outbox absent after B login');
 await p.getByRole('button',{name:'Sign out',exact:true}).click();
 await p.locator('input[autocomplete=username]').waitFor();
 await p.locator('input[autocomplete=username]').fill('alice');await p.locator('input[type=password]').fill('test-pass-123');
 await p.locator('.auth-submit').click();
 await p.locator('.stream-bubble').getByText('History A only').waitFor();
 await p.getByText('Pending A only',{exact:true}).first().waitFor();
 const calls=await p.evaluate(()=>window.__calls);
 assert.ok(calls.some(c=>c.cmd==='local_outbox_save'&&c.args.ownerId==='account-a'&&c.args.entries.some(e=>e.clientId==='queued-a')));
 assert.ok(calls.filter(c=>c.cmd==='local_outbox_save'&&c.args.ownerId==='account-b').every(c=>!c.args.entries.some(e=>e.clientId==='queued-a')));
 console.log('PASS same-account scoped pending outbox/history restored after relogin; no B write contains A data');
 assert.deepEqual(errors,[]);
}finally {await browser.close();}
