// OpenCord — E2EE sync regression checks (bug: "Не удалось расшифровать
// сообщение" replacing plaintext, and attachment keys not arriving).
// Run against the Vite dev server: node tests/ui-e2ee-sync.mjs
//
// The Rust layer decrypts server ciphertext before it reaches the UI, so this
// test drives the frontend contract directly: a placeholder revision must
// never downgrade text already on screen, a decrypted edit must replace the
// old text, and the "📎 name" metadata edit (message.updated) must refresh the
// attachment list so the file key becomes available on every device.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const PAGE_URL = process.env.OPENCORD_URL || 'http://127.0.0.1:1420/';
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PLACEHOLDER = '🔒 Не удалось расшифровать сообщение';

function mockTauri(data) {
  const callbacks = new Map();
  const events = new Map();
  let nextId = 1;
  window.__mockCalls = [];
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__emit = (event, payload) => {
    for (const listener of events.get(event) || []) {
      const callback = callbacks.get(listener.id);
      if (callback) callback({ event, id: listener.id, payload });
    }
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback(cb) { const id = nextId++; callbacks.set(id, cb); return id; },
    unregisterCallback(id) { callbacks.delete(id); },
    convertFileSrc(p) { return p; },
    invoke: async (cmd, args) => {
      if (cmd !== 'plugin:event|listen') window.__mockCalls.push({ cmd, args });
      switch (cmd) {
        case 'auth_restore': return data.self;
        case 'messages_direct': return args && args.userId ? data.directByUser[args.userId] : data.directByUser.__default;
        case 'messages_history': return data.history || [];
        case 'conversations_list': return data.conversations;
        case 'friends_overview': return { friends: data.friends, incoming: [], outgoing: [], blocked: [] };
        case 'presence_list': return [];
        case 'local_outbox_load': return [];
        case 'local_history_load': return null;
        case 'check_updates': return { available: false, currentVersion: '0.0.0-test' };
        case 'profile_avatar_get': return null;
        case 'attachments_list': return data.attachmentsByMessage?.[args.messageId] || [];
        case 'attachments_preview': return data.previews?.[args.attachmentId] || null;
        case 'messages_mark_delivered_batch': case 'messages_mark_read_batch': return null;
        case 'plugin:event|listen': {
          const id = args.handler;
          const list = events.get(args.event) || [];
          list.push({ id, event: args.event });
          events.set(args.event, list);
          return id;
        }
        case 'plugin:event|unlisten': {
          const list = (events.get(args.event) || []).filter((item) => item.id !== args.eventId);
          if (list.length) events.set(args.event, list); else events.delete(args.event);
          return null;
        }
        default: return null;
      }
    },
  };
}

let passed = 0;
const check = (name, condition, details = '') => {
  assert.ok(condition, name + ' ' + details);
  passed += 1;
  console.log('PASS ' + name);
};

const now = Date.now();
const iso = (minutesAgo) => new Date(now - minutesAgo * 60000).toISOString();
const sam = { id: 'u-sam', username: 'sam', displayName: 'Sam', status: 'online' };
const data = {
  self: { id: 'u-self', username: 'me', displayName: 'Я', status: 'online' },
  friends: [sam],
  conversations: [
    { conversationId: 'c-sam', peer: sam, lastMessage: { id: 'm-edit', senderId: 'u-sam', content: 'Старый текст', createdAt: iso(2) }, updatedAt: iso(2) },
  ],
  directByUser: {
    __default: { conversationId: 'c-sam', peer: sam, messages: [
      { id: 'm-edit', senderId: 'u-sam', content: 'Старый текст', createdAt: iso(2) },
      { id: 'm-placeholder', senderId: 'u-self', content: PLACEHOLDER, createdAt: iso(3) },
      { id: 'm-attach', senderId: 'u-sam', content: '📎 photo.png', createdAt: iso(4) },
    ] },
  },
  history: [
    { id: 'm-edit', senderId: 'u-sam', content: 'Старый текст', createdAt: iso(2) },
    { id: 'm-placeholder', senderId: 'u-self', content: 'Секретный текст', createdAt: iso(3) },
    { id: 'm-attach', senderId: 'u-sam', content: '📎 photo.png', createdAt: iso(4) },
  ],
  attachmentsByMessage: {
    'm-attach': [{ id: 'a-photo', messageId: 'm-attach', filename: 'photo.png', mimeType: 'image/png', sizeBytes: 1234 }],
  },
  previews: { 'a-photo': 'data:image/png;base64,iVBORw0KGgo=' },
};

const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
const pageErrors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()); });
  await page.addInitScript(() => { try { localStorage.setItem('opencord.locale', 'ru'); localStorage.setItem('opencord.notifyPromptDismissed', '1'); } catch { /* ignore */ } });
  await page.addInitScript(mockTauri, data);
  await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded' });
  await page.locator('.conversation-card').first().waitFor({ timeout: 20000 });
  // The websocket reconnect event is what triggers the history refresh that
  // merges the server rows (including vault-recovered plaintext) into the chat.
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__emit('ws-status', 'connected'));
  await page.waitForTimeout(600);

  const messageText = (id) => page.evaluate((messageId) => {
    const articles = Array.from(document.querySelectorAll('.stream-message'));
    const found = articles.find((node) => node.textContent?.includes(messageId));
    return found ? found.textContent : null;
  }, id);
  const streamText = () => page.locator('.message-stream').innerText();

  // 1. A placeholder stored in our own message was recovered from the vault:
  //    the history refresh must not downgrade the plaintext on screen.
  check('plaintext recovered from history is visible', (await streamText()).includes('Секретный текст'), await streamText());

  // 2. A message.updated carrying a placeholder (this revision could not be
  //    decrypted here) must keep the plaintext already displayed.
  const editBase = (content, editedAt) => ({ event: 'message.updated', conversationId: 'c-sam', message: { id: 'm-edit', senderId: 'u-sam', content, createdAt: iso(2), editedAt } });
  await page.evaluate((payload) => window.__emit('message-created', payload), { ...editBase(PLACEHOLDER, iso(1)), message: { id: 'm-edit', senderId: 'u-sam', content: PLACEHOLDER, createdAt: iso(2), editedAt: iso(1) } });
  await page.waitForTimeout(250);
  check('an undecryptable edit update does not replace visible plaintext', (await streamText()).includes('Старый текст') && !(await streamText()).includes(PLACEHOLDER), await streamText());

  // 3. A decrypted edit replaces the old text.
  await page.evaluate((payload) => window.__emit('message-created', payload), { event: 'message.updated', conversationId: 'c-sam', message: { id: 'm-edit', senderId: 'u-sam', content: 'Новый текст', createdAt: iso(2), editedAt: iso(1) } });
  await page.waitForTimeout(250);
  check('a decrypted edit replaces the old text', (await streamText()).includes('Новый текст') && !(await streamText()).includes('Старый текст'), await streamText());

  // 4. The attachment metadata edit ("📎 name" via message.updated) must make
  //    the frontend fetch the attachment list (and its key/image preview).
  const before = await page.evaluate(() => window.__mockCalls.filter((call) => call.cmd === 'attachments_list').length);
  await page.evaluate((payload) => window.__emit('message-created', payload), { event: 'message.updated', conversationId: 'c-sam', message: { id: 'm-attach', senderId: 'u-sam', content: '📎 photo.png', createdAt: iso(4), editedAt: iso(1) } });
  await page.waitForFunction(() => window.__mockCalls.some((call) => call.cmd === 'attachments_list' && call.args?.messageId === 'm-attach'), null, { timeout: 5000 });
  const after = await page.evaluate(() => window.__mockCalls.filter((call) => call.cmd === 'attachments_list').length);
  check('the attachment metadata edit refreshes the attachment list', after > before, JSON.stringify({ before, after }));

  check('no page errors', pageErrors.length === 0, JSON.stringify(pageErrors));

  console.log('E2EE sync checks passed: ' + passed);
} finally {
  await browser.close();
}
