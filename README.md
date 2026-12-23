# OpenCord

OpenCord — приватное self-hosted приложение для общения двух человек: личная переписка, вложения, реакции, ответы, статусы доставки/прочтения, присутствие, аудио- и видеосвязь с демонстрацией экрана и системным звуком. Клиент — Windows 10/11 (Tauri 2 + React 19 + TypeScript + Vite), сервер — Rust (Axum + SQLx) + PostgreSQL 17, медиа — WebRTC (STUN/TURN/Coturn).

> **Статус.** Репозиторий находится в начале перехода OpenCord 1.x → 2.0. Первый пакет Stage 1 реализован (см. [docs/PACKAGE-2.0-STAGE1.md](docs/PACKAGE-2.0-STAGE1.md)): единая система звонков, переписка во время звонка, вставка изображений из буфера, иконки, удаление фиктивных кнопок, рабочий выбор эмодзи. Исправление 1.1 ([docs/PACKAGE-2.0-STAGE1.1.md](docs/PACKAGE-2.0-STAGE1.1.md)) — звук демонстрации экрана с отдельной регулировкой у получателя и выровненная иконка. Пакет 1.2 ([docs/PACKAGE-2.0-STAGE1.2.md](docs/PACKAGE-2.0-STAGE1.2.md)) — P1-исправления: reply-поля во всех ответах сервера, проверка сигнатур вложений, политика прочтения по фокусу окна, opt-in синхронизация событий между устройствами автора, закрытие AudioContext настроек. Пакет 1.3 ([docs/PACKAGE-2.0-STAGE1.3.md](docs/PACKAGE-2.0-STAGE1.3.md)) — идемпотентная отправка сообщений (`client_id`, транзакция сообщения и квитанций, миграция `20261223000000`). Пакет 1.4 ([docs/PACKAGE-2.0-STAGE1.4.md](docs/PACKAGE-2.0-STAGE1.4.md)) — звуки интерфейса с категориями/громкостью и рабочие переключатели уведомлений. Пакет 1.5 ([docs/PACKAGE-2.0-STAGE1.5.md](docs/PACKAGE-2.0-STAGE1.5.md)) — потоковая загрузка/скачивание вложений в Tauri и удаление файлов вложений при удалении сообщения. Пакет 1.6 ([docs/PACKAGE-2.0-STAGE1.6.md](docs/PACKAGE-2.0-STAGE1.6.md)) — CSP, минимальные capabilities, rate limiting входа/загрузок, обработка 401/таймауты, WS-токен только в заголовке. Аудит и план остальных этапов — в [docs/AUDIT_STAGE0.md](docs/AUDIT_STAGE0.md). E2EE, P2P-доставка сообщений/файлов, удалённое управление, стикеры, обновления, локализация, локальная БД и друзья **пока не реализованы**; не заявляйте о них как о готовых.

## Возможности (фактически в коде)

- Административно создаваемые аккаунты, вход по паролю (Argon2id), сессии с хешированными токенами, токен в Windows Credential Manager, выход и отзыв сессии.
- Одна direct-переписка для двух аккаунтов: история, WebSocket-события, ответы, редактирование/удаление, реакции, квитанции «Отправлено / Доставлено / Прочитано», вложения до 100 MiB.
- Присутствие (Online / DND / Offline), heartbeat и переподключение с сверкой снимка присутствия.
- Звонки WebRTC 1:1: единый аудио-старт и включение камеры в любой момент, микрофон/камера/выбор устройств, громкость собеседника, шумо-/эхоподавление, автоусиление, ICE restart, TURN REST-кредиты с backend, демонстрация экрана с адаптивным качеством и передачей системного звука, звуковые сигналы звонка.
- **Переписка во время звонка** — боковая панель с той же историей, отправкой, ответами и реакциями; ширина меняется перетаскиванием (280–620 px) или клавишами, состояние панели сохраняется, при закрытии звонок продолжается.
- **Вставка изображения из буфера обмена (Ctrl+V)** в поле сообщения: предпросмотр до отправки, удаление, повтор при ошибке, лимит 25 MiB, поддерживаются PNG/JPEG/WebP/GIF/BMP; на стороне Tauri проверяются сигнатура файла и MIME, на сервер уходит обычное вложение, а не Base64 в тексте сообщения.
- **Звук демонстрации экрана:** после исправления 1.1 системный звук идёт отдельным аудиотреком, воспроизводится отдельным `<audio>` у получателя и регулируется независимым ползунком «Звук демонстрации»; отправляемая громкость настраивается отдельно.
- Единый набор иконок OpenCord (PNG/ICO/ICNS/Windows Store), favicon и логотип в интерфейсе.

## Структура репозитория

| Путь | Назначение |
|---|---|
| `src/` | React-клиент. `App.tsx` — состояние и разметка; `hooks/useVoiceCall.ts` — WebRTC; `components/call/` — панель звонка и настройки; `features/chat/` — общие типы сообщений; `features/call-chat/` — переписка во время звонка; `styles/` — дизайн-токены и переопределения |
| `src-tauri/` | Rust-хост Tauri: команды REST/WSS, keyring, диалоги файлов, загрузка вложений и буфера, сбор/загрузка/предпросмотр, конфигурация и иконки |
| `server/` | Axum-сервер, SQLx, миграции PostgreSQL в `server/migrations`, `opencord-admin` |
| `deploy/` | Подготовка production-развёртывания (Docker/Caddy/Coturn/backup) — **не инструкция к немедленному деплою** |
| `docs/` | Аудит, архитектура, API, безопасность, заметки пакетов |
| `scripts/generate_icons.py` | Воспроизводимая генерация комплекта иконок (нужен Pillow) |

## Локальный запуск (кратко)

Требования: Windows 10/11 с WebView2, Node.js 20+, Rust stable (edition 2024), PostgreSQL 17 (или Docker), Visual Studio Build Tools для Tauri.

```powershell
# 1. Зависимости фронтенда
npm install

# 2. Конфигурация: скопируйте шаблон и заполните своими значениями
Copy-Item .env.example .env

# 3. PostgreSQL (локальный Compose) и сервер
docker compose up -d postgres
cd server
cargo run --locked
# в отдельном терминале — создать два аккаунта (интерактивно, пароль ≥ 12 символов):
cargo run --locked --bin opencord-admin
cd ..

# 4. Клиент в режиме разработки (Vite + Tauri)
npm run tauri dev
```

Адрес API для обычной (не release) сборки задаётся переменной окружения `OPENCORD_API_BASE` (см. `docs/REMOTE_CONNECTIVITY_STAGE7.md`); release-сборка требует HTTPS для не-local адресов. **Не подключайтесь к production `akimx.duckdns.org` из тестов и не меняйте production без отдельного согласования и резервной копии.**

## Проверки

```powershell
npm run build                                         # tsc + vite build (production)
npm run typecheck                                     # tsc --noEmit
npm run loadtest -- https://akimx.duckdns.org/health/ready 3000 5   # health load smoke
npm run icons                                         # regenerate icons (requires Python + Pillow)
cd src-tauri; cargo check --locked; cargo test --locked; cd ..
cd server;    cargo check --locked; cargo test --locked; cd ..
npm run tauri build                                   # Windows-пакет (если установлены инструменты Tauri)
```

Результаты последнего прогона и ограничения проверок зафиксированы в конце [docs/PACKAGE-2.0-STAGE1.md](docs/PACKAGE-2.0-STAGE1.md). Unit-тесты не заменяют проверку на двух устройствах/сетях и реальном TURN.

## Документация

- [docs/AUDIT_STAGE0.md](docs/AUDIT_STAGE0.md) — обязательный аудит по ТЗ: карта архитектуры, таблица состояния функций, дефекты, план этапов 0–10 и откат.
- [docs/PACKAGE-2.0-STAGE1.md](docs/PACKAGE-2.0-STAGE1.md) — что именно изменено в первом пакете Stage 1, файлы, тесты, ограничения.
- [docs/PACKAGE-2.0-STAGE1.1.md](docs/PACKAGE-2.0-STAGE1.1.md) — исправление звука демонстрации экрана и иконки, WebRTC-стенд и результаты проверки VPS.
- [docs/PACKAGE-2.0-STAGE1.2.md](docs/PACKAGE-2.0-STAGE1.2.md) — P1-исправления сервера/клиента, тесты и выкладка на VPS с бэкапом и планом отката.
- [docs/PACKAGE-2.0-STAGE1.3.md](docs/PACKAGE-2.0-STAGE1.3.md) — идемпотентная отправка сообщений: миграция, серверная транзакция, клиентский `clientId`, выкладка и откат.
- [docs/PACKAGE-2.0-STAGE1.4.md](docs/PACKAGE-2.0-STAGE1.4.md) — звуки интерфейса (WebAudio), громкость/категории, подключение переключателей уведомлений.
- [docs/PACKAGE-2.0-STAGE1.5.md](docs/PACKAGE-2.0-STAGE1.5.md) — потоковые вложения (Tauri), очистка файлов при удалении сообщения (сервер), выкладка и откат.
- [docs/PACKAGE-2.0-STAGE1.6.md](docs/PACKAGE-2.0-STAGE1.6.md) — безопасность D16: CSP, rate limit, 401, таймауты, WS-аутентификация.
- [docs/PACKAGE-2.0-STAGE2.1.md](docs/PACKAGE-2.0-STAGE2.1.md) — основа локализации ru/en: словарь, переключатель языка, переведённые экраны входа/звонков/настроек/уведомлений.
- [docs/PACKAGE-2.0-STAGE2.2.md](docs/PACKAGE-2.0-STAGE2.2.md) — локализация тостов/подписей, форматы дат и размеров по выбранной локали.
- [docs/PACKAGE-2.0-STAGE3.1.md](docs/PACKAGE-2.0-STAGE3.1.md) — локальный кэш истории переписки в Tauri (Rust), fallback при недоступности сервера.
- [docs/PACKAGE-2.0-STAGE3.2.md](docs/PACKAGE-2.0-STAGE3.2.md) — офлайн-очередь исходящих (outbox): сохранение, pending-UI, идемпотентный повтор при reconnect/online/focus.
- [docs/PACKAGE-2.0-STAGE3.3.md](docs/PACKAGE-2.0-STAGE3.3.md) — reconnect-синхронизация реакций/квитанций и фоновый повтор outbox.
- [docs/PACKAGE-2.0-STAGE4.1.md](docs/PACKAGE-2.0-STAGE4.1.md) — идентичность устройства, привязка сессий к устройству, API списка и отзыва устройств, Tauri-команды (сервер выложен на VPS, миграция применена).
- [docs/PACKAGE-2.0-STAGE4.2.md](docs/PACKAGE-2.0-STAGE4.2.md) — раздел «Устройства» в настройках и привязка существующей сессии к устройству через `/auth/me`.
- [docs/PACKAGE-2.0-STAGE7.1.md](docs/PACKAGE-2.0-STAGE7.1.md) — стикеры поверх демонстрации экрана: overlay, палитра, нормализованные координаты, лимит частоты и согласие на входящие.
- [docs/PACKAGE-2.0-STAGE3.4.md](docs/PACKAGE-2.0-STAGE3.4.md) — офлайн-запуск: кэш профиля в Tauri (`user-cache.json`) как fallback при недоступности `/auth/me`.
- [docs/PACKAGE-2.0-STAGE5.1.md](docs/PACKAGE-2.0-STAGE5.1.md) — локальное шифрование кэша/outbox/профиля at-rest (ChaCha20-Poly1305, ключ в Windows Credential Manager).
- [docs/PACKAGE-2.0-STAGE3.5.md](docs/PACKAGE-2.0-STAGE3.5.md) — пагинация истории в UI: параметр `before` в Tauri-команде и кнопка «Загрузить ещё».
- [docs/PACKAGE-2.0-STAGE7.2.md](docs/PACKAGE-2.0-STAGE7.2.md) — серверный rate limit для стикеров (20 сигналов / 10 с на пользователя, 429).
- [docs/PACKAGE-2.0-STAGE2.3.md](docs/PACKAGE-2.0-STAGE2.3.md) — локализация частых ошибок Tauri/Rust для английского UI.
- [docs/E2EE_THREAT_MODEL.md](docs/E2EE_THREAT_MODEL.md) — модель угроз и архитектура E2EE (дизайн 5.2; пока НЕ реализовано).
- [docs/PACKAGE-2.0-STAGE5.3.md](docs/PACKAGE-2.0-STAGE5.3.md) — Ed25519-идентичность устройства: приватный ключ в зашифрованном локальном хранилище, публичный ключ регистрируется на сервере.
- Гигиена D17: удалён неиспользуемый `CallDeviceSettings.tsx` и зависимость `tauri-plugin-opener` (см. `docs/AUDIT_STAGE0.md`, раздел 33).
- Честные формулировки приватности: UI больше не заявляет E2EE, а описывает TLS и хранение сообщений на сервере.
- [docs/RELEASE_READINESS_2.0.md](docs/RELEASE_READINESS_2.0.md) — оценка готовности к 2.0 по §24 ТЗ: **NO-GO**, перечень блокеров и условий для GO.
- [docs/STAGE9_LOADTEST_BASELINE.md](docs/STAGE9_LOADTEST_BASELINE.md) — Stage 9.1 health-нагрузочный smoke (`scripts/loadtest.mjs`) и baseline latency/error-rate.
- [docs/NEXT_STAGE_5.4_PLAN.md](docs/NEXT_STAGE_5.4_PLAN.md) — детальный план подписанных prekey bundles для E2EE (следующий шаг).
- [docs/PACKAGE-2.0-STAGE5.4.md](docs/PACKAGE-2.0-STAGE5.4.md) — реализованная инфраструктура подписанных X25519 prekey bundles и OTP на сервере/Tauri.
- E2EE crypto core (5.5a): `src-tauri/src/e2ee.rs` — X3DH shared secret + ChaCha20-Poly1305 AEAD с unit-тестами (ещё не подключён к сообщениям).
- Stage 5.5b: X25519 identity key устройства в `device-prekeys.json`, публикации prekeys и `GET /devices/{id}/prekey-bundle` (миграция `20261227000000_prekey_identity`).
- Stage 5.5c: AEAD-конверт сообщения `OCE2E1:` (`encrypt_envelope`/`decrypt_envelope`) в `src-tauri/src/e2ee.rs` (ещё не подключён к отправке/приёму).
- Stage 5.5d: E2EE текстовых сообщений подключён в Tauri (`messages_send`/`messages_edit` шифруют, `messages_direct`/`messages_history`/WS расшифровывают; сессии в зашифрованном `e2ee-sessions.json`). Вложения/реакции/метаданные и Double Ratchet — ещё нет.
- Stage 5.5e: симметричные directional chain ratchets в `src-tauri/src/e2ee.rs` (ядро, ещё не подключено к конвертам).
- Stage 5.5f: `safety_number` (60-значный код ручной сверки ключей) в `src-tauri/src/e2ee.rs` (ядро, UI не подключён).
- Stage 5.5g: Tauri-команда `conversation_safety_number` (получает peer bundle, проверяет подпись, считает 60-значный код; UI не добавлен).
- Stage 5.5h: UI-модалка safety number (кнопка-щит в боковой панели, 60-значный код, пояснения, ru/en).
- Stage 5.5i: identity endpoint без OTP для safety number (`GET /devices/conversation/{id}/identity`).
- Stage 5.5j: `root_ratchet` DH-root step в `src-tauri/src/e2ee.rs` (ядро Double Ratchet, не интегрировано).
- Stage 5.5k: обнаружение смены Ed25519 identity key собеседника при отправке (fail-closed, `peer_public_key` в сессии).
- Stage 5.5l: сброс E2EE-сессии из модалки safety number (`e2ee_reset_session`).
- Stage 5.5m: состояние `SymmetricRatchet` (send/recv chains, счётчики, skipped keys) в `e2ee.rs` — ядро, ещё не подключено к конвертам.
- Stage 5.5n: `SymmetricRatchet` подключён к E2EE-сессиям/конвертам (seq, skipped keys, legacy fallback, sent key cache); DH-ratchet step ещё нет.
- Stage 5.5o: ядро `DoubleRatchet` (DH-step, ротация ratchet keypair, skipped keys) в `e2ee.rs` с тестами — пока не подключено к сессиям.
- Stage 5.5p: `DoubleRatchet` интегрирован в E2EE-сессии/конверты (`dr:2, r, pn, s`, DH-step, skipped keys, legacy fallback).
- Stage 5.5q: reply-превью DR-сообщений берёт оригинал из шифрованного `history-cache.json` при невозможности расшифровать ciphertext-превью.
- Stage 5.5r: responder-сессии заполняют `peer_device_id`/`peer_public_key` из identity endpoint (key-change detection для ответной стороны).
- Stage 5.5s: fail-closed проверка смены Ed25519 identity key при входящем новом symmetric/DR-конверте.
- Stage 5.5t: E2EE вложений — шифрование файла/буфера, `x-opencord-encrypted`, ключ в E2EE-маркере `OCATT1:`, шифрованный `e2ee-attachment-keys.json`, расшифровка preview/download.
- Stage 5.5u: реальные имя/MIME E2EE-вложений скрыты от сервера (generic `encrypted-file`/`application/octet-stream`; метаданные в E2EE-маркере и `attachments_list`).
- Stage 5.5v: `e2ee_session_status` и показ протокола сессии в модалке safety number.
- Stage 8.1: ядро проверки подписанного манифеста обновлений (`updates.rs`, `verify_update_manifest`, Ed25519 + semver) — без установки/скачивания.
- Stage 8.2: `check_updates` (env URL+pubkey, HTTPS) и UI-модалка «Обновления» с результатом проверки; установка пока не реализована.
- Stage 8.3: `download_update` с проверкой SHA-256 подписанного манифеста и UI-кнопкой скачивания установщика (автоустановка не реализована).
- Stage 8.4: `launch_update_installer` — запуск только `.exe` из `app_data_dir/updates` по кнопке после скачивания (без авто-перезапуска).
- Stage 5.5w: запрет повторной публикации использованных OTP (`DevicePrekeys.published`).
- Stage 5.5x: `GET /devices/prekeys/status` и автоматическая ротация 20 OTP при остатке <5 (архив старых приватных ключей до 200).
- Stage 8.5: после запуска проверенного установщика приложение завершается (`quit_for_update`) для замены файлов.
- Stage 8.6: `npm run update-keygen` (Ed25519 PEM вне репо) и `npm run update-sign` (подпись манифеста canonical-строкой); workflow проверен локально (Node verify=true).
- Stage 8.7: собственные Windows-установщики NSIS/MSI 0.1.0 (`npm run tauri build`), SHA-256 и инструкция — `docs/RELEASE_ARTIFACTS.md`.
- Stage 6.1: ядро согласия удалённого управления (`remote_control.rs`: независимые permissions, per-session grant, stop/auto-stop, sequence replay protection), без сетевой/UI/ОС-интеграции.
- Stage 6.2: серверные remote_* signal-типы и React UI согласия (запрос/разрешения/индикатор/stop), без реальной передачи ввода в ОС.
- Stage 6.3: шифрованный локальный журнал событий удалённого управления и автостоп владельца при завершении шаринга/звонка.
- Stage 6.4: Windows SendInput примитивы (`windows-sys`) в `remote_control.rs`, пока без подключения к Tauri-командам/сети.
- Stage 6.5: guarded Tauri-команды `remote_input_begin/grant/deny/stop/execute` (consent+sequence→SendInput); React пока их не вызывает.
- Stage 6.6: end-to-end UI→remote_input→Tauri→SendInput: mouse/keyboard capture overlay на контроллере, владелец исполняет `remote_input_execute` после явного grant.
- Stage 6.7: локальный Tauri rate limit 400 событий/с для remote_input (sequence сохраняется при дропе).
- Stage 6.8: серверный rate limit `remote_input` 1200 сигналов / 10 с на пользователя (429), плюс локальный Tauri-лимит.
- Stage 6.9: remote_* сигналы подписываются Ed25519-ключом контролёра и проверяются владельцем (плюс сверка peer_public_key), canonical привязан к callId/беседе/отправителю/типу.
- Stage 4.3/14: отзыв всех других устройств одной кнопкой в настройках (последовательный `device_revoke`).
- Stage 13.1: редактирование display name в профиле (`PATCH /auth/profile`, Tauri `profile_update`, форма в поповере).
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SECURITY.md](docs/SECURITY.md), [docs/API.md](docs/API.md), [docs/DATABASE.md](docs/DATABASE.md), [docs/ROADMAP.md](docs/ROADMAP.md) — техническая документация (часть разделов относится к baseline и помечена как план/предложение).

## Правила работы с данными и секретами

- `/.env`, production-секреты, `node_modules`, `target`, `storage/`, `backups/`, `migration-out/` не коммитятся (см. `.gitignore`).
- Все изменения PostgreSQL — только новыми миграциями в `server/migrations`; существующие данные и аккаунты сохраняются.
- Перед любыми работами с production — резервная копия PostgreSQL и `storage/`, проверенный план отката.
- Для E2EE нужны отдельные модель угроз, идентичность устройств и управление ключами; до этого честная формулировка — «TLS до сервера», а не «сквозное шифрование».
- Stage 13.2: bio (`users.bio`) и просмотр профиля собеседника (`GET /users/{id}/profile`), редактирование bio в поповере профиля.
- Stage 13.3: аватар профиля — POST /auth/avatar + GET /users/{id}/avatar (PNG/JPEG/WebP ≤2 MiB), Tauri upload/get, Avatar src в UI.
- Stage 13.4: баннер профиля — POST /auth/banner + GET /users/{id}/banner (≤4 MiB), Tauri upload/get, отображение в профиле.
- Stage 13.5: приватность bio/avatar/banner (`show_bio/show_avatar/show_banner`) — серверная маскировка/404 и чекбоксы в профиле.
- Stage 13.6: приватность last seen (`show_last_seen`) — маскировка `lastSeenAt` в `/presence` и presence events, чекбокс в профиле.
- Stage 15.1a: friendships backend — миграция `friendships`, API поиска/запросов/принятия/отклонения/отмены/удаления/блокировки и списка друзей, Tauri-команды `friends_*` (UI ещё нет).
- Stage 15.1b: UI друзей — модалка с поиском, запросами и списком друзей (действия через `friends_*`).
- Stage 15.1c: блокировка enforced на сервере (send/attachments/call signals) и исключает из поиска; unblock пока нет.
- Stage 15.1d: unblock — список `blocked` в `/friends`, `POST /friends/{id}/unblock`, Tauri `friends_unblock`, секция «Заблокированные» в UI.
- Stage 14.1: смена пароля — POST /auth/password (проверка текущего, Argon2 нового), Tauri password_change, UI-модалка.
- Stage 14.1b: смена пароля отзывает остальные сессии и их presence-регистрации (текущая остаётся).
- Stage 14.1c: rate limits — смена пароля 5/5 мин, friend request 20/мин (in-memory).
- Stage 5.7: автоматическая ротация signed prekey раз в 7 дней с архивом (20), передачей `spk` в handshake и выбором старого ключа responder'ом.
- Stage 14.2: публичная регистрация — POST /auth/register + Tauri auth_register + режим регистрации на экране входа (без восстановления доступа).
- Stage 14.3: восстановление доступа recovery-кодами — POST /auth/recovery-codes, POST /auth/recover, Tauri-команды и режим «Забыли пароль?»; старые коды инвалидируются, успешное восстановление отзывает все сессии.
- Stage 6.10: серверный аудит remote request/consent/stop — таблица `remote_audit_events`, GET /calls/remote-audit, Tauri `remote_audit_list` и модалка в профиле.
- Stage 6.11: обратная связь о дропах ввода — owner отправляет подписанный `remote_input_drop`, контроллёр видит предупреждение.
- Stage 6.12: permission-aware remote UI — overlay ввода только при mouse/keyboard, проверка разрешений на клиенте, кнопка «Отправить файл» при files.
- Stage 8.9: авто-проверка обновлений после входа; финальные MSI/NSIS пересобраны с новыми функциями.
