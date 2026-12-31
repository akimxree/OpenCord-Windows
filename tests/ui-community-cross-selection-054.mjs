// Windows selected-invite regression, optionally with Android guest URL; actual WebRTC and isolated mocked encrypted-DM relay.
// Native encryption, receipt provenance and durable vault are tested separately in Rust.
import { chromium } from 'playwright-core';import assert from 'node:assert/strict';
const url=process.env.OPENCORD_URL||'http://127.0.0.1:1420/';const androidUrl=process.env.OPENCORD_ANDROID_URL;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--disable-features=WebRtcHideLocalIpsWithMdns','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
const hostUser={id:'host-test',username:'host',displayName:'Host Test',status:'online'},guestUser={id:'guest-test',username:'guest',displayName:'Guest Test',status:'online'};
const receipts=new Map([[hostUser.id,[]],[guestUser.id,[]]]);const pages=new Map();let seq=0,passed=0;
function check(label,value){assert.ok(value,label);passed++;console.log('PASS '+label);}
function mock({user,peer}){window.__OPEN_CORD_TEST_P2P__=true;const NativePC=window.RTCPeerConnection;window.RTCPeerConnection=class extends NativePC{async setRemoteDescription(description){const result=await super.setRemoteDescription(description);if(description.type==='answer'&&window.__testFailNextAnswer){window.__testFailNextAnswer=false;this.close();this.dispatchEvent(new Event('connectionstatechange'));}return result;}};localStorage.setItem('opencord.locale','en');localStorage.setItem('opencord.notifyPromptDismissed','1');const callbacks=new Map(),events=new Map();let seq=0;window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}};window.__emit=(event,payload)=>{for(const id of events.get(event)||[])callbacks.get(id)?.({id,event,payload});};const conversation={conversationId:'dm-test',peer,messages:[]};window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(cb){const id=++seq;callbacks.set(id,cb);return id;},unregisterCallback(id){callbacks.delete(id);},convertFileSrc(p){return p;},invoke:async(cmd,args={})=>{switch(cmd){case 'auth_restore':return user;case 'messages_direct':return conversation;case 'messages_history':return [];case 'conversations_list':return [{conversationId:'dm-test',peer,lastMessage:null,updatedAt:new Date().toISOString()}];case 'conversation_preferences':return {pinned:false,clearedAt:null,pinnedMessageIds:[]};case 'friends_overview':return {friends:[peer],incoming:[],outgoing:[],blocked:[]};case 'local_outbox_load':case 'presence_list':return [];case 'check_updates':return {available:false};case 'p2p_controls_load':return window.__getReceipts(user.id);case 'p2p_control_send':return window.__relayControl(args);case 'plugin:event|listen':events.set(args.event,[...(events.get(args.event)||[]),args.handler]);return args.handler;case 'plugin:event|unlisten':return null;default:return null;}}};}
async function open(user,peer){const android=Boolean(androidUrl&&user.id===guestUser.id);const context=await browser.newContext({viewport:android?{width:393,height:873}:{width:1280,height:840},isMobile:android,hasTouch:android});const page=await context.newPage();pages.set(user.id,page);await page.exposeFunction('__getReceipts',id=>receipts.get(id)||[]);await page.exposeFunction('__relayControl',async({accountId,control})=>{assert.equal(accountId,user.id);assert.equal(control.senderId,user.id);assert.equal(control.targetId,peer.id);const r={conversationId:'dm-test',messageId:'control-'+(++seq),senderId:user.id,createdAt:new Date().toISOString(),control};for(const id of [user.id,peer.id])receipts.get(id).push(r);const msg={id:r.messageId,senderId:r.senderId,content:'[Community '+(control.kind==='invite'?'invitation':'connection')+']',createdAt:r.createdAt,communityControl:control};for(const id of [user.id,peer.id]){const p=pages.get(id);if(p)await p.evaluate(payload=>window.__emit?.('message-created',payload),{event:'message.created',conversationId:'dm-test',message:msg,notify:false}).catch(()=>{});}return msg;});await page.addInitScript(mock,{user,peer});await page.goto((android?androidUrl:url)+'?platform='+(android?'android':'desktop'));await page.locator('.conversation-card').first().waitFor();if(android)await page.locator('.conversation-card').first().tap();return {context,page,user};}
const community=page=>page.locator('.rail-item').filter({has:page.locator('svg.lucide-radio')}).click();
const roster=page=>page.getByTestId('p2p-tab-members').click();
const baseline=process.env.OPENCORD_SELECTION_BASELINE==='1';
const saved=page=>page.evaluate(()=>JSON.parse(localStorage.getItem('opencord-p2p-test-rooms:guest-test')||'[]').map(r=>({roomId:r.roomId,title:r.title,history:r.history.map(m=>m.text)})));
const openGuestList=async g=>{if(await g.getByTestId('p2p-room-list').isVisible())await g.getByTestId('p2p-room-list').click();};
const roomRow=(page,title)=>page.getByTestId('p2p-saved-room').filter({hasText:title});
async function hostCreate(h,title){
 if(await h.getByTestId('p2p-room-list').isVisible())await h.getByTestId('p2p-room-list').click();
 await h.locator('.p2p-home input').fill(title);await h.getByTestId('p2p-create').click();await h.getByTestId('p2p-tab-members').waitFor();
 await h.locator('.p2p-invite').click();await h.getByTestId('p2p-friend-select').selectOption(guestUser.id);await h.getByTestId('p2p-send-invite').click();
 await h.getByText('Invitation sent in your direct chat.',{exact:false}).first().waitFor();
 return receipts.get(guestUser.id).filter(r=>r.control.kind==='invite').at(-1);
}
async function accept(g,r){await g.locator('#message-'+r.messageId+' .community-message-accept').waitFor();await g.locator('#message-'+r.messageId+' .community-message-accept').click();}
async function joined(h,g){await g.getByTestId('p2p-tab-members').waitFor();await roster(h);await roster(g);await h.getByTestId('p2p-participant').filter({hasText:guestUser.displayName}).waitFor();await g.getByTestId('p2p-participant').filter({hasText:hostUser.displayName}).waitFor();}
try{
 const H=await open(hostUser,guestUser),G=await open(guestUser,hostUser),h=H.page,g=G.page;
 await community(h);
 const A=await hostCreate(h,'Alpha saved room');await accept(g,A);await joined(h,g);
 await h.locator('.p2p-compose input:not([type=file])').fill('Alpha-only history');await h.locator('.p2p-compose button[type=submit]').click();
 await g.getByTestId('p2p-message').filter({hasText:'Alpha-only history'}).waitFor();
 check('first invited room connected and saved', (await saved(g)).some(r=>r.roomId===A.control.roomId&&r.history.includes('Alpha-only history')));
 await g.getByTestId('p2p-voice-toggle').click();await g.getByTestId('p2p-voice-state').filter({hasText:'Voice connected'}).waitFor();
 await g.getByTestId('p2p-back-chat').click();
 const B=await hostCreate(h,'Beta newest room');
 const offersBefore=receipts.get(guestUser.id).filter(r=>r.control.kind==='offer').length;
 await accept(g,B);
 if(baseline){
  await g.getByRole('alert').filter({hasText:'Return to the community list'}).waitFor({timeout:8000});
  console.log('BASELINE BUG: guest remains previous active room',await g.locator('.p2p-room-footer span').innerText(),'new offer count',receipts.get(guestUser.id).filter(r=>r.control.kind==='offer').length-offersBefore);
  process.exitCode=0;
 }else{
  await g.getByTestId('p2p-switch-confirm').waitFor();
  check('different exact invitation asks before stopping active room microphone',await g.getByTestId('p2p-switch-confirm').innerText().then(x=>x.includes('Alpha saved room')&&x.includes('Beta newest room')));
  await g.getByTestId('p2p-cancel-switch').click();await g.getByTestId('p2p-switch-confirm').waitFor({state:'detached'});
  check('Cancel retains old room, active voice and no new offer',await g.getByTestId('p2p-voice-state').innerText().then(x=>x.includes('Voice connected'))&&(await g.locator('.p2p-room-footer span').innerText())==='Alpha saved room'&&receipts.get(guestUser.id).filter(r=>r.control.kind==='offer').length===offersBefore);
  await g.getByTestId('p2p-back-chat').click();await accept(g,B);await g.getByTestId('p2p-switch-confirm').waitFor();await g.getByTestId('p2p-confirm-switch').click();
  await joined(h,g);
  check('confirmed switch stops prior room capture',await g.getByTestId('p2p-voice-state').innerText().then(x=>x.includes('Not connected')));
  check('newest exact Beta invitation switches from previously active Alpha room',(await g.locator('.p2p-room-footer span').innerText())==='Beta newest room');
  check('both independent saved rooms and prior history retained',(await saved(g)).some(r=>r.roomId===A.control.roomId&&r.history.includes('Alpha-only history'))&&(await saved(g)).some(r=>r.roomId===B.control.roomId));
  check('Alpha-only history does not appear in Beta room',(await g.getByTestId('p2p-message').filter({hasText:'Alpha-only history'}).count())===0);
  await g.getByTestId('p2p-voice-toggle').click();await g.getByTestId('p2p-voice-state').filter({hasText:'Voice connected'}).waitFor();
  await g.getByTestId('p2p-back-chat').click();const sameBefore=receipts.get(guestUser.id).filter(r=>r.control.kind==='offer').length;
  await accept(g,B);await g.locator('.p2p-room-footer span').filter({hasText:'Beta newest room'}).waitFor();
  await g.waitForTimeout(500);
  check('reopening same connected room sends no duplicate offer and leaves active voice',receipts.get(guestUser.id).filter(r=>r.control.kind==='offer').length===sameBefore&&await g.getByTestId('p2p-switch-confirm').count()===0&&await g.getByTestId('p2p-voice-state').innerText().then(x=>x.includes('Voice connected')));
  await g.getByTestId('p2p-back-chat').click();
  const bad={...B, messageId:'bad-room-binding',control:{...B.control,roomId:A.control.roomId}};
  receipts.get(guestUser.id).push(bad);
  await g.evaluate(r=>window.__emit('message-created',{event:'message.created',conversationId:r.conversationId,message:{id:r.messageId,senderId:r.senderId,createdAt:r.createdAt,content:'[Community invitation]',communityControl:r.control},notify:false}),bad);
  await accept(g,bad);await g.getByRole('alert').filter({hasText:'Invitation room or expiration mismatch'}).waitFor();
  check('signed invitation room mismatch does not reset connected room or capture',(await g.locator('.p2p-room-footer span').innerText())==='Beta newest room'&&await g.getByTestId('p2p-voice-state').innerText().then(x=>x.includes('Voice connected'))&&await g.getByTestId('p2p-switch-confirm').count()===0);
  await g.getByTestId('p2p-voice-toggle').click();await g.getByTestId('p2p-voice-state').filter({hasText:'Not connected'}).waitFor();
  // Select old Alpha, then select Beta while the first operation is busy.
  // The result of Alpha must not consume the newer selected message ID.
  await g.getByTestId('p2p-back-chat').click();await accept(g,A);await g.getByTestId('p2p-back-chat').click();await accept(g,B);
  await h.getByTestId('p2p-participant').filter({hasText:guestUser.displayName}).waitFor({timeout:30000});
  await g.locator('.p2p-room-footer span').filter({hasText:'Beta newest room'}).waitFor({timeout:30000});
  check('newer selected invitation survives previous asynchronous selection',true);
  await openGuestList(g);check('saved Alpha and Beta remain independently selectable',(await roomRow(g,'Alpha saved room').count())===1&&(await roomRow(g,'Beta newest room').count())===1);
  console.log('Cross two-room selection checks passed:',passed);
 }
}finally{await browser.close();}