
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  window.__testCalls=[];window.__emit=(event,payload)=>{for(const id of listeners.get(event)||[])handlers.get(id)?.({id,event,payload});};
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
        case 'messages_direct':{const c=data.chats.find(row=>row.peer.id===args.userId)||data.chats[0];return {...c,messages:c.messages.filter(m=>!prefs[c.conversationId].clearedAt||m.createdAt>prefs[c.conversationId].clearedAt)};}
        case 'messages_history':return [];
        case 'conversations_list':return data.chats.map(c=>({conversationId:c.conversationId,peer:c.peer,lastMessage:prefs[c.conversationId].clearedAt?null:c.messages.at(-1),updatedAt:c.messages.at(-1)?.createdAt||'2020-01-01T00:00:00Z',...prefs[c.conversationId]}));
        case 'conversation_preferences':return prefs[args.conversationId];
        case 'conversation_pin':prefs[args.conversationId].pinned=args.pinned;return prefs[args.conversationId];
        case 'message_pin':prefs['c-alice'].pinnedMessageIds=args.pinned?[args.messageId]:[];return prefs['c-alice'];
        case 'conversation_clear':prefs[args.conversationId].clearedAt=new Date().toISOString();prefs[args.conversationId].pinnedMessageIds=[];return prefs[args.conversationId];
        case 'friends_overview':return {friends:[data.alice,data.bob],incoming:[],outgoing:[],blocked:[]};
        case 'friends_search':return [data.bob];
        case 'presence_list':case 'local_outbox_load':case 'attachments_list':case 'devices_list':return [];
        case 'check_updates':return {available:false,currentVersion:'0.5.0'};
        case 'attachments_upload_recorded':{const id='media-'+args.mimeType;window.__mediaData=args.dataBase64;const message={id,senderId:data.self.id,content:'📎 recorded.webm',createdAt:new Date().toISOString()};return {message,attachment:{id:'a-'+id,messageId:id,originalFilename:'voice-test.webm',mimeType:args.mimeType,sizeBytes:1000,createdAt:message.createdAt}};}
        case 'attachments_preview':return 'data:'+args.mimeType+';base64,'+window.__mediaData;
        default:return null;
      }
    }};
}
const fakeDir=fs.mkdtempSync(path.join(os.tmpdir(),'opencord-recording-050-'));const cameraFile=path.join(fakeDir,'camera-720p30.y4m');const fd=fs.openSync(cameraFile,'w');try{fs.writeSync(fd,'YUV4MPEG2 W1280 H720 F30:1 Ip A1:1 C420jpeg\n');const frame=Buffer.alloc(1280*720*3/2,128);for(let n=0;n<10;n++){for(let y=0;y<720;y++)for(let x=0;x<1280;x++)frame[y*1280+x]=36+(((x+n*7)^(y*5))%180);fs.writeSync(fd,'FRAME\n');fs.writeSync(fd,frame);}}finally{fs.closeSync(fd);}
const browser=await chromium.launch({executablePath,headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-video-capture='+cameraFile]});
try {
  const page=await browser.newPage({viewport:{width:1280,height:860},permissions:['microphone','camera']});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{localStorage.setItem('opencord.locale','ru');localStorage.setItem('opencord.notifyPromptDismissed','1');});
  await page.addInitScript(mock,data);
  await page.addInitScript(()=>{const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=async constraints=>{if(!constraints.video)return original(constraints);const audio=await original({audio:constraints.audio,video:false});const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;const ctx=canvas.getContext('2d');let n=0;const paint=()=>{ctx.fillStyle=n++%2?'#123456':'#456789';ctx.fillRect(0,0,640,480);};paint();const timer=setInterval(paint,40);const video=canvas.captureStream(24).getVideoTracks()[0];const stop=video.stop.bind(video);video.stop=()=>{clearInterval(timer);stop();};return new MediaStream([...audio.getAudioTracks(),video]);};});
  await page.goto(URL);await page.locator('.conversation-card').first().waitFor();
  await page.getByRole('button',{name:'Развернуть',exact:true}).click();
  await page.getByRole('button',{name:'Восстановить размер',exact:true}).waitFor();
  console.log('PASS maximize -> restore');
  await page.locator('.conversation-card').filter({hasText:'Bob'}).click();await page.getByRole('button',{name:'Закрепить чат',exact:true}).click();
  await page.getByRole('button',{name:'Открепить чат',exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('.conversation-card')?.textContent?.includes('Bob'));
  console.log('PASS pin sorts chat to top');
  await page.locator('.conversation-card').filter({hasText:'Alice'}).click();
  await page.locator('.stream-bubble').getByText('Secret test text',{exact:true}).click({button:'right'});
  await page.getByRole('menuitem',{name:'Закрепить сообщение'}).click();
  await page.locator('.pinned-message-list').getByText('Secret test text').waitFor();
  console.log('PASS pin message is shown');
  await page.getByRole('button',{name:'Очистить историю',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Очистить только у меня'}).click();
  assert.equal(await page.evaluate(()=>window.__testCalls.filter(x=>x.cmd==='conversation_clear').length),0);
  await page.getByRole('dialog').getByRole('button',{name:'Подтвердить'}).click();
  await page.waitForFunction(()=>!document.body.textContent.includes('Secret test text'));
  assert.ok(await page.evaluate(()=>window.__testCalls.some(x=>x.cmd==='conversation_clear'&&x.args.conversationId==='c-alice')));
  console.log('PASS confirmed clear removes personal history');
  await page.getByRole('button',{name:'Голосовое сообщение',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Записать'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Остановить'}).waitFor();await page.waitForTimeout(1000);
  await page.getByRole('dialog').getByRole('button',{name:'Остановить'}).click();
  await page.getByRole('dialog').locator('.oc-media-player--audio').waitFor();
  assert.equal(await page.getByRole('dialog').locator('audio[controls]').count(),0);
  assert.equal(await page.evaluate(()=>window.__testCalls.filter(x=>x.cmd==='attachments_upload_recorded').length),0);
  await page.getByRole('dialog').getByRole('button',{name:'Отправить'}).click();
  await page.locator('.oc-media-player.attachment-audio-preview').waitFor();
  assert.equal(await page.locator('.attachment-audio-preview audio[controls]').count(),0);
  assert.ok(await page.evaluate(()=>window.__testCalls.some(x=>x.cmd==='attachments_upload_recorded'&&x.args.mimeType==='audio/webm'&&x.args.dataBase64.length>100)));
  console.log('PASS voice record-preview-explicit-send');
  await page.getByRole('button',{name:'Видеосообщение',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Записать'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Остановить'}).waitFor();
  await page.waitForFunction(()=>{const v=document.querySelector('[role=dialog] video');return v?.videoWidth>0&&v.readyState>=2;},null,{timeout:15000}).catch(async e=>{console.error('video capture',await page.getByRole('dialog').innerText());throw e;});await page.waitForTimeout(2000);
  await page.getByRole('dialog').getByRole('button',{name:'Остановить'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Отправить'}).waitFor({timeout:15000}).catch(async e=>{console.error('video preview',await page.getByRole('dialog').innerText());throw e;});
  await page.getByRole('dialog').locator('.oc-media-player--video video').waitFor();
  assert.equal(await page.getByRole('dialog').locator('video[controls]').count(),0);
  assert.equal(await page.evaluate(()=>window.__testCalls.filter(x=>x.cmd==='attachments_upload_recorded').length),1);
  await page.getByRole('dialog').getByRole('button',{name:'Отправить'}).click();
  await page.locator('.attachment-video-preview').waitFor();
  assert.ok(await page.evaluate(()=>window.__testCalls.some(x=>x.cmd==='attachments_upload_recorded'&&x.args.mimeType==='video/webm'&&x.args.dataBase64.length>100)));
  console.log('PASS video record-preview-explicit-send');
  await page.getByRole('button',{name:'Друзья',exact:true}).click();await page.getByRole('button',{name:'Мой QR-код'}).click();
  await page.getByRole('dialog').locator('img[src^="data:image/png"]').waitFor();await page.getByRole('dialog').getByRole('button',{name:'Закрыть'}).click();
  await page.getByRole('button',{name:'Сканировать QR-код'}).click();
  const invalid=await QRCode.toBuffer('https://example.com/opencord://friend/bob');
  await page.getByRole('dialog').locator('input[type=file]').setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:invalid});
  await page.getByRole('dialog').getByRole('alert').waitFor();
  assert.equal(await page.getByRole('textbox',{name:'Поиск пользователей по логину'}).inputValue(),'');
  console.log('PASS invalid QR is rejected without opening a website');
  const image=await QRCode.toBuffer('opencord://friend/bob');
  await page.getByRole('dialog').locator('input[type=file]').setInputFiles({name:'bob.png',mimeType:'image/png',buffer:image});
  await page.getByRole('textbox',{name:'Поиск пользователей по логину'}).waitFor();
  assert.equal(await page.getByRole('textbox',{name:'Поиск пользователей по логину'}).inputValue(),'');
  await page.waitForFunction(()=>window.__testCalls.some(x=>x.cmd==='friends_request'&&x.args.userId==='u-bob'));
  assert.equal(await page.evaluate(()=>window.__testCalls.filter(x=>x.cmd==='friends_request').length),1);
  console.log('PASS QR scan requests the exact user automatically');
  await page.evaluate(()=>window.__emit('friends-changed',{kind:'request',fromUserId:'u-bob'}));
  await page.getByRole('button',{name:'Уведомления',exact:true}).click();
  await page.locator('.notif-item').first().waitFor();
  assert.ok(await page.locator('.notif-item').first().innerText());
  console.log('PASS friend request recorded in activity notifications');
  assert.deepEqual(errors,[]);
  const authPage=await browser.newPage({viewport:{width:1280,height:860}});await authPage.addInitScript(()=>localStorage.setItem('opencord.locale','ru'));await authPage.addInitScript(mock,{...data,self:null});
  await authPage.goto(URL);await authPage.getByRole('button',{name:'Нет аккаунта? Зарегистрироваться'}).click();
  await authPage.getByText('Требования к регистрации',{exact:true}).waitFor();
  await authPage.locator('.auth-field input').nth(0).fill('New user');
  await authPage.locator('input[autocomplete=username]').fill('newuser');
  await authPage.locator('input[type=password]').fill('test-pass-123');
  await authPage.getByRole('button',{name:'Регистрация',exact:true}).click();
  await authPage.getByText(/Попробуйте снова через/).waitFor();
  assert.equal(await authPage.getByRole('button',{name:'Регистрация',exact:true}).isDisabled(),true);
  console.log('PASS registration rules + server Retry-After countdown');
} finally {await browser.close();fs.rmSync(cameraFile,{force:true});fs.rmdirSync(fakeDir);}
