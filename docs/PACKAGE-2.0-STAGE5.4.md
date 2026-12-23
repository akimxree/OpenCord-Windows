# OpenCord 2.0 — этап 5, пакет 5.4: signed prekey bundles (инфраструктура X3DH)

**Дата:** 23.12.2026. **Область:** Tauri-хост, сервер, миграция. React не менялся.

Первый практический шаг к E2EE по плану `NEXT_STAGE_5.4_PLAN.md`: устройства публикуют подписанные X25519 prekey bundles и одноразовые prekeys, сервер проверяет Ed25519-подпись и выдаёт bundle собеседнику с одноразовым OTP. **X3DH/Double Ratchet и шифрование сообщений ещё не реализованы.**

## 1. БД (`20261226000000_device_prekeys`)

- `devices`: `signed_prekey_public TEXT`, `signed_prekey_signature TEXT`, `signed_prekey_created_at TIMESTAMPTZ`.
- `device_one_time_prekeys(device_id → devices ON DELETE CASCADE, key_id INT, public_key TEXT, used_at TIMESTAMPTZ, PRIMARY KEY(device_id,key_id))` + частичный индекс по неиспользованным.
- Down удаляет таблицу/колонки; только additive.

## 2. Tauri (`src-tauri/src/lib.rs`, зависимость `x25519-dalek`)

- `device_signing_keypair(app)` — Ed25519 identity key из зашифрованного `device-signing-key.json` (5.3).
- `ensure_device_prekeys(app)` — при первом вызове генерирует X25519 signed prekey + 20 one-time prekeys (`StaticSecret::from` 32 случайных байт из `ring::rand::SystemRandom`, публичные — `PublicKey::from`), приватные части хранятся только в зашифрованном `device-prekeys.json` (storage 5.1). Повторный вызов читает готовый файл.
- `prekeys_publish_inner(app)`: подписывает сообщение `opencord-prekey-v1|<device_id>|<signed_prekey_public>` Ed25519 identity key, отправляет `POST /devices/prekeys` с device-заголовками; вызывается best-effort после успешных `auth_login`/`auth_restore`, плюс команда `prekeys_publish` (зарегистрирована).
- Публичный ключ identity загружается/генерируется как в 5.3; заголовок device-public-key не нужен (сервер уже хранит его с login/restore).

## 3. Сервер (`server/src/routes/devices.rs`, зависимость `ring`)

- `POST /devices/prekeys` (Bearer + device-id): находит активное устройство пользователя, проверяет base64/размеры (32/32/64), Ed25519-подпись сообщения по сохранённому `devices.public_key`; при ошибке — 400. Транзакционно обновляет signed prekey/created_at и заменяет набор one-time prekeys (≤100, уникальные key_id); 204.
- `GET /devices/{id}/prekey-bundle`: только для устройства собеседника из общей переписки; возвращает `deviceId,userId,publicKey,signedPrekeyPublic,signedPrekeySignature,signedPrekeyCreatedAt,oneTimePrekey?`; в транзакции атомарно помечает `used_at=now()` один OTP (`UPDATE … WHERE used_at IS NULL AND key_id=(SELECT … LIMIT 1) RETURNING …`). Если prekeys не опубликованы — 404.
- Маршруты добавлены в `server/src/lib.rs`; старый `DELETE /devices/{id}` и остальные не менялись. Отзыв устройства удаляет его OTP через FK cascade; `public_key` не сбрасывается.

## 4. Что осталось (5.5+)

- **Нет** Tauri-команды получения peer bundle и **нет** X3DH-согласования / Double Ratchet / шифрования сообщений и вложений: сервер по-прежнему хранит plaintext.
- Нет ротации signed prekey/пополнения OTP (публикация заменяет bundle); нет подписи/верификации смены identity key в UI и safety number.
- Нет автотеста Ed25519-верификации publish endpoint (unit-тесты device-заголовков есть); сценарий публикации проверяется при реальном входе нового клиента.
- При публикации после входа: `prekeys_publish_inner` best-effort, ошибки не ломают вход; на старом сервере (без `/devices/prekeys`) будет 404 и prekeys не опубликуются.
- **Дополнение (исправление контракта):** подпись строится с `device_key`, поэтому `GET /devices/{id}/prekey-bundle` теперь возвращает `deviceKey` (`PrekeyBundleDto.device_key`), а Tauri DTO получил `deviceKey`; добавлена команда `peer_prekey_verify(bundle)` — проверяет base64/размеры (32/32/64) и Ed25519-подпись сообщения `opencord-prekey-v1|<deviceKey>|<signedPrekeyPublic>` через `ring`, возвращает bool. Без этого клиент не мог проверить подпись. VPS-деплой исправления: бэкап `/opt/opencord/backups/20261223T122845Z`, тег `pre-d54b-20261223`.

## 5. Проверки и выкладка

| Проверка | Результат |
|---|---|
| `server`: `cargo test --locked` | 13 passed (11 unit + 2 main) после обновления lock для `ring` |
| `src-tauri`: `cargo check` / `cargo test --locked` | успешно, 9 passed (включая `prekey_verify_tests`; lock обновлён для `x25519-dalek`) |
| Миграция на production-БД | `BEGIN; <up.sql>; ROLLBACK;` — 3× ALTER TABLE, CREATE TABLE, CREATE INDEX, ROLLBACK |
| `npm run tauri build -- --no-bundle` | exit 0; `opencord.exe` пересобран |
| VPS | бэкап `/opt/opencord/backups/20261223T121627Z`, откат-образ `opencord-backend:pre-d54-20261223`; выложено: `20261226000000|t`, healthy, `/health/ready` = ready, образ `sha256:07b36c456905…` |

**Итог:** сборка и выкладка успешны; миграция `20261226000000` применена, контейнер healthy, ошибок в логах нет.
