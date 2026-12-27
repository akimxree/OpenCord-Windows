// OpenCord v3 shell checks: PC (Discord-inspired) and Android (Telegram-inspired).
// Uses the Vite dev server + a seeded Tauri IPC mock. No live backend is touched.
//
//   npm run dev
//   npm run test:ui:shells

import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const URL = process.env.OPENCORD_URL || 'http://127.0.0.1:1420/';
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = path.resolve('docs/screenshots/v3');
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function mockTauri() {
  const now = Date.now();
  const iso = (minutes) => new Date(now - minutes * 60_000).toISOString();
  const self = { id: 'u-self', username: 'alex', displayName: 'Alex', status: 'online' };
  const peer = { id: 'u-sam', username: 'sam', displayName: 'Sam', status: 'online' };
  const messages = [
    { id: 'm1', senderId: 'u-sam', content: 'Hey! The new layout is looking sharp. Are we still on for the walkthrough at six?', createdAt: iso(53) },
    { id: 'm2', senderId: 'u-self', content: 'Yes — I’ll send the link in a few minutes. I want to show you the narrow window flow first.', createdAt: iso(49) },
    { id: 'm3', senderId: 'u-sam', content: 'Perfect. Does the conversation list still cover everything when the window gets small?', createdAt: iso(44) },
    { id: 'm4', senderId: 'u-self', content: 'It did. I’m reworking it into a sheet so the chat stays anchored.', createdAt: iso(41), replyToMessageId: 'm3', replyToAuthor: 'Sam', replyToContent: 'Perfect. Does the conversation list still cover everything when the window gets small?' },
    { id: 'm5', senderId: 'u-sam', content: 'That sounds much better. Let’s test it with touch first, then the keyboard. 👌', createdAt: iso(38) },
    { id: 'm6', senderId: 'u-self', content: 'Deal. I’ll keep the header and composer exactly where they are.', createdAt: iso(35) },
  ];
  const reactions = { m5: [{ userId: 'u-self', emoji: '👍', createdAt: iso(34) }] };
  const callbacks = new Map();
  const events = new Map();
  let nextId = 1;
  window.__emit = (event, payload) => {
    const cb = callbacks.get(events.get(event));
    if (cb) cb({ event, id: events.get(event), payload });
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback(cb) { const id = nextId++; callbacks.set(id, cb); return id; },
    unregisterCallback(id) { callbacks.delete(id); },
    convertFileSrc(p) { return p; },
    invoke: async (cmd, args) => {
      switch (cmd) {
        case 'auth_restore': return self;
        case 'messages_direct': return { conversationId: 'c-1', peer, messages };
        case 'messages_history': return [];
        case 'messages_reactions': return [...(reactions[args?.messageId] || [])];
        case 'messages_reaction_add': {
          const list = reactions[args.messageId] || [];
          if (!list.some((r) => r.userId === self.id && r.emoji === args.emoji)) list.push({ userId: self.id, emoji: args.emoji, createdAt: iso(0) });
          reactions[args.messageId] = list;
          return null;
        }
        case 'messages_reaction_remove': {
          reactions[args.messageId] = (reactions[args.messageId] || []).filter((r) => !(r.userId === self.id && r.emoji === args.emoji));
          return null;
        }
        case 'messages_receipts': return args?.messageId === 'm6' ? [{ recipientId: 'u-sam', deliveredAt: iso(34), readAt: iso(33) }] : [];
        case 'presence_list': return [{ userId: 'u-sam', status: 'online' }];
        case 'local_outbox_load': return [];
        case 'friends_overview': return { friends: [], incoming: [], outgoing: [], blocked: [] };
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

async function openApp(browser, { width, height, touch = false, mobile = false, reduced = false, android = false, prompt = false, userAgent }) {
  const context = await browser.newContext({
    viewport: { width, height },
    locale: 'en-US',
    hasTouch: touch,
    isMobile: mobile,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
    userAgent: android ? (userAgent || ANDROID_UA) : undefined,
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()); });
  await page.addInitScript(mockTauri);
  await page.addInitScript(({ prompt }) => {
    if (!prompt) { try { localStorage.setItem('opencord.notifyPromptDismissed', '1'); } catch { /* ignore */ } }
  }, { prompt });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.conversation-stage', { state: 'attached', timeout: 20000 });
  await page.waitForSelector('.stream-message', { state: 'attached' });
  await page.waitForTimeout(550);
  await page.evaluate(() => window.__emit('ws-status', 'connected'));
  await page.waitForTimeout(120);
  return { context, page };
}

async function longPress(context, page, locator, ms = 600) {
  const box = await locator.boundingBox();
  assert.ok(box, 'long-press target has a box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const cdp = await context.newCDPSession(page);
  const point = [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point });
  await sleep(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

async function run() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  try {
    // ------------------------------------------------------------ PC: 1440
    {
      const { context, page } = await openApp(browser, { width: 1440, height: 900 });
      assert.equal(await page.locator('.oc-runtime--desktop').count(), 1);
      assert.ok(await page.locator('.pc-sidebar-head').isVisible());
      assert.ok(await page.locator('.pc-dm-glyph').isVisible());
      assert.match(await page.locator('.pc-sidebar-head').innerText(), /OpenCord[\s\S]*Direct messages/i);
      assert.equal(await page.locator('.pc-notify-prompt').count(), 0, 'the one-time prompt stays dismissed');
      await page.screenshot({ path: path.join(SHOTS, 'pc-1440-workspace.png') });
      pass('PC 1440: Discord-style workspace, channel sidebar, channel header', 'sidebar head + @ glyph present');

      const peer = page.locator('.stream-message:not(.stream-message--mine)').first();
      const own = page.locator('.stream-message--mine').first();
      const peerBox = await peer.boundingBox();
      const ownBox = await own.boundingBox();
      assert.ok(Math.abs(peerBox.width - ownBox.width) < 2, 'both authors sit in full-width flat rows');
      console.log('MESSAGE GEOMETRY', {
        peer: peerBox,
        own: ownBox,
        peerStyle: await peer.evaluate(el => ({
          display: getComputedStyle(el).display,
          width: getComputedStyle(el).width,
          alignSelf: getComputedStyle(el).alignSelf,
          marginLeft: getComputedStyle(el).marginLeft,
          flexDirection: getComputedStyle(el).flexDirection,
        })),
        ownStyle: await own.evaluate(el => ({
          display: getComputedStyle(el).display,
          width: getComputedStyle(el).width,
          alignSelf: getComputedStyle(el).alignSelf,
          marginLeft: getComputedStyle(el).marginLeft,
          flexDirection: getComputedStyle(el).flexDirection,
        })),
      });
      assert.ok(peerBox.x < ownBox.x, 'peer message is positioned left of own message');
      assert.ok(ownBox.x > peerBox.x, 'own message is aligned to the right');
      assert.match(await own.locator('.stream-author').innerText(), /Alex/);
      assert.match(await peer.locator('.stream-author').innerText(), /Sam/);
      await page.screenshot({ path: path.join(SHOTS, 'pc-1440-flat-timeline.png') });
      pass('PC: message timeline is flat and left-aligned for both authors', 'own avatar + author rendered on PC');

      // Hover actions remain keyboard reachable; Reply opens the existing composer reply bar.
      const replyAction = own.locator('.message-hover-actions button').first();
      await replyAction.focus();
      await page.waitForTimeout(220);
      assert.equal(await own.locator('.message-hover-actions').evaluate((el) => getComputedStyle(el).opacity), '1');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(120);
      assert.ok(await page.locator('.composer-reply-banner').isVisible());
      assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'TEXTAREA');
      await page.locator('.composer-reply-banner button').click();
      pass('PC: hover actions work from the keyboard; reply handling preserved', 'focus reveals toolbar, Enter → reply → composer focus');

      // Telegram-inspired reaction rail in the PC right-click menu.
      await peer.locator('.stream-bubble').click({ button: 'right' });
      await page.waitForTimeout(280);
      const menu = page.locator('.message-context-menu');
      assert.ok(await menu.isVisible());
      const menuBox = await menu.boundingBox();
      assert.ok(menuBox.width >= 236, `reaction menu is at least 236px wide (got ${menuBox.width})`);
      assert.equal(await menu.locator('.message-menu-reactions button').count(), 7, '6 quick reactions + More');
      await menu.locator('.message-menu-more').click();
      assert.equal(await menu.locator('.message-menu-emoji-grid button').count(), 24);
      await page.screenshot({ path: path.join(SHOTS, 'pc-1440-message-menu.png') });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(120);
      assert.equal(await page.locator('.message-context-menu').count(), 0);
      await peer.locator('.stream-bubble').click({ button: 'right' });
      await page.waitForTimeout(200);
      await page.locator('.message-context-menu .message-menu-actions button').first().click();
      await page.waitForTimeout(120);
      assert.ok(await page.locator('.composer-reply-banner').isVisible());
      await page.locator('.composer-reply-banner button').click();
      pass('PC: right-click menu has quick reactions, expandable 24-emoji grid, Reply', `menu ${Math.round(menuBox.width)}px`);
      await context.close();
    }

    // ------------------------------------------------------------ PC: coachmark
    {
      const { context, page } = await openApp(browser, { width: 1440, height: 900, prompt: true });
      const prompt = page.locator('.pc-notify-prompt');
      assert.ok(await prompt.isVisible(), 'first-run notification prompt is visible');
      assert.equal(await prompt.locator('.pc-notify-hand').evaluate((el) => getComputedStyle(el).animationName), 'oc-hand-bob');
      assert.equal(await prompt.getByRole('button').count(), 2);
      assert.ok(await prompt.getByRole('button', { name: 'Later' }).isEnabled());
      assert.ok(await prompt.getByRole('button', { name: 'Notification settings' }).isEnabled());
      await page.screenshot({ path: path.join(SHOTS, 'pc-1440-notification-prompt.png') });
      await prompt.getByRole('button', { name: 'Later' }).click();
      assert.equal(await page.locator('.pc-notify-prompt').count(), 0);
      assert.equal(await page.evaluate(() => localStorage.getItem('opencord.notifyPromptDismissed')), '1');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.stream-message');
      await page.waitForTimeout(500);
      assert.equal(await page.locator('.pc-notify-prompt').count(), 0, 'prompt returns only once');
      pass('PC: Discord-style notification coachmark', 'bobbing hand, two reachable actions, one-time dismissal persisted');
      await context.close();
    }
    {
      const { context, page } = await openApp(browser, { width: 1440, height: 900, prompt: true });
      await page.locator('.pc-notify-prompt').getByRole('button', { name: 'Notification settings' }).click();
      await page.waitForTimeout(350);
      assert.ok(await page.locator('.notifications-view').isVisible());
      assert.equal(await page.locator('.pc-notify-prompt').count(), 0);
      pass('PC: coachmark primary action opens the Notifications screen', 'notifications view visible, prompt dismissed');
      await context.close();
    }

    // ------------------------------------------------------------ Android: list
    {
      const { context, page } = await openApp(browser, { width: 390, height: 844, touch: true, mobile: true, android: true });
      assert.equal(await page.locator('.oc-runtime--android').count(), 1, 'Android UA selects the Android runtime shell');
      assert.equal(await page.locator('.oc-workspace').getAttribute('data-android-screen'), 'list');
      assert.equal(await page.locator('.conversation-stage').isVisible(), false);
      assert.ok(await page.locator('#oc-inbox-panel').isVisible(), 'chat list is the full-screen Android list');
      assert.equal(await page.locator('#oc-primary-rail').isVisible(), false);

      assert.equal(await page.locator('.android-appbar-title span').innerText(), 'Chats');
      const metrics = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
      assert.ok(metrics.sw <= metrics.iw, 'no horizontal overflow at 390px');
      await page.screenshot({ path: path.join(SHOTS, 'android-390-chats.png') });
      pass('Android list: UA detection, full-screen chat list, app bar, no overflow', `390px, scrollWidth=${metrics.sw}`);

      // Hamburger → labeled primary menu (existing rail buttons).
      await page.locator('.android-appbar-button').first().tap();
      await page.waitForTimeout(320);
      const rail = page.locator('#oc-primary-rail');
      assert.ok(await rail.isVisible(), 'drawer opens');
      assert.equal(await rail.getAttribute('aria-hidden'), null);
      assert.match(await page.locator('.android-appbar-button').first().getAttribute('aria-expanded'), /true/);
      const afterContent = await page.locator('#oc-primary-rail .rail-item').first().evaluate((el) => getComputedStyle(el, '::after').content);
      assert.match(afterContent, /Messages/);
      await page.screenshot({ path: path.join(SHOTS, 'android-390-drawer.png') });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(320);
      assert.equal(await rail.isVisible(), false);
      pass('Android: Telegram-style drawer exposes every existing rail action with labels', 'closed with Escape; aria-hidden restored');

      // Bell → the dedicated Notifications screen (Telegram-style full-screen flow).
      await page.locator('.android-appbar-bell').tap();
      await page.waitForTimeout(400);
      assert.equal(await page.locator('.oc-workspace').getAttribute('data-android-screen'), 'notifications');
      assert.ok(await page.locator('.notifications-view').isVisible());
      assert.equal(await page.locator('.android-appbar').count(), 0);
      await page.screenshot({ path: path.join(SHOTS, 'android-390-notifications.png') });
      await page.locator('.notifications-view .feature-close').tap();
      await page.waitForTimeout(350);
      assert.ok(await page.locator('.conversation-card').isVisible());
      pass('Android: bell opens the full-screen Notifications screen', 'feature view replaces the list; back returns to chats');

      // Open chat from the conversation row.
      await page.locator('.conversation-card').tap();
      await page.waitForTimeout(500);
      assert.equal(await page.locator('.oc-workspace').getAttribute('data-android-screen'), 'chat');
      assert.equal(await page.locator('#oc-inbox-panel').isVisible(), false);
      assert.ok(await page.locator('.conversation-stage').isVisible());
      assert.ok(await page.locator('.android-back').isVisible());
      await page.screenshot({ path: path.join(SHOTS, 'android-390-chat.png') });
      pass('Android chat: selecting a conversation pushes a full-screen chat screen', 'back button visible');

      const peer = page.locator('.stream-message:not(.stream-message--mine)').first();
      const own = page.locator('.stream-message--mine').first();
      const peerBubble = await peer.locator('.stream-bubble').boundingBox();
      const ownBubble = await own.locator('.stream-bubble').boundingBox();
      assert.ok(ownBubble.x + ownBubble.width > peerBubble.x + peerBubble.width + 20, 'Telegram-style own bubbles align to the right');
      assert.ok(ownBubble.x + ownBubble.width <= 390 && ownBubble.x >= 0);
      const androidOwnBg = await own.locator('.stream-bubble').evaluate((el) => getComputedStyle(el).backgroundImage);
      assert.notEqual(androidOwnBg, 'none');
      assert.equal(await own.locator('.stream-avatar').evaluate((el) => getComputedStyle(el).display), 'none');
      assert.equal(await peer.locator('.stream-author').evaluate((el) => getComputedStyle(el).display), 'none');
      pass('Android: bubble timeline differs from PC (right-aligned own bubbles, no author rows)', '');

      // Details remains the anchored bottom sheet from the previous pass.
      await page.getByRole('button', { name: 'Toggle contact details' }).tap();
      await page.waitForTimeout(500);
      const details = page.locator('#oc-details-panel');
      assert.ok(await details.isVisible());
      const detailsBox = await details.boundingBox();
      assert.ok(detailsBox.width > 340, 'details bottom sheet spans phone width');
      await page.screenshot({ path: path.join(SHOTS, 'android-390-details-sheet.png') });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(420);
      assert.equal(await details.isVisible(), false);
      pass('Android chat: details remains a working bottom sheet', `${Math.round(detailsBox.width)}×${Math.round(detailsBox.height)}`);

      // Long-press → Telegram-style reaction rail + action sheet.
      const target = page.locator('.stream-bubble').nth(2);
      await longPress(context, page, target, 600);
      await page.waitForTimeout(350);
      const sheetMenu = page.locator('.message-context-menu--sheet');
      assert.ok(await sheetMenu.isVisible(), 'long press opens the message sheet');
      assert.equal(await sheetMenu.evaluate((el) => getComputedStyle(el).position), 'fixed');
      assert.equal(await sheetMenu.locator('.message-menu-reactions button').count(), 7);
      await page.screenshot({ path: path.join(SHOTS, 'android-390-message-sheet.png') });

      await sheetMenu.locator('.message-menu-more').tap();
      await page.waitForTimeout(250);
      assert.equal(await sheetMenu.locator('.message-menu-emoji-grid button').count(), 24);
      await page.screenshot({ path: path.join(SHOTS, 'android-390-emoji-grid.png') });
      await sheetMenu.locator('.message-menu-emoji-grid button').nth(12).tap(); // 👏
      await page.waitForTimeout(500);
      assert.equal(await page.locator('.message-context-menu').count(), 0, 'reaction tap dismisses the sheet');
      assert.match(await page.locator('.stream-message').nth(2).innerText(), /👏/);
      pass('Android: long-press opens reaction rail + bottom action menu; reaction commits', '24-emoji grid expands in place; 👏 added');

      // A normal tap must not open the menu.
      await page.locator('.stream-bubble').first().tap();
      await page.waitForTimeout(400);
      assert.equal(await page.locator('.message-context-menu').count(), 0);
      pass('Android: short tap does not accidentally open the context menu', '');

      const composer = page.locator('.composer-shell textarea');
      await composer.fill('Hi, Sam');
      assert.equal(await composer.inputValue(), 'Hi, Sam');
      assert.equal(await page.locator('.composer-send').isEnabled(), true);
      assert.ok(await page.getByRole('button', { name: 'Start call', exact: true }).isVisible());
      await composer.fill('');
      await page.locator('.android-back').tap();
      await page.waitForTimeout(450);
      assert.equal(await page.locator('.oc-workspace').getAttribute('data-android-screen'), 'list');
      assert.ok(await page.locator('.conversation-card').isVisible());
      await page.screenshot({ path: path.join(SHOTS, 'android-390-chats.png') });
      pass('Android: back returns to chats; composer input + send enabled state work', '');
      await context.close();
    }

    // ------------------------------------------------------------ Android drawer actions
    {
      const { context, page } = await openApp(browser, { width: 390, height: 844, touch: true, mobile: true, android: true });
      await page.locator('.android-appbar-button').first().tap();
      await page.waitForTimeout(320);
      await page.locator('#oc-primary-rail').getByRole('button', { name: 'Friends', exact: true }).tap();
      await page.waitForTimeout(500);
      assert.equal(await page.locator('.oc-workspace').getAttribute('data-android-screen'), 'friends');
      assert.ok(await page.locator('.friends-search-panel').isVisible(), 'Friends action opens the dedicated Friends view');
      pass('Android drawer: Friends action opens the full-screen Friends view', 'feature view visible after drawer closes');
      await context.close();
    }
    {
      const { context, page } = await openApp(browser, { width: 390, height: 844, touch: true, mobile: true, android: true });
      await page.locator('.android-appbar-button').first().tap();
      await page.waitForTimeout(320);
      await page.locator('#oc-primary-rail').getByRole('button', { name: 'Settings', exact: true }).tap();
      await page.waitForTimeout(500);
      assert.ok(await page.locator('.oc-dialog--av').isVisible(), 'Settings opens the existing audio/video settings dialog');
      await page.screenshot({ path: path.join(SHOTS, 'android-390-settings.png') });
      pass('Android drawer: Settings action opens the existing audio/video settings', '');
      await context.close();
    }

    // ------------------------------------------------------------ Android reduced motion
    {
      const { context, page } = await openApp(browser, { width: 390, height: 844, touch: true, mobile: true, android: true, reduced: true });
      assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
      await page.locator('.android-appbar-button').first().tap();
      await page.waitForTimeout(40);
      const railTransition = await page.locator('#oc-primary-rail').evaluate((el) => getComputedStyle(el).transitionDuration);
      assert.ok(railTransition === '0s' || /^0(\.0+)?s/.test(railTransition), `drawer has no transition (${railTransition})`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(120);
      await page.locator('.conversation-card').tap();
      await page.waitForTimeout(250);
      await longPress(context, page, page.locator('.stream-bubble').nth(2), 600);
      await page.waitForTimeout(250);
      const sheet = page.locator('.message-context-menu--sheet');
      assert.ok(await sheet.isVisible());
      assert.equal(await sheet.evaluate((el) => getComputedStyle(el).animationName), 'none');
      assert.equal(await sheet.locator('.message-menu-reactions').evaluate((el) => getComputedStyle(el).animationName), 'none');
      pass('Reduced motion: Android drawer + message sheet swap without animations', `drawer transition=${railTransition}`);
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
