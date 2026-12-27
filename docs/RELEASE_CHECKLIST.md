# OpenCord release checklist — 0.4.5 (вход Android после переустановки и остановка демонстрации)

Дата: 2026-12-27. Версия 0.4.5 (поднята с 0.4.4). Установленные клиенты 0.4.4 получат обновление по manifest.json соответствующей платформы. Пользователям, у которых Android-клиент не запускается из-за повреждённого ключа локального кэша, нужно вручную установить APK 0.4.5: сломанная версия не может сама запустить встроенный updater.

Каналы обновлений:
- Windows: https://github.com/akimxree/OpenCord-Windows/releases/tag/v0.4.5 — manifest.json, OpenCord_0.4.5_x64-setup.exe, OpenCord_0.4.5_x64_en-US.msi, SHA256SUMS.
- Android: https://github.com/akimxree/OpenCord-Android/releases/tag/v0.4.5 — manifest.json, app-universal-release.apk, SHA256SUMS.

Схема базы данных, миграции и серверный код не менялись.

## Что вошло в 0.4.5

1. **Вход Android после переустановки.** Android Auto Backup мог восстановить зашифрованные настройки, ключ от которых хранился только в Android Keystore и не восстанавливался. Приложение останавливалось с ошибкой «Не удалось прочитать ключ локального кэша: Secret data is malformed: DecryptionFailure». В `src-tauri/src/storage.rs` нечитаемый или структурно повреждённый ключ локального кэша теперь заменяется новым, а `src-tauri/src/lib.rs` распознаёт `BadDataFormat`, удаляет только нечитаемую сессию и открывает экран входа. Временные ошибки доступа к хранилищу по-прежнему возвращаются без ротации ключа и потери данных.
2. **Защита от повторного восстановления на Android.** В `AndroidManifest.xml` установлены `allowBackup="false"` и `fullBackupContent="false"`. Добавлен `data_extraction_rules.xml`, который исключает `root`, `file`, `database`, `sharedpref` и `external` из облачного резервного копирования и переноса на другое устройство.
3. **Остановка удалённой демонстрации и камеры.** В `src/hooks/useVoiceCall.ts` обоих клиентов добавлен `remoteVideoStopGuardRef`: явный сигнал остановки теперь приоритетнее состояния WebRTC-трека. После остановки демонстрации или выключения камеры устаревшая кнопка разворачивания видео не остаётся на экране. Новый видеопоток снова включает кнопку, а `toggleCamera` отправляет актуальный `screen_state`.
4. **Диагностика звонка.** При таймауте установления соединения UI-тесты выводят состояние WebRTC, сигнализации и переданные `call_signal`.
5. **Стабильность UI-проверки.** В `tests/ui-v4.mjs` ожидание закрытия Android-drawer после выбора статуса заменено с фиксированной задержки 250 мс на ожидание фактического состояния (`localStorage` и `visibility: hidden`). Это устранило редкий тайминговый сбой CI; поведение приложения не менялось.

## Версии и проверки

- Версия 0.4.5 проставлена в package.json, package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock, src-tauri/tauri.conf.json и README/docs обоих клиентов. В Android-сборке: versionName=0.4.5, versionCode=4005.
- Windows-репозиторий: `npm run typecheck` — ok; `npm run build` — ok; `cargo test --lib --locked --manifest-path src-tauri/Cargo.toml` — 52 теста, ok; `npm run test:ui` — 154 проверки в Chromium, ok.
- Android-репозиторий: `npm run typecheck` — ok; `npm run build` — ok; `cargo test --lib --locked --manifest-path src-tauri/Cargo.toml` — 52 теста, ok; `npm run test:ui` — 156 проверок в Chromium, ok.
- Сервер: `cargo test --locked` — 32 lib + 2 bin теста, ok (код сервера в 0.4.5 не менялся).
- `tests/ui-call-share.mjs` (Windows) содержит 23 проверки, `tests/ui-call-mobile.mjs` (Android) — 18 проверок. Добавлены регрессии: после остановки удалённой демонстрации кнопка разворачивания исчезает; включение удалённой камеры снова показывает кнопку; выключение камеры убирает её.
- Новые Rust-тесты `storage::tests::malformed_cache_key_is_rejected` и `credential_recovery_tests::malformed_secure_storage_entry_is_recoverable` проверяют обработку повреждённых записей.
- Chromium UI-проверки используют заглушки Tauri IPC и WebRTC. Они проверяют пользовательский путь и разметку, но не заменяют ручную установку на физическом Android-устройстве.

## Сборка Windows

- `npm run tauri build` завершён успешно 2026-12-27.
- OpenCord_0.4.5_x64-setup.exe — 3 390 576 Б.
- OpenCord_0.4.5_x64_en-US.msi — 4 554 752 Б.
- opencord.exe: FileVersion 0.4.5, ProductVersion 0.4.5.
- `Get-AuthenticodeSignature` для setup.exe, msi и opencord.exe — NotSigned: сертификата подписи кода в среде нет.

## Сборка Android

- `npx tauri android build --apk` — успешно, универсальный APK с четырьмя ABI: arm64-v8a, armeabi-v7a, x86, x86_64.
- `apksigner verify --verbose --print-certs` — Verifies, APK Signature Scheme v2: true, один подписант CN=akimxree.
- SHA-256 сертификата подписи: 90c8db7fc180249fdba50ec51f4abf4b8f8ade03cdb59c80ce50e8cfec9f8047 (тот же релизный сертификат, что у предыдущих версий).
- `aapt2 dump badging`: package com.opencord.desktop, versionCode 4005, versionName 0.4.5, minSdkVersion 24, targetSdkVersion 37, application-label OpenCord, нативные коды arm64-v8a, armeabi-v7a, x86, x86_64.
- `aapt2 dump xmltree` подтвердил в манифесте `allowBackup=false`, `fullBackupContent=false` и наличие `dataExtractionRules`.
- `google-services.json` нужен только для локальной Android-сборки, игнорируется Git и в репозиторий не входит.

## Ассеты (скачаны обратно с GitHub, размеры и SHA-256 сверены)

### Windows (OpenCord-Windows, tag v0.4.5)

| Файл | Размер, Б | SHA-256 |
|---|---:|---|
| OpenCord_0.4.5_x64-setup.exe | 3 390 576 | 31c77806af51929648b594522685bc67d1afbe42c224041dcf1710254925b02e |
| OpenCord_0.4.5_x64_en-US.msi | 4 554 752 | 7a1db3e91df1954e5041d276153bcf380bc23c998c47ffd4f20409380c2caebc |
| manifest.json | 530 | 961414223b17a7a924816c1c8d471110500d0eb385f2360ae909edf9b32f318e |
| SHA256SUMS | 190 | 68a5ebbd95944bd6a9b9572026dc0b8a17f4755725923a9915273840de4f405d |

### Android (OpenCord-Android, tag v0.4.5)

| Файл | Размер, Б | SHA-256 |
|---|---:|---|
| app-universal-release.apk | 42 497 742 | ef6474a7931f11aaa257e9a41dfdace9eb48d649a17ab830b40fe9e155b5c206 |
| manifest.json | 526 | da7269e224abda3f0e2049002f2ab64b93b32abc17e4b36a82fe640824a12719 |
| SHA256SUMS | 92 | b90d01461d42b9cd7f56112866232d8ee9ca13a3f09719252c1fe102f2bf5c93 |

## Подписи обновлений

Оба manifest.json подписаны Ed25519-ключом C:\secure\opencord-update-key.pem (приватная часть, вне Git) через scripts/sign_update_manifest.mjs. Подписи отдельно проверены публичным ключом H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY=, зашитым в src-tauri/src/updates.rs: Windows — SIGNATURE_OK, Android — SIGNATURE_OK. Скрипт проверки после скачивания: work/verify_release_045.mjs.

Канонический payload: opencord-update-v1|version|sha256|url|pubDate|notes. После любого изменения артефакта нужно пересчитать его SHA-256, заново подписать manifest и перевыпустить ассеты. Публичный ключ в клиенте менять нельзя без выпуска новой версии с новым ключом.

## Подписи Windows и SmartScreen

Действующего Authenticode-сертификата в среде нет. Поэтому setup.exe, msi и opencord.exe не подписаны, и SmartScreen покажет предупреждение «Неизвестный издатель». Ed25519-подпись manifest защищает канал автообновления, но не заменяет Authenticode для установщика.

Чтобы убрать предупреждение SmartScreen, нужен сертификат подписи кода:
- OV/EV-сертификат от доверенного центра (Sectigo, DigiCert, GlobalSign, Certum; для open-source часто используют Certum Open Source Code Signing);
- либо облачная подпись (Azure Trusted Signing, DigiCert KeyLocker, SSL.com eSigner);
- самоподписанный сертификат предупреждение у других пользователей не снимает.

После получения сертификата подписать opencord.exe до упаковки, затем готовые setup.exe и msi командой `signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f cert.pfx /p <пароль> <файл>`, пересчитать SHA-256, заново подписать manifest.json и опубликовать новые ассеты. Репутация нового сертификата у SmartScreen набирается со временем.

## Подпись Android, Play Protect и FCM

APK подписан релизным ключом C:\Users\paanz\opencord-release.jks, alias opencord; пароли хранятся вне Git. Для обновлений поверх предыдущих версий нужно использовать тот же ключ. Предупреждение Play Protect при установке APK вне Google Play снимается публикацией в Google Play; подпись APK сама по себе это предупреждение не убирает.

Для пользователя с ошибкой после переустановки: установить app-universal-release.apk 0.4.5 вручную. APK подписан тем же сертификатом и устанавливается поверх 0.4.4 с сохранением данных. После первого запуска 0.4.5 повреждённая запись будет заменена и откроется экран входа.

Push на физическом Android-устройстве в рамках этого прогона не проверялся, код push не менялся. Для доставки на сервере должен быть задан `GOOGLE_APPLICATION_CREDENTIALS` (например, `/run/fcm/service-account.json`), сервер перезапущен, а пользователь — разрешить уведомления. Инструкция находится в docs/SELF_HOST.md.

## Публикация и проверка

Публикация выполнена 2026-12-27:

1. Исходники и документация отправлены в `stable`. Продуктовые коммиты: OpenCord-Windows `bdf0fa9`, OpenCord-Android `8bb8d9c`. Следующим test-only коммитом исправлено ожидание закрытия drawer: OpenCord-Windows `242bcc3`, OpenCord-Android `ddfe491`; продуктовый код не менялся.
2. Первые CI-прогоны (Windows run 52178915292, Android run 52178914268) упали на одной и той же тайминговой проверке `drawer closes after choosing a status`. После перевода теста на ожидание фактического скрытия drawer оба workflow успешно завершились: Validate Windows client — run 52179447241 на коммите `242bcc3454dc6d3fd93a7be65c426c13331e7fe8`; Validate Android client — run 52179446476 на коммите `ddfe49191181d18255952409fa1d39b9649f8011`. В CI прошли typecheck, production build, 52 Rust lib-теста клиента, 32 lib + 2 bin теста сервера и 154/156 Chromium UI-проверок.
3. Аннотированные теги `v0.4.5` созданы и запушены. GitHub Releases https://github.com/akimxree/OpenCord-Windows/releases/tag/v0.4.5 и https://github.com/akimxree/OpenCord-Android/releases/tag/v0.4.5 опубликованы 2026-12-27, не являются draft/prerelease и отмечены как Latest.
4. Все семь ассетов скачаны обратно через `gh release download`. Размер и SHA-256 каждого совпали с таблицами выше; оба скачанных manifest.json прошли проверку подписи публичным ключом клиента; SHA256SUMS сходятся — ALL OK: true.
5. `releases/latest/download/manifest.json` обоих репозиториев отвечает HTTP 200 и совпадает байт-в-байт с загруженным manifest.json (Windows — 0.4.5, sha 31c77806…; Android — 0.4.5, sha ef6474a7…). Все прямые ссылки на ассеты доступны: HTTP 206 на Range GET.

## Что не проверялось и ограничения

- Не выполнялась ручная установка APK 0.4.5 на физическом Android-устройстве поверх повреждённой 0.4.4 и не проверялся реальный Android Auto Backup до/после. Логика восстановления покрыта Rust unit-тестами, манифест и права backup проверены `aapt2`, APK подписан прежним сертификатом.
- Не выполнялся живой сетевой прогон звонка и демонстрации между физическими Windows-ПК и Android-устройством. Проверены Rust unit-тесты, production-сборки и Chromium UI-сценарии с заглушками WebRTC.
- Не выполнялась реальная доставка FCM и не проверялось обновление установленной 0.4.4 → 0.4.5 через встроенный updater. Подписи manifest и контрольные суммы проверены.
- Windows-установщики не имеют Authenticode; см. раздел о SmartScreen.
- Для пользователей, у которых 0.4.4 не запускается, автоматическое обновление недоступно: требуется ручная установка APK 0.4.5.
- `Delete` завершает удалённый сеанс только при активном окне OpenCord; глобальная системная горячая клавиша не регистрируется.
- Android не предоставляет удалённое управление своим устройством и не запускает демонстрацию собственного экрана.
