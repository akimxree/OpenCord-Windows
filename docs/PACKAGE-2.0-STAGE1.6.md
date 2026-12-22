# OpenCord 2.0 — пакет 1.6: безопасность клиента и сервера (D16)

**Дата:** 22.12.2026. **Область:** Tauri-конфигурация/хост, сервер (rate limit, WS-аутентификация), клиент (реакция на истёкшую сессию). Миграций и изменений схемы БД нет.

Пакет закрывает основные пункты D16 аудита: CSP, лишние разрешения, rate limiting, глобальная обработка 401, таймауты соединения, токен в URL WebSocket.

## 1. Клиент/Tauri

### CSP (`src-tauri/tauri.conf.json`)

- Было `"csp": null` (CSP отсутствовала). Добавлены:
  - `csp` (production): `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: asset: http://asset.localhost; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost http://tauri.localhost; object-src 'none'; base-uri 'self'; frame-src 'none'`.
  - `devCsp` (для Vite HMR/React Refresh): то же + `'unsafe-inline'` в script-src и localhost/ws 1420 в connect-src.
- `style-src 'unsafe-inline'` вынужденно нужен для существующих inline-style атрибутов React; внешние скрипты/фреймы/объекты запрещены. `img-src`/`media-src` разрешают `data:`/`blob:` для предпросмотра вложений и вставки из буфера.
- IPC Tauri разрешён через `ipc:` и `http://ipc.localhost` (Windows), обычные HTTPS-запросы к API делает Rust-хост (reqwest), а не WebView, поэтому CSP не ограничивает адрес сервера.
- `tauri build --no-bundle` с новым конфигом проходит; отдельная ручная проверка UI внутри запущенного WebView2 в этом пакете не выполнялась (см. ограничения).

### Убраны лишние разрешения opener

- Из `src-tauri/capabilities/default.json` удалено `"opener:default"`.
- Из `src-tauri/src/lib.rs` удалена регистрация `.plugin(tauri_plugin_opener::init())`. Фронтенд плагин не использовал. Зависимость в `Cargo.toml` оставлена (не ломает `--locked`, можно убрать позже вместе с обновлением lock-файла).

### Таймауты HTTP и обработка 401

- Добавлен `http_client()` с `connect_timeout(10s)`; все 18 мест `reqwest::Client::new()` в Tauri-хосте переведены на него. Потоковые загрузки/скачивания не ограничены общим таймаутом (важно для больших вложений).
- `api_error(401)` теперь удаляет сохранённый токен из Windows Credential Manager (keyring), чтобы истёкшая/отозванная сессия не оставалась на диске.
- `src/App.tsx`: при ошибке `messagesError` или toast-сообщении «Сессия истекла…» выполняется `setAuthUser(null)` — приложение возвращается на экран входа вместо «зависшего» авторизованного UI.
- `auth_login`: HTTP 429 отображается понятной ошибкой «Слишком много попыток входа. Попробуйте через минуту.».

## 2. Сервер

### Rate limiter (`server/src/rate_limit.rs`)

- Новый модуль `RateLimiter` — скользящее окно на `Mutex<HashMap<String, VecDeque<Instant>>>`, с очисткой старых записей/больших таблиц.
- `AppState` получил `login_limiter: Arc<RateLimiter>` (10 попыток / 60 с на нормализованный username) и `upload_limiter: Arc<RateLimiter>` (30 загрузок / 300 с на user id). Оба создаются в `AppState::with_storage_dir`.
- `POST /auth/login`: попытка учитывается до проверки пароля; при превышении — `429 Too Many Requests` (`{"error":"too_many_requests"}`); после успешного входа счётчик username сбрасывается (`reset`).
- `POST /attachments`: после аутентификации проверяется `upload_limiter`; превышение → `429` без создания файла/записи.
- `AppError::TooManyRequests` добавлен и маппится на 429.
- Ограничения: лимитер in-memory в одном процессе Axum (при горизонтальном масштабировании потребуется общий store/Redis); при рестарте счётчики сбрасываются. Это осознанная защита от простого перебора/флуда, не распределённый WAF.

### WebSocket: токен только в заголовке

- `server/src/routes/ws.rs`: удалён fallback `?token=` и `WsQuery`; `extract_token` принимает только `Authorization: Bearer …`. Токен больше не попадает в URL/логи прокси.
- Tauri-хост уже передавал токен именно в заголовке; существующий клиент совместим. Сторонние/очень старые клиенты, использовавшие query-token, получат 401 — это намеренное ужесточение.

## 3. Файлы пакета

- `server/src/rate_limit.rs` (новый), `server/src/lib.rs`, `server/src/state.rs`, `server/src/error.rs`, `server/src/routes/auth.rs`, `server/src/routes/attachments.rs`, `server/src/routes/ws.rs`.
- `src-tauri/src/lib.rs`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`, `src/App.tsx`.
- `docs/PACKAGE-2.0-STAGE1.6.md`, `docs/ROADMAP.md`, `docs/AUDIT_STAGE0.md`, `README.md`.

## 4. Проверки

| Проверка | Результат |
|---|---|
| `server`: `cargo check --locked` | успешно |
| `server`: `cargo test --locked` | **12 passed, 0 failed** (10 unit в библиотеке + 2 main; добавлены `rate_limit::tests::blocks_after_limit_and_resets` и `window_expires`) |
| `src-tauri`: `cargo check --locked` | успешно |
| `src-tauri`: `cargo test --locked` | **8 passed, 0 failed** |
| `npx tsc --noEmit` | 0 ошибок |
| `npm run build` | успешно |
| `npm run tauri build -- --no-bundle` | exit 0; `src-tauri/target/release/opencord.exe` пересобран; CSP/конфиг прошли валидацию Tauri |
| Ручная проверка UI под CSP | release-клиент запущен на Windows: интерфейс и Tauri IPC загрузились под CSP, окно после проверки закрыто. Сценарии вложений/предпросмотра под CSP отдельно не перепроверялись. |

## 5. Выкладка сервера на VPS

1. **Бэкап:** `backup.sh` → `/opt/opencord/backups/20261222T211831Z`.
2. **Откат-образ:** текущий рабочий образ (`sha256:6821cf13b5a9…`, пакет 1.5) сохранён тегом `opencord-backend:pre-d16-20261222`; исходники — `/opt/opencord/backups/source-before-d16-20261222.tar.gz`.
3. **Файлы:** на VPS установлены обновлённые `server/src/{lib.rs,rate_limit.rs,state.rs,error.rs,routes/auth.rs,routes/attachments.rs,routes/ws.rs}`. Миграций нет, схема не меняется.
4. **Первая сборка D16 упала (exit 101):** `auth.rs` из локального репозитория не нашёл `presence::revoke_session`. Причина: каталог `/opt/opencord/app/server/src` на VPS был старее локального (отсутствовал актуальный `presence.rs` с lifecycle сессий), при этом БД уже содержала миграцию `20261222180000`. Рабочий контейнер не пересоздавался и оставался здоровым на `pre-d16` (`sha256:6821cf13b5a9…`).
5. **Исправление:** весь локальный `server/src` (проверенный `cargo check`/`cargo test`, с `rate_limit.rs` и актуальным `presence.rs`) синхронизирован в `/opt/opencord/app/server/src`; pre-D16 исходники сохранены в `/opt/opencord/backups/source-before-d16-20261222.tar.gz`. Миграций нет, схема не менялась. Образ успешно пересобран.
6. **Итог выкладки (успешно):** контейнер `opencord-backend-1` пересоздан и `healthy`, `/health/ready` → `{"status":"ready","database":"connected"}` (200 с первой проверки), логи `migrations are up to date` / `OpenCord server listening`, ошибок нет. Новый образ — `sha256:2e7d507409ff…`; откат-образ `opencord-backend:pre-d16-20261222` сохранён.
7. **Живая проверка лимитера:** 12 неудачных `POST /auth/login` для несуществующего тестового username дали `401 × 10`, затем `429 429`; существующие аккаунты не затрагивались. Проверка `GET /ws?token=invalid` без WebSocket-заголовков вернула 400 (обычный HTTP-ответ, не handshake); удаление query-token подтверждается кодом и сборкой.

## 6. Откат

- Код: `git revert` коммита пакета (клиент/сервер). На VPS — вернуть образ `opencord-backend:pre-d16-20261222` (`docker tag … latest` + `up -d --no-deps backend`), при необходимости распаковать архив исходников. Миграций нет, откат БД не требуется; бэкап `/opt/opencord/backups/20261222T211831Z` доступен.
- Осторожно: откат клиента на версию до CSP/opener-изменений не требуется для работы сервера; старый query-token WS-клиент после отката сервера снова начнёт работать, если его использовать.
