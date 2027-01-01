// Windows community-only microphone/output device switching. Actual Chromium WebRTC, synthetic microphone/devices, no real desktop or account.
// Covers: account-scoped entry, tabbed side panel (members / connection / roles),
// invite/offer/answer, chat, files, voice, screen sharing, roles and administration.
// Run against the Vite dev server: node tests/ui-p2p.mjs
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const PAGE_URL = process.env.OPENCORD_URL || 'http://127.0.0.1:1420/';
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const origin = new URL(PAGE_URL).origin;

function mockTauri(user) {
  window.__OPEN_CORD_TEST_P2P__=true;localStorage.setItem('opencord.locale','ru');
  window.__communityControlSends=[];
  const callbacks = new Map();
  let nextId = 1;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback(cb) { const id = nextId++; callbacks.set(id, cb); return id; },
    unregisterCallback(id) { callbacks.delete(id); },
    convertFileSrc(p) { return p; },
    invoke: async (cmd,args) => {
      if(cmd==='p2p_control_send')window.__communityControlSends.push(args);
      switch (cmd) {
        case 'auth_restore': return user;
        case 'server_config_get': return { current: 'https://chat.example.test', stored: null, defaultUrl: 'https://chat.example.test', source: 'default' };
        case 'friends_overview': return { friends: [], incoming: [], outgoing: [], blocked: [] };
        case 'presence_list': return [];
        case 'local_history_load': return null;
        case 'local_outbox_load': return [];
        case 'messages_direct': throw new Error('Сервер отклонил запрос');
        case 'check_updates': return { available: false, currentVersion: '0.0.0-test' };
        default: return null;
      }
    },
  };
}

function stubDisplayMedia() {
  const media = navigator.mediaDevices;
  if (!media) return;
  media.getDisplayMedia = async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160; canvas.height = 90;
    const ctx = canvas.getContext('2d');
    let tick = 0;
    setInterval(() => { tick += 1; ctx.fillStyle = '#101828'; ctx.fillRect(0, 0, 160, 90); ctx.fillStyle = '#60a5fa'; ctx.fillRect((tick * 7) % 130, 20, 24, 24); }, 100);
    return canvas.captureStream(10);
  };
}

function mockDevices(unsupported){
  const media=navigator.mediaDevices;const getUserMedia=media.getUserMedia.bind(media);
  window.__deviceList=[
    {kind:'audioinput',deviceId:'default',label:'System mic'},...['mic-default','mic-direct','mic-b','mic-c','mic-denied','mic-sender-denied','mic-held'].map(id=>({kind:'audioinput',deviceId:id,label:id})),
    {kind:'audiooutput',deviceId:'default',label:'System speaker'},...['sink-direct','sink-headset','sink-other','sink-broken'].map(id=>({kind:'audiooutput',deviceId:id,label:id}))];
  window.__micRecords=[];window.__sinkCalls=[];window.__pcs=[];
  localStorage.setItem('opencord.call.settings.v1',JSON.stringify({audioInputId:'mic-direct',audioOutputId:'sink-direct'}));
  media.enumerateDevices=async()=>window.__deviceList;
  media.getUserMedia=async constraints=>{
    const request=constraints.audio?.deviceId?.exact||'';
    if(request==='mic-denied')throw new DOMException('Denied fixture microphone','NotAllowedError');
    const audio=constraints.audio&&typeof constraints.audio==='object'?{...constraints.audio}:constraints.audio;if(audio&&typeof audio==='object')delete audio.deviceId;
    const stream=await getUserMedia({...constraints,audio});
    for(const track of stream.getAudioTracks()){
      const settings=track.getSettings.bind(track);track.getSettings=()=>({...settings(),deviceId:request||'mic-default'});
      window.__micRecords.push({request,track});
    }
    if(request==='mic-held')await new Promise(resolve=>window.__releaseHeldMic=resolve);
    return stream;
  };
  const sinks=new WeakMap();Object.defineProperty(HTMLMediaElement.prototype,'sinkId',{configurable:true,get(){return sinks.get(this)||'';}});
  Object.defineProperty(HTMLMediaElement.prototype,'setSinkId',{configurable:true,value:unsupported?undefined:async function(id){window.__sinkCalls.push({id,tag:this.tagName});if(id==='sink-broken')throw new DOMException('Output denied','NotAllowedError');sinks.set(this,id);}});
  const nativeReplace=RTCRtpSender.prototype.replaceTrack;RTCRtpSender.prototype.replaceTrack=async function(track){if(track?.getSettings()?.deviceId==='mic-sender-denied')throw new DOMException('Refused fixture sender','InvalidModificationError');return nativeReplace.call(this,track);};
  const NativePC=window.RTCPeerConnection;window.RTCPeerConnection=class extends NativePC{constructor(...args){super(...args);window.__pcs.push(this);}};
}

async function openAccount(browser, requests, label, user, unsupported=false) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['microphone', 'camera'] });
  const page = await context.newPage();
  page.on('request', (request) => {
    const url = request.url();
    if (!url.startsWith(origin) && !url.startsWith('data:') && !url.startsWith('blob:')) requests.push(label + ' ' + url);
  });
  const pageErrors = [];
  page.on('pageerror', (error) => { pageErrors.push(error.message); });
  await page.addInitScript(mockTauri, user);
  await page.addInitScript(stubDisplayMedia);
  await page.addInitScript(mockDevices,unsupported);
  await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded' });
  const communityButton = page.getByRole('button', { name: 'Сообщества' });
  await communityButton.waitFor({ timeout: 20000 });
  await communityButton.click();
  await page.getByTestId('p2p-overlay').waitFor({ timeout: 10000 });
  return page;
}

async function expandMember(row) {
  if (await row.getByTestId('p2p-member-mute').count() === 0) await row.locator('.p2p-member-row').click();
  await row.getByTestId('p2p-member-mute').first().waitFor({ timeout: 5000 });
}

const browser = await chromium.launch({
  executablePath: CHROME_PATH,
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});
const requests = [];
let passed = 0;
const check = (name, condition, details = '') => {
  assert.ok(condition, name + ' ' + details);
  passed += 1;
  console.log('PASS ' + name);
};

try {
  const host = await openAccount(browser, requests, 'host', { id: '11111111-1111-1111-1111-111111111111', username: 'anya', displayName: 'Аня', status: 'online' });
  const guest = await openAccount(browser, requests, 'guest', { id: '22222222-2222-2222-2222-222222222222', username: 'boris', displayName: 'Борис', status: 'online' });

  // 0. The community lives inside the signed-in account (not on the login screen).
  check('community opens from the account rail', await host.getByTestId('p2p-overlay').isVisible());
  check('account name is taken from the profile', (await host.locator('.p2p-account').innerText()).includes('Аня (@anya)'));

  // 1. Host creates a signed invite.
  await host.locator('.p2p-home input').first().fill('Тест-сообщество');
  await host.getByTestId('p2p-create').click();
  await host.getByTestId('p2p-tab-members').waitFor({ timeout: 10000 });
  check('room opens on the members tab with the owner role', (await host.locator('.p2p-member').filter({ hasText: 'Аня' }).innerText()).toLowerCase().includes('владелец'));
  check('side panel shows one tab at a time (members only)', (await host.locator('.p2p-participants').count()) === 1 && (await host.locator('.p2p-connect').count()) === 0 && (await host.locator('.p2p-roles').count()) === 0);
  await host.locator('.p2p-invite').click();await host.getByTestId('p2p-advanced').click();
  await host.getByTestId('p2p-invite-code').waitFor({ timeout: 10000 });
  check('"Пригласить участника" switches to the connection tab', (await host.locator('.p2p-connect').count()) === 1 && (await host.locator('.p2p-participants').count()) === 0);
  const invite = await host.getByTestId('p2p-invite-code').inputValue();
  check('invite has ocp2p1 prefix', invite.startsWith('ocp2p1:') && invite.length > 120);

  // 2. Tampered invite is rejected with a clear error.
  await guest.getByTestId('p2p-manual-join').locator('summary').click();await guest.locator('.p2p-home textarea').fill(invite.slice(0, -4) + 'AAAA');
  await guest.getByTestId('p2p-join').click();
  await guest.locator('.auth-error').first().waitFor({ timeout: 10000 });
  const tamperError = await guest.locator('.auth-error').first().innerText();
  check('tampered invite is rejected', /подпис|поврежд|недейств/i.test(tamperError), tamperError);

  // 3. Guest joins: WebCrypto Ed25519 identity + signed offer code.
  await guest.locator('.p2p-home textarea').fill(invite);
  await guest.getByTestId('p2p-join').click();
  await guest.getByTestId('p2p-tab-connect').click();if(await guest.getByTestId('p2p-advanced').getAttribute('aria-expanded')!=='true')await guest.getByTestId('p2p-advanced').click();
  await guest.getByTestId('p2p-offer-code').waitFor({ timeout: 10000 });
  const offer = await guest.getByTestId('p2p-offer-code').inputValue();
  check('offer code is signed and encoded', offer.startsWith('ocp2p1:') && offer.length > 200);

  // 4. Host accepts offer and returns the answer code.
  await host.locator('.p2p-connect textarea:not(.p2p-code)').fill(offer);
  await host.getByTestId('p2p-accept-offer').click();
  await host.getByTestId('p2p-answer-code').waitFor({ timeout: 15000 });
  const answer = await host.getByTestId('p2p-answer-code').inputValue();
  check('answer code is returned', answer.startsWith('ocp2p1:') && answer.length > 200);

  // 5. Guest completes the WebRTC connection.
  await guest.locator('.p2p-connect textarea:not(.p2p-code)').fill(answer);
  await guest.getByTestId('p2p-complete-join').click();
  await guest.locator('.p2p-status', { hasText: 'Соединение установлено' }).waitFor({ timeout: 20000 });
  await host.getByTestId('p2p-tab-members').click();
  await host.getByTestId('p2p-participant').filter({ hasText: 'Борис' }).waitFor({ timeout: 20000 });
  check('data channel established, roster delivered', true);
  check('participants panel shows profile usernames', (await host.getByTestId('p2p-participant').filter({ hasText: 'Борис' }).innerText()).includes('@boris'));
  check('host has the owner role', (await host.getByTestId('p2p-participant').filter({ hasText: 'Аня' }).innerText()).toLowerCase().includes('владелец'));

  const mic=host.getByTestId('p2p-audio-input'),out=host.getByTestId('p2p-audio-output');
  await mic.locator('option[value="mic-b"]').waitFor({state:'attached'});await out.locator('option[value="sink-headset"]').waitFor({state:'attached'});
  check('device selectors enumerate available microphones and outputs before joining',await mic.inputValue()===''&&await out.inputValue()==='');
  await mic.selectOption('mic-b');await out.selectOption('sink-headset');
  await host.getByTestId('p2p-voice-toggle').click();await host.getByTestId('p2p-voice-state').filter({hasText:'Голос подключён'}).waitFor();
  await guest.getByTestId('p2p-voice-toggle').click();await guest.getByTestId('p2p-voice-state').filter({hasText:'Голос подключён'}).waitFor();
  await host.getByTestId('p2p-remote-audio').first().waitFor({state:'attached'});await guest.getByTestId('p2p-remote-audio').first().waitFor({state:'attached'});
  await host.waitForFunction(()=>document.querySelector('[data-testid=p2p-remote-audio]')?.sinkId==='sink-headset');
  check('new community stream uses preselected output and selected microphone',await host.evaluate(()=>window.__micRecords.some(r=>r.request==='mic-b'&&r.track.readyState==='live'))&&await guest.getByTestId('p2p-remote-audio').first().evaluate(el=>el.sinkId===''));
  // Existing playback routing changes immediately without a new WebRTC session.
  await out.selectOption('sink-other');await host.waitForFunction(()=>{const items=Array.from(document.querySelectorAll('[data-testid=p2p-remote-audio]'));return items.length>0&&items.every(el=>el.sinkId==='sink-other')});
  check('output switch applies to already attached audio elements',await out.inputValue()==='sink-other');
  await guest.getByTestId('p2p-voice-toggle').click();await host.getByTestId('p2p-remote-audio').waitFor({state:'detached'});
  await guest.getByTestId('p2p-voice-toggle').click();await host.getByTestId('p2p-remote-audio').first().waitFor({state:'attached'});await host.waitForFunction(()=>document.querySelector('[data-testid=p2p-remote-audio]')?.sinkId==='sink-other');
  check('new incoming audio after peer rejoins inherits selected output',true);
  await out.selectOption('sink-broken');await host.waitForFunction(()=>document.querySelector('[data-testid=p2p-audio-output]')?.value==='');await host.waitForFunction(()=>document.querySelector('[data-testid=p2p-remote-audio]')?.sinkId==='');
  check('denied output selection falls back to default with a visible explanation',await host.getByTestId('p2p-audio-output-warning').isVisible());
  await out.selectOption('sink-headset');await host.waitForFunction(()=>document.querySelector('[data-testid=p2p-remote-audio]')?.sinkId==='sink-headset');
  await host.evaluate(()=>{window.__deviceList=window.__deviceList.filter(d=>d.deviceId!=='sink-headset');navigator.mediaDevices.dispatchEvent(new Event('devicechange'));});
  await host.waitForFunction(()=>document.querySelector('[data-testid=p2p-audio-output]')?.value===''&&document.querySelector('[data-testid=p2p-remote-audio]')?.sinkId==='');
  check('devicechange removes unplugged output and returns active audio to default',await out.locator('option[value="sink-headset"]').count()===0&&await host.getByTestId('p2p-audio-output-warning').isVisible());
  // Switch while muted; actual existing RTCRtpSender uses the new track and
  // the old track is stopped only after successful replacement.
  await host.getByTestId('p2p-mic-toggle').click();await mic.selectOption('mic-c');
  await host.waitForFunction(()=>document.querySelector('[data-testid=p2p-audio-input]')?.value==='mic-c');
  check('microphone switch replaces the active sender, retains mute and ends old capture',await host.evaluate(()=>{const old=window.__micRecords.find(r=>r.request==='mic-b').track;const next=window.__micRecords.find(r=>r.request==='mic-c').track;return old.readyState==='ended'&&next.readyState==='live'&&!next.enabled&&window.__pcs.some(pc=>pc.getSenders().some(x=>x.track===next));}));
  await host.getByTestId('p2p-mic-toggle').click();check('unmute controls the replacement microphone',await host.evaluate(()=>window.__micRecords.find(r=>r.request==='mic-c').track.enabled));
  const inbound=page=>page.evaluate(async()=>{let bytes=0,samples=0;for(const pc of window.__pcs)if(pc.connectionState==='connected'){(await pc.getStats()).forEach(row=>{if(row.type==='inbound-rtp'&&(row.kind==='audio'||row.mediaType==='audio')){bytes+=row.bytesReceived||0;samples+=row.totalSamplesReceived||0;}});}return {bytes,samples};});
  const before=await inbound(guest),growthDeadline=Date.now()+10000;let after=before;
  // A fake mic may spend its first sample window in silence/DTX. Still require real growth from connected peers.
  do{await guest.waitForTimeout(500);after=await inbound(guest);}while(!(after.bytes>before.bytes&&after.samples>before.samples)&&Date.now()<growthDeadline);
  check('replaced and unmuted microphone still delivers real RTP audio',after.bytes>before.bytes&&after.samples>before.samples);
  await mic.selectOption('mic-denied');await host.getByTestId('p2p-audio-input-warning').waitFor();await host.waitForFunction(()=>!document.querySelector('[data-testid=p2p-audio-input]')?.disabled);
  check('denied replacement retains previous live microphone and selector',await mic.inputValue()==='mic-c'&&await host.evaluate(()=>window.__micRecords.find(r=>r.request==='mic-c').track.readyState==='live'));
  await mic.selectOption('mic-sender-denied');await host.waitForFunction(()=>window.__micRecords.some(r=>r.request==='mic-sender-denied'&&r.track.readyState==='ended'));await host.waitForFunction(()=>!document.querySelector('[data-testid=p2p-audio-input]')?.disabled);
  check('failed RTCRtpSender replacement stops only new track and retains old sender',await mic.inputValue()==='mic-c'&&await host.evaluate(()=>{const old=window.__micRecords.find(r=>r.request==='mic-c').track;return old.readyState==='live'&&window.__pcs.some(pc=>pc.getSenders().some(x=>x.track===old));}));
  await host.evaluate(()=>{window.__deviceList=window.__deviceList.filter(d=>d.deviceId!=='mic-c');const track=window.__micRecords.find(r=>r.request==='mic-c').track;track.stop();track.dispatchEvent(new Event('ended'));navigator.mediaDevices.dispatchEvent(new Event('devicechange'));});
  await host.waitForFunction(()=>document.querySelector('[data-testid=p2p-audio-input]')?.value===''&&window.__micRecords.some(r=>r.request===''&&r.track.readyState==='live'));
  check('unplugged microphone recovers using the system default without ending voice',await host.getByTestId('p2p-voice-state').innerText().then(x=>x.includes('Голос подключён'))&&await mic.locator('option[value="mic-c"]').count()===0);
  await mic.selectOption('mic-held');await host.waitForFunction(()=>!!window.__releaseHeldMic);await host.getByTestId('p2p-voice-toggle').click();await host.getByTestId('p2p-voice-state').filter({hasText:'Не подключён'}).waitFor();
  await host.evaluate(()=>window.__releaseHeldMic());await host.waitForFunction(()=>window.__micRecords.every(record=>record.track.readyState==='ended'));
  check('leaving during delayed permission stops late replacement; no hidden microphone remains',await host.evaluate(()=>window.__pcs.every(pc=>pc.getSenders().every(sender=>!sender.track||sender.track.readyState==='ended'))));
  // Signed role revocation is also a hard boundary for a delayed switch.
  await guest.getByTestId('p2p-audio-input').selectOption('mic-held');await guest.waitForFunction(()=>!!window.__releaseHeldMic);
  await host.getByTestId('p2p-tab-roles').click();await host.getByTestId('p2p-role-name').fill('Без микрофона');await host.getByTestId('p2p-perm-speak').uncheck();await host.getByTestId('p2p-role-create').click();await host.getByTestId('p2p-tab-members').click();
  const guestRow=host.getByTestId('p2p-participant').filter({hasText:'Борис'});await expandMember(guestRow);await guestRow.locator('label.p2p-role-option',{hasText:'Без микрофона'}).locator('input').check();await guestRow.locator('label.p2p-role-option',{hasText:'Участник'}).locator('input').uncheck();
  await guest.getByTestId('p2p-voice-state').filter({hasText:'Не подключён'}).waitFor();await guest.evaluate(()=>window.__releaseHeldMic());await guest.waitForFunction(()=>window.__micRecords.every(record=>record.track.readyState==='ended'));
  check('role revocation cancels a pending microphone selection; late capture is stopped',await guest.getByTestId('p2p-audio-input').isDisabled());
  check('community selectors do not modify direct-call device preferences',await host.evaluate(()=>{const s=JSON.parse(localStorage.getItem('opencord.call.settings.v1'));return s.audioInputId==='mic-direct'&&s.audioOutputId==='sink-direct';}));
  // A browser lacking setSinkId retains normal system playback and still
  // offers microphone selection independently.
  const legacy=await openAccount(browser,requests,'legacy',{id:'33333333-3333-3333-3333-333333333333',username:'legacy',displayName:'Legacy fixture',status:'online'},true);
  await legacy.locator('.p2p-home input').first().fill('Legacy output test');await legacy.getByTestId('p2p-create').click();await legacy.getByTestId('p2p-audio-output').waitFor();
  check('unsupported sink API disables output selection only',await legacy.getByTestId('p2p-audio-output').isDisabled()&&await legacy.getByTestId('p2p-audio-output-warning').isVisible()&&await legacy.getByTestId('p2p-audio-input').isEnabled());
  check('no production API traffic',requests.length===0,JSON.stringify(requests));
  console.log('Community device selection checks passed:',passed);
}finally{await browser.close();}
