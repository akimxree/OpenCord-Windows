# OpenCord release checklist — 0.4.7 (предпросмотр звонка, подсказка Delete, уровень микрофона и сохранение сообщества)

Дата: 2026-12-27. Версия 0.4.7 (поднята с 0.4.6). Установленные клиенты 0.4.6 получат обновление по manifest.json соответствующей платформы.

Каналы обновлений:
- Windows: https://github.com/akimxree/OpenCord-Windows/releases/tag/v0.4.7 — manifest.json, OpenCord_0.4.7_x64-setup.exe, OpenCord_0.4.7_x64_en-US.msi, SHA256SUMS.
- Android: https://github.com/akimxree/OpenCord-Android/releases/tag/v0.4.7 — manifest.json, app-universal-release.apk, SHA256SUMS.

Схема базы данных, миграции и серверный код не менялись. Серверные тесты 32 lib + 2 bin подтверждены в 0.4.6, сервер в 0.4.7 не пересобирался.

## Что вошло в 0.4.7

1. **Предпросмотр своей демонстрации и камеры в маленьком окне звонка (Windows и Android).** Миниатюра появляется только после включения демонстрации или камеры, поэтому поток не привязывался к новому видеоэлементу. В `src/hooks/useVoiceCall.ts` эффект предпросмотра теперь зависит от `screenSharing` и `cameraEnabled` и повторно привязывает `srcObject` после монтирования миниатюры. Windows-сценарий проверяет предпросмотр своей демонстрации, Android-сценарий — предпросмотр своей камеры.
2. **Подсказка о клавише Delete и панель выданных разрешений (Windows).** Подсказка обрезалась многоточием, а чипы разрешений выходили за пределы строки действий и перекрывали заголовок и подсказку. В `RemoteAssist.tsx` блок разрешений вынесен из строки кнопок, в `CallExperience.css` строка помощи стала сеткой, подсказка переносится полностью, разрешения занимают отдельную строку с переносом. Проверено на 1280×860 и в компактном окне 760×560: текст с `Delete` виден целиком, пересечений и горизонтальной прокрутки нет. На Android блок удалённой помощи скрыт, как и ранее.
3. **Уровень микрофона и проверка камеры в настройках (Windows и Android).** Раньше метр запускался только вместе с общей проверкой камеры и микрофона и зависел от доступности камеры. В `AudioVideoSettings.tsx` метр получил отдельный аудиопоток и запускается при открытии настроек, камера проверяется отдельным видеопотоком. Дополнительно удалено CSS-правило `video:not([src]) { display: none }` из `App.css` и `premium.css`, из-за которого предпросмотр камеры не показывался, пока элемент использовал `srcObject`.
4. **Сохранение сообщества при переключении вкладок (Windows и Android).** При уходе с вкладки «Сообщества» компонент `P2PView` размонтировался и закрывал комнату. Теперь после первого открытия он остаётся смонтированным и скрывается атрибутом `hidden` (`.oc-feature-host[hidden] { display: none !important; }`). Чат, голос и соединение сохраняются, сообщения, пришедшие в фоне, видны при возврате. Явные кнопки «К переписке» и «Покинуть сообщество» по-прежнему очищают комнату.
5. **Версия и документация.** Версия 0.4.7 проставлена в package.json, package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock, src-tauri/tauri.conf.json, README и docs обоих клиентов. В Android-сборке: versionName=0.4.7, versionCode=4007.

## Версии и проверки

- Windows-репозиторий: `npm run typecheck` — ok; `npm run build` — ok; `cargo test --lib --locked --manifest-path src-tauri/Cargo.toml` — 52 теста, ok; `npm run test:ui` — 164 проверки в Chromium, ok; `npm run tauri build` — ok.
- Android-репозиторий: `npm run typecheck` — ok; `npm run build` — ok; `cargo test --lib --locked --manifest-path src-tauri/Cargo.toml` — 52 теста, ok; `npm run test:ui` — 160 проверок в Chromium, ok; `npx tauri android build --apk` — ok.
- `tests/ui-call-share.mjs` (Windows) — 30 проверок, `tests/ui-call-mobile.mjs` (Android) — 19 проверок. Новые проверки покрывают локальный предпросмотр демонстрации/камеры, полную подсказку Delete, отсутствие пересечений панели разрешений в двух размерах окна, автоматический уровень микрофона и живой предпросмотр камеры.
- `tests/ui-p2p.mjs` — 36 проверок на каждой платформе. Добавлена проверка: уход на вкладку сообщений скрывает комнату, но не закрывает её; после возврата на вкладку «Сообщества» то же сообщество открыто и содержит сообщение, пришедшее в фоне.
- `tests/ui-v6.mjs` — 9 визуальных проверок на каждой платформе, включая автоматический метр микрофона в настройках.
- Стресс-прогоны: `tests/ui-call-share.mjs` и `tests/ui-call-mobile.mjs` — по 3 дополнительных запуска на каждой платформе, все успешны.
- GitHub Actions: Validate Windows client (run 52188871789) — success; Validate Android client (run 52188876123) — success. Первый прогон упал из-за русскоязычного селектора кнопки в новом тесте сообщества на англоязычном раннере; селектор заменён на стабильный (`a505a14`, `2013089`), повторный прогон зелёный.
- Chromium UI-проверки используют заглушки Tauri IPC и WebRTC. Сквозной пользовательский путь в браузере пройден; ручная установка на физическое Android-устройство и живой звонок между физическими устройствами не выполнялись.

## Сборка Windows

- `npm run tauri build` завершён успешно 2026-12-27.
- OpenCord_0.4.7_x64-setup.exe — 3 389 483 Б.
- OpenCord_0.4.7_x64_en-US.msi — 4 554 752 Б.
- opencord.exe — 9 191 936 Б; FileVersion 0.4.7, ProductVersion 0.4.7.
- `Get-AuthenticodeSignature` для setup.exe, msi и opencord.exe — NotSigned: сертификата подписи кода в среде нет.

## Сборка Android

- `npx tauri android build --apk` — успешно, универсальный APK с четырьмя ABI: arm64-v8a, armeabi-v7a, x86, x86_64.
- `apksigner verify --verbose --print-certs` — Verifies, APK Signature Scheme v2: true, один подписант CN=akimxree.
- SHA-256 сертификата подписи: 90c8db7fc180249fdba50ec51f4abf4b8f8ade03cdb59c80ce50e8cfec9f8047 (тот же релизный сертификат, что у предыдущих версий).
- `aapt2 dump badging`: package com.opencord.desktop, versionCode 4007, versionName 0.4.7, minSdkVersion 24, targetSdkVersion 37, application-label OpenCord, нативные коды arm64-v8a, armeabi-v7a, x86, x86_64.
- `src-tauri/gen/android/app/tauri.properties`: tauri.android.versionName=0.4.7, tauri.android.versionCode=4007.

## Ассеты (скачаны обратно с GitHub, размеры и SHA-256 сверены)

### Windows (OpenCord-Windows, tag v0.4.7)

| Файл | Размер, Б | SHA-256 |
|---|---:|---|
| OpenCord_0.4.7_x64-setup.exe | 3 389 483 | 2d2367d643923bdb92eff35ddb5de9655e3a70285451bef951db91b6aa2a59b4 |
| OpenCord_0.4.7_x64_en-US.msi | 4 554 752 | 0d5f910c0b1aa7058dd444894c410cd897e3495f9edfe2add95263a983e7723e |
| manifest.json | 653 | aeb7bc7be27db23cf82175e5e0c6aad6df8d4fd711e4b866b34492e78026a822 |
| SHA256SUMS | 192 | 9098128848dd68bfaab64a34c70c162c4347fab705478cfd2ad14440b1a19fe1 |

### Android (OpenCord-Android, tag v0.4.7)

| Файл | Размер, Б | SHA-256 |
|---|---:|---|
| app-universal-release.apk | 42 500 386 | f7ce1fd505a6e486b91a38fdc8cf21a18d1301130eaee58fa4c6592b3e865af3 |
| manifest.json | 606 | 9b577e67690847a30926267fd664f6d7721c37897024e0156842abd13179c690 |
| SHA256SUMS | 93 | 91c7b00b6c28a560cbd46b62156c42abd5a0093cbe90379a6a36fc6c8258bec0 |

## Подписи обновлений

Оба manifest.json подписаны Ed25519-ключом C:\secure\opencord-update-key.pem (приватная часть, вне Git) через scripts/sign_update_manifest.mjs. Подписи проверены публичным ключом H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY=, зашитым в src-tauri/src/updates.rs: Windows — SIGNATURE_OK, Android — SIGNATURE_OK. Скрипт проверки после скачивания: work/verify_release_047.mjs.

Канонический payload: opencord-update-v1|version|sha256|url|pubDate|notes. После любого изменения артефакта нужно пересчитать его SHA-256, заново подписать manifest и выпустить новую версию. Публичный ключ в клиенте менять нельзя без выпуска новой версии с новым ключом.

Проверено после публикации: `releases/latest/download/manifest.json` обеих платформ возвращает версию 0.4.7 и совпадает с размещённым файлом; GitHub Releases помечены как Latest, теги v0.4.7 указывают на коммиты stable `a505a14` (Windows) и `2013089` (Android).

## Подписи Windows и SmartScreen

Действующего Authenticode-сертификата в среде нет. Поэтому setup.exe, msi и opencord.exe не подписаны, и SmartScreen покажет предупреждение «Неизвестный издатель». Ed25519-подпись manifest защищает канал автообновления, но не заменяет Authenticode для установщика.

Чтобы убрать предупреждение SmartScreen, нужен сертификат подписи кода:
- OV/EV-сертификат от доверенного центра (Sectigo, DigiCert, GlobalSign, Certum; для open-source часто используют Certum Open Source Code Signing);
- либо облачная подпись (Azure Trusted Signing, DigiCert KeyLocker, SSL.com eSigner);
- самоподписанный сертификат предупреждение у других пользователей не снимает.

После получения сертификата подписать opencord.exe до упаковки, затем готовые setup.exe и msi командой `signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f cert.pfx /p <пароль> <файл>`, пересчитать SHA-256, заново подписать manifest.json и опубликовать новую версию. Репутация нового сертификата у SmartScreen набирается со временем.
