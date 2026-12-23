# OpenCord 2.0 — план Stage 5.4: подписанные prekey bundles устройств

**Дата:** 23.12.2026. **Статус:** план, не реализовано. Основано на [E2EE_THREAT_MODEL.md](E2EE_THREAT_MODEL.md) и фактическом коде после пакета 5.3.

## Уже есть (фундамент)

- `devices`: `id,user_id,device_key,name,created_at,last_seen_at,revoked_at,public_key,public_key_updated_at` (миграция `20261225000000`).
- Tauri: `device-signing-key.json` (Ed25519 PKCS#8, шифруется storage 5.1), `device_public_key()` → raw 32B base64; заголовок `x-opencord-device-public-key` в login/restore/devices.
- Сервер: `header_device_public_key` валидация base64/32B, `upsert_current_device`, `GET /devices` c `publicKey`; UI списка устройств + SHA-256 отпечаток.
- Локальный кэш/outbox/профиль шифруются ChaCha20-Poly1305.

## Шаги 5.4 (по файлам)

1. **Миграция `20261226000000_device_prekeys`**
   - `devices.signed_prekey_public TEXT`, `devices.signed_prekey_signature TEXT`, `devices.signed_prekey_created_at TIMESTAMPTZ`;
   - `device_one_time_prekeys(device_id UUID REFERENCES devices(id) ON DELETE CASCADE, key_id INT, public_key TEXT, used_at TIMESTAMPTZ, PRIMARY KEY(device_id,key_id))`;
   - down: drop table/columns; только additive.
2. **Tauri `src-tauri/src/lib.rs`**
   - вынести `device_keypair()` (чтение/создание Ed25519 из `device-signing-key.json`) — переиспользовать в `device_public_key`;
   - `signed_prekey_bundle()`: сгенерировать X25519 signed prekey (ring `agreement::X25519`; приватная часть хранится в отдельном зашифрованном `device-prekeys.json`), подписать `signed_prekey_public` Ed25519 identity key (AAD: `opencord-device-prekey-v1|device_id|public_key`), вернуть `{ keyId, publicKey, signature, createdAt }`;
   - one-time prekeys: N=20 пар X25519, публичные — в бандл, приватные — в `device-prekeys.json`; при использовании удалять;
   - отправить `x-opencord-prekey-bundle` (JSON base64) в login/restore/devices; либо отдельная команда `prekeys_publish` (предпочтительно, чтобы не раздувать login).
3. **Сервер `routes/devices.rs`**
   - `POST /devices/prekeys` (bearer + device headers + JSON bundle): проверить Ed25519-подпись (ring `signature::ED25519`, публичный ключ из `devices.public_key`), сохранить signed prekey + one-time prekeys (upsert/заменить); вернуть 204;
   - `GET /devices/{id}/prekey-bundle`: отдать `public_key`, signed prekey + signature + один неиспользованный one-time prekey (атомарно пометить `used_at`), только для участника той же переписки; 404 если нет;
   - отзыв устройства (`revoke`) также удаляет его prekeys (`ON DELETE`/DELETE); при смене public_key очищать старые prekeys.
   - Unit-тесты: подпись верифицируется только правильным ключом; AAD/формат JSON; отсутствие prekey → 404.
4. **Tauri-команды** `prekeys_publish()`/`peer_prekey_bundle(device_id)` для клиента; кэшировать peer bundle до использования.
5. **UI** (после серверной части): в списке устройств — статус «Prekeys опубликованы / нет»; предупреждение о смене ключа;
   безопасный вызов публикации при login/restore.
6. **Не входит в 5.4:** X3DH-согласование, Double Ratchet, шифрование сообщений/вложений и safety number — это 5.5–5.6. До них сервер по-прежнему хранит plaintext.

## Критерии выхода 5.4

- Сервер принимает только корректно подписанный bundle; подделка/чужая подпись → 400; one-time prekey выдаётся один раз.
- `cargo check/test`, `npx tsc --noEmit`, `tauri build` проходят; миграция проверена rolled-back транзакцией на production-БД; бэкап/тег отката перед деплоем (как в 4.1–5.3).
- Документация: обновить E2EE_THREAT_MODEL.md §4/статус, ROADMAP, AUDIT_STAGE0, README.

## Риски/вопросы до старта

- Нужна ли синхронизация приватных prekey-ключей между устройствами автора (в 1:1 X3DH каждый bundle — per-device; отправитель шифрует для конкретного устройства получателя; для двух устройств получателя нужно шифровать для обоих).
- Политика исчерпания one-time prekeys (fallback на signed prekey без OTP — допустимо, но помечать).
- Бэкап/восстановление ключей при переустановке — без него новая установка = новый device key (старая история E2EE не прочитается).
