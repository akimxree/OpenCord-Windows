# OpenCord release checklist — 0.4.4 (уведомления Android и исправления интерфейса)

Дата: 2026-12-27. Версия 0.4.4 (поднята с 0.4.3). Установленные клиенты 0.4.2 и 0.4.3 получат обновление по manifest.json соответствующей платформы.

Каналы обновлений:
- Windows: https://github.com/akimxree/OpenCord-Windows/releases/tag/v0.4.4 — manifest.json, OpenCord_0.4.4_x64-setup.exe, OpenCord_0.4.4_x64_en-US.msi, SHA256SUMS.
- Android: https://github.com/akimxree/OpenCord-Android/releases/tag/v0.4.4 — manifest.json, app-universal-release.apk, SHA256SUMS.

Схема базы данных и миграции не менялись. В серверном коде изменён только маршрут push: при отсутствии `GOOGLE_APPLICATION_CREDENTIALS` теперь пишется явное предупреждение. Для фактической доставки push на рабочем сервере должны быть развёрнуты обновлённые исходники и задан JSON сервисного аккаунта FCM.

## Что вошло в 0.4.4

1. **Push-уведомления Android.** Регистрация FCM-токена привязана к `userId` и успешно повторяется после выхода и повторного входа, в том числе с тем же токеном. Добавлена обработка события `opencord-push-token` для ротации токена без перезапуска, повторный запрос разрешения после авторизации и создание канала `opencord_messages` при запуске. В манифест добавлены стандартный канал и иконка уведомлений; desktop больше не пытается регистрировать Android-токен.
2. **Android-звонок.** Убраны кнопка запуска демонстрации и элементы запроса удалённого доступа/согласия. Android по-прежнему может смотреть демонстрацию, запущенную с Windows. Удалённое управление самим Android-устройством не поддерживается.
3. **Иконка Android.** Адаптивный foreground собран заново из фирменной марки с прозрачным фоном в безопасной зоне 108 dp; мастер-иконки и логотип не менялись. В левой панели Android иконка OpenCord теперь круглая.
4. **Шапка первого чата и «Сообщества» Android.** После авторизации и смены Android-экрана/представления `useLayoutEffect` до отрисовки сбрасывает `window`, `scrollTop`/ `scrollLeft` корневого `.oc-workspace`, снимает фокус с поля ввода и повторяет сброс прокрутки после закрытия клавиатуры. Это устраняет смещение шапки как после входа, так и при открытии feature-представлений из drawer.
5. **Статусные иконки.** На Windows оставлена одна иконка рядом с подписью статуса, badge у аватара отключён во всех контекстах. На Android в списке чатов остаётся badge на аватаре, а в шапке, профиле и друзьях — ровно одна inline-иконка.
6. **Звонки и демонстрация.** Исправлена перепривязка WebRTC media senders после входящего offer, подняты разрешение и битрейт демонстрации, добавлен пинг, удалены реакции и стикеры звонка. Запрос удалённого доступа доступен только при активной демонстрации. `Delete` завершает удалённый сеанс при активном окне OpenCord.
7. **Расшифровка после обновления.** Перед запуском установщика локальное хранилище ключей и расшифрованных сообщений сбрасывается на диск. Запись атомарная (`.tmp`/резервная копия), повреждённый основной файл сохраняется и восстанавливается из backup. Это устраняет повторное появление заглушки «Не удалось расшифровать сообщение» после обновления клиента.

## Версии и проверки

- Версия 0.4.4 проставлена в package.json, package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock и src-tauri/tauri.conf.json обоих клиентов. В Android-сборке: versionName=0.4.4, versionCode=4004.
- Windows-репозиторий: npm run typecheck — ok; npm run build — ok; cargo test --lib --locked --manifest-path src-tauri/Cargo.toml — 50 тестов, ok; npm run test:ui — 152 проверки в Chromium, ok.
- Android-репозиторий: npm run typecheck — ok; npm run build — ok; cargo test --lib --locked --manifest-path src-tauri/Cargo.toml — 50 тестов, ok; npm run test:ui — 154 проверки в Chromium, ok; `:app:compileUniversalReleaseKotlin` — ok.
- Новый Android-сценарий `tests/ui-android-regressions.mjs` покрывает вход, запрос разрешения и регистрацию FCM, отсутствие смещения шапки, ротацию токена, logout/unregister и повторный вход с тем же токеном (7 проверок).
- `tests/ui-android-community.mjs` проверяет закреплённую шапку, внутреннюю прокрутку комнаты и отсутствие горизонтального переполнения. После исправления сценарий прошёл 20 последовательных запусков без сбоев; в сообщение об ошибке теперь выводится фактическая координата шапки и состояние прокрученных контейнеров.
- `tests/ui-call-mobile.mjs` содержит 16 проверок: на Android нет кнопок share/remote, просмотр Windows-демонстрации доступен; на Windows проверены запрос только при активной демонстрации, отзыв доступа и завершение по `Delete`.
- UI-проверки выполняются в Chromium против Vite с тестовыми заглушками Tauri IPC и WebRTC. Они проверяют пользовательский путь и разметку, но не заменяют живой прогон между физическими устройствами.

## Сборка Windows

- `npm run tauri build` завершён успешно 2026-12-27.
- OpenCord_0.4.4_x64-setup.exe — 3 389 201 Б.
- OpenCord_0.4.4_x64_en-US.msi — 4 554 752 Б.
- Get-AuthenticodeSignature для setup.exe, msi и opencord.exe — NotSigned: сертификата подписи кода в среде нет.

## Сборка Android

- `npm run tauri android build -- --apk` — успешно, универсальный APK с четырьмя ABI: arm64-v8a, armeabi-v7a, x86, x86_64.
- apksigner verify --verbose --print-certs — Verifies, APK Signature Scheme v2: true, один подписант CN=akimxree.
- SHA-256 сертификата подписи: 90c8db7fc180249fdba50ec51f4abf4b8f8ade03cdb59c80ce50e8cfec9f8047 (тот же релизный сертификат, что у предыдущих версий).
- aapt2 dump badging: package com.opencord.desktop, versionCode 4004, versionName 0.4.4, minSdkVersion 24, targetSdkVersion 37, application-label OpenCord, нативные коды arm64-v8a, armeabi-v7a, x86, x86_64.
- `google-services.json` нужен только для локальной Android-сборки, игнорируется Git и в репозиторий не входит.

## Ассеты (SHA-256 сверены с локальными файлами)

### Windows (OpenCord-Windows, tag v0.4.4)

| Файл | Размер, Б | SHA-256 |
|---|---:|---|
| OpenCord_0.4.4_x64-setup.exe | 3 389 201 | 5e6408b8c62581106cd6cb463eff573dd8735a5fde0cfb94803514166fe109d2 |
| OpenCord_0.4.4_x64_en-US.msi | 4 554 752 | b411289b6294d6ab9377ba4be93e83f692d6ed75bb57b94205519f6a92dd6a59 |
| manifest.json | 539 | f009892904e4e71f7189fe6d3040bdbf3ca9326d99941d9c1e213387de8473a4 |
| SHA256SUMS | 190 | 010c461bfedd0e6f36da967808fb85c4d3266a11cec93c6c8f101bb235759b05 |

### Android (OpenCord-Android, tag v0.4.4)

| Файл | Размер, Б | SHA-256 |
|---|---:|---|
| app-universal-release.apk | 42 496 922 | 1b37dcb2935d523edbcf901d0dd0e474f419f1c5a2ffb6ee9961f4002b72651e |
| manifest.json | 520 | 7ad44cc6d800d2b0e9f4cccf3df405a94eaa634889627703188fef0f3ac03eba |
| SHA256SUMS | 92 | e9e82d55c05330e350024547389ee53620b606d1357592573864841e27cbb0da |

## Подписи обновлений

Оба manifest.json подписаны Ed25519-ключом C:\secure\opencord-update-key.pem (приватная часть, вне Git) через scripts/sign_update_manifest.mjs. Подписи отдельно проверены публичным ключом H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY=, зашитым в src-tauri/src/updates.rs: Windows — SIGNATURE_OK, Android — SIGNATURE_OK.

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

Push на физическом Android-устройстве в рамках этого прогона не проверялся. Для доставки на сервере должен быть задан `GOOGLE_APPLICATION_CREDENTIALS` (например, `/run/fcm/service-account.json`), сервер перезапущен, а пользователь — разрешить уведомления. Инструкция по получению service-account JSON находится в docs/SELF_HOST.md.

## Публикация и проверка

Публикация выполнена 2026-12-27:

1. Исходники и документация отправлены в `stable`. GitHub Actions успешно завершил Validate Windows client на коммите `42c69c3` (run 52171914639) и Validate Android client на коммите `6aa9400` (run 52172449997): typecheck, production build, 50 Rust lib-тестов клиента, 31 lib + 2 bin теста сервера, 152/154 Chromium UI-проверки.
2. Аннотированные теги `v0.4.4` созданы и запушены: OpenCord-Windows → `42c69c3`, OpenCord-Android → `6aa9400`. GitHub Releases https://github.com/akimxree/OpenCord-Windows/releases/tag/v0.4.4 и https://github.com/akimxree/OpenCord-Android/releases/tag/v0.4.4 опубликованы 2026-12-27, не являются draft/prerelease и отмечены как Latest.
3. Все семь ассетов скачаны обратно через `gh release download`. Размер и SHA-256 каждого совпали с таблицами выше; оба скачанных manifest.json прошли проверку подписи публичным ключом клиента — SHA256SUMS OK, MANIFEST_OK.
4. `releases/latest/download/manifest.json` обоих репозиториев отвечает HTTP 200, совпадает байт-в-байт с загруженным manifest.json и содержит version 0.4.4 и ожидаемые sha256/url. Все семь прямых ссылок на ассеты отвечают HTTP 200.

Во время первого Android CI-прогона выяснилось, что корневой `.oc-workspace` может оставаться прокрученным после нажатия пункта drawer. Исправление `useLayoutEffect` и проверка `ui-android-community.mjs` вошли до создания тега; APK в релизе пересобран с этим исправлением. Первый UI-прогон также выявил локальный порт 1421 в тесте звонка; в финальном коммите восстановлен стандартный порт 1420, совпадающий с workflow.

## Что не проверялось и ограничения

- Не выполнялся живой сетевой прогон звонка, демонстрации и удалённого управления между физическими Windows-ПК и Android-устройством. Проверены исходники, Rust unit-тесты, production-сборки, подписи и Chromium UI-сценарии с заглушками.
- Не выполнялась реальная доставка FCM на физическом Android-устройстве и не проверялось обновление поверх 0.4.3 через `adb install -r`. Проверены versionCode, versionName, подпись APK, manifest и контрольные суммы.
- Не выполнялась чистая установка Windows-установщика 0.4.4 в этом прогоне и не проверялось автообновление установленного 0.4.3 → 0.4.4. Установщики собраны, подписи manifest проверены, UI-путь обновления покрыт тестами с заглушками.
- Windows-установщики не имеют Authenticode; см. раздел о SmartScreen.
- `Delete` завершает удалённый сеанс только при активном окне OpenCord. Глобальная системная горячая клавиша не регистрируется.
- Уже потерянные из-за старого E2EE-бага сообщения восстановить нельзя; исправлена причина потери при последующих обновлениях.
- Android не предоставляет удалённое управление своим устройством и не запускает демонстрацию собственного экрана; интерфейс эти действия больше не предлагает.
