// OpenCord v4 checks — Friends / Notifications screens and the Account window.
// Run against the Vite dev server (npm run dev) with the seeded Tauri IPC mock.
//
//   npm run test:ui:views

import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const URL = process.env.OPENCORD_URL || 'http://127.0.0.1:1420/';
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = path.resolve('docs/screenshots/v4');
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function mockTauri() {
  const now = Date.now();
  const iso = (min) => new Date(now - min * 60_000).toISOString();
  const self = { id: 'u-self', username: 'alex', displayName: 'Alex', status: 'online', bio: 'Designing quiet software.', showBio: true, showAvatar: true, showBanner: true, showLastSeen: true };
  const peer = { id: 'u-sam', username: 'sam', displayName: 'Sam', status: 'online' };
  const messages = [
    { id: 'm1', senderId: 'u-sam', content: 'Hey! The new layout is looking sharp. Are we still on for the walkthrough at six?', createdAt: iso(53) },
    { id: 'm2', senderId: 'u-self', content: 'Yes — I’ll send the link in a few minutes.', createdAt: iso(49) },
    { id: 'm3', senderId: 'u-sam', content: 'Perfect. Does the conversation list still cover everything when the window gets small?', createdAt: iso(44) },
  ];
  const friend = (id, username, displayName, status) => ({ id, username, displayName, status });
  const overview = {
    friends: [friend('u-mira', 'mira', 'Mira Chen', 'online'), friend('u-noor', 'noor', 'Noor Haddad', 'playing'), friend('u-ilya', 'ilya', 'Ilya Moroz', 'offline')],
    incoming: [friend('u-lev', 'lev', 'Lev Antonov', 'online')],
    outgoing: [friend('u-tomas', 'tomas', 'Tomás Rivera', 'offline')],
    blocked: [friend('u-kim', 'kim', 'Kim Sato', 'offline')],
  };
  const search = [friend('u-ada', 'ada', 'Ada Lovelace', 'online'), friend('u-jon', 'jon', 'Jon Park', 'offline')];
  let current = { ...self };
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
        case 'auth_restore': return current;
        case 'messages_direct': return { conversationId: 'c-1', peer, messages };
        case 'messages_history': return [];
        case 'messages_reactions': return [];
        case 'messages_receipts': return [];
        case 'presence_list': return [{ userId: 'u-sam', status: 'online' }];
        case 'local_outbox_load': return [];
        case 'friends_overview': return overview;
        case 'friends_search': return search;
        case 'profile_get': return { id: 'u-sam', username: 'sam', displayName: 'Sam', status: 'dnd', bio: 'Building calm tools and long walks.' };
        case 'profile_update': current = { ...current, displayName: args.displayName, bio: args.bio, showBio: args.showBio, showAvatar: args.showAvatar, showBanner: args.showBanner, showLastSeen: args.showLastSeen }; return current;
        case 'devices_list': return [];
        case 'check_updates': return { available: false, currentVersion: '0.2.0', latestVersion: '0.2.0', notes: '', url: '', sha256: '', pubDate: iso(0) };
        case 'profile_avatar_get': case 'profile_banner_get': case 'local_history_load': return null;
        case 'plugin:event|listen': events.set(args.event, args.handler); return args.handler;
        default: return null;
      }
    },
  };
}

const results = [];
const pageErrors = [];
function pass(name, detail = '') {
  results.push({ name, detail });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function openApp(browser, { width, height, touch = false, mobile = false, reduced = false, android = false }) {
  const context = await browser.newContext({
    viewport: { width, height }, locale: 'en-US', hasTouch: touch, isMobile: mobile,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
    userAgent: android ? ANDROID_UA : undefined,
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()); });
  await page.addInitScript(mockTauri);
  await page.addInitScript(() => { try { localStorage.setItem('opencord.notifyPromptDismissed', '1'); } catch { /* ignore */ } });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.conversation-stage', { state: 'attached', timeout: 20000 });
  await page.waitForSelector('.stream-message', { state: 'attached' });
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__emit('ws-status', 'connected'));
  await page.waitForTimeout(120);
  return { context, page };
}

async function seedNotifications(page) {
  await page.evaluate(() => {
    const now = Date.now();
    const items = [
      ['n1', 'u-sam', 'Perfect. Does the conversation list still cover everything when the window gets small?', now - 5000],
      ['n2', 'u-sam', 'The new Friends screen is ready for a look.', now - 120000],
      ['n3', 'u-sam', 'Can you join the call after the walkthrough?', now - 1800000],
    ];
    for (const [id, senderId, content, at] of items) {
      window.__emit('message-created', { event: 'message.created', conversationId: 'c-1', message: { id, senderId, content, createdAt: new Date(at).toISOString() } });
    }
  });
  await page.waitForTimeout(350);
}

async function run() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  try {
    // ------------------------------------------------------------ PC: Friends
    {
      const { context, page } = await openApp(browser, { width: 1440, height: 900 });
      await page.screenshot({ path: path.join(SHOTS, 'pc-1440-chat.png') });
      await page.getByRole('button', { name: 'Friends', exact: true }).click();
      await page.waitForSelector('.friends-view');
      await page.waitForTimeout(600);
      assert.ok(await page.locator('.friends-view').isVisible());
      assert.ok(await page.locator('.oc-workspace').evaluate((el) => el.classList.contains('oc-workspace--feature-view')));
      assert.equal(await page.locator('.conversation-stage').evaluate((el) => el.classList.contains('conversation-stage--feature')), true);
      assert.equal(await page.locator('.stage-header').isVisible(), false, 'conversation header is replaced, not overlaid');
      assert.equal(await page.locator('#oc-details-panel').isVisible(), false);
      assert.match(await page.locator('.feature-head h2').innerText(), /Friends/);
      assert.equal(await page.locator('.friends-tab').count(), 4);
      assert.equal(await page.locator('.friends-panel .friend-card').count(), 6, 'all: 3 friends + 1 incoming + 1 outgoing + 1 blocked');
      assert.equal(await page.locator('.friends-panel .friend-action').count(), 14, 'every overview action is still rendered plus one Message action per accepted friend');
      assert.ok((await page.locator('.friends-panel').innerText()).includes('Accept'));
      await page.screenshot({ path: path.join(SHOTS, 'pc-1440-friends.png') });

      await page.getByRole('tab', { name: /Requests/i }).click();
      await page.waitForTimeout(250);
      assert.equal(await page.locator('.friends-panel .friends-group').count(), 2);
      assert.ok((await page.locator('.friends-panel').innerText()).includes('Lev Antonov'));
      await page.locator('.friends-panel').getByRole('button', { name: /Accept/i }).first().click();
      await page.waitForTimeout(350);
      assert.ok((await page.evaluate(() => window.__mockCalls)).includes('friends_accept'));
      assert.ok((await page.evaluate(() => window.__mockCalls)).includes('friends_overview'), 'action reloads overview');
      await page.screenshot({ path: path.join(SHOTS, 'pc-1440-friends-requests.png') });

      await page.getByRole('tab', { name: /Online/i }).click();
      await page.waitForTimeout(250);
      assert.equal(await page.locator('.friends-panel .friend-card').count(), 2, 'online tab filters to online/playing friends');
      await page.getByRole('tab', { name: /All/i }).click();

      await page.locator('.friends-search-panel input').fill('ada');
      await page.locator('.friends-search-panel button[type=submit]').click();
      await page.waitForTimeout(350);
      assert.equal(await page.locator('.friends-results .friend-card').count(), 2);
      await page.locator('.friends-results .friend-action').first().click();
      await page.waitForTimeout(300);
      assert.ok((await page.evaluate(() => window.__mockCalls)).includes('friends_request'));
      await page.screenshot({ path: path.join(SHOTS, 'pc-1440-friends-search.png') });
      pass('PC Friends: full Friends screen replaces chat, tabs filter, actions still work', '4 tabs, 6 overview rows, 11 actions; search → request');

      await page.locator('.feature-close').click();
      await page.waitForTimeout(350);
      assert.equal(await page.locator('.friends-view').count(), 0);
      assert.ok(await page.locator('.stage-header').isVisible());
      assert.ok(await page.locator('.stage-scroll').isVisible());
      pass('PC Friends: Back to conversation restores the original chat stage', '');
      await context.close();
    }

    // ------------------------------------------------------------ PC: Notifications
    {
      const { context, page } = await openApp(browser, { width: 1440, height: 900 });
      await page.getByRole('button', { name: 'Friends', exact: true }).click();
      await page.waitForSelector('.friends-view');
      await seedNotifications(page);
      assert.equal(await page.locator('.notification-badge').count(), 1, 'unread badge appears after incoming events');
      await page.locator('.rail-item[aria-label="Notifications"]').click();
      await page.waitForSelector('.notifications-view');
      assert.ok(await page.locator('.notifications-view').isVisible());
      assert.equal(await page.locator('.notif-item').count(), 4, 'three incoming messages and the existing friend request');
      assert.equal(await page.locator('.notif-item--unread').count(), 4, 'opening the feed does not silently drop unread marks');
      assert.equal(await page.locator('.notif-row .notif-switch').count(), 3);
      assert.equal(await page.locator('.notif-categories [role=switch]').count(), 4);
      await page.screenshot({ path: path.join(SHOTS, 'pc-1440-notifications.png') });

      await page.locator('.notif-mark-read').click();
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.notif-item--unread').count(), 0);
      assert.equal(await page.locator('.notif-mark-read').isDisabled(), true);
      await page.screenshot({ path: path.join(SHOTS, 'pc-1440-notifications-read.png') });

      const messagesSwitch = page.locator('.notif-row .notif-switch').first();
      assert.equal(await messagesSwitch.getAttribute('aria-checked'), 'true');
      await messagesSwitch.click();
      assert.equal(await messagesSwitch.getAttribute('aria-checked'), 'false');
      assert.equal(await page.evaluate(() => localStorage.getItem('opencord-notify-messages')), 'false');
      await messagesSwitch.click();
      assert.equal(await messagesSwitch.getAttribute('aria-checked'), 'true');

      const soundsSwitch = page.locator('.notif-row .notif-switch').nth(2);
      await soundsSwitch.click();
      assert.equal(await page.locator('.notif-volume input').isDisabled(), true, 'volume disables with sounds');
      assert.equal(await page.locator('.notif-categories [role=switch]').first().isDisabled(), true, 'categories disable with sounds');
      await soundsSwitch.click();
      assert.equal(await page.locator('.notif-volume input').isDisabled(), false);

      const firstCategory = page.locator('.notif-categories [role=switch]').first();
      assert.equal(await firstCategory.getAttribute('aria-checked'), 'true');
      await firstCategory.click();
      assert.equal(await firstCategory.getAttribute('aria-checked'), 'false');
      await firstCategory.click();
      pass('PC Notifications: clean two-column feed + grouped delivery/sound settings, all controls work', '4 feed items (messages + friend request), 3 delivery switches, 4 sound categories, mark-all-read');

      await page.locator('.notifications-view .feature-close').click();
      await page.waitForTimeout(300);
      assert.ok(await page.locator('.conversation-stage:not(.conversation-stage--feature)').isVisible());
      pass('PC Notifications: Back to conversation restores the chat stage', '');
      await context.close();
    }

    // ------------------------------------------------------------ PC: Account window
    {
      const { context, page } = await openApp(browser, { width: 1440, height: 900 });
      assert.equal(await page.locator('.presence-popover').count(), 0, 'old popover removed');
      // Presence switches now live only in the left rail, outside the account window.
      assert.equal(await page.locator('.icon-rail .rail-status').count(), 3);
      const railStatusVisuals = await page.locator('.icon-rail .rail-status').evaluateAll((buttons) => buttons.map((button) => {
        const icon = button.querySelector(':scope > .oc-status');
        if (!icon) return null;
        const rect = icon.getBoundingClientRect();
        return { display: getComputedStyle(icon).display, width: rect.width, height: rect.height };
      }));
      assert.equal(railStatusVisuals.length, 3);
      assert.ok(railStatusVisuals.every((item) => item && item.display !== 'none' && item.width > 0 && item.height > 0), JSON.stringify(railStatusVisuals));
      const busyRail = page.locator('.icon-rail .rail-status[aria-label="Do not disturb"]');
      assert.equal(await busyRail.getAttribute('aria-pressed'), 'false');
      await busyRail.click();
      await page.waitForTimeout(250);
      assert.equal(await page.evaluate(() => localStorage.getItem('opencord-presence')), 'busy');
      assert.equal(await busyRail.getAttribute('aria-pressed'), 'true');
      await page.locator('.footer-user').click();
      await page.waitForSelector('.oc-dialog--account');
      await page.waitForTimeout(350);
      assert.ok(await page.locator('.oc-dialog--account').isVisible());
      assert.equal(await page.locator('.oc-dialog--account .account-rail').count(), 0, 'no status rail inside account settings');
      assert.equal(await page.locator('.oc-dialog--account .rail-status').count(), 0);
      assert.equal(await page.locator('.oc-dialog--account .presence-options').count(), 0);
      assert.equal(await page.locator('.oc-dialog--account').getByText('Do not disturb', { exact: true }).count(), 0, 'status controls are not duplicated in the account window');
      assert.ok(await page.locator('.account-hero .oc-avatar--xl').isVisible(), 'profile hero is not clipped');
      assert.equal(await page.locator('.account-field input').inputValue(), 'Alex');
      assert.equal(await page.locator('.account-field textarea').inputValue(), 'Designing quiet software.');
      assert.equal(await page.locator('.account-privacy-grid .account-check').count(), 4);
      assert.equal(await page.locator('.account-link').count(), 5, 'password, audit, notifications, language + history transfer');
      assert.ok(await page.locator('.account-signout').isVisible());
      await page.screenshot({ path: path.join(SHOTS, 'pc-1440-account.png') });

      await page.locator('.account-field input').fill('Alex Rivera');
      assert.equal(await page.locator('.account-card button[type=submit]').isEnabled(), true);
      await page.locator('.account-card button[type=submit]').click();
      await page.waitForTimeout(350);
      assert.ok((await page.evaluate(() => window.__mockCalls)).includes('profile_update'));
      pass('PC Account: opens from the footer account row; statuses live only in the left rail; profile form works', 'DND set from rail; account window contains no status controls');

      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
      assert.equal(await page.locator('.oc-dialog--account').count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('footer-user')), true, 'focus returns to the account row');
      pass('PC Account: Escape closes and returns focus to the opener', '');
      await context.close();
    }
    {
      const { context, page } = await openApp(browser, { width: 1440, height: 900 });
      await page.locator('.footer-user').click();
      await page.waitForSelector('.oc-dialog--account');
      await page.waitForTimeout(250);
      await page.locator('.account-link', { hasText: 'Notification settings' }).click();
      await page.waitForTimeout(350);
      assert.equal(await page.locator('.oc-dialog--account').count(), 0);
      assert.ok(await page.locator('.notifications-view').isVisible());
      pass('Account → Notification settings opens the new Notifications screen', 'account window closes, navigation moves to the view');
      await context.close();
    }

    // ------------------------------------------------------------ Peer profile viewer
    {
      const { context, page } = await openApp(browser, { width: 1440, height: 900 });
      const profileTrigger = page.locator('.stage-profile-trigger');
      assert.ok(await profileTrigger.isVisible());
      await profileTrigger.click();
      await page.waitForSelector('.oc-dialog--peer');
      await page.waitForTimeout(400);
      const dialog = page.locator('.oc-dialog--peer');
      assert.ok(await dialog.isVisible());
      assert.equal(await dialog.locator('.peer-profile-hero h3').innerText(), 'Sam');
      assert.match(await dialog.locator('.peer-profile-title p').innerText(), /sam/);
      assert.equal(await dialog.locator('.peer-profile-hero .peer-profile-status').innerText(), 'Do not disturb');
      assert.ok((await dialog.locator('.peer-profile-status--dnd').count()) >= 1);
      assert.match(await dialog.locator('.peer-about-card p').innerText(), /Building calm tools/);
      assert.equal(await dialog.locator('.peer-facts > div').count(), 2);
      const coverHeight = await dialog.locator('.peer-cover').evaluate((el) => el.getBoundingClientRect().height);
      assert.ok(coverHeight >= 120, `profile cover is a real hero (${coverHeight}px)`);
      assert.equal(await dialog.locator('.profile-banner').count(), 0, 'old tiny profile layout removed');
      await page.screenshot({ path: path.join(SHOTS, 'pc-1440-peer-profile.png') });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
      assert.equal(await page.locator('.oc-dialog--peer').count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('stage-profile-trigger')), true, 'focus returns to the profile trigger');
      pass('PC Peer profile: hero cover, large avatar, localized DND badge, about card and facts', `cover ${Math.round(coverHeight)}px; Escape closes and restores focus`);
      await context.close();
    }
    {
      const { context, page } = await openApp(browser, { width: 390, height: 844, touch: true, mobile: true, android: true });
      await page.locator('.conversation-card').tap();
      await page.waitForTimeout(450);
      await page.locator('.stage-profile-trigger').tap();
      await page.waitForSelector('.oc-dialog--peer');
      await page.waitForTimeout(350);
      const dialog = page.locator('.oc-dialog--peer');
      assert.ok(await dialog.isVisible());
      const box = await dialog.boundingBox();
      assert.ok(box.width <= 382 && box.x >= 0, 'peer profile fits the phone');
      assert.equal(await dialog.locator('.peer-profile-hero h3').innerText(), 'Sam');
      await page.screenshot({ path: path.join(SHOTS, 'android-390-peer-profile.png') });
      pass('Android Peer profile: redesigned window fits 390px and keeps the same content', `${Math.round(box.width)}px wide`);
      await context.close();
    }

    // ------------------------------------------------------------ Android: Friends / Notifications / Account
    {
      const { context, page } = await openApp(browser, { width: 390, height: 844, touch: true, mobile: true, android: true });
      await page.locator('.android-appbar-button').first().tap();
      await page.waitForTimeout(320);
      await page.locator('#oc-primary-rail').getByRole('button', { name: 'Friends', exact: true }).tap();
      await page.waitForSelector('.friends-view');
      await page.waitForTimeout(600);
      assert.equal(await page.locator('.oc-workspace').getAttribute('data-android-screen'), 'friends');
      assert.ok(await page.locator('.friends-view').isVisible());
      assert.equal(await page.locator('.android-appbar').count(), 0, 'Friends owns the full screen, no chat list app bar');
      assert.equal(await page.locator('.friends-tab').count(), 4);
      assert.equal(await page.locator('.friends-panel .friend-card').count(), 6);
      const friendScroll = await page.locator('.friends-panel').evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }));
      assert.ok(friendScroll.scrollHeight > friendScroll.clientHeight, 'Friends list scrolls internally');
      await page.screenshot({ path: path.join(SHOTS, 'android-390-friends.png') });
      await page.locator('.friends-view .feature-close').tap();
      await page.waitForTimeout(350);
      assert.equal(await page.locator('.oc-workspace').getAttribute('data-android-screen'), 'list');
      assert.ok(await page.locator('.conversation-card').isVisible());
      pass('Android Friends: own full-screen screen with tabs, actions, internal scroll; back returns to chats', `content ${friendScroll.scrollHeight}px / viewport ${friendScroll.clientHeight}px`);

      await seedNotifications(page);
      await page.locator('.android-appbar-bell').tap();
      await page.waitForSelector('.notifications-view');
      assert.equal(await page.locator('.oc-workspace').getAttribute('data-android-screen'), 'notifications');
      assert.ok(await page.locator('.notifications-view').isVisible());
      assert.equal(await page.locator('.notif-item').count(), 4, 'three incoming messages and the existing friend request');
      const layoutColumns = await page.locator('.notifications-layout').evaluate((el) => getComputedStyle(el).gridTemplateColumns);
      assert.ok(layoutColumns.split(' ').length === 1, `Android notifications stack in one column (${layoutColumns})`);
      await page.screenshot({ path: path.join(SHOTS, 'android-390-notifications.png') });
      await page.locator('.notifications-view .notif-mark-read').tap();
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.notif-item--unread').count(), 0);
      await page.locator('.notifications-view .feature-close').tap();
      await page.waitForTimeout(350);
      assert.ok(await page.locator('.conversation-card').isVisible());
      pass('Android Notifications: full-screen single-column feed and controls; mark-all-read works; back returns to chats', '');

      await page.locator('.android-appbar-button').first().tap();
      await page.waitForTimeout(320);
      assert.equal(await page.locator('#oc-primary-rail .rail-status').count(), 3, 'presence controls live in the Android drawer (same left rail)');
      const drawerStatusVisuals = await page.locator('#oc-primary-rail .rail-status').evaluateAll((buttons) => buttons.map((button) => {
        const icon = button.querySelector(':scope > .oc-status');
        if (!icon) return null;
        const rect = icon.getBoundingClientRect();
        return { display: getComputedStyle(icon).display, width: rect.width, height: rect.height };
      }));
      assert.ok(drawerStatusVisuals.every((item) => item && item.display !== 'none' && item.width > 0 && item.height > 0), JSON.stringify(drawerStatusVisuals));
      await page.locator('#oc-primary-rail .rail-status[aria-label="Invisible"]').tap();
      await page.waitForFunction(() => localStorage.getItem('opencord-presence') === 'offline', null, { timeout: 2000 });
      assert.equal(await page.evaluate(() => localStorage.getItem('opencord-presence')), 'offline');
      await page.locator('#oc-primary-rail').waitFor({ state: 'hidden', timeout: 2000 });
      assert.equal(await page.locator('#oc-primary-rail').isVisible(), false, 'drawer closes after choosing a status');
      await page.locator('.android-appbar-button').first().tap();
      await page.waitForTimeout(320);
      await page.locator('#oc-primary-rail .rail-profile').tap();
      await page.waitForSelector('.oc-dialog--account');
      await page.waitForTimeout(350);
      assert.ok(await page.locator('.oc-dialog--account').isVisible());
      assert.equal(await page.locator('.oc-dialog--account .account-rail').count(), 0, 'no status controls inside the account window');
      assert.equal(await page.locator('.oc-dialog--account .rail-status').count(), 0);
      assert.ok(await page.locator('.account-hero .oc-avatar--xl').isVisible());
      const dialogBox = await page.locator('.oc-dialog--account').boundingBox();
      assert.ok(dialogBox.width <= 390 && dialogBox.x >= 0, 'account window fits the phone');
      await page.screenshot({ path: path.join(SHOTS, 'android-390-account.png') });
      await page.locator('.oc-dialog__close').tap();
      await page.waitForTimeout(300);
      assert.equal(await page.locator('.oc-dialog--account').count(), 0);
      assert.ok(await page.locator('.conversation-card').isVisible());
      pass('Android Account: opens from the drawer profile, no status controls inside; statuses stay in the drawer; fits 390px', '');
      await context.close();
    }

    // ------------------------------------------------------------ Reduced motion
    {
      const { context, page } = await openApp(browser, { width: 1440, height: 900, reduced: true });
      await page.getByRole('button', { name: 'Friends', exact: true }).click();
      await page.waitForSelector('.friends-view');
      const animations = await page.evaluate(() => ({
        view: getComputedStyle(document.querySelector('.friends-view')).animationName,
        panel: getComputedStyle(document.querySelector('.friends-panel')).animationName,
      }));
      assert.equal(animations.view, 'none');
      assert.equal(animations.panel, 'none');
      await page.locator('.feature-close').click();
      await page.locator('.footer-user').click();
      await page.waitForSelector('.oc-dialog--account');
      const dialogAnimation = await page.locator('.oc-dialog--account').evaluate((el) => getComputedStyle(el).animationName);
      assert.equal(dialogAnimation, 'none');
      pass('Reduced motion: feature views, panel reveal and account dialog have no animations', `view=${animations.view}, panel=${animations.panel}`);
      await context.close();
    }
  } finally {
    await browser.close();
  }

  assert.deepEqual(pageErrors, [], `browser console/page errors: ${pageErrors.join(' | ')}`);
  pass('browser console stayed clean', 'no page errors or console errors');
  fs.writeFileSync(path.join(SHOTS, 'last-run.json'), JSON.stringify({ url: URL, when: new Date().toISOString(), results }, null, 2));
  console.log(`\n${results.length} checks passed. Screenshots: ${SHOTS}`);
}

run().catch((error) => {
  console.error('\nFAILED:', error.message);
  console.error(error.stack);
  process.exitCode = 1;
});
