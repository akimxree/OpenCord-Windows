# OpenCord for Windows 0.6.0 — Midnight

2027-01-01

### Русский
- **Midnight:** холодная графитовая и серебристо-синяя палитра, обновлённый знак, единый интерфейс входа, переписки, контактов, сообществ, профилей, вложений, звонков и настроек. Сайты и документация обновлены в том же стиле.
- Новые отправленные и полученные сообщения в личной переписке и чате звонка появляются за 150 мс, без повторной анимации загруженной истории. Видимые разделы и диалоги плавно открываются за 220 мс после первого кадра; звонки открываются без смещения панели управления. Поддерживается системная настройка уменьшенного движения.
- Профиль собеседника открывается нажатием на его аватар или имя, в том числе с клавиатуры и через аватар сообщения. Отдельная дублирующая кнопка информации в шапке удалена; кнопка деталей переписки сохранена.
- Начальный размер окна Windows увеличен до 1440 × 900 логических пикселей с учётом рабочей области экрана и DPI. Исправлены контуры аватаров в шапке и карточке аккаунта, длинные имена, отступы и смещение иконок навигации и звонка.
- Режим «Невидимый» скрывает время последнего посещения независимо от сохранённой настройки конфиденциальности. Сервер и клиенты не восстанавливают устаревшие отметки; при выходе из режима прежняя настройка сохраняется. «Не беспокоить» остаётся отдельным видимым статусом.
- Сервер: обновлён провайдер подписи OAuth JWT для Firebase Cloud Messaging (FCM); отправка push теперь корректно учитывает канонический статус «Не беспокоить». Фактическая доставка FCM зависит от конфигурации сервера и устройства.
- Проверки и ограничения описаны в [валидации 0.6.0](VALIDATION_0.6.0.md). Пользовательские данные не использовались в автоматических UI-фикстурах.

### English
- **Midnight:** a cold graphite and silver-blue palette, refreshed brand mark and consistent sign-in, chat, contacts, communities, profiles, attachments, calls and settings. Repository websites and documentation use the same visual identity.
- Newly sent and received direct and in-call chat messages animate in 150 ms, without replaying loaded history. Visible sections and dialogs enter in 220 ms after the first paint; calls open while the dock stays anchored. Honors the system reduced-motion preference.
- Open a contact's profile by choosing their avatar or name, including with the keyboard and from message avatars. The duplicate header information icon is gone; the separate chat-details control remains.
- Windows starts at a preferred 1440 × 900 logical-pixel size, fitted to the monitor work area and DPI. Header/account avatar rings, long names, spacing and stationary navigation/call icons have been corrected.
- Invisible redacts last-seen independently of the saved privacy preference. Server and clients prevent stale metadata from restoring it; leaving Invisible preserves the prior preference. Do not disturb remains a separate visible state.
- Backend: update the OAuth JWT signing provider for Firebase Cloud Messaging (FCM); push suppression now uses the canonical Do not disturb status. Actual FCM delivery depends on backend and device configuration.
- See [0.6.0 validation](VALIDATION_0.6.0.md) for verified checks and limitations. Automated UI fixtures contain no real user data.

**Downloads / Загрузка:** [Official GitHub Releases](https://github.com/akimxree/OpenCord-Windows/releases/latest) · [Android](https://github.com/akimxree/OpenCord-Android/releases/latest) · [Installation / Установка](INSTALL.md). Windows installers are not Authenticode-signed; check SHA-256 from the official release. The updater separately verifies its Ed25519-signed manifest. Сравните SHA-256 с официальным релизом; подпись манифеста обновления и Authenticode — разные механизмы.
