# Development Roadmap

## Phase 1 — Foundation
Inspect repository and toolchain; establish Tauri 2 + React + TypeScript + Vite client, Rust host, Axum/Tokio service skeleton, PostgreSQL Compose configuration, project documentation, and build checks. No full messaging or WebRTC. Exit when client/server compile and configuration is documented.

## Phase 2 — Design and UI
Deliver polished login, main shell, contacts, profile, settings, audio/video settings, and call surfaces. Sample data is temporary and isolated behind client services. Validate keyboard, scaling, and Windows visual behavior.

## Phase 3 — Backend and authentication
[In progress] PostgreSQL connection pooling and automatic SQLx migrations are implemented. Next: add typed database models/queries, admin provisioning, Argon2id login, secure sessions/revocation, WebSocket authentication, heartbeat, and presence state synchronization.

## Phase 4 — Messaging
Implement durable text messages, idempotent send, reconnect sync, pagination, replies, edit/delete, receipts, delivery/read state, and offline catch-up.

## Phase 5 — Attachments
Implement authorized upload/download, 100 MB limit, MIME/signature checks, safe storage keys, previews, deletion, and storage accounting.

## Phase 6 — Voice
Implement WebRTC voice, device selection, echo cancellation/noise controls, volume, reconnect, TURN fallback, and deterministic media cleanup. Test real networks and audio devices.

## Phase 7 — Video and screen sharing
Add camera selection, video calls, monitor/window sharing, quality controls, permission UX, and resource lifecycle tests.

## Phase 8 — Polish and release
Optimize, fix defects, review security, test Windows 10/11, produce installer and update strategy, and document server installation/backup/restore. Do not mark capabilities complete before verification.

Each phase requires review of existing code, documented behavior, compilation and relevant tests before proceeding. Later phases require explicit product direction; do not silently expand scope.


## Voice calls — Stage 5
- [x] Persistent local device and quality preferences
- [x] Device hot-plug detection and fallback attempts
- [x] Bounded ICE restart recovery
- [ ] Two-device validation and TURN deployment


## Voice calls — Stage 6
- [x] Authenticated ICE configuration endpoint
- [x] Time-limited Coturn REST credentials (server-side shared secret)
- [x] Optional Coturn Docker Compose profile
- [ ] Configure public DNS, firewall, TLS, and VPS deployment
- [ ] Validate TURN relay between two separate networks


## Remote connectivity — Stage 7
- [x] Configurable desktop API origin via `OPENCORD_API_BASE` (REST and WSS derive from one origin)
- [x] Release builds require HTTPS for non-local API endpoints
- [x] Document Caddy reverse-proxy boundary and DNS/firewall prerequisites
- [x] Correct Coturn Compose service placement and keep it opt-in
- [ ] Configure real DNS, HTTPS, firewall, and VPS deployment
- [ ] Validate remote REST + WebSocket from a second network
- [ ] Configure TURN TLS/public relay and validate media relay


## Stage 8 — Deployment Preparation

Prepared a production Dockerfile, Compose stack (PostgreSQL, Axum backend, Caddy, opt-in Coturn), production environment template, health checks, bind-mounted persistent data, and backup script. This is preparation only; DNS, firewall, TLS, TURN TLS, VPS deployment, and two-network validation remain pending. See `deploy/DEPLOYMENT_STAGE8.md`.


## OpenCord 2.0 — Stage 0 (audit)
- [x] Actual architecture, feature-state table, defects, conflicts, migration/rollback plan and stage dependencies documented in `docs/AUDIT_STAGE0.md`
- [x] Git baseline created (`main`) and integration branch (`develop`); Rust build artifacts removed from git history
- [x] Product decision flagged as required before public registration/directory/friends work (current product: two admin-provisioned accounts)
- [ ] Owner approval of the audit and the product/E2EE boundary


## OpenCord 2.0 — Stage 1, first package (implemented)
See `docs/PACKAGE-2.0-STAGE1.md` for files, constraints and actual validation results.
- [x] In-call chat sidebar on the existing message state/API: send, live receive, replies, reactions, history, unread badge
- [x] Call chat sidebar can be resized (pointer + keyboard, 280–620 px), closed without ending the call, persisted, responsive drawer ≤1150 px
- [x] Unified call model: one call button, one `CallPanel`, audio-first call, camera on/off at any moment via reserved video transceiver and `replaceTrack`
- [x] Screen sharing available in any connected call; restores camera on failure; video element muted so participant volume/sink/mute stay authoritative
- [x] Outgoing call timeout (45 s), `reject` on failed accept, call teardown/reset on peer change/logout
- [x] Clipboard image paste: preview, remove-before-send, retry on error, 25 MiB limit, PNG/JPEG/WebP/GIF/BMP magic-byte validation in Tauri, upload as regular attachment (no Base64 in message DB)
- [x] Unified OpenCord icon set (PNG/ICO/ICNS/Store), favicon and in-app mark, `scripts/generate_icons.py`
- [x] Removed announce-only placeholders; working emoji picker inserted into the draft
- [x] Product name `OpenCord`, minimum window size 960×640
- [x] TypeScript, production frontend build, `cargo check`/`cargo test` for server and Tauri host pass
- [ ] Two-device manual verification of the new call/camera/screen-share flows, real clipboard paste in WebView2 and installer smoke test
- [ ] Remaining Stage 1 items: friends/contacts/profiles (blocked on product decision), unified UI sound system with categories, further button audit on all screens


## OpenCord 2.0 — Stages 2–10
Planned in `docs/AUDIT_STAGE0.md` sections 8–9 with dependencies and exit criteria. Not implemented yet: ru/en localization, local DB/outbox, P2P messaging/files, device identity, E2EE, remote control, stickers, signed updates, load testing, 2.0 release migration. Do not claim these capabilities until implemented and verified.


## OpenCord 2.0 — исправление 1.1 (звук демонстрации экрана, иконка)
See `docs/PACKAGE-2.0-STAGE1.1.md`.
- [x] Удалённый системный звук демонстрации вынесен в отдельный `<audio>` и отдельный `MediaStream` — раньше оба аудиотрека попадали в один элемент, и Chromium воспроизводил только микрофон
- [x] Независимый ползунок «Звук демонстрации» у получателя (0–100%, сохраняется в настройках звонка, применяется к выбранному устройству вывода)
- [x] `AudioContext` для отправляемого системного звука создаётся и разблокируется в пользовательском жесте; добавлены `systemAudio: 'include'`, `monitorTypeSurfaces: 'include'` и отключение микрофонной обработки для захваченного системного звука
- [x] WebRTC-стенд с двумя peer connection (headless Edge, fake-устройства) подтвердил доставку обоих аудиотреков и воспроизведение отдельного трека — `scripts/tests/webrtc-screen-audio.html`, результат в `docs/webrtc-screen-audio-smoke.json`
- [x] Иконка перерисована: кольцо и сфера строго по центру, асимметричный хвостик удалён; перегенерированы PNG/ICO/ICNS/Store/favicon
- [x] VPS проверен только на чтение: контейнеры здоровы, `/health/ready` = ready, ошибок в логах backend нет; сервер не менялся
- [ ] Проверить на двух реальных Windows-клиентах захват системного звука в WebView2 и слышимость/ползунок у получателя
- [ ] При отсутствии системного звука в пикере конкретной версии WebView2 — добавить fallback WASAPI loopback в Rust (не входил в пакет)


## OpenCord 2.0 — пакет 1.2 (P1-исправления надёжности и безопасности)
See `docs/PACKAGE-2.0-STAGE1.2.md`.
- [x] D2: единая проекция сообщений с reply-полями для `send`/`edit`/`delete`; клиент сохраняет reply-поля в `refreshHistory` и live-обновлениях
- [x] D7: сервер проверяет magic bytes для PNG/JPEG/GIF/WebP/BMP и содержимое SVG; неподходящий файл не сохраняется (400, .part удаляется)
- [x] D6: входящие помечаются прочитанными только при видимом и сфокусированном окне (initial + live), добор прочитанного при возврате фокуса/видимости
- [x] D10: opt-in self-fan-out сообщений/правок/удалений через заголовок `x-opencord-fanout: self`; новый Tauri-хост шлёт заголовок, клиент дедуплицирует send; старые клиенты не затронуты
- [x] D14: AudioContext в настройках аудио/видео закрывается при остановке теста/ошибке/завершении треков
- [x] Добавлены unit-тесты сервера (сигнатуры вложений, opt-in fan-out); `server`: 8 passed, `src-tauri`: 8 passed
- [x] VPS: свежий бэкап `/opt/opencord/backups/20261222T203132Z`, тег отката `opencord-backend:pre-p1-20261222`; первая попытка выкладки откачена из-за отсутствовавшей в каталоге миграции 180000, после сверки checksum миграция добавлена в сборку, образ пересобран и успешно выложен: backend healthy, `/health/ready` = ready (см. PACKAGE-2.0-STAGE1.2.md)
- [ ] D5 (idempotency key), D8, D12–D13, D16 и этапы 2–10 — остаются в плане


## OpenCord 2.0 — пакет 1.3 (D5: идемпотентная отправка)
See `docs/PACKAGE-2.0-STAGE1.3.md`.
- [x] Аддитивная миграция `20261223000000_message_idempotency` (`messages.client_id UUID`, частичный уникальный индекс `(sender_id, client_id) WHERE client_id IS NOT NULL`)
- [x] `messages_send` принимает опциональный `client_id`; повтор возвращает существующее сообщение (`200 OK`) без дублей, квитанций и событий
- [x] Сообщение + обновление диалога + квитанции получателей создаются в одной транзакции; конкурентные повторы сериализуются advisory-lock’ом; события отправляются только после commit
- [x] Tauri `messages_send` передаёт `client_id`; клиент переиспользует один `crypto.randomUUID()` при повторе той же отправки (контекст/ответ/текст) и сбрасывает после успеха
- [x] Миграция проверена в rolled-back транзакции на production-БД; unit-тест разбора `SendMessageRequest` с/без `client_id`
- [x] Выложено на VPS: новая миграция применена (`20261223000000|t`), `opencord-backend-1` healthy, `/health/ready` = ready; бэкап `/opt/opencord/backups/20261222T205245Z`, откат-образ `opencord-backend:pre-d5-20261222`
- [ ] Идемпотентность вложений, D8, D12–D13, D16, локализация и этапы 3–10


## OpenCord 2.0 — пакет 1.4 (D8: звуки интерфейса и переключатели уведомлений)
See `docs/PACKAGE-2.0-STAGE1.4.md`.
- [x] Отдельный WebAudio-модуль `src/features/sounds/uiSounds.ts` (независимый AudioContext, мягкие синтезированные тона, очистка осцилляторов/контекста, разблокировка по первому жесту)
- [x] События: входящее сообщение / уведомление в фоне, исходящее сообщение, успешная отправка файла, ошибка отправки; категории `messages`, `notifications`, `files`, `errors`
- [x] Общая громкость (0–100%) и категории сохраняются в `opencord.ui-sounds.v1`; `notifySounds` реально включает/выключает звуки интерфейса
- [x] `notifyCalls=false` теперь отключает звонковые звуки (`callSoundsEnabled`); при включении звук звонков не форсируется, если пользователь выключил его в настройках аудио/видео
- [x] В popover «Уведомления» добавлены ползунок громкости и переключатели категорий звука
- [x] `npx tsc --noEmit` и `npm run build` проходят; Tauri release пересобран
- [ ] Звуки звонков остаются в существующем `callSounds.ts`; системные уведомления ОС/трей, аудио-автотесты — вне пакета


## OpenCord 2.0 — пакет 1.5 (D12–D13: потоковые вложения и очистка файлов)
See `docs/PACKAGE-2.0-STAGE1.5.md`.
- [x] D12: загрузка файла через диалог в Tauri читает файл с диска потоко́во блоками 64 КиБ (без `tokio::fs::read` до 100 МиБ в RAM); прогресс по прочитанным байтам
- [x] D12: скачивание вложения пишет `bytes_stream()` на диск потоково, при ошибке удаляет частичный файл; предпросмотр по-прежнему ограничен 20 МиБ Base64 (документировано)
- [x] D13: сервер при удалении сообщения в одной транзакции удаляет строки `attachments` и после commit — физические файлы по UUID-ключу (защита от path traversal), ошибка удаления логируется
- [x] Тесты: сервер 10 passed (8 unit + 2 main; новый тест `attachment_storage_path_only_accepts_uuid_keys`), Tauri 8 passed; Tauri release пересобран
- [x] VPS: бэкап `/opt/opencord/backups/20261222T210630Z`, откат-образ `opencord-backend:pre-d13-20261222`; образ пересобран и выложен: healthy, `/health/ready` = ready, новый образ `sha256:6821cf13b5a9…`
- [ ] Фоновый GC уже существующих orphan-файлов и квоты storage; потоковый preview — вне пакета. Далее: D16 (CSP/rate limit), локализация ru/en


## OpenCord 2.0 — пакет 1.6 (D16: безопасность клиента и сервера)
See `docs/PACKAGE-2.0-STAGE1.6.md`.
- [x] Tauri CSP: строгая `csp` для production и `devCsp` для Vite HMR; `script-src 'self'`, объекты/фреймы запрещены, IPC (`ipc:`/`http://ipc.localhost`) разрешён; проверено запуском release-клиента — UI и IPC работают
- [x] Удалены `opener:default` из capabilities и регистрация `tauri_plugin_opener` (плагин не использовался); зависимость в Cargo.toml оставлена
- [x] Tauri HTTP-клиент: `connect_timeout(10s)` через общий `http_client()` во всех 18 вызовах; потоковые загрузки/скачивания без общего таймаута
- [x] 401: `api_error` удаляет токен из Windows Credential Manager; App сбрасывает авторизацию по сообщению «Сессия истекла…»; 429 логина показывает понятную ошибку
- [x] Сервер: модуль `RateLimiter` (sliding window, unit-тесты); login — 10 попыток/60 с на username (сброс после успеха); upload — 30 загрузок/300 с на пользователя; `AppError::TooManyRequests` → 429
- [x] WebSocket больше не принимает `?token=`, только `Authorization: Bearer` (Tauri-хост уже использовал заголовок)
- [x] Проверки: сервер — 12 passed (10 unit + 2 main), Tauri — 8 passed; tsc/build; Tauri release собран; release-клиент под CSP открывает UI/IPC
- [x] VPS: бэкап `20261222T211831Z`, откат-образ `pre-d16-20261222`; после неудачной первой сборки (устаревший VPS `server/src` без `presence::revoke_session`) синхронизирован весь `server/src`, образ пересобран и выложен — healthy, `/health/ready` = ready, логин-лимитер вживую даёт 429 после 10 неудач, новый образ `sha256:2e7d507409ff…`
- [ ] Распределённый rate-limit store, WAF и ручная проверка CSP на всех сценариях — вне пакета. Далее: этап 2 — локализация ru/en


## OpenCord 2.0 — этап 2, пакет 2.1 (основа локализации ru/en)
See `docs/PACKAGE-2.0-STAGE2.1.md`.
- [x] Централизованный типизированный словарь `ru`/`en`, `t(key, vars)`, `useLocale()` (мгновенное переключение без перезагрузки), выбор языка в `localStorage['opencord.locale']`, автоопределение по `navigator.language`, обновление `<html lang>`
- [x] `LanguageSwitch` на экране входа и в popover профиля
- [x] Полностью переведены: `CallPanel`, `CallChatPanel`, `AudioVideoSettings`, экран входа, окно/навигация, присутствие, уведомления/звуки, композер, основные подписи чата
- [x] `npx tsc --noEmit` — 0 ошибок, `npm run build` успешно, полнота `en`-словаря проверяется компилятором
- [x] Stage 2.2: тосты/`announce`, подписи оболочки/деталей, локалезависимые `formatBytes`, `formatMessageTime`, `formatMessageDate`; пересчёт времени сообщений при смене языка
- [ ] Остаются ошибки Tauri/Rust русскими строками, декоративный бренд-копирайт, подтверждение удаления и часть aria; далее этап 3 — локальное хранилище/синхронизация


## OpenCord 2.0 — этап 3, пакет 3.1 (локальный кэш истории)
See `docs/PACKAGE-2.0-STAGE3.1.md`.
- [x] Rust-модуль `storage.rs`: JSON-кэш в `app_data_dir()/cache/`, атомарная запись через `.tmp` + rename, явная ошибка повреждённого кэша
- [x] Tauri-команды `local_history_save(cache)` / `local_history_load()` с DTO ответа `messages_direct`; зарегистрированы в `generate_handler!`
- [x] Клиент сохраняет переписку после успешной загрузки и с дебаунсом 500 мс при изменениях; при ошибке `messages_direct` показывает последний кэш вместо пустого экрана
- [x] `npx tsc --noEmit` 0 ошибок, `npm run build` OK, Tauri `cargo check`/`cargo test` — 8 passed; Tauri release пересобран
- [ ] Ограничения: `auth_restore` требует сеть при запуске, кэшируется только история (без вложений/реакций/квитанций), нет outbox/офлайн-очереди и шифрования локального файла — Stage 3.2+


## OpenCord 2.0 — этап 3, пакет 3.2 (outbox / офлайн-очередь)
See `docs/PACKAGE-2.0-STAGE3.2.md`.
- [x] Rust `OutboxEntryDto` + команды `local_outbox_save`/`local_outbox_load` (файл `cache/outbox.json`, атомарная запись)
- [x] `send()` при сетевой ошибке кладёт сообщение в outbox с тем же `clientId` (идемпотентность D5), очищает черновик и показывает pending-сообщение «Отправляется…» (пунктирный пузырь) в основном чате и чате звонка
- [x] Outbox сохраняется с дебаунсом 200 мс, загружается при входе; pending-сообщения мержатся в историю, не попадая в `history-cache.json`
- [x] `flushOutbox()` при WS `connected`, `online`, `focus`: последовательная идемпотентная отправка, замена pending на серверное сообщение, удаление из очереди, защита от параллельного flush; сетевые ошибки останавливают цикл до следующего триггера
- [x] `npx tsc --noEmit` 0 ошибок, `npm run build` OK, Tauri `cargo check`/`cargo test` — 8 passed; Tauri release пересобран
- [ ] В очередь идут только текст/ответы; вложения, редактирование/удаление офлайн, фоновый таймер и шифрование локальных файлов — вне пакета; двухклиентный тест офлайн→reconnect пропущен по указанию пользователя


## OpenCord 2.0 — этап 3, пакет 3.3 (reconnect-синхронизация и фоновый outbox)
See `docs/PACKAGE-2.0-STAGE3.3.md`.
- [x] `reconcileMessageActions()` при каждом WS `connected`/reconnect перезапрашивает реакции всех сообщений и квитанции своих сообщений; пропущенные действия восстанавливаются без перезапуска
- [x] `messagesRef` для актуального списка, вызов reconcile вместе с `refreshHistory`/`refreshPresence`
- [x] Фоновый таймер outbox каждые 15 с при авторизованном пользователе и непустой очереди; учитывает `wsConnectedRef`/`outboxBusyRef`, очищается при выходе/опустошении
- [x] `npx tsc --noEmit` 0 ошибок, `npm run build` OK; Tauri release пересобран; Rust не менялся (сервер 12 passed, Tauri 8 passed)
- [ ] Нет серверного курсора/пакетного endpoint действий и пагинации в UI; reconnect-нагрузка при большой истории — возможная оптимизация; двухклиентный тест пропущен


## OpenCord 2.0 — этап 4, пакет 4.1 (идентичность устройства)
See `docs/PACKAGE-2.0-STAGE4.1.md`.
- [x] Миграция `20261224000000_device_identity`: таблица `devices` (`device_key`, имя, last_seen, revoked_at) и `sessions.device_id`
- [x] Сервер: login upsert устройства по заголовкам `x-opencord-device-id`/`x-opencord-device-name` и привязка сессии к `device_id`; `GET /devices` (список, `current`), `DELETE /devices/{id}` (отзыв устройства + удаление presence-соединений + отзыв всех его сессий)
- [x] Tauri: `device.json` в app data (стабильный UUID установки), устройство-заголовки в `auth_login`, команды `device_identity_get`, `devices_list`, `device_revoke`
- [x] Сервер — 13 passed (11 unit +2 main), Tauri — 8 passed; миграция dry-run на production-БД (ROLLBACK, таблицы нет); выложено на VPS: миграция `20261224000000|t`, `devices` создана, backend healthy, образ `sha256:a923245c0a94…`, откат-образ `pre-d41-20261223`
- [ ] React-UI списка устройств/отзыва и криптографические ключи устройства/E2EE — следующие пакеты Stage 4/5


## OpenCord 2.0 — этап 4, пакет 4.2 (UI устройств + привязка текущей сессии)
See `docs/PACKAGE-2.0-STAGE4.2.md`.
- [x] Раздел «Устройства» в настройках: список из `devices_list`, текущее устройство, дата активности, «Отозвано», кнопка «Отозвать» с подтверждением/загрузкой/ошибкой, ключи ru/en и стили
- [x] `auth_restore` в Tauri отправляет device-заголовки; `/auth/me` upsert’ит устройство и привязывает уже существующую сессию к `device_id` без повторного входа
- [x] `npx tsc --noEmit` 0 ошибок, сервер 13 passed, Tauri 8 passed; Tauri release пересобран
- [x] Сервер (`auth.rs`) выложен на VPS после бэкапа и с тегом отката `pre-d42-20261223` (без миграций) — см. package notes
- [ ] Криптографические ключи устройства/E2EE (Stage 5); двухклиентный сценарий отзыва не проверялся вживую


## OpenCord 2.0 — этап 7, пакет 7.1 (стикеры поверх демонстрации)
See `docs/PACKAGE-2.0-STAGE7.1.md`.
- [x] Сервер: `sticker` в `ALLOWED` сигналов `calls.rs` (доставка через существующий `call.signal`, без БД)
- [x] Клиент: каталог emoji, палитра в окне звонка, отправка только при `connected`, rate limit 5/10 с, нормализованные координаты 0.08…0.92, размер 24…80px, максимум 8 активных, автоисчезновение 4 с, очистка при завершении звонка
- [x] Отдельный overlay `.sticker-overlay` над видеоплиткой (не входит в MediaStream), чекбокс «Принимать стикеры», сохранение настройки в localStorage; ключи ru/en и CSS-анимация
- [x] `npx tsc --noEmit` 0 ошибок, `npm run build` OK, сервер 13 passed; Tauri release пересобран; сервер выложен после бэкапа/тега отката, `/health/ready` = ready, новый образ `sha256:e6b668b5be0b…`
- [ ] Нет серверного rate limit для `sticker`, пользовательских изображений/анимаций, per-contact разрешений и офлайн-очереди стикеров; двухклиентная проверка пропущена


## OpenCord 2.0 — этап 3, пакет 3.4 (офлайн-запуск: кэш профиля)
See `docs/PACKAGE-2.0-STAGE3.4.md`.
- [x] `user-cache.json` сохраняется после успешных `auth_login`/`auth_restore`
- [x] При сетевой ошибке `GET /auth/me` `auth_restore` возвращает кэшированный профиль (токен всё ещё должен быть в Windows Credential Manager; 401 по-прежнему удаляет токен и не использует кэш)
- [x] После офлайн-входа React показывает кэш истории (3.1), outbox повторяется при восстановлении связи (3.2/3.3)
- [ ] Кэш профиля/истории/очереди не зашифрован at-rest; при 5xx fallback не применяется; офлайн-сценарий вживую не проверялся


## OpenCord 2.0 — этап 5, пакет 5.1 (шифрование локальных данных at-rest)
See `docs/PACKAGE-2.0-STAGE5.1.md`.
- [x] `ring` ChaCha20-Poly1305 AEAD; формат `OCE1` + случайный nonce + ciphertext/tag; ключ 256 бит в Windows Credential Manager (`local-cache-key`)
- [x] Шифрование применяется ко всем `storage::save_json/load_json`: `history-cache.json`, `outbox.json`, `user-cache.json`; legacy plaintext читается и перешифровывается при следующем сохранении
- [x] Повреждённый шифротекст/недоступный keyring → явная ошибка, без тихого plaintext-fallback
- [ ] Это не E2EE на сервере; нет ротации ключа/безопасного затирания и автотестов шифрования (keyring); офлайн-сценарий вживую не проверялся


## OpenCord 2.0 — этап 3, пакет 3.5 (пагинация истории в UI)
See `docs/PACKAGE-2.0-STAGE3.5.md`.
- [x] Tauri `messages_history(before)` → `GET /messages?limit=50&before=…`; вызовы refreshHistory с `{ before: null }`
- [x] Кнопка «Загрузить ещё / Load older» в основном чате; `loadOlderHistory()` мержит старые сообщения, подтягивает реакции/квитанции, обновляет `hasMoreHistory`, показывает «Загрузка…»
- [x] Ключ `chat.loadOlder`, CSS `.load-older-button`; `tsc` 0 ошибок, Tauri release пересобран, сервер не менялся (13 passed)
- [ ] Нет кнопки в чате звонка; строгий курсор `created_at < before` может терять сообщения с одинаковым временем; пагинация вживую не проверялась


## OpenCord 2.0 — этап 7, пакет 7.2 (серверный лимит стикеров)
See `docs/PACKAGE-2.0-STAGE7.2.md`.
- [x] `AppState.sticker_limiter` (RateLimiter, 20 сигналов `sticker` / 10 с на отправителя); `calls::signal` возвращает 429 при превышении до рассылки, остальные сигналы не затрагиваются
- [x] `server` 13 passed; VPS: бэкап `20261222T224250Z`, откат-образ `pre-s72-20261223`, образ пересобран и выложен
- [ ] Лимит in-memory на процесс (не распределённый); двухклиентная проверка 429 не выполнялась


## OpenCord 2.0 — этап 2, пакет 2.3 (локализация ошибок Tauri/Rust)
- [x] `localizeError(raw)` в `src/localization/index.ts`: словарь частых ошибок Tauri/Rust ru→en + паттерны HTTP-ошибок; для ru возвращает исходную строку
- [x] Применено в `announce` (тосты), `authError`, `messagesError` основного чата и чата звонка; детекция «Сессия истекла» работает для обоих языков
- [ ] Ошибки WebRTC/устройств из `useVoiceCall.ts` и нестандартные строки сервера остаются русскими; для полного решения нужны коды ошибок


## OpenCord 2.0 — этап 5, пакет 5.2 (модель угроз и архитектура E2EE — дизайн)
See `docs/E2EE_THREAT_MODEL.md`.
- [x] Модель угроз STRIDE, trust boundaries, криптографическая архитектура (X25519/Ed25519/HKDF/ChaCha20-Poly1305, X3DH + Double Ratchet, шифрование вложений), поэтапная миграция 5.3–5.6 и риски
- [x] Явно зафиксировано: E2EE ещё НЕ реализовано, сервер хранит plaintext, локальный ключ кэша (5.1) нельзя использовать как ключ E2EE
- [ ] Открытые вопросы владельцу продукта (метаданные, синхронизация истории/новые устройства, бэкап ключей, TOFU/верификация); код E2EE — только после их решения


## OpenCord 2.0 — этап 5, пакет 5.3 (криптографическая идентичность устройства)
See `docs/PACKAGE-2.0-STAGE5.3.md`.
- [x] Tauri генерирует Ed25519 PKCS#8 (`ring`), приватный ключ — только в зашифрованном `device-signing-key.json` (ChaCha20-Poly1305 + keyring), публичный base64 отправляется в `x-opencord-device-public-key` для login/restore/devices
- [x] Миграция `20261225000000_device_public_keys` (`devices.public_key`, `public_key_updated_at`); валидация 32-байтного base64, единый `upsert_current_device`, `publicKey` в `GET /devices`, unit-тест
- [x] Сервер 13 passed, Tauri 8 passed; миграция dry-run; сервер выложен с бэкапом/тегом отката, Tauri release пересобран
- [ ] Это лишь публичный ключ устройства; E2EE/prekeys/ratchet/safety number ещё не реализованы; UI отпечатка ключа — позже
- [x] UI настроек показывает сокращённый отпечаток публичного ключа устройства (`settings.deviceKey`, полный ключ в `title`)


## OpenCord 2.0 — гигиена D17 (пакет 1.7)
- [x] Удалены неиспользуемая зависимость `tauri-plugin-opener` из `src-tauri/Cargo.toml` (lock обновлён) и мёртвый компонент `src/components/call/CallDeviceSettings.tsx` (нигде не импортировался)
- [x] `cargo check`/`cargo test --locked` (8 passed) и `npm run tauri build -- --no-bundle` (exit 0) после изменений
- [x] Честные формулировки приватности: вместо «Private connection / Приватность по умолчанию» UI показывает «TLS-соединение с сервером» и предупреждение, что сообщения хранятся на сервере, а E2EE пока не включён
- [x] Stage 10: `docs/RELEASE_READINESS_2.0.md` — оценка по §24, **NO-GO** для 2.0
- [x] Stage 9.1: `scripts/loadtest.mjs` + baseline `/health/ready` (5×3 c: 259 запросов, 86.3 RPS, 0 ошибок, p50 37.2 мс, p95 53.2 мс) — `docs/STAGE9_LOADTEST_BASELINE.md`; это только health-smoke, не полные performance-тесты
- [x] Кнопка «Очистить локальные данные» в настройках → Tauri `local_cache_clear` (история, outbox, профиль, ключ устройства; серверные данные не трогаются)
- [x] Stage 5.4 — файловый план подписанных prekey bundles: `docs/NEXT_STAGE_5.4_PLAN.md` (миграция, Tauri X25519/Ed25519, endpoints, критерии выхода); реализация не начата
- [x] Остаток локализации: дата последней активности устройства форматируется по выбранному языку (`Intl.DateTimeFormat('ru-RU'|'en-US')`), а не системной локали
- [x] Stage 5.4: миграция `20261226000000_device_prekeys`, Tauri X25519 signed prekey + 20 OTP (приватные — в зашифрованном `device-prekeys.json`), Ed25519-подпись, `prekeys_publish` после login/restore; сервер `POST /devices/prekeys` (проверка подписи), `GET /devices/{id}/prekey-bundle` (одноразовая выдача OTP); тесты/сборка/выкладка
- [ ] X3DH-согласование, Double Ratchet, шифрование сообщений/вложений, safety number (5.5–5.6) — ещё не начаты
- [x] Tauri-команда `peer_prekey_bundle(device_id)` — получение подписанного X25519 bundle собеседника через `GET /devices/{id}/prekey-bundle` (endpoint 5.4), DTO с OTP; пока без потребителя в UI/сессии
- [x] Исправление контракта 5.4: `deviceKey` в bundle DTO (сервер+Tauri) и Tauri `peer_prekey_verify` — проверка Ed25519-подписи signed prekey перед использованием (сервер пересобран/выложен с бэкапом и тегом `pre-d54b-20261223`)
- [x] Unit-тест `prekey_verify_tests` (валидная подпись true; подмена подписи/device_key/длины false); Tauri 9 passed
- [x] Stage 5.5a: Rust `src-tauri/src/e2ee.rs` — X3DH derive (`initiator_shared_secret`/`responder_shared_secret`, X25519+HKDF-SHA256, DH4 только при OTP) и ChaCha20-Poly1305 `encrypt_message`/`decrypt_message` с AAD; 3 unit-теста (с OTP, без OTP/tamper, AEAD roundtrip/AAD/tamper), Tauri **12 passed**
- [ ] E2EE-ядро ещё не подключено к сообщениям/React/Tauri-командам: сервер хранит plaintext; нет X25519 identity key в bundle, состояния сессий и UI-индикатора
- [x] Stage 5.5b: X25519 identity key устройства — `DevicePrekeys.identity_private/public` (шифрованный `device-prekeys.json`, генерация для старых кэшей), публикация `identityKeyPublic`; миграция `20261227000000_prekey_identity` (`devices.x25519_identity_public`), серверный publish/bundle DTO `identityKeyPublic`, Tauri DTO + валидация в `peer_prekey_verify`; 12 Tauri tests, сервер 13, деплой/бэкап/тег
- [ ] E2EE всё ещё не подключён к отправке/приёму сообщений: X3DH-ядро есть, но нет команд установления сессии, состояния сессий, AEAD-конверта сообщений и UI-индикатора
- [x] Stage 5.5c: формат E2EE-конверта сообщения `OCE2E1:` + JSON `{v,n,c}` (`encrypt_envelope`/`decrypt_envelope`), AAD `opencord-msg-v1|<conversation_id>|<sender_device_id>`, случайный nonce, legacy plaintext → `Ok(None)`; тест roundtrip/binding/tamper — Tauri **13 passed**
- [ ] E2EE-конверт ещё не подключён к `messages_send`/`messages_direct`/`messages_history`, WS-событиям и React
- [x] Stage 5.5d: E2EE подключён к Tauri-сообщениям — `messages_send`/`messages_edit` шифруют текст в `OCE2E1:` конверт, `messages_direct`/`messages_history`/`messages-created` WS расшифровывают; `e2ee-sessions.json` (шифрованный), X3DH-сессия по `/devices/conversation/{id}/bundle`, handshake в каждом конверте; `messages_history` принимает `conversationId` из React
- [ ] Нет Double Ratchet (статический X3DH shared key + случайный nonce на сообщение), шифрования вложений, метаданных реакций/ответов, поддержки нескольких устройств получателя, UI-индикатора и автотестов установления сессии
- [x] Reply-превью E2EE: `reply_to_content` с префиксом `OCE2E1:` расшифровывается существующей сессией (`decrypt_reply_preview`), иначе показывается «🔒 Зашифрованный ответ»; Tauri 13 passed, release пересобран
- [x] UI-формулировки: `composer.footnotePrivate` → «ТЕКСТ E2EE · ВЛОЖЕНИЯ НЕ ШИФРУЮТСЯ / TEXT E2EE · ATTACHMENTS NOT ENCRYPTED», `chat.privateConnectionHint` описывает шифрование текста и отсутствие шифрования вложений/реакций/метаданных
- [x] Stage 5.5e: в `e2ee.rs` — `directional_chains(shared, initiator)` (HKDF цепочки A/B, зеркальные для сторон) и `chain_step(chain)` (HMAC-SHA256 message key + next chain key), 2 unit-теста — Tauri **15 passed**
- [ ] Цепочки ещё не интегрированы в `OCE2E1:`-конверты/сессии (сейчас статический shared key + random nonce)
- [x] Stage 5.5f: `e2ee::safety_number(user_a, identity_a, user_b, identity_b)` — 60-значный Signal-style код (12 групп по 5 цифр) из SHA-256 двух identity-ключей и user id, независим от порядка аргументов; unit-тест (16 Tauri tests)
- [ ] Safety number не подключён к UI/получению peer identity key (команда/экран верификации)
- [x] Stage 5.5g: Tauri-команда `conversation_safety_number(conversation_id)` — получает и проверяет peer bundle, объединяет свой Ed25519 identity key/user id из `/auth/me` с ключом/`userId` собеседника, возвращает `{code,peerUserId,peerDeviceId,peerPublicKey}`; UI пока не показывает
- [ ] Safety number UI и endpoint идентичности без расхода OTP — позже
- [x] Stage 5.5h: UI safety number — кнопка-щит в боковой панели, модалка «Код безопасности / Safety number» с загрузкой, 60-значным кодом (12 групп), ошибкой и пояснением; ключи ru/en, CSS `.safety-code`; `tsc --noEmit` 0 ошибок, Tauri release пересобран
- [ ] Endpoint идентичности без расхода OTP не добавлен: каждый показ кода расходует один one-time prekey
- [x] Stage 5.5i: `GET /devices/conversation/{id}/identity` — peer identity keys (Ed25519/X25519, user/device id) только для участника переписки, без OTP; Tauri `conversation_safety_number` переведён на него, UI-пояснение обновлено; деплой VPS + Tauri release
- [x] Stage 5.5j: `e2ee::root_ratchet(root_key, dh_output)` — HKDF-SHA256 root/chain step (`opencord-dh-ratchet-v1` / `opencord-dh-chain-v1`), 2 независимых 32-байтных вывода, unit-тест; Tauri **17 passed**
- [ ] root_ratchet/DH-step ещё не интегрированы в сессии/конверты (нет ratchet header dh public key)
- [x] Stage 5.5k: key-change detection в Tauri — `peer_public_key` в `E2eeSessionRecord`; при существующей сессии Ed25519 identity key сверяется через `/devices/conversation/{id}/identity`, изменение → fail-closed «Ключ безопасности собеседника изменился…»; пустое поле дозаполняется; responder-сессия заполняет при следующей отправке
- [ ] Нет UI-предупреждения о смене ключа и кнопки сброса сессии/повторной сверки; multi-device по-прежнему не поддержан
- [x] Stage 5.5l: `e2ee_reset_session(conversation_id)` (удаляет запись сессии из шифрованного `e2ee-sessions.json`) + кнопка «Сбросить E2EE-сессию» в модалке safety number с confirm/alert; ключи `safety.reset*` ru/en; следующий `messages_send` заново получит peer bundle и создаст сессию
- [x] Stage 5.5m: `e2ee::SymmetricRatchet` — состояние отправки/приёма (directional chains, `next_send_key`, `receive_key`, счётчики, skipped keys до 500, out-of-order); 2 unit-теста — Tauri **19 passed**
- [ ] `SymmetricRatchet` ещё не подключён к `E2eeSessionRecord`/`OCE2E1:`-конвертам; отправка/приём по-прежнему на статическом shared key
- [x] Stage 5.5n: `SymmetricRatchet` подключён к сессиям и конвертам — `E2eeSessionRecord.ratchet` (snapshot), `shared_key` очищается для новых ratchet-сессий, старые статические сессии апгрейдятся при следующей отправке (fresh bundle, старый ключ в `legacy_shared_key`); исходящие `s`/AAD seq, входящие `receive_key(seq)` (skipped keys), свои сообщения — `sent_keys` (до 1000), legacy-конверты без `s` расшифровываются старым ключом; Tauri **20 passed**, release пересобран
- [ ] DH-ratchet step и double ratchet (новый DH на цепочку) не интегрированы; reply-превью для ratchet-конвертов пока плейсхолдер (legacy-превью работает)
- [x] Stage 5.5o: `e2ee::DoubleRatchet` — X3DH initiator/responder, signed prekey как начальный ratchet key, DH-step на новый peer ratchet key (`root_ratchet`), ротация своего keypair, header `(ratchetPub, prev_count, seq)`, skipped keys; 2 теста (двусторонний обмен с ротациями, out-of-order в цепочке) — Tauri **22 passed**
- [ ] `DoubleRatchet` ещё не подключён к `E2eeSessionRecord`/`OCE2E1:`-конвертам: там остаётся `SymmetricRatchet`; нужна сериализация snapshot, поля `dh/pub/pn` в envelope и хранение signed prekey private для ответчика
- [x] Stage 5.5p: `DoubleRatchet` интегрирован в сессии и конверты — `E2eeSessionRecord.double_ratchet` snapshot (сериализация base64), при отправке старые symmetric/static-сессии апгрейдятся на DR (fresh bundle, signed prekey как начальный ratchet key); исходящий envelope `dr:2,r,pn,s`, AAD `|seq|r|pn`; входящий `receive(r,pn,seq)` (DH-step + skipped keys), свои — `sent_keys` с `ratchet_pub`; legacy `ratchet`/`legacy_shared_key` сохраняются для старых конвертов; Tauri **23 passed**, release пересобран
- [ ] Проверок живой двусторонней переписки нет; reply-превью DR-сообщений пока плейсхолдер; вложения/реакции/метаданные plaintext; multi-device не поддержан
- [x] Stage 5.5q: reply-превью DR-сообщений — при неудаче расшифровки ключом сессии Tauri ищет расшифрованный оригинал по `replyToMessageId` в локальном `history-cache.json` и показывает его текст; иначе «🔒 Зашифрованный ответ»
- [x] Stage 5.5r: responder-сессии (symmetric и DR) сразу заполняют `peer_device_id` (row id) и `peer_public_key` из `/devices/conversation/{id}/identity` (`optional_conversation_identity`), так что key-change detection работает и для ответной стороны; fallback — `wire.d`/старый ключ
- [x] Stage 5.5s: receive-side identity key check при создании responder-сессии (symmetric/DR) — если сохранённый `peer_public_key` непустой и отличается от Ed25519 ключа из identity endpoint, конверт не расшифровывается/сессия не заменяется, показывается placeholder (fail-closed)
- [x] Stage 5.5t: E2EE вложений — Tauri шифрует файл/изображение из буфера ChaCha20-Poly1305 (случайный ключ 32B, формат `OCF1`+nonce+ct), сервер принимает blob по `x-opencord-encrypted:1` без magic-проверки; ключ доставляется получателю в E2EE-сообщении-маркере `OCATT1:` (редактирование сообщения вложения), сохраняется в шифрованном `e2ee-attachment-keys.json`; preview/download расшифровывают файл по attachment id; UI-формулировки обновлены
- [ ] Ограничения E2EE вложений: файл целиком в памяти (лимит 100 MiB − 64 Б), стартовая серверная строка `📎 encrypted-file` кратко видна до E2EE-edit; размер файла и метаданные сообщений plaintext; legacy-файлы читаются как раньше; живой двусторонний сценарий не проверялся
- [x] Тест E2EE вложений `attachment_crypto_tests::attachment_roundtrip_and_tamper_detection` — roundtrip, отсутствие plaintext в ciphertext, ошибка при подмене байта/неверном ключе/коротком файле; Tauri **24 passed**
- [x] Stage 5.5u: метаданные имён/MIME зашифрованных вложений — сервер получает generic `encrypted-file` + `application/octet-stream`; реальные `filename`/`mimeType` в E2EE-маркере `OCATT1:` и шифрованном `e2ee-attachment-keys.json`; `attachments_list` подменяет `originalFilename`/`mimeType` из локальной записи (legacy без записи не меняется)
- [x] Stage 5.5v: Tauri `e2ee_session_status(conversation_id)` → `{protocol: double-ratchet|symmetric-ratchet|legacy-static|none}`; модалка safety number показывает протокол сессии (ключи `safety.protocol*` ru/en)
- [x] Stage 8.1: `src-tauri/src/updates.rs` — `UpdateManifest`, `manifest_signing_payload` (`opencord-update-v1|version|sha256|url|pubDate|notes`), `verify_and_check(current, manifest, public_key_b64)` (Ed25519 через `ring`, semver-сравнение, `UpdateCheck`), Tauri-команда `verify_update_manifest`; 3 unit-теста (валидная подпись/новая версия, подмена/неверный ключ, парсер версий) — Tauri **27 passed**, release пересобран
- [ ] Stage 8 не завершён: нет updater-плагина/скачивания/установки, манифест-эндпоинта/ключа подписи, UI-вкладки обновлений и подписанных релизных артефактов; live-проверки отложены по решению пользователя
- [x] Stage 8.2: Tauri `check_updates` читает `OPENCORD_UPDATE_MANIFEST_URL`/`OPENCORD_UPDATE_PUBLIC_KEY` (HTTPS/loopback), скачивает JSON манифеста через `http_client`, проверяет подпись и semver против версии приложения; UI-модалка «Обновления» (кнопка Download в rail, check/loading/error/available/up-to-date, notes/sha256/url); ключи ru/en
- [ ] Установка обновлений всё ещё не реализована: нет Tauri updater, скачивания/проверки SHA-256/запуска установщика, публикации подписанных релизов; UI показывает только результат проверки
- [x] Stage 8.3: Tauri `download_update` — повторно проверяет подписанный манифест (`check_updates`), требует HTTPS, скачивает байты, сверяет SHA-256 через `ring::digest::SHA256` с манифестом, сохраняет `app_data_dir/updates/OpenCord-<version>.exe`; UI-кнопка «Скачать обновление» + путь/ошибка, установка вручную
- [ ] Нет автоматического запуска установщика/перезапуска приложения, Tauri updater plugin, публикации/подписанных релизов; живая проверка отложена
- [x] Stage 8.4: Tauri `launch_update_installer(path)` запускает только `.exe` внутри `app_data_dir/updates` (canonicalize + prefix check), иначе ошибка; UI-кнопка «Запустить установщик» после скачивания + alert; ключи `updates.runInstaller`, `updates.installerStarted`
- [ ] Установщик запускается вручную, приложение не завершается/не перезапускается автоматически; Tauri updater plugin и подписанные релизы/публикация всё ещё не реализованы
- [x] Stage 5.5w (security): `DevicePrekeys.published` — новые OTP/signed-prekey публикуются один раз после успешной отправки (`prekeys_publish_inner`), при повторном login/restore повторно не отправляются (раньше сервер сбрасывал `used_at` уже израсходованных OTP); старые файлы без поля считаются опубликованными
- [ ] Нет ротации/пополнения исчерпанных OTP: после 20 handshake-расходов новые OTP не генерируются автоматически (bundle продолжает работать по signed prekey без OTP)
- [x] Stage 5.5x: сервер `GET /devices/prekeys/status` (availableOtp); Tauri при `published=true` проверяет остаток и при `<5` генерирует 20 новых OTP с возрастающими key_id, переносит старые в `archived_one_time` (до 200, используются для расшифровки in-flight handshake), публикует новый набор; при `published=false` публикация первого набора как раньше
- [ ] Ротация signed prekey и синхронизация OTP между устройствами не реализованы; архив ограничен 200 ключами
- [x] Stage 8.5: `quit_for_update` — после alert о запуске установщика UI вызывает Tauri-команду завершения приложения (`app.exit(0)`), чтобы установщик мог заменить файлы; ключ `updates.installerStarted` уточняет, что приложение закроется
- [x] Stage 8.6: release workflow подписи — `scripts/generate_update_key.mjs` (Ed25519 PKCS#8 PEM вне репозитория + publicKeyBase64 для `OPENCORD_UPDATE_PUBLIC_KEY`), `scripts/sign_update_manifest.mjs` (та же canonical-строка, что Rust), npm scripts `update-keygen`/`update-sign`; локальный тест: ключ→манифест→Node `verify` = true
- [x] Stage 8.7: `npm run tauri build` (bundler targets all) успешно собрал настоящие Windows-артефакты 0.1.0 — NSIS 2.62 MiB (`94a1adfa…`) и MSI 3.67 MiB (`22415131…`); хэши/пути/инструкция — `docs/RELEASE_ARTIFACTS.md`; бинарники не коммитились, не подписаны/не опубликованы, установка не проверялась
- [x] Stage 6.1 (safety core): `src-tauri/src/remote_control.rs` — `RemotePermissions` (view/mouse/keyboard/files независимо), `RemoteControlSession` (Requested→Active/Denied/Stopped), grant только непустым подмножеством запрошенного, отказ/stop/автостоп при конце звонка или демонстрации, sequence-проверка входящих и исходящих команд (replay/reorder отклоняются); 5 unit-тестов, Tauri **32 passed**
- [ ] Stage 6 не подключён: нет серверных signal-типов/UI согласия/индикатора/логирования, нет реальной передачи команд ввода в Windows (SendInput и т.п.), нет интеграции с демонстрацией экрана; только проверенная модель разрешений
- [x] Stage 6.2: сервер разрешил `call.signal` типы `remote_request/remote_consent/remote_stop/remote_input`; React-протокол согласия в звонке — кнопка «Запросить удалённое управление», окно владельца с независимыми чекбоксами view/mouse/keyboard/files и «Разрешить выбранное/Отклонить», обработка `remote_consent`/`remote_stop`, индикатор активного сеанса и «Остановить», сброс при завершении звонка; ключи ru/en и CSS
- [ ] Реальная передача ввода в ОС (`SendInput`) и исполнение `remote_input` НЕ реализованы (события игнорируются); нет журналирования сеансов, защиты команд ключом/sequence на проводе, автостопа при завершении демонстрации экрана, подтверждения личности управляющего
- [x] Stage 6.3: локальный журнал сеансов `remote-control-log.json` (шифрованный storage, до 300 записей) — Tauri `remote_control_log(event,peerId,permissions)` события request/consent_granted/consent_denied/stop/auto_stop/input_ignored; React пишет request/grant/deny/stop, auto_stop при завершении звонка и при `active-owner + !screenSharing` (владелец перестал демонстрировать экран → remote_stop), `remote_input` логируется как input_ignored; файл добавлен в local_cache_clear
- [ ] Автостоп на стороне контроллера при удалённом окончании шаринга не реализован; журнал только локальный (не выгружается/не просматривается в UI)
- [x] Stage 6.4: Windows SendInput примитивы в `remote_control.rs` (`windows-sys 0.61`, feature KeyboardAndMouse): `mouse_move_input`, `mouse_button_input`, `mouse_wheel_input`, `key_input` (VK + KEYEVENTF_KEYUP), guarded `send_mouse_move/button/wheel/key` → `SendInput`; тест кодирования INPUT (33 Tauri tests). Модуль пока не вызывается из Tauri-команд/React — сетевой ввод не подключён
- [x] Stage 6.5: Tauri `RemoteInputManager` (in-memory Mutex session) + команды `remote_input_begin/grant/deny/stop/call_ended/execute(seq, action)`; execute проверяет active/permission/sequence через `RemoteControlSession::authorize_input` и только затем вызывает `execute_input_action` (Windows SendInput); `RemoteInputAction` serde tag camelCase; команда manage-состояние зарегистрировано; Tauri **33 passed**, release пересобран
- [ ] React пока НЕ вызывает remote_input_begin/grant/deny/stop/execute (дублирует состояние в JS); захват мыши/клавиатуры на экране контроллера и отправка remote_input не реализованы — реальный ввод через UI всё ещё не идёт
- [x] Stage 6.6: end-to-end подключение — React вызывает `remote_input_begin/grant/deny/stop/call_ended`, прозрачный `.remote-input-surface` на экране контроллера отправляет `remote_input {seq,action}` (mouse move/button/wheel, key down/up с keyToVk), владелец выполняет `remote_input_execute` (Tauri validate active/permission/seq → SendInput); `remote_input` логируется `input_ignored` только при отказе; permissions view/files пока без действий
- [ ] Нет rate limiting remote_input на сервере/в Tauri, координаты нормируются на весь call-stage (не только видео/экран), keyToVk покрывает основные клавиши; защита команд только TLS/WS+локальный sequence (не E2E-подпись); live не проверялось
- [x] Stage 6.7: Tauri rate limit удалённого ввода — `RemoteInputManager.rate` (окно 1 с, 400 событий/с); `remote_input_execute` после успешного `authorize_input` молча отбрасывает события сверх лимита (sequence всё равно расходуется, чтобы контроллер/владелец не рассинхронизировались) и не вызывает SendInput
- [ ] Серверный rate limit remote_input/журнал на сервере всё ещё отсутствуют; лимит Tauri локальный и не сообщает контроллеру о дропах
- [x] Stage 6.8: серверный rate limit `remote_input` — `AppState.remote_input_limiter` (RateLimiter 1200 сигналов / 10 с на отправителя), проверка в `calls::signal` → 429 до доставки; Tauri-лимит 400/с остаётся вторым слоем
- [ ] Обратной связи контроллеру о 429/дропах нет; серверного журнала сеансов нет; живой ввод не проверялся
- [x] Stage 6.9: Ed25519-подпись remote-сигналов — Tauri `remote_sign_signal(payload)` (ключ устройства) и `remote_verify_peer_signal(conversationId,payload,signature)` (Ed25519 по identity peer + сверка с `peer_public_key` E2EE-сессии); React оборачивает payload в `{body,signature}` и подписывает canonical `opencord-remote-v1|callId|conversationId|fromUserId|signalType|body`; входящие unsigned/невалидные remote_* отклоняются; consent/stop/input используют подписанные сигналы
- [ ] Canonical-строка/подпись проверяются на стороне Tauri, но сервер по-прежнему видит body remote_input/содержимое remote consent (не шифруется); нет серверного журнала аудита сеанса, обратной связи по 429
- [x] Stage 4.3/14: «Отозвать другие устройства» в настройках — `revokeAllOtherDevices()` последовательно вызывает существующий `device_revoke` для всех не-current не-revoked устройств после confirm, затем `loadDevices()`; кнопка disabled если других нет; ключи `settings.revokeOthers*` ru/en
- [x] Stage 13.1: редактирование display name — сервер `PATCH /auth/profile` (trim, 1..64, без control chars; обновляет users.display_name), Tauri `profile_update` (обновляет user-cache), форма в поповере профиля (input + «Сохранить имя», disabled при сохранении/без изменений, ошибка); ключи `profile.displayName/save` ru/en
- [ ] Профили не завершены: нет аватара, описания/bio, баннера, управления видимостью, медиа-хранилища профилей, просмотра чужого профиля (кроме имени собеседника в чате); продуктивное решение по контактам/друзьям не принято
- [x] Stage 13.2: bio и просмотр профиля — миграция `users.bio` (≤500), `PATCH /auth/profile` принимает `displayName`/`bio`, `GET /users/{id}/profile`; Tauri `profile_update(...,bio)`/`profile_get`; textarea bio в профиле и модалка профиля собеседника (Info рядом с именем)
- [ ] Нет аватара/баннера/медиа-профилей, privacy-настроек полей, друзей/контактов/регистрации; профиль собеседника доступен любому аутентифицированному пользователю
- [x] Stage 13.3: аватар — `POST /auth/avatar` (PNG/JPEG/WebP ≤2 MiB, magic-check, `storage/avatars/{user_id}`, атомарная запись), `GET /users/{id}/avatar`; Tauri `profile_avatar_upload`/`profile_avatar_get` (data URL); Avatar src в шапке/чате/popover/профиле, кнопка «Изменить аватар»
- [x] Stage 13.4: баннер — `POST /auth/banner` / `GET /users/{id}/banner` (PNG/JPEG/WebP ≤4 MiB, magic-check, `storage/banners/{user_id}`, атомарная запись); Tauri `profile_banner_upload/get` (data URL); React `ownBannerUrl/peerBannerUrl`, «Изменить баннер», `.profile-banner` в поповере и профиле собеседника
- [x] Stage 13.5: privacy профиля — миграция `20261229000000_profile_privacy` (`show_bio/show_avatar/show_banner`, default true); `PATCH /auth/profile` принимает флаги; `GET /users/{id}/profile` скрывает bio при `show_bio=false`; `GET avatar/banner` возвращают 404 чужим при скрытии (владелец видит свои); `UserDto`/`AuthUser` флаги; React чекбоксы «Показывать описание/аватар/баннер», сохранение только при изменении; `profile_update` обновляет флаги
- [x] Stage 13.6: `show_last_seen` — миграция `20261230000000_profile_last_seen`; флаг в UserDto/ProfileUpdate; серверная маскировка `lastSeenAt` → null в `/presence` списке и presence-events (`socket_connected/disconnected/revoke_session/update`) при выключенной настройке; UI-чекбокс «Показывать последнюю активность»
- [x] Stage 15.1a (backend + Tauri): миграция `friendships(user_low,user_high,requested_by,status pending|accepted|blocked)`; сервер `/users/search`, `GET /friends` (friends/incoming/outgoing), `POST /friends/request`, `/{id}/accept|decline|cancel|remove|block`; Tauri-команды `friends_overview/search/request/accept/decline/cancel/remove/block`
- [ ] UI друзей/контактов и интеграция с чатом не сделаны; блокировка пока только статус friendships (не блокирует сообщения/звонки), поиск не исключает blocked; live не проверялось
- [x] Stage 15.1b: UI друзей — кнопка Users в rail, модалка «Друзья»: поиск пользователей, результаты с «Добавить в друзья», входящие (Принять/Отклонить), исходящие (Отменить/Заблокировать), список друзей (Удалить/Заблокировать), loading/error; Tauri `friends_*` команды; ключи `friends.*` ru/en, CSS `.friends-*`/`.friend-row`
- [ ] Блокировка всё ещё не применяется к сообщениям/звонкам/поиску; дружба не гейтит переписку, нет unblock/жалоб; live не проверялось
- [x] Stage 15.1c: блокировка применяется — `friendships.status='blocked'` проверяется в `messages::send`, `attachments::upload`, `calls::signal` (BadRequest), `friends::search` исключает заблокированных; unblock UI/API всё ещё нет
- [x] Stage 15.1d: unblock — `GET /friends` возвращает `blocked` (только собственные блокировки), `POST /friends/{id}/unblock` удаляет запись где requested_by=me; Tauri `friends_unblock`; в UI секция «Заблокированные» с кнопкой «Разблокировать»
- [x] Stage 14.1: смена пароля — `POST /auth/password` (auth, проверка текущего Argon2, новый 8..128, запрет совпадения, hash_password), Tauri `password_change`, UI-модалка в профиле (current/new password, submit, ошибки/успех)
- [ ] Нет восстановления доступа/публичной регистрации; смена пароля не отзывает другие сессии и не имеет отдельного rate limit; подтверждение только текущим паролем
- [x] Stage 14.1b: смена пароля отзывает остальные сессии в той же транзакции (`UPDATE sessions SET revoked_at=now() ... AND token_hash<>current RETURNING id`) и удаляет их `presence_connections`; текущая сессия остаётся; rate limit/восстановление по-прежнему отсутствуют
- [x] Stage 14.1c: rate limits — `AppState.password_limiter` (5/300с на `password:{user_id}`, сброс после успешной смены) и `friend_request_limiter` (20/60с на `friend:{user_id}`), оба 429 `TooManyRequests`; in-memory на процесс
- [x] Stage 5.7: ротация signed prekey — `DevicePrekeys.archived_signed` (до 20), `signed_created_at`; `prekeys_publish_inner` раз в 7 дней генерирует новый signed prekey и публикует; initiator сохраняет `peer_signed_prekey_public` и передаёт `spk` в handshake; responder ищет приватный ключ в текущем/архивном (fallback текущий при пустом spk); `E2eeSessionRecord.peer_signed_prekey_public`
- [ ] Ротация signed prekey не имеет ручной команды/UI и срабатывает только при вызове publish (запуск/вход); архив 20; old-client handshake без spk после ротации с устаревшим bundle может не расшифроваться; multi-device E2EE и ротация identity key по-прежнему не реализованы
- [x] Stage 14.2: публичная регистрация — `POST /auth/register` (username 3..32 `[A-Za-z0-9_.-]`, display 1..64, password 12..128, Argon2, unique lower(username), rate limit `registration_limiter` 10/час глобально на процесс), возвращает LoginResponse; Tauri `auth_register` сохраняет токен в Credential Manager/user-cache и публикует prekeys; login-экран получил режим регистрации (display name, new-password, переключатель)
- [ ] Регистрация открыта на production без инвайтов/подтверждения; нет восстановления доступа (сброса пароля) и подтверждения критичных операций кроме текущего пароля; rate limit регистрации per-process
- [x] Stage 14.3: восстановление доступа recovery-кодами — миграция `recovery_codes(id,user_id,code_hash,used_at,created_at)`; `POST /auth/recovery-codes` (auth) создаёт 10 кодов (показываются один раз, хранится SHA-256, старые удаляются); `POST /auth/recover` (username+code+newPassword 12..128) одноразово меняет Argon2-пароль, помечает код used, отзывает все сессии/presence; Tauri `recovery_codes_generate`/`auth_recover`; login-режим «Забыли пароль?», генерация кодов в окне смены пароля
- [ ] Recovery-коды не выдаются автоматически при регистрации (нужно сгенерировать в настройках заранее); экран показывает коды один раз без копирования в файл; нет подтверждения личности кроме кода; rate limit на recover/generate использует password_limiter (5/5мин)
- [x] Stage 6.10: серверный аудит remote — миграция `remote_audit_events` (actor/peer/call/conversation/signal_type/payload/created_at, индексы), `calls::signal` пишет best-effort события remote_request/consent/stop (не remote_input), `GET /calls/remote-audit` (последние 100 для actor или peer); Tauri `remote_audit_list`; UI-модалка «Журнал удалённого управления» из профиля
- [ ] Аудит best-effort: ошибка INSERT не блокирует сигнал; remote_input не журналируется на сервере; обратной связи контроллёру о 429/дропах всё ещё нет
- [x] Stage 6.11: feedback о дропах ввода — `remote_input_execute` возвращает bool (false при Tauri rate limit), React владельца отправляет подписанный `remote_input_drop`, контроллёр показывает `remote.dropFeedback`; сервер ALLOWED дополнен `remote_input_drop` (аудит его пишет)
- [x] Stage 6.12: permission-aware UI — remote-input-surface показывается только при granted mouse/keyboard; `sendRemoteInput` дополнительно проверяет выдачу по типу (key→keyboard, иначе mouse); при granted files у контроллёра появляется «Отправить файл» → существующий attachment upload; view-only сессия не перехватывает ввод
- [ ] Режим files — это отправка файла в чат (защищённый E2EE attachment flow), а не доступ к файловой системе удалённого ПК; view использует обычный screen share; live не проверялось
- [x] Stage 8.9: авто-проверка обновлений — useEffect после входа вызывает `check_updates` (custom Ed25519 manifest flow); при available открывает окно обновления; отсутствие env-настройки тихо игнорируется; финальные NSIS/MSI 0.1.0 пересобраны после всех функций и хэши обновлены
- [ ] Нет Tauri updater plugin/авто-скачивания/авто-перезапуска и опубликованного подписанного релиза; MSI/NSIS не подписаны Authenticode и не проверены установкой; live не проверялось
- [x] Live-проверка (CUA): исправлены HTTP 500 `friends::overview` (SQL `$1ORDER`), camelCase DTO `FriendUserDto`/`PublicProfileDto`/`UserDto` (поиск друзей, профиль собеседника, флаги приватности); проверены открытие всех основных модалок, поиск пользователя, настройки, обновления (не настроены), журнал аудита
- [ ] «Код безопасности» по-прежнему показывает сырой 404, если у собеседника нет активного E2EE-устройства; live-проверки отправки сообщений/звонков/заявок в друзья не выполнялись
- [x] Live-проверка отправки: `renelwerfer` не имеет devices/ключей → bundle 404; добавлены понятные сообщения для bundle/identity 404, обновлённых подсказок update и toast при ошибке send
- [ ] Отправка сообщений `renelwerfer` заработает только после входа собеседника в обновлённый клиент (публикация device keys); сам E2EE-бандл без устройства невозможен. «Код безопасности» останется недоступен по той же причине.


## OpenCord 2.0 — пакет UI-POLISH (дизайн, модалки, свечения, иконка)
See `docs/PACKAGE-2.0-UI-POLISH.md`.
- [x] Дизайн-токены свечений (`--glow-*`, `--halo-panel`, поверхности, размеры панелей) и финальный слой `src/styles/premium.css`
- [x] Единый примитив модалок `src/components/ui/Modal.tsx` (portal, фокус-ловушка, Escape/клик по фону, блокировка скролла, pinned footer) и `src/components/modals/AppModals.tsx`; все крупные окна переведены на него
- [x] Сетка 960×640/1284×755 без жёсткого `min-width: 1284px`; правая панель на <1280 — оверлей-дровер, при узком старте свёрнута
- [x] Дозированные свечения: активный rail, CTA, focus-visible, статус/E2EE, hover-карточки, активный звонок, consent-модалка, оверлеи звонка, поповеры, toast, контекстное меню; `prefers-reduced-motion` уважается
- [x] Rail: `aria-current`/`aria-expanded`, активные состояния разделов, разделитель; в правой панели — кнопка «Код безопасности»
- [x] Локализация остатков (auth-подписи, интро чата, контекстное меню, форма правки, подтверждение удаления, E2EE-ошибки); ru/en по 369 ключей
- [x] Нативные confirm/alert в настройках A/V заменены встроенным подтверждением
- [x] Новая иконка: SDF-рендер «открытого шнура» (ember→magenta дуга + мятная точка), перегенерированы PNG/ICO/ICNS/Store/favicon
- [x] `npx tsc --noEmit` — 0 ошибок; esbuild-бандл фронтенда и postcss-разбор CSS проходят
- [ ] `cargo test`, `npm run tauri build`, живая проверка в WebView2 (960×640, все модалки, клавиатура) — не выполнялись в этой сессии; версия 0.1.0, релиз 2.0 по-прежнему NO-GO

## OpenCord 0.2.0 — multi-device E2EE, real-time друзья, remote control, канал обновлений (24.12.2026)
- [x] Multi-device E2EE (fan-out): сервер `GET /devices/conversation/{id}/roster` (активные устройства обоих участников переписки, peers первыми, без OTP, только для участника); Tauri хранит per-device DR-сессии по `(conversation_id, peer_device_key)` с адопцией legacy-записей; исходящее сообщение — конверт `OCMDE1:` (content key шифруется один раз, оборачивается `OCE2E1:` на каждое чужое устройство, свои соседние и своё); одиночный peer-девайс без своих соседей → прежний `OCE2E1:` (совместимость с 0.1.0); fallback на legacy-путь при 404/405 roster-маршрута (старый сервер); ключ смены ключа сверяется по peer-устройствам; unit-тесты `multi_envelope_roundtrips_and_rejects_tampered_content`, `device_ratchets_are_independent_per_target`; Tauri **36 passed** до remote-правок, 38 после
- [x] Deploy 24.12.2026: серверные изменения (roster, real-time друзья, аудит remote_input, screen_state) задеплоены на VPS (образ `opencord-backend:latest` = `b1b2add1adbe`, rollback-тег `pre-md0-20261223T221447Z`, backup `20261223T221448Z`, новых миграций нет); `/updates/` выложен в Caddy (манифест 0.2.0 + NSIS, подпись проверена, оба 200)
- [ ] Живой двухклиентный/двухдевайсный прогон multi-device E2EE, WS-события друзей и remote control не выполнялись; установка 0.1.0 → 0.2.0 поверх существующей версии не проверялась
- [x] Друзья real-time: серверный `friend_events` broadcast, WS-событие `friends.changed {kind, fromUserId}` для обеих сторон (request/accept/decline/cancel/remove/block/unblock), Tauri-мост `friends-changed`, React перезагружает обзор друзей и показывает локализованный тост «Новая заявка в друзья» только получающей стороне
- [x] Удалённое управление: `RemoteInputManager` хранит сессии по call id (старые вызовы без callId работают при однозначности), rate limit на звонок; мягкий сигнал `screen_state` (старт/стоп шаринга) — контроллер автоматически останавливается при окончании шаринга владельцем и при завершении звонка; серверный аудит всех `remote_*` (включая `remote_input`/`remote_input_drop`, payload ≤ 512 символов); обратная связь контроллеру: дропы ввода, 429 на сигналы, невалидная подпись — с троттлингом 4 с и ключами `call.err.*` ru/en
- [x] Локализация: ошибки `api_error` (400/404/409/413/429/5xx), update HTTP-ошибки (`update_http_error`), `localizeCallError` (~34 regex, ru/en), ru-статусы peer, `call.err.*`, `friends.incomingToast` — ru/en по 401 ключу (паритет)
- [x] Версия `0.2.0` одновременно в `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`; Ed25519 ключ обновлений сгенерирован вне репозитория; манифест 0.2.0 подписан; локальная проверка manifest-flow (0.2.1 на loopback) показала окно обновления и локализованную ошибку при недоступном установщике
- [x] Update-хостинг на VPS настроен (24.12.2026): Caddy отдаёт `/opt/opencord/data/updates` по `/updates/*`; `https://akimx.duckdns.org/updates/manifest.json` и установщик 0.2.0 доступны по HTTPS, подпись манифеста валидна; клиентам нужны env `OPENCORD_UPDATE_MANIFEST_URL` / `OPENCORD_UPDATE_PUBLIC_KEY`
- [x] Живая проверка канала: установленный 0.1.0 с env увидел 0.2.0, скачал установщик (SHA-256 совпал), NSIS `/S` обновил приложение до 0.2.0, сессия/переписка сохранились; 0.2.0 с env — «Установлена актуальная версия 0.2.0»
- [ ] Постоянная запись env обновлений в профиль Windows не выполнялась; Authenticode-подпись отсутствует
- [ ] Остаётся для 2.0: §15.2 (поиск/закрепление/архив/локальное удаление/unread/список диалогов), ручная ротация SPK/OTP в UI, recovery-коды при регистрации, распределённый rate limit, виртуализация списка сообщений, двухклиентные/сетевые проверки — **релиз 2.0 по-прежнему NO-GO**
