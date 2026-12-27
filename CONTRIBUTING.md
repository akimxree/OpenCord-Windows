# Contributing / Участие в проекте

OpenCord is maintained as a **closed-contribution project**. External pull requests are not accepted at this time and may be closed without review. Bug reports and feature proposals are welcome through the GitHub issue forms.

OpenCord развивается в режиме **закрытого участия**. Внешние pull requests сейчас не принимаются и могут быть закрыты без проверки. Сообщения об ошибках и предложения функций принимаются через формы GitHub Issues.

## Before opening an issue / Перед созданием обращения

- Check the latest published OpenCord release and, when possible, the current **stable** branch. An old build may not contain a fix that is already available.
- Read the [README](README.md), [installation guide](docs/INSTALL.md), [FAQ](docs/FAQ.md), [security model](docs/SECURITY_MODEL.md) and existing issues. Known limitations should not be reported again as new defects.
- Report one problem or proposal per issue. Separate independent defects so each can be reproduced and resolved.
- Use the Bug Report or Feature Request form. Write in Russian or English and fill in the sections needed to understand the request.
- Remove secrets and personal data before attaching logs, configuration files or screenshots.

- Проверьте последнюю опубликованную версию OpenCord и, если возможно, текущую ветку **stable**. В старой сборке может отсутствовать уже доступное исправление.
- Прочитайте [README](README.md), [руководство по установке](docs/INSTALL.md), [FAQ](docs/FAQ.md), [модель безопасности](docs/SECURITY_MODEL.md) и существующие Issues. Известные ограничения не нужно заново оформлять как новые дефекты.
- Создавайте одно обращение на одну проблему или идею. Независимые дефекты лучше описать отдельно.
- Используйте форму Bug Report или Feature Request. Пишите на русском или английском и заполняйте разделы, необходимые для понимания запроса.
- Удаляйте секреты и персональные данные перед прикреплением логов, конфигурации и скриншотов.

## Bug reports / Сообщения об ошибках

A useful report lets another person reproduce the problem from a clean environment. Include:

- the exact OpenCord version, the official release or a local build, the installer source and whether the problem appeared after an update;
- the operating system and version, Windows architecture or the Android device model and API level;
- whether the client uses a self-hosted server, whether the problem reproduces with a different server and any non-secret server configuration that matters;
- numbered reproduction steps, the expected result, the actual result and how often the problem occurs;
- the last version that worked, when available;
- the approximate local time and timezone if server logs are relevant;
- a short log excerpt around the failure and screenshots that show the visible defect.

For an Android issue, mention the installation route when it affects updates or signing. For notification or call issues, state whether the problem also occurs while the app is open. For a Windows issue, state whether it occurs in the installed app and in a development build.

Encryption problems need a reproducible description without private material. State whether the warning appears on a new message, an existing conversation, after an update or after opening the same conversation again. Do not send private keys, recovery codes, access tokens, decrypted history, production databases or real message contents. Use disposable accounts when a test conversation is required.

Хорошее сообщение позволяет другому человеку воспроизвести проблему в чистом окружении. Укажите:

- точную версию OpenCord, официальный релиз или локальную сборку, источник установщика и то, появилась ли проблема после обновления;
- версию и редакцию ОС, архитектуру Windows либо модель устройства и уровень Android API;
- используется ли собственный сервер, воспроизводится ли проблема на другом сервере и какие несекретные параметры сервера на неё влияют;
- пронумерованные шаги воспроизведения, ожидаемый и фактический результат, частоту появления проблемы;
- последнюю работавшую версию, если она известна;
- примерное местное время и часовой пояс, если нужны записи сервера;
- короткий фрагмент лога рядом с ошибкой и скриншоты, показывающие видимый дефект.

Для ошибки Android укажите способ установки, если она связана с обновлением или подписью. Для проблемы с уведомлениями или звонком отметьте, возникает ли она при открытом приложении. Для ошибки Windows укажите, воспроизводится ли она в установленной версии и в отладочной сборке.

Проблема расшифровки требует описания условий без приватных данных. Напишите, появляется ли предупреждение у нового сообщения, в существующем диалоге, после обновления или при повторном открытии диалога. Не отправляйте закрытые ключи, коды восстановления, токены, расшифрованную историю, рабочую базу данных и тексты переписки. Для проверки используйте одноразовые аккаунты.

Logs and screenshots must be minimal and sanitized. Remove access tokens, cookies, private keys, recovery phrases, signing passwords, keystore contents, email addresses, phone numbers, server secrets, names and message contents. A cropped screenshot is often safer than a full desktop capture.

Логи и скриншоты должны быть минимальными и очищенными. Удалите токены, cookies, закрытые ключи, коды восстановления, пароли подписи, содержимое keystore, адреса электронной почты, телефоны, секреты сервера, имена и текст сообщений. Обрезанный скриншот обычно безопаснее снимка всего рабочего стола.

## Feature requests / Предложения функций

Explain the problem or user need first, then describe the proposed behavior. Include the affected platform, the expected benefit, important constraints and alternatives you considered. If the idea changes privacy, encryption, permissions, storage, calls or self-hosting, describe the expected security and usability impact.

A proposal describes a desired result and does not guarantee implementation. Maintainers may combine similar requests, ask for a narrower scope or decline work that conflicts with the architecture, security model or maintenance capacity.

Сначала объясните проблему или потребность пользователя, затем опишите желаемое поведение. Укажите платформу, ожидаемую пользу, важные ограничения и рассмотренные варианты. Если идея меняет приватность, шифрование, разрешения, хранение, звонки или самостоятельный хостинг, опишите ожидаемое влияние на безопасность и удобство.

Предложение фиксирует желаемый результат и не гарантирует его реализацию. Сопровождающие могут объединить похожие запросы, попросить сузить задачу или отклонить работу, которая противоречит архитектуре, модели безопасности либо возможностям поддержки.

## Security reports / Уязвимости

Do not open a public Issue for a vulnerability, a proof of concept, leaked credentials or a possible signing-key compromise. Follow [SECURITY.md](SECURITY.md) and use GitHub's private vulnerability reporting in the repository's Security tab.

Не создавайте публичный Issue для уязвимости, доказательства эксплуатации, утёкших учётных данных или возможной компрометации ключа подписи. Следуйте [SECURITY.md](SECURITY.md) и используйте приватную отправку уязвимостей во вкладке Security соответствующего репозитория.

## Code contributions / Участие в разработке

Unsolicited code changes and pull requests are not accepted. Write access or an explicit invitation from the maintainer is required before preparing a code change. An invitation applies to the agreed scope and does not turn the project into an open pull-request workflow.

Незапрошенные изменения кода и pull requests не принимаются. Перед подготовкой изменения нужно получить доступ на запись или явное приглашение сопровождающего. Приглашение относится к согласованной задаче и не меняет порядок участия для остальных.

For an invited change:

1. Agree the problem, scope and acceptance criteria with the maintainer before substantial work begins.
2. Keep the change focused. Do not mix an unrelated refactor, dependency upgrade or formatting pass into the same patch.
3. Preserve the existing protocol, storage and update compatibility unless the task explicitly approves a migration. Never rewrite published history on a shared branch.
4. Keep long-lived keys, decrypted content and sensitive operations in Rust-owned storage or the native secure-storage boundary. The WebView should receive only the data needed for rendering. Do not log secrets, ratchet state, recovery data or decrypted messages.
5. Add tests for failure paths and authorization boundaries, including input that must be rejected. Security-sensitive changes also need a concise description of the threat, impact and mitigation.
6. Update the affected documentation and examples in the same change. New migrations must preserve the ordered forward and rollback structure and must not alter already published migrations.
7. Remove generated packages, APK files, keystores, signing properties, service-account files, populated environment files, database exports and test artifacts before submitting the change.

Для приглашённого изменения:

1. Согласуйте проблему, объём работ и критерии готовности с сопровождающим до начала большой работы.
2. Сохраняйте узкий объём. Не смешивайте в одном изменении посторонний рефакторинг, обновление зависимости или переформатирование.
3. Сохраняйте совместимость протокола, хранилища и обновлений, если задача явно не предусматривает миграцию. Не переписывайте опубликованную историю общей ветки.
4. Долговременные ключи, расшифрованные данные и чувствительные операции должны оставаться в хранилище Rust или нативной защищённой границе. WebView получает только данные, необходимые для отображения. Не записывайте в логи секреты, состояние ratchet, данные восстановления и расшифрованные сообщения.
5. Добавляйте тесты ошибочных сценариев и проверок прав, включая входные данные, которые должны быть отклонены. Для изменений безопасности также нужно коротко описать угрозу, последствия и защитную меру.
6. Обновляйте затронутую документацию и примеры в том же изменении. Новые миграции должны сохранять упорядоченную структуру прямого и обратного применения, а уже опубликованные миграции изменять нельзя.
7. Удалите сгенерированные пакеты, APK, keystore, файлы параметров подписи, ключи сервисных аккаунтов, заполненные файлы окружения, выгрузки базы и тестовые артефакты.

### Required validation / Обязательные проверки

Run the checks from the root of the repository. Platform-specific preparation and debugging steps are described in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

Запускайте проверки из корня репозитория. Подготовка окружения и отладка для конкретной платформы описаны в [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

~~~powershell
npm ci
npm run typecheck
npm run build
npm run test:ui
cargo test --locked --manifest-path server/Cargo.toml
cargo test --lib --locked --manifest-path src-tauri/Cargo.toml
~~~

For Rust changes, also run the formatting and lint checks listed in the development guide. Android changes require the project preflight and a relevant device or emulator check. A release-related change must follow [docs/RELEASING.md](docs/RELEASING.md), including verification of signed updates and installation over the supported previous build.

Для изменений Rust также выполните проверки форматирования и линтера из руководства разработчика. Изменения Android требуют проверки проекта через preflight и проверки на подходящем устройстве или эмуляторе. Изменение процесса выпуска должно следовать [docs/RELEASING.md](docs/RELEASING.md), включая проверку подписанного обновления и установки поверх поддерживаемой предыдущей сборки.

The pull-request description should explain what changed, why it is needed, how it was tested and what remains unverified. Include screenshots for visible changes when they help review. Passing automated checks does not replace a manual check of the affected user path.

В описании pull request укажите, что изменилось, зачем это нужно, как проверено и что осталось непроверенным. Для видимых изменений приложите скриншоты, если они помогают проверке. Успешные автоматические тесты не заменяют ручную проверку затронутого пользовательского сценария.

## Sensitive data and accidental disclosure / Секреты и случайное раскрытие

Never include passwords, access tokens, private keys, recovery codes, Android keystores, signing certificates, signing passwords, production databases, private attachments or personal data in an Issue, pull request, commit, log or screenshot.

If a secret was published, revoke or rotate it immediately. Deleting a comment or commit does not remove copies from clones, forks, caches, notifications or search indexes. For exposed OpenCord release-signing material, stop publication and contact the maintainer privately before creating replacement releases or update manifests.

Не добавляйте пароли, токены, закрытые ключи, коды восстановления, Android keystore, сертификаты подписи, пароли подписи, рабочие базы, приватные вложения и персональные данные в Issues, pull requests, коммиты, логи и скриншоты.

Если секрет был опубликован, немедленно отзовите или замените его. Удаление комментария или коммита не убирает копии из клонов, форков, кешей, уведомлений и поисковых индексов. При раскрытии материалов подписи релизов OpenCord остановите публикацию и свяжитесь с сопровождающим приватно до создания новых выпусков и манифестов обновления.

## Conduct and moderation / Поведение и модерация

Participation is governed by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Maintainers may edit labels, request more information, close incomplete or duplicate reports and lock discussions that stop being constructive. Harassment or deliberate disruption may lead to restricted participation.

Участие регулируется [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Сопровождающие могут менять метки, запрашивать уточнения, закрывать неполные и повторные обращения и ограничивать обсуждения, потерявшие конструктивный смысл. Травля и намеренное нарушение работы могут привести к ограничению участия.

## Licence and third-party material / Лицензия и сторонние материалы

OpenCord is distributed under the [MIT License](LICENSE). Submit only material that you have the right to provide under this licence. Third-party code, images, documentation or test data must have a compatible licence and retain the required attribution and notices.

OpenCord распространяется по [лицензии MIT](LICENSE). Отправляйте только материалы, которые вы вправе предоставить на условиях этой лицензии. Сторонний код, изображения, документация и тестовые данные должны иметь совместимую лицензию и сохранять требуемое авторство и уведомления.
