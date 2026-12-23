# OpenCord 2.0 — этап 5, пакет 5.3: криптографическая идентичность устройства (Ed25519)

**Дата:** 23.12.2026. **Область:** Tauri-хост + сервер + миграция. React не менялся.

Первый инфраструктурный шаг E2EE по [модели угроз](E2EE_THREAT_MODEL.md): у устройства появляется настоящая Ed25519-пара ключей, публичный ключ регистрируется на сервере и доступен в `/devices`; приватный ключ никогда не покидает устройство и хранится только в зашифрованном локальном кэше.

## 1. Tauri

- `device_public_key(app)`:
  - при первом вызове генерирует Ed25519 PKCS#8 через `ring::signature::Ed25519KeyPair::generate_pkcs8(SystemRandom)`;
  - приватный ключ хранится в `device-signing-key.json` через `storage::save_json` → зашифрован ChaCha20-Poly1305 (ключ в Windows Credential Manager, пакет 5.1);
  - возвращает base64 (raw 32-byte) публичный ключ; при последующих запусках читает ключ из файла и пересчитывает public key.
- Заголовок `x-opencord-device-public-key` добавлен к `auth_login`, `auth_restore`, `devices_list`, `device_revoke` (там, где уже отправлялся device-id).
- Ошибки генерации/повреждения ключа возвращаются явно (не тихий fallback).

## 2. Сервер и БД

- Миграция `20261225000000_device_public_keys`: `devices.public_key TEXT`, `devices.public_key_updated_at TIMESTAMPTZ`; down удаляет колонки.
- `server/src/routes/devices.rs`:
  - `header_device_public_key(headers)` — декодирует base64 и принимает только ровно 32 байта (raw Ed25519), иначе игнорирует заголовок; canonical base64.
  - `upsert_current_device(state, user_id, headers) -> Option<Uuid>` — единый upsert: имя, last_seen, revoked_at=NULL, `public_key=COALESCE(EXCLUDED.public_key, devices.public_key)`, `public_key_updated_at=now()` при новом ключе. Используется и `/auth/login`, и `/auth/me`.
  - `DeviceDto` в `GET /devices` теперь включает `publicKey?: string` (публичный ключ, не секрет).
- Новый unit-тест проверяет отклонение не-base64/неверной длины и принятие 32-байтного ключа.

## 3. Что это НЕ делает

- E2EE сообщений/вложений всё ещё отсутствует; публичный ключ пока только регистрируется/хранится (основа для prekeys/подписанных bundle в 5.4).
- Нет подписи/верификации ключа, prekey bundle, ratchet, safety number, шифрования ключей между устройствами.
- UI устройств показывает сокращённый отпечаток `publicKey` (`Public key: …`, полный ключ — в `title`); данные приходят из `devices_list`.
- Текущее устройство получит `public_key` после входа/`auth_restore` с новым Tauri-хостом (headers только в новом клиенте). Старые клиенты не затронуты.

## 4. Проверки и выкладка

| Проверка | Результат |
|---|---|
| `server`: `cargo test --locked` | 13 passed (11 unit + 2 main; обновлённый тест device headers) |
| `src-tauri`: `cargo test --locked` | 8 passed, 0 failed |
| Миграция на production-БД | `BEGIN; <up.sql>; ROLLBACK;` — оба `ALTER TABLE` прошли, откат успешен |
| `npm run tauri build -- --no-bundle` | exit 0; `src-tauri/target/release/opencord.exe` пересобран |
| VPS | бэкап `/opt/opencord/backups/20261223T114753Z`, откат-образ `opencord-backend:pre-d53-20261223`; образ выложен: `20261225000000|t`, healthy, `/health/ready` = ready, образ `sha256:97ad1f66fb33…` |

**Итог:** сборка и выкладка успешны; миграция `20261225000000` применена, контейнер healthy, ошибок в логах нет.

**Дополнение:** в `AudioVideoSettings` добавлена строка с сокращённым отпечатком публичного ключа устройства (`publicKey.slice(0, 16)…`, полный ключ в `title`), ключи `settings.deviceKey` (ru/en); `tsc --noEmit` 0 ошибок, Tauri release пересобран (exit 0).
