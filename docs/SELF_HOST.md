# OpenCord Self-Host за одну команду

Требуется Docker Engine (или Docker Desktop) с Compose v2. Больше ничего настраивать вручную не нужно.

```bash
docker compose up -d --wait
```

Команда поднимает четыре сервиса:

| Сервис | Назначение |
| --- | --- |
| `secrets-init` | один раз создаёт секреты в `./data/selfhost` (права 0600) |
| `db` | PostgreSQL 17, только внутренняя сеть, healthcheck `pg_isready` |
| `backend` | OpenCord API (Axum), ждёт `db` healthy, healthcheck `/health/ready` |
| `caddy` | обратный прокси: HTTP на `http://localhost:8080` или HTTPS для домена |

## Первый запуск

1. `docker compose up -d --wait` — дождитесь статуса `healthy` у `backend`.
2. Покажите одноразовый токен первого администратора:

   ```bash
   docker compose logs secrets-init
   # или: cat data/selfhost/bootstrap_token
   ```

3. Создайте администратора (пароль от 12 символов). Пока в базе нет пользователей,
   токен из `OPENCORD_BOOTSTRAP_TOKEN` обязателен, и первый аккаунт получает
   `is_admin = true`. Пароля по умолчанию не существует.

   ```bash
   curl -s -X POST http://localhost:8080/auth/register \
     -H "Content-Type: application/json" \
     -d '{"username":"admin","displayName":"Admin","password":"<пароль>","bootstrapToken":"<токен>"}'
   ```

   Клиент 0.4.5 не показывает выбор сервера на экране входа. Укажите адрес через
   переменную окружения `OPENCORD_API_BASE=http://localhost:8080` перед запуском
   клиента либо сохраните `{"url":"http://localhost:8080"}` в файле
   `server.json` каталога данных приложения (для Windows это
   `%APPDATA%\com.opencord.desktop\server.json`). Переменная окружения имеет
   приоритет над файлом. HTTP допустим только для `localhost` и `127.0.0.1`;
   для остальных адресов release-сборка требует HTTPS.

4. После создания первого администратора токен больше не действует: регистрация
   управляется переменной `OPENCORD_REGISTRATION_MODE`.

## Секреты

Файлы в `./data/selfhost` создаются один раз, монтируются в контейнеры только для чтения
и не попадают в Git (`/data/` в `.gitignore`):

| Файл | Назначение |
| --- | --- |
| `postgres_password` | пароль PostgreSQL |
| `database_url` | строка подключения `postgres://…` для backend |
| `bootstrap_token` | одноразовый токен первого администратора |
| `turn_shared_secret` | общий секрет Coturn (если включён профиль `turn`) |

Секреты передаются в контейнеры через файлы (`DATABASE_URL_FILE`,
`POSTGRES_PASSWORD_FILE`, `OPENCORD_BOOTSTRAP_TOKEN_FILE`,
`TURN_SHARED_SECRET_FILE`), поэтому пароли не видны в `docker inspect` и логах.
Чтобы перегенерировать секрет, остановите стек, удалите файл и запустите снова
(для `postgres_password` это потребует пересоздания тома базы).

## Режимы регистрации

`OPENCORD_REGISTRATION_MODE` (по умолчанию `closed` для self-host compose):

- `closed` — регистрация закрыта, новых пользователей создаёт только администратор через приглашения или `opencord-admin`;
- `invite` — регистрация по одноразовому/многоразовому коду приглашения;
- `open` — свободная регистрация.

Приглашения выдаёт администратор (Bearer-токен сессии администратора):

```bash
curl -s -X POST http://localhost:8080/admin/registration-invites \
  -H "Authorization: Bearer <токен>" -H "Content-Type: application/json" \
  -d '{"maxUses":1,"expiresInSeconds":86400}'
```

Новый пользователь передаёт код в поле `inviteCode` запроса `POST /auth/register`:

```bash
curl -s -X POST http://localhost:8080/auth/register -H "Content-Type: application/json" \
  -d '{"username":"friend","displayName":"Friend","password":"<пароль>","inviteCode":"<код>"}'
```

Публичная информация о режиме: `GET /server/info`.
Локальный CLI без ограничения «два аккаунта»: `cargo run --bin opencord-admin -- --admin`
(принимает `DATABASE_URL` из окружения или `.env`).

## Свой домен и HTTPS

```bash
OPENCORD_DOMAIN=chat.example.com OPENCORD_HTTP_PORT=80 OPENCORD_HTTPS_PORT=443 \
  docker compose up -d --wait
```

Caddy (`deploy/Caddyfile`) сам получает и обновляет сертификат Let's Encrypt.
Клиенты требуют HTTPS для любого адреса, кроме `localhost`/`127.0.0.1`.
Для проверки готовности: `curl https://chat.example.com/health/ready` → `{"status":"ready","database":"connected"}`.

## TURN (звонки за NAT) и FCM (пуши)

```bash
TURN_URLS="turn:chat.example.com:3478?transport=udp,turn:chat.example.com:3478?transport=tcp" \
  docker compose --profile turn up -d --wait
```

`coturn` читает секрет из `data/selfhost/turn_shared_secret`, backend выдаёт
краткоживущие учётные данные через `/calls/ice-config`. Для внешнего IP задайте
`TURN_EXTERNAL_IP`. STUN по умолчанию — публичные серверы Google (`STUN_URLS`).

FCM необязателен. Положите JSON сервис-аккаунта в `data/fcm/service-account.json`
и добавьте `docker-compose.override.yml`:

```yaml
services:
  backend:
    environment:
      GOOGLE_APPLICATION_CREDENTIALS: /run/fcm/service-account.json
    volumes:
      - ./data/fcm/service-account.json:/run/fcm/service-account.json:ro
```

Где взять данные для FCM: в Firebase Console откройте проект Android-приложения →
Project settings → Service accounts → Generate new private key. Полученный JSON
положите только на сервер как `data/fcm/service-account.json` и смонтируйте по
примеру выше. Это серверный ключ, его нельзя класть в APK или коммитить. Файл
`google-services.json` нужен только при локальной сборке Android-клиента и содержит
публичные идентификаторы приложения, а не серверный секрет. После изменения
переменной перезапустите backend; если ключа нет, сервер пишет предупреждение
`FCM push skipped: GOOGLE_APPLICATION_CREDENTIALS is not configured`. Для проверки
доставки отправьте сообщение с другого аккаунта при закрытом или свёрнутом Android-
клиенте. Пользователь может отключить уведомления в системных настройках Android
или в настройках уведомлений OpenCord.

## Резервное копирование и восстановление

```bash
# база данных
docker compose exec db sh -c 'PGPASSWORD=$(cat /run/secrets/postgres_password) pg_dump -U opencord -Fc opencord' > backup.dump
# файлы (вложения, кэш Git-зеркал, секреты)
tar -czf opencord-data.tgz data/

# восстановление
docker compose stop backend caddy
docker compose exec -T db sh -c 'PGPASSWORD=$(cat /run/secrets/postgres_password) pg_restore --clean --if-exists -U opencord -d opencord' < backup.dump
tar -xzf opencord-data.tgz
docker compose up -d --wait
```

Каталоги данных: `./data/postgres`, `./data/storage` (вложения и `storage/git/<guild_id>` —
изолированные зеркала Git-репозиториев гильдий), `./data/selfhost`, `./data/caddy`.

## Обновление

```bash
git pull
docker compose up -d --build --wait
```

Миграции применяются автоматически при старте backend (`sqlx::migrate!`).
Для гильдий в образ backend добавлен `git`: синхронизация конфигурации идёт через
CLI без хуков и подмодулей, вебхук — `POST /guilds/{id}/webhook`.

## Проверка без Docker-демона

В среде сборки Docker-демон был недоступен, поэтому конфигурация проверена статически:

```bash
docker compose config --quiet
docker compose --profile turn config --quiet
```

Живой smoke-тест `docker compose up -d --wait` на машине с Docker не выполнялся.
Старый dev-стек (PostgreSQL и Coturn с публикацией портов) сохранён в `docker-compose.dev.yml`.
