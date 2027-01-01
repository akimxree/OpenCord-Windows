# Changelog / История изменений

## [0.6.1] — Unreleased / Кандидат на выпуск

### Русский

- Оптимизирована отправка событий удалённого управления: интервал считается от начала запроса; порядок, точный повтор и отзыв разрешения сохранены.
- Исчезающий текст, одноразовые фото, голосовые и видео, ограничения копирования/пересылки и поддерживаемая системная защита захвата. Удалённые, истёкшие и использованные одноразовые сообщения скрыты, внутренние отметки удаления сохраняются.
- Отложенные и повторяющиеся сообщения с зашифрованной локальной очередью; множественный выбор, копирование и пересылка обычных сообщений с указанием автора по выбору.
- Запись голоса до 10 минут, видео до 90 секунд, независимые настройки автовоспроизведения и зум только при наличии аппаратной поддержки. Обновлены звуки приложения, но не системные каналы уведомлений Android.
- Исправления WebRTC, интерфейса, сохранения идентичности и контролей безопасности, оптимизация таймеров и очередей; локализованы сайты и документация. Повторный значок состояния подключения удалён.
- [Примечания к версии](docs/RELEASE_NOTES_0.6.1.md) · [Проверки и ограничения](docs/VALIDATION_0.6.1.md). Фактические звонки, демонстрация, удалённое управление и основные функции P2P-сообществ подтверждены в локальной сети Windows–OnePlus; соединения между разными сетями и TURN ещё не подтверждены. P2P может быть недоступен через VPN, фильтрацию UDP или ограничительную NAT.

### English

- Remote input pacing now counts from request start while preserving event order, exact retry and consent revocation.
- Disappearing text, view-once photos, voice and video, copy/forward restrictions and supported platform capture protection. Hide deleted messages and expired/consumed protected rows while retaining internal tombstones.
- Scheduled/recurring messages with an encrypted local queue; ordinary message multi-select, copy and forward with optional sender attribution.
- Voice up to 10 minutes, video up to 90 seconds, independent autoplay options and zoom only when supported by hardware. Updated in-app cues, not Android OS notification channel sounds.
- WebRTC, interface, identity-preservation and security fixes; optimized timers/queues and localized sites/documentation. Remove a duplicate connecting-state badge.
- [Release notes](docs/RELEASE_NOTES_0.6.1.md) · [Validation and limitations](docs/VALIDATION_0.6.1.md). Physical Windows–OnePlus LAN calls, sharing, remote control and core P2P community paths were confirmed; cross-network connectivity and TURN remain unverified. P2P may be unavailable with VPNs, UDP filtering or restrictive NAT.

## [0.6.0] - 2027-01-01

### Русский
- **Midnight:** холодная графитовая и серебристо-синяя палитра, обновлённый знак, единый интерфейс входа, переписки, контактов, сообществ, профилей, вложений, звонков и настроек. Сайты и документация обновлены в том же стиле.
- Новые отправленные и полученные сообщения в личной переписке и чате звонка появляются за 150 мс, без повторной анимации загруженной истории. Видимые разделы и диалоги плавно открываются за 220 мс после первого кадра; звонки открываются без смещения панели управления. Поддерживается системная настройка уменьшенного движения.
- Профиль собеседника открывается нажатием на его аватар или имя, в том числе с клавиатуры и через аватар сообщения. Отдельная дублирующая кнопка информации в шапке удалена; кнопка деталей переписки сохранена.
- Начальный размер окна Windows увеличен до 1440 × 900 логических пикселей с учётом рабочей области экрана и DPI. Исправлены контуры аватаров в шапке и карточке аккаунта, длинные имена, отступы и смещение иконок навигации и звонка.
- Режим «Невидимый» скрывает время последнего посещения независимо от сохранённой настройки конфиденциальности. Сервер и клиенты не восстанавливают устаревшие отметки; при выходе из режима прежняя настройка сохраняется. «Не беспокоить» остаётся отдельным видимым статусом.
- Сервер: обновлён провайдер подписи OAuth JWT для Firebase Cloud Messaging (FCM); отправка push теперь корректно учитывает канонический статус «Не беспокоить». Фактическая доставка FCM зависит от конфигурации сервера и устройства.
- Проверки и ограничения описаны в [валидации 0.6.0](docs/VALIDATION_0.6.0.md). Пользовательские данные не использовались в автоматических UI-фикстурах.

### English
- **Midnight:** a cold graphite and silver-blue palette, refreshed brand mark and consistent sign-in, chat, contacts, communities, profiles, attachments, calls and settings. Repository websites and documentation use the same visual identity.
- Newly sent and received direct and in-call chat messages animate in 150 ms, without replaying loaded history. Visible sections and dialogs enter in 220 ms after the first paint; calls open while the dock stays anchored. Honors the system reduced-motion preference.
- Open a contact's profile by choosing their avatar or name, including with the keyboard and from message avatars. The duplicate header information icon is gone; the separate chat-details control remains.
- Windows starts at a preferred 1440 × 900 logical-pixel size, fitted to the monitor work area and DPI. Header/account avatar rings, long names, spacing and stationary navigation/call icons have been corrected.
- Invisible redacts last-seen independently of the saved privacy preference. Server and clients prevent stale metadata from restoring it; leaving Invisible preserves the prior preference. Do not disturb remains a separate visible state.
- Backend: update the OAuth JWT signing provider for Firebase Cloud Messaging (FCM); push suppression now uses the canonical Do not disturb status. Actual FCM delivery depends on backend and device configuration.
- See [0.6.0 validation](docs/VALIDATION_0.6.0.md) for verified checks and limitations. Automated UI fixtures contain no real user data.

## [0.5.4] - 2026-12-31

- Fit status labels, role badges and official role markers within the chat header.
- Harden call, screen-share and remote-control permission lifecycles; preserve camera quality on restoration.
- Strengthen server authentication, device binding, recovery and community repository validation.

## [0.5.2] - candidate

### Русский
- Настройки активного звонка открываются в полноразмерном оформленном окне; переписка больше не перекрывает панель управления.
- Закреплённые сообщения находятся над историей, включая ранее не загруженные; доступно снятие закрепления.
- Галерея всех вложений переписки с постраничной загрузкой, фильтрами, предпросмотром и скачиванием. Недоступные зашифрованные вложения отображаются безопасно.
- Собственные элементы воспроизведения голосовых и видеосообщений; запись видео до 720p/30 кадров/с при поддержке устройства.
- Проверка и исправление адаптивной геометрии, элементов управления, формы входа и оформления при минимальном размере окна.

### English
- Open live call settings without disconnecting the call; compact call chat no longer obscures the dock.
- Keep pins above the scrolling timeline, including older pinned-message previews and explicit unpin actions.
- Paginated chat attachment gallery with media/files filters, on-demand preview and download; missing encryption keys show a safe unavailable state.
- Application-owned audio/video playback controls and increased video capture target up to 720p/30 fps when supported.
- Desktop-wide visual fixes at compact and expanded sizes, including authentication scroll, focus, buttons and picker styling.


## [0.5.1] - candidate

### Русский
- Добавлено контекстное меню чата: удаление у себя или у обоих после явного подтверждения. Удалённый чат скрывается до нового сообщения; список друзей не меняется.
- Исправлено переключение чатов: запоздалый ответ больше не возвращает предыдущую переписку.
- Закреплённые сообщения отображаются над прокручиваемой историей; устаревшие ответы не отменяют закрепление.
- Компактная панель ввода в звонке; закрытие боковой переписки возвращает к участнику звонка, не прерывая звонок.
- Обновлены кнопки QR в стиле OpenCord; сканирование действительного QR отправляет заявку точному аккаунту, без автоматического принятия другой стороной.

### English
- Conversation context menu supports confirmed personal or mutual deletion. Removed chats stay hidden until new activity; friendships are preserved.
- Delayed conversation and preference responses no longer overwrite the latest selected chat or successful pin.
- Pinned messages stay above scrolling history; compact call-chat composer and reliable return to the call peer.
- QR buttons use existing OpenCord styling and valid OpenCord profile scans initiate a friend request for the exact account (no automatic peer acceptance).


## [0.4.8] - 2026-12-30

### Русский
- Звонки: переключение на другую переписку или вкладку больше не завершает активный звонок. Звонок привязан к диалогу, в котором начат, а переключение чата показывает подсказку вместо разрыва связи. Обработчики сигналов больше не пересоздаются при смене вкладки.
- Звонки: шумоподавление, эхоподавление и автоусиление снова применяются корректно. Ограничения микрофона задаются как `ideal`, поэтому WebView не отбрасывает весь набор; изменение настроек во время звонка применяется через `applyConstraints` с запасным пересозданием дорожки и не обрывает звонок.
- Звонки: шумоподавление и автоусиление включены и в голосовых каналах сообществ (P2P): микрофон запрашивается с `echoCancellation`, `noiseSuppression` и `autoGainControl`.
- Удалённое управление: серверный лимит `remote_input` увеличен до 3000 событий за 10 с на отправителя (один счётчик на пользователя — ключ по клиентскому `call_id` позволял обходить лимит и раздувать карту лимитера) вместо общего окна 1200; контроллер отправляет ввод с темпом ~60 событий/с и при временном 429 повторяет то же событие с тем же номером последовательности, с экспоненциальной паузой, вместо завершения сессии. Неустранимый обрыв (6 ошибок подряд) по-прежнему закрывает сессию с понятным сообщением.
- Удалённое управление: подсказка «Доступ действует только в этом звонке. Остановить можно кнопкой «Остановить» или клавишей Delete.» теперь показывается обоим участникам при выдаче доступа и во время установки соединения, а не только после фактического начала управления.
- Шифрование: исправлена рассинхронизация сессий между ПК и смартфоном. Устройство хранило только одну Double Ratchet-сессию на удалённое устройство, поэтому собственный исходящий ratchet перекрывал входящий, созданный первым сообщением собеседника, — последующие сообщения показывались заглушкой «Не удалось расшифровать сообщение». Теперь сессии различаются по роли (инициатор/ответчик), при расшифровке перебираются все кандидаты, а ответная сессия создаётся отдельно и не затирает исходящую.
- Шифрование вложений: собственные другие устройства отправителя теперь получают событие о созданном вложении и его зашифрованную метаинформацию (OCATT1), поэтому файл расшифровывается на всех устройствах. Клиент обновляет список вложений при получении метаданных (`message.updated` с «📎»).
- Вложения: зашифрованный файл (магия OCF1) без ключа на этом устройстве больше не отдаётся как «сырые» байты при предпросмотре и скачивании — вместо этого выводится понятная ошибка; файл не записывается на диск повреждённым.
- Шифрование: журнал расшифрованных сообщений стал LRU (запись, которую видят снова, переходит в конец и не вытесняется), а обновление истории и редактирование сообщений никогда не заменяют уже показанный текст заглушкой. Заглушка остаётся только для действительно нерасшифровываемого содержимого.
- История сообщений: клиент всегда передаёт `conversation_id` при загрузке истории, сервер принимает оба написания параметра (`conversation_id` и `conversationId`).
- Интерфейс: заглушки шифрования («Не удалось расшифровать сообщение», «Зашифрованный ответ») переводятся в английской версии («Could not decrypt the message», «Encrypted reply»); добавлены английские переводы серверных ошибок.
- Демонстрация экрана: адаптация качества быстрее реагирует на перегрузку — снижение по второму подряд «плохому» замеру (каждые 2 с), нижние ступени уменьшают и разрешение, и частоту кадров (30 → 24 → 20 → 15 FPS), а битрейт камеры ограничен по выбранному качеству, чтобы видео не «съедало» звук.
- Демонстрация экрана в сообществах: сетчатая (mesh) передача ограничена 1280×720@15 с отдельным лимитом битрейта на каждого участника, режим `detail`; это снижает нагрузку на загрузку и лаги при демонстрации вместе с голосом.
- Оптимизация: подпись и идентификатор устройства кэшируются в памяти (раньше каждый пакет удалённого ввода читал и расшифровывал файл с диска); опрос состояния удалённого видео 250 мс работает только при наличии видеодорожки; ping считается раз в 2.5 с и не считается в фоне; диагностика демонстрации экрана пишется не чаще раза в 15 с и не пишется при скрытом окне.
- Проверка: typecheck, production-сборки, 56 Rust lib-тестов клиента на платформу (добавлены тесты ролей сессий и LRU-журнала), серверные тесты, Chromium UI-проверки обеих платформ, включая новые проверки: адаптация к CPU-лимиту, подсказка Delete, повтор при 429 и синхронизация E2EE.
- Шифрование: сессии Double Ratchet теперь защищены одним общим мьютексом для отправки, расшифровки, сброса сессии и импорта истории. Раньше отправка и приём могли перезаписать друг другу обновление состояния ratchet и потерять ключ только что отправленного сообщения.
- Шифрование: старые конверты OCE2E1 без тега роли теперь перебирают все сессии устройства (ответчик → без роли → инициатор), а не только одну найденную; запросы roster, identity и prekey bundle для расшифровки ограничены таймаутом 10 с, чтобы зависший сервер не блокировал все расшифровки.
- Шифрование: при смене сервера дополнительно очищаются кэши в памяти — ключа подписи устройства, идентификатора устройства, сессий E2EE, журнала расшифрованных сообщений, roster и истории. Раньше клиент продолжал подписывать запросы старым ключом после удаления файла кэша.
- Шифрование: повторное «касание» записи в журнале расшифрованных сообщений (LRU) теперь всегда помечает журнал на запись, поэтому порядок LRU сохраняется и после перезапуска.
- Вложения: проверка магии OCF1 при скачивании накапливает первые 4 байта, даже если HTTP-чанк короче, — зашифрованный файл без ключа больше не может быть записан на диск как «скачанный» (Windows и Android).
- Демонстрация в сообществах (P2P): лимит битрейта экранного отправителя до 2.5 Мбит/с и режим `maintain-resolution` применяются после согласования соединения (offer/answer), а не только для уже согласованных transceiver'ов, — ограничение работает и для участников, подключившихся позже.
- Версия 0.4.8 проставлена в package.json, package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock, src-tauri/tauri.conf.json, README, docs и docs/index.html.


### English


### English
- Calls: switching to another conversation or tab no longer ends the active call. The call stays pinned to the conversation where it started, and switching chats shows a notice instead of dropping the connection. Signal handlers are no longer recreated on tab changes.
- Calls: noise suppression, echo cancellation and auto gain are applied correctly again. Microphone constraints use `ideal` so the WebView no longer rejects the whole set; changing settings mid-call applies via `applyConstraints` with a track-recreation fallback and does not interrupt the call.
- Calls: noise suppression and auto gain are also enabled in community (P2P) voice channels: the microphone is requested with `echoCancellation`, `noiseSuppression` and `autoGainControl`.
- Remote control: the server `remote_input` limit is raised to 3000 events per 10 s per sender (one bucket per user — keying by the client-supplied `call_id` let callers bypass the limit and grow the limiter map) instead of the shared 1200 window; the controller paces input at ~60 events/s and on a transient 429 retries the same event with the same sequence number, with exponential backoff, instead of ending the session. A definitive failure (6 errors in a row) still closes the session with a clear message.
- Remote control: the hint “Access lasts only for this call. Stop it with the Stop button or the Delete key.” is now shown to both peers when access is granted and while the connection is still being established, not only after input starts flowing.
- Encryption: fixed the PC ↔ phone session desync. A device stored only one Double Ratchet session per remote device, so its own outgoing ratchet overwrote the incoming one created by the peer's first message — later messages showed the “Could not decrypt the message” placeholder. Sessions are now role-tagged (initiator/responder), decryption tries every candidate, and the responder session is created separately without overwriting the initiator one.
- Attachment encryption: the sender's own other devices now receive the attachment-created event and its encrypted metadata (OCATT1), so the file decrypts on every device. The client refreshes the attachment list when the metadata arrives (`message.updated` carrying “📎”).
- Attachments: an encrypted file (OCF1 magic) without its key on this device is no longer returned as raw bytes by preview or download — a clear error is shown instead and the file is never written to disk corrupted.
- Encryption: the decrypted-message vault is now LRU (a record that is seen again moves to the end and is not evicted), and history refreshes or message edits never replace already visible text with a placeholder. The placeholder remains only for genuinely undecryptable content.
- Message history: the client always sends `conversation_id` when loading history, and the server accepts both spellings of the parameter (`conversation_id` and `conversationId`).
- UI: encryption placeholders (“Не удалось расшифровать сообщение”, “Зашифрованный ответ”) are translated in the English build (“Could not decrypt the message”, “Encrypted reply”), and English translations of backend errors were added.
- Screen sharing: quality adaptation reacts faster under load — it steps down on the second consecutive bad sample (every 2 s), lower tiers reduce both resolution and frame rate (30 → 24 → 20 → 15 FPS), and camera bitrate is capped per quality so video cannot starve audio.
- Community screen sharing: the mesh share is capped at 1280×720@15 with a per-peer bitrate limit and `detail` content hint, reducing upload load and lag while sharing with voice.
- Optimization: the device signing key and device identity are cached in memory (previously every remote-input packet read and decrypted a file from disk); the 250 ms remote-video state poll runs only when a video track exists; ping is sampled every 2.5 s and skipped while hidden; screen-share diagnostics are emitted at most every 15 s and not while the window is hidden.
- Verification: typecheck, production builds, 56 client Rust lib tests per platform (new tests for session roles and the LRU vault), server tests, Chromium UI checks on both platforms, including new checks for CPU-limit adaptation, the Delete hint, retry on 429 and E2EE sync.
- Encryption: Double Ratchet sessions are protected by one shared mutex for sending, decryption, session reset and history import. Previously a send and a receive could overwrite each other's ratchet advance and lose the message key of a just-sent message.
- Encryption: legacy OCE2E1 envelopes without a role tag now try every session record of the device (responder → untyped → initiator) instead of a single lookup; roster, identity and prekey-bundle requests made during decryption have a 10 s timeout so a stalled server cannot block all decryption.
- Encryption: switching servers now also clears the in-memory caches (device signing key, device identity, E2EE sessions, decrypted vault, roster, history). Previously the client kept signing with the old key after the cache file had been deleted.
- Encryption: re-touching a decrypted-vault (LRU) record now always marks the vault dirty, so the LRU order survives an app restart.
- Attachments: the OCF1 magic check on download accumulates the first 4 bytes even when an HTTP chunk is shorter, so encrypted ciphertext without a key can no longer be written to disk as a downloaded file (Windows and Android).
- Community (P2P) screen sharing: the 2.5 Mbps sender bitrate cap and `maintain-resolution` hint are applied after the connection is negotiated (offer/answer), not only for already negotiated transceivers — the cap now also works for participants who join later.
- Version 0.4.8 is set in package.json, package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock, src-tauri/tauri.conf.json, README, docs and docs/index.html.


## [0.4.7] - 2026-12-27

### Русский
- Звонки и демонстрация: в маленьком окне звонка снова виден предпросмотр своего экрана и камеры. Поток привязывается к миниатюре после её появления, поэтому демонстрация экрана (Windows) и включение камеры больше не оставляют миниатюру пустой.
- Удалённое управление: подсказка о том, что доступ можно остановить кнопкой «Остановить» или клавишей Delete, снова видна целиком. Выданные разрешения перенесены на отдельную строку с переносом и больше не перекрывают заголовок, подсказку и кнопки, включая компактное окно.
- Настройки аудио и видео: «Уровень микрофона» теперь работает сразу при открытии настроек и использует отдельный аудиопоток, поэтому не зависит от доступности камеры. Проверка камеры показывает живой предпросмотр: удалено CSS-правило, скрывавшее видео без атрибута src.
- Сообщества: переключение на другую вкладку слева больше не закрывает комнату. Чат, голосовой канал и соединение сохраняются, при возврате открывается то же сообщество, а сообщения, пришедшие в фоне, уже находятся в чате. Кнопка «К переписке» по-прежнему покидает комнату.
- Проверка: typecheck, production-сборки, 52 Rust lib-теста клиента на платформу, 164 Chromium UI-проверки на Windows и 160 на Android.

### English
- Calls and screen sharing: the local preview is visible again in the small call tile for both screen sharing and camera. The stream is attached after the tile mounts, so a Windows screen share or enabling the camera no longer leaves the tile blank.
- Remote assistance: the hint explaining that access can be stopped with the Stop button or the Delete key is fully visible again. Granted permissions now occupy a separate wrapping row and no longer overlap the title, hint or action buttons, including in a compact window.
- Audio and video settings: the microphone level meter now works as soon as settings open and uses its own audio-only stream, so it no longer depends on camera availability. The camera test shows a live preview after removing the CSS rule that hid a video element without a src attribute.
- Communities: switching to another rail tab no longer closes the room. Chat, voice and the connection stay alive, returning opens the same community, and messages received in the background are already in the chat. The explicit Back to chat button still leaves the room.
- Verification: typecheck, production builds, 52 client Rust lib tests per platform, 164 Chromium UI checks on Windows and 160 on Android.

## [0.4.6] - 2026-12-27

### Русский
- Звонки: исправлена гонка статуса после принятия вызова. Если WebRTC успевал перейти в `connected` до завершения отправки `answer`, запоздавший `setStatus('connecting')` перезаписывал состояние, и экран навсегда оставался в «Соединяем…» при работающем звуке. Теперь уже установленное соединение не перезаписывается устаревшим статусом. Исправление внесено в Windows- и Android-клиент.
- UI-тесты звонка: Chromium запускается с прямыми локальными ICE-кандидатами без mDNS, диагностика безопасно обрабатывает отсутствие `RTCPeerConnection`, а Windows-сценарий теперь собирает состояние соединений. Это устранило редкие ложные таймауты CI.
- Релиз включает исправления 0.4.5: восстановление входа Android после переустановки (замена нечитаемого ключа локального кэша и сессии, отключение Android Auto Backup) и снятие устаревшей кнопки разворачивания после остановки удалённой демонстрации или камеры.
- Проверка: 154 Chromium UI-проверки на Windows, 156 на Android, 52 Rust lib-теста клиента на платформу, typecheck, production-сборки и проверка подписи APK; versionCode 4006.

### English
- Calls: fixed a status race after accepting a call. If WebRTC reached `connected` before the `answer` signal finished sending, the delayed `setStatus('connecting')` overwrote the state and left the screen on “Connecting…” forever even though audio worked. An already connected session is no longer overwritten by a stale status. Fixed in both the Windows and Android clients.
- Call UI tests: Chromium now uses direct local ICE candidates without mDNS, diagnostics handle a missing `RTCPeerConnection` safely, and the Windows scenario records connection state. This removes rare false CI timeouts.
- This release includes the 0.4.5 fixes: Android sign-in recovery after reinstall (replace an unreadable local-cache key and session, disable Android Auto Backup) and removal of the stale expand-video button after a remote screen share or camera stops.
- Verification: 154 Chromium UI checks on Windows, 156 on Android, 52 client Rust lib tests per platform, typecheck, production builds and APK signature verification; versionCode 4006.

---

## [0.4.5] - 2026-12-27
## [0.4.5] - 2026-12-27

### Русский
- Исправлен вход на Android после переустановки. Android Auto Backup мог восстановить зашифрованную запись, ключ от которой хранился только в Android Keystore и не восстанавливался. Клиент завершался с ошибкой «Не удалось прочитать ключ локального кэша: Secret data is malformed: DecryptionFailure». Теперь нечитаемый ключ локального кэша автоматически заменяется новым, нечитаемая сессия удаляется, и приложение открывает экран входа. Временные ошибки доступа к хранилищу по-прежнему не приводят к ротации ключа.
- В Android отключён Auto Backup для данных приложения и добавлены правила `data_extraction_rules.xml`, исключающие файлы, базы данных и shared preferences из облачного резервного копирования и переноса на новое устройство. Это предотвращает повторение ошибки.
- Звонки и демонстрация: исправлена остановка удалённой демонстрации и камеры. Явный сигнал остановки теперь приоритетнее состояния WebRTC-трека, поэтому устаревшая кнопка разворачивания видео больше не остаётся на экране. Новый видеопоток снова включает кнопку. При таймауте соединения выводится подробная диагностика WebRTC и сигнализации.
- Проверка: Windows — 154 Chromium UI-проверки, Android — 156 Chromium UI-проверок, по 52 Rust lib-теста клиента на платформу, typecheck, production-сборки и проверка подписи APK; versionCode 4005.

### English
- Fixed Android sign-in after reinstall. Android Auto Backup could restore an encrypted entry whose key existed only in Android Keystore and was not restored. The app stopped with “Не удалось прочитать ключ локального кэша: Secret data is malformed: DecryptionFailure”. An unreadable local-cache key is now replaced automatically, an unreadable session is removed, and the app shows the sign-in screen. Transient storage access errors still never rotate the key.
- Android Auto Backup is disabled for app data, and `data_extraction_rules.xml` excludes files, databases and shared preferences from cloud backup and device transfer. This prevents the failure from recurring.
- Calls and screen sharing: fixed stopping a remote screen share and camera. An explicit stop signal now takes priority over the WebRTC track state, so a stale expand-video control no longer remains on screen. A new video stream restores the control. Connection timeouts now include detailed WebRTC and signalling diagnostics.
- Verification: 154 Chromium UI checks on Windows, 156 on Android, 52 client Rust lib tests per platform, typecheck, production builds and APK signature verification; versionCode 4005.

---

## [0.4.4] - 2026-12-27
## [0.4.4] - 2026-12-27

### Русский
- Звонки и демонстрация: исправлена привязка WebRTC-отправителей после входящего offer, повышены разрешение и битрейт демонстрации, добавлен пинг, убраны реакции и стикеры звонка. Кнопка запроса удалённого доступа появляется только при активной демонстрации; `Delete` завершает удалённый сеанс, пока окно OpenCord активно.
- Android-звонок: кнопки демонстрации экрана и удалённого доступа скрыты. Android по-прежнему может смотреть демонстрацию с Windows-компьютера. Удалённое управление самим Android-устройством не поддерживается.
- Расшифровка: локальное хранилище ключей и расшифрованных сообщений атомарно сохраняется перед обновлением клиента; повреждённая основная копия не перезаписывается и восстанавливается из резервной.
- Push-уведомления Android: регистрация FCM-токена привязана к аккаунту и повторяется после выхода/входа и смены токена, разрешение запрашивается после авторизации, канал уведомлений создаётся заранее. Сервер пишет предупреждение в журнал, если `GOOGLE_APPLICATION_CREDENTIALS` не задан.
- Android-интерфейс: адаптивный значок уменьшен до безопасной зоны лаунчера, логотип в боковом меню стал круглым, дублирующие иконки статуса убраны. Смещение visual viewport и корневого workspace сбрасывается до отрисовки после входа и смены экрана/представления, поэтому шапка первого чата и «Сообщества» остаётся на месте. На Windows также остаётся ровно одна статусная иконка в каждом контексте.
- Проверка: 152 Chromium UI-проверки в Windows-репозитории, 154 в Android-репозитории, по 50 Rust lib-тестов клиента, typecheck, production-сборки и компиляция Android Kotlin.

### English
- Calls and screen sharing: fixed WebRTC sender rebinding after an incoming offer, raised capture resolution and bitrate, added live ping and removed call reactions and stickers. The remote-access request appears only while a screen share is active; `Delete` ends a remote session while the OpenCord window is focused.
- Android calls: screen-share and remote-access buttons are hidden. Android can still view a share from a Windows computer. Remote control of an Android device remains unsupported.
- Decryption: the local key/plaintext vault is flushed atomically before an update; a damaged primary file is preserved and recovered from backup instead of being overwritten.
- Android push: FCM registration is tied to the account, repeats after sign-out/sign-in and token rotation, asks for notification permission after authentication and creates the Android notification channel early. The server logs a warning when `GOOGLE_APPLICATION_CREDENTIALS` is missing.
- Android UI: the adaptive launcher icon fits the safe zone, the drawer logo is circular, and duplicate status icons are removed. The visual viewport and root workspace scroll are reset before paint after sign-in and screen/view changes, keeping the first chat and Community header anchored. Windows also keeps exactly one status icon in each context.
- Verification: 152 Chromium UI checks in the Windows repository, 154 in the Android repository, 50 client Rust lib tests per repository, typecheck, production builds and Android Kotlin compilation.

---

## [0.4.3] - 2026-12-27

### Русский
- Звонки: видеозвонок и демонстрация экрана получили единую тёмную панель управления. Добавлены отдельный просмотр демонстрации во весь экран, настройки звука и качества, доступное состояние при недоступном захвате экрана и адаптивный док на Android.
- Удалённая помощь: запрос, выданные разрешения и состояние сеанса собраны в одну встроенную панель. Диалог согласия показывает четыре разрешения с понятными описаниями; доступ по умолчанию не выдаётся, действует только в рамках звонка и сразу отзывается кнопкой «Остановить». Ввод мыши и клавиатуры пересчитывается по реальному прямоугольнику видео и не смещается из-за полей кадра.
- Android: панель звонка, согласие, настройки и полноэкранная демонстрация адаптированы под 390 px. Палитра стикеров больше не перекрывает кнопки удалённой помощи. Android-клиент может просматривать экран и управлять Windows-компьютером; удалённое управление самим Android-устройством пока не поддерживается.
- Интерфейс: на ПК остаётся одна кнопка открытия профиля; иконка приложения Windows и Android пересобрана из единого фирменного логотипа OpenCord.
- Проверка: Chromium UI — 141 проверка в Windows-репозитории и 143 в Android-репозитории, включая 13 и 15 проверок полного пути звонка, демонстрации, согласия и удалённого ввода; typecheck и production-сборка обоих клиентов.

### English
- Calls: video calls and screen sharing now use one dark control surface. Added an expanded share viewer, media and quality settings, a clear unavailable state, and an adaptive Android dock.
- Remote assistance: request, granted permissions and session state are grouped in one in-call strip. The consent dialog explains all four permissions; access starts with nothing granted, lasts only for the call and is revoked immediately by Stop. Mouse and keyboard input is mapped to the real video content rectangle, removing offsets caused by letterboxing.
- Android: the call panel, consent, settings and expanded viewer fit a 390 px viewport. The sticker palette no longer covers remote-assistance controls. Android can view a screen and control a Windows computer; remote input into the Android device itself is not supported yet.
- Interface: desktop exposes a single profile entry; Windows and Android application icons are generated from the same OpenCord brand mark.
- Verification: 141 Chromium UI checks in the Windows repository and 143 in the Android repository, including 13 and 15 full call/share/consent/input checks respectively; typecheck and production builds for both clients.

---

## [0.4.2] - 2026-12-27

### Русский
- Расшифровка сообщений: расшифрованный текст каждого сообщения сохраняется в локальном шифрованном хранилище (decrypted-messages.json) и переиспользуется при повторных запросах. Раньше список чатов, повторное открытие переписки и переключение между чатами пытались расшифровать одно и то же сообщение одноразовым ключом Double Ratchet заново и показывали «Не удалось расшифровать сообщение». Расшифровка сериализуется, чтобы параллельные команды (история, список чатов, событие WebSocket) не тратили один ключ дважды; хранилище очищается при выходе и очистке локального кэша.
- Заглушка в истории: обновление истории больше не перетирает уже показанный текст заглушкой (клиент не узнавал вариант эмодзи 🔒 у Rust-заглушки). Превью ответов также берутся из сохранённых расшифрованных текстов.
- Аватарки: список чатов, список друзей, входящие и исходящие заявки, заблокированные и результаты поиска «Найти друзей» показывают аватарки пользователей (кешируются на сеанс). Раньше аватарка была только у открытого чата и пропадала при закрытии.
- Тесты: 125 UI-проверок в Chromium на каждой платформе (включая 26 проверок списка чатов и аватарок и 34 проверки P2P-сообщества), 47 lib-тестов Rust-клиента (5 новых — хранилище расшифрованных текстов), tsc обоих репозиториев.

### English
- Message decryption: the decrypted text of every message is now kept in an encrypted local vault (decrypted-messages.json) and reused by later requests. The inbox list, reopening a chat and switching between chats used to decrypt the same message again with a single-use Double Ratchet key and showed the decrypt placeholder. Decryption is serialized so concurrent commands (history, inbox list, websocket event) cannot spend one key twice; the vault is cleared on sign-out and local cache clear.
- History refresh no longer overwrites an already shown message text with the placeholder (the client did not recognise the Rust placeholder emoji variant). Reply previews are also restored from the stored plaintext.
- Avatars: the chat list, friends list, incoming/outgoing requests, blocked users and friends search results now show user avatars (cached per session). Before, only the open chat had an avatar and it disappeared when the chat was closed.
- Tests: 125 Chromium UI checks per platform (including 26 chat list and avatar checks and 34 P2P community checks), 47 Rust client lib tests (5 new for the plaintext vault), tsc for both repositories.

---

## [0.4.1] - 2026-12-27

### Русский
- Личные чаты: левая панель показывает все переписки аккаунта (имя, @username, время и превью последнего сообщения), а не только открытую. Открытие другого чата больше не заменяет список; поиск фильтрует по всем перепискам, счётчик следует их числу.
- Сервер: новый GET /messages/conversations — все личные переписки пользователя с собеседником и последним сообщением (контент остаётся шифротекстом, клиент расшифровывает только превью).
- Экран входа: убран выбор адреса сервера (ServerPicker) с формы входа.
- «Сообщество» (P2P) — новый интерфейс в тёмной теме с оранжевыми акцентами по макету: шапка с иконкой и подзаголовком, карточка голосового канала (плитки участников, таймер, кнопки «Микрофон», «Показать экран», «Отключиться»), чат с уведомлением о шифровании и аватарами. Правая колонка — вкладки «Участники / Подключение / Роли», которые заменяют друг друга. Участники: карточки с аватаром, @username и цветным бейджем роли, действия по нажатию на участника (роли, заглушить, исключить). «Подключение» — шаги 1–2–3 с оранжевыми номерами и зелёный блок статуса. «Роли» — карточки прав и форма создания роли.
- Друзья: статус «В сети» больше не залипает. Сервер отдаёт фактический статус пользователя (users.status), а событие presence-updated сразу обновляет список друзей, счётчик вкладки «В сети» и статусы в левой панели чатов.
- Тесты: 120 UI-проверок в Chromium (включая 34 проверки P2P-сообщества и 21 новую проверку списка чатов и живого статуса друзей), 31 lib + 2 bin тестов сервера, cargo check обоих клиентов, tsc обоих репозиториев.

### English
- Direct chats: the left panel lists every conversation of the account (name, @username, time and last-message preview) instead of only the open one. Opening another chat no longer replaces the list; search filters across all conversations and the counter follows the list size.
- Server: new GET /messages/conversations returns every direct conversation of the caller with the peer and the latest message (content stays encrypted; the client decrypts only the preview).
- Login screen: the server address picker (ServerPicker) was removed from the sign-in form.
- «Сообщество» (P2P) — new dark interface with orange accents: header with icon and subtitle, voice channel card (participant tiles, timer, Microphone / Share screen / Leave buttons), chat with the encryption notice and avatars. The right column holds the Members / Connection / Roles tabs that replace each other. Members: cards with avatar, @username and a coloured role badge, moderation actions on click (roles, mute, kick). Connection: numbered 1–2–3 steps with a green status box. Roles: permission cards and the role creation form.
- Friends: the «В сети» status no longer sticks. The server returns the real user status (users.status), and the presence-updated event immediately updates the friends list, the online tab counter and the inbox statuses.
- Tests: 120 Chromium UI checks (including 34 P2P community checks and 21 new chat-list and live-presence checks), 31 lib + 2 bin server tests, cargo check for both clients, tsc for both repositories.

---

## [0.4.0] - 2026-12-27

### Русский
- Друзья: заявка отправляется с каноническим полем user_id, поэтому она проходит и на обновлённом сервере, и на прежних сборках бэкенда (старый сервер отвечал 422 на userId). Сервер по-прежнему принимает оба варианта.
- Локальный кэш: ключ (Windows Credential Manager / Android keyring) при ошибке чтения или повреждении пересоздаётся, нечитаемые файлы кэша удаляются. Ошибка «Не удалось прочитать ключ локального кэша» после переустановки больше не блокирует вход; если защищённое хранилище недоступно, кэш работает на временном ключе до конца сеанса.
- Личные чаты: история больше не запрашивается без id переписки, поэтому сырой шифротекст не попадает в интерфейс — при невозможности расшифровки показывается заглушка «Не удалось расшифровать сообщение». Новый аккаунт больше не получает автоматический чат с первым пользователем сервера (akimxree): GET /messages/direct без адресата не создаёт диалог.
- P2P-сообщества внутри аккаунта: новый раздел «Сообщества» в боковой панели, имя и @username берутся из профиля. Голосовой канал (микрофон через WebRTC), демонстрация экрана, чат и файлы до 2 МБ идут напрямую между устройствами (mesh-соединения, SDP/ICE в подписанных и зашифрованных конвертах комнаты). Панель участников, роли с правами (управление ролями, исключение, заглушка, чат, голос, демонстрация экрана), создание и назначение ролей, делегированная модерация через владельца, исключение участника. Вход в P2P-комнату с экрана входа удалён.
- Сервер: публичный бэкенд обновлён до актуального кода (гильдии, self-host, исправления друзей и личных чатов).
- Тесты: 94 UI-проверки в Chromium (включая 29 проверок P2P-сообщества: голос, экран, роли, заглушка, исключение), 31 lib + 2 bin тестов сервера, cargo check Windows-клиента, tsc обоих клиентов.

### English
- Friends: the request body now uses the canonical user_id field, so it works both with the updated server and with older backend builds (the old server answered 422 for userId). The server still accepts both spellings.
- Local cache: a missing, unreadable or damaged cache key (Windows Credential Manager / Android keyring) is regenerated and unreadable cache files are discarded. The «Не удалось прочитать ключ локального кэша» error after reinstall no longer blocks sign-in; when the secure store is unavailable an in-memory key is used for the session.
- Direct chats: history is no longer requested without a conversation id, so raw ciphertext never reaches the UI; a placeholder is shown instead. New accounts no longer get an automatic chat with the first user of the server (akimxree): GET /messages/direct without a target does not create a dialog.
- P2P communities inside the account: a new «Сообщества» section in the side rail, name and @username come from the profile. Voice channel (WebRTC microphone), screen sharing, chat and files up to 2 MB go directly between devices (mesh connections, SDP/ICE inside signed and encrypted room envelopes). Participants panel, roles with permissions (manage roles, kick, mute, chat, voice, screen share), role creation and assignment, delegated moderation through the owner, member removal. The login-screen P2P entry was removed.
- Server: the public backend is updated to the current code (guilds, self-host, friends and direct-chat fixes).
- Tests: 94 Chromium UI checks (including 29 P2P community checks: voice, screen, roles, mute, kick), 31 lib + 2 bin server tests, cargo check for the Windows client, tsc for both clients.

---
## [0.3.0] - 2026-12-27

### Русский
- Гильдии («серверы как код»): таблицы гильдий, ролей, участников, категорий, каналов, overwrites, приглашений, ревизий конфигурации и аудита (миграция 20270106000000_guilds_and_selfhost). Стабильные ключи, удалённый из YAML канал архивируется, история не удаляется.
- YAML-конфигурация guild.yaml / roles.yaml / channels.yaml / members.yaml: строгая схема (version: 1), без неизвестных полей, якорей, алиасов, тегов и includes; лимиты размеров и количества; неявная роль @everyone; голосовые каналы разбираются, но выключены (available: false).
- Права: 13-битная маска, union ролей → overwrites (@everyone, затем роли), deny побеждает, владелец обходит проверки, иерархия ролей при назначении; проверки только на сервере, GET /guilds/{id}/channels фильтрует каналы по view_channel.
- Git-синхронизация: https/ssh/git@/file, изолированное зеркало storage/git/<guild_id>, без хуков и подмодулей, single-flight (409 при параллельном синке), валидация до применения, одна транзакция, last-good при ошибке + sync_error/sync_status, ревизии-снимки, идемпотентность по SHA коммита, очистка секретов из ошибок git.
- Вебхук POST /guilds/{id}/webhook: HMAC-SHA256 X-Hub-Signature-256, обязательный X-GitHub-Delivery с защитой от повторов, проверка ветки refs/heads/<branch>.
- Откат: Git — источник истины; сервер возвращает YAML-патч выбранной ревизии и ставит pending_merge (без молчаливого расхождения), событие в аудите. Форк копирует только конфигурацию (роли, категории, каналы, overwrites).
- E2EE-ворота: сообщения гильдий выключены (GUILD_MESSAGES_ENABLED=false, /guilds/{id}/messages отвечает guild_messages_disabled), открытый текст в гильдиях на сервер не отправляется.
- Self-host одной командой: docker compose up -d --wait (secrets-init → db → backend → caddy, опциональный профиль turn). Секреты генерируются в ./data/selfhost (0600) и передаются через *_FILE; localhost по HTTP :8080 или домен с авто-HTTPS Caddy; режимы регистрации open|invite|closed; bootstrap-токен первого администратора без пароля по умолчанию; приглашения регистрации для админа; /server/info; opencord-admin без лимита в два аккаунта; /health/ready. Документация: docs/SELF_HOST.md.
- Клиент: выбор «Адрес сервера» на экране входа (server_config_get / server_probe / server_config_set), проверка /health/ready, HTTPS обязателен вне localhost, смена сервера завершает сеанс и очищает локальный кэш, показ текущего адреса (Windows).
- P2P-комнаты 2–10 участников без backend: приглашение, подписанное Ed25519-ключом (устройства в Windows, WebCrypto в Android/браузере), ручной обмен подписанными offer/answer-кодами, WebRTC DataChannel, звезда с ретрансляцией хозяином, AES-GCM-конверты с подписью отправителя, подписанный ростер, текст и файлы до 2 МБ, локальная зашифрованная история. Голос/видео в P2P не входят. Вход с экрана входа: «P2P-комната без сервера».
- Тесты: 31 lib + 2 bin тестов сервера (включая git-синк с локальным bare-репозиторием), UI-тест P2P в Chromium (13 проверок), прежние UI-наборы (65 проверок).

### English
- Guilds (servers as code): guild, role, member, category, channel, overwrite, invite, config revision and audit tables (migration 20270106000000_guilds_and_selfhost). Stable keys, removed channels are archived, history is never deleted.
- Strict YAML schema (guild.yaml / roles.yaml / channels.yaml / members.yaml, version: 1): unknown fields, anchors/aliases, tags and includes rejected; size/count limits; implicit @everyone role; voice channels parse but are unavailable.
- Permissions: 13-bit mask, role union → overwrites (@everyone then roles), deny wins, owner bypass, role hierarchy for assignment; enforced server-side; GET /guilds/{id}/channels filters by view_channel.
- Git sync: https/ssh/git@/file, isolated mirror storage/git/<guild_id>, no hooks or submodules, single-flight (409 on concurrent sync), validate-before-apply in one transaction, last-good on error with sync_error, per-revision snapshots, idempotent by commit SHA, credential scrubbing in git errors.
- Webhook: HMAC-SHA256 X-Hub-Signature-256, mandatory X-GitHub-Delivery replay protection, branch ref check.
- Rollback: Git stays the source of truth; the server returns the revision YAML patch and sets pending_merge; audited. Fork copies config only.
- E2EE gate: guild messaging is disabled (GUILD_MESSAGES_ENABLED=false); plaintext guild messages are never sent to the server.
- One-command self-host: docker compose up -d --wait (secrets-init → db → backend → caddy, optional turn profile), generated 0600 secrets passed via *_FILE, localhost HTTP :8080 or domain with automatic Caddy HTTPS, registration modes open|invite|closed, one-time bootstrap admin token, admin registration invites, /server/info, unlimited opencord-admin accounts, /health/ready. See docs/SELF_HOST.md.
- Client: Server address picker on the login screen (server_config_get / server_probe / server_config_set), /health/ready probe, HTTPS required outside localhost, changing server ends the session and clears the local cache (Windows backend).
- P2P rooms for 2–10 participants without the backend: Ed25519-signed invite (device key on Windows, WebCrypto on Android/browser), manual signed offer/answer exchange, WebRTC DataChannel, host-relayed star, AES-GCM envelopes signed by the sender, signed roster, text and files up to 2 MB, encrypted local history. No P2P voice/video.
- Tests: 31 lib + 2 bin server tests (including git sync against a local bare repository), Chromium P2P UI test (13 checks), existing UI suites (65 checks).

## [0.2.1] - 2026-12-27

### Русский
- E2EE: Windows-клиент читает OCMDE1 и OCMDE2 (мульти-конверты), исправлен reply-preview из кэша; сырой шифротекст никогда не попадает в UI, кэш и outbox — вместо него локализованная заглушка.
- Кэш: миграция локального кэша v2 — старые зашифрованные записи заменяются заглушкой, outbox сохраняется и восстанавливается по client_id.
- История нового устройства: linked-device history transfer (одноразовый 8-значный код, X25519 + HKDF + ChaCha20-Poly1305, подпись Ed25519, сервер хранит только шифротекст до 10 минут).
- Обновления: GitHub Releases — канонический канал, подписанный manifest.json, SHA-256, Ed25519; публичный ключ и URL зашиты по умолчанию (env — только override). Android больше не скачивает .exe и открывает страницу релиза.
- Друзья и личные сообщения: исправлен 422 в POST /friends/request (userId/user_id), direct-чаты создаются только между accepted-друзьями, добавлена кнопка «Написать» и пустое состояние без друзей.
- Оптимизация: DTO сообщений содержат reactions/receipts, batch-эндпоинты POST /messages/delivered и /messages/read, клиент больше не делает N+1 запросов на сообщение; общий HTTP-клиент, кэши токена/session/cache-key/roster, одна загрузка history-cache и сессий на батч.
- Android viewport: заголовок не двигается при клавиатуре, чат следует за видимой областью, старую историю не прокручивает принудительно, добавлена кнопка «К последним сообщениям».
- UI: роли DEV/FND по username (клиентский маппинг), аватары в рейле/футере, ограничение высоты reply-preview, уменьшен UI-логотип.
- Визуальный аудит 0.2.1: роли DEV/FND и бейдж устройства снова помещаются в шапке профиля и в футере, не ломая строку имени (V-01).
- Звонки: аватар собеседника в плитке вызова и во входящих сообщениях чата звонка (V-02); чат звонка открывается внизу и не прокручивается вниз, пока вы читаете историю (V-03); убрана дублирующая плашка P2P на этапе подключения (V-09), исправлена кодировка текста в Windows-клиенте.
- Уведомления: открытый активный диалог не показывает баннер, не проигрывает звук и не дублирует пуш (V-04, V-08). Сервер получает heartbeat активного диалога (POST /presence/activity), FCM отправляет пуши только на Android-устройства с включённым переключателем, подавляет их в foreground (data suppress) и не шлёт их при активном диалоге; прочтение с другого устройства снимает локальное уведомление. Переключатель уведомлений на тач-экранах получил корректные размеры 56x32 (V-05).
- Сообщения: тулбар входящего короткого сообщения больше не выходит за левый край (V-06).
- Устройства: сервер и оба клиента хранят платформу устройства (Android/Windows), Android-устройство больше не определяется как Windows; в настройках аудио и видео показывается тип устройства (V-07).
- Сервер: миграция 20270105000000_device_platform_and_push_prefs (devices.platform, push_tokens.notify_messages), POST /push/preferences, поле notify в событиях сообщений.

### English
- E2EE: the Windows client reads OCMDE1 and OCMDE2 multi-envelopes; fixed cached reply previews; raw ciphertext never reaches UI/cache/outbox.
- Local cache v2 migration replaces legacy ciphertext with a placeholder while keeping and recovering outbox entries.
- New-device history via linked-device transfer (one-time 8-digit code, X25519 + HKDF + ChaCha20-Poly1305, Ed25519 signature, server stores ciphertext only for up to 10 minutes).
- Updates: GitHub Releases is the canonical channel with a signed manifest.json, SHA-256 and Ed25519; defaults are compiled in (env is override only). Android never downloads a Windows .exe and opens the release page instead.
- Friends and DMs: fixed 422 on POST /friends/request, direct chats are created only between accepted friends, added a Message action and a no-friends empty state.
- Performance: message DTOs embed reactions/receipts, batch POST /messages/delivered and /messages/read endpoints, no per-message N+1 requests; shared HTTP client, cached session token/session file/cache key/roster, one history-cache and one sessions load per batch.
- Android viewport: header stays fixed when the keyboard opens, chat follows the visible area, older history is not force-scrolled, added a jump-to-latest button.
- UI: client-side DEV/FND role badges, own avatars in rail/footer, reply-preview line clamp, smaller UI logo.
- Visual audit 0.2.1: DEV/FND roles and the device badge fit the profile header and footer again without breaking the name row (V-01).
- Calls: the peer avatar is shown in the call tile and in incoming call-chat messages (V-02); call chat opens at the bottom and no longer jumps while you read history (V-03); removed the duplicated P2P chip while connecting (V-09) and fixed mojibake in the Windows client.
- Notifications: the focused active dialog shows no banner, sound or duplicate push (V-04, V-08). The server tracks the active dialog via presence/activity heartbeat, FCM targets only Android tokens with notifications enabled, suppresses foreground pushes (data suppress) and skips them while a dialog is active; reading on another device clears the local notification. The touch-screen notification switch is now 56x32 (V-05).
- Messages: the hover toolbar of an incoming short message no longer overflows the left edge (V-06).
- Devices: server and both clients store the device platform (Android/Windows); an Android device is no longer reported as Windows; audio/video settings show the device type (V-07).
- Server: migration 20270105000000_device_platform_and_push_prefs (devices.platform, push_tokens.notify_messages), POST /push/preferences, notify field on message events.


## [0.2.0] - 2026-12-25

### English
- First public release of this platform repository.
- Published the 0.2.0 release build. See GitHub Releases for installation assets.

### Русский
- Первый публичный релиз репозитория платформы.
- Опубликована сборка версии 0.2.0. Установочные файлы находятся в GitHub Releases.
