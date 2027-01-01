// Adapted from tests/ui-v060-theme.mjs synthetic Tauri fixture. No real accounts, network, or user content.
export function mockPagesTauri(locale) {
  const ru=locale==='ru';const loc=(en,rr)=>ru?rr:en;
  window.__OPEN_CORD_TEST_P2P__=true;
  const now = Date.parse('2026-12-30T14:00:00Z');
  const iso = (min) => new Date(now - min * 60_000).toISOString();
  const self = { id: 'u-self', username: 'alex', displayName: loc('Alex','Алекс'), status: 'online', bio: loc('Designing quiet software.','Создаю спокойные интерфейсы.'), showBio: true, showAvatar: true, showBanner: true, showLastSeen: true };
  const peer = { id: 'u-sam', username: 'sam', displayName: loc('Sam','Сэм'), status: 'online' };
  const messages = [
    { id: 'm1', senderId: 'u-sam', content: loc('Hey! Are we still on for the walkthrough at six?','Привет! Мы всё ещё встречаемся сегодня в шесть?'), createdAt: iso(53) },
    { id: 'm2', senderId: 'u-self', content: loc('Yes, I’ll send the link in a few minutes.','Да, отправлю ссылку через несколько минут.'), createdAt: iso(49) },
    { id: 'm3', senderId: 'u-sam', content: loc('Perfect! Shall we share the presentation?','Отлично! Покажем презентацию?'), createdAt: iso(44) },
  ];
  const friend = (id, username, displayName, status) => ({ id, username, displayName, status });
  const overview = {
    friends: [friend('u-mira', 'mira', loc('Mira Chen','Мира Чен'), 'online'), friend('u-noor', 'noor', loc('Noor Haddad','Нур Хаддад'), 'playing'), friend('u-ilya', 'ilya', loc('Ilya Moroz','Илья Мороз'), 'offline')],
    incoming: [friend('u-lev', 'lev', loc('Lev Antonov','Лев Антонов'), 'online')],
    outgoing: [friend('u-tomas', 'tomas', 'Tomás Rivera', 'offline')],
    blocked: [friend('u-kim', 'kim', loc('Kim Sato','Ким Сато'), 'offline')],
  };
  const search = [friend('u-ada', 'ada', loc('Ada Lovelace','Ада Лавлейс'), 'online'), friend('u-jon', 'jon', loc('Jon Park','Джон Парк'), 'offline')];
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
        case 'auth_restore': return location.search.includes('auth=1')?null:current;
        case 'auth_me':return current;
        case 'p2p_rooms_load':return [];
        case 'p2p_controls_load':return [];
        case 'scheduled_list':return [];
        case 'protected_prekeys_status':return null;
        case 'call_signal':return null;
        case 'messages_direct': return { conversationId: 'c-1', peer, messages };
        case 'messages_history': return [];
        case 'conversations_list':return [{conversationId:'c-1',peer,lastMessage:messages.at(-1),updatedAt:iso(1),pinned:true,clearedAt:null,pinnedMessageIds:['m1','old-pin']},...overview.friends.map((p,i)=>({conversationId:'c-'+(i+2),peer:p,lastMessage:{id:'other-'+i,senderId:p.id,content:[loc('I sent the draft.','Отправила черновик.'),loc('See you tomorrow!','До завтра!'),loc('Thanks for your help.','Спасибо за помощь.')][i],createdAt:iso(15+i*35)},updatedAt:iso(15+i*35),pinned:false,clearedAt:null,pinnedMessageIds:[]}))];
        case 'conversation_preferences':return {pinned:true,clearedAt:null,pinnedMessageIds:['m1','old-pin']};
        case 'call_ice_config':return {iceServers:[]};
        case 'attachments_list':return [];
        case 'message_get':return {id:args.messageId,senderId:'u-sam',content:loc('Project discussion','Обсуждение проекта'),createdAt:iso(123)};
        case 'attachments_gallery':{const item=(id,mime,name,available=true)=>({available,attachment:{id,messageId:'m-old',originalFilename:name,mimeType:mime,sizeBytes:2048,createdAt:iso(120)}});return args.cursor?{items:[item('old-doc','application/pdf',loc('Project notes.pdf','Заметки проекта.pdf')),item('key-missing','application/octet-stream','',false)],nextCursor:null}:{items:[item('recent-image','image/png',loc('Preview.png','Предпросмотр.png'))],nextCursor:'historical-page'};}
        case 'attachments_preview':return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR9sAAAAASUVORK5CYII=';
        case 'messages_reactions': return [];
        case 'messages_receipts': return [];
        case 'presence_list': return [{ userId: 'u-sam', status: 'online' }];
        case 'local_outbox_load': return [];
        case 'friends_overview': return overview;
        case 'conversation_safety_number':return {code:'12345 67890 12345 67890'};
        case 'remote_audit_list':return [];
        case 'friends_search': return search;
        case 'profile_get': return { id: 'u-sam', username: 'sam', displayName: loc('Sam','Сэм'), status: 'dnd', bio: loc('Building calm tools.','Создаю спокойные инструменты.') };
        case 'profile_update': current = { ...current, displayName: args.displayName, bio: args.bio, showBio: args.showBio, showAvatar: args.showAvatar, showBanner: args.showBanner, showLastSeen: args.showLastSeen }; return current;
        case 'devices_list': return [{id:'d1',name:loc('Windows desktop','Компьютер Windows'),platform:'windows',current:true,createdAt:iso(2),lastSeenAt:iso(1)},{id:'d2',name:loc('Android phone','Смартфон Android'),platform:'android',createdAt:iso(5),lastSeenAt:iso(3)}];
        case 'check_updates': return { available: false, currentVersion: '0.2.0', latestVersion: '0.2.0', notes: '', url: '', sha256: '', pubDate: iso(0) };
        case 'profile_avatar_get': case 'profile_banner_get': case 'local_history_load': return null;
        case 'plugin:event|listen': events.set(args.event, args.handler); return args.handler;
        default: return null;
      }
    },
  };
}


