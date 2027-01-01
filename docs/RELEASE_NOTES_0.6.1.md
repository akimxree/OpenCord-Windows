# OpenCord 0.6.1 — Release notes / Примечания к версии

**Release 0.6.1 / Выпуск 0.6.1 — 2027-01-01.** Maintainer approved publication after QA; distribution and production verification are separate gates.

## Русский

В 0.6.1 OpenCord расширяет управление сообщениями и исправляет ошибки, выявленные при тестировании Windows и Android.

### Сообщения и приватность
- Исчезающие текстовые сообщения с выбираемым таймером (от 5 секунд до 30 дней).
- Одноразовые фотографии, голосовые и видеосообщения с явным подтверждением просмотра/прослушивания. Защищённые сообщения нельзя копировать, пересылать, закреплять или автоматически воспроизводить обычным плеером. Перед открытием включается поддерживаемая системная защита захвата Windows/Android. Внешняя камера, модифицированная ОС и нештатные клиенты не могут быть гарантированно заблокированы.
- Запланированные и повторяющиеся текстовые сообщения, отдельный список и редактирование/отмена. Очередь хранится локально в зашифрованном виде; отправка выполняется при подключении клиента. Для сообществ требуется подтверждение владельца/хоста; не обещается отправка при выключенном устройстве.
- Мультивыбор, копирование обычного текста и пересылка с указанием или скрытием имени исходного автора. Обычные вложения между личными чатами шифруются заново. В сообществах пересылка обычных записей между доступными комнатами требует явного переключения и подтверждения; медиа между личным чатом и сообществом пока не поддерживаются.
- Защищённые одноразовые ключи выделены в отдельный пул. Совместимость с более ранними клиентами: безопасная плашка вместо защищённого содержимого; устройство без подходящего ключа не может открыть его или отметить как просмотренное.

### Звонки, голос и видео

- Сокращено лишнее ожидание между событиями удалённого управления без изменения разрешений или порядка событий. Фактическая задержка после исправления ещё не измерялась.
- Обычные голосовые записи до 10 минут, видеосообщения до 90 секунд (8/50 MiB соответственно), независимые настройки последовательного проигрывания. Одноразовые записи не участвуют в автопроигрывании.
- Защита от гонки при переключении камер и запоздавших разрешениях; зум камеры доступен, если текущая камера сообщает соответствующую возможность. Качество зависит от оборудования.
- Исправления повторных и запоздавших ответов WebRTC, восстановления соединения, явного согласия на включение медиа. P2P-сообщества требуют достижимого прямого соединения; VPN, фильтрация UDP и некоторые NAT/сетевые конфигурации могут мешать. Ретрансляция через дополнительный TURN не включается незаметно.
- Новые короткие оригинальные звуки интерфейса и звонков. Настройки громкости, отключения и ритма сохранены; системный звук Android-уведомлений, заданный каналом/пользователем, не подменяется.

### Интерфейс, надёжность и безопасность
- Обновлены геометрия просмотрщиков, контекстных панелей и анимации ответа/перехода к последним сообщениям; устранены дубли сообщений и потеря черновика при задержанных ответах.
- Локализация русского и английского интерфейсов, README и сайтов репозиториев с переключением соответствующих скриншотов.
- Исправления сохранения устройства и E2EE-данных: никакого автоматического сброса ратчетов, ключей или истории. Восстановление зависит от наличия исходных локальных ключей и требует проверки устройства.
- Усилены проверки владельца, сессии, области вложений и ревизии WebSocket-событий; ограничены очереди/ресурсы и лишние таймеры, улучшена очистка временных операций. Эти меры не являются обещанием отсутствия всех уязвимостей.
- При выпуске должны использоваться прежние ключи подписи; изолированные QA-сборки не предназначены для обновления обычной установки.
- Удалённые сообщения, а также истёкшие и использованные защищённые сообщения скрыты из ленты, внутренние записи об удалении предотвращают их повторное появление. Уже открытый одноразовый просмотр не прерывается только из-за отметки об использовании. Устранён повторный значок того же состояния подключения.

### Проверка
Изолированные тесты подтвердили обычную зашифрованную переписку, таймеры, одноразовые медиа и обновление приложений с сохранением тестовой истории и ключей. Повторная фактическая проверка на Windows и OnePlus в локальной сети подтвердила голосовые и видеозвонки, датчик приближения, демонстрацию обеих сторон, удалённое управление по явному разрешению (замечена задержка ввода) и основные функции P2P-сообществ. Соединения между разными сетями и физическая работа TURN после последнего изменения ICE ещё не подтверждены. Подробнее: [результаты проверки](VALIDATION_0.6.1.md).

## English

OpenCord 0.6.1 expands message controls and addresses issues found during Windows and Android validation.

### Messages and privacy
- Disappearing text with a configurable timer (5 seconds to 30 days).
- View-once photos, voice and video messages with explicit opening confirmation. Protected content cannot be copied, forwarded, pinned or autoplayed in the ordinary player. Supported Windows/Android capture protection is activated before reveal. External cameras, modified OSes and nonstandard clients cannot be guaranteed to be blocked.
- Scheduled and recurring text, a separate list and editing/cancellation. The queue is encrypted on the device and sends when the client is connected. Community delivery requires host acknowledgement; no delivery while the device is off is promised.
- Multi-select, ordinary text copying and forwarding with or without the original sender's displayed name. Ordinary direct-chat attachments are freshly encrypted for the destination. Ordinary community recordings require an explicit switch and acknowledgement in an available room; cross-route media forwarding between private chats and communities is not supported yet.
- Dedicated protected one-time keys do not reuse the normal ratchet pool. Earlier clients receive a safe placeholder; a device without the appropriate key cannot open or consume protected content.

### Calls and recorded media

- Reduced redundant waiting between remote-input events without changing consent or event ordering. Actual post-fix input latency has not yet been measured.
- Ordinary voice recording up to 10 minutes and video messages up to 90 seconds (8/50 MiB respectively), with independent sequential playback settings. Protected recordings are excluded from autoplay.
- Guarded camera switching and late-permission handling; hardware zoom is offered only where the current camera reports support. Recording quality depends on the device.
- Corrected duplicate/late WebRTC answers and recovery negotiation; explicit media consent remains required. P2P communities need a reachable direct connection; VPNs, UDP filtering and restrictive NAT can prevent it. An additional TURN relay is not silently enabled.
- New short, original in-app notification and call cues preserve volume, mute choices and cadence. Android system notification sounds configured by the channel/user are not replaced.

### Interface, reliability and security
- Refined image viewer and panel geometry, reply and latest-message transitions, duplicate-message prevention and preservation of drafts during delayed responses.
- Russian and English UI, README and repository websites, with language-specific screenshots.
- Preserve device identity and encrypted session data: no automatic reset of ratchets, keys or history. Recovery depends on available original local keys and explicit device verification.
- Stronger owner/session, attachment-scope and queued-WebSocket revision checks, bounded resource use and expiry timers. These changes do not guarantee the absence of all vulnerabilities.
- Production artifacts must retain original signing identities. Isolated QA builds are not intended to update normal installations.
- Deleted messages and expired or consumed protected rows are hidden from the timeline, with internal tombstones preventing resurrection. A successfully opened one-view viewer is not closed solely by the consumed marker. Duplicate badges for the same connecting state are removed.

### Validation
Isolated tests confirmed encrypted messaging, timers, view-once media and upgrading the QA apps while preserving synthetic history and keys. The physical Windows–OnePlus LAN retest confirmed voice/video calls, proximity, sharing in both directions, explicitly approved remote control (input lag observed), and core P2P community features. Cross-network connectivity and physical TURN operation after the latest ICE change remain unverified. See [validation results](VALIDATION_0.6.1.md).
