// OpenCord — P2P community checks (no OpenCord backend).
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

async function openAccount(browser, requests, label, user) {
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

  // 6. Guest -> host message is decrypted, verified and shown.
  await guest.locator('.p2p-compose input:not([type=file])').fill('Привет из сообщества');
  await guest.locator('.p2p-compose button[type=submit]').click();
  await host.getByTestId('p2p-message').filter({ hasText: 'Привет из сообщества' }).waitFor({ timeout: 15000 });
  check('guest message delivered to host', true);

  // 7. Host -> guest message.
  await host.locator('.p2p-compose input:not([type=file])').fill('Ответ владельца');
  await host.locator('.p2p-compose button[type=submit]').click();
  await guest.getByTestId('p2p-message').filter({ hasText: 'Ответ владельца' }).waitFor({ timeout: 15000 });
  check('host message delivered to guest', true);

  // Manual codes do not authenticate a direct-message account. Reopening must
  // preserve the admission and history without automatically contacting it.
  const guestName='@boris';
  const guestRoom=()=>guest.evaluate(()=>JSON.parse(localStorage.getItem('opencord-p2p-test-rooms:22222222-2222-2222-2222-222222222222')||'[]').at(0));
  const savedBefore=await guestRoom();
  check('manual roster claim is not saved as verified direct-message routing', !!savedBefore&&!savedBefore.hostAccountVerified&&!savedBefore.hostAccountId);
  async function completeManualReconnect(){
    await guest.getByTestId('p2p-offer-code').waitFor();
    const reconnectOffer=await guest.getByTestId('p2p-offer-code').inputValue();
    await host.getByTestId('p2p-tab-connect').click();
    if(await host.getByTestId('p2p-advanced').getAttribute('aria-expanded')!=='true')await host.getByTestId('p2p-advanced').click();
    const priorAnswer=await host.getByTestId('p2p-answer-code').inputValue();
    await host.locator('.p2p-connect textarea:not(.p2p-code)').fill(reconnectOffer);
    await host.getByTestId('p2p-accept-offer').click();
    await host.waitForFunction(previous=>document.querySelector('[data-testid=p2p-answer-code]')?.value!==previous,priorAnswer);
    await guest.locator('.p2p-connect textarea:not(.p2p-code)').fill(await host.getByTestId('p2p-answer-code').inputValue());
    await guest.getByTestId('p2p-complete-join').click();
    await host.getByTestId('p2p-tab-members').click();
    await host.getByTestId('p2p-participant').filter({hasText:guestName}).waitFor({timeout:20000});
  }
  await guest.getByTestId('p2p-room-list').click();
  await host.getByTestId('p2p-participant').filter({hasText:guestName}).waitFor({state:'hidden',timeout:20000});
  await guest.getByTestId('p2p-open-saved').click();
  await guest.getByTestId('p2p-offer-code').waitFor();
  check('unbound saved guest provides manual reconnect code without sending a DM',
    await guest.evaluate(()=>window.__communityControlSends.length===0));
  check('manual reconnect retains existing history before connection',
    (await guest.getByTestId('p2p-message').count()) >= savedBefore.history.length);
  await completeManualReconnect();

  // Paste the same room invite after returning to directory; old history
  // must survive and the owner must still consent via manual answer.
  await guest.getByTestId('p2p-room-list').click();
  await host.getByTestId('p2p-participant').filter({hasText:guestName}).waitFor({state:'hidden',timeout:20000});
  await guest.getByTestId('p2p-manual-join').locator('summary').click();
  await guest.locator('.p2p-home textarea').fill(invite);
  await guest.getByTestId('p2p-join').click();
  await guest.getByTestId('p2p-offer-code').waitFor();
  check('repeated manual invite preserves the saved room and does not send a DM',
    (await guest.getByTestId('p2p-message').count())>=savedBefore.history.length&&await guest.evaluate(()=>window.__communityControlSends.length===0));
  await completeManualReconnect();
  const savedAfter=await guestRoom();
  check('manual reconnect retains all original text and same room identity',
    savedAfter.roomId===savedBefore.roomId&&savedBefore.history.every(m=>savedAfter.history.some(n=>n.id===m.id)));
  // 7a. Switching rail tabs keeps the community room and its live session.
  await host.locator('#oc-primary-rail').getByRole('button').first().click();
  await host.waitForTimeout(250);
  check('switching to messages hides the community view while keeping it mounted',
    (await host.getByTestId('p2p-overlay').count()) === 1 && !(await host.getByTestId('p2p-overlay').isVisible()));
  await guest.locator('.p2p-compose input:not([type=file])').fill('Сообщение, пока владелец на другой вкладке');
  await guest.locator('.p2p-compose button[type=submit]').click();
  await host.waitForTimeout(300);
  await host.locator('#oc-primary-rail button[aria-label="Сообщества"]').click();
  await host.getByTestId('p2p-overlay').waitFor({ timeout: 5000 });
  await host.getByTestId('p2p-message').filter({ hasText: 'Сообщение, пока владелец на другой вкладке' }).waitFor({ timeout: 15000 });
  check('returning to the community tab restores the same room and messages received in background', true);

  // 7b. File transfer over DataChannel (small file, chunked).
  await guest.locator('.p2p-file-label input').setInputFiles({ name: 'po-note.txt', mimeType: 'text/plain', buffer: Buffer.from('P2P file payload 0.4.1') });
  await host.locator('.p2p-file a', { hasText: 'po-note.txt' }).waitFor({ timeout: 20000 });
  check('file delivered to host', true);

  // 8. Voice channel: both join, remote audio streams arrive.
  await host.getByTestId('p2p-voice-toggle').click();
  await host.getByTestId('p2p-voice-state').filter({ hasText: 'Голос подключён' }).waitFor({ timeout: 15000 });
  await guest.getByTestId('p2p-voice-toggle').click();
  await guest.getByTestId('p2p-voice-state').filter({ hasText: 'Голос подключён' }).waitFor({ timeout: 15000 });
  await host.getByTestId('p2p-remote-audio').first().waitFor({ state: 'attached', timeout: 30000 });
  await guest.getByTestId('p2p-remote-audio').first().waitFor({ state: 'attached', timeout: 30000 });
  check('voice channel delivers remote audio (host)', (await host.getByTestId('p2p-remote-audio').count()) >= 1);
  check('voice channel delivers remote audio (guest)', (await guest.getByTestId('p2p-remote-audio').count()) >= 1);
  await host.getByTestId('p2p-voice-count').filter({ hasText: 'в голосе: 2' }).waitFor({ timeout: 20000 });
  const audioLive = await host.getByTestId('p2p-remote-audio').first().evaluate((el) => !!el.srcObject && el.srcObject.getAudioTracks().some((track) => track.readyState === 'live'));
  check('remote audio track is live', audioLive);
  check('voice tiles are shown while connected', (await host.locator('.p2p-voice-tile').count()) === 2);

  // 9. Screen sharing: guest shares, host sees a live remote video.
  await guest.getByTestId('p2p-screen-toggle').click();
  await guest.getByTestId('p2p-local-screen').waitFor({ timeout: 15000 });
  await host.getByTestId('p2p-remote-video').first().waitFor({ timeout: 30000 });
  const videoLive = await host.getByTestId('p2p-remote-video').first().evaluate((el) => !!el.srcObject && el.srcObject.getVideoTracks().some((track) => track.readyState === 'live'));
  check('remote screen video track is live', videoLive);
  const hostSeesScreenLabel = await host.getByTestId('p2p-stream-card').filter({ hasText: 'Борис — экран' }).count();
  check('screen share is attributed to the guest in the participants view', hostSeesScreenLabel >= 1);
  await guest.getByTestId('p2p-screen-toggle').click();
  await host.getByTestId('p2p-remote-video').first().waitFor({ state: 'detached', timeout: 20000 });
  check('stopping screen share removes the remote video', true);
  await host.getByTestId('p2p-voice-toggle').click();
  await guest.getByTestId('p2p-voice-toggle').click();
  await host.getByTestId('p2p-voice-state').filter({ hasText: 'Не подключён' }).waitFor({ timeout: 15000 });
  check('leaving voice channel clears the state', true);
  // Screen-only presentation is independent from joining microphone voice.
  for(const [sender,viewer] of [[guest,host],[host,guest]]) {
    await sender.getByTestId('p2p-screen-toggle').click();await sender.getByTestId('p2p-local-screen').waitFor({timeout:15000});
    const received=viewer.getByTestId('p2p-stream-card').filter({has:viewer.getByTestId('p2p-remote-video')});await received.first().waitFor({timeout:25000});
    await viewer.waitForFunction(()=>Array.from(document.querySelectorAll('[data-testid=p2p-remote-video]')).some(el=>el.videoWidth>0&&el.readyState>=2));
    check('screen-only participant sees live preview and Stop without joining voice',await sender.getByTestId('p2p-screen-toggle').innerText().then(x=>x.includes('Остановить показ'))&&await sender.getByTestId('p2p-voice-state').innerText().then(x=>x.includes('Не подключён')));
    await sender.getByTestId('p2p-screen-toggle').click();await sender.getByTestId('p2p-local-screen').waitFor({state:'detached'});await viewer.getByTestId('p2p-remote-video').waitFor({state:'detached',timeout:20000});
  }
  await host.getByTestId('p2p-tab-roles').click();await host.getByTestId('p2p-role-name').fill('Только экран');await host.getByTestId('p2p-perm-chat').uncheck();await host.getByTestId('p2p-perm-speak').uncheck();await host.getByTestId('p2p-perm-screen').check();await host.getByTestId('p2p-role-create').click();
  await host.getByTestId('p2p-tab-members').click();const restrictedRow=host.getByTestId('p2p-participant').filter({hasText:'Борис'});await expandMember(restrictedRow);await restrictedRow.locator('label.p2p-role-option',{hasText:'Только экран'}).locator('input').check();await restrictedRow.locator('label.p2p-role-option',{hasText:'Участник'}).locator('input').uncheck();
  await guest.getByTestId('p2p-voice-toggle').waitFor();await guest.waitForFunction(()=>document.querySelector('[data-testid=p2p-voice-toggle]')?.disabled&&document.querySelector('.p2p-compose input:not([type=file])')?.disabled);
  check('screen-only custom role disables chat, file and microphone but allows screen',await guest.locator('.p2p-file-label input').isDisabled()&&await guest.getByTestId('p2p-screen-toggle').isEnabled());
  await guest.getByTestId('p2p-screen-toggle').click();await guest.getByTestId('p2p-local-screen').waitFor();await host.getByTestId('p2p-remote-video').waitFor();
  // Reassign to a chat-only role while guest shares; both views must stop.
  await host.getByTestId('p2p-tab-roles').click();await host.getByTestId('p2p-role-name').fill('Только чат');if(!await host.getByTestId('p2p-perm-chat').isChecked())await host.getByTestId('p2p-perm-chat').check();if(await host.getByTestId('p2p-perm-speak').isChecked())await host.getByTestId('p2p-perm-speak').uncheck();if(await host.getByTestId('p2p-perm-screen').isChecked())await host.getByTestId('p2p-perm-screen').uncheck();await host.getByTestId('p2p-role-create').click();
  await host.getByTestId('p2p-tab-members').click();await expandMember(restrictedRow);await restrictedRow.locator('label.p2p-role-option',{hasText:'Только чат'}).locator('input').check();await restrictedRow.locator('label.p2p-role-option',{hasText:'Только экран'}).locator('input').uncheck();
  await guest.getByTestId('p2p-local-screen').waitFor({state:'detached'});await host.getByTestId('p2p-remote-video').waitFor({state:'detached'});
  check('revoking screen permission stops active capture and remote preview',await guest.getByTestId('p2p-screen-toggle').isDisabled()&&await guest.locator('.p2p-compose input:not([type=file])').isEnabled());
  await restrictedRow.locator('label.p2p-role-option',{hasText:'Участник'}).locator('input').check();await restrictedRow.locator('label.p2p-role-option',{hasText:'Только чат'}).locator('input').uncheck();
  await guest.getByTestId('p2p-voice-toggle').waitFor();await guest.waitForFunction(()=>!document.querySelector('[data-testid=p2p-voice-toggle]')?.disabled);


  // 10. Roles: the owner creates a role and assigns it to the guest.
  await host.getByTestId('p2p-tab-roles').click();
  await host.locator('.p2p-role-list').filter({ hasText: 'Владелец' }).waitFor({ timeout: 10000 });
  check('roles tab replaces the members list', (await host.locator('.p2p-roles').count()) === 1 && (await host.locator('.p2p-participants').count()) === 0);
  await host.getByTestId('p2p-role-name').fill('Староста');
  await host.getByTestId('p2p-perm-manageRoles').check();
  await host.getByTestId('p2p-perm-mute').check();
  await host.getByTestId('p2p-role-create').click();
  await host.locator('.p2p-role-list').filter({ hasText: 'Староста' }).waitFor({ timeout: 10000 });
  check('owner can create a role with permissions', true);

  await host.getByTestId('p2p-tab-members').click();
  const guestRow = host.getByTestId('p2p-participant').filter({ hasText: 'Борис' });
  await expandMember(guestRow);
  await guestRow.locator('label.p2p-role-option', { hasText: 'Староста' }).locator('input').check();
  await guest.getByTestId('p2p-tab-members').click();
  await guest.getByTestId('p2p-role-chip').filter({ hasText: 'Староста' }).waitFor({ timeout: 15000 });
  check('role assignment is delivered in the signed roster', true);

  // 11. Delegated administration: the guest (now with manageRoles/mute) creates a role.
  await guest.getByTestId('p2p-tab-roles').click();
  await guest.getByTestId('p2p-role-name').fill('Тестовая роль');
  await guest.getByTestId('p2p-role-create').click();
  await host.getByTestId('p2p-tab-roles').click();
  await host.locator('.p2p-role-list').filter({ hasText: 'Тестовая роль' }).waitFor({ timeout: 15000 });
  check('delegated admin can create a role through the owner', true);

  // 12. Moderation: owner mutes the guest, then lifts the mute.
  await host.getByTestId('p2p-tab-members').click();
  await expandMember(guestRow);
  await guestRow.getByTestId('p2p-member-mute').click();
  await guest.getByTestId('p2p-tab-members').click();
  await guest.locator('.p2p-member').filter({ hasText: 'Борис' }).filter({ hasText: 'заглушён' }).waitFor({ timeout: 15000 });
  check('muted member is flagged in the roster', await guest.locator('.p2p-compose input:not([type=file])').isDisabled());
  const muteBtn = guestRow.getByTestId('p2p-member-mute');
  await muteBtn.click();
  await guest.locator('.p2p-compose input:not([type=file]):not([disabled])').waitFor({ timeout: 15000 });
  check('unmute restores chat for the member', true);

  // 13. Kick: owner removes the guest; the guest returns to the home screen.
  await guestRow.getByTestId('p2p-member-kick').click();
  await guest.locator('.p2p-home').waitFor({ timeout: 15000 });
  const kickedError = await guest.locator('.auth-error').first().innerText();
  check('kicked member sees a clear notice', /исключ/i.test(kickedError), kickedError);
  await host.getByTestId('p2p-participant').filter({ hasText: 'Борис' }).waitFor({ state: 'detached', timeout: 15000 });
  check('owner roster no longer lists the kicked member', true);

  // 14. No OpenCord API/WS traffic: only the local Vite origin was contacted.
  const external = requests.filter((entry) => !entry.includes(origin));
  check('no OpenCord backend requests', external.length === 0, JSON.stringify(external));
  const apiTraffic = requests.filter((entry) => entry.includes('akimx.duckdns.org') || entry.includes('/api/') || entry.includes('/ws'));
  check('no API or WebSocket calls', apiTraffic.length === 0, JSON.stringify(apiTraffic));

  // 15. Participant limit options 2..10 are still validated in the create form.
  await host.getByTestId('p2p-room-list').click();
  await host.locator('.p2p-home select').waitFor({ timeout: 10000 });
  const options = await host.locator('.p2p-home select option').evaluateAll((nodes) => nodes.map((node) => Number(node.value)));
  check('participant limit options 2..10', options[0] === 2 && options[options.length - 1] === 10, JSON.stringify(options));

  console.log('P2P checks passed: ' + passed);
} finally {
  await browser.close();
}
