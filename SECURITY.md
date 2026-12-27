# Security Policy / Политика безопасности

OpenCord protects private conversations and account data on the user's device. We take reports about authentication, encryption, local storage, permissions, updates, calls and self-hosted server isolation seriously. Please give us a chance to investigate and prepare a fix before discussing the issue publicly.

OpenCord защищает личную переписку и данные аккаунта на устройстве пользователя. Мы серьёзно относимся к сообщениям об аутентификации, шифровании, локальном хранилище, правах доступа, обновлениях, звонках и изоляции самостоятельного сервера. Пожалуйста, дайте нам возможность провести проверку и подготовить исправление до публичного обсуждения.

## Supported versions / Поддерживаемые версии

| Version | Support |
|---|---|
| Latest published stable release | Security fixes are prepared for this release line. |
| **stable** branch | Accepted as the development baseline for fixes that have not yet been released. |
| Earlier releases, forks and modified builds | We may ask you to reproduce the issue on the latest stable release or a supported build. |

| Версия | Поддержка |
|---|---|
| Последний опубликованный stable-релиз | Для этой линии готовятся исправления безопасности. |
| Ветка **stable** | Принимается как основа для исправлений, ещё не вошедших в выпуск. |
| Ранние выпуски, форки и изменённые сборки | Можем попросить проверить проблему на последнем stable-релизе или поддерживаемой сборке. |

OpenCord is an open-source project, and a fixed response time is not guaranteed. A short report that clearly describes impact and reproduction is easier to assess.

OpenCord — открытый проект, поэтому фиксированное время ответа не гарантируется. Короткое сообщение с ясным описанием последствий и условий воспроизведения проще оценить.

## Scope / Область действия

Reports are welcome for security problems in:

- the official Windows and Android clients and their Rust core;
- end-to-end encryption, key exchange, session verification, key storage and encrypted local history;
- authentication, session recovery, account takeover and credential handling;
- authorization between users, conversations, guilds, roles, attachments, files and push tokens;
- permission checks at the Tauri command and native storage boundaries;
- online presence and privacy controls for profile, avatar, banner and last seen;
- calls, screen sharing, P2P rooms and WebRTC signalling;
- update manifests, signature verification, download integrity and update installation;
- the bundled Rust server, its API, migrations, media handling and deployment configuration;
- release assets, build workflows, dependency supply chain and exposed project secrets.

Сообщения принимаются для проблем безопасности в:

- официальных клиентах Windows и Android и их ядре Rust;
- сквозном шифровании, обмене ключами, проверке сессии, хранении ключей и зашифрованной локальной истории;
- аутентификации, восстановлении сессии, захвате аккаунта и обработке учётных данных;
- проверках прав между пользователями, диалогами, сообществами, ролями, вложениями, файлами и push-токенами;
- проверках разрешений на границе команд Tauri и нативного хранилища;
- статусах присутствия и настройках приватности профиля, аватара, баннера и последнего входа;
- звонках, демонстрации экрана, P2P-комнатах и сигналинге WebRTC;
- манифестах обновления, проверке подписи, целостности загрузки и установке обновлений;
- входящем в проект Rust-сервере, его API, миграциях, обработке вложений и параметрах развёртывания;
- релизных файлах, сборочных процессах, цепочке поставок зависимостей и раскрытых секретах проекта.

The [security model](docs/SECURITY_MODEL.md) describes the threat model, cryptographic design and current guarantees in more detail.

Модель угроз, криптографическая схема и действующие гарантии подробно описаны в [модели безопасности](docs/SECURITY_MODEL.md).

## Known limitations / Известные ограничения

Some product limits are documented and are not, by themselves, new vulnerabilities:

- group and guild message E2EE is not implemented, so that transport remains disabled;
- P2P rooms use a shared room key and manual offer/answer exchange and are intended for small trusted groups;
- P2P media uses public STUN and has no configured TURN relay;
- P2P rooms do not provide camera video;
- Windows installers do not have an Authenticode signature, so SmartScreen can show a warning.

Please still report a bypass of an advertised protection, unauthorized access, a signature-verification failure, an update substitution or a privacy leak related to these areas. A documented limit does not excuse a separate implementation defect.

Некоторые ограничения продукта известны и сами по себе не являются новыми уязвимостями:

- групповое шифрование сообщений сообществ не реализовано, поэтому этот транспорт отключён;
- P2P-комнаты используют общий ключ комнаты и ручной обмен offer/answer и предназначены для небольших доверенных групп;
- медиа P2P использует публичные STUN-серверы и не имеет настроенного TURN-ретранслятора;
- видеозвонки с камерой через P2P-комнаты не поддерживаются;
- установщики Windows не имеют подписи Authenticode, поэтому SmartScreen может показать предупреждение.

Всё равно сообщайте об обходе заявленной защиты, несанкционированном доступе, ошибке проверки подписи, подмене обновления и утечке приватных данных в этих областях. Известное ограничение не оправдывает отдельный дефект реализации.

## Reporting a vulnerability / Сообщение об уязвимости

Do not disclose a vulnerability in a public Issue, pull request, commit, discussion, social network or support channel.

Private vulnerability reporting is enabled in both official repositories. Open the affected repository on GitHub, go to the **Security** tab and select **Report a vulnerability**. If the problem affects both clients, open one report in the most relevant repository and describe the effect on the other platform.

Use [OpenCord-Windows](https://github.com/akimxree/OpenCord-Windows/security/advisories/new) or [OpenCord-Android](https://github.com/akimxree/OpenCord-Android/security/advisories/new) when GitHub shows the private reporting form. If it is unavailable, contact [@akimxree](https://github.com/akimxree) privately through a method shown on the GitHub profile. Do not include the exploit in the first public message.

Не раскрывайте уязвимость в публичном Issue, pull request, коммите, обсуждении, социальной сети или канале поддержки.

Приватная отправка уязвимостей включена в обоих официальных репозиториях. Откройте пострадавший репозиторий на GitHub, перейдите во вкладку **Security** и выберите **Report a vulnerability**. Если проблема затрагивает оба клиента, отправьте одно сообщение в наиболее подходящий репозиторий и опишите влияние на вторую платформу.

Используйте [OpenCord-Windows](https://github.com/akimxree/OpenCord-Windows/security/advisories/new) или [OpenCord-Android](https://github.com/akimxree/OpenCord-Android/security/advisories/new), когда GitHub показывает приватную форму. Если она недоступна, свяжитесь с [@akimxree](https://github.com/akimxree) приватно через способ, указанный в профиле GitHub. Не включайте доказательство эксплуатации в первое публичное сообщение.

### What to include / Что указать

- affected repository and component, such as the Windows client, Android client, Rust core, server or release workflow;
- version, commit or release tag where the problem was observed;
- operating system, device or deployment environment and the important configuration conditions;
- a clear description of the impact and the attacker's starting position;
- numbered reproduction steps or a small, safe proof of concept;
- whether the issue has already been announced publicly or sent to another team;
- whether the problem affects both platforms or a self-hosted server;
- an optional mitigation idea, credit preference and safe way to contact you.

- затронутые репозиторий и компонент, например клиент Windows, клиент Android, ядро Rust, сервер или процесс выпуска;
- версию, коммит или тег релиза, где обнаружена проблема;
- операционную систему, устройство либо окружение развёртывания и важные условия конфигурации;
- понятное описание последствий и исходных возможностей атакующего;
- пронумерованные шаги или небольшое безопасное доказательство;
- сведения о том, публиковалась ли проблема ранее и передавалась ли другой команде;
- затрагивает ли проблема обе платформы или собственный сервер;
- по желанию предложение по исправлению, предпочтение об авторстве и безопасный способ связи.

Use a disposable account, local server and test data. Do not include real message contents, production databases, live access tokens, passwords, recovery codes, private keys, Android keystores, signing passwords, Google service-account files or another person's data. If a secret is relevant to the report, describe its location and type without copying its value.

Используйте одноразовый аккаунт, локальный сервер и тестовые данные. Не включайте реальную переписку, рабочие базы, действующие токены, пароли, коды восстановления, закрытые ключи, Android keystore, пароли подписи, ключи сервисных аккаунтов Google и чужие данные. Если секрет важен для сообщения, опишите его расположение и тип без копирования значения.

## Safe research / Безопасная проверка

Test only systems and accounts that you own or have explicit permission to use. Prefer a disposable local OpenCord server and a clean virtual machine, emulator or test device. Keep requests minimal and stop when you have enough evidence.

Do not:

- access, download, change or retain another person's data, even when access is technically possible;
- send spam, run denial-of-service tests or cause significant load on a public server;
- target production infrastructure, other users' devices, push services or accounts you do not own;
- install persistence, alter logs, delete evidence or attempt to hide your activity;
- use social engineering, credential theft or physical access outside a controlled test.

If you encounter personal data or a working credential, stop, do not save or share its contents and report the exposure privately. Delete test data and temporary access you created after validation.

Проверяйте только собственные системы и аккаунты либо ресурсы, на использование которых у вас есть явное разрешение. Предпочтительны одноразовый локальный сервер OpenCord и чистая виртуальная машина, эмулятор или тестовое устройство. Делайте минимальное число запросов и остановитесь, когда доказательств достаточно.

Не допускается:

- получать доступ к чужим данным, скачивать, изменять или сохранять их, даже если технически это возможно;
- рассылать спам, проводить атаки отказа в обслуживании и создавать существенную нагрузку на публичный сервер;
- атаковать рабочую инфраструктуру, чужие устройства, push-сервисы и неподконтрольные аккаунты;
- устанавливать закрепление в системе, изменять логи, удалять свидетельства либо скрывать активность;
- использовать социальную инженерию, кражу учётных данных или физический доступ вне контролируемой проверки.

Обнаружив персональные данные или действующие учётные данные, остановитесь, не сохраняйте и не передавайте их содержимое, а сообщите об утечке приватно. После проверки удалите тестовые данные и созданные временные доступы.

## What happens next / Что происходит дальше

Maintainers review the report, may request clarification and will try to reproduce the problem on a supported version. During assessment they consider impact, prerequisites, exposure, available mitigations and whether other platforms or server deployments are affected.

If the report is valid, maintainers prepare a fix and coordinate a disclosure date with the reporter. The advisory and release notes describe affected versions and mitigation when users need that information. Credit is given when the reporter agrees. Findings that are duplicates, outside scope or not reproducible receive an explanation when enough information is available.

Do not publish a detailed exploit while review and remediation are in progress. If the issue is already public or actively exploited, say so in the report so that the response can be prioritised.

Сопровождающие рассматривают сообщение, могут запросить уточнения и постараются воспроизвести проблему на поддерживаемой версии. При оценке учитываются последствия, исходные условия, масштаб, доступные защитные меры и влияние на другие платформы или серверные развёртывания.

Если проблема подтверждена, сопровождающие готовят исправление и согласуют с автором дату раскрытия. В консультации и заметках о выпуске описываются затронутые версии и меры защиты, когда эта информация нужна пользователям. Авторство указывается по согласованию. Для повторных, выходящих за область или невоспроизводимых сообщений даётся объяснение, когда для него достаточно данных.

Не публикуйте подробное доказательство эксплуатации, пока идёт проверка и исправление. Если проблема уже публична или используется в атаках, сообщите об этом для правильной приоритизации.

## Exposed secrets and signing material / Раскрытые секреты и материалы подписи

If a password, access token, private key, keystore, signing password, service-account file or update-signing key appears in a repository, release asset, log, screenshot or public message, treat it as compromised. Report the location privately and revoke or rotate the credential through its owner.

Deleting the message or rewriting Git history does not provide reliable containment. Anyone may already have copied the value. For an OpenCord release-signing key, do not publish a replacement release or update manifest until the maintainer has assessed the impact and the key-rotation path described in [docs/RELEASING.md](docs/RELEASING.md).

Если пароль, токен, закрытый ключ, keystore, пароль подписи, файл сервисного аккаунта или ключ подписи обновлений обнаружен в репозитории, релизном файле, логе, скриншоте или публичном сообщении, считайте его скомпрометированным. Сообщите расположение приватно и отзовите либо замените учётные данные через их владельца.

Удаление сообщения или переписывание истории Git не обеспечивает надёжного ограничения ущерба. Значение могло быть уже скопировано. При раскрытии ключа подписи релизов OpenCord не публикуйте новый выпуск или манифест обновления, пока сопровождающий не оценит последствия и порядок смены ключа из [docs/RELEASING.md](docs/RELEASING.md).

## Out of scope / Вне области

Ordinary bugs, feature requests, questions about installation and support requests belong in the appropriate Issue form. Reports about a modified build, a fork or a third-party server may require reproducing the issue on the official current code. A report about a compromised device, an unlocked account, malware or an attack that works only after disabling operating-system protections usually needs a separate demonstration of an OpenCord vulnerability.

Обычные ошибки, предложения функций, вопросы установки и обращения за поддержкой направляются в соответствующие формы Issues. Для изменённой сборки, форка или стороннего сервера может потребоваться воспроизведение проблемы на актуальном официальном коде. Сообщение о скомпрометированном устройстве, разблокированном аккаунте, вредоносном ПО или атаке, которая работает только после отключения защиты ОС, обычно требует отдельного доказательства уязвимости OpenCord.

## Related documents / Связанные документы

- [Security model](docs/SECURITY_MODEL.md) — assets, trust boundaries, cryptography and limitations.
- [Release process](docs/RELEASING.md) — update signing, Authenticode, Android signing certificate continuity and incident handling.
- [FAQ](docs/FAQ.md) — user-facing privacy and troubleshooting answers.
- [Code of Conduct](CODE_OF_CONDUCT.md) — rules for project spaces and incident reporting.

- [Модель безопасности](docs/SECURITY_MODEL.md) — защищаемые данные, границы доверия, криптография и ограничения.
- [Процесс выпуска](docs/RELEASING.md) — подпись обновлений, Authenticode, непрерывность сертификата Android и действия при инциденте.
- [FAQ](docs/FAQ.md) — ответы пользователям о приватности и диагностике.
- [Кодекс поведения](CODE_OF_CONDUCT.md) — правила пространств проекта и сообщение о нарушениях.
