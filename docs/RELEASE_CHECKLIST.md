# OpenCord release checklist — 0.4.2 (расшифровка сообщений, аватарки в списке чатов и друзьях)

Дата: 2026-12-27. Версия 0.4.2 (поднята с 0.4.1; v0.4.1 — предыдущий релиз на GitHub, установленные клиенты 0.4.1 получат обновление по manifest.json).
Канонический канал обновлений — GitHub Releases соответствующего репозитория:
- Windows: https://github.com/akimxree/OpenCord-Windows/releases/tag/v0.4.2 — manifest.json, OpenCord_0.4.2_x64-setup.exe, OpenCord_0.4.2_x64_en-US.msi, SHA256SUMS.
- Android: https://github.com/akimxree/OpenCord-Android/releases/tag/v0.4.2 — manifest.json, app-universal-release.apk, SHA256SUMS.

Серверный код в 0.4.2 не менялся: бэкенд на VPS остаётся 0.4.1 (GET /messages/conversations и users.status из 0.4.1), server/Cargo.toml не поднимался.

## Что исправлено

1. **Повторяющаяся заглушка «Не удалось расшифровать сообщение».** Ключ Double Ratchet одноразовый: повторная расшифровка того же шифротекста всегда падает. Расшифрованные тексты хранились только в одном history-cache.json (последняя открытая переписка). С 0.4.1 список чатов расшифровывал последнее сообщение каждой переписки, а при переключении чатов history-cache перезаписывался — поэтому то же сообщение расшифровывалось повторно и показывалось заглушкой.
   Исправление (src-tauri/src/lib.rs, оба репозитория): постоянное локальное хранилище расшифрованных текстов decrypted-messages.json (шифруется тем же ключом локального кэша; до 4000 записей; ключ — id сообщения, хранятся conversationId, content, editedAt). Успешная расшифровка и попадание в history-cache сохраняют текст в этом хранилище; cached_message_text проверяет его до обращения к ratchet, cached_reply_text — тоже. Расшифровка сериализуется (tokio Mutex), чтобы параллельные команды (messages_history, conversations_list, событие WebSocket) не тратили один ключ дважды. Хранилище очищается при входе/выходе/очистке локального кэша.
2. **Обновление истории перетирало показанный текст.** App.tsx сравнивал заглушку с эмодзи 🔐, а Rust отдаёт 🔒 — preservePlaintext не срабатывал. Теперь оба варианта распознаются через isUndecryptablePlaceholder (в Android-репозитории было только 🔒 — унифицировано).
3. **Аватарки.** Раньше аватар загружался только для открытого собеседника (peerAvatarUrl), а список чатов и FriendsView рисовали инициалы.
   Исправление (src/App.tsx, src/components/views/FriendsView.tsx, оба репозитория): кеш аватаров по id пользователя (avatars / avatarsRef, запрос profile_avatar_get один раз на id за сеанс); эффект собирает id из списка переписок, текущего собеседника, друзей, входящих/исходящих/заблокированных и результатов поиска, поэтому аватарка появляется сразу у всех строк и не пропадает при закрытии или смене чата. FriendsView получил проп avatarFor и передаёт src в Avatar для друзей, заявок и результатов поиска.

## Шаги выпуска

1. Версия 0.4.2 проставлена: package.json, package-lock.json, src-tauri/tauri.conf.json, src-tauri/Cargo.toml и src-tauri/Cargo.lock (opencord), Android также корневые Cargo.toml/Cargo.lock; README (Current version), CHANGELOG.md, docs/RELEASE_CHECKLIST.md в обоих репозиториях. server/ не менялся (0.4.1).
2. Проверки: npx tsc --noEmit — чисто в обоих клиентах; cargo check --locked обоих клиентов (target-dir на ASCII-пути) — ok; cargo test --locked --lib (Windows-клиент) — 47 тестов (5 новых plaintext_vault_tests: повторный запрос из хранилища, новая редакция сообщения не использует старый текст, заглушки/шифротекст не сохраняются, поиск превью ответа, лимит и вытеснение); те же 5 тестов в Android-репозитории — ok.
   UI: npm run test:ui — 125 проверок в Chromium на каждой платформе (ui-sheets 20, ui-v3 19, ui-v4 14, ui-v5 4, ui-v6 8, ui-p2p 34, ui-chats 26). В ui-chats добавлены 5 проверок: аватар у всех карточек переписок, сохранение аватарок неактивных чатов после переключения, реальные data:image src (уникальные), аватарки в списке друзей, аватарка в результате поиска «Найти друзей».
3. Windows: npm run tauri build → OpenCord_0.4.2_x64-setup.exe (4 112 704 Б), OpenCord_0.4.2_x64_en-US.msi (5 283 840 Б); FileVersion opencord.exe 0.4.2; Get-AuthenticodeSignature = NotSigned (сертификата Authenticode нет).
4. Android: npm run tauri android build -- --apk (C:\ocbuild\android, 4 ABI) → app-universal-release.apk (42 240 402 Б). apksigner verify --print-certs: V2 OK, CN=akimxree, SHA-256 сертификата 90c8db7fc180249fdba50ec51f4abf4b8f8ade03cdb59c80ce50e8cfec9f8047 (тот же, что 0.2.0–0.4.1). aapt dump badging: com.opencord.desktop, versionCode 4002, versionName 0.4.2.
5. SHA-256 каждого артефакта записаны в SHA256SUMS.
6. manifest.json подписан Ed25519-ключом C:\secure\opencord-update-key.pem через scripts/sign_update_manifest.mjs; подпись проверена публичным ключом H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY= (совпадает с зашитым в клиенте).
7. gh release create v0.4.2 в обоих репозиториях с заголовками OpenCord Windows v0.4.2 / OpenCord Android v0.4.2 (notes.md приложены как описание релиза).
8. Ассеты скачаны обратно (gh release download): подпись manifest — true, SHA-256 файла == manifest.sha256, SHA256SUMS сходится.
9. releases/latest/download/manifest.json в обоих репозиториях отдаёт версию 0.4.2 (sha 8f0715afc5c2… / ba33c5ee7492…); установщик, msi и APK отвечают HTTP 200.

## Ассеты (скачаны обратно, SHA-256 сверен)

### Windows (OpenCord-Windows, tag v0.4.2)
| Файл | Размер, Б | SHA-256 |
|---|---:|---|
| OpenCord_0.4.2_x64-setup.exe | 4 112 704 | 8f0715afc5c282a52ae68addb47e44bee79c1cfe8af49dd74798a4e4a9949ce8 |
| OpenCord_0.4.2_x64_en-US.msi | 5 283 840 | 8b76ca6dbc8655d33abe552749257adcd2244dcac7df39add77bf4d572cfda95 |
| manifest.json | 935 | 8c34e3fbc169492f214380556af599c7bd30d462974c9179be6161fa3f6a6c50 |
| SHA256SUMS | 190 | a2c6aae69bc3b0b2f1feed31698728420ae45a2ca0bdbd5b36224f2a2db3f0a2 |

### Android (OpenCord-Android, tag v0.4.2)
| Файл | Размер, Б | SHA-256 |
|---|---:|---|
| app-universal-release.apk | 42 240 402 | ba33c5ee7492278325c1ffe4a5804f03e43eaf86ae1aff4f5baaf4cbca61a7aa |
| manifest.json | 932 | 9f47bef07a9847721703a25fa9e463427dde9878fa93d7ce167bf8ba30e07f3c |
| SHA256SUMS | 92 | f0ff9a4b15ff655bbf4c204ef63acbc0aa47b4b6a55415eb6454a683eefeb3a8 |

## Подписи и предупреждения

- manifest.json (обновления): Ed25519-ключ — C:\secure\opencord-update-key.pem (приватная часть, не в Git). После ЛЮБОГО изменения артефакта: обновить sha256 в манифесте и заново выполнить node scripts/sign_update_manifest.mjs <key.pem> <manifest.json> 0.4.2 <url> <sha256> "<notes>" 2026-12-27. Публичная часть зашита в клиенте (H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY=), менять её нельзя без новой версии клиента.
- Authenticode (SmartScreen на Windows): действующего сертификата в среде нет (проверены C:\secure и Cert:\CurrentUser\My). Установщики и opencord.exe не подписаны — SmartScreen покажет «Неизвестный издатель». Как убрать: купить сертификат подписи кода (OV/EV, например Sectigo/Certum/DigiCert/GlobalSign; Certum Open Source Code Signing — самый дешёвый вариант для open-source) или подключить облачную подпись (Azure Trusted Signing, DigiCert KeyLocker, SSL.com eSigner). Затем: signtool sign /fd sha256 /tr http://timestamp.digicert.com /td sha256 /f cert.pfx /p <пароль> opencord.exe, подписать готовые .exe-установщик и .msi, пересчитать SHA-256 и переподписать manifest.json (шаг 6). Самоподписанный сертификат предупреждение SmartScreen не снимает.
- Android: APK подписан релизным ключом (C:\Users\paanz\opencord-release.jks, alias opencord; пароли — Desktop\password.txt). Предупреждение Play Protect при установке вне Google Play снимается только публикацией в Play.

## Что не проверялось и ограничения

- Реальная расшифровка на живых устройствах не прогонялась: логика хранилища покрыта 5 unit-тестами в каждом репозитории, UI-проверки — в Chromium против дев-сервера с моками. Установка на чистые устройства и путь обновления 0.4.1 → 0.4.2 на устройстве не выполнялись (проверены манифесты, подписи, хеши).
- Сообщения, ключи которых уже были потрачены прошлыми версиями (0.4.1) до обновления, восстановить нельзя: их текст останется заглушкой до нового сообщения. После обновления новые и ещё не расшифрованные сообщения показываются корректно.
- Хранилище расшифрованных текстов ограничено 4000 последними расшифрованными сообщениями на устройство (старые вытесняются; при повторном запросе такого сообщения оно снова уйдёт в расшифровку и, если ключ уже потрачен, покажет заглушку). Ключ к нему — тот же локальный ключ кэша в Credential Manager/keyring.
- Аватарки загружаются по одному запросу profile_avatar_get на пользователя и кешируются до конца сеанса: смена аватарки другим пользователем станет видна после перезапуска/повторного входа (в открытом чате аватар по-прежнему обновляется при смене собеседника).
- Сервер не менялся (0.4.1); P2P-ограничения прежние: ручной обмен кодами, публичный STUN без TURN, камера не транслируется.
- Исходники не коммитились в Git (рабочие копии без .git); на GitHub — релизные ассеты и прежние исходники.
