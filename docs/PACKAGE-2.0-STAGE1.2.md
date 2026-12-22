# OpenCord 2.0 — пакет 1.2: P1-исправления надёжности и безопасности

**Дата:** 22.12.2026. **Область:** сервер (Rust/Axum) + Tauri-хост + клиент (React), без миграций БД. Пакет закрывает P1-дефекты аудита, проверка которых не требует двух клиентов: D2 (reply-поля), D6 (политика прочтения), D7 (сигнатуры вложений), D10 (события на другие устройства автора), D14 (утечка AudioContext).

## 1. Что исправлено

### D2 — reply-поля во всех ответах и live-обновлениях

- `server/src/routes/messages.rs`: добавлена единая проекция `MESSAGE_SELECT` + `message_from_row` / `fetch_message`, которая возвращает `replyToMessageId`, `replyToAuthor`, `replyToContent` (имя автора и текст исходного сообщения с учётом его удаления).
- `send`, `edit`, `delete` теперь после изменения строки читают сообщение через эту проекцию. Раньше `edit`/`delete` возвращали `replyToAuthor = null`, `replyToContent = null`, а `send` пытался взять отсутствующие колонки через `unwrap_or(None)` и тоже терял поля.
- `src/App.tsx`: `refreshHistory` теперь переносит `replyToAuthor`/`replyToContent` при обновлении существующих сообщений (раньше обновлялся только live-путь); `message.created` сохраняет reply-поля; `message.updated` обновляет их.
- `direct_conversation`/`history` уже возвращали reply-поля — поведение сохранено.

### D7 — проверка сигнатур вложений на сервере

- `server/src/routes/attachments.rs`: во время потоковой загрузки сохраняются первые 64 байта тела; до переименования `.part` в финальный файл проверяется соответствие заявленного `Content-Type` реальному содержимому:
  - `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/bmp` — по magic bytes (PNG `89 50 4E 47...`, JPEG `FF D8 FF`, GIF87a/GIF89a, RIFF/WEBP, BM);
  - `image/svg+xml` — начало документа должно быть `<svg` или XML-пролог с `<svg`;
  - прочие типы (PDF, ZIP, octet-stream и т.п.) ведут себя как раньше — отдаются только как `Content-Disposition: attachment` + `nosniff`.
- При несоответствии `.part`-файл удаляется, клиент получает `400`, запись в БД не создаётся.
- Добавлен unit-тест `image_upload_mime_matches_magic_bytes` (см. `server/src/routes/attachments.rs`).

### D6 — политика прочтения

- `src/App.tsx`: при начальной загрузке входящие сообщения всегда помечаются доставленными, но **прочитанными только если окно видимо и в фокусе** — так же, как live-путь. Раньше начальная загрузка помечала все входящие прочитанными даже в фоне.
- Добавлен `readReportedRef` и обработчики `window.focus` / `document.visibilitychange`: при возвращении в окно непрочитанные входящие помечаются прочитанными один раз; при ошибке отметка снимается для повтора.

### D10 — синхронизация сообщений между устройствами автора

- Сервер (`messages.rs`): события `message.created`, `message.updated`, `message.deleted` теперь могут рассылаться и сессиям автора, а не только собеседнику.
- **Совместимость со старыми клиентами:** self-fan-out включается только при наличии заголовка `x-opencord-fanout: self`. Tauri-хост нового клиента (`src-tauri/src/lib.rs`) добавляет этот заголовок к `messages_send`, `messages_edit`, `messages_delete`. Старый клиент заголовок не шлёт и продолжает получать только события собеседника — дублей у него не будет.
- `src/App.tsx`: ответ `messages_send` больше не добавляет сообщение, если событие `message.created` уже успело прийти по WebSocket (дедупликация по id). Создание, правка и удаление на другом устройстве автора теперь приходят в реальном времени.
- Единичный тест `self_fanout_is_opt_in_via_header` проверяет, что без заголовка/с неверным значением fan-out выключен.

### D14 — утечка AudioContext в настройках аудио/видео

- `src/components/call/AudioVideoSettings.tsx`: добавлен `audioContextRef`; `stopPreview` теперь закрывает AudioContext (а не только останавливает треки), при `catch` вызывается `stopPreview`, закрытие по `ended` идемпотентно. Раньше контекст создавался на каждый тест и не гарантированно закрывался, поскольку `track.stop()` не порождает событие `ended`.

## 2. Файлы пакета

- `server/src/routes/messages.rs` — проекция сообщений, reply-поля в send/edit/delete, opt-in fan-out, unit-тест.
- `server/src/routes/attachments.rs` — sniffing magic bytes, проверка SVG, тест.
- `src-tauri/src/lib.rs` — заголовок `x-opencord-fanout: self` для send/edit/delete.
- `src/App.tsx` — reply-поля в `refreshHistory`, политика прочтения при загрузке/focus/visibility, дедупликация send при self-fan-out.
- `src/components/call/AudioVideoSettings.tsx` — закрытие AudioContext.
- `docs/PACKAGE-2.0-STAGE1.2.md` (этот файл), обновления `docs/AUDIT_STAGE0.md`, `docs/ROADMAP.md`.

## 3. Совместимость и миграции

- Миграций БД **нет**, схема не менялась.
- Старый сервер + новый клиент: заголовок `x-opencord-fanout` игнорируется, reply-поля в ответах send/edit/delete могут отсутствовать (клиент показывает fallback из локального оригинала), проверка сигнатур на сервере старая. Клиент работоспособен.
- Новый сервер + старый клиент: старый клиент не получает собственных событий (поведение не изменилось), `send/edit/delete` возвращают дополнительные поля, которые старый клиент уже умеет читать. REST API не ломается: новые поля — существующие поля `MessageDto`, заголовок опционален.
- Откат: `git revert` коммита пакета; на VPS — вернуть предыдущий образ `opencord-backend:pre-p1-20261222` и исходники из `/opt/opencord/backups/source-before-p1-20261222.tar.gz`, затем `docker compose up -d --no-deps backend`. Бэкап БД/storage перед выкладкой — `/opt/opencord/backups/20261222T203132Z`.

## 4. Проверки

| Проверка | Результат |
|---|---|
| `npx tsc --noEmit` | 0 ошибок |
| `npm run build` | успешно |
| `server`: `cargo check --locked` | успешно |
| `server`: `cargo test --locked` | **8 passed, 0 failed** (6 unit-тестов в библиотеке + 2 в `main`); добавлены тесты `image_upload_mime_matches_magic_bytes`, `self_fanout_is_opt_in_via_header` |
| `src-tauri`: `cargo check --locked` | успешно |
| `src-tauri`: `cargo test --locked` | **8 passed, 0 failed** |
| `npm run tauri build -- --no-bundle` | exit 0; `src-tauri/target/release/opencord.exe` пересобран с новым Tauri-хостом (заголовок self-fan-out) |
| Реальный VPS-прогон | см. раздел 5 (обновляется после сборки/выкладки) |

## 5. Выкладка на VPS (с резервной копией и откатом)

Production-доступ предоставлен пользователем; работы выполнялись только после бэкапа.

1. **Бэкап:** `sudo bash /opt/opencord/app/deploy/backup.sh` → создан `/opt/opencord/backups/20261222T203132Z` (PostgreSQL dump, storage, caddy, turn certs; backend автоматически остановлен на время дампа и запущен снова).
2. **Откат-образ:** текущий `opencord-backend:latest` (sha256 `81fdc4dced0b…`) сохранён тегом `opencord-backend:pre-p1-20261222`.
3. **Бэкап исходников:** `/opt/opencord/backups/source-before-p1-20261222.tar.gz` (каталог `server/src` до изменений).
4. **Файлы:** на VPS установлены обновлённые `server/src/routes/messages.rs` и `server/src/routes/attachments.rs`.
5. **Сборка/запуск (первая попытка):** образ собрался (≈7 мин), но новый контейнер ушёл в restart-loop с ошибкой `VersionMissing(20261222180000)`, `/health/ready` отдавал 502. Причина: в каталоге `/opt/opencord/app/server/migrations` на VPS не оказалось уже применённой в БД миграции `20261222180000_presence_session_lifecycle` (она лежала в `/home/ubuntu/opencord-16.1-stage/server/migrations/`), а Dockerfile компилирует миграции в бинарник. **Сразу выполнен откат:** тег `opencord-backend:latest` возвращён на `pre-p1-20261222`, `up -d --no-deps backend` — `/health/ready` снова 200. Сервис был недоступен около минуты.
6. **Исправление комплекта и повторная выкладка:** SHA-256 файлов миграции из staging совпал с локальным репозиторием, SHA-384 `up`-файла (`e97f30b5…`) совпал с checksum в production `_sqlx_migrations` для версии `20261222180000`. Оба файла миграции (up/down) установлены в `/opt/opencord/app/server/migrations/`; **схема БД не менялась**. Образ пересобран (≈7 мин) и контейнер пересоздан.
7. **Итог:** `opencord-backend-1` — `Up … (healthy)`, `/health/ready` → `{"status":"ready","database":"connected"}`, лог: `database connected, migrations are up to date, and stale presence sessions were cleared`, `OpenCord server listening`. Новый образ: `sha256:14831b1c4180…`; откат-образ `opencord-backend:pre-p1-20261222` = `sha256:81fdc4dced0b…` сохранён. Временный staging `~/oc-p1-20261222` удалён.

Откат при проблеме после успешной выкладки: `docker tag opencord-backend:pre-p1-20261222 opencord-backend:latest && docker compose --env-file .env.production -f compose.production.yml up -d --no-deps backend`. Полный бэкап БД/storage/caddy/turn — `/opt/opencord/backups/20261222T203132Z`.

## 6. Что осталось в плане

- D5 (idempotency key + транзакция сообщения/квитанций) — не входил в этот пакет.
- D8 (реальные уведомления/звуки), D12–D13 (потоковые вложения/GC), D16 (CSP, rate limit), локализация, локальная БД, P2P/E2EE и остальные этапы 2–10 — по плану `docs/AUDIT_STAGE0.md`.
- Проверка на двух реальных клиентах (включая self-fan-out на втором устройстве, звук демонстрации) пропускается по указанию пользователя до появления стенда/устройств; unit-тесты и сборки выполняются.
