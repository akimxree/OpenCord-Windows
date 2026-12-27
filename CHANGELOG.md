# Changelog / История изменений

## [0.4.7] - 2026-12-27

### Русский
- Звонки и демонстрация: в маленьком окне звонка снова виден предпросмотр своего экрана и камеры. Поток привязывается к миниатюре после её появления, поэтому демонстрация экрана (Windows) и включение камеры больше не оставляют миниатюру пустой.
- Удалённое управление: подсказка о том, что доступ можно остановить кнопкой «Остановить» или клавишей Delete, снова видна целиком. Выданные разрешения перенесены на отдельную строку с переносом и больше не перекрывают заголовок, подсказку и кнопки, включая компактное окно.
- Настройки аудио и видео: «Уровень микрофона» теперь работает сразу при открытии настроек и использует отдельный аудиопоток, поэтому не зависит от доступности камеры. Проверка камеры показывает живой предпросмотр: удалено CSS-правило, скрывавшее видео без атрибута src.
- Сообщества: переключение на другую вкладку слева больше не закрывает комнату. Чат, голосовой канал и соединение сохраняются, при возврате открывается то же сообщество, а сообщения, пришедшие в фоне, уже находятся в чате. Кнопка «К переписке» по-прежнему покидает комнату.
- Проверка: typecheck, production-сборки, 52 Rust lib-теста клиента на платформу, 164 Chromium UI-проверки на Windows и 160 на Android.

### English
- Calls and screen sharing: the local preview is visible again in the small call tile for both screen sharing and camera. The stream is attached after the tile mounts, so a Windows screen share or enabling the camera no longer leaves the tile blank.
- Remote assistance: the hint explaining that access can be stopped with the Stop button or the Delete key is fully visible again. Granted permissions now occupy a separate wrapping row and no longer overlap the title, hint or action buttons, including in a compact window.
- Audio and video settings: the microphone level meter now works as soon as settings open and uses its own audio-only stream, so it no longer depends on camera availability. The camera test shows a live preview after removing the CSS rule that hid a video element without a src attribute.
- Communities: switching to another rail tab no longer closes the room. Chat, voice and the connection stay alive, returning opens the same community, and messages received in the background are already in the chat. The explicit Back to chat button still leaves the room.
- Verification: typecheck, production builds, 52 client Rust lib tests per platform, 164 Chromium UI checks on Windows and 160 on Android.

## [0.4.6] - 2026-12-27

### Русский
- Звонки: исправлена гонка статуса после принятия вызова. Если WebRTC успевал перейти в `connected` до завершения отправки `answer`, запоздавший `setStatus('connecting')` перезаписывал состояние, и экран навсегда оставался в «Соединяем…» при работающем звуке. Теперь уже установленное соединение не перезаписывается устаревшим статусом. Исправление внесено в Windows- и Android-клиент.
- UI-тесты звонка: Chromium запускается с прямыми локальными ICE-кандидатами без mDNS, диагностика безопасно обрабатывает отсутствие `RTCPeerConnection`, а Windows-сценарий теперь собирает состояние соединений. Это устранило редкие ложные таймауты CI.
- Релиз включает исправления 0.4.5: восстановление входа Android после переустановки (замена нечитаемого ключа локального кэша и сессии, отключение Android Auto Backup) и снятие устаревшей кнопки разворачивания после остановки удалённой демонстрации или камеры.
- Проверка: 154 Chromium UI-проверки на Windows, 156 на Android, 52 Rust lib-теста клиента на платформу, typecheck, production-сборки и проверка подписи APK; versionCode 4006.

### English
- Calls: fixed a status race after accepting a call. If WebRTC reached `connected` before the `answer` signal finished sending, the delayed `setStatus('connecting')` overwrote the state and left the screen on “Connecting…” forever even though audio worked. An already connected session is no longer overwritten by a stale status. Fixed in both the Windows and Android clients.
- Call UI tests: Chromium now uses direct local ICE candidates without mDNS, diagnostics handle a missing `RTCPeerConnection` safely, and the Windows scenario records connection state. This removes rare false CI timeouts.
- This release includes the 0.4.5 fixes: Android sign-in recovery after reinstall (replace an unreadable local-cache key and session, disable Android Auto Backup) and removal of the stale expand-video button after a remote screen share or camera stops.
- Verification: 154 Chromium UI checks on Windows, 156 on Android, 52 client Rust lib tests per platform, typecheck, production builds and APK signature verification; versionCode 4006.

---

## [0.4.5] - 2026-12-27
## [0.4.5] - 2026-12-27

### Русский
- Исправлен вход на Android после переустановки. Android Auto Backup мог восстановить зашифрованную запись, ключ от которой хранился только в Android Keystore и не восстанавливался. Клиент завершался с ошибкой «Не удалось прочитать ключ локального кэша: Secret data is malformed: DecryptionFailure». Теперь нечитаемый ключ локального кэша автоматически заменяется новым, нечитаемая сессия удаляется, и приложение открывает экран входа. Временные ошибки доступа к хранилищу по-прежнему не приводят к ротации ключа.
- В Android отключён Auto Backup для данных приложения и добавлены правила `data_extraction_rules.xml`, исключающие файлы, базы данных и shared preferences из облачного резервного копирования и переноса на новое устройство. Это предотвращает повторение ошибки.
- Звонки и демонстрация: исправлена остановка удалённой демонстрации и камеры. Явный сигнал остановки теперь приоритетнее состояния WebRTC-трека, поэтому устаревшая кнопка разворачивания видео больше не остаётся на экране. Новый видеопоток снова включает кнопку. При таймауте соединения выводится подробная диагностика WebRTC и сигнализации.
- Проверка: Windows — 154 Chromium UI-проверки, Android — 156 Chromium UI-проверок, по 52 Rust lib-теста клиента на платформу, typecheck, production-сборки и проверка подписи APK; versionCode 4005.

### English
- Fixed Android sign-in after reinstall. Android Auto Backup could restore an encrypted entry whose key existed only in Android Keystore and was not restored. The app stopped with “Не удалось прочитать ключ локального кэша: Secret data is malformed: DecryptionFailure”. An unreadable local-cache key is now replaced automatically, an unreadable session is removed, and the app shows the sign-in screen. Transient storage access errors still never rotate the key.
- Android Auto Backup is disabled for app data, and `data_extraction_rules.xml` excludes files, databases and shared preferences from cloud backup and device transfer. This prevents the failure from recurring.
- Calls and screen sharing: fixed stopping a remote screen share and camera. An explicit stop signal now takes priority over the WebRTC track state, so a stale expand-video control no longer remains on screen. A new video stream restores the control. Connection timeouts now include detailed WebRTC and signalling diagnostics.
- Verification: 154 Chromium UI checks on Windows, 156 on Android, 52 client Rust lib tests per platform, typecheck, production builds and APK signature verification; versionCode 4005.

---

## [0.4.4] - 2026-12-27
## [0.4.4] - 2026-12-27

### Русский
- Звонки и демонстрация: исправлена привязка WebRTC-отправителей после входящего offer, повышены разрешение и битрейт демонстрации, добавлен пинг, убраны реакции и стикеры звонка. Кнопка запроса удалённого доступа появляется только при активной демонстрации; `Delete` завершает удалённый сеанс, пока окно OpenCord активно.
- Android-звонок: кнопки демонстрации экрана и удалённого доступа скрыты. Android по-прежнему может смотреть демонстрацию с Windows-компьютера. Удалённое управление самим Android-устройством не поддерживается.
- Расшифровка: локальное хранилище ключей и расшифрованных сообщений атомарно сохраняется перед обновлением клиента; повреждённая основная копия не перезаписывается и восстанавливается из резервной.
- Push-уведомления Android: регистрация FCM-токена привязана к аккаунту и повторяется после выхода/входа и смены токена, разрешение запрашивается после авторизации, канал уведомлений создаётся заранее. Сервер пишет предупреждение в журнал, если `GOOGLE_APPLICATION_CREDENTIALS` не задан.
- Android-интерфейс: адаптивный значок уменьшен до безопасной зоны лаунчера, логотип в боковом меню стал круглым, дублирующие иконки статуса убраны. Смещение visual viewport и корневого workspace сбрасывается до отрисовки после входа и смены экрана/представления, поэтому шапка первого чата и «Сообщества» остаётся на месте. На Windows также остаётся ровно одна статусная иконка в каждом контексте.
- Проверка: 152 Chromium UI-проверки в Windows-репозитории, 154 в Android-репозитории, по 50 Rust lib-тестов клиента, typecheck, production-сборки и компиляция Android Kotlin.

### English
- Calls and screen sharing: fixed WebRTC sender rebinding after an incoming offer, raised capture resolution and bitrate, added live ping and removed call reactions and stickers. The remote-access request appears only while a screen share is active; `Delete` ends a remote session while the OpenCord window is focused.
- Android calls: screen-share and remote-access buttons are hidden. Android can still view a share from a Windows computer. Remote control of an Android device remains unsupported.
- Decryption: the local key/plaintext vault is flushed atomically before an update; a damaged primary file is preserved and recovered from backup instead of being overwritten.
- Android push: FCM registration is tied to the account, repeats after sign-out/sign-in and token rotation, asks for notification permission after authentication and creates the Android notification channel early. The server logs a warning when `GOOGLE_APPLICATION_CREDENTIALS` is missing.
- Android UI: the adaptive launcher icon fits the safe zone, the drawer logo is circular, and duplicate status icons are removed. The visual viewport and root workspace scroll are reset before paint after sign-in and screen/view changes, keeping the first chat and Community header anchored. Windows also keeps exactly one status icon in each context.
- Verification: 152 Chromium UI checks in the Windows repository, 154 in the Android repository, 50 client Rust lib tests per repository, typecheck, production builds and Android Kotlin compilation.

---

## [0.4.3] - 2026-12-27

### Русский
- Звонки: видеозвонок и демонстрация экрана получили единую тёмную панель управления. Добавлены отдельный просмотр демонстрации во весь экран, настройки звука и качества, доступное состояние при недоступном захвате экрана и адаптивный док на Android.
- Удалённая помощь: запрос, выданные разрешения и состояние сеанса собраны в одну встроенную панель. Диалог согласия показывает четыре разрешения с понятными описаниями; доступ по умолчанию не выдаётся, действует только в рамках звонка и сразу отзывается кнопкой «Остановить». Ввод мыши и клавиатуры пересчитывается по реальному прямоугольнику видео и не смещается из-за полей кадра.
- Android: панель звонка, согласие, настройки и полноэкранная демонстрация адаптированы под 390 px. Палитра стикеров больше не перекрывает кнопки удалённой помощи. Android-клиент может просматривать экран и управлять Windows-компьютером; удалённое управление самим Android-устройством пока не поддерживается.
- Интерфейс: на ПК остаётся одна кнопка открытия профиля; иконка приложения Windows и Android пересобрана из единого фирменного логотипа OpenCord.
- Проверка: Chromium UI — 141 проверка в Windows-репозитории и 143 в Android-репозитории, включая 13 и 15 проверок полного пути звонка, демонстрации, согласия и удалённого ввода; typecheck и production-сборка обоих клиентов.

### English
- Calls: video calls and screen sharing now use one dark control surface. Added an expanded share viewer, media and quality settings, a clear unavailable state, and an adaptive Android dock.
- Remote assistance: request, granted permissions and session state are grouped in one in-call strip. The consent dialog explains all four permissions; access starts with nothing granted, lasts only for the call and is revoked immediately by Stop. Mouse and keyboard input is mapped to the real video content rectangle, removing offsets caused by letterboxing.
- Android: the call panel, consent, settings and expanded viewer fit a 390 px viewport. The sticker palette no longer covers remote-assistance controls. Android can view a screen and control a Windows computer; remote input into the Android device itself is not supported yet.
- Interface: desktop exposes a single profile entry; Windows and Android application icons are generated from the same OpenCord brand mark.
- Verification: 141 Chromium UI checks in the Windows repository and 143 in the Android repository, including 13 and 15 full call/share/consent/input checks respectively; typecheck and production builds for both clients.

---

## [0.4.2] - 2026-12-27

### Русский
- Расшифровка сообщений: расшифрованный текст каждого сообщения сохраняется в локальном шифрованном хранилище (decrypted-messages.json) и переиспользуется при повторных запросах. Раньше список чатов, повторное открытие переписки и переключение между чатами пытались расшифровать одно и то же сообщение одноразовым ключом Double Ratchet заново и показывали «Не удалось расшифровать сообщение». Расшифровка сериализуется, чтобы параллельные команды (история, список чатов, событие WebSocket) не тратили один ключ дважды; хранилище очищается при выходе и очистке локального кэша.
- Заглушка в истории: обновление истории больше не перетирает уже показанный текст заглушкой (клиент не узнавал вариант эмодзи 🔒 у Rust-заглушки). Превью ответов также берутся из сохранённых расшифрованных текстов.
- Аватарки: список чатов, список друзей, входящие и исходящие заявки, заблокированные и результаты поиска «Найти друзей» показывают аватарки пользователей (кешируются на сеанс). Раньше аватарка была только у открытого чата и пропадала при закрытии.
- Тесты: 125 UI-проверок в Chromium на каждой платформе (включая 26 проверок списка чатов и аватарок и 34 проверки P2P-сообщества), 47 lib-тестов Rust-клиента (5 новых — хранилище расшифрованных текстов), tsc обоих репозиториев.

### English
- Message decryption: the decrypted text of every message is now kept in an encrypted local vault (decrypted-messages.json) and reused by later requests. The inbox list, reopening a chat and switching between chats used to decrypt the same message again with a single-use Double Ratchet key and showed the decrypt placeholder. Decryption is serialized so concurrent commands (history, inbox list, websocket event) cannot spend one key twice; the vault is cleared on sign-out and local cache clear.
- History refresh no longer overwrites an already shown message text with the placeholder (the client did not recognise the Rust placeholder emoji variant). Reply previews are also restored from the stored plaintext.
- Avatars: the chat list, friends list, incoming/outgoing requests, blocked users and friends search results now show user avatars (cached per session). Before, only the open chat had an avatar and it disappeared when the chat was closed.
- Tests: 125 Chromium UI checks per platform (including 26 chat list and avatar checks and 34 P2P community checks), 47 Rust client lib tests (5 new for the plaintext vault), tsc for both repositories.

---

## [0.4.1] - 2026-12-27

### Русский
- Личные чаты: левая панель показывает все переписки аккаунта (имя, @username, время и превью последнего сообщения), а не только открытую. Открытие другого чата больше не заменяет список; поиск фильтрует по всем перепискам, счётчик следует их числу.
- Сервер: новый GET /messages/conversations — все личные переписки пользователя с собеседником и последним сообщением (контент остаётся шифротекстом, клиент расшифровывает только превью).
- Экран входа: убран выбор адреса сервера (ServerPicker) с формы входа.
- «Сообщество» (P2P) — новый интерфейс в тёмной теме с оранжевыми акцентами по макету: шапка с иконкой и подзаголовком, карточка голосового канала (плитки участников, таймер, кнопки «Микрофон», «Показать экран», «Отключиться»), чат с уведомлением о шифровании и аватарами. Правая колонка — вкладки «Участники / Подключение / Роли», которые заменяют друг друга. Участники: карточки с аватаром, @username и цветным бейджем роли, действия по нажатию на участника (роли, заглушить, исключить). «Подключение» — шаги 1–2–3 с оранжевыми номерами и зелёный блок статуса. «Роли» — карточки прав и форма создания роли.
- Друзья: статус «В сети» больше не залипает. Сервер отдаёт фактический статус пользователя (users.status), а событие presence-updated сразу обновляет список друзей, счётчик вкладки «В сети» и статусы в левой панели чатов.
- Тесты: 120 UI-проверок в Chromium (включая 34 проверки P2P-сообщества и 21 новую проверку списка чатов и живого статуса друзей), 31 lib + 2 bin тестов сервера, cargo check обоих клиентов, tsc обоих репозиториев.

### English
- Direct chats: the left panel lists every conversation of the account (name, @username, time and last-message preview) instead of only the open one. Opening another chat no longer replaces the list; search filters across all conversations and the counter follows the list size.
- Server: new GET /messages/conversations returns every direct conversation of the caller with the peer and the latest message (content stays encrypted; the client decrypts only the preview).
- Login screen: the server address picker (ServerPicker) was removed from the sign-in form.
- «Сообщество» (P2P) — new dark interface with orange accents: header with icon and subtitle, voice channel card (participant tiles, timer, Microphone / Share screen / Leave buttons), chat with the encryption notice and avatars. The right column holds the Members / Connection / Roles tabs that replace each other. Members: cards with avatar, @username and a coloured role badge, moderation actions on click (roles, mute, kick). Connection: numbered 1–2–3 steps with a green status box. Roles: permission cards and the role creation form.
- Friends: the «В сети» status no longer sticks. The server returns the real user status (users.status), and the presence-updated event immediately updates the friends list, the online tab counter and the inbox statuses.
- Tests: 120 Chromium UI checks (including 34 P2P community checks and 21 new chat-list and live-presence checks), 31 lib + 2 bin server tests, cargo check for both clients, tsc for both repositories.

---

## [0.4.0] - 2026-12-27

### Русский
- Друзья: заявка отправляется с каноническим полем user_id, поэтому она проходит и на обновлённом сервере, и на прежних сборках бэкенда (старый сервер отвечал 422 на userId). Сервер по-прежнему принимает оба варианта.
- Локальный кэш: ключ (Windows Credential Manager / Android keyring) при ошибке чтения или повреждении пересоздаётся, нечитаемые файлы кэша удаляются. Ошибка «Не удалось прочитать ключ локального кэша» после переустановки больше не блокирует вход; если защищённое хранилище недоступно, кэш работает на временном ключе до конца сеанса.
- Личные чаты: история больше не запрашивается без id переписки, поэтому сырой шифротекст не попадает в интерфейс — при невозможности расшифровки показывается заглушка «Не удалось расшифровать сообщение». Новый аккаунт больше не получает автоматический чат с первым пользователем сервера (akimxree): GET /messages/direct без адресата не создаёт диалог.
- P2P-сообщества внутри аккаунта: новый раздел «Сообщества» в боковой панели, имя и @username берутся из профиля. Голосовой канал (микрофон через WebRTC), демонстрация экрана, чат и файлы до 2 МБ идут напрямую между устройствами (mesh-соединения, SDP/ICE в подписанных и зашифрованных конвертах комнаты). Панель участников, роли с правами (управление ролями, исключение, заглушка, чат, голос, демонстрация экрана), создание и назначение ролей, делегированная модерация через владельца, исключение участника. Вход в P2P-комнату с экрана входа удалён.
- Сервер: публичный бэкенд обновлён до актуального кода (гильдии, self-host, исправления друзей и личных чатов).
- Тесты: 94 UI-проверки в Chromium (включая 29 проверок P2P-сообщества: голос, экран, роли, заглушка, исключение), 31 lib + 2 bin тестов сервера, cargo check Windows-клиента, tsc обоих клиентов.

### English
- Friends: the request body now uses the canonical user_id field, so it works both with the updated server and with older backend builds (the old server answered 422 for userId). The server still accepts both spellings.
- Local cache: a missing, unreadable or damaged cache key (Windows Credential Manager / Android keyring) is regenerated and unreadable cache files are discarded. The «Не удалось прочитать ключ локального кэша» error after reinstall no longer blocks sign-in; when the secure store is unavailable an in-memory key is used for the session.
- Direct chats: history is no longer requested without a conversation id, so raw ciphertext never reaches the UI; a placeholder is shown instead. New accounts no longer get an automatic chat with the first user of the server (akimxree): GET /messages/direct without a target does not create a dialog.
- P2P communities inside the account: a new «Сообщества» section in the side rail, name and @username come from the profile. Voice channel (WebRTC microphone), screen sharing, chat and files up to 2 MB go directly between devices (mesh connections, SDP/ICE inside signed and encrypted room envelopes). Participants panel, roles with permissions (manage roles, kick, mute, chat, voice, screen share), role creation and assignment, delegated moderation through the owner, member removal. The login-screen P2P entry was removed.
- Server: the public backend is updated to the current code (guilds, self-host, friends and direct-chat fixes).
- Tests: 94 Chromium UI checks (including 29 P2P community checks: voice, screen, roles, mute, kick), 31 lib + 2 bin server tests, cargo check for the Windows client, tsc for both clients.

---
## [0.3.0] - 2026-12-27

### Русский
- Гильдии («серверы как код»): таблицы гильдий, ролей, участников, категорий, каналов, overwrites, приглашений, ревизий конфигурации и аудита (миграция 20270106000000_guilds_and_selfhost). Стабильные ключи, удалённый из YAML канал архивируется, история не удаляется.
- YAML-конфигурация guild.yaml / roles.yaml / channels.yaml / members.yaml: строгая схема (version: 1), без неизвестных полей, якорей, алиасов, тегов и includes; лимиты размеров и количества; неявная роль @everyone; голосовые каналы разбираются, но выключены (available: false).
- Права: 13-битная маска, union ролей → overwrites (@everyone, затем роли), deny побеждает, владелец обходит проверки, иерархия ролей при назначении; проверки только на сервере, GET /guilds/{id}/channels фильтрует каналы по view_channel.
- Git-синхронизация: https/ssh/git@/file, изолированное зеркало storage/git/<guild_id>, без хуков и подмодулей, single-flight (409 при параллельном синке), валидация до применения, одна транзакция, last-good при ошибке + sync_error/sync_status, ревизии-снимки, идемпотентность по SHA коммита, очистка секретов из ошибок git.
- Вебхук POST /guilds/{id}/webhook: HMAC-SHA256 X-Hub-Signature-256, обязательный X-GitHub-Delivery с защитой от повторов, проверка ветки refs/heads/<branch>.
- Откат: Git — источник истины; сервер возвращает YAML-патч выбранной ревизии и ставит pending_merge (без молчаливого расхождения), событие в аудите. Форк копирует только конфигурацию (роли, категории, каналы, overwrites).
- E2EE-ворота: сообщения гильдий выключены (GUILD_MESSAGES_ENABLED=false, /guilds/{id}/messages отвечает guild_messages_disabled), открытый текст в гильдиях на сервер не отправляется.
- Self-host одной командой: docker compose up -d --wait (secrets-init → db → backend → caddy, опциональный профиль turn). Секреты генерируются в ./data/selfhost (0600) и передаются через *_FILE; localhost по HTTP :8080 или домен с авто-HTTPS Caddy; режимы регистрации open|invite|closed; bootstrap-токен первого администратора без пароля по умолчанию; приглашения регистрации для админа; /server/info; opencord-admin без лимита в два аккаунта; /health/ready. Документация: docs/SELF_HOST.md.
- Клиент: выбор «Адрес сервера» на экране входа (server_config_get / server_probe / server_config_set), проверка /health/ready, HTTPS обязателен вне localhost, смена сервера завершает сеанс и очищает локальный кэш, показ текущего адреса (Windows).
- P2P-комнаты 2–10 участников без backend: приглашение, подписанное Ed25519-ключом (устройства в Windows, WebCrypto в Android/браузере), ручной обмен подписанными offer/answer-кодами, WebRTC DataChannel, звезда с ретрансляцией хозяином, AES-GCM-конверты с подписью отправителя, подписанный ростер, текст и файлы до 2 МБ, локальная зашифрованная история. Голос/видео в P2P не входят. Вход с экрана входа: «P2P-комната без сервера».
- Тесты: 31 lib + 2 bin тестов сервера (включая git-синк с локальным bare-репозиторием), UI-тест P2P в Chromium (13 проверок), прежние UI-наборы (65 проверок).

### English
- Guilds (servers as code): guild, role, member, category, channel, overwrite, invite, config revision and audit tables (migration 20270106000000_guilds_and_selfhost). Stable keys, removed channels are archived, history is never deleted.
- Strict YAML schema (guild.yaml / roles.yaml / channels.yaml / members.yaml, version: 1): unknown fields, anchors/aliases, tags and includes rejected; size/count limits; implicit @everyone role; voice channels parse but are unavailable.
- Permissions: 13-bit mask, role union → overwrites (@everyone then roles), deny wins, owner bypass, role hierarchy for assignment; enforced server-side; GET /guilds/{id}/channels filters by view_channel.
- Git sync: https/ssh/git@/file, isolated mirror storage/git/<guild_id>, no hooks or submodules, single-flight (409 on concurrent sync), validate-before-apply in one transaction, last-good on error with sync_error, per-revision snapshots, idempotent by commit SHA, credential scrubbing in git errors.
- Webhook: HMAC-SHA256 X-Hub-Signature-256, mandatory X-GitHub-Delivery replay protection, branch ref check.
- Rollback: Git stays the source of truth; the server returns the revision YAML patch and sets pending_merge; audited. Fork copies config only.
- E2EE gate: guild messaging is disabled (GUILD_MESSAGES_ENABLED=false); plaintext guild messages are never sent to the server.
- One-command self-host: docker compose up -d --wait (secrets-init → db → backend → caddy, optional turn profile), generated 0600 secrets passed via *_FILE, localhost HTTP :8080 or domain with automatic Caddy HTTPS, registration modes open|invite|closed, one-time bootstrap admin token, admin registration invites, /server/info, unlimited opencord-admin accounts, /health/ready. See docs/SELF_HOST.md.
- Client: Server address picker on the login screen (server_config_get / server_probe / server_config_set), /health/ready probe, HTTPS required outside localhost, changing server ends the session and clears the local cache (Windows backend).
- P2P rooms for 2–10 participants without the backend: Ed25519-signed invite (device key on Windows, WebCrypto on Android/browser), manual signed offer/answer exchange, WebRTC DataChannel, host-relayed star, AES-GCM envelopes signed by the sender, signed roster, text and files up to 2 MB, encrypted local history. No P2P voice/video.
- Tests: 31 lib + 2 bin server tests (including git sync against a local bare repository), Chromium P2P UI test (13 checks), existing UI suites (65 checks).

## [0.2.1] - 2026-12-27

### Русский
- E2EE: Windows-клиент читает OCMDE1 и OCMDE2 (мульти-конверты), исправлен reply-preview из кэша; сырой шифротекст никогда не попадает в UI, кэш и outbox — вместо него локализованная заглушка.
- Кэш: миграция локального кэша v2 — старые зашифрованные записи заменяются заглушкой, outbox сохраняется и восстанавливается по client_id.
- История нового устройства: linked-device history transfer (одноразовый 8-значный код, X25519 + HKDF + ChaCha20-Poly1305, подпись Ed25519, сервер хранит только шифротекст до 10 минут).
- Обновления: GitHub Releases — канонический канал, подписанный manifest.json, SHA-256, Ed25519; публичный ключ и URL зашиты по умолчанию (env — только override). Android больше не скачивает .exe и открывает страницу релиза.
- Друзья и личные сообщения: исправлен 422 в POST /friends/request (userId/user_id), direct-чаты создаются только между accepted-друзьями, добавлена кнопка «Написать» и пустое состояние без друзей.
- Оптимизация: DTO сообщений содержат reactions/receipts, batch-эндпоинты POST /messages/delivered и /messages/read, клиент больше не делает N+1 запросов на сообщение; общий HTTP-клиент, кэши токена/session/cache-key/roster, одна загрузка history-cache и сессий на батч.
- Android viewport: заголовок не двигается при клавиатуре, чат следует за видимой областью, старую историю не прокручивает принудительно, добавлена кнопка «К последним сообщениям».
- UI: роли DEV/FND по username (клиентский маппинг), аватары в рейле/футере, ограничение высоты reply-preview, уменьшен UI-логотип.
- Визуальный аудит 0.2.1: роли DEV/FND и бейдж устройства снова помещаются в шапке профиля и в футере, не ломая строку имени (V-01).
- Звонки: аватар собеседника в плитке вызова и во входящих сообщениях чата звонка (V-02); чат звонка открывается внизу и не прокручивается вниз, пока вы читаете историю (V-03); убрана дублирующая плашка P2P на этапе подключения (V-09), исправлена кодировка текста в Windows-клиенте.
- Уведомления: открытый активный диалог не показывает баннер, не проигрывает звук и не дублирует пуш (V-04, V-08). Сервер получает heartbeat активного диалога (POST /presence/activity), FCM отправляет пуши только на Android-устройства с включённым переключателем, подавляет их в foreground (data suppress) и не шлёт их при активном диалоге; прочтение с другого устройства снимает локальное уведомление. Переключатель уведомлений на тач-экранах получил корректные размеры 56x32 (V-05).
- Сообщения: тулбар входящего короткого сообщения больше не выходит за левый край (V-06).
- Устройства: сервер и оба клиента хранят платформу устройства (Android/Windows), Android-устройство больше не определяется как Windows; в настройках аудио и видео показывается тип устройства (V-07).
- Сервер: миграция 20270105000000_device_platform_and_push_prefs (devices.platform, push_tokens.notify_messages), POST /push/preferences, поле notify в событиях сообщений.

### English
- E2EE: the Windows client reads OCMDE1 and OCMDE2 multi-envelopes; fixed cached reply previews; raw ciphertext never reaches UI/cache/outbox.
- Local cache v2 migration replaces legacy ciphertext with a placeholder while keeping and recovering outbox entries.
- New-device history via linked-device transfer (one-time 8-digit code, X25519 + HKDF + ChaCha20-Poly1305, Ed25519 signature, server stores ciphertext only for up to 10 minutes).
- Updates: GitHub Releases is the canonical channel with a signed manifest.json, SHA-256 and Ed25519; defaults are compiled in (env is override only). Android never downloads a Windows .exe and opens the release page instead.
- Friends and DMs: fixed 422 on POST /friends/request, direct chats are created only between accepted friends, added a Message action and a no-friends empty state.
- Performance: message DTOs embed reactions/receipts, batch POST /messages/delivered and /messages/read endpoints, no per-message N+1 requests; shared HTTP client, cached session token/session file/cache key/roster, one history-cache and one sessions load per batch.
- Android viewport: header stays fixed when the keyboard opens, chat follows the visible area, older history is not force-scrolled, added a jump-to-latest button.
- UI: client-side DEV/FND role badges, own avatars in rail/footer, reply-preview line clamp, smaller UI logo.
- Visual audit 0.2.1: DEV/FND roles and the device badge fit the profile header and footer again without breaking the name row (V-01).
- Calls: the peer avatar is shown in the call tile and in incoming call-chat messages (V-02); call chat opens at the bottom and no longer jumps while you read history (V-03); removed the duplicated P2P chip while connecting (V-09) and fixed mojibake in the Windows client.
- Notifications: the focused active dialog shows no banner, sound or duplicate push (V-04, V-08). The server tracks the active dialog via presence/activity heartbeat, FCM targets only Android tokens with notifications enabled, suppresses foreground pushes (data suppress) and skips them while a dialog is active; reading on another device clears the local notification. The touch-screen notification switch is now 56x32 (V-05).
- Messages: the hover toolbar of an incoming short message no longer overflows the left edge (V-06).
- Devices: server and both clients store the device platform (Android/Windows); an Android device is no longer reported as Windows; audio/video settings show the device type (V-07).
- Server: migration 20270105000000_device_platform_and_push_prefs (devices.platform, push_tokens.notify_messages), POST /push/preferences, notify field on message events.


## [0.2.0] - 2026-12-25

### English
- First public release of this platform repository.
- Published the 0.2.0 release build. See GitHub Releases for installation assets.

### Русский
- Первый публичный релиз репозитория платформы.
- Опубликована сборка версии 0.2.0. Установочные файлы находятся в GitHub Releases.
