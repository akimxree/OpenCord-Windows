// OpenCord — multi-chat inbox and live presence checks.
// Covers: the sidebar lists every direct conversation (not only the open one),
// switching between conversations, search, previews, and live presence updates
// in both the inbox and the Friends view.
// Run against the Vite dev server: node tests/ui-chats.mjs
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const PAGE_URL = process.env.OPENCORD_URL || 'http://127.0.0.1:1420/';
const CHROME_PATH = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

function mockTauri(data) {
  const callbacks = new Map();
  const events = new Map();
  let nextId = 1;
  window.__mockCalls = [];
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__emit = (event, payload) => {
    // The real server persists presence, so the next friends_overview reflects it.
    if (event === 'presence-updated' && payload) { const friend = data.friends.find((item) => item.id === payload.userId); if (friend) friend.status = payload.status; }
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
      if (cmd !== 'plugin:event|listen') window.__mockCalls.push({ cmd, args });
      switch (cmd) {
        case 'auth_restore': return data.self;
        case 'messages_direct':
          return args && args.userId ? data.directByUser[args.userId] : data.directByUser.__default;
        case 'messages_history': return [];
        case 'conversations_list': return data.conversations;
        case 'friends_overview': return { friends: data.friends, incoming: [], outgoing: [], blocked: [] };
        case 'presence_list': return [];
        case 'local_outbox_load': return [];
        case 'local_history_load': return null;
        case 'check_updates': return { available: false, currentVersion: '0.0.0-test' };
        case 'profile_avatar_get': return (data.avatars && data.avatars[args.userId]) || null;
        case 'friends_search': return data.searchResults || [];
        case 'plugin:event|listen': events.set(args.event, args.handler); return args.handler;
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
const alice = { id: 'u-alice', username: 'alice', displayName: 'Alice', status: 'online' };
const bob = { id: 'u-bob', username: 'bob', displayName: 'Bob', status: 'offline' };
const data = {
  self: { id: 'u-self', username: 'me', displayName: 'Я', status: 'online' },
  friends: [sam, alice, bob],
  conversations: [
    { conversationId: 'c-sam', peer: sam, lastMessage: { id: 'm-sam', senderId: 'u-sam', content: 'Увидимся вечером', createdAt: iso(2) }, updatedAt: iso(2) },
    { conversationId: 'c-alice', peer: alice, lastMessage: { id: 'm-alice', senderId: 'u-alice', content: 'Отправила файлы', createdAt: iso(5) }, updatedAt: iso(5) },
    { conversationId: 'c-bob', peer: bob, lastMessage: null, updatedAt: iso(60) },
  ],
  directByUser: {
    __default: { conversationId: 'c-sam', peer: sam, messages: [{ id: 'm-sam', senderId: 'u-sam', content: 'Увидимся вечером', createdAt: iso(2) }] },
    'u-alice': { conversationId: 'c-alice', peer: alice, messages: [
      { id: 'm-alice', senderId: 'u-alice', content: 'Отправила файлы', createdAt: iso(5) },
      { id: 'm-alice-2', senderId: 'u-self', content: 'Спасибо, посмотрю', createdAt: iso(4) },
    ] },
    'u-bob': { conversationId: 'c-bob', peer: bob, messages: [] },
  },
};

// Distinct tiny SVG avatars per peer (the app fetches them via profile_avatar_get).
const AVATAR = (color) => 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="' + color + '"/></svg>');
data.avatars = { 'u-sam': AVATAR('#2563eb'), 'u-alice': AVATAR('#16a34a'), 'u-bob': AVATAR('#d97706'), 'u-dave': AVATAR('#7c3aed') };
data.searchResults = [{ id: 'u-dave', username: 'dave', displayName: 'Dave', status: 'online' }];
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
  await page.waitForTimeout(300);

  const cards = page.locator('.conversation-card');

  // 1. Every direct conversation is listed, not just the open one.
  check('inbox lists all conversations', (await cards.count()) === 3, 'count=' + (await cards.count()));
  const names = (await cards.locator('.conversation-card-title strong').allInnerTexts()).join('|');
  check('each conversation has its own peer name', names.includes('Sam') && names.includes('Alice') && names.includes('Bob'), names);
  check('exactly one conversation is active', (await page.locator('.conversation-card--active').count()) === 1);
  check('the open conversation is the active one', (await page.locator('.conversation-card--active').innerText()).includes('Sam'));
  check('active card is marked for assistive tech', (await page.locator('.conversation-card[aria-current="page"]').count()) === 1);
  check('preview shows the last message of another chat', (await cards.filter({ hasText: 'Alice' }).innerText()).includes('Отправила файлы'));
  check('chat without messages shows the empty preview', (await cards.filter({ hasText: 'Bob' }).innerText()).includes('Сообщений пока нет'));
  check('list counter follows the list size', (await page.locator('.conversation-list-label').innerText()).includes('03'));
  const cardStatusShapes = await cards.evaluateAll((nodes) => nodes.map((card) => ({
    avatarBadge: card.querySelectorAll('.conversation-card-avatar .oc-avatar__status').length,
    inline: card.querySelectorAll('.conversation-card-status .oc-status').length,
  })));
  check('conversation cards render one status icon, beside the status label',
    cardStatusShapes.every((item) => item.avatarBadge === 0 && item.inline === 1), JSON.stringify(cardStatusShapes));
  check('desktop exposes exactly one profile entry', (await page.locator('.rail-profile').count()) === 0 && (await page.locator('.footer-user').count()) === 1);

  // 2. Clicking another conversation opens it (and does not replace the list).
  await cards.filter({ hasText: 'Alice' }).click();
  await page.locator('.stage-name').filter({ hasText: 'Alice' }).waitFor({ timeout: 10000 });
  const headerStatusShapes = await page.evaluate(() => ({
    avatarBadge: document.querySelectorAll('.stage-header .stage-avatar .oc-avatar__status').length,
    inline: document.querySelectorAll('.stage-presence .oc-status').length,
    contextAvatar: document.querySelectorAll('.context-profile .oc-avatar__status').length,
    contextInline: document.querySelectorAll('.context-profile > p .oc-status').length,
  }));
  check('chat header and profile show one status icon each',
    headerStatusShapes.avatarBadge === 0 && headerStatusShapes.inline === 1
    && headerStatusShapes.contextAvatar === 0 && headerStatusShapes.contextInline === 1,
    JSON.stringify(headerStatusShapes));
  const directCalls = await page.evaluate(() => window.__mockCalls.filter((call) => call.cmd === 'messages_direct').map((call) => call.args && call.args.userId));
  check('clicking a conversation loads it by user id', directCalls.includes('u-alice'), JSON.stringify(directCalls));
  check('the list still holds every conversation after switching', (await cards.count()) === 3);
  check('the active card moved to the opened chat', (await page.locator('.conversation-card--active').count()) === 1 && (await page.locator('.conversation-card--active').innerText()).includes('Alice'));
  await page.locator('.stream-message').filter({ hasText: 'Спасибо, посмотрю' }).waitFor({ timeout: 10000 });
  check('messages of the opened conversation are rendered', true);

  // 2b. Avatars: every conversation card shows its peer picture, not only the open one.
  await page.waitForTimeout(400);
  const cardImgs = cards.locator('.conversation-card-avatar img');
  check('every conversation card shows the peer avatar', (await cardImgs.count()) === 3, 'count=' + (await cardImgs.count()));
  check('non-active conversations keep their avatars after switching', (await cards.filter({ hasText: 'Sam' }).locator('.conversation-card-avatar img').count()) === 1 && (await cards.filter({ hasText: 'Bob' }).locator('.conversation-card-avatar img').count()) === 1);
  const avatarSrcs = await cardImgs.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('src') || ''));
  check('avatars are real image sources, one per peer', avatarSrcs.length === 3 && avatarSrcs.every((src) => src.startsWith('data:image/svg+xml')) && new Set(avatarSrcs).size === 3, JSON.stringify(avatarSrcs.map((src) => src.slice(0, 28))));

  // 3. Search filters across the whole list.
  await page.locator('.conversation-search input').fill('bo');
  await page.waitForTimeout(150);
  check('search narrows the list to a matching peer', (await cards.count()) === 1 && (await cards.first().innerText()).includes('Bob'));
  await page.locator('.conversation-search input').fill('');
  await page.waitForTimeout(150);

  // 4. Live presence updates reach the inbox.
  await page.evaluate(() => window.__emit('presence-updated', { event: 'presence.updated', userId: 'u-alice', status: 'offline', lastSeenAt: null }));
  await cards.filter({ hasText: 'Alice' }).locator('.conversation-card-status').filter({ hasText: 'Не в сети' }).waitFor({ timeout: 5000 });
  check('inbox updates the peer status without a reload', true);

  // 5. Live presence updates reach the Friends view (the status used to stick on "В сети").
  await page.getByRole('button', { name: 'Друзья', exact: true }).click();
  await page.locator('.friends-view').waitFor({ timeout: 10000 });
  const onlineTab = page.locator('.friends-tab').filter({ hasText: 'В сети' });
  await onlineTab.waitFor({ timeout: 5000 });
  await page.locator('.friend-card').filter({ hasText: 'Alice' }).waitFor({ timeout: 5000 });
  check('friends view opens with the server overview', (await onlineTab.locator('b').innerText()).trim() === '1', await onlineTab.innerText());
  await page.waitForTimeout(400);
  check('friends list shows avatars for every friend', (await page.locator('.friends-panel .friend-card .oc-avatar img').count()) === 3, 'count=' + (await page.locator('.friends-panel .friend-card .oc-avatar img').count()));
  check('friend card shows the offline icon beside the name', (await page.locator('.friend-card').filter({ hasText: 'Alice' }).locator('.friend-card-presence .oc-status--offline').count()) === 1);
  check('friend avatars do not repeat the status already shown beside the name',
    (await page.locator('.friends-panel .friend-card .oc-avatar__status').count()) === 0);

  // Do Not Disturb must have the Discord-style red minus icon everywhere, not
  // only a text label. The inbox and Friends list receive the same event.
  await page.evaluate(() => window.__emit('presence-updated', { event: 'presence.updated', userId: 'u-bob', status: 'dnd', lastSeenAt: null }));
  await cards.filter({ hasText: 'Bob' }).locator('.conversation-card-status .oc-status--do-not-disturb').waitFor({ timeout: 5000 });
  check('DND icon appears in the conversation list', true);
  check('DND icon appears with the friend card label', (await page.locator('.friend-card').filter({ hasText: 'Bob' }).locator('.friend-card-presence .oc-status--do-not-disturb').count()) === 1);

  // Adding a friend: search results carry the avatar as well.
  await page.locator('.friends-search-panel input').fill('dave');
  await page.locator('.friends-search-panel button[type="submit"]').click();
  await page.locator('.friends-results .friend-card').first().waitFor({ timeout: 5000 });
  await page.waitForTimeout(400);
  check('friend search results show the avatar', (await page.locator('.friends-results .friend-card .oc-avatar img').count()) === 1, 'count=' + (await page.locator('.friends-results .friend-card .oc-avatar img').count()));
  await page.locator('.friends-search-panel input').fill('');

  await page.evaluate(() => window.__emit('presence-updated', { event: 'presence.updated', userId: 'u-bob', status: 'online', lastSeenAt: null }));
  await page.waitForTimeout(300);
  check('friend coming online increases the online counter', (await onlineTab.locator('b').innerText()).trim() === '2', await onlineTab.innerText());
  check('friend card switches to the online indicator', (await page.locator('.friend-card').filter({ hasText: 'Bob' }).locator('.friend-card-presence .oc-status--online').count()) === 1);
  await onlineTab.click();
  await page.locator('.friends-panel .friend-card').filter({ hasText: 'Bob' }).waitFor({ timeout: 5000 });
  check('newly online friend appears in the online tab', true);
  check('inbox peer status also follows the event', (await cards.filter({ hasText: 'Bob' }).locator('.conversation-card-status').innerText()).includes('В сети'));
  check('no page errors', pageErrors.length === 0, JSON.stringify(pageErrors));

  console.log('Chat list checks passed: ' + passed);
} finally {
  await browser.close();
}
