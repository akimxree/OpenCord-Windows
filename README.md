# <img src="docs/assets/brand.svg" alt="" width="38"> OpenCord for Windows

<p align="center"><strong>Private conversations. Calls. Communities. Yours to control.</strong></p>
<p align="center"><img src="docs/screenshots/en/showcase.png" alt="OpenCord for Windows product preview" width="100%"></p>
<p align="center">
  <a href="https://github.com/akimxree/OpenCord-Windows/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/akimxree/OpenCord-Windows?style=for-the-badge&amp;label=release&amp;color=82a7ff"></a>
  <a href="https://github.com/akimxree/OpenCord-Windows/actions/workflows/validate.yml"><img alt="Validation workflow" src="https://github.com/akimxree/OpenCord-Windows/actions/workflows/validate.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/akimxree/OpenCord-Windows?style=for-the-badge&amp;color=293447"></a>
  <img alt="64-bit Windows 10/11 with WebView2 Runtime." src="https://img.shields.io/badge/platform-Windows%2010%2F11-171d29?style=for-the-badge">
  <img alt="Tauri 2 · Rust · React" src="https://img.shields.io/badge/Tauri%202-Rust%20%2B%20React-293447?style=for-the-badge">
</p>
<p align="center"><a href="https://github.com/akimxree/OpenCord-Windows/releases/latest"><strong>Download latest</strong></a> · <a href="https://akimxree.github.io/OpenCord-Windows/">Website (EN)</a> · <a href="https://akimxree.github.io/OpenCord-Windows/ru/" lang="ru">Сайт (RU)</a> · <a href="docs/INSTALL.md">Install</a> · <a href="#english">English</a> · <a href="#русский">Русский</a> · <a href="https://github.com/akimxree/OpenCord-Android">Android client</a></p>

---

<a id="english"></a>
## OpenCord for Windows

OpenCord is an open-source messenger with device-encrypted direct-message text and attachment contents, real-time presence, WebRTC calls, screen sharing and persistent peer-to-peer communities. Windows and Android are separate native clients built with Tauri 2, Rust, React and TypeScript; both connect to the same OpenCord backend. The backend can be self-hosted.

### Features

| Private messaging | People and calls | Communities |
| --- | --- | --- |
| Replies, reactions, editing, search, pins and personal or mutual chat deletion | Friend requests by QR or search, blocking, presence and profile privacy | Encrypted invitation cards in direct chats, explicit acceptance and verified reconnect |
| Encrypted attachments, shared-media gallery and voice/video messages | Voice/video calls, call chat and device controls while connected | Local registry/history, roles, encrypted text and small files, voice and screen sharing |

**Built for Windows**

- Live call settings, a separate call-chat panel, adaptive screen quality and available system audio when supported.
- In community voice, input and output selection is scoped to the room interface and does not change direct-call device preferences.
- Windows can host a remote-control session; both Windows and Android can control a consenting Windows peer. Session-bound remote input is explicitly granted and revocable.
- Context menus, chat/message pins, attachments gallery and compact call-chat composer preserve the selected conversation.

**0.6.0 highlights:** Midnight refreshes the desktop workspace with a graphite and silver-blue palette, live-only message animations, visible section/dialog transitions, profile access from avatar/name, a monitor-aware 1440 × 900 startup window and stationary controls. Invisible automatically hides last-seen without changing the saved privacy preference; the server also honors Do not disturb for push notifications. See the [release notes](docs/RELEASE_NOTES_0.6.0.md) and [validation](docs/VALIDATION_0.6.0.md); downloads always point to the latest published build.

**0.6.1 highlights:**

- Disappearing text with a user-selected timer; one-view photo, voice and video messages use dedicated protected paths. Protected content cannot be copied or forwarded in the supported client, and supported OS capture controls are used during protected views. Modified clients and external cameras cannot be prevented.
- One-time and recurring scheduled text messages use an encrypted local queue and send when an eligible connection is available; community delivery requires the connected host's acknowledgement.
- Copy and select multiple ordinary messages; forward ordinary text to available chat targets with optional informational sender display attribution. Direct recorded attachments can be forwarded between direct chats, and ordinary community recordings between eligible community rooms. Community recording ↔ direct-chat forwarding is not supported.
- Voice recordings up to 10 minutes, video recordings up to 90 seconds; configurable automatic playback of subsequent recorded messages and refreshed in-app message, notification and call cues. Android system notification-channel audio is managed separately by the OS.

Exact features of the currently published installer are described in [release history](CHANGELOG.md); downloads always point to the latest published build. See the [English website](https://akimxree.github.io/OpenCord-Windows/) or [Russian website](https://akimxree.github.io/OpenCord-Windows/ru/).

### Screenshots

<p align="center">
  <img src="docs/screenshots/en/chat.png" alt="Encrypted chat on Windows" width="49%">
  <img src="docs/screenshots/en/friends.png" alt="Friends and requests on Windows" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/en/notifications.png" alt="Notifications and sound settings on Windows" width="49%">
  <img src="docs/screenshots/en/profile.png" alt="Contact profile on Windows" width="49%">
</p>

<p align="center">
  <img src="docs/screenshots/en/call-chat-preview.png" alt="Call and chat simultaneously on Windows" width="49%">
  <img src="docs/screenshots/en/community.png" alt="Private community room on Windows" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/en/attachments.png" alt="Shared attachments on Windows" width="49%">
  <img src="docs/screenshots/en/av-settings.png" alt="Audio and video preferences on Windows" width="49%">
</p>
These English previews are rendered from the application with synthetic UI fixtures. The screenshot generator can be re-run against the final candidate; see the [English website](https://akimxree.github.io/OpenCord-Windows/).

### Download and install

64-bit Windows 10/11 with WebView2 Runtime.

From [official GitHub Releases](https://github.com/akimxree/OpenCord-Windows/releases/latest):

- `*_x64-setup.exe` — recommended installer.
- `*_x64_en-US.msi` — managed installation package.
- `SHA256SUMS` — checksums for published artifacts.
- `manifest.json` — Ed25519-signed manifest used by the built-in updater.

Windows packages are not Authenticode-signed; Windows SmartScreen may show a warning. Verify SHA-256 against the official release. Ed25519 signing of the updater manifest is separate from Authenticode.

Read [installation and verification](docs/INSTALL.md).

### Privacy and limits

- Invisible mode presents the account as offline and automatically hides last-seen timestamps, independent of the profile setting. Leaving Invisible restores the original preference; Do not disturb remains visible. This does not erase previously disclosed information or hide communication/device metadata.

- Direct-message content uses X3DH key agreement (X25519), HKDF-SHA256, ChaCha20-Poly1305 and Double Ratchet. Decrypted history is cached in an encrypted local vault. The server stores ciphertext, not decrypted direct-message text or attachment contents.
- Accounts, public profile fields, relationship/routing metadata, timestamps, sizes, attachment names, reactions, delivery metadata and call signalling metadata remain server-visible. WebRTC media is protected by transport security; endpoint/device trust still matters.
- Communities use a shared room key, signed content and signed roster controls. Membership/history are scoped locally to the account and server. Up to 32 saved rooms and the latest 200 text entries per room; generic transient files are not retained as history. Dedicated recorded media uses bounded encrypted host storage. Only one room actively connects at a time.
- **The room owner must be online**, not necessarily in a voice channel. Joining and switching with active media require explicit confirmation. Offline owner deletion is processed after a verified notice arrives, not while a device is unreachable.
- P2P community connections use direct WebRTC with STUN only. VPNs, UDP filtering, restrictive NAT and firewalls may prevent connection or media exchange; connectivity is not guaranteed.

See the [security model](docs/SECURITY_MODEL.md), [persistent community design](docs/persistent-p2p-communities.md) and [security reporting policy](SECURITY.md).

### Self-host your own server

The repository includes Axum API, PostgreSQL, WebSocket signalling, Caddy and optional Coturn/FCM setup. Generate secrets locally using the supported Compose configuration:

~~~bash
docker compose up -d --wait
docker compose logs secrets-init
~~~

The first account uses the one-time bootstrap token printed by **secrets-init**. Clients resolve the backend through `OPENCORD_API_BASE`, stored `server.json`, then the compiled default. Release builds require HTTPS except localhost/127.0.0.1. Read [self-hosting](docs/SELF_HOST.md) before deploying for registration modes, HTTPS, TURN, backups and recovery.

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
npm run test:ui:054
npm run test:ui:060
node server/tests/qa_presence_privacy.mjs
cargo test --locked --manifest-path server/Cargo.toml
cargo test --lib --locked --manifest-path src-tauri/Cargo.toml
~~~

The deterministic presence SQL fixture uses Node.js 24 or newer (the CI runtime is Node.js 26); it is not a substitute for real PostgreSQL/API validation. GitHub Actions runs build, Rust tests and browser checks. The browser suite uses synthetic Tauri IPC, synthetic accounts and real WebRTC where applicable; native media/device behavior also needs real device testing. A successful synthetic test is not a guarantee about every device or network.

### Repository map

~~~text
server/                  Axum API, WebSocket gateway, PostgreSQL migrations, admin CLI
src-tauri/               Rust client core: E2EE, storage, sync, calls, attachments, updates
src/                     React + TypeScript user interface
src/features/p2p/        Persistent, encrypted peer-to-peer rooms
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
| [Midnight design system](docs/DESIGN_SYSTEM.md) | Shared palette, interaction, accessibility, assets and visual validation |
| [Self-hosting](docs/SELF_HOST.md) | One-command deployment, secrets, invites, HTTPS, TURN, FCM and backups |
| [Release engineering](docs/RELEASING.md) | Versioning, signing, update manifests, GitHub releases and verification |
| [FAQ](docs/FAQ.md) | Common product, privacy and operational questions |
| [ADR-0001](docs/ADR-0001-guilds-selfhost-p2p.md) | Guild configuration, self-host and P2P design record |
| [Release checklist](docs/RELEASE_CHECKLIST.md) | Historical release verification snapshot |
| [Security policy](SECURITY.md) | Responsible vulnerability reporting |
| [Contributing](CONTRIBUTING.md) | Feedback and contribution policy |
| [Support](SUPPORT.md) | Where to ask for help |
| [Support the project](docs/FUNDING.md) | Ways to support the project financially |
| [Changelog](CHANGELOG.md) | Version history |
| [Persistent P2P communities](docs/persistent-p2p-communities.md) | Saved rooms, admission, reconnect, role and media limits |

Bug reports and feature requests are welcome via [GitHub Issues](https://github.com/akimxree/OpenCord-Windows/issues). External pull requests are not accepted at this time. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Released under the [MIT License](LICENSE).

### Support the project

OpenCord is free and open source under MIT. Financial support is voluntary, does not unlock features and helps cover infrastructure and maintenance.

<p align="center">
  <a href="https://boosty.to/opencord"><img alt="Support on Boosty" src="https://img.shields.io/badge/Boosty-support-293447?style=for-the-badge&amp;logo=boosty&amp;logoColor=white"></a>
  <a href="https://www.donationalerts.com/r/opencord"><img alt="Support on DonationAlerts" src="https://img.shields.io/badge/DonationAlerts-support-293447?style=for-the-badge"></a>
  <a href="https://yoomoney.ru/to/4100119721392632"><img alt="Support via YooMoney" src="https://img.shields.io/badge/YooMoney-support-293447?style=for-the-badge"></a>
  <a href="docs/FUNDING.md#cryptocurrency"><img alt="Cryptocurrency addresses" src="https://img.shields.io/badge/Crypto-addresses-293447?style=for-the-badge&amp;logo=bitcoin&amp;logoColor=white"></a>
</p>

All funding methods: [funding documentation](docs/FUNDING.md).

---

<a id="russian"></a>
<a id="русский"></a>
## OpenCord для Windows

<p align="center"><a href="https://akimxree.github.io/OpenCord-Windows/ru/"><img src="docs/screenshots/ru/showcase.png" alt="Предпросмотр интерфейса OpenCord для Windows" width="100%"></a></p>

[Сайт на русском](https://akimxree.github.io/OpenCord-Windows/ru/) · [Скачать последнюю версию](https://github.com/akimxree/OpenCord-Windows/releases/latest) · [Инструкция по установке](docs/INSTALL.md)

OpenCord — мессенджер с открытым исходным кодом, шифрованием текста личных сообщений и содержимого вложений на устройстве, статусами пользователей, голосовыми и видеозвонками, демонстрацией экрана и постоянными P2P-сообществами. Клиенты для Windows и Android подключаются к одному серверу; сервер можно развернуть самостоятельно.

**Новое в 0.6.0:** дизайн-система Midnight (холодный графит, серебристо-синий акцент), анимации новых сообщений и видимых разделов, открытие профиля по аватару или имени, начальный размер окна 1440 × 900 с учётом монитора и неподвижные иконки управления. «Невидимый» автоматически скрывает время посещения, не меняя сохранённую настройку; сервер учитывает «Не беспокоить» при push-уведомлениях. См. [примечания к релизу](docs/RELEASE_NOTES_0.6.0.md) и [проверки](docs/VALIDATION_0.6.0.md); ссылка на скачивание ведёт к последней опубликованной сборке.

### Возможности

- Личные чаты: поиск, ответы, реакции, редактирование, закрепления, удаление переписки у себя или у обоих после подтверждения.
- Галерея вложений, голосовые и видеосообщения с компактными элементами управления.
- Друзья и заявки через поиск или QR, статусы, уведомления, настройки приватности и блокировки.
- В сообществах: приглашения в защищённой личной переписке, явное принятие, повторное подключение проверенного устройства, отдельная история и роли, текст, небольшие файлы, голос и демонстрация экрана.

**Особенности Windows**

- Демонстрация экрана и доступного системного звука, голосовые и видеозвонки, настройки и переписка во время звонка.
- В голосовом канале выбор микрофона и аудиовыхода не меняет настройки личных звонков.
- Удалённое управление Windows с явного разрешения, в том числе с Android. Доступ ограничен звонком и может быть отозван.
- Контекстные меню, закрепления, галерея вложений и компактная панель переписки во время звонка.

**Новое в 0.6.1:**

- Исчезающие текстовые сообщения с выбранным таймером; одноразовые фото, голосовые и видеосообщения используют отдельные защищённые механизмы. Защищённое содержимое нельзя копировать или пересылать в поддерживаемом клиенте, а для просмотра используются доступные системные средства блокировки захвата. Нельзя защититься от изменённых клиентов или внешней камеры.
- Разовые и повторяющиеся запланированные текстовые сообщения используют зашифрованную локальную очередь и отправляются при доступном подключении; доставка в сообщество требует подтверждения подключённого владельца.
- Копирование и выбор нескольких обычных сообщений; пересылка обычного текста в доступные чаты с необязательной информационной пометкой имени отправителя. Обычные записанные вложения можно пересылать между личными чатами, а записи сообществ — между доступными комнатами. Пересылка записей между сообществами и личными чатами пока не поддерживается.
- Голосовые сообщения до 10 минут, видеосообщения до 90 секунд; настройки автоматического воспроизведения следующих записей и обновлённые звуки сообщений, уведомлений и звонков внутри приложения. Звук системного канала уведомлений Android управляется отдельно операционной системой.

Возможности опубликованного установщика уточняйте в [истории версий](CHANGELOG.md). Ссылка на скачивание ведёт к последней опубликованной сборке. Подробности — на [русской версии сайта](https://akimxree.github.io/OpenCord-Windows/ru/).

### Скриншоты

<p align="center">
  <img src="docs/screenshots/ru/chat.png" alt="Личная переписка на Windows" width="49%">
  <img src="docs/screenshots/ru/friends.png" alt="Друзья и заявки на Windows" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/ru/notifications.png" alt="Уведомления и звук на Windows" width="49%">
  <img src="docs/screenshots/ru/profile.png" alt="Профиль контакта на Windows" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/ru/call-chat-preview.png" alt="Звонок и переписка на Windows" width="49%">
  <img src="docs/screenshots/ru/community.png" alt="P2P-сообщество на Windows" width="49%">
</p>
<p align="center">
  <img src="docs/screenshots/ru/attachments.png" alt="Общие вложения на Windows" width="49%">
  <img src="docs/screenshots/ru/av-settings.png" alt="Настройки звука и видео на Windows" width="49%">
</p>

Предпросмотры реального интерфейса с демонстрационными данными на русском языке. Генератор скриншотов можно повторно запустить на финальной сборке; см. [русский сайт](https://akimxree.github.io/OpenCord-Windows/ru/).

### Установка

64-битная Windows 10 или Windows 11 с WebView2 Runtime. Скачайте актуальную сборку из [GitHub Releases](https://github.com/akimxree/OpenCord-Windows/releases/latest), а инструкции по установке и проверке смотрите в [руководстве](docs/INSTALL.md).

Установщики не имеют подписи Authenticode; Windows SmartScreen может показать предупреждение. Сверяйте SHA-256 с официальным релизом. Подпись Ed25519 манифеста обновления не заменяет Authenticode.

### Приватность и ограничения

Режим «Невидимка» показывает аккаунт как офлайн и автоматически скрывает время последней активности независимо от настройки профиля. При выходе прежняя настройка сохраняется, «Не беспокоить» остаётся видимым. Это не удаляет уже раскрытую информацию и не скрывает метаданные общения или устройств.

Содержимое личных сообщений и файлов шифруется на устройстве, но серверу доступны данные аккаунтов и публичных профилей, метаданные маршрутизации, времени, размеров, названия вложений, реакции и сигналы звонков. WebRTC обеспечивает защиту транспорта, но не исключает риски конечных устройств. Для P2P-комнат используется общий ключ и подписанные сообщения/состав участников. Сохраняются до 32 комнат и 200 последних текстовых записей в каждой; обычные временные файлы в историю не входят. Записанные медиа используют ограниченное зашифрованное хранилище владельца.

Для активного подключения **владелец сообщества должен быть онлайн**, но ему не обязательно входить в голосовой канал. Активна одна комната; переключение с работающим голосом или демонстрацией требует подтверждения. Удаление комнаты у офлайн-участника применяется после получения проверенного уведомления. P2P-связь зависит от сети, встроенный TURN для сообществ отсутствует; видео с камеры в сообществах и серверные групповые сообщения пока не поддерживаются.

**Важно:** VPN, фильтрация UDP, ограничивающий NAT и межсетевые экраны могут препятствовать прямому подключению P2P-сообществ и обмену медиа. Соединение через STUN зависит от сети и не гарантируется.

Подробнее: [модель безопасности](docs/SECURITY_MODEL.md), [устройство P2P-сообществ](docs/persistent-p2p-communities.md), [самостоятельное развёртывание](docs/SELF_HOST.md), [разработка](docs/DEVELOPMENT.md) и [история версий](CHANGELOG.md).

### Поддержка проекта

OpenCord бесплатный и распространяется по лицензии MIT. Финансовая поддержка добровольна, не влияет на доступ к функциям и помогает оплачивать инфраструктуру и разработку.

[Boosty](https://boosty.to/opencord) · [DonationAlerts](https://www.donationalerts.com/r/opencord) · [ЮMoney](https://yoomoney.ru/to/4100119721392632) · [Адреса криптовалют](docs/FUNDING.md#cryptocurrency).

Все способы поддержки: [финансирование проекта](docs/FUNDING.md). Об ошибках и предложениях сообщайте через [Issues](https://github.com/akimxree/OpenCord-Windows/issues); об уязвимостях — приватно по [политике безопасности](SECURITY.md).
