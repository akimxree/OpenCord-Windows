# <img src="public/opencord-icon.png" alt="" width="38"> OpenCord for Windows

<p align="center">
  <img src="docs/screenshots/hero.png" alt="OpenCord for Windows — private conversations, end-to-end encryption, calls and communities" width="100%">
</p>

<p align="center">
  <a href="https://github.com/akimxree/OpenCord-Windows/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/akimxree/OpenCord-Windows?style=for-the-badge&label=release&color=ff5a3d"></a>
  <a href="https://github.com/akimxree/OpenCord-Windows/actions/workflows/validate.yml"><img alt="Validation workflow" src="https://github.com/akimxree/OpenCord-Windows/actions/workflows/validate.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/akimxree/OpenCord-Windows?style=for-the-badge&color=8b5cf6"></a>
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%2B-4f8cff?style=for-the-badge">
  <img alt="Tauri 2 + Rust + React" src="https://img.shields.io/badge/Tauri%202-Rust%20%2B%20React-191b22?style=for-the-badge">
</p>

<p align="center">
  <a href="#english">English</a> · <a href="#русский">Русский</a> · <a href="https://github.com/akimxree/OpenCord-Android">OpenCord for Android</a>
</p>

---

<a id="english"></a>

## OpenCord for Windows

**OpenCord is a privacy-first communication platform with end-to-end encrypted private messaging, real-time presence, voice and video calls, communities and self-hosting.** The client is a native Tauri 2 application with a Rust core and a React + TypeScript interface. The project ships as separate Windows and Android applications that connect to the same self-hosted OpenCord backend.

### Why OpenCord

- **Private by default.** Direct message text and attachments are encrypted on the user's device. The server stores ciphertext and routing metadata.
- **Modern messaging.** Multiple conversations, search, replies, reactions, editing, deletion, receipts, encrypted local history and a safety number for session verification.
- **People and presence.** Friend requests, blocking, avatars, live online status and privacy controls for profile, avatar, banner and last seen.
- **Calls that fit the workspace.** WebRTC voice and video calls, screen sharing and a separate call chat panel. STUN works out of the box, while self-hosters can enable Coturn for NAT traversal.
- **Communities and P2P.** The app includes a community interface, server-side guild configuration as Git-hosted YAML and manual-signalling peer-to-peer rooms without an OpenCord backend.
- **Self-hosting in one command.** Docker Compose starts PostgreSQL, the Axum API, Caddy and an optional Coturn service. Secrets are generated locally and mounted from files.
- **Operational care.** Signed update manifests, SHA-256 release checksums, TypeScript checks, production frontend builds, Rust tests and a large Chromium UI suite.
- **Bilingual interface.** English and Russian localization, a responsive desktop layout and a purpose-built mobile layout.

### Screenshots

<p align="center">
  <img src="docs/screenshots/chat.png" alt="Encrypted chat on Windows" width="49%">
  <img src="docs/screenshots/friends.png" alt="Friends and requests on Windows" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/notifications.png" alt="Notifications and sound settings on Windows" width="49%">
  <img src="docs/screenshots/profile.png" alt="Contact profile on Windows" width="49%">
</p>

The screenshots above are generated from the OpenCord interface by the automated UI render suite. UI copy is shown in the test locale.

### Security at a glance

- X3DH key agreement over X25519, HKDF-SHA256, ChaCha20-Poly1305 AEAD and a Double Ratchet with bounded skipped-message keys protect direct-message content.
- Decrypted message text is cached in an encrypted local vault so reopening the same conversation does not consume a one-time ratchet key twice.
- Each message is encrypted locally before it is sent. The backend does not receive plaintext direct messages or decrypted attachment contents.
- **Visible to the server:** usernames, display names, public profile fields, conversation graph, timestamps, message sizes, attachment names and sizes, delivery metadata, reactions and call signalling metadata.
- **Not yet exposed:** group/guild message transport is disabled until a group E2EE protocol is implemented. P2P rooms use a shared room key and manual offer/answer exchange, so they are intended for small trusted groups. They support encrypted text, small files, microphone voice and screen sharing, but not camera video. P2P media uses public STUN only and has no configured TURN relay.

See [docs/SECURITY_MODEL.md](docs/SECURITY_MODEL.md) for the full threat model, cryptographic design and operational limits.

### Download and install

Download the current build from [GitHub Releases](https://github.com/akimxree/OpenCord-Windows/releases/latest):

- **OpenCord_0.4.7_x64-setup.exe** — recommended installer
- **OpenCord_0.4.7_x64_en-US.msi** — MSI package for managed installation
- **SHA256SUMS** — checksums for published artifacts
- **manifest.json** — Ed25519-signed update manifest used by the built-in updater

The installer is currently not Authenticode-signed, so Windows SmartScreen may show a warning. Verify the SHA-256 checksum from the release page before running the installer.

### Self-host your own server

The repository includes the complete backend and deployment configuration:

~~~bash
docker compose up -d --wait
docker compose logs secrets-init
~~~

The first account is created with the one-time bootstrap token printed by **secrets-init**. The client resolves its backend in this order: **OPENCORD_API_BASE**, then the stored **server.json**, then the compiled default. Release builds require HTTPS except for **localhost** and **127.0.0.1**.

Read the complete guide in [docs/SELF_HOST.md](docs/SELF_HOST.md). It covers registration modes, invites, admin CLI, HTTPS, TURN, FCM, backups, restore and upgrades.

### Build from source

**Requirements**

- Windows 10 or Windows 11 (64-bit)
- WebView2 Runtime
- Node.js 20 or newer and npm
- Rust stable toolchain
- Visual Studio Build Tools with the Desktop development with C++ workload

**Install and run**

~~~bash
npm ci
npm run tauri dev
~~~

**Production build**

~~~bash
npm ci
npm run typecheck
npm run build
npm run tauri build
~~~
Artifacts are written to **src-tauri/target/release/bundle/**.

### Tests and validation

~~~bash
npm run typecheck
npm run build
npm run test:ui
cargo test --locked --manifest-path server/Cargo.toml
cargo test --lib --locked --manifest-path src-tauri/Cargo.toml
~~~

The Chromium UI suite exercises desktop and 390 px mobile layouts with a seeded Tauri IPC mock. GitHub Actions runs the frontend build, UI suite, Rust server tests and Rust client library tests on every push and pull request.

### Repository map

~~~text
server/                  Axum API, WebSocket gateway, PostgreSQL migrations, admin CLI
src-tauri/               Rust client core: E2EE, storage, sync, calls, attachments, updates
src/                     React + TypeScript user interface
src/features/p2p/        Manual-signalling, encrypted P2P rooms
src/features/server/     Server selection utilities
scripts/                 Release signing, icon generation, load testing and helpers
tests/                   Chromium UI and P2P integration checks
docs/                    Installation, architecture, security, development and operations
deploy/                  Production reverse proxy, backup and migration helpers
public/                  Static icons and web assets
~~~

### Documentation

| Document | Purpose |
| --- | --- |
| [Installation guide](docs/INSTALL.md) | Install, update, verify checksums and troubleshoot |
| [Architecture](docs/ARCHITECTURE.md) | Components, data flow, storage, E2EE and deployment topology |
| [Security model](docs/SECURITY_MODEL.md) | Threat model, key handling, metadata exposure and limitations |
| [Development guide](docs/DEVELOPMENT.md) | Tooling, project layout, coding workflow, tests and debugging |
| [Self-hosting](docs/SELF_HOST.md) | One-command deployment, secrets, invites, HTTPS, TURN, FCM and backups |
| [Release engineering](docs/RELEASING.md) | Versioning, signing, update manifests, GitHub releases and verification |
| [FAQ](docs/FAQ.md) | Common product, privacy and operational questions |
| [ADR-0001](docs/ADR-0001-guilds-selfhost-p2p.md) | Guild configuration, self-host and P2P design record |
| [Release checklist 0.4.7](docs/RELEASE_CHECKLIST.md) | Snapshot of the current release verification |
| [Security policy](SECURITY.md) | Responsible vulnerability reporting |
| [Contributing](CONTRIBUTING.md) | Feedback and contribution policy |
| [Support](SUPPORT.md) | Where to ask for help |
| [Support the project](docs/FUNDING.md) | Ways to support the project financially |
| [Changelog](CHANGELOG.md) | Version history |

### Current status

- **Current application version:** 0.4.7
- **Current server version:** 0.4.1
- **License:** MIT
- **Other client:** [OpenCord for Android](https://github.com/akimxree/OpenCord-Android)
- **Default public server:** https://akimx.duckdns.org

Known limitations are tracked transparently in the changelog, security model and release checklist. The Windows installer does not yet carry an Authenticode signature. Guild messages are disabled until group E2EE is available. P2P rooms provide encrypted text, small files, microphone voice and screen sharing, without camera video or a TURN relay. Remote input can control a Windows host; Android can control Windows but cannot yet be controlled remotely itself.

### Contributing, support and security

Bug reports and feature requests are welcome through GitHub Issues. OpenCord is maintained as a closed-contribution project, so external pull requests are not accepted at this time, as described in [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately according to [SECURITY.md](SECURITY.md).

### License

OpenCord is released under the [MIT License](LICENSE).

### Support the project

OpenCord is free and open source. Financial support is voluntary and does not change access to features. It helps cover the public server, the domain, code-signing and the time spent on fixes and releases.

<p align="center">
  <a href="https://boosty.to/opencord"><img alt="Support on Boosty" src="https://img.shields.io/badge/Boosty-support-ff6a00?style=for-the-badge&amp;logo=boosty&amp;logoColor=white"></a>
  <a href="https://www.donationalerts.com/r/opencord"><img alt="Support on DonationAlerts" src="https://img.shields.io/badge/DonationAlerts-support-ff4d4f?style=for-the-badge"></a>
  <a href="https://yoomoney.ru/to/4100119721392632"><img alt="Support via YooMoney" src="https://img.shields.io/badge/YooMoney-support-8b5cf6?style=for-the-badge"></a>
  <a href="docs/FUNDING.md#cryptocurrency"><img alt="Cryptocurrency addresses" src="https://img.shields.io/badge/Crypto-addresses-f7931a?style=for-the-badge&amp;logo=bitcoin&amp;logoColor=white"></a>
</p>

Every method, including cryptocurrency networks and addresses, is listed on the [funding page](docs/FUNDING.md). Thank you for supporting the project.

---

<a id="русский"></a>

## OpenCord для Windows

**OpenCord — платформа общения с приоритетом приватности: сквозное шифрование личных сообщений, статусы присутствия в реальном времени, голосовые и видеозвонки, сообщества и самостоятельный хостинг.** Клиент построен на Tauri 2 с ядром на Rust и интерфейсом на React + TypeScript. Windows- и Android-приложения развиваются в отдельных репозиториях и работают с одним self-hosted сервером OpenCord.

### Что умеет OpenCord

- **Приватность по умолчанию.** Текст личных сообщений и вложения шифруются на устройстве пользователя. Сервер получает шифротекст и метаданные маршрутизации.
- **Современный мессенджер.** Несколько диалогов, поиск, ответы с цитатами, реакции, редактирование, удаление, статусы доставки и прочтения, зашифрованная локальная история и код безопасности сессии.
- **Люди и присутствие.** Заявки в друзья, блокировка, аватарки, актуальные статусы «в сети» и настройки приватности профиля, аватарки, баннера и последнего визита.
- **Звонки внутри рабочего пространства.** Голосовые и видеозвонки на WebRTC, демонстрация экрана и отдельная панель чата во время звонка. STUN работает сразу, а для self-host можно включить Coturn.
- **Сообщества и P2P.** В приложении есть раздел сообществ, конфигурация гильдий в Git в виде YAML и P2P-комнаты с ручным обменом кодами без сервера OpenCord.
- **Self-host одной командой.** Docker Compose запускает PostgreSQL, Axum API, Caddy и дополнительный Coturn. Секреты генерируются локально и передаются через файлы.
- **Надёжная эксплуатация.** Подписанные манифесты обновлений, контрольные суммы SHA-256, автоматические проверки TypeScript, сборка фронтенда, тесты Rust и большой набор UI-проверок в Chromium.
- **Два языка интерфейса.** Русский и английский, адаптивный desktop-интерфейс и отдельная мобильная компоновка.

### Скриншоты

<p align="center">
  <img src="docs/screenshots/chat.png" alt="Encrypted chat on Windows" width="49%">
  <img src="docs/screenshots/friends.png" alt="Friends and requests on Windows" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/notifications.png" alt="Notifications and sound settings on Windows" width="49%">
  <img src="docs/screenshots/profile.png" alt="Contact profile on Windows" width="49%">
</p>

Изображения выше создаются автоматическим UI-рендером OpenCord. Подписи интерфейса показаны на языке тестовой локали.

### Безопасность кратко

- Для личной переписки используются X3DH на X25519, HKDF-SHA256, ChaCha20-Poly1305 и Double Ratchet с ограниченным кэшем пропущенных ключей.
- Расшифрованный текст сохраняется в локальном шифрованном хранилище, чтобы повторное открытие диалога не расходовало одноразовый ключ ratchet ещё раз.
- Каждое сообщение шифруется на устройстве до отправки. Сервер не получает открытый текст личных сообщений и содержимое вложений.
- **Сервер видит:** имена пользователей и отображаемые имена, публичные поля профиля, граф переписок, время, размеры сообщений, имена и размеры вложений, метаданные доставки, реакции и метаданные сигналинга звонков.
- **Пока недоступно:** передача сообщений гильдий отключена до внедрения группового E2EE. P2P-комнаты используют общий ключ комнаты и ручной обмен offer/answer и рассчитаны на небольшие доверенные группы. Поддерживаются зашифрованный текст, небольшие файлы, голос с микрофона и демонстрация экрана; камера как видео и TURN-ретранслятор пока не поддерживаются. P2P-медиа использует только публичный STUN.

Полная модель угроз и ограничения описаны в [docs/SECURITY_MODEL.md](docs/SECURITY_MODEL.md).

### Установка

Скачайте актуальную сборку в разделе [GitHub Releases](https://github.com/akimxree/OpenCord-Windows/releases/latest):

- **OpenCord_0.4.7_x64-setup.exe** — рекомендуемый установщик
- **OpenCord_0.4.7_x64_en-US.msi** — MSI-пакет для централизованной установки
- **SHA256SUMS** — контрольные суммы опубликованных файлов
- **manifest.json** — подписанный Ed25519-манифест обновлений

Установщик пока не подписан сертификатом Authenticode, поэтому Windows SmartScreen может показать предупреждение. Перед запуском сверьте SHA-256 с опубликованным значением.

### Собственный сервер

В репозитории находятся исходники backend и конфигурация развёртывания:

~~~bash
docker compose up -d --wait
docker compose logs secrets-init
~~~

Первый аккаунт создаётся с одноразовым bootstrap-токеном, который печатает **secrets-init**. Клиент выбирает backend в таком порядке: **OPENCORD_API_BASE**, затем сохранённый **server.json**, затем встроенный адрес. Release-сборки требуют HTTPS для всех адресов, кроме **localhost** и **127.0.0.1**.

Подробная инструкция находится в [docs/SELF_HOST.md](docs/SELF_HOST.md). В ней описаны режимы регистрации, приглашения, admin CLI, HTTPS, TURN, FCM, резервное копирование, восстановление и обновление.

### Сборка из исходников

**Требования**

- Windows 10 or Windows 11 (64-bit)
- WebView2 Runtime
- Node.js 20 or newer and npm
- Rust stable toolchain
- Visual Studio Build Tools with the Desktop development with C++ workload

**Установка и запуск**

~~~bash
npm ci
npm run tauri dev
~~~

**Релизная сборка**

~~~bash
npm ci
npm run typecheck
npm run build
npm run tauri build
~~~
Артефакты создаются в **src-tauri/target/release/bundle/**.

### Тесты и проверки

~~~bash
npm run typecheck
npm run build
npm run test:ui
cargo test --locked --manifest-path server/Cargo.toml
cargo test --lib --locked --manifest-path src-tauri/Cargo.toml
~~~

Chromium UI-набор проверяет desktop- и мобильную компоновку шириной 390 px с заранее подготовленным Tauri IPC mock. GitHub Actions запускает сборку фронтенда, UI-тесты, тесты Rust-сервера и библиотечные тесты Rust-клиента при каждом push и pull request.

### Структура репозитория

~~~text
server/                  Axum API, WebSocket, миграции PostgreSQL, admin CLI
src-tauri/               ядро Rust: E2EE, хранилище, синхронизация, звонки, вложения, обновления
src/                     интерфейс React + TypeScript
src/features/p2p/        P2P-комнаты с ручным сигналингом и шифрованием
src/features/server/     утилиты выбора сервера
scripts/                 подпись релизов, генерация иконок, нагрузочные тесты
tests/                   UI- и P2P-проверки в Chromium
docs/                    установка, архитектура, безопасность, разработка и эксплуатация
deploy/                  reverse proxy, резервное копирование и миграционные скрипты
public/                  статические иконки и веб-ресурсы
~~~

### Документация

| Документ | Назначение |
| --- | --- |
| [Руководство по установке](docs/INSTALL.md) | Установка, обновление, проверка контрольных сумм и диагностика |
| [Архитектура](docs/ARCHITECTURE.md) | Компоненты, потоки данных, хранилище, E2EE и схема развёртывания |
| [Модель безопасности](docs/SECURITY_MODEL.md) | Модель угроз, работа с ключами, метаданные и ограничения |
| [Руководство разработчика](docs/DEVELOPMENT.md) | Инструменты, структура, рабочий процесс, тесты и отладка |
| [Self-host](docs/SELF_HOST.md) | Развёртывание одной командой, секреты, приглашения, HTTPS, TURN, FCM и backup |
| [Релизный процесс](docs/RELEASING.md) | Версии, подпись, манифесты обновлений, GitHub Releases и проверка артефактов |
| [FAQ](docs/FAQ.md) | Частые вопросы о продукте, приватности и эксплуатации |
| [ADR-0001](docs/ADR-0001-guilds-selfhost-p2p.md) | Проектное решение по гильдиям, self-host и P2P |
| [Чек-лист релиза 0.4.7](docs/RELEASE_CHECKLIST.md) | Снимок проверки текущего релиза |
| [Политика безопасности](SECURITY.md) | Приватное сообщение об уязвимостях |
| [Участие в проекте](CONTRIBUTING.md) | Порядок обратной связи и предложений |
| [Поддержка](SUPPORT.md) | Куда обращаться за помощью |
| [Поддержка проекта](docs/FUNDING.md) | Способы поддержать проект финансово |
| [Changelog](CHANGELOG.md) | История версий |

### Текущий статус

- **Версия приложения:** 0.4.7
- **Версия сервера:** 0.4.1
- **Лицензия:** MIT
- **Другая платформа:** [OpenCord для Android](https://github.com/akimxree/OpenCord-Android)
- **Публичный сервер по умолчанию:** https://akimx.duckdns.org

Известные ограничения прозрачно перечислены в changelog, модели безопасности и чек-листе релиза. Windows-установщик пока не имеет подписи Authenticode. Сообщения гильдий отключены до появления группового E2EE. P2P-комнаты поддерживают текст, небольшие файлы, голос с микрофона и демонстрацию экрана, но не камеру и не TURN-ретрансляцию.

### Обратная связь и безопасность

Сообщения об ошибках и предложения принимаются через GitHub Issues. Проект развивается в режиме закрытого участия, поэтому внешние pull request сейчас не принимаются — порядок описан в [CONTRIBUTING.md](CONTRIBUTING.md). Об уязвимостях сообщайте приватно по правилам [SECURITY.md](SECURITY.md).

### Лицензия

Проект распространяется по лицензии [MIT](LICENSE).

### Поддержка проекта

OpenCord бесплатен и распространяется по лицензии MIT. Финансовая поддержка добровольна и не влияет на доступ к функциям приложения. Она помогает оплачивать публичный сервер, домен, подпись сборок и время, которое уходит на исправления и релизы.

<p align="center">
  <a href="https://boosty.to/opencord"><img alt="Support on Boosty" src="https://img.shields.io/badge/Boosty-support-ff6a00?style=for-the-badge&amp;logo=boosty&amp;logoColor=white"></a>
  <a href="https://www.donationalerts.com/r/opencord"><img alt="Support on DonationAlerts" src="https://img.shields.io/badge/DonationAlerts-support-ff4d4f?style=for-the-badge"></a>
  <a href="https://yoomoney.ru/to/4100119721392632"><img alt="Support via YooMoney" src="https://img.shields.io/badge/YooMoney-support-8b5cf6?style=for-the-badge"></a>
  <a href="docs/FUNDING.md#cryptocurrency"><img alt="Cryptocurrency addresses" src="https://img.shields.io/badge/Crypto-addresses-f7931a?style=for-the-badge&amp;logo=bitcoin&amp;logoColor=white"></a>
</p>

Все способы, включая сети и адреса криптокошельков, собраны в [разделе о поддержке](docs/FUNDING.md). Спасибо, что помогаете проекту.
