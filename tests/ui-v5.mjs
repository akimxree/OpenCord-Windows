// OpenCord v5 checks — batched message actions, friends-only DM entry points,
// client-side role badges and the no-conversation empty state.
// Run against the Vite dev server (npm run dev) with the seeded Tauri IPC mock.
//
//   node tests/ui-v5.mjs

import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const URL = process.env.OPENCORD_URL || 'http://127.0.0.1:1420/';
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = path.resolve('docs/screenshots/v5');

function mockTauri() {
  const now = Date.now();
  const iso = (min) => new Date(now - min * 60_000).toISOString();
  const params = new URLSearchParams(location.search);
  const selfName = params.get('self') || 'alex';
  const peerName = params.get('peer') || 'sam';
  const noFriend = params.get('nofriend') === '1';
  const self = { id: 'u-self', username: selfName, displayName: 'Alex', status: 'online', bio: '', showBio: true, showAvatar: true, showBanner: true, showLastSeen: true };
  const peer = { id: 'u-sam', username: peerName, displayName: 'Sam', status: 'online' };
  const messages = Array.from({ length: 50 }, (_, index) => ({
    id: 'm' + (index + 1),
    senderId: index % 2 === 0 ? 'u-sam' : 'u-self',
    content: 'Message ' + (index + 1),
    createdAt: iso(60 - index),
    reactions: index === 0 ? [{ userId: 'u-self', emoji: '👍', createdAt: iso(50) }] : [],
    receipts: index % 2 === 1 ? [{ recipientId: 'u-sam', deliveredAt: iso(49), readAt: iso(48) }] : [],
  }));
  const overview = {
    friends: [{ id: 'u-sam', username: peerName, displayName: 'Sam', status: 'online' }, { id: 'u-mira', username: 'mira', displayName: 'Mira Chen', status: 'online' }],
    incoming: [], outgoing: [], blocked: [],
  };
  window.__mockCalls = [];
  window.__mockArgs = [];
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  const callbacks = new Map();
  const events = new Map();
  let nextId = 1;
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback(cb) { const id = nextId++; callbacks.set(id, cb); return id; },
    unregisterCallback(id) { callbacks.delete(id); },
    convertFileSrc(p) { return p; },
    invoke: async (cmd, args) => {
      window.__mockCalls.push(cmd);
      window.__mockArgs.push({ cmd, args: args ? JSON.parse(JSON.stringify(args)) : null });
      switch (cmd) {
        case 'auth_restore': return self;
        case 'messages_direct': {
          if (noFriend) throw 'Сервер отклонил запрос. Проверьте данные и повторите.';
          const target = args && args.userId;
          const conversationPeer = target === 'u-mira' ? { id: 'u-mira', username: 'mira', displayName: 'Mira Chen', status: 'online' } : peer;
          return { conversationId: target ? 'c-' + target : 'c-1', peer: conversationPeer, messages };
        }
        case 'messages_history': return messages;
        case 'presence_list': return [{ userId: 'u-sam', status: 'online' }];
        case 'local_outbox_load': return [];
        case 'friends_overview': return overview;
        case 'friends_search': return [];
        case 'profile_get': return { id: 'u-sam', username: peerName, displayName: 'Sam', status: 'online', bio: '' };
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
  console.log('PASS  ' + name + (detail ? ' — ' + detail : ''));
}

async function openRaw(browser, query) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'en-US' });
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()); });
  await page.addInitScript(mockTauri);
  await page.addInitScript(() => { try { localStorage.setItem('opencord.notifyPromptDismissed', '1'); } catch { /* ignore */ } });
  await page.goto(URL + (query || ''), { waitUntil: 'domcontentloaded' });
  return { context, page };
}

async function run() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  try {
    // 1. 50-message conversation opens with batched actions and zero per-message calls.
    {
      const { context, page } = await openRaw(browser);
      await page.waitForSelector('.stream-message', { state: 'attached', timeout: 20000 });
      await page.waitForTimeout(800);
      const calls = await page.evaluate(() => window.__mockCalls);
      const count = (name) => calls.filter((item) => item === name).length;
      assert.equal(calls.filter((item) => item === 'messages_reactions').length, 0, 'no per-message reactions requests');
      assert.equal(count('messages_receipts'), 0, 'no per-message receipt requests');
      assert.equal(count('messages_mark_delivered'), 0, 'no per-message delivered requests');
      assert.equal(count('messages_mark_read'), 0, 'no per-message read requests');
      assert.ok(count('messages_mark_delivered_batch') <= 1, 'one batch delivered call');
      assert.ok(count('messages_mark_read_batch') <= 1, 'one batch read call');
      assert.equal(await page.locator('.stream-message').count(), 50, 'all 50 messages rendered');
      // Embedded actions from the DTO are projected into the UI.
      assert.ok(await page.locator('.stream-message').first().innerText() !== '');
      const summary = {}; for (const name of calls) summary[name] = (summary[name] || 0) + 1;
      console.log('CALLS ' + JSON.stringify(summary));
      pass('50 messages: batched actions', 'calls=' + calls.length + ', delivered_batch=' + count('messages_mark_delivered_batch') + ', read_batch=' + count('messages_mark_read_batch'));
      await page.screenshot({ path: path.join(SHOTS, 'pc-1280-batched-actions.png') });
      await context.close();
    }

    // 2. Role badges: akimxree → DEV, renelwerfer → FND (client-side mapping only).
    {
      const { context, page } = await openRaw(browser, '?self=akimxree&peer=renelwerfer');
      await page.waitForSelector('.stream-message', { state: 'attached', timeout: 20000 });
      await page.waitForTimeout(500);
      const badges = await page.locator('.oc-dev-badge').allInnerTexts();
      assert.ok(badges.includes('DEV'), 'DEV badge for akimxree');
      assert.ok(badges.includes('FND'), 'FND badge for renelwerfer');
      pass('role badges (DEV/FND)');
      await context.close();
    }

    // 3. New account without friends: no direct chat, friendly empty state.
    {
      const { context, page } = await openRaw(browser, '?nofriend=1');
      await page.waitForSelector('.message-state--friend', { timeout: 20000 });
      assert.equal(await page.locator('.stream-message').count(), 0, 'no messages without a friend');
      assert.ok((await page.locator('.message-state--friend').innerText()).includes('Add a friend'));
      await page.locator('.message-state--friend button').click();
      await page.waitForSelector('.friends-view', { timeout: 10000 });
      pass('no-friend empty state opens Friends');
      await context.close();
    }

    // 4. "Message" button on an accepted friend opens a direct chat explicitly with userId.
    {
      const { context, page } = await openRaw(browser);
      await page.waitForSelector('.stream-message', { state: 'attached', timeout: 20000 });
      await page.getByRole('button', { name: 'Friends', exact: true }).click();
      await page.waitForSelector('.friends-view');
      const messageButtons = page.getByRole('button', { name: 'Message', exact: true });
      assert.ok((await messageButtons.count()) >= 1, 'friends have a Message action');
      await messageButtons.first().click();
      await page.waitForTimeout(500);
      const args = await page.evaluate(() => window.__mockArgs.filter((item) => item.cmd === 'messages_direct'));
      assert.ok(args.some((item) => item.args && item.args.userId), 'messages_direct called with explicit userId');
      await page.waitForSelector('.stream-message', { state: 'attached' });
      pass('friend → Message opens direct chat', 'userId=' + args[args.length - 1].args.userId);
      await context.close();
    }

    assert.deepEqual(pageErrors, [], 'no console/page errors: ' + pageErrors.join(' | '));
    console.log('\n' + results.length + ' checks passed.');
  } finally {
    await browser.close();
  }
}

run().catch((error) => { console.error(error); process.exit(1); });
