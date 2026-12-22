# OpenCord 2.0 — этап 4, пакет 4.1: идентичность устройства и управление сессиями устройств

**Дата:** 23.12.2026. **Область:** сервер (миграция + routes), Tauri-хост (device key, команды). React-UI для списка устройств — следующий пакет.

Первый шаг этапа 4/5 ТЗ (`§8.2 Идентификация пользователей`, `§14 Управление сессиями`): отдельная идентичность установки, привязка сессий к устройству, список устройств и отзыв устройства.

## 1. БД (аддитивная миграция `20261224000000_device_identity`)

```sql
CREATE TABLE devices (
  id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_key UUID NOT NULL, name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(), revoked_at TIMESTAMPTZ,
  CONSTRAINT devices_name_not_blank CHECK (length(btrim(name)) > 0),
  CONSTRAINT devices_user_key_unique UNIQUE (user_id, device_key)
);
CREATE INDEX devices_user_idx ON devices (user_id);
ALTER TABLE sessions ADD COLUMN device_id UUID REFERENCES devices(id) ON DELETE SET NULL;
CREATE INDEX sessions_device_idx ON sessions (device_id);
```
Down-миграция удаляет индексы/колонку/таблицу. Существующие сессии получают `device_id = NULL` (обратная совместимость).

## 2. Сервер

- `POST /auth/login` теперь читает опциональные заголовки `x-opencord-device-id` (UUID) и `x-opencord-device-name` (очищенное имя ≤80 символов). Для известного `(user_id, device_key)` обновляет имя/last_seen/revoked_at; для нового — создаёт строку `devices`. Создаваемая сессия получает `device_id`. Без заголовков поведение прежнее (`device_id = NULL`).
- `GET /devices` — список устройств текущего пользователя (`id, name, createdAt, lastSeenAt, revokedAt, current`) по `last_seen_at DESC`; `current` вычисляется сравнением заголовка device-id. Требует Bearer-сессию.
- `DELETE /devices/{id}` — помечает устройство `revoked_at`, удаляет его presence-соединения и отзывает все активные сессии этого устройства в одной транзакции. Возвращает 204; неизвестное/чужое/уже отозванное — 404.
- `server/src/routes/devices.rs`: сервис + unit-тест `device_headers_are_validated_and_sanitized` (UUID-валидация, имя по умолчанию, ограничение длины, без control-символов).
- Маршруты добавлены в `server/src/lib.rs`; модуль — в `routes/mod.rs`.

## 3. Tauri-хост

- Добавлена зависимость `uuid` (v4, serde); Cargo.lock обновлён.
- `device_identity(app)` читает/создаёт `app_data_dir()/device.json` с `{ id: UUID, name: "<COMPUTERNAME> — OpenCord" }`. Это стабильный ключ установки (идентификатор, **не секрет**).
- `auth_login` добавляет `x-opencord-device-id` / `x-opencord-device-name` к запросу входа.
- Новые команды (зарегистрированы в `generate_handler!`):
  - `device_identity_get() -> DeviceIdentity`;
  - `devices_list() -> Vec<DeviceInfoDto>` (GET /devices с Bearer + device-id);
  - `device_revoke(device_id)` (DELETE /devices/{id}).
- UI-экран «Устройства» и кнопка отзыва в React пока не добавлены — команды готовы для следующего пакета. Криптографических ключей устройства/attestation и E2EE в этом пакете нет (Stage 5).

## 4. Проверки

| Проверка | Результат |
|---|---|
| `server`: `cargo check --locked` | успешно |
| `server`: `cargo test --locked` | **13 passed, 0 failed** (11 unit в библиотеке + 2 main; новый тест device headers) |
| `src-tauri`: `cargo check` / `cargo test --locked` | успешно; **8 passed, 0 failed**; lock обновлён для `uuid` |
| `npm run tauri build -- --no-bundle` | exit 0; `src-tauri/target/release/opencord.exe` пересобран с новыми командами устройств |
| Миграция на production-БД | `BEGIN; <up.sql>; ROLLBACK;` — CREATE TABLE/INDEX, ALTER TABLE/CREATE INDEX прошли; после ROLLBACK таблицы `devices` нет (`0`) |

## 5. Выкладка на VPS

1. Бэкап `backup.sh` → `/opt/opencord/backups/20261222T220513Z`.
2. Откат-образ: текущий `opencord-backend` сохранён тегом `opencord-backend:pre-d41-20261223`; исходники — `/opt/opencord/backups/source-before-d41-20261223.tar.gz`.
3. На VPS установлены: `server/src/lib.rs`, `routes/mod.rs`, `routes/auth.rs`, `routes/devices.rs`, миграции `20261224000000_device_identity.{up,down}.sql`.
4. Миграция проверена в rolled-back транзакции; образ пересобирается, после запуска проверяются health/logs/применение версии `20261224000000`.

**Итог выкладки (успешно):** образ пересобран и выложен; `opencord-backend-1` healthy, `/health/ready` → `{"status":"ready","database":"connected"}`, SQLx применил `20261224000000` (`20261224000000|t` в `_sqlx_migrations`), таблица `devices` создана, логи `migrations are up to date` / `OpenCord server listening`, ошибок нет. Новый образ — `sha256:a923245c0a94…`, откат-образ `opencord-backend:pre-d41-20261223` сохранён.

## 6. Откат

Код: `git revert` коммита. На VPS: вернуть образ `opencord-backend:pre-d41-20261223` (`docker tag … latest` + `up -d --no-deps backend`); откат схемы после применения миграции — выполнить down-SQL (DROP колонки/индексов/таблицы `devices`, данные сообщений/пользователей сохраняются), удалить запись версии `20261224000000` из `_sqlx_migrations` либо восстановить БД из бэкапа. Бэкап: `/opt/opencord/backups/20261222T220513Z`.
