# ADR-0001: гильдии как код, self-host за одну команду и P2P-комнаты (0.3.0)

> **Историческое примечание.** Это проектное решение версии 0.3.0 сохранено как
> запись об архитектурном выборе. В клиенте 0.4.2 отдельная кнопка выбора сервера
> на экране входа убрана; адрес backend задаётся через `OPENCORD_API_BASE` или
> `server.json`, а P2P-комнаты открываются после входа во вкладке
> «Сообщество». Описание ниже сохраняет исходный контекст принятия решения.

Статус: принято (0.3.0). Область: `server/`, `src/`, `src-tauri/`, `docker-compose.yml`, `deploy/`.

## 1. Контекст и решение

Требовалось добавить серверы-сообщества («гильдии»), конфигурация которых хранится в Git,
самостоятельный хостинг без ручной настройки и P2P-комнаты, не использующие backend OpenCord.
Решение разбито на независимые слои, чтобы каждый можно было выкатывать и откатывать отдельно.

### 1.1 Гильдии

- Новые таблицы (миграция `20270106000000_guilds_and_selfhost`): `guilds`, `guild_members`,
  `guild_roles`, `guild_member_roles`, `guild_categories`, `guild_channels`,
  `guild_channel_overwrites`, `guild_messages` (зарезервирована, выключена),
  `guild_invites`, `guild_config_revisions`, `guild_audit_events`,
  `guild_webhook_deliveries`; плюс `users.is_admin`, `server_meta`, `registration_invites`.
- Стабильные ключи (`[a-z0-9_-]{1,64}`) у ролей, категорий и каналов. Удалённый из YAML канал
  архивируется (`archived_at`), история не удаляется. Явное удаление сообщений в API отсутствует.
- Роль `everyone` (ключ `everyone`) неявно создаётся валидатором и всегда присутствует в снимке.
  Владелец гильдии обходит проверки прав (`effective_permissions` возвращает все биты) — блокировка
  владельца невозможна. При этом валидатор не позволяет явно отобрать у `everyone` `view_channel`,
  если у роли есть ненулевые права.

### 1.2 YAML-схема конфигурации

`guild.yaml` (обязателен):

```yaml
version: 1
name: "OpenCord Friends"
description: "Small community"
icon: "https://example.com/icon.png"   # необязательно
```

`roles.yaml` (необязателен):

```yaml
version: 1
roles:
  - key: moderator
    name: "Moderator"
    color: "#FF7A45"
    position: 20
    permissions: [view_channel, send_messages, manage_messages]
```

`channels.yaml` (необязателен):

```yaml
version: 1
categories:
  - key: information
    name: "Info"
    position: 10
channels:
  - key: general
    name: general
    type: text            # text | announcement | voice
    category: information
    position: 10
    topic: "General"
    permission_overrides:
      - role: everyone
        allow: [view_channel, send_messages]
        deny: [attach_files]
      - role: moderator
        allow: [manage_messages]
```

`members.yaml` (необязателен): `version: 1`, `members: [{ userId: "<uuid>", roles: [key, ...] }]`.
Если файл присутствует, назначения ролей ведутся из Git (`role_assignment_mode = git`),
и `PUT /guilds/{id}/members/{uid}/roles` отвечает 409. Роли других участников не трогаются.

Ограничения (`server/src/guild_config.rs`): файл ≤ 256 КиБ, ролей ≤ 100, каналов ≤ 200,
категорий ≤ 50, overrides на канал ≤ 50, записей members ≤ 5000; длины имён/описаний/топиков,
формат цвета `#RRGGBB`, допустимые имена прав. Отклоняются: неизвестные поля (`deny_unknown_fields`),
дубликаты ключей/прав/overrides, ссылки на неизвестные роли и категории, YAML-якоря и алиасы
(`&`, `*`), теги (`!`), несколько документов (`---`), неверная `version`. Голосовые каналы
разбираются, но помечаются `available: false` (медиа-каналы не реализованы).

### 1.3 Права

13 битов (`u64`, в БД `BIGINT`), порядок — публичный контракт:
`view_channel`, `send_messages`, `attach_files`, `add_reactions`, `manage_messages`,
`manage_channels`, `manage_roles`, `manage_guild`, `create_invites`, `mention_everyone`,
`connect_voice`, `speak`, `video`.

`effective = (everyone ∪ роли участника) → overwrite @everyone → объединённые overwrite остальных ролей`;
в каждом шаге `(perms | allow) & !deny`, то есть deny побеждает. Владелец — все биты.
Назначение ролей: `can_assign_role(actor_is_owner, actor_top_position, target_position)` —
строго ниже высшей роли назначающего (владелец — без ограничения). Все проверки на сервере,
клиент только скрывает недоступные каналы (`GET /guilds/{id}/channels` уже фильтрует по правам).

### 1.4 Git-синхронизация

Реализация: `server/src/routes/guilds.rs`, `guild_config.rs`. CLI `git` с
`core.hooksPath` на несуществующий каталог, `submodule.recurse=false`, `protocol.ext.allow=never`,
`GIT_TERMINAL_PROMPT=0`; подмодули не инициализируются. В рабочем режиме допустим только
`https://` без учётных данных, нестандартных портов и параметров; разрешены точные имена
`github.com`, `gitlab.com`, `bitbucket.org` и дополнительные доверенные публичные имена из
`OPENCORD_GUILD_GIT_HTTPS_HOSTS` (через запятую, задаёт администратор). SSH и `file:///`
отклоняются рабочим API; локальные bare-репозитории доступны только в unit-тестах. DNS проверяет
публичные IP; Git использует проверенный адрес, без перенаправлений, прокси и унаследованных
учётных данных. Команда Git ограничена 45 секундами и 1 MiB на поток вывода. Ограничения
диска и исходящего трафика рекомендуется дополнительно задавать на уровне контейнера.
Имя ветки и относительный
`config_path` проверяются регулярными правилами (без `..`, абсолютных путей, диска и т.д.).
Прочитанные файлы канонизируются и должны лежать внутри каталога зеркала.

- Зеркало гильдии: `<storage>/git/<guild_id>` (`storage` = `OPENCORD_STORAGE_DIR`).
- Первый синк — `git clone --depth 1 --single-branch --branch <branch> -- <url> <dir>`;
  далее `remote set-url`, `fetch --depth 1 origin <branch>`, `reset --hard FETCH_HEAD`.
- Single-flight: `AppState.guild_sync_locks` (набор id гильдий); повторный конкурентный запрос — 409.
- Конфигурация валидируется целиком; при ошибке БД не меняется, сохраняются
  `sync_status = error`, `sync_error`, запись аудита `config.sync.failed` с `issues`.
  Успешная конфигурация применяется одной транзакцией; идемпотентность по SHA коммита:
  тот же коммит при `sync_status = ok` не создаёт новую ревизию (`changed: false`).
- Каждая применённая ревизия сохраняется в `guild_config_revisions` (`snapshot JSONB`, `commit_sha`, `source`).
- Ошибки git очищаются от URL и встроенных учётных данных (`scrub_secrets`), сохраняется не более 2000 символов.
- Вебхук `POST /guilds/{id}/webhook`: `X-Hub-Signature-256: sha256=<hex>` (HMAC-SHA256 над сырым
  телом), обязательный `X-GitHub-Delivery` (таблица `guild_webhook_deliveries`, PK — повтор
  возвращает `{"status":"duplicate"}`), событие не `push` игнорируется, `ref` (если есть) должен быть
  `refs/heads/<git_branch>"`. Ответы: `ok`, `error`, `duplicate`, `ignored_event`, `ignored_branch`, `sync_in_progress`.
- `POST /guilds/{id}/config/rollback {revisionId}`: Git остаётся источником истины. Сервер возвращает
  `patch` (YAML выбранной ревизии из `snapshot_to_yaml`), переводит гильдию в `pending_merge`
  и пишет аудит `config.rollback.prepared`. БД не переписывается молча; после коммита/реверта в Git
  следующий синк применяет изменения. `members.yaml` в патч не входит (роли участников — отдельно).
- `POST /guilds/{id}/fork`: копирует только конфигурацию (роли, категории, каналы, overwrites) в новую
  гильдию текущего пользователя; сообщения, участники, приглашения и ключи не копируются; создаётся
  ревизия `source = fork`.

### 1.5 E2EE-ворота для сообщений гильдий

Групповой E2EE (sender keys / MLS) не реализован. `GUILD_MESSAGES_ENABLED = false`:
`GET/POST /guilds/{id}/messages` отвечают `{"error":"guild_messages_disabled","reason":"group_e2ee_not_implemented"}`,
таблица `guild_messages` зарезервирована и не используется, клиент показывает
`messagesEnabled: false`. Открытый текст сообщений гильдий на сервер не отправляется.

### 1.6 HTTP API гильдий

`POST /guilds` (создать; при генерации `webhookSecret` возвращается один раз), `GET /guilds`,
`GET|PATCH /guilds/{id}`, `GET /guilds/{id}/channels` (эффективные права),
`GET /guilds/{id}/members`, `PUT /guilds/{id}/members/{user_id}/roles`,
`POST /guilds/{id}/invites`, `POST /guilds/invites/{code}/join` (код хранится только как SHA-256),
`GET /guilds/{id}/audit`, `POST /guilds/{id}/fork`,
`POST /guilds/{id}/config/validate`, `POST /guilds/{id}/config/sync`,
`GET /guilds/{id}/config/status`, `GET /guilds/{id}/config/revisions`,
`POST /guilds/{id}/config/rollback`, `POST /guilds/{id}/webhook`, `GET/POST /guilds/{id}/messages` (выключено).

### 1.7 Self-host

Корневой `docker-compose.yml`: `secrets-init → db (healthy) → backend (healthy) → caddy`, опциональный
профиль `turn` (coturn). Подробности, секреты, backup/restore, TURN/FCM — в `docs/SELF_HOST.md`.
Dev-стек с опубликованными портами сохранён в `docker-compose.dev.yml`.
В образ backend добавлен `git`; сервер читает `DATABASE_URL_FILE`, `OPENCORD_BOOTSTRAP_TOKEN_FILE`,
`TURN_SHARED_SECRET_FILE`. `opencord-admin` больше не ограничивает число аккаунтов (флаг `--admin`).

### 1.8 Выбор сервера в клиенте

`src-tauri/src/lib.rs`: порядок приоритета `OPENCORD_API_BASE` → сохранённый `<app_data>/server.json` →
встроенный по умолчанию. Команды `server_config_get`, `server_probe` (`GET {url}/health/ready`, таймаут 5–8 с),
`server_config_set` (проверяет готовность, требует HTTPS кроме `localhost`/`127.0.0.1`, при смене адреса
удаляет токен сессии из хранилища и каталог локального кэша). UI: `src/features/server/ServerPicker.tsx`
на экране входа — текущий адрес, поля «Адрес сервера», «Проверить», «Сохранить», понятные ошибки.
Deep link `opencord://connect?url=...` не реализован.

### 1.9 P2P-комнаты (2–10 участников, без backend)

`src/features/p2p/`: `crypto.ts` (в приложении — существующий ключ устройства Ed25519 через новые команды
`p2p_public_key`/`p2p_sign`/`p2p_verify`; в браузерных тестах — WebCrypto Ed25519), `protocol.ts`,
`session.ts`, `P2PView.tsx`, `p2p.css`. Точка входа — кнопка «P2P-комната без сервера» на экране входа.

- Приглашение `ocp2p1:<base64url(JSON)>`: `roomId`, название, публичный ключ и имя хозяина, лимит 2–10,
  `createdAt`, `expiresAt` (60 минут), 32-байтный секрет комнаты, подпись Ed25519 хозяина.
- Сигналинг ручной: гость создаёт `offer`-код (SDP + nonce) и подписывает его; хозяин проверяет подпись,
  лимит, срок и `roomId`, отвечает подписанным `answer`-кодом, адресованным ключу гостя.
- Транспорт: `RTCPeerConnection` + DataChannel (`ordered`), ICE — публичный STUN Google, сбор кандидатов
  до `complete` (не более 4 с). Топология — звезда с хозяином-ретранслятором: каждый гость соединён с хозяином,
  хозяин пересылает проверенные конверты остальным. Это не полная mesh-сеть: прямых каналов гость↔гость нет.
- Конверт: `AES-GCM` ключом `SHA-256("opencord-p2p-room-v1|"+secret)`, подпись Ed25519 отправителя над
  шифротекстом; получатель проверяет подпись, расшифровывает и сверяет `inner.from`. Хозяин принимает
  конверт только от владельца канала, гости — от хозяина или участника подписанного ростера.
  Ростер (`t: roster`, epoch, участники) подписывается ключом хозяина.
- Текст ≤ 4000 символов; файлы ≤ 2 МБ, чанки по 12 КиБ, имя файла санитизируется.
- История: последние 200 текстовых сообщений в `localStorage` под ключом комнаты (AES-GCM).
- Голос и видео в P2P-комнатах отсутствуют. Криптография: общий секрет приглашения известен всем
  участникам (это ключ комнаты, не попарный E2EE); хозяин видит ростер и может не переслать конверт.
- Ни одного обращения к HTTP/WebSocket API OpenCord: модуль импортирует только `@tauri-apps/api/core`
  для локальных команд подписи.

## 2. Тесты

| Что | Как | Результат |
| --- | --- | --- |
| Валидатор YAML, права, owner-bypass, deny, round-trip снапшота в YAML | `cargo test --lib guild_config` (11) | пройдено |
| Валидация URL/ветки/config_path, HMAC вебхука, очистка секретов, constant-time | `cargo test --lib routes::guilds` (5) | пройдено |
| Git-синк с локальным bare-репозиторием: clone, инкрементальный fetch, отклонение невалидного YAML | `cargo test --lib routes::guilds::tests::git_sync_with_local_bare_repository` | пройдено |
| Сервер целиком | `cargo test --locked` | 31 lib + 2 bin, 0 failed |
| Типы и сборка фронтенда | `npx tsc --noEmit` | без ошибок |
| P2P в реальном Chromium (2 контекста + 3-й для лимитов): инвайт, подмена подписи, offer/answer, DataChannel, текст в обе стороны, файл, отсутствие запросов к API | `node tests/ui-p2p.mjs` | 13 проверок |
| Прежние UI-регрессии | `npm run test:ui` | см. отчёт релиза |
| Compose | `docker compose config --quiet`, `--profile turn` | валидно |

Не проверялось: живой `docker compose up` (Docker-демон недоступен), OAuth-less GitHub-вебхук на реальном
GitHub, синхронизация с приватным репозиторием по SSH/https с токеном, PostgreSQL-путь применения снапшота
на живой БД (в среде нет запущенной БД), 3+ участника одновременно (логика рассчитана на N, тест — 2),
голос/видео P2P.

## 3. Риски и долги

1. Групповой E2EE отсутствует — сообщения гильдий выключены; включать только после sender keys/MLS.
2. P2P: звезда с ретрансляцией хозяином (не полная mesh), ручной обмен кодами (два копирования на гостя),
   нет голоса/видео, история не восстанавливается при новом создании комнаты (нет повторного входа по roomId),
   общий ключ комнаты, нет forward secrecy.
3. GitHub может доставлять вебхук повторно/с задержкой; при параллельном синке ответ `sync_in_progress`
   без повтора — GitHub не считает это 2xx-ошибкой? (ответ 200 с этим статусом, повторная доставка возможна вручную).
4. Удалённые из YAML роли удаляются из `guild_roles` (назначения каскадно исчезают); каналы архивируются,
   но UI гильдий в клиенте отсутствует — управление через API.
5. Вебхук без проверки `X-GitHub-Event` (заголовок опционален) — подпись HMAC всё равно обязательна.
6. Смена сервера очищает токен и кэш, но не ротирует ключ устройства E2EE и не сбрасывает сессии E2EE.
7. Docker-образ не собирался в этой среде; `rust:1.99-bookworm` и новые зависимости проверены только локально.
