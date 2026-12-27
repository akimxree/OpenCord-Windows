# OpenCord release checklist — 0.4.6 (гонка статуса звонка и вход Android после переустановки)

Дата: 2026-12-27. Версия 0.4.6 (поднята с 0.4.5). Установленные клиенты 0.4.4 и 0.4.5 получат обновление по manifest.json соответствующей платформы. Пользователям Android, у которых приложение не запускается после переустановки, нужно вручную установить APK 0.4.6: неисправная версия не может сама запустить встроенный updater.

Версия 0.4.5 была опубликована ранее в тот же день с исправлением входа Android и остановки удалённой демонстрации. При финальной проверке после её публикации воспроизвелась гонка статуса звонка, поэтому выпущен 0.4.6. Ассеты и тег v0.4.5 не изменялись.

Каналы обновлений:
- Windows: https://github.com/akimxree/OpenCord-Windows/releases/tag/v0.4.6 — manifest.json, OpenCord_0.4.6_x64-setup.exe, OpenCord_0.4.6_x64_en-US.msi, SHA256SUMS.
- Android: https://github.com/akimxree/OpenCord-Android/releases/tag/v0.4.6 — manifest.json, app-universal-release.apk, SHA256SUMS.

Схема базы данных, миграции и серверный код не менялись.

## Что вошло в 0.4.6

1. **Гонка статуса входящего звонка (Windows и Android).** После принятия вызова соединение WebRTC иногда переходило в `connected` раньше, чем завершалась отправка `answer`. Запоздавший вызов `setStatus('connecting')` перезаписывал уже установленный статус, и экран навсегда оставался в «Соединяем…», хотя звук работал. В `src/hooks/useVoiceCall.ts` обоих клиентов состояние `connected` теперь не перезаписывается устаревшим статусом. Сценарий воспроизведён локально, после исправления по 4 параллельных прогона звонкового теста на каждой платформе прошли успешно.
2. **Надёжность UI-тестов звонка.** Chromium запускается с `--disable-features=WebRtcHideLocalIpsWithMdns`, чтобы локальные ICE-кандидаты не зависели от mDNS в CI. Диагностика безопасно работает при отсутствии `RTCPeerConnection`, а Windows-сценарий теперь собирает состояние соединений в `window.__peerConnections`.
3. **Включает исправления 0.4.5.** Android: нечитаемый ключ локального кэша заменяется новым, повреждённая сессия удаляется, открывается экран входа; `allowBackup="false"`, `fullBackupContent="false"` и `data_extraction_rules.xml` исключают опасные данные из Auto Backup и переноса. Оба клиента: после остановки удалённой демонстрации или выключения камеры устаревшая кнопка разворачивания видео не остаётся на экране.
4. **Версия и документация.** Версия 0.4.6 проставлена в package.json, package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock, src-tauri/tauri.conf.json, README и docs обоих клиентов. В Android-сборке: versionName=0.4.6, versionCode=4006.

## Версии и проверки

- Windows-репозиторий: `npm run typecheck` — ok; `npm run build` — ok; `cargo test --lib --locked --manifest-path src-tauri/Cargo.toml` — 52 теста, ok; `npm run test:ui` — 154 проверки в Chromium, ok; `npm run tauri build` — ok.
- Android-репозиторий: `npm run typecheck` — ok; `npm run build` — ok; `cargo test --lib --locked --manifest-path src-tauri/Cargo.toml` — 52 теста, ok; `npm run test:ui` — 156 проверок в Chromium, ok; `npx tauri android build --apk` — ok.
- Сервер: `cargo test --locked` — 32 lib + 2 bin теста, ok (код сервера в 0.4.6 не менялся).
- `tests/ui-call-share.mjs` (Windows) — 23 проверки, `tests/ui-call-mobile.mjs` (Android) — 18 проверок. Сценарии покрывают подключение двух WebRTC-пиров, демонстрацию, согласие, удалённый ввод, остановку демонстрации и камеры.
- `tests/ui-v4.mjs` в обоих репозиториях ожидает фактическое скрытие Android-drawer после выбора статуса вместо фиксированной задержки 250 мс; это устранило тайминговый сбой CI.
- Chromium UI-проверки используют заглушки Tauri IPC и WebRTC. Сквозной пользовательский путь воспроизведён в браузере; ручная установка на физическом Android-устройстве не выполнялась.

## Сборка Windows

- `npm run tauri build` завершён успешно 2026-12-27.
- OpenCord_0.4.6_x64-setup.exe — 3 389 960 Б.
- OpenCord_0.4.6_x64_en-US.msi — 4 554 752 Б.
- opencord.exe: FileVersion 0.4.6, ProductVersion 0.4.6.
- `Get-AuthenticodeSignature` для setup.exe, msi и opencord.exe — NotSigned: сертификата подписи кода в среде нет.

## Сборка Android

- `npx tauri android build --apk` — успешно, универсальный APK с четырьмя ABI: arm64-v8a, armeabi-v7a, x86, x86_64.
- `apksigner verify --verbose --print-certs` — Verifies, APK Signature Scheme v2: true, один подписант CN=akimxree.
- SHA-256 сертификата подписи: 90c8db7fc180249fdba50ec51f4abf4b8f8ade03cdb59c80ce50e8cfec9f8047 (тот же релизный сертификат, что у предыдущих версий).
- `aapt2 dump badging`: package com.opencord.desktop, versionCode 4006, versionName 0.4.6, minSdkVersion 24, targetSdkVersion 37, application-label OpenCord, нативные коды arm64-v8a, armeabi-v7a, x86, x86_64.
- `aapt2 dump xmltree` подтвердил `allowBackup=false`, `fullBackupContent=false` и наличие `dataExtractionRules`.

## Ассеты (скачаны обратно с GitHub, размеры и SHA-256 сверены)

### Windows (OpenCord-Windows, tag v0.4.6)

| Файл | Размер, Б | SHA-256 |
|---|---:|---|
| OpenCord_0.4.6_x64-setup.exe | 3 389 960 | 42671791eef2835054f322aa2e2628a63927c79e1057c4bd8541cdf9e3a76a34 |
| OpenCord_0.4.6_x64_en-US.msi | 4 554 752 | beb8dea4dd1c7a7ad940d840569a0b26be294212dedf11de2b4c4e5c959a439b |
| manifest.json | 556 | 7a9d4dc116872dfe808d9fcd51175edc1caa96410929b36dc87503feedf052c4 |
| SHA256SUMS | 190 | 100c760b7dcff6e184e031497935a5c63a6ffedd1239d8a592f4bf1e7248fafc |

### Android (OpenCord-Android, tag v0.4.6)

| Файл | Размер, Б | SHA-256 |
|---|---:|---|
| app-universal-release.apk | 42 497 742 | 6667be1483c30593e561a1c61287dabc47247c5b371da35b90ac368ebc787fa1 |
| manifest.json | 527 | dfffce7b54637947b4b60eb4f7224d59acbbd2c2bcb86f7339667ebf8d274713 |
| SHA256SUMS | 92 | 264aba6c460de6211059e826e45bc8594816b34ee0e6b8422622c7ae22e5d837 |

## Подписи обновлений

Оба manifest.json подписаны Ed25519-ключом C:\secure\opencord-update-key.pem (приватная часть, вне Git) через scripts/sign_update_manifest.mjs. Подписи проверены публичным ключом H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY=, зашитым в src-tauri/src/updates.rs: Windows — SIGNATURE_OK, Android — SIGNATURE_OK. Скрипт проверки после скачивания: work/verify_release_046.mjs.

Канонический payload: opencord-update-v1|version|sha256|url|pubDate|notes. После любого изменения артефакта нужно пересчитать его SHA-256, заново подписать manifest и выпустить новую версию. Публичный ключ в клиенте менять нельзя без выпуска новой версии с новым ключом.

## Подписи Windows и SmartScreen

Действующего Authenticode-сертификата в среде нет. Поэтому setup.exe, msi и opencord.exe не подписаны, и SmartScreen покажет предупреждение «Неизвестный издатель». Ed25519-подпись manifest защищает канал автообновления, но не заменяет Authenticode для установщика.

Чтобы убрать предупреждение SmartScreen, нужен сертификат подписи кода:
- OV/EV-сертификат от доверенного центра (Sectigo, DigiCert, GlobalSign, Certum; для open-source часто используют Certum Open Source Code Signing);
- либо облачная подпись (Azure Trusted Signing, DigiCert KeyLocker, SSL.com eSigner);
- самоподписанный сертификат предупреждение у других пользователей не снимает.

После получения сертификата подписать opencord.exe до упаковки, затем готовые setup.exe и msi командой `signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f cert.pfx /p <пароль> <файл>`, пересчитать SHA-256, заново подписать manifest.json и опубликовать новую версию. Репутация нового сертификата у SmartScreen набирается со временем.

## Подпись Android, Play Protect и FCM

APK подписан релизным ключом C:\Users\paanz\opencord-release.jks, alias opencord; пароли хранятся вне Git. Для обновлений поверх предыдущих версий нужно использовать тот же ключ. Предупреждение Play Protect при установке APK вне Google Play снимается публикацией в Google Play; подпись APK сама по себе это предупреждение не убирает.

Для пользователя с ошибкой после переустановки: установить app-universal-release.apk 0.4.6 вручную. APK подписан тем же сертификатом и устанавливается поверх 0.4.4/0.4.5 с сохранением данных. После первого запуска повреждённая запись будет заменена и откроется экран входа. Версия 0.4.5 также содержит это исправление, но финальный релиз — 0.4.6.

Push на физическом Android-устройстве в рамках этого прогона не проверялся, код push не менялся. Для доставки на сервере должен быть задан `GOOGLE_APPLICATION_CREDENTIALS` (например, `/run/fcm/service-account.json`), сервер перезапущен, а пользователь — разрешить уведомления. Инструкция находится в docs/SELF_HOST.md.

## Публикация и проверка

Публикация выполнена 2026-12-27:

1. Исходники и документация отправлены в `stable`. Продуктовые коммиты 0.4.6: OpenCord-Windows `0cec360a01a3b0b340ba54d4dc4b4de77c7f99e2`, OpenCord-Android `9c00ae90825afb4893f34c746b85064d56d1a5ac`.
2. GitHub Actions успешно завершил Validate Windows client — run 52182148924 и Validate Android client — run 52182148268: typecheck, production build, 52 Rust lib-теста клиента, 32 lib + 2 bin теста сервера и 154/156 Chromium UI-проверок.
3. Аннотированные теги `v0.4.6` созданы и запушены. GitHub Releases https://github.com/akimxree/OpenCord-Windows/releases/tag/v0.4.6 и https://github.com/akimxree/OpenCord-Android/releases/tag/v0.4.6 опубликованы 2026-12-27, не являются draft/prerelease и отмечены как Latest. Релизы v0.4.5 оставлены без изменений.
4. Все семь ассетов скачаны обратно через `gh release download`. Размер и SHA-256 каждого совпали с таблицами выше; оба скачанных manifest.json прошли проверку подписи публичным ключом клиента; SHA256SUMS сходятся — ALL OK: true.
5. `releases/latest/download/manifest.json` обоих репозиториев отвечает HTTP 200 и совпадает байт-в-байт с загруженным manifest.json: Windows — 0.4.6, sha 42671791…; Android — 0.4.6, sha 6667be14…. Все прямые ссылки на ассеты доступны: HTTP 206 на Range GET.

## Что не проверялось и ограничения

- Не выполнялась ручная установка APK 0.4.6 на физическом Android-устройстве поверх повреждённой 0.4.4/0.4.5 и не проверялся реальный Android Auto Backup до/после. Логика восстановления покрыта Rust unit-тестами, манифест и права backup проверены `aapt2`, APK подписан прежним сертификатом.
- Не выполнялся живой сетевой звонок между физическими Windows-ПК и Android-устройством. Гонка статуса воспроизведена в Chromium WebRTC и исправлена; после исправления 8 параллельных запусков звонкового сценария прошли успешно, а полные наборы UI-проверок зелёные.
- Не выполнялась реальная доставка FCM и не проверялось обновление установленной 0.4.4/0.4.5 → 0.4.6 через встроенный updater. Подписи manifest и контрольные суммы проверены.
- Windows-установщики не имеют Authenticode; см. раздел о SmartScreen.
- Для пользователей, у которых Android-клиент 0.4.4/0.4.5 не запускается, автоматическое обновление недоступно: требуется ручная установка APK 0.4.6.
- `Delete` завершает удалённый сеанс только при активном окне OpenCord; глобальная системная горячая клавиша не регистрируется.
- Android не предоставляет удалённое управление своим устройством и не запускает демонстрацию собственного экрана.
