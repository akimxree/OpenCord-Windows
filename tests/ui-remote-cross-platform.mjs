// Two real Chromium WebRTC peers with mocked Tauri transport. This exercises
// the complete call path: invite -> accept -> screen share -> expanded viewer
// -> remote-control consent -> ordered mouse input -> stop -> hangup.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const PAGE_URL=process.env.OPENCORD_URL||'http://127.0.0.1:1425/';
const ANDROID_URL=process.env.OPENCORD_ANDROID_URL||'http://127.0.0.1:1426/';
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

function mockTauri({ self, peer }) {
  const callbacks = new Map();
  const events = new Map();
  let nextId = 1;
  const third={id:'u-extra',username:'extra',displayName:'Extra',status:'online'};
  window.__mockCalls = [];
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener(event, eventId) {
      const listeners = events.get(event);
      if (!listeners) return;
      const remaining = listeners.filter((listener) => listener.id !== eventId);
      if (remaining.length) events.set(event, remaining);
      else events.delete(event);
    },
  };
  window.__emit = (event, payload) => {
    const delivered = [];
    for (const listener of events.get(event) || []) {
      const callback = callbacks.get(listener.callbackId);
      if (!callback) continue;
      callback({ event, id: listener.id, payload });
      delivered.push(listener.id);
    }
    return delivered;
  };
  window.__eventNames = () => Array.from(events.keys());
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback(callback) { const id = nextId++; callbacks.set(id, callback); return id; },
    unregisterCallback(id) { callbacks.delete(id); },
    convertFileSrc(path) { return path; },
    invoke: async (cmd, args = {}) => {
      window.__mockCalls.push({ cmd, args });
      switch (cmd) {
        case 'auth_restore': return self;
        case 'messages_direct': return args.userId===third.id?{conversationId:'c-extra',peer:third,messages:[]}:{ conversationId: 'c-call', peer, messages: [] };
        case 'messages_history': return [];
        case 'conversations_list': return [{ conversationId: 'c-call', peer, lastMessage: null, updatedAt: new Date().toISOString() },{conversationId:'c-extra',peer:third,lastMessage:null,updatedAt:new Date().toISOString()}];
        case 'friends_overview': return { friends: [peer], incoming: [], outgoing: [], blocked: [] };
        case 'presence_list': return [{ userId: peer.id, status: 'online' }];
        case 'local_outbox_load': return [];
        case 'local_history_load': return null;
        case 'check_updates': return { available: false, currentVersion: '0.0.0-test' };
        case 'devices_list': return [];
        case 'call_ice_config': return { iceServers: [] };
        case 'remote_sign_signal': return 'test-signature';
        case 'remote_verify_peer_signal': if(window.__holdVerification&&args.payload.includes('|remote_input|')){window.__holdVerification=false;await new Promise(r=>setTimeout(r,350));}return args.signature==='test-signature';
        case 'remote_input_begin': {const safe=!!args.fullMonitorVerified&&window.__singleMonitor!==false;window.__nativeRemote={generation:args.generation,active:false,pending:true,next:0};return {...args.permissions,mouse:safe&&args.permissions.mouse,keyboard:safe&&args.permissions.keyboard};}
        case 'remote_input_grant': if(!window.__nativeRemote?.pending||window.__nativeRemote.generation!==args.generation)throw 'stale local grant';window.__nativeRemote.pending=false;window.__nativeRemote.active=true;window.__nativeRemote.permissions=args.permissions;return null;
        case 'remote_input_deny':case 'remote_input_stop':if(window.__nativeRemote?.generation===args.generation){window.__nativeRemote.active=false;window.__nativeRemote.pending=false;}return null;
        case 'remote_input_call_ended':window.__nativeRemote=null;return null;
        case 'remote_input_execute': if(!window.__nativeRemote?.active||window.__nativeRemote.generation!==args.generation||window.__nativeRemote.next!==args.seq)throw 'stale execution';window.__nativeRemote.next++;if(args.action.kind==='unicodeKey'&&(!window.__nativeRemote.permissions?.keyboard||!(/^[A-Za-zА-Яа-яЁё]$/.test(args.action.text))))throw 'invalid letter';return args.fullMonitorVerified===true;
        case 'call_signal':
          if (args.signalType === 'remote_input' && window.__remoteRateLimit > 0) {
            window.__remoteRateLimit -= 1;
            window.__remoteRateLimitHits = (window.__remoteRateLimitHits || 0) + 1;
            throw 'Слишком много запросов. Попробуйте чуть позже.';
          }
          await window.__sendCallSignal({ callId: args.callId, conversationId: args.conversationId, targetUserId: args.targetUserId, fromUserId: self.id, signalType: args.signalType, payload: args.payload });
          return null;
        case 'plugin:event|listen': {
          const eventId = args.handler;
          const listeners = events.get(args.event) || [];
          listeners.push({ id: eventId, callbackId: args.handler });
          events.set(args.event, listeners);
          return eventId;
        }
        case 'plugin:event|unlisten': {
          const listeners = (events.get(args.event) || []).filter((listener) => listener.id !== args.eventId);
          if (listeners.length) events.set(args.event, listeners);
          else events.delete(args.event);
          return null;
        }
        default: return null;
      }
    },
  };
}

function stubDisplayMedia() {
  // Synthetic camera frames make browser-only media tests deterministic on
  // headless Windows runners. The mic remains Chromium's fake media device.
  const realGetUserMedia=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia=async constraints=>{
    if(!constraints.video)return realGetUserMedia(constraints);
    const audio=constraints.audio?await realGetUserMedia({audio:constraints.audio,video:false}):new MediaStream();
    const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;const ctx=canvas.getContext('2d');let n=0;
    const paint=()=>{ctx.fillStyle=n++%2?'#314155':'#4a6b80';ctx.fillRect(0,0,640,480);};paint();const timer=setInterval(paint,40);
    const track=canvas.captureStream(24).getVideoTracks()[0];const stop=track.stop.bind(track);track.stop=()=>{clearInterval(timer);stop();};
    return new MediaStream([...audio.getAudioTracks(),track]);
  };
  window.__displayCalls = [];
  window.__screenSenderParameters = [];
  window.__allSenderParameters = [];
  window.__forceCpuLimit = false;
  window.__peerConnections = [];
  const NativePeerConnection = window.RTCPeerConnection;
  window.RTCPeerConnection = new Proxy(NativePeerConnection, {
    construct(target, args) {
      const connection = Reflect.construct(target, args, target);
      const nativeGetStats = connection.getStats.bind(connection);
      connection.getStats = async (...statsArgs) => {
        const report = await nativeGetStats(...statsArgs);
        if (!window.__forceCpuLimit) return report;
        // Simulate a loaded PC: the encoder reports a continuous CPU limit.
        const augmented = new Map();
        report.forEach((stat, id) => {
          if (stat.type === 'outbound-rtp' && (stat.kind === 'video' || stat.mediaType === 'video')) {
            augmented.set(id, { ...stat, qualityLimitationReason: 'cpu' });
          } else {
            augmented.set(id, stat);
          }
        });
        return augmented;
      };
      window.__peerConnections.push(connection);
      return connection;
    },
  });
  const originalSetParameters = RTCRtpSender.prototype.setParameters;
  RTCRtpSender.prototype.setParameters = function(parameters) {
    if (parameters?.encodings?.some((encoding) => (encoding.maxBitrate || 0) >= 3_500_000 && encoding.maxFramerate === 30)) {
      window.__screenSenderParameters.push(structuredClone(parameters));
    }
    if (parameters?.encodings?.some((encoding) => (encoding.maxBitrate || 0) >= 1_000_000)) {
      window.__allSenderParameters.push(structuredClone(parameters));
    }
    return originalSetParameters.call(this, parameters);
  };
  navigator.mediaDevices.getDisplayMedia = async (constraints) => {
    window.__displayCalls.push(structuredClone(constraints));
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 360;
    const context = canvas.getContext('2d');
    let tick = 0;
    setInterval(() => {
      tick += 1;
      context.fillStyle = '#152238'; context.fillRect(0, 0, 640, 360);
      context.fillStyle = '#38bdf8'; context.fillRect((tick * 13) % 590, 110, 50, 50);
      context.fillStyle = '#f5f7fa'; context.font = '24px sans-serif'; context.fillText('OpenCord screen ' + tick, 24, 40);
    }, 50);
    const stream = canvas.captureStream(20);
    window.__displayStream = stream;
    const track=stream.getVideoTracks()[0]; const settings=track.getSettings.bind(track); track.getSettings=()=>({...settings(),displaySurface:window.__captureSurface||'monitor'});
    return stream;
  };
}

const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
let passed = 0;
const check = (name, condition, detail = '') => { assert.ok(condition, name + ' ' + detail); passed += 1; console.log('PASS ' + name); };

try {
  const anna = { id: 'u-anna', username: 'anna', displayName: 'Anna', status: 'online' };
  const boris = { id: 'u-boris', username: 'boris', displayName: 'Boris', status: 'online' };
  const contextA = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ['microphone', 'camera'] });
  const contextB=await browser.newContext({viewport:{width:393,height:873},isMobile:true,hasTouch:true,permissions:['microphone','camera']});
  const a = await contextA.newPage();
  const b = await contextB.newPage();
  const errors = [];
  const relayed = [];
  for (const page of [a, b]) {
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  }
  let legacyPeer=false;
  await a.exposeFunction('__sendCallSignal', async (message) => {
    if(legacyPeer&&message.signalType==='remote_consent'){const body=JSON.parse(message.payload.body);delete body.unicodeKeyboard;message={...message,payload:{...message.payload,body:JSON.stringify(body)}};}
    relayed.push(message);
    if (message.targetUserId === boris.id) await b.evaluate((payload) => window.__emit('call-event', { event: 'call.signal', ...payload }), message);
    if(message.signalType==='remote_consent'&&JSON.parse(message.payload.body).accepted)await new Promise(r=>setTimeout(r,700));
  });
  await b.exposeFunction('__sendCallSignal', async (message) => {
    relayed.push(message);
    if (message.targetUserId === anna.id) await a.evaluate((payload) => window.__emit('call-event', { event: 'call.signal', ...payload }), message);
  });
  for (const [page, self, peer] of [[a, anna, boris], [b, boris, anna]]) {
    await page.addInitScript(() => { try { localStorage.setItem('opencord.locale', 'en'); localStorage.setItem('opencord.notifyPromptDismissed', '1'); } catch { /* ignore */ } });
    await page.addInitScript(mockTauri, { self, peer });
    await page.addInitScript(stubDisplayMedia);
    await page.goto(page===a?PAGE_URL+'?platform=desktop':ANDROID_URL+'?platform=android',{waitUntil:'domcontentloaded'});
    await page.locator('.conversation-card').first().waitFor({ timeout: 20000 }).catch(async (error) => {
      console.error('startup diagnostics', JSON.stringify(errors), (await page.locator('body').innerText()).slice(0, 1200));
      throw error;
    });
  }
  await a.waitForTimeout(400);

  await a.locator('.stage-actions .stage-action').first().click();
  await b.locator('.call-control--incoming-accept').waitFor({ timeout: 15000 }).catch(async (error) => {
    console.error('call diagnostics', JSON.stringify({ relayed, aCalls: await a.evaluate(() => window.__mockCalls.filter((call) => call.cmd.includes('call'))), bCalls: await b.evaluate(() => window.__mockCalls.filter((call) => call.cmd.includes('call'))), bEvents: await b.evaluate(() => window.__eventNames()), errors, bText: (await b.locator('body').innerText()).slice(0, 800) }));
    throw error;
  });
  check('incoming call reaches the peer', true);
  await b.locator('.call-control--incoming-accept').click();
  const connectionDiagnostics = async () => ({
    relayed: relayed.filter((item) => ['invite', 'accept', 'offer', 'answer', 'ice', 'end'].includes(item.signalType)).map((item) => ({ type: item.signalType, from: item.fromUserId, to: item.targetUserId, callId: item.callId })),
    a: await a.evaluate(() => ({
      text: document.body.innerText.slice(-500),
      events: window.__eventNames?.() ?? [],
      connections: (window.__peerConnections ?? []).map((connection) => ({ state: connection.connectionState, ice: connection.iceConnectionState, signaling: connection.signalingState })),
      calls: window.__mockCalls.filter((call) => call.cmd.includes('call')).map((call) => ({ cmd: call.cmd, type: call.args.signalType })),
    })),
    b: await b.evaluate(() => ({
      text: document.body.innerText.slice(-500),
      events: window.__eventNames?.() ?? [],
      connections: (window.__peerConnections ?? []).map((connection) => ({ state: connection.connectionState, ice: connection.iceConnectionState, signaling: connection.signalingState })),
      calls: window.__mockCalls.filter((call) => call.cmd.includes('call')).map((call) => ({ cmd: call.cmd, type: call.args.signalType })),
    })),
    errors,
  });
  const waitConnected = (page, label) => page.locator('.video-call-panel--connected').waitFor({ timeout: 25000 }).catch(async (error) => {
    console.error(label + ' connect diagnostics', JSON.stringify(await connectionDiagnostics()));
    throw error;
  });
  await waitConnected(a, 'a');
  await waitConnected(b, 'b');
  // Everything below runs only against the synthetic transport and fake display.
  const request=()=>b.locator('.remote-control-btn').filter({hasText:/request remote/i}).click();
  const deny=()=>a.locator('.remote-consent .remote-control-btn').filter({hasText:/deny|decline/i}).click();
  const allow=()=>a.locator('.remote-consent .remote-control-btn').filter({hasText:/allow/i}).click();
  const ownerCount=()=>a.evaluate(()=>window.__mockCalls.filter(call=>call.cmd==='remote_input_execute').length);
  const packets=(type)=>relayed.filter(p=>p.signalType===type);
  const replay=(page,packet)=>page.evaluate(payload=>window.__emit('call-event',{event:'call.signal',...payload}),packet);
  await a.locator('.call-control').filter({has:a.locator('svg.lucide-screen-share')}).click();
  await b.locator('.remote-control-btn').filter({hasText:/request remote/i}).waitFor();
  await request();await a.locator('.remote-consent').waitFor();
  const firstRequest=packets('remote_request').at(-1);assert(JSON.parse(firstRequest.payload.body).sessionId);
  await deny();await b.locator('.remote-control-btn').filter({hasText:/request remote/i}).waitFor();
  check('denied Android request cannot send host inputs',await ownerCount()===0&&await b.locator('.mobile-remote-controls').count()===0);
  await request();await a.locator('.remote-consent').waitFor();const secondRequest=packets('remote_request').at(-1);assert.notEqual(JSON.parse(secondRequest.payload.body).sessionId,JSON.parse(firstRequest.payload.body).sessionId);
  await allow();await b.locator('.mobile-remote-controls').waitFor();
  const oldConsent=packets('remote_consent').at(-1);
  await a.evaluate(()=>window.__holdVerification=true);await b.locator('.mobile-trackpad-buttons button').first().tap();await a.waitForFunction(()=>window.__nativeRemote?.next>=2);check('slow first signature cannot reorder later pointer release',await a.evaluate(()=>window.__nativeRemote.next===2));
  const oldInput=packets('remote_input').at(-1);check('Android mouse click reaches mocked Windows owner only after consent',await ownerCount()===2);
  const pad=b.locator('.mobile-trackpad');await pad.scrollIntoViewIfNeeded();const box=await pad.boundingBox();const cdp=await contextB.newCDPSession(b);const x=box.x+box.width*.3,y=box.y+box.height*.5;await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+35,y:y+5}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await a.waitForFunction(()=>window.__mockCalls.some(call=>call.cmd==='remote_input_execute'&&call.args.action.kind==='mouseMove'));check('mobile touch trackpad drag maps to a mocked Windows pointer movement',true);await cdp.detach();await b.waitForTimeout(500);
  const keyboardToggle=b.locator('.mobile-remote-controls button').filter({hasText:/keyboard/i});await keyboardToggle.tap();assert.equal(await keyboardToggle.getAttribute('aria-expanded'),'true');
  const keyboard=b.locator('.mobile-remote-keyboard');
  assert.equal(JSON.parse(oldConsent.payload.body).unicodeKeyboard,true);
  await keyboard.getByRole('button',{name:'RU',exact:true}).tap();
  await keyboard.getByRole('button',{name:'я',exact:true}).tap();
  await keyboard.getByRole('button',{name:'Uppercase letter',exact:true}).tap();
  await keyboard.getByRole('button',{name:'Ё',exact:true}).tap();
  await keyboard.getByRole('button',{name:'EN',exact:true}).tap();
  await keyboard.getByRole('button',{name:'q',exact:true}).tap();
  await keyboard.getByRole('button',{name:'Enter',exact:true}).tap();
  await a.waitForFunction(()=>window.__mockCalls.filter(call=>call.cmd==='remote_input_execute'&&call.args.action.kind==='unicodeKey').length===3&&window.__mockCalls.filter(call=>call.cmd==='remote_input_execute'&&call.args.action.kind==='key').length===2);
  const letters=await a.evaluate(()=>window.__mockCalls.filter(call=>call.cmd==='remote_input_execute'&&call.args.action.kind==='unicodeKey').map(call=>call.args.action.text));
  check('RU lowercase/uppercase and EN letters arrive as exactly one layout-independent input each',JSON.stringify(letters)===JSON.stringify(['я','Ё','q']));
  check('special key stays paired virtual press/release',await a.evaluate(()=>{const calls=window.__mockCalls.filter(call=>call.cmd==='remote_input_execute'&&call.args.action.kind==='key');return calls.length===2&&calls[0].args.action.vk===13&&!calls[0].args.action.up&&calls[1].args.action.up;}));
  const oldUnicode=packets('remote_input').find(p=>JSON.parse(p.payload.body).action.kind==='unicodeKey');
  check('keyboard does not overflow Android viewport',await b.evaluate(()=>{const r=document.querySelector('.mobile-remote-keyboard').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1;}));

  await a.locator('.call-remote-strip .remote-control-btn--danger').click();await b.locator('.mobile-remote-controls').waitFor({state:'detached'});
  const oldStop=packets('remote_stop').at(-1);const afterStop=await ownerCount();await replay(a,oldInput);await replay(a,oldUnicode);await replay(b,oldConsent);await b.waitForTimeout(300);check('revoked input and stale consent ignored',await ownerCount()===afterStop&&await b.locator('.mobile-remote-controls').count()===0);
  await request();await a.locator('.remote-consent').waitFor();await replay(b,oldConsent);await b.waitForTimeout(200);check('old consent cannot authorize the next request',await b.locator('.mobile-remote-controls').count()===0);
  legacyPeer=true;await allow();await b.locator('.mobile-remote-controls').waitFor();await replay(a,oldInput);await replay(a,oldUnicode);await replay(b,oldStop);await b.waitForTimeout(300);check('old signed input and stop cannot act on newer grant',await ownerCount()===afterStop&&await b.locator('.mobile-remote-controls').isVisible());
  await b.locator('.mobile-trackpad-buttons button').first().tap();await a.waitForFunction(()=>window.__nativeRemote?.next>=2);check('new explicitly granted session remains functional',true);
  await keyboardToggle.tap();
  check('legacy owner disables RU and explains host update',await keyboard.getByRole('button',{name:'RU',exact:true}).isDisabled()&&await keyboard.getByText('Update OpenCord on the controlled PC',{exact:false}).isVisible());
  await keyboard.getByRole('button',{name:'Q',exact:true}).tap();
  await a.waitForFunction(()=>window.__mockCalls.filter(call=>call.cmd==='remote_input_execute'&&call.args.action.kind==='key').length===4);
  check('legacy EN still sends virtual keys, no unsupported Unicode signal',packets('remote_input').filter(p=>JSON.parse(p.payload.body).action.kind==='unicodeKey').length===3);
  await a.locator('.call-control--hangup').click();await b.locator('.mobile-remote-controls').waitFor({state:'detached'});check('call end removes Android control immediately',true);
  console.log('Cross-platform remote assistance checks passed:',passed);
}finally{await browser.close();}
