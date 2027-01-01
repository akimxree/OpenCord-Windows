// OpenCord anchored-sheet checks.
// Runs against the Vite dev server (npm run dev) with a small Tauri IPC mock so
// no account, server, or network connection is needed.
//
//   npm run dev
//   npm run test:ui
//
// Set CHROME_PATH if Chrome is not in its default Windows location.

import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const URL = process.env.OPENCORD_URL || 'http://127.0.0.1:1420/';
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = path.resolve(process.env.OPENCORD_SHOTS || 'docs/screenshots/sheets');

/** A read-only Tauri mock with one seeded conversation. */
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
  const conversation = { conversationId: 'c-1', peer, messages };
  const reactions = { m5: [{ userId: 'u-self', emoji: '👍', createdAt: iso(34) }] };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback() { return 1; },
    unregisterCallback() {},
    convertFileSrc(p) { return p; },
    invoke: async (cmd, args) => {
      switch (cmd) {
        case 'auth_restore': return self;
        case 'messages_direct': return conversation;
        case 'messages_reactions': return reactions[args?.messageId] || [];
        case 'messages_receipts': return args?.messageId === 'm6' ? [{ recipientId: 'u-sam', deliveredAt: iso(34), readAt: iso(33) }] : [];
        case 'presence_list': return [{ userId: 'u-sam', status: 'online' }];
        case 'local_outbox_load': return [];
        case 'check_updates': return { available: false, currentVersion: '0.2.0', latestVersion: '0.2.0', notes: '', url: '', sha256: '', pubDate: iso(0) };
        case 'profile_avatar_get': case 'profile_banner_get': case 'local_history_load': return null;
        case 'plugin:event|listen': return 1;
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

async function openApp(browser, { width, height, touch = false, mobile = false, reduced = false }) {
  const context = await browser.newContext({
    viewport: { width, height },
    locale: 'en-US',
    hasTouch: touch,
    isMobile: mobile,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()); });
  await page.addInitScript(mockTauri);
  await page.addInitScript(() => { try { localStorage.setItem('opencord.notifyPromptDismissed', '1'); } catch { /* storage unavailable */ } });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.conversation-stage', { timeout: 20000 });
  await page.waitForSelector('.stream-message');
  await page.waitForTimeout(550);
  return { context, page };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function dragWithMouse(page, locator, dx, dy, { steps = 8, stepDelay = 18, settle = 0 } = {}) {
  const box = await locator.boundingBox();
  assert.ok(box, 'drag handle has a box');
  const from = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  if (settle) await page.waitForTimeout(settle);
  for (let i = 1; i <= steps; i += 1) {
    await page.mouse.move(from[0] + (dx * i) / steps, from[1] + (dy * i) / steps);
    if (stepDelay) await page.waitForTimeout(stepDelay);
  }
  await page.mouse.up();
}

async function dragWithTouch(context, page, locator, dx, dy, { steps = 10, stepDelay = 16 } = {}) {
  const box = await locator.boundingBox();
  assert.ok(box, 'touch drag handle has a box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const cdp = await context.newCDPSession(page);
  const point = (px, py) => [{ x: px, y: py, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(x, y) });
  for (let i = 1; i <= steps; i += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(x + (dx * i) / steps, y + (dy * i) / steps) });
    await sleep(stepDelay);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

const transformX = (page, selector) => page.locator(selector).evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41);
const transformY = (page, selector) => page.locator(selector).evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42);

async function run() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  try {
    // ------------------------------------------------------------------ desktop
    {
      const { context, page } = await openApp(browser, { width: 1440, height: 900 });
      const inbox = page.locator('#oc-inbox-panel');
      const stage = page.locator('.conversation-stage');
      const details = page.locator('#oc-details-panel');
      assert.equal(await page.locator('.stage-conversations').count(), 0, 'no sheet trigger on desktop');
      assert.equal(await inbox.getAttribute('aria-hidden'), null);
      assert.ok(await inbox.isVisible());
      assert.ok(await details.isVisible());
      assert.equal(await details.getAttribute('role'), null, 'docked details is not a modal dialog');
      assert.equal(await page.locator('.oc-sheet-scrim.is-open').count(), 0);
      const inboxBox = await inbox.boundingBox();
      const stageBox = await stage.boundingBox();
      assert.ok(inboxBox.x + inboxBox.width <= stageBox.x, 'desktop inbox stays in its grid column');
      await page.screenshot({ path: path.join(SHOTS, 'after-1440-docked.png') });
      pass('1440: inbox and details remain docked', `stage x=${Math.round(stageBox.x)}, inbox right=${Math.round(inboxBox.x + inboxBox.width)}`);

      await page.getByRole('button', { name: 'Toggle contact details' }).click();
      await page.waitForTimeout(420);
      assert.equal(await details.isVisible(), false);
      await page.getByRole('button', { name: 'Toggle contact details' }).click();
      await page.waitForTimeout(420);
      assert.ok(await details.isVisible());
      pass('1440: details toggle still works', 'no scrim, no focus trap while docked');
      await context.close();
    }

    // ------------------------------------------------------------------ 860 inbox
    {
      const { context, page } = await openApp(browser, { width: 860, height: 760 });
      const trigger = page.getByRole('button', { name: 'Conversations', exact: true });
      const inbox = page.locator('#oc-inbox-panel');
      const details = page.locator('#oc-details-panel');
      assert.ok(await trigger.isVisible(), 'conversation drawer trigger is visible');
      assert.equal(await inbox.isVisible(), false, 'inbox starts closed at 860px');
      assert.equal(await inbox.getAttribute('aria-hidden'), 'true');
      assert.notEqual(await inbox.getAttribute('inert'), null, 'closed sheet is inert');
      assert.equal(await details.isVisible(), false);
      const stageBox = await page.locator('.conversation-stage').boundingBox();
      assert.ok(stageBox.width > 720, `chat uses the full reclaimed width (got ${Math.round(stageBox.width)}px)`);
      await page.screenshot({ path: path.join(SHOTS, 'after-860-chat.png') });
      pass('860: inbox starts as a closed sheet; chat takes the width', `stage ${Math.round(stageBox.width)}px`);

      // Open with the keyboard, sample the settle, then verify focus / trap / Escape.
      await trigger.focus();
      await page.keyboard.press('Enter');
      await page.waitForTimeout(45);
      const early = await transformX(page, '#oc-inbox-panel');
      await page.waitForTimeout(400);
      const settled = await transformX(page, '#oc-inbox-panel');
      assert.ok(early < -1, `sheet is in-flight early (x=${early.toFixed(1)})`);
      assert.ok(Math.abs(settled) < 0.5, `sheet settles at x=0 (got ${settled})`);
      assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
      assert.equal(await inbox.getAttribute('aria-hidden'), null);
      assert.equal(await inbox.getAttribute('inert'), null);
      assert.equal(await page.locator('.oc-sheet-scrim.is-open').count(), 1);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'oc-inbox-panel', 'focus moves into the opened sheet');
      await page.screenshot({ path: path.join(SHOTS, 'after-860-inbox-sheet.png') });
      pass('860: keyboard Enter opens the inbox', `in-flight x=${early.toFixed(0)} → settled x=${settled.toFixed(0)}`);

      let stayedInside = true;
      for (let i = 0; i < 14; i += 1) {
        await page.keyboard.press('Tab');
        stayedInside &&= await page.evaluate(() => document.getElementById('oc-inbox-panel').contains(document.activeElement));
      }
      assert.ok(stayedInside, 'Tab stays inside the inbox sheet');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(420);
      assert.equal(await inbox.isVisible(), false);
      assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
      assert.equal(await page.evaluate(() => document.activeElement?.className), 'stage-action stage-conversations', 'focus returns to the trigger');
      pass('860: focus trap + Escape + focus return', '14 Tab presses stayed in-sheet; Escape closed');

      // Scrim click closes and restores focus.
      await trigger.click();
      await page.waitForTimeout(380);
      await page.mouse.click(730, 420);
      await page.waitForTimeout(420);
      assert.equal(await inbox.isVisible(), false);
      assert.equal(await page.evaluate(() => document.activeElement?.className), 'stage-action stage-conversations');
      pass('860: scrim click closes the sheet', 'focus returns to Conversations');

      // Choosing the conversation closes the sheet too.
      await trigger.click();
      await page.waitForTimeout(380);
      await page.locator('.conversation-card').click();
      await page.waitForTimeout(420);
      assert.equal(await inbox.isVisible(), false);
      pass('860: selecting a conversation dismisses the inbox', '');

      // Drag handle: long drag commits.
      await trigger.click();
      await page.waitForTimeout(380);
      await dragWithMouse(page, page.locator('.oc-sheet-grip--inbox'), -170, 0);
      await page.waitForTimeout(420);
      assert.equal(await inbox.isVisible(), false, 'long left drag dismisses the inbox');
      assert.equal(await page.evaluate(() => document.activeElement?.className), 'stage-action stage-conversations');
      pass('860: drag-to-dismiss commits past the threshold', '170px left → closed');

      // Short, slow drag cancels and settles back to 0.
      await trigger.click();
      await page.waitForTimeout(380);
      await dragWithMouse(page, page.locator('.oc-sheet-grip--inbox'), -28, 0, { steps: 7, stepDelay: 40, settle: 260 });
      await page.waitForTimeout(380);
      assert.ok(await inbox.isVisible(), 'short drag cancels');
      const cancelled = await transformX(page, '#oc-inbox-panel');
      assert.ok(Math.abs(cancelled) < 0.5, `cancelled drag settles back (x=${cancelled})`);
      const dragVar = await inbox.evaluate((el) => el.style.getPropertyValue('--oc-drag'));
      assert.equal(dragVar, '');
      // Then close with Escape for the next test.
      await page.keyboard.press('Escape');
      await page.waitForTimeout(380);
      pass('860: short slow drag cancels and settles back', '28px → x=0, --oc-drag cleared');

      // ------------------------------------------------------------------ 860 details
      const info = page.getByRole('button', { name: 'Toggle contact details' });
      await info.click();
      await page.waitForTimeout(45);
      const earlyDetails = await transformX(page, '#oc-details-panel');
      await page.waitForTimeout(400);
      const settledDetails = await transformX(page, '#oc-details-panel');
      assert.ok(Number.isFinite(earlyDetails));
      assert.ok(await details.isVisible());
      assert.equal(await details.getAttribute('role'), 'dialog');
      assert.equal(await details.getAttribute('aria-modal'), 'true');
      assert.equal(await page.locator('.oc-sheet-scrim.is-open').count(), 1);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'oc-details-panel');
      assert.ok(Math.abs(settledDetails) < 0.5);
      await page.screenshot({ path: path.join(SHOTS, 'after-860-details-sheet.png') });
      pass('860: info trigger opens the details sheet as a modal', `settled x=${settledDetails.toFixed(0)}`);

      await page.keyboard.press('Escape');
      await page.waitForTimeout(420);
      assert.equal(await details.isVisible(), false);
      assert.equal(await info.getAttribute('aria-expanded'), 'false');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Toggle contact details');
      pass('860: Escape closes details and returns focus', '');

      await info.click();
      await page.waitForTimeout(380);
      await dragWithMouse(page, page.locator('.oc-sheet-grip--details'), 170, 0);
      await page.waitForTimeout(420);
      assert.equal(await details.isVisible(), false, 'right swipe dismisses the details sheet');
      pass('860: details drag-to-dismiss', '170px right → closed');

      await info.click();
      await page.waitForTimeout(380);
      await dragWithMouse(page, page.locator('.oc-sheet-grip--details'), 30, 0, { steps: 6, stepDelay: 40, settle: 250 });
      await page.waitForTimeout(380);
      assert.ok(await details.isVisible(), 'short details drag cancels');
      assert.ok(Math.abs(await transformX(page, '#oc-details-panel')) < 0.5);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(380);
      pass('860: short details drag cancels', '');
      await context.close();
    }

    // ------------------------------------------------------------------ resize
    {
      const { context, page } = await openApp(browser, { width: 1440, height: 900 });
      await page.setViewportSize({ width: 860, height: 760 });
      // Resize media-query state and the CSS exit transition settle separately.
      // Check immediate semantic closure, then the actual visual endpoint instead of a fixed delay.
      await page.locator('.stage-conversations').waitFor({ state: 'visible', timeout: 5000 });
      await page.waitForFunction(() => ['#oc-inbox-panel', '#oc-details-panel'].every(selector => {
        const panel = document.querySelector(selector);
        return panel?.getAttribute('aria-hidden') === 'true' && panel.inert === true;
      }), null, { timeout: 5000 });
      await Promise.all(['#oc-inbox-panel', '#oc-details-panel'].map(selector =>
        page.locator(selector).waitFor({ state: 'hidden', timeout: 5000 })));
      assert.equal(await page.locator('.stage-conversations').count(), 1, 'trigger appears after shrinking');
      assert.equal(await page.locator('#oc-inbox-panel').isVisible(), false);
      assert.equal(await page.locator('#oc-details-panel').isVisible(), false, 'details closes when it becomes an overlay');
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.locator('.stage-conversations').waitFor({ state: 'detached', timeout: 5000 });
      await page.waitForFunction(() => ['#oc-inbox-panel', '#oc-details-panel'].every(selector => {
        const panel = document.querySelector(selector);
        return panel && panel.getAttribute('aria-hidden') !== 'true' && panel.inert === false;
      }), null, { timeout: 5000 });
      await Promise.all(['#oc-inbox-panel', '#oc-details-panel'].map(selector =>
        page.locator(selector).waitFor({ state: 'visible', timeout: 5000 })));
      assert.equal(await page.locator('.stage-conversations').count(), 0);
      assert.ok(await page.locator('#oc-inbox-panel').isVisible());
      assert.ok(await page.locator('#oc-details-panel').isVisible(), 'details re-docks after widening');
      pass('resize: docked ↔ overlay switches cleanly', '1440 → 860 → 1440');
      await context.close();
    }

    // ------------------------------------------------------------------ phone touch
    {
      const { context, page } = await openApp(browser, { width: 390, height: 844, touch: true, mobile: true });
      assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true);
      const metrics = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth }));
      assert.ok(metrics.scrollWidth <= metrics.innerWidth, 'no horizontal overflow at 390px');
      await page.screenshot({ path: path.join(SHOTS, 'after-390-chat.png') });
      const trigger = page.getByRole('button', { name: 'Conversations', exact: true });
      await trigger.tap();
      await page.waitForTimeout(420);
      assert.ok(await page.locator('#oc-inbox-panel').isVisible(), 'touch tap opens the inbox');
      const closeBox = await page.locator('.oc-sheet-close').boundingBox();
      assert.ok(closeBox.width >= 44 && closeBox.height >= 44, `coarse close hit target is ≥44px (${closeBox.width}×${closeBox.height})`);
      await page.screenshot({ path: path.join(SHOTS, 'after-390-inbox-sheet.png') });
      pass('390: touch opens the inbox and controls meet the 44px target', `${closeBox.width}×${closeBox.height}`);
      await page.locator('.oc-sheet-close').tap();
      await page.waitForTimeout(420);
      assert.equal(await page.locator('#oc-inbox-panel').isVisible(), false);
      pass('390: close button dismisses the inbox on touch', '');

      const info = page.getByRole('button', { name: 'Toggle contact details' });
      await info.tap();
      await page.waitForTimeout(500);
      const box = await page.locator('#oc-details-panel').boundingBox();
      assert.ok(box.width > 340, `bottom sheet spans the phone width (${box.width})`);
      assert.ok(box.y + box.height <= 844 && box.x >= 0, 'bottom sheet stays on screen');
      assert.ok(box.y > 100, 'bottom sheet rises from the bottom, not the top');
      await page.screenshot({ path: path.join(SHOTS, 'after-390-details-sheet.png') });
      pass('390: details is a bottom sheet', `${Math.round(box.width)}×${Math.round(box.height)} at y=${Math.round(box.y)}`);

      await dragWithTouch(context, page, page.locator('.oc-sheet-grip--details'), 0, 190);
      await page.waitForTimeout(500);
      assert.equal(await page.locator('#oc-details-panel').isVisible(), false, 'touch swipe down dismisses the bottom sheet');
      pass('390: touch drag-down dismisses the details sheet', '190px → closed');
      await context.close();
    }

    // ------------------------------------------------------------------ reduced motion
    {
      const { context, page } = await openApp(browser, { width: 860, height: 760, reduced: true });
      assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
      const trigger = page.getByRole('button', { name: 'Conversations', exact: true });
      await trigger.click();
      await page.waitForTimeout(30);
      const transition = await page.locator('#oc-inbox-panel').evaluate((el) => getComputedStyle(el).transitionDuration);
      const transform = await page.locator('#oc-inbox-panel').evaluate((el) => getComputedStyle(el).transform);
      assert.ok(await page.locator('#oc-inbox-panel').isVisible(), 'state applies immediately under reduced motion');
      assert.equal(transform, 'none', 'sheet swaps without lateral travel');
      assert.ok(transition === '0s' || /^0(\.0+)?s/.test(transition), `no transition duration (got ${transition})`);
      await page.screenshot({ path: path.join(SHOTS, 'after-860-reduced-motion.png') });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(20);
      assert.equal(await page.locator('#oc-inbox-panel').isVisible(), false, 'reduced-motion close is immediate');

      const info = page.getByRole('button', { name: 'Toggle contact details' });
      await info.click();
      await page.waitForTimeout(30);
      const detailsTransform = await page.locator('#oc-details-panel').evaluate((el) => getComputedStyle(el).transform);
      assert.equal(detailsTransform, 'none', 'details also swaps without travel');
      assert.ok(await page.locator('#oc-details-panel').isVisible());
      assert.equal(await page.locator('#oc-details-panel').getAttribute('aria-modal'), 'true');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(20);
      assert.equal(await page.locator('#oc-details-panel').isVisible(), false);
      pass('reduced motion: sheets open/close instantly with no lateral travel', `transition=${transition}, transform=${transform}`);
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
