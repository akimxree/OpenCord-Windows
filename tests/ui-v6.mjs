// OpenCord v6 checks — visual audit fixes V-01…V-10.
// Run against the Vite dev server: node tests/ui-v6.mjs
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const URL = process.env.OPENCORD_URL || 'http://127.0.0.1:1420/';
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = path.resolve('docs/screenshots/visual');
const AVATAR = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#5753c9"/><circle cx="32" cy="25" r="12" fill="#fff"/><path d="M12 60c3-15 37-15 40 0" fill="#fff"/></svg>').toString('base64');

function mockTauri() {
  const now = Date.now();
  const iso = (minutes) => new Date(now - minutes * 60_000).toISOString();
  const params = new URLSearchParams(location.search);
  const selfName = params.get('self') || 'alex';
  const peerName = params.get('peer') || 'sam';
  const self = { id: 'u-self', username: selfName, displayName: 'Alex', status: 'online', bio: '', showBio: true, showAvatar: true, showBanner: true, showLastSeen: true };
  const peer = { id: 'u-sam', username: peerName, displayName: 'Sam', status: 'online' };
  const messages = Array.from({ length: 60 }, (_, index) => ({
    id: 'm' + (index + 1),
    senderId: index % 2 === 0 ? 'u-sam' : 'u-self',
    content: index === 0 ? 'Hi' : index === 1 ? 'Ok' : 'Message ' + (index + 1) + ' — history stays reachable while reading.',
    createdAt: iso(120 - index),
    reactions: [],
    receipts: [],
  }));
  const overview = { friends: [{ ...peer, id: 'u-sam', displayName: 'Sam' }], incoming: [], outgoing: [], blocked: [] };
  window.__mockCalls = [];
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  const callbacks = new Map();
  const events = new Map();
  let nextId = 1;
  window.__emit = (event, payload) => {
    const id = events.get(event);
    const cb = callbacks.get(id);
    if (cb) cb({ event, id, payload });
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback(cb) { const id = nextId++; callbacks.set(id, cb); return id; },
    unregisterCallback(id) { callbacks.delete(id); },
    convertFileSrc(p) { return p; },
    invoke: async (cmd, args) => {
      window.__mockCalls.push(cmd);
      switch (cmd) {
        case 'auth_restore': return self;
        case 'messages_direct': return { conversationId: 'c-1', peer, messages };
        case 'messages_history': return [];
        case 'presence_list': return [{ userId: 'u-sam', status: 'online' }];
        case 'local_outbox_load': return [];
        case 'friends_overview': return overview;
        case 'friends_search': return [];
        case 'profile_get': return { id: 'u-sam', username: peerName, displayName: 'Sam', status: 'online', bio: '' };
        case 'profile_avatar_get': return args && args.userId === 'u-sam' ? 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' : null;
        case 'profile_banner_get': case 'local_history_load': return null;
        case 'devices_list': return [
          { id: 'd-win', name: 'DESKTOP-OPEN CORD - OpenCord', platform: 'windows', createdAt: iso(500), lastSeenAt: iso(1), current: true },
          { id: 'd-and', name: 'Pixel 8 Pro - OpenCord', platform: 'android', createdAt: iso(400), lastSeenAt: iso(2), current: false },
        ];
        case 'check_updates': return { available: false, currentVersion: '0.2.0', latestVersion: '0.2.0', notes: '', url: '', sha256: '', pubDate: iso(0) };
        case 'call_ice_config': return { iceServers: [] };
        case 'plugin:event|listen': events.set(args.event, args.handler); return args.handler;
        default: return null;
      }
    },
  };
}

const results = [];
const pageErrors = [];
function pass(name, detail = '') { results.push({ name, detail }); console.log('PASS  ' + name + (detail ? ' — ' + detail : '')); }

async function openApp(browser, { width, height, touch = false, mobile = false, query = '?platform=desktop&self=akimxree&peer=renelwerfer' }) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'en-US', hasTouch: touch, isMobile: mobile });
  await context.grantPermissions(['microphone', 'camera'], { origin: new globalThis.URL(URL).origin });
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()); });
  await page.addInitScript(mockTauri);
  await page.addInitScript(() => { try { localStorage.setItem('opencord.notifyPromptDismissed', '1'); } catch { /* ignore */ } });
  await page.goto(URL + query, { waitUntil: 'domcontentloaded' });
  return { context, page };
}

async function waitMessages(page) {
  await page.waitForSelector('.stream-message', { state: 'attached', timeout: 20000 });
  await page.waitForTimeout(500);
}

async function run() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  try {
    // Desktop 627: roles, active-dialog suppression, hover toolbar, call avatar/chat, P2P and unread state.
    {
      const { context, page } = await openApp(browser, { width: 627, height: 900 });
      await waitMessages(page);
      await page.bringToFront();
      assert.ok(await page.evaluate(() => document.hasFocus()), 'page focused for active-dialog check');
      const badges = await page.locator('.oc-dev-badge').allInnerTexts();
      assert.ok(badges.includes('FND'), 'FND peer badge rendered: ' + badges.join(','));

      const before = await page.locator('.stream-message').count();
      await page.evaluate(() => window.__emit('message-created', { event: 'message.created', conversationId: 'c-1', message: { id: 'live-active', senderId: 'u-sam', content: 'while active', createdAt: new Date().toISOString() } }));
      await page.waitForTimeout(450);
      assert.ok(await page.locator('.stream-message').count() > before, 'active chat receives message');
      assert.equal(await page.locator('.notification-badge').count(), 0, 'no global in-app notification for active dialog');
      pass('V-04 active dialog suppresses global notification');

      await page.getByRole('button', { name: 'Friends', exact: true }).click();
      await page.waitForSelector('.friends-view');
      await page.evaluate(() => window.__emit('message-created', { event: 'message.created', conversationId: 'c-1', message: { id: 'live-bg', senderId: 'u-sam', content: 'while Friends is open', createdAt: new Date().toISOString() } }));
      await page.waitForTimeout(450);
      assert.equal(await page.locator('.notification-badge').count(), 1, 'inactive feature view creates notification');
      await page.evaluate(() => window.__emit('message-created', { event: 'message.created', conversationId: 'c-1', notify: false, message: { id: 'live-elsewhere', senderId: 'u-sam', content: 'active elsewhere', createdAt: new Date().toISOString() } }));
      await page.waitForTimeout(350);
      assert.equal(await page.locator('.notification-badge').count(), 1, 'server notify=false suppresses notification');
      pass('V-04/V-08 background and server-suppressed notifications');
      await page.locator('.friends-view .feature-close').click();
      await page.waitForTimeout(350);

      const firstIncoming = page.locator('.stream-message:not(.stream-message--mine)').first();
      await firstIncoming.scrollIntoViewIfNeeded();
      await firstIncoming.hover();
      await page.waitForTimeout(250);
      const toolbar = await firstIncoming.locator('.message-hover-actions').boundingBox();
      assert.ok(toolbar && toolbar.x >= 0 && toolbar.x + toolbar.width <= 627, 'incoming short message toolbar stays in viewport');
      const anchored = await firstIncoming.locator('.message-hover-actions').evaluate((el) => ({ left: getComputedStyle(el).left, right: getComputedStyle(el).right }));
      assert.ok(parseFloat(anchored.left) >= 4 && parseFloat(anchored.left) <= 8, 'incoming toolbar is anchored left: ' + JSON.stringify(anchored));
      await page.screenshot({ path: path.join(SHOTS, '627-short-message-toolbar.png') });
      pass('V-06 short incoming toolbar fits', JSON.stringify(anchored));

      await page.locator('.stage-actions .stage-action').first().click();
      await page.waitForSelector('.video-call-panel', { timeout: 15000 });
      await page.waitForTimeout(700);
      const callAvatar = await page.locator('.video-call-placeholder-avatar img').getAttribute('src');
      assert.ok(callAvatar && callAvatar.startsWith('data:image/'), 'call placeholder uses peer avatar image');
      assert.equal(await page.getByText(/P2P/).count(), 0, 'no P2P claim while pending');
      pass('V-02/V-09 avatar and single/conditional P2P indicator');

      const callBadgeBefore = await page.locator('.notification-badge').count();
      await page.evaluate(() => window.__emit('message-created', { event: 'message.created', conversationId: 'c-1', message: { id: 'live-call-closed', senderId: 'u-sam', content: 'during call with chat closed', createdAt: new Date().toISOString() } }));
      await page.waitForTimeout(450);
      assert.equal((await page.locator('.call-chat-badge').innerText()).trim(), '1', 'closed call chat increments unread badge');
      assert.equal(await page.locator('.notification-badge').count(), callBadgeBefore, 'closed call chat creates no extra global notification');

      await page.locator('.call-control--chat').click();
      await page.waitForSelector('.call-chat-panel');
      await page.waitForTimeout(500);
      assert.equal(await page.locator('.call-chat-badge').count(), 0, 'opening call chat clears unread badge');
      const scrollInfo = await page.locator('.call-chat-scroll').evaluate((el) => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));
      assert.ok(scrollInfo.max > 100 && scrollInfo.top > scrollInfo.max - 8, 'call chat opens at bottom');
      await page.locator('.call-chat-scroll').evaluate((el) => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll', { bubbles: true })); });
      await page.waitForTimeout(150);
      await page.evaluate(() => window.__emit('message-created', { event: 'message.created', conversationId: 'c-1', message: { id: 'live-call-open', senderId: 'u-sam', content: 'do not jump', createdAt: new Date().toISOString() } }));
      await page.waitForTimeout(450);
      assert.ok(await page.locator('.call-chat-scroll').evaluate((el) => el.scrollTop < 8), 'reading history is not interrupted by incoming message');
      assert.ok(await page.locator('.call-chat-panel .stream-avatar img').count() > 0, 'incoming call-chat avatar uses image');
      await page.screenshot({ path: path.join(SHOTS, '627-call-chat-scroll.png') });
      pass('V-02/V-03 call chat avatar, reachable history and stable manual scroll', JSON.stringify(scrollInfo));
      await context.close();
    }

    // Android 390: account badge, touch switch geometry, device platform labels.
    {
      const { context, page } = await openApp(browser, { width: 390, height: 844, touch: true, mobile: true, query: '?platform=android&self=akimxree&peer=renelwerfer' });
      await page.locator('.conversation-card').tap();
      await waitMessages(page);
      await page.locator('.android-back').tap();
      await page.waitForTimeout(300);
      await page.locator('.android-appbar-button').first().tap();
      await page.waitForTimeout(300);
      await page.locator('#oc-primary-rail .rail-profile').tap();
      await page.waitForSelector('.oc-dialog--account');
      await page.waitForTimeout(300);
      const nameBox = await page.locator('.account-identity strong').first().boundingBox();
      const badgeBox = await page.locator('.account-identity .oc-dev-badge').first().boundingBox();
      assert.ok(badgeBox && badgeBox.width < 60, 'role badge is content-sized at 390px');
      assert.ok(nameBox && Math.abs((nameBox.y + nameBox.height / 2) - (badgeBox.y + badgeBox.height / 2)) < 10, 'badge stays inline with name: ' + JSON.stringify({nameBox,badgeBox}));
      await page.screenshot({ path: path.join(SHOTS, '390-account-role-badge.png') });
      pass('V-01 role badge is compact and inline at 390px', 'badge width=' + Math.round(badgeBox.width));
      await page.locator('.oc-dialog__close').tap();
      await page.waitForTimeout(300);

      await page.locator('.android-appbar-bell').tap();
      await page.waitForSelector('.notifications-view');
      const switcher = page.locator('.notif-row .notif-switch').first();
      const geometry = await switcher.evaluate((el) => {
        const track = el.getBoundingClientRect();
        const thumb = el.querySelector('span').getBoundingClientRect();
        return { trackWidth: track.width, trackHeight: track.height, gap: track.right - thumb.right };
      });
      assert.ok(geometry.trackWidth >= 54 && geometry.trackHeight >= 30, 'coarse pointer switch uses 56×32 track');
      assert.ok(geometry.gap >= 2.5 && geometry.gap <= 5.5, 'touch thumb reaches right edge with 3-4px inset: ' + JSON.stringify(geometry));
      const stateBefore = await switcher.getAttribute('aria-checked');
      await switcher.tap();
      assert.notEqual(await switcher.getAttribute('aria-checked'), stateBefore, 'switch aria-checked toggles');
      await switcher.tap();
      await page.screenshot({ path: path.join(SHOTS, '390-notification-switch.png') });
      pass('V-05 touch switch thumb reaches the end', JSON.stringify(geometry));
      await page.locator('.notifications-view .feature-close').tap();
      await page.waitForTimeout(300);

      await page.locator('.android-appbar-button').first().tap();
      await page.waitForTimeout(300);
      const settingsButton = page.locator('#oc-primary-rail').getByRole('button', { name: 'Settings', exact: true });
      await settingsButton.tap();
      await page.waitForSelector('.oc-dialog--av');
      await page.waitForTimeout(350);
      const maxMicLevel = await page.evaluate(() => new Promise((resolve) => {
        let max = 0; const start = performance.now();
        const timer = setInterval(() => {
          const value = parseInt(document.querySelector('.av-settings__meter b')?.textContent || '0', 10) || 0;
          max = Math.max(max, value);
          if (max > 0 || performance.now() - start > 6000) { clearInterval(timer); resolve(max); }
        }, 60);
      }));
      assert.ok(maxMicLevel > 0, 'microphone level meter responds automatically in settings: ' + maxMicLevel);
      pass('V-07a microphone level meter', maxMicLevel + '%');
      const platforms = await page.locator('.oc-device-platform').allInnerTexts();
      assert.ok(platforms.some((text) => /Smartphone/i.test(text)), 'Android device is labelled Smartphone');
      assert.ok(platforms.some((text) => /^PC$/i.test(text.trim())), 'desktop device is labelled PC');
      await page.screenshot({ path: path.join(SHOTS, '390-device-platforms.png') });
      pass('V-07 device platform labels', platforms.join(', '));
      await context.close();
    }

    assert.deepEqual(pageErrors, [], 'no console/page errors: ' + pageErrors.join(' | '));
    console.log('\n' + results.length + ' visual checks passed.');
  } finally {
    await browser.close();
  }
}

run().catch((error) => { console.error(error); process.exit(1); });
