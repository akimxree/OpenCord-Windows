// Two real Chromium WebRTC peers with mocked Tauri transport. This exercises
// the complete call path: invite -> accept -> screen share -> expanded viewer
// -> remote-control consent -> ordered mouse input -> stop -> hangup.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const PAGE_URL = process.env.OPENCORD_URL || 'http://127.0.0.1:1420/';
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
        case 'auth_restore': return window.__expireSession ? null : (window.__loginAs||self);
        case 'auth_login': return window.__loginAs||self;
        case 'messages_direct': if(window.__expireSession)throw 'Сессия истекла'; return args.userId===third.id?{conversationId:'c-extra',peer:third,messages:[]}:{ conversationId: 'c-call', peer, messages: [] };
        case 'messages_history': if(window.__expireSession)throw 'Сессия истекла'; return [];
        case 'conversations_list': return [{ conversationId: 'c-call', peer, lastMessage: null, updatedAt: new Date().toISOString() },{conversationId:'c-extra',peer:third,lastMessage:null,updatedAt:new Date().toISOString()}];
        case 'friends_overview': return { friends: [peer], incoming: [], outgoing: [], blocked: [] };
        case 'presence_list': return [{ userId: peer.id, status: 'online' }];
        case 'local_outbox_load': return [];
        case 'local_history_load': return null;
        case 'check_updates': return { available: false, currentVersion: '0.0.0-test' };
        case 'devices_list': return [];
        case 'call_ice_config': return { iceServers: [] };
        case 'remote_sign_signal': return 'test-signature';
        case 'remote_verify_peer_signal': return true;
        case 'remote_input_begin': { const safe=!!args.fullMonitorVerified && window.__singleMonitor!==false; return {...args.permissions,mouse:safe&&args.permissions.mouse,keyboard:safe&&args.permissions.keyboard}; }
        case 'remote_input_execute': return args.fullMonitorVerified === true;
        case 'call_signal':
          if(args.signalType==='end'&&window.__holdEnd){await new Promise(resolve=>window.__releaseEnd=resolve);window.__holdEnd=false;}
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
  const mediaImpl=async constraints=>{
    if(!constraints.video)return realGetUserMedia(constraints);
    const audio=constraints.audio?await realGetUserMedia({audio:constraints.audio,video:false}):new MediaStream();
    const canvas=document.createElement('canvas');canvas.width=640;canvas.height=480;const ctx=canvas.getContext('2d');let n=0;
    const paint=()=>{ctx.fillStyle=n++%2?'#314155':'#4a6b80';ctx.fillRect(0,0,640,480);};paint();const timer=setInterval(paint,40);
    const track=canvas.captureStream(24).getVideoTracks()[0];const stop=track.stop.bind(track);track.stop=()=>{clearInterval(timer);stop();};
    return new MediaStream([...audio.getAudioTracks(),track]);
  };
  window.__allCapturedTracks=[];
  navigator.mediaDevices.getUserMedia=async constraints=>{
    const stream=await mediaImpl(constraints);window.__allCapturedTracks.push(...stream.getTracks());
    if(window.__holdNextMedia){window.__holdNextMedia=false;window.__heldTracks=stream.getTracks();await new Promise(resolve=>window.__releaseMedia=resolve);}
    return stream;
  };
  window.__displayCalls = [];
  window.__displayActivations = [];
  window.__captureAudioContexts = [];
  const NativeAudioContext = window.AudioContext;
  window.AudioContext = new Proxy(NativeAudioContext, {
    construct(target, args) {
      const context = Reflect.construct(target, args, target);
      if (window.__trackCaptureAudio) {
        window.__captureAudioContexts.push(context);
        // Simulate an audio unlock blocked until a future gesture. The screen
        // picker must still be called on the current click.
        Object.defineProperty(context, 'state', {get: () => context.__closed ? 'closed' : 'suspended'});
        context.resume = () => new Promise(() => {});
        const close = context.close.bind(context);
        context.close = async () => { await close(); context.__closed=true; };
      }
      return context;
    },
  });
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
    window.__displayActivations.push(navigator.userActivation.isActive);
    if (window.__displayFailure) throw new DOMException(window.__displayFailure.message,window.__displayFailure.name);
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
    window.__allCapturedTracks.push(...stream.getTracks());
    if(window.__holdNextDisplay){window.__holdNextDisplay=false;window.__heldDisplay=stream;await new Promise(resolve=>window.__releaseDisplay=resolve);}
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
  const contextB = await browser.newContext({ viewport: { width: 1280, height: 860 }, permissions: ['microphone', 'camera'] });
  const a = await contextA.newPage();
  const b = await contextB.newPage();
  const errors = [];
  const relayed = [];
  for (const page of [a, b]) {
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  }
  let duplicateInitialOffer=true;let duplicateInitialAnswer=true;let heldOfferRelease;
  await a.exposeFunction('__sendCallSignal', async (message) => {
    relayed.push(message);
    if (message.targetUserId === boris.id) {
      if(message.signalType==='offer'&&duplicateInitialOffer)await new Promise(resolve=>heldOfferRelease=resolve);
      await b.evaluate((payload) => window.__emit('call-event', { event: 'call.signal', ...payload }), message);
      if(message.signalType==='offer'&&duplicateInitialOffer){duplicateInitialOffer=false;await b.evaluate(payload=>window.__emit('call-event',{event:'call.signal',...payload}),message);}
    }
  });
  await b.exposeFunction('__sendCallSignal', async (message) => {
    relayed.push(message);
    if (message.targetUserId === anna.id) {
      await a.evaluate((payload) => window.__emit('call-event', { event: 'call.signal', ...payload }), message);
      if(message.signalType==='answer'&&duplicateInitialAnswer){duplicateInitialAnswer=false;await a.evaluate(payload=>window.__emit('call-event',{event:'call.signal',...payload}),message);}
    }
  });
  for (const [page, self, peer] of [[a, anna, boris], [b, boris, anna]]) {
    await page.addInitScript(() => { try { localStorage.setItem('opencord.locale', 'ru'); localStorage.setItem('opencord.notifyPromptDismissed', '1'); } catch { /* ignore */ } });
    await page.addInitScript(mockTauri, { self, peer });
    await page.addInitScript(stubDisplayMedia);
    await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded' });
    await page.locator('.conversation-card').first().waitFor({ timeout: 20000 }).catch(async (error) => {
      console.error('startup diagnostics', JSON.stringify(errors), (await page.locator('body').innerText()).slice(0, 1200));
      throw error;
    });
  }
  await a.waitForTimeout(400);

  await a.getByRole('button', {name:'Начать звонок',exact:true}).click();
  await b.locator('.call-control--incoming-accept').waitFor({ timeout: 15000 }).catch(async (error) => {
    console.error('call diagnostics', JSON.stringify({ relayed, aCalls: await a.evaluate(() => window.__mockCalls.filter((call) => call.cmd.includes('call'))), bCalls: await b.evaluate(() => window.__mockCalls.filter((call) => call.cmd.includes('call'))), bEvents: await b.evaluate(() => window.__eventNames()), errors, bText: (await b.locator('body').innerText()).slice(0, 800) }));
    throw error;
  });
  check('incoming call reaches the peer', true);check('distinct incoming/main call state badges retained',await b.locator('.call-live-indicator').count()===1&&await b.locator('.video-call-scene-status').count()===1);
  // Another device could have accepted an account-wide invitation. A valid
  // offer delivered to this still-ringing device must not start its mic.
  const incoming=relayed.find(item=>item.signalType==='invite');
  const unsolicited=await a.evaluate(async()=>{const pc=new RTCPeerConnection({iceServers:[]});pc.createDataChannel('consent-fixture');const offer=await pc.createOffer();pc.close();window.__peerConnections.pop();return {type:offer.type,sdp:offer.sdp,offerId:crypto.randomUUID(),offerSequence:1};});
  await b.evaluate(({incoming,unsolicited})=>window.__emit('call-event',{event:'call.signal',...incoming,signalType:'offer',payload:unsolicited}),{incoming,unsolicited});
  await b.waitForTimeout(300);
  check('unsolicited valid offer before local acceptance leaves mic and PC unopened',await b.locator('.call-control--incoming-accept').isVisible()&&await b.evaluate(()=>window.__allCapturedTracks.length===0&&window.__peerConnections.length===0));
  await b.locator('.call-control--incoming-accept').click();
  const holdDeadline=Date.now()+10000;while(!heldOfferRelease&&Date.now()<holdDeadline)await new Promise(resolve=>setTimeout(resolve,25));if(!heldOfferRelease)throw Error('initial offer fixture never held');
  check('connecting keeps one main badge and hides exact duplicate inner status',await a.locator('.call-live-indicator').count()===1&&await a.locator('.video-call-scene-status').count()===0&&await b.locator('.call-live-indicator').count()===1&&await b.locator('.video-call-scene-status').count()===0);
  heldOfferRelease();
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
  check('duplicated actual offer and answer still establish exactly one local peer',!duplicateInitialOffer&&!duplicateInitialAnswer&&await a.evaluate(()=>window.__peerConnections.length===1)&&await b.evaluate(()=>window.__peerConnections.length===1));
  await a.locator('.call-control--chat').click();
  await a.locator('.call-chat-panel').waitFor();
  await a.locator('.call-chat-resizer').press('Home');
  check('narrow in-call composer stays within sidebar', await a.evaluate(()=>{const panel=document.querySelector('.call-chat-panel').getBoundingClientRect();const input=document.querySelector('.call-chat-panel .composer-shell').getBoundingClientRect();const text=document.querySelector('.call-chat-panel textarea').getBoundingClientRect();return input.left>=panel.left&&input.right<=panel.right&&text.width>40&&input.height<110;}));
  await a.locator('.conversation-card').filter({hasText:'Extra'}).click();
  await a.locator('.call-chat-header-title strong').getByText(/Extra/).waitFor();
  await a.locator('.conversation-card').filter({hasText:'Boris'}).click();
  await a.locator('.call-chat-header-title strong').getByText(/Boris/).waitFor();
  await a.locator('.conversation-card').filter({hasText:'Extra'}).click();
  await a.locator('.call-chat-header-title strong').getByText(/Extra/).waitFor();
  await a.locator('.call-chat-close').click();
  await a.locator('.call-chat-panel').waitFor({state:'hidden'});
  await a.locator('.stage-name').getByText('Boris').waitFor();
  check('switching sidebar chats and closing returns to call peer without dropping call', await a.locator('.video-call-panel--connected').isVisible());

  check('WebRTC call connects on both peers', true);check('connected distinct scene quality/video state remains visible',await a.locator('.video-call-scene-status').count()===1&&await a.locator('.video-call-scene-status').innerText()!==await a.locator('.call-live-indicator').innerText());
  const reserved=await a.evaluate(()=>{
    const pc=window.__peerConnections.find(pc=>pc.connectionState==='connected');
    const videoTrack=pc?.getReceivers().find(r=>r.track.kind==='video')?.track;
    const video=document.querySelector('.video-call-remote-video');
    if(!videoTrack||!video)return false;
    window.__reservedFixture={videoTrack,video};
    Object.defineProperty(videoTrack,'muted',{configurable:true,get:()=>false});
    for(const [name,value] of [['videoWidth',640],['videoHeight',360],['readyState',2]])Object.defineProperty(video,name,{configurable:true,get:()=>value});
    videoTrack.dispatchEvent(new Event('unmute'));for(const name of ['loadedmetadata','loadeddata','canplay','playing','resize'])video.dispatchEvent(new Event(name));return videoTrack.readyState==='live';
  });
  check('fixture exposes live unmuted reserved receiver and stale video metadata',reserved);
  await a.waitForTimeout(1400);
  check('reserved video track and stale metadata do not show false video or Expand action',await a.locator('.call-panel--audio').isVisible()&&await a.locator('.video-call-expand').count()===0);
  await a.evaluate(()=>{const {videoTrack,video}=window.__reservedFixture;delete videoTrack.muted;for(const name of ['videoWidth','videoHeight','readyState'])delete video[name];});

  await a.evaluate(()=>window.__emit('call-event',{event:'call.signal',callId:'other-call',conversationId:'other-chat',fromUserId:'third-user',signalType:'invite',payload:{media:'audio'}}));
  await a.locator('.busy-call-popup').waitFor();
  check('a second call surfaces a busy notice without interrupting the active call', await a.locator('.video-call-panel--connected').isVisible());
  check('busy rejection uses the second call context', await a.evaluate(()=>window.__mockCalls.some(call=>call.cmd==='call_signal'&&call.args.callId==='other-call'&&call.args.conversationId==='other-chat'&&call.args.targetUserId==='third-user'&&call.args.signalType==='reject')));
  await a.locator('.busy-call-popup button').click();
  check('remote-control request is hidden before a screen share exists',
    (await b.locator('.remote-control-btn').filter({ hasText: 'Запросить удалённое управление' }).count()) === 0
    && (await b.locator('.call-remote-strip').count()) === 0);
  check('sticker reactions are absent from the call',
    (await b.locator('.sticker-palette, .sticker-overlay').count()) === 0);
  await b.locator('.call-control--options').click();
  check('sticker option is removed from call settings',
    (await b.locator('.oc-dialog--av').getByText('Принимать стикеры', { exact: false }).count()) === 0);
  await b.locator('.oc-dialog--av .oc-dialog__close').click();
  check('live call remains active after closing audio/video settings',await b.locator('.video-call-panel').isVisible());

  // Explicit cancellation must not retry or disable optional system audio.
  const shareButton = a.locator('.call-control[title="Демонстрация экрана"]');
  await a.evaluate(()=>{window.__trackCaptureAudio=true;window.__displayFailure={name:'NotAllowedError',message:'Permission denied'};});
  await shareButton.click();
  await a.waitForFunction(()=>window.__displayCalls.length===1 && window.__captureAudioContexts.length>0 && window.__captureAudioContexts.every(c=>c.state==='closed'));
  await a.waitForTimeout(100);
  check('cancelled screen picker prompts no second request or hidden capture',await a.evaluate(()=>window.__displayCalls.length===1&&!!window.__displayCalls[0].audio&&!window.__displayStream&&window.__displayActivations[0]));
  check('denied screen picker does not end existing WebRTC call',await a.locator('.video-call-panel--connected').isVisible());
  await a.evaluate(()=>window.__displayFailure={name:'NotReadableError',message:'Could not start video source'});
  await shareButton.click();
  await a.waitForFunction(()=>window.__displayCalls.length===2 && window.__captureAudioContexts.every(c=>c.state==='closed'));
  check('video-source failure is not misclassified as optional audio',await a.evaluate(()=>window.__displayCalls.length===2&&!!window.__displayCalls[1].audio&&!window.__displayStream));
  await a.locator('.call-control[title="Включить камеру"]').click();
  await a.locator('.call-control[title="Выключить камеру"]').waitFor();
  await a.evaluate(()=>{
    const pc=window.__peerConnections.find(pc=>pc.connectionState==='connected');
    window.__tracksBeforeDisplayFailure=pc.getSenders().map(sender=>sender.track).filter(Boolean);
    window.__displayFailure={name:'NotReadableError',message:'Could not start audio source'};
  });
  await shareButton.click();
  await a.getByText('Не удалось захватить системный звук.',{exact:false}).first().waitFor();
  await a.waitForFunction(()=>window.__displayCalls.length===3 && window.__captureAudioContexts.every(c=>c.state==='closed'));
  check('audio failure closes prepared graph and requires a fresh explicit share click',await a.evaluate(()=>window.__displayCalls.length===3&&!!window.__displayCalls[2].audio&&!window.__displayStream&&window.__displayActivations.every(Boolean)));
  check('audio failure leaves voice call connected and sends no sharing signal',await a.locator('.video-call-panel--connected').isVisible() && !relayed.some(item=>item.signalType==='screen_state'&&item.payload.sharing));
  check('audio-specific failure preserves active camera and microphone tracks',await a.evaluate(()=>{const pc=window.__peerConnections.find(pc=>pc.connectionState==='connected');const tracks=pc.getSenders().map(sender=>sender.track).filter(Boolean);return window.__tracksBeforeDisplayFailure.some(track=>track.kind==='video')&&window.__tracksBeforeDisplayFailure.some(track=>track.kind==='audio')&&window.__tracksBeforeDisplayFailure.every(track=>track.readyState==='live'&&tracks.includes(track));}));
  await a.evaluate(()=>{window.__displayFailure=null;window.__trackCaptureAudio=false;});
  await a.locator('.call-control[title="Выключить камеру"]').click();
  await b.locator('.video-call-expand').waitFor({state:'detached',timeout:15000});
  await a.locator('.call-control[title="Демонстрация экрана"]').click();
  await b.locator('.video-call-expand').waitFor({ timeout: 25000 });
  await b.waitForFunction(() => {
    const video = document.querySelector('.video-call-remote-video');
    return video && video.srcObject && video.srcObject.getVideoTracks().some((track) => track.readyState === 'live') && video.readyState >= 2 && video.videoWidth > 0;
  }, null, { timeout: 25000 });
  check('remote sees decoded screen-share frames', true);
  check('fresh picker after audio failure explicitly requests video only',await a.evaluate(()=>window.__displayCalls.length===4 && window.__displayCalls[3].audio===false && window.__displayCalls[3].systemAudio==='exclude' && window.__displayActivations[3]));
  await a.waitForFunction(() => {
    const video = document.querySelector('.video-call-self-tile video');
    return video && video.srcObject && video.srcObject.getVideoTracks().some((track) => track.readyState === 'live') && video.readyState >= 2 && video.videoWidth > 0;
  }, null, { timeout: 15000 });
  const selfPreview = await a.evaluate(() => {
    const tile = document.querySelector('.video-call-self-tile');
    const video = tile?.querySelector('video');
    const tileRect = tile?.getBoundingClientRect();
    const videoRect = video?.getBoundingClientRect();
    return { tile: tileRect ? [tileRect.width, tileRect.height] : null, video: videoRect ? [videoRect.width, videoRect.height] : null, width: video?.videoWidth ?? 0, height: video?.videoHeight ?? 0, paused: video?.paused };
  });
  check('screen share shows a live local preview in the small self tile',
    selfPreview.tile && selfPreview.tile[0] > 60 && selfPreview.tile[1] > 40
    && selfPreview.video && selfPreview.video[0] > 60 && selfPreview.video[1] > 40
    && selfPreview.width > 0 && selfPreview.height > 0 && selfPreview.paused === false, JSON.stringify(selfPreview));
  check('request button appears only after the screen share is active',
    await b.locator('.remote-control-btn').filter({ hasText: 'Запросить удалённое управление' }).isVisible());
  await b.waitForFunction(() => {
    const badge = document.querySelector('[data-testid="call-ping"]');
    return badge && /Пинг: \d+ мс/.test(badge.textContent || '');
  }, null, { timeout: 12000 });
  check('live ping statistic is shown in the call header', true);
  const quality = await a.evaluate(() => {
    const constraints = window.__displayCalls.at(-1);
    const parameters = window.__screenSenderParameters[0];
    return {
      width: constraints?.video?.width?.ideal,
      height: constraints?.video?.height?.ideal,
      frameRate: constraints?.video?.frameRate?.ideal,
      contentHint: window.__displayStream?.getVideoTracks()[0]?.contentHint,
      degradationPreference: parameters?.degradationPreference,
      maxBitrate: parameters?.encodings?.[0]?.maxBitrate,
      maxFramerate: parameters?.encodings?.[0]?.maxFramerate,
    };
  });
  check('screen share requests high-detail 30 FPS capture without motion downscaling',
    quality.width >= 2560 && quality.height >= 1440 && quality.frameRate === 30
    && quality.contentHint === 'detail' && quality.degradationPreference === 'maintain-resolution'
    && quality.maxBitrate >= 8_000_000 && quality.maxFramerate === 30,
    JSON.stringify(quality));

  // A loaded PC must not keep a stuttering full-resolution share: once the
  // encoder reports a CPU limitation the sender drops to the next tier
  // (lower resolution AND frame rate) within a few seconds.
  await a.evaluate(() => { window.__forceCpuLimit = true; });
  await a.waitForFunction(() => window.__allSenderParameters.some((parameters) => parameters.encodings?.some((encoding) => encoding.maxFramerate === 24 && encoding.maxBitrate === 8_000_000)), null, { timeout: 12000 });
  await a.evaluate(() => { window.__forceCpuLimit = false; });
  const adapted = await a.evaluate(() => ({
    last: window.__allSenderParameters.at(-1)?.encodings?.[0]?.maxFramerate,
    label: document.querySelector('.call-quality-label')?.textContent || document.body.innerText.match(/\d{3,4}p · \d+ FPS/)?.[0] || '',
  }));
  check('a CPU-limited encoder steps the screen share down within seconds', adapted.last === 24, JSON.stringify(adapted));

  await b.locator('.video-call-expand').click();
  await b.locator('body.oc-call-expanded').waitFor({ timeout: 5000 });
  const expanded = await b.evaluate(() => {
    const panel = document.querySelector('.video-call-panel--expanded');
    const stage = document.querySelector('.call-stage');
    const video = document.querySelector('.video-call-remote-video');
    const dock = document.querySelector('.video-call-dock');
    const titlebar = document.querySelector('.oc-titlebar');
    if (!panel || !stage || !video || !dock || !titlebar) return null;
    const p = panel.getBoundingClientRect(); const s = stage.getBoundingClientRect(); const d = dock.getBoundingClientRect();
    const controls = [...titlebar.querySelectorAll('button')]; const top = titlebar.getBoundingClientRect();
    return { top: p.top, titlebarHeight: top.height, controlsReachable: controls.length === 3 && controls.every(button => { const r = button.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width/2, r.y + r.height/2)?.closest('button') === button; }), width: p.width, height: p.height, stage: [s.x, s.y, s.width, s.height], dockVisible: d.width > 0 && d.bottom <= innerHeight && d.top >= 0, videoWidth: video.videoWidth, viewport: [innerWidth, innerHeight] };
  });
  check('expanded share reserves native window controls', expanded && Math.abs(expanded.width - expanded.viewport[0]) < 2 && Math.abs(expanded.height + expanded.titlebarHeight - expanded.viewport[1]) < 2 && Math.abs(expanded.top - expanded.titlebarHeight) < 2 && expanded.controlsReachable, JSON.stringify(expanded));
  check('expanded share keeps the call dock reachable', expanded?.dockVisible && expanded.videoWidth > 0, JSON.stringify(expanded));
  await b.keyboard.press('Escape');
  await b.waitForFunction(() => !document.body.classList.contains('oc-call-expanded'));
  check('Escape restores the normal call layout', (await b.locator('.video-call-panel--expanded').count()) === 0);

  for (const [surface,singleMonitor] of [['window',true],['monitor',false]]) {
    await a.evaluate(([surface,singleMonitor])=>{window.__captureSurface=surface;window.__singleMonitor=singleMonitor;},[surface,singleMonitor]);
    await b.locator('.remote-control-btn').filter({hasText:'Запросить удалённое управление'}).click();
    await a.locator('.remote-consent').waitFor({timeout:15000});
    const options=await a.locator('.remote-consent input[type=checkbox]').evaluateAll(nodes=>nodes.map(node=>({checked:node.checked,disabled:node.disabled})));
    check('unsafe capture cannot grant host mouse or keyboard: '+surface+'/'+singleMonitor,options[0].checked&&options[1].disabled&&!options[1].checked&&options[2].disabled&&!options[2].checked&&options[3].checked,JSON.stringify(options));
    await a.locator('.remote-consent .remote-control-btn').filter({hasText:'Отклонить'}).click();
    await b.locator('.remote-control-btn').filter({hasText:'Запросить удалённое управление'}).waitFor();
  }
  await a.evaluate(()=>{window.__captureSurface='monitor';window.__singleMonitor=true;});
  await b.locator('.remote-control-btn').filter({ hasText: 'Запросить удалённое управление' }).click();
  await a.locator('.remote-consent').waitFor({ timeout: 15000 });
  const checked = await a.locator('.remote-consent input[type=checkbox]').evaluateAll((nodes) => nodes.map((node) => node.checked));
  const allowDisabled = await a.locator('.remote-consent .remote-control-btn').filter({ hasText: 'Разрешить выбранное' }).isDisabled();
  check('consent opens with all requested permissions selected', checked.length === 4 && checked.every(Boolean), JSON.stringify(checked));
  check('Allow is enabled immediately', allowDisabled === false);
  await a.locator('.remote-consent .remote-control-btn').filter({ hasText: 'Разрешить выбранное' }).click();
  await b.locator('.remote-input-surface').waitFor({ timeout: 15000 });
  check('controller enters the remote-input surface after consent', true);

  const hintText = await Promise.all([a, b].map((page) => page.locator('.call-remote-text small').innerText()));
  check('both peers see the emergency-stop hint with the Delete key',
    hintText.every((text) => /Delete/.test(text)) && hintText.every((text) => /Остановить/.test(text)), JSON.stringify(hintText));

  // A transient server rate limit (HTTP 429) on remote_input must not end the
  // remote session: the controller retries the same sequence number.
  await b.evaluate(() => { window.__remoteRateLimit = 2; window.__remoteRateLimitHits = 0; });
  const rateBox = await b.locator('.remote-input-surface').boundingBox();
  await b.mouse.move(rateBox.x + rateBox.width * 0.35, rateBox.y + rateBox.height * 0.35);
  await b.mouse.move(rateBox.x + rateBox.width * 0.55, rateBox.y + rateBox.height * 0.55);
  await a.waitForFunction(() => window.__mockCalls.some((call) => call.cmd === 'remote_input_execute'), null, { timeout: 15000 });
  const afterLimit = await Promise.all([a, b].map((page) => page.evaluate(() => ({
    phase: document.querySelector('.call-remote-strip')?.className || '',
    surface: Boolean(document.querySelector('.remote-input-surface')),
    hint: document.querySelector('.call-remote-text small')?.textContent || '',
  }))));
  const limitHits = await b.evaluate(() => window.__remoteRateLimitHits || 0);
  check('rate-limited input is retried instead of ending the session',
    limitHits > 0 && afterLimit[0].phase.includes('is-active-owner') && afterLimit[1].phase.includes('is-active-controller')
    && afterLimit[1].surface && afterLimit.every((item) => /Delete/.test(item.hint)), JSON.stringify({ limitHits, afterLimit }));

  const inspectRemoteLayout = async (width, height) => {
    await a.setViewportSize({ width, height });
    await a.waitForTimeout(250);
    return a.evaluate(() => {
      const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
      const intersects = (x, y) => !!x && !!y && x.l < y.r - 0.5 && x.r > y.l + 0.5 && x.t < y.b - 0.5 && x.b > y.t + 0.5;
      const strip = document.querySelector('.call-remote-strip');
      const hint = document.querySelector('.call-remote-text small');
      const permissions = document.querySelector('[data-testid="remote-permissions"]');
      const title = document.querySelector('.call-remote-text strong');
      const copy = document.querySelector('.call-remote-copy');
      const actions = document.querySelector('.call-remote-actions');
      const buttons = [...document.querySelectorAll('.call-remote-actions .remote-control-btn')];
      const p = rect(permissions);
      const h = rect(hint);
      return {
        hintText: hint?.textContent || '',
        hintVisible: !!h && h.w > 0 && h.h > 0 && getComputedStyle(hint).display !== 'none',
        hintClipped: !!hint && (hint.scrollWidth > hint.clientWidth + 1 || hint.scrollHeight > hint.clientHeight + 1),
        permissionsVisible: !!permissions && !!p && p.w > 0 && p.h > 0 && getComputedStyle(permissions).display !== 'none',
        permissionsOverlapCopy: intersects(p, rect(copy)),
        permissionsOverlapTitle: intersects(p, rect(title)),
        permissionsOverlapHint: intersects(p, h),
        permissionsOverlapActions: intersects(p, rect(actions)),
        permissionsOverlapButtons: buttons.some((button) => intersects(p, rect(button))),
        horizontalOverflow: !!strip && strip.scrollWidth > strip.clientWidth + 1,
      };
    });
  };
  for (const [width, height, label] of [[1280, 860, 'desktop'], [760, 560, 'compact']]) {
    const layout = await inspectRemoteLayout(width, height);
    check(`${label} remote strip shows the Delete hint in full`, layout.hintVisible && !layout.hintClipped && /Delete/.test(layout.hintText), JSON.stringify(layout));
    check(`${label} remote strip puts granted permissions on their own row without overlap`,
      layout.permissionsVisible && !layout.permissionsOverlapCopy && !layout.permissionsOverlapTitle && !layout.permissionsOverlapHint && !layout.permissionsOverlapActions && !layout.permissionsOverlapButtons && !layout.horizontalOverflow, JSON.stringify(layout));
  }
  await a.setViewportSize({ width: 1280, height: 860 });
  await a.waitForTimeout(250);

  const surface = b.locator('.remote-input-surface');
  const box = await surface.boundingBox();
  assert.ok(box && box.width > 100 && box.height > 100, JSON.stringify({
    box,
    count: await surface.count(),
    panelClass: await b.locator('.video-call-panel').getAttribute('class').catch(() => null),
    text: (await b.locator('body').innerText()).slice(-500),
    remoteCalls: await b.evaluate(() => window.__mockCalls.filter((call) => call.cmd.includes('remote'))),
  }));
  await b.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.3);
  await b.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6);
  await b.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.6);
  await a.waitForFunction(() => {
    const inputs = window.__mockCalls.filter((call) => call.cmd === 'remote_input_execute');
    return inputs.length >= 3 && inputs.some((call) => call.args.action.kind === 'mouseButton');
  }, null, { timeout: 15000 });
  const inputs = await a.evaluate(() => window.__mockCalls.filter((call) => call.cmd === 'remote_input_execute').map((call) => ({ seq: call.args.seq, kind: call.args.action.kind })));
  const seqs = inputs.map((item) => item.seq);
  check('remote input reaches the owner in strict sequence', seqs.every((value, index) => index === 0 || value === seqs[index - 1] + 1), JSON.stringify(inputs));
  check('both pointer movement and click are delivered', inputs.some((item) => item.kind === 'mouseMove') && inputs.some((item) => item.kind === 'mouseButton'), JSON.stringify(inputs));

  const deleteEventsBefore = await a.evaluate(() => window.__mockCalls.filter((call) => call.cmd === 'remote_input_execute' && call.args.action.kind === 'key' && call.args.action.vk === 0x2E).length);
  await b.keyboard.press('Delete');
  await b.locator('.remote-input-surface').waitFor({ state: 'detached', timeout: 15000 });
  await a.locator('.remote-control-btn').filter({ hasText: 'Остановить' }).waitFor({ state: 'detached', timeout: 15000 });
  const deleteEventsAfter = await a.evaluate(() => window.__mockCalls.filter((call) => call.cmd === 'remote_input_execute' && call.args.action.kind === 'key' && call.args.action.vk === 0x2E).length);
  check('Delete stops the remote session without sending VK_DELETE to the host',
    deleteEventsAfter === deleteEventsBefore && (await b.locator('.remote-input-surface').count()) === 0,
    JSON.stringify({ deleteEventsBefore, deleteEventsAfter, surfaceCount: await b.locator('.remote-input-surface').count() }));

  await a.locator('.call-control[title="Остановить демонстрацию"]').click();
  await a.locator('.call-control[title="Демонстрация экрана"]').waitFor({ timeout: 15000 });
  await b.locator('.video-call-expand').waitFor({ state: 'detached', timeout: 15000 });
  check('remote-control request disappears again after screen share ends',
    (await b.locator('.remote-control-btn').filter({ hasText: 'Запросить удалённое управление' }).count()) === 0);
  await b.locator('.call-control[title="Включить камеру"]').click();
  await a.locator('.video-call-expand').waitFor({ timeout: 15000 });
  check('a remote camera becomes visible after an earlier screen share stopped', true);
  await b.locator('.call-control[title="Выключить камеру"]').click();
  await a.locator('.video-call-expand').waitFor({ state: 'detached', timeout: 15000 });
  check('turning the remote camera off removes the stale video control', true);
  await a.locator('.call-control--hangup').click();
  await b.locator('.video-call-panel').waitFor({ state: 'detached', timeout: 15000 });
  check('remote control and call can be stopped cleanly', true);
  await a.locator('.rail-item[aria-label="Настройки"]').click();
  await a.locator('.av-settings__meter').waitFor({ timeout: 10000 });
  const maxMicLevel = await a.evaluate(() => new Promise((resolve) => {
    let max = 0; const start = performance.now();
    const timer = setInterval(() => {
      const value = parseInt(document.querySelector('.av-settings__meter b')?.textContent || '0', 10) || 0;
      max = Math.max(max, value);
      if (max > 0 || performance.now() - start > 6000) { clearInterval(timer); resolve(max); }
    }, 60);
  }));
  const micError = await a.locator('.oc-dialog--av .av-settings__error').allInnerTexts();
  check('microphone level moves automatically in settings before any camera test', maxMicLevel > 0 && micError.length === 0, JSON.stringify({ maxMicLevel, micError }));
  await a.locator('.av-settings__test').filter({ hasText: 'Проверить микрофон и камеру' }).click();
  await a.waitForFunction(() => {
    const video = document.querySelector('.av-settings__preview video');
    return video && video.srcObject && video.readyState >= 2 && video.videoWidth > 0 && getComputedStyle(video).display !== 'none';
  }, null, { timeout: 10000 });
  check('camera test shows live preview frames', true);
  await a.locator('.av-settings__test').filter({ hasText: 'Остановить тест' }).click();
  await a.locator('.oc-dialog--av .oc-dialog__close').click();
  const startButton=page=>page.getByRole('button',{name:'Начать звонок',exact:true});
  const hangup=page=>page.locator('.call-control--hangup');
  const idle=page=>page.locator('.video-call-panel').waitFor({state:'detached',timeout:10000});
  // Hangup while browser microphone permission and the end HTTP response
  // are both outstanding must immediately remove the call and stop any late track.
  const inviteCount=relayed.filter(p=>p.signalType==='invite').length;
  await a.evaluate(()=>{window.__holdNextMedia=true;window.__holdEnd=true;window.__releaseMedia=null;window.__releaseEnd=null;});
  await startButton(a).click();await a.waitForFunction(()=>!!window.__releaseMedia);
  await hangup(a).click();await idle(a);await a.waitForFunction(()=>!!window.__releaseEnd);
  check('hang up removes pending call before delayed end acknowledgement',await a.locator('.video-call-panel').count()===0);
  await a.evaluate(()=>{window.__releaseMedia();window.__releaseEnd();});
  await a.waitForFunction(()=>window.__heldTracks.every(t=>t.readyState==='ended'));
  check('late outgoing microphone is stopped and does not send an invite',relayed.filter(p=>p.signalType==='invite').length===inviteCount&&await a.locator('.video-call-panel').count()===0);

  await startButton(b).click();await a.locator('.call-control--incoming-accept').waitFor();
  await a.evaluate(()=>{window.__holdNextMedia=true;window.__releaseMedia=null;});
  const acceptCount=relayed.filter(p=>p.signalType==='accept').length;
  await a.locator('.call-control--incoming-accept').click();await a.waitForFunction(()=>!!window.__releaseMedia);
  await hangup(b).click();await idle(a);await idle(b);
  await a.evaluate(()=>window.__releaseMedia());await a.waitForFunction(()=>window.__heldTracks.every(t=>t.readyState==='ended'));
  check('peer hangs up during acceptance; late microphone is stopped without stale accept',relayed.filter(p=>p.signalType==='accept').length===acceptCount&&await a.locator('.video-call-panel').count()===0);

  const normalCall=async()=>{await startButton(a).click();await b.locator('.call-control--incoming-accept').waitFor();await b.locator('.call-control--incoming-accept').click();await waitConnected(a,'a retry');await waitConnected(b,'b retry');};
  await normalCall();
  await a.evaluate(()=>{window.__holdNextDisplay=true;window.__releaseDisplay=null;});
  await a.locator('.call-control[title="Демонстрация экрана"]').click();await a.waitForFunction(()=>!!window.__releaseDisplay);
  const shareCount=relayed.filter(p=>p.signalType==='screen_state'&&p.payload.sharing).length;
  await hangup(a).click();await idle(a);await idle(b);await a.evaluate(()=>window.__releaseDisplay());await a.waitForFunction(()=>window.__heldDisplay.getTracks().every(t=>t.readyState==='ended'));
  check('late screen picker result is stopped and never publishes sharing state',relayed.filter(p=>p.signalType==='screen_state'&&p.payload.sharing).length===shareCount);

  await normalCall();
  await a.locator('.call-control[title="Включить камеру"]').click();await a.locator('.call-control[title="Выключить камеру"]').waitFor();
  await a.locator('.call-control[title="Демонстрация экрана"]').click();await a.locator('.call-control[title="Остановить демонстрацию"]').waitFor();
  await a.evaluate(()=>{window.__activeTracksAtExpiry=window.__allCapturedTracks.filter(t=>t.readyState==='live');window.__expireSession=true;});
  check('active share, camera, microphone all present before expiry',await a.evaluate(()=>window.__activeTracksAtExpiry.filter(t=>t.kind==='video').length>=2&&window.__activeTracksAtExpiry.some(t=>t.kind==='audio')));
  await a.locator('.conversation-card').filter({hasText:'Extra'}).click();
  await a.locator('.auth-card input[autocomplete="username"]').waitFor({timeout:15000});
  await a.waitForFunction(()=>window.__activeTracksAtExpiry.every(t=>t.readyState==='ended')&&window.__peerConnections.every(pc=>pc.connectionState==='closed'));
  check('session expiry stops live microphone, camera, screen and closes peer connection',await a.locator('.video-call-panel').count()===0&&await a.evaluate(()=>window.__mockCalls.some(c=>c.cmd==='remote_input_call_ended')));
  if(await hangup(b).isVisible())await hangup(b).click();await idle(b);
  async function loginAs(user){await a.evaluate(value=>{window.__expireSession=false;window.__loginAs=value;},user);await a.locator('.auth-card input[autocomplete="username"]').fill(user.username);await a.locator('.auth-card input[autocomplete="current-password"]').fill('fixture-password');await a.locator('.auth-card button[type="submit"]').click();await a.locator('.conversation-card').first().waitFor();}
  await loginAs(anna);
  await a.evaluate(()=>{window.__holdNextMedia=true;window.__releaseMedia=null;});
  const invitesBeforeSwitch=relayed.filter(p=>p.signalType==='invite').length;
  await startButton(a).click();await a.waitForFunction(()=>!!window.__releaseMedia);
  await a.evaluate(()=>window.__expireSession=true);await a.locator('.conversation-card').filter({hasText:'Extra'}).click();
  await a.locator('.auth-card input[autocomplete="username"]').waitFor();
  await loginAs({id:'u-new',username:'new-fixture',displayName:'New fixture',status:'online'});
  await a.evaluate(()=>window.__releaseMedia());await a.waitForFunction(()=>window.__heldTracks.every(t=>t.readyState==='ended'));
  check('old pending microphone resolves after another account logs in but is stopped and never signals',relayed.filter(p=>p.signalType==='invite').length===invitesBeforeSwitch&&await a.locator('.video-call-panel').count()===0);

  check('no browser errors during the call flow', errors.length === 0, JSON.stringify(errors));
  console.log('Call/share checks passed: ' + passed);
} finally {
  await browser.close();
}
