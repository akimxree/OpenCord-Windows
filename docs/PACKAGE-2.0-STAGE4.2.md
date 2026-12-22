# OpenCord 2.0 — этап 4, пакет 4.2: UI управления устройствами и привязка текущей сессии

**Дата:** 23.12.2026. **Область:** клиент/Tauri + сервер (`auth_me`). Миграций нет.

Продолжение [пакета 4.1](PACKAGE-2.0-STAGE4.1.md): пользователь может увидеть свои устройства в настройках и отозвать лишнее; уже существующая активная сессия привязывается к устройству без повторного входа.

## 1. Клиент / Tauri

- `src/components/call/AudioVideoSettings.tsx`:
  - при открытии настроек вызывается Tauri-команда `devices_list`;
  - новый раздел «Устройства»: имя, пометка «Это устройство» для текущего, дата последней активности для остальных, статус «Отозвано»;
  - кнопка «Отозвать» у нескрытых устройств с `window.confirm(...)`, состоянием «Отзываем…», повторной загрузкой списка после успеха и выводом ошибки.
- Новые ключи локализации ru/en: `settings.devices`, `deviceCurrent`, `deviceRevoke`, `deviceRevoking`, `deviceRevoked`, `devicesEmpty`, `devicesLoadError`, `deviceRevokeConfirm`.
- CSS `.oc-device-list/.oc-device-row` в `src/localization/localization.css`.
- `auth_restore` (Tauri) теперь принимает `AppHandle`, читает/создаёт `device.json` и отправляет `x-opencord-device-id` / `x-opencord-device-name` в `GET /auth/me`.

## 2. Сервер (`POST /auth/me`)

`server/src/routes/auth.rs`: после успешной проверки токена, при наличии device-заголовков, устройство upsert’ится в `devices` и текущая сессия (`sessions.device_id`) привязывается к нему. Это позволяет увидеть в списке устройство, которое вошло ещё до появления device identity (миграция 4.1), без выхода из аккаунта. Старые клиенты без заголовков не затрагиваются `device_id` остаётся NULL.

## 3. Проверки

| Проверка | Результат |
|---|---|
| `npx tsc --noEmit` | 0 ошибок |
| `server`: `cargo test --locked` | **13 passed, 0 failed** |
| `src-tauri`: `cargo test --locked` | **8 passed, 0 failed** |
| `npm run tauri build -- --no-bundle` | exit 0; `src-tauri/target/release/opencord.exe` пересобран |
| Серверный деплой | см. раздел 4 |

## 4. Выкладка

1. Бэкап `backup.sh` → `/opt/opencord/backups/20261222T221424Z`.
2. Откат-образ `opencord-backend:pre-d42-20261223` (образ 4.1); на VPS обновлён только `server/src/routes/auth.rs` (без миграций).
3. Образ пересобран и выложен; проверка `/health/ready`/логов — итог ниже.

**Итог выкладки (успешно):** `opencord-backend-1` пересоздан и healthy, `/health/ready` → `{"status":"ready","database":"connected"}` (200 с первой проверки), логи `migrations are up to date` / `OpenCord server listening`, ошибок нет. Новый образ — `sha256:b9c2b1f0ba77…`, откат-образ `opencord-backend:pre-d42-20261223` сохранён. Миграций не было.

## 5. Ограничения

- Отзыв устройства отзывает все его сессии и presence-соединения; текущее устройство нельзя отозвать из UI (кнопка не показывается). Данные устройства — идентификатор, не криптографический ключ; E2EE/attestation — Stage 5.
- Локализация дат последней активности использует системную локаль (`Date.toLocaleString`) — мелкий остаток Stage 2.
- Двухклиентный сценарий (второе устройство → отзыв → разлогин) не проверялся вживую по указанию пользователя.

## 6. Откат

`git revert` коммита; на VPS — вернуть образ `opencord-backend:pre-d42-20261223` (`docker tag … latest && up -d --no-deps backend`). Схема БД не менялась.
