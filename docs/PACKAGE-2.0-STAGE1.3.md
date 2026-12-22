# OpenCord 2.0 — пакет 1.3: идемпотентная отправка сообщений (D5)

**Дата:** 22.12.2026. **Область:** сервер (Rust/Axum + миграция), Tauri-хост, клиент (React). Закрывает D5 аудита: повторная отправка после сетевой ошибки не должна создавать дубликаты, а сообщение и квитанции должны создаваться атомарно.

## 1. Изменения

### Миграция БД (аддитивная)

`server/migrations/20261223000000_message_idempotency.up.sql`:

```sql
ALTER TABLE messages ADD COLUMN client_id UUID;
CREATE UNIQUE INDEX messages_sender_client_id_uq
    ON messages (sender_id, client_id)
    WHERE client_id IS NOT NULL;
```

Down-файл `20261223000000_message_idempotency.down.sql` удаляет индекс и колонку. Существующие сообщения не изменяются: у них `client_id IS NULL`, частичный уникальный индекс допускает любое число NULL. Старые клиенты (без `client_id`) работают как раньше без ограничений.

### Сервер (`server/src/routes/messages.rs`)

- `SendMessageRequest` принимает необязательный `client_id: Option<Uuid>` (JSON-имя `client_id` — как и остальные поля запроса).
- `send`:
  1. после аутентификации/проверки членства ищет уже сохранённое сообщение этого отправителя с тем же `client_id`; при совпадении беседы возвращает его с `200 OK` (без новой записи, квитанций и событий) — идемпотентный повтор;
  2. если `client_id` новый, берёт `pg_advisory_xact_lock(hashtextextended(...))` по ключу `message-send:<user>:<client_id>` внутри транзакции и повторно проверяет существование — защита от одновременных дублей;
  3. в **одной транзакции** вставляет сообщение (с `client_id`), обновляет `conversations.updated_at` и создаёт квитанции получателям;
  4. коммитит транзакцию и только затем читает полное `MessageDto` и рассылает `message.created`. При ошибке транзакции сообщение/квитанции не остаются частично.
- Уникальный индекс — дополнительная страховка инварианта на уровне БД.
- Добавлен unit-тест `send_request_accepts_optional_client_id`: старый JSON без поля парсится с `None`, новый с `client_id` — с UUID.

### Tauri-хост (`src-tauri/src/lib.rs`)

- Команда `messages_send` принимает необязательный `client_id: Option<String>` и передаёт его в теле REST-запроса (`client_id`).
- Старые вызовы без аргумента продолжают работать (None).

### Клиент (`src/App.tsx`)

- `pendingSendRef` хранит ключ `conversationId | replyId | text` и `clientId = crypto.randomUUID()`.
- При отправке с тем же текстом/ответом/беседой после ошибки (сеть/сервер) используется **тот же** `clientId` — повторный `messages_send` идемпотентен. При изменении текста/ответа или после успешной отправки ключ сбрасывается, следующий черновик получает новый UUID.
- `messages_send` получает `clientId`; дедупликация отображения по id уже была добавлена в пакете 1.2.
- Это касается текстовых сообщений (включая отправленные из переписки во время звонка, т.к. оба используют один `send`). Вложения пока создаются сервером без client_id — их идемпотентность в этот пакет не входила.

## 2. Совместимость и откат

- **Старый клиент + новый сервер:** `client_id` отсутствует → `NULL` → поведение прежнее; новые поля ответа не меняют формат.
- **Новый клиент + старый сервер:** сервер игнорирует неизвестное поле `client_id` (serde `Deserialize` без `deny_unknown_fields`) → отправка работает без идемпотентности, как раньше.
- **Миграция:** только additive. Перед выкладкой на production проверена в транзакции с `ROLLBACK` (ALTER TABLE/CREATE INDEX успешны, колонка после отката отсутствует).
- **Откат кода (до применения новой миграции):** вернуть образ `opencord-backend:pre-d5-20261222` (`sha256:14831b1c4180…`), исходники — `/opt/opencord/backups/source-before-d5-20261222.tar.gz`.
- **Откат после применения миграции 20261223000000:** старый бинарник SQLx не примет БД с новым version (`VersionMissing`); сначала применить `20261223000000_message_idempotency.down.sql` (DROP INDEX + DROP COLUMN client_id — данные сообщений сохраняются), удалить запись версии из `_sqlx_migrations` (SQLx down не выполняется автоматически) или восстановить БД из бэкапа `/opt/opencord/backups/20261222T205245Z`, затем вернуть тег/образ `pre-d5`. В production DDL выполняется транзакционно; план отката — сначала бэкап, затем down-миграция вручную.

## 3. Проверки

| Проверка | Результат |
|---|---|
| `npx tsc --noEmit` | 0 ошибок |
| `npm run build` | успешно |
| `server`: `cargo check --locked` | успешно |
| `server`: `cargo test --locked` | **9 passed, 0 failed** (7 unit в библиотеке: auth 2, attachments 3, messages 2 + 2 в `main`) |
| `src-tauri`: `cargo check --locked`, `cargo test --locked` | успешно; **8 passed, 0 failed** |
| Миграция на production-БД | `BEGIN; <up.sql>; ROLLBACK;` → `ALTER TABLE`, `CREATE INDEX`, колонка `messages.client_id` после отката отсутствует (`0`) |
| Tauri release | пересобран после изменения команды (`npm run tauri build -- --no-bundle`) |
| Реальный VPS | см. раздел 4 |

## 4. Выкладка на VPS

1. **Бэкап:** `backup.sh` → `/opt/opencord/backups/20261222T205245Z` (PostgreSQL dump, storage, Caddy, TURN), backend автоматически перезапущен.
2. **Откат-образ:** текущий рабочий образ `opencord-backend` (`sha256:14831b1c4180…`) сохранён тегом `opencord-backend:pre-d5-20261222`.
3. **Исходники:** `/opt/opencord/backups/source-before-d5-20261222.tar.gz` (`server/src` + `server/migrations` до изменений).
4. **Файлы:** `server/src/routes/messages.rs`, `20261223000000_message_idempotency.{up,down}.sql` установлены в `/opt/opencord/app/server/`.
5. **Сборка/запуск:** образ пересобран (~7 мин), контейнер `opencord-backend-1` пересоздан; SQLx применит новую аддитивную миграцию при старте.
6. **Итог выкладки (успешно):** контейнер `opencord-backend-1` пересоздан и `healthy`, `/health/ready` → `{"status":"ready","database":"connected"}` (200 с первой проверки через 5 с), лог `database connected, migrations are up to date…` / `OpenCord server listening`. SQLx применил миграцию: в `_sqlx_migrations` появилась строка `20261223000000|t`, колонка `messages.client_id` присутствует (`1`). Новый образ — `sha256:a0181b60db32…`; откат-образ `opencord-backend:pre-d5-20261222` (`sha256:14831b1c4180…`) сохранён. Временный staging на VPS удалён.

**Откат после этой выкладки:** если нужно вернуться на `pre-d5`, сначала выполнить `20261223000000_message_idempotency.down.sql` в БД и удалить строку версии `20261223000000` из `_sqlx_migrations` (SQLx не запускает down-миграции сам), затем `docker tag opencord-backend:pre-d5-20261222 opencord-backend:latest && docker compose --env-file .env.production -f compose.production.yml up -d --no-deps backend`. Либо восстановить БД из `/opt/opencord/backups/20261222T205245Z`. Данные сообщений при down-миграции сохраняются (удаляется только колонка `client_id` и её индекс).
