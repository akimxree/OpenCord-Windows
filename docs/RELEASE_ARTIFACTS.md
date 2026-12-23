# OpenCord 0.2.0 — локально собранные Windows-установщики

**Дата:** 24.12.2026. **Команда:** `npm run tauri build` (Tauri bundler, targets `all`). Сборка exit 0 (2 бандла); установщики **не подписаны Authenticode**, не опубликованы на HTTPS и не проверены установкой/обновлением поверх 0.1.0. Версия — `0.2.0` (не 2.0.0: release readiness всё ещё NO-GO).

| Артефакт | Размер | SHA-256 |
|---|---|---|
| [OpenCord_0.2.0_x64-setup.exe](<C:/Users/paanz/OneDrive/Документы/OpenCord/OpenCord/src-tauri/target/release/bundle/nsis/OpenCord_0.2.0_x64-setup.exe>) (NSIS) | 2.77 MiB (2 901 016 Б) | `498106138e2c7f8805edb08cf74a79bdbefb87d1c1f4dac840bb94ce05a9c95e` |
| [OpenCord_0.2.0_x64_en-US.msi](<C:/Users/paanz/OneDrive/Документы/OpenCord/OpenCord/src-tauri/target/release/bundle/msi/OpenCord_0.2.0_x64_en-US.msi>) (MSI) | 3.80 MiB (3 981 312 Б) | `8c52c1d3f5c38ba0b30a12011651fa711d44cde49275a3f0259d17f855631dbf` |

**Канал обновлений (выложен на VPS, 24.12.2026):**
- Приватный ключ подписи Ed25519 сгенерирован вне репозитория: `C:\secure\opencord-update-key.pem` (содержимое не коммитить и не публиковать).
- Публичный ключ для `OPENCORD_UPDATE_PUBLIC_KEY`: `H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY=` (raw base64 Ed25519, 32 Б).
- Хостинг: Caddy на VPS (`akimx.duckdns.org`) отдаёт статический каталог `/opt/opencord/data/updates` по пути `/updates/*` (без редиректа на SPA): `https://akimx.duckdns.org/updates/manifest.json` (200, application/json) и `https://akimx.duckdns.org/updates/OpenCord_0.2.0_x64-setup.exe` (200, 2 901 016 Б). В `deploy/compose.production.yml` добавлен ro-mount `../../data/updates:/srv/updates:ro`; прежние Caddyfile/compose сохранены в `/opt/opencord/backups/*.before-md0-*`.
- Подписанный `manifest.json`: version `0.2.0`, URL `https://akimx.duckdns.org/updates/OpenCord_0.2.0_x64-setup.exe`, sha256 `498106138e2c7f8805edb08cf74a79bdbefb87d1c1f4dac840bb94ce05a9c95e`, pubDate `2026-12-24`.
- Клиентам нужно задать `OPENCORD_UPDATE_MANIFEST_URL=https://akimx.duckdns.org/updates/manifest.json` и `OPENCORD_UPDATE_PUBLIC_KEY=H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY=` (процессная/пользовательская env). **Проверено живьём (24.12.2026):** установленный 0.1.0 с этими env увидел «Доступна версия 0.2.0», скачал установщик в `%APPDATA%\com.opencord.desktop\updates\OpenCord-0.2.0.exe` (SHA-256 совпал с манифестом), тихая установка NSIS `/S` обновила `%LOCALAPPDATA%\OpenCord\opencord.exe` до 0.2.0; после запуска сессия и переписка сохранились. Новый 0.2.0 без env показывает «Центр обновлений пока не настроен…», с env — «Установлена актуальная версия 0.2.0». Постоянная запись env в профиль Windows пользователя не выполнялась (нужна команда `setx`/перезаход); Authenticode-подписи нет.
- Локально проверен manifest-flow: при подмене манифеста на 0.2.1 (loopback) клиент открыл окно обновления; при недоступном установщике показал локализованную ошибку «Обновление не найдено на сервере обновлений. Попробуйте позже.»; на финальной сборке 0.2.0 — то же окно и та же локализованная ошибка (ru/en).

Архив 0.1.0 (перезаписанные файлы): NSIS 0.1.0 2 838 818 Б `ab614db808732c44991a16a704ddeb012df728f4574fc8c6703a93138d2ecdc7`; MSI 0.1.0 3 964 928 Б `53082c7491c5531ca82ddd9140aae5c2f55873a48dfc34cec12adaa2440bd27a` (файлы 0.1.0 ещё лежат рядом в `bundle/nsis` и `bundle/msi`).

Эти SHA-256 — хэши текущих локальных артефактов для справки; они **не** являются подписанным манифестом обновлений. Не коммитить приватный ключ, установщики и локальные пути пользователя в git. Каталог `src-tauri/target/` обычно игнорируется git — артефакты существуют только на локальной машине и должны быть собраны/заархивированы заново на CI/машине релиза.
