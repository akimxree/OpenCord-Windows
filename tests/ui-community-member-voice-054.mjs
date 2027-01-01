// Windows community selection/owner-loss regression; actual WebRTC in isolated synthetic browser contexts (optional Android guest).
// Native encryption, receipt provenance and durable vault are tested separately in Rust.
import { chromium } from 'playwright-core';import assert from 'node:assert/strict';
const url=process.env.OPENCORD_URL||'http://127.0.0.1:1420/';const androidUrl=process.env.OPENCORD_ANDROID_URL;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--disable-features=WebRtcHideLocalIpsWithMdns','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required']});
const hostUser={id:'host-test',username:'host',displayName:'Host Test',status:'online'},guestUser={id:'guest-test',username:'guest',displayName:'Guest Test',status:'online'};
const betaUser={id:'beta-test',username:'beta',displayName:'Beta Host',status:'online'};
const receipts=new Map([[hostUser.id,[]],[guestUser.id,[]],[betaUser.id,[]]]);const messages=new Map();const dm=(a,b)=>'dm-'+[a,b].sort().join('-');const pages=new Map();let seq=0,passed=0;
function check(label,value){assert.ok(value,label);passed++;console.log('PASS '+label);}
function mock({user,peers,nativeCapture}){window.__OPEN_CORD_TEST_P2P__=true;window.__qaPCs=[];window.__qaScreenTracks=[];window.__qaMicTracks=[]; const originalGum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=async constraints=>{const stream=await originalGum(constraints);window.__qaMicTracks.push(...stream.getAudioTracks());return stream;};navigator.mediaDevices.getDisplayMedia=async constraints=>{const canvas=document.createElement("canvas");canvas.width=640;canvas.height=360;const ctx=canvas.getContext("2d");let tick=0;const paint=()=>{ctx.fillStyle="#182a46";ctx.fillRect(0,0,640,360);ctx.fillStyle="#ef9650";ctx.fillRect((tick++*13)%580,80,40,40);};paint();const stream=canvas.captureStream(15);const track=stream.getVideoTracks()[0];window.__qaScreenTracks.push(track);const timer=setInterval(()=>{if(track.readyState!=="live")clearInterval(timer);else paint();},68);return stream;};if(nativeCapture){
 Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:undefined,configurable:true});
 const q={requests:[],stops:[],captureId:null,state:'idle',frame:0};window.__qaNative=q;
 const wake=()=>window.dispatchEvent(new Event('opencord-screen-frame'));
 const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;const ctx=canvas.getContext('2d');
 function jpeg(){ctx.fillStyle='#22aa55';ctx.fillRect(0,0,320,180);ctx.fillStyle='#ffffff';ctx.fillRect((q.frame++*7)%300,20,20,20);return canvas.toDataURL('image/jpeg',.9).split(',')[1];}
 window.OpenCordScreen={request(id){q.requests.push(id);if(q.captureId!==null)return false;q.captureId=id;q.state='active';wake();return true;},status(id){return q.captureId===id?q.state:'idle';},takeFrame(id){return q.captureId===id&&q.state==='active'?jpeg():'';},stop(id){q.stops.push(id);if(q.captureId===id){q.captureId=null;q.state='idle';}}};
 setInterval(wake,50);
}const NativePC=window.RTCPeerConnection;window.RTCPeerConnection=class extends NativePC{constructor(...args){super(...args);window.__qaPCs.push(this);}async setRemoteDescription(description){const result=await super.setRemoteDescription(description);if(description.type==='answer'&&window.__testFailNextAnswer){window.__testFailNextAnswer=false;this.close();this.dispatchEvent(new Event('connectionstatechange'));}return result;}};localStorage.setItem('opencord.locale','en');localStorage.setItem('opencord.notifyPromptDismissed','1');const callbacks=new Map(),events=new Map();let seq=0;window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}};window.__emit=(event,payload)=>{for(const id of events.get(event)||[])callbacks.get(id)?.({id,event,payload});};const dm=(a,b)=>'dm-'+[a,b].sort().join('-');const conversation=async peer=>({conversationId:dm(user.id,peer.id),peer,messages:await window.__getMessages(dm(user.id,peer.id))});window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(cb){const id=++seq;callbacks.set(id,cb);return id;},unregisterCallback(id){callbacks.delete(id);},convertFileSrc(p){return p;},invoke:async(cmd,args={})=>{switch(cmd){case 'auth_restore':return user;case 'messages_direct':return conversation(peers.find(p=>p.id===args.userId)||peers[0]);case 'messages_conversation':return conversation(peers.find(p=>dm(user.id,p.id)===args.conversationId)||peers[0]);case 'messages_history':return window.__getMessages(args.conversationId);case 'conversations_list':return Promise.all(peers.map(async peer=>{const id=dm(user.id,peer.id),msgs=await window.__getMessages(id);return {conversationId:id,peer,lastMessage:msgs.at(-1)||null,updatedAt:msgs.at(-1)?.createdAt||'2026-01-01T00:00:00Z'};}));case 'conversation_preferences':return {pinned:false,clearedAt:null,pinnedMessageIds:[]};case 'friends_overview':return {friends:peers,incoming:[],outgoing:[],blocked:[]};case 'local_outbox_load':case 'presence_list':return [];case 'check_updates':return {available:false};case 'p2p_controls_load':return window.__getReceipts(user.id);case 'p2p_control_send':return window.__relayControl(args);case 'plugin:event|listen':events.set(args.event,[...(events.get(args.event)||[]),args.handler]);return args.handler;case 'plugin:event|unlisten':return null;default:return null;}}};}
async function open(user,peers){const android=Boolean(androidUrl&&user.id===guestUser.id);const context=await browser.newContext({viewport:android?{width:393,height:873}:{width:1280,height:840},isMobile:android,hasTouch:android,permissions:["microphone"],...(android?{userAgent:"Mozilla/5.0 (Linux; Android 15; CPH2645) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/145.0.0.0 Mobile Safari/537.36"}:{})});const page=await context.newPage();pages.set(user.id,page);await page.exposeFunction('__getReceipts',id=>receipts.get(id)||[]);await page.exposeFunction('__getMessages',id=>messages.get(id)||[]);await page.exposeFunction('__relayControl',async({accountId,control})=>{assert.equal(accountId,user.id);assert.equal(control.senderId,user.id);assert.ok(peers.some(p=>p.id===control.targetId));const r={conversationId:dm(user.id,control.targetId),messageId:'control-'+(++seq),senderId:user.id,createdAt:new Date().toISOString(),control};for(const id of [user.id,control.targetId])receipts.get(id).push(r);const msg={id:r.messageId,senderId:r.senderId,content:'[Community '+(control.kind==='invite'?'invitation':'connection')+']',createdAt:r.createdAt,communityControl:control};messages.set(r.conversationId,[...(messages.get(r.conversationId)||[]),msg]);for(const id of [user.id,control.targetId]){const p=pages.get(id);if(p)await p.evaluate(payload=>window.__emit?.('message-created',payload),{event:'message.created',conversationId:r.conversationId,message:msg,notify:false}).catch(()=>{});}return msg;});await page.addInitScript(mock,{user,peers,nativeCapture:android});await page.goto((android?androidUrl:url)+'?platform='+(android?'android':'desktop'));await page.locator('.conversation-card').first().waitFor();if(android)await page.locator('.conversation-card').filter({hasText:peers[0].displayName}).tap();return {context,page,user};}
const community=async page=>{
 const rail=page.locator('.rail-item').filter({has:page.locator('svg.lucide-radio')});
 if(!await rail.isVisible()){
  if(await page.locator('.android-back').isVisible())await page.locator('.android-back').tap();
  await page.locator('.android-appbar-button').first().tap();
 }
 await rail.click();
};
const roster=page=>page.getByTestId('p2p-tab-members').click();
async function hostCreate(h,title){
 if(await h.getByTestId('p2p-room-list').isVisible())await h.getByTestId('p2p-room-list').click();
 await h.locator('.p2p-home input').fill(title);await h.getByTestId('p2p-create').click();await h.getByTestId('p2p-tab-members').waitFor();
 await h.locator('.p2p-invite').click();await h.getByTestId('p2p-friend-select').selectOption(guestUser.id);await h.getByTestId('p2p-send-invite').click();
 await h.getByText('Invitation sent in your direct chat.',{exact:false}).first().waitFor();
 return receipts.get(guestUser.id).filter(r=>r.control.kind==='invite').at(-1);
}
async function accept(g,r){const button=g.locator('#message-'+r.messageId+' .community-message-accept');if(!await button.isVisible()){const peer=[hostUser,betaUser].find(p=>p.id===r.control.senderId);if(await g.locator('.android-back').isVisible())await g.locator('.android-back').tap();await g.locator('.conversation-card').filter({hasText:peer.displayName}).click();}await button.waitFor();await button.click();}
async function joined(h,g,owner=hostUser){await g.getByTestId('p2p-tab-members').waitFor();await roster(h);await roster(g);await h.getByTestId('p2p-participant').filter({hasText:guestUser.displayName}).waitFor();await g.getByTestId('p2p-participant').filter({hasText:owner.displayName}).waitFor();}
const mediaStatus=g=>g.evaluate(()=>({captureId:window.__qaNative?.captureId,mics:window.__qaMicTracks.map(t=>({id:t.id,state:t.readyState})),screens:window.__qaScreenTracks.map(t=>({id:t.id,state:t.readyState})),mediaPCs:window.__qaPCs.filter(pc=>pc.getSenders().some(x=>x.track?.kind==='audio'||x.track?.kind==='video')).map(pc=>pc.connectionState)}));
const saved=page=>page.evaluate(()=>JSON.parse(localStorage.getItem('opencord-p2p-test-rooms:guest-test')||'[]').map(r=>({roomId:r.roomId,title:r.title,history:r.history.map(m=>m.text)})));
const roomRow=(page,title)=>page.getByTestId('p2p-saved-room').filter({hasText:title});
const liveTracks=items=>items.filter(t=>t.state==='live').map(t=>t.id);
const sameLive=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id));
try{
 const H=await open(hostUser,[guestUser,betaUser]),G=await open(guestUser,[hostUser,betaUser]),J=await open(betaUser,[hostUser,guestUser]),h=H.page,g=G.page,j=J.page;
 await community(h);const A=await hostCreate(h,'Members voice room');await accept(g,A);await joined(h,g);
 await h.locator('.p2p-invite').click();await h.getByTestId('p2p-friend-select').selectOption(betaUser.id);await h.getByTestId('p2p-send-invite').click();
 await j.locator('.community-message-accept').waitFor();await j.locator('.community-message-accept').click();await j.getByTestId('p2p-tab-members').waitFor();await roster(h);await roster(g);await roster(j);
 for(const p of [h,g,j])await p.getByTestId('p2p-participant').filter({hasText:betaUser.displayName}).waitFor();
 for(const p of [g,j]){
  const roles=await p.getByTestId('p2p-participant').filter({hasText:'(you)'}).getByTestId('p2p-role-chip').textContent();
  check('ordinary signed Member role, no management privilege',roles==='Member'&&await p.getByTestId('p2p-voice-toggle').isEnabled());
 }
 await g.getByTestId('p2p-voice-toggle').click();await g.getByTestId('p2p-voice-state').filter({hasText:'Voice connected'}).waitFor();
 check('first ordinary member initiates voice with owner not in voice',await h.getByTestId('p2p-voice-state').innerText()==='Not connected'&&liveTracks((await mediaStatus(g)).mics).length>0);
 await j.getByTestId('p2p-voice-toggle').click();await j.getByTestId('p2p-voice-state').filter({hasText:'Voice connected'}).waitFor();
 const stats=page=>page.evaluate(async()=>{let samples=0,bytes=0,energy=0,connected=false;for(const pc of window.__qaPCs){(await pc.getStats()).forEach(s=>{if(s.type==='inbound-rtp'&&(s.kind==='audio'||s.mediaType==='audio')){samples+=s.totalSamplesReceived||0;bytes+=s.bytesReceived||0;energy+=s.totalAudioEnergy||0;connected||=pc.connectionState==='connected';}})}return {samples,bytes,energy,connected};});
 let a,b;const deadline=Date.now()+25000;while(Date.now()<deadline){a=await stats(g);b=await stats(j);if(a.samples>10000&&b.samples>10000)break;await g.waitForTimeout(250);}
 const grew=(c,d)=>c.connected&&d.connected&&c.samples>a.samples&&d.samples>b.samples&&a.samples>10000&&b.samples>10000&&c.energy>0&&d.energy>0;
 const growthDeadline=Date.now()+10000;let c=a,d=b;
 do{await g.waitForTimeout(500);c=await stats(g);d=await stats(j);}while(!grew(c,d)&&Date.now()<growthDeadline);
 console.log('Audio RTP',JSON.stringify({a,b,c,d,owner:await stats(h)}));
 check('second ordinary member joins and both send actual advancing audio RTP',grew(c,d));
 check('owner never captures or receives voice when not joined',liveTracks((await mediaStatus(h)).mics).length===0&&(await stats(h)).samples===0);
 await roster(h);await h.getByTestId('p2p-participant').filter({hasText:guestUser.displayName}).locator('.p2p-member-row').click();await h.getByTestId('p2p-member-mute').click();
 await g.waitForFunction(()=>window.__qaMicTracks.every(t=>t.readyState==='ended'));check('explicit moderator mute still denies member capture',await g.getByTestId('p2p-voice-toggle').isDisabled());
 console.log('Ordinary member voice checks passed:',passed);
}finally{await browser.close();}
