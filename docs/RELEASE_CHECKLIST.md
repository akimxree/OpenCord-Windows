# OpenCord release checklist — 0.4.3 (звонки, удалённая помощь, профиль и иконки)

Дата: 2026-12-27. Версия 0.4.3 (поднята с 0.4.2). Установленные клиенты 0.4.2 получат обновление по manifest.json соответствующей платформы.

Каналы обновлений:
- Windows: https://github.com/akimxree/OpenCord-Windows/releases/tag/v0.4.3 — manifest.json, OpenCord_0.4.3_x64-setup.exe, OpenCord_0.4.3_x64_en-US.msi, SHA256SUMS.
- Android: https://github.com/akimxree/OpenCord-Android/releases/tag/v0.4.3 — manifest.json, app-universal-release.apk, SHA256SUMS.

Серверный код, production-бэкенд и база данных в 0.4.3 не менялись. Клиентские изменения не требуют миграции сервера.

## Что вошло в 0.4.3

1. **Единый интерфейс звонка.** Видеозвонок, демонстрация экрана, настройки звука и качества собраны в одной тёмной панели звонка. Демонстрацию можно развернуть на весь экран. При недоступном захвате показывается понятное состояние, а не пустой экран. На Android панель и полноэкранный просмотр адаптированы под узкий экран; палитра стикеров перенесена вниз и больше не перекрывает управление звонком.
2. **Удалённая помощь внутри звонка.** Запрос, выданные разрешения и состояние сеанса собраны в одну встроенную панель. Согласие запрашивается отдельно для четырёх возможностей, по умолчанию не выдано ничего. Доступ действует только в рамках текущего звонка и отзывается кнопкой «Остановить». Ввод мыши и клавиатуры пересчитывается по реальному прямоугольнику видео с учётом полей кадра. Обработка отмены указателя (pointercancel) использует последнюю известную точку.
3. **Направление удалённой помощи.** Удалённый ввод сейчас исполняет только Windows-хост. Android-клиент может смотреть экран и управлять Windows-компьютером. Управление самим Android-устройством не поддерживается: входящий запрос на Android автоматически отклоняется.
4. **Одна кнопка профиля на ПК.** Основная кнопка профиля остаётся в нижней части боковой панели; отдельный дубль .rail-profile показывается только в Android-компоновке. UI-тест проверяет ровно одну точку входа в профиль на desktop.
5. **Иконки из единого брендового мастера.** Windows-ресурсы (icon.ico, PNG и Appx-плитки) и Android mipmap-ресурсы (обычные, круглые и foreground) пересобраны из одного логотипа OpenCord. В локально установленном Windows exe и в ярлыке используется новая иконка.

## Версии и проверки

- Версия 0.4.3 проставлена в package.json, package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock и src-tauri/tauri.conf.json обоих клиентов. В Android-сборке: versionName=0.4.3, versionCode=4003.
- Windows-клиент: npm run typecheck — ok; npm run build — ok; cargo test --lib --locked --manifest-path src-tauri/Cargo.toml — 48 тестов, ok; npm run test:ui — 141 проверка в Chromium, ok.
- Android-клиент: npm run typecheck — ok; npm run build — ok; cargo test --lib --locked --manifest-path src-tauri/Cargo.toml — 48 тестов, ok; npm run test:ui — 143 проверки в Chromium, ok.
- UI-сценарий звонка: 13 проверок в Windows-репозитории (tests/ui-call-share.mjs) и 15 проверок мобильного пути Android-контроллер → desktop-хост (tests/ui-call-mobile.mjs). Проверяются панель звонка, демонстрация, полноэкранный режим, согласия удалённой помощи, отзыв доступа, пересчёт координат и доступность кнопок на ширине 390 px.
- UI-проверки выполняются в Chromium против Vite dev-сервера с тестовыми заглушками Tauri-команд и WebRTC. Они не заменяют сетевой прогон между двумя физическими устройствами.

## Сборка Windows

- npm run tauri build завершён успешно.
- OpenCord_0.4.3_x64-setup.exe — 3 379 051 Б.
- OpenCord_0.4.3_x64_en-US.msi — 4 534 272 Б.
- Установщик установлен локально в тихом режиме (код выхода 0): C:\Users\paanz\AppData\Local\OpenCord\opencord.exe, FileVersion и ProductVersion — 0.4.3. Иконка exe извлечена и визуально проверена; ярлык на рабочем столе указывает на exe с IconLocation = ,0; выполнен ie4uinit.exe -show.
- Get-AuthenticodeSignature для setup.exe, msi и opencord.exe — NotSigned: сертификата подписи кода в среде нет.

## Сборка Android

- npm run tauri android build -- --apk — успешно, универсальный APK с четырьмя ABI: arm64-v8a, armeabi-v7a, x86, x86_64.
- apksigner verify --verbose --print-certs — Verifies, APK Signature Scheme v2: true, один подписант CN=akimxree.
- SHA-256 сертификата подписи: 90c8db7fc180249fdba50ec51f4abf4b8f8ade03cdb59c80ce50e8cfec9f8047 (тот же релизный сертификат, что у предыдущих версий).
- aapt2 dump badging: package com.opencord.desktop, versionCode 4003, versionName 0.4.3, application-label OpenCord, нативные коды arm64-v8a, armeabi-v7a, x86, x86_64.
- google-services.json нужен только для локальной Android-сборки, добавлен в .gitignore и в репозиторий не входит.

## Ассеты (SHA-256 сверены с локальными файлами)

### Windows (OpenCord-Windows, tag v0.4.3)

| Файл | Размер, Б | SHA-256 |
|---|---:|---|
| OpenCord_0.4.3_x64-setup.exe | 3 379 051 | bf765c0cf9dba070e1c0e73dce1e3d9d46709bb955daee581c94f4bd942270a7 |
| OpenCord_0.4.3_x64_en-US.msi | 4 534 272 | 1808735375cdfe986a4787e3c7bb7215d328c988d8f2d7316544c25f653d1d24 |
| manifest.json | 564 | 95e4c990ccd7f7771df9d3442c040856a789d1a2b9e4e220cdfc2297be5ed113 |
| SHA256SUMS | 191 | 008e4740bd909e12845984f2519abc038c99bf0d0e539a58832ff5d35361637a |

### Android (OpenCord-Android, tag v0.4.3)

| Файл | Размер, Б | SHA-256 |
|---|---:|---|
| app-universal-release.apk | 42 453 966 | deb2f0522eaa524816f72d1f7ed2cb0fc90be4a5da01f2306f3a1f7cafa4518e |
| manifest.json | 561 | ef8398dcdf2387fd28bd47634bffe4875d4d1b7de331e1e5dc02ac5e018bbc4d |
| SHA256SUMS | 91 | 8d05ea9b195c975ad9816d1877740b0732ed29804043fa083972a2bccd9cbc5f |

## Подписи обновлений

Оба manifest.json подписаны Ed25519-ключом C:\secure\opencord-update-key.pem (приватная часть, вне Git) через scripts/sign_update_manifest.mjs. Отдельно проверено публичным ключом H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY=, зашитым в src-tauri/src/updates.rs: подпись Windows и Android — OK.

Канонический payload: opencord-update-v1|version|sha256|url|pubDate|notes. После любого изменения артефакта нужно пересчитать его SHA-256, заново подписать manifest и перевыпустить ассеты. Публичный ключ в клиенте менять нельзя без выпуска новой версии с новым ключом.

## Подписи Windows и SmartScreen

Действующего Authenticode-сертификата в среде нет (проверены C:\secure и хранилище текущего пользователя). Поэтому setup.exe, msi и opencord.exe не подписаны, и SmartScreen покажет предупреждение «Неизвестный издатель». Ed25519-подпись manifest защищает канал автообновления, но не заменяет Authenticode для установщика.

Чтобы убрать предупреждение SmartScreen, нужен сертификат подписи кода:
- OV/EV-сертификат от удостоверенного центра (Sectigo, DigiCert, GlobalSign, Certum; для open-source часто используют Certum Open Source Code Signing);
- либо облачная подпись (Azure Trusted Signing, DigiCert KeyLocker, SSL.com eSigner);
- самоподписанный сертификат предупреждение у других пользователей не снимает.

После получения сертификата подписать opencord.exe до упаковки, затем готовые setup.exe и msi:
    signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f cert.pfx /p <пароль> <файл>
Затем пересчитать SHA-256, обновить manifest.json, подписать его заново и опубликовать новые ассеты. Репутация нового сертификата у SmartScreen набирается со временем.

## Подпись Android и Play Protect

APK подписан релизным ключом C:\Users\paanz\opencord-release.jks, alias opencord; пароли хранятся вне Git. Для обновлений поверх предыдущих версий нужно использовать тот же ключ. Предупреждение Play Protect при установке APK вне Google Play снимается публикацией в Google Play; подпись APK сама по себе это предупреждение не убирает.

## Публикация и проверка (выполнено 2026-12-27)

1. Исходники, документация и changelog отправлены в ветку stable обоих репозиториев; созданы и запушены аннотированные теги v0.4.3 на релизных коммитах (Windows 9d9b47a, Android c7020d4).
2. GitHub Releases v0.4.3 опубликованы с заголовками OpenCord Windows v0.4.3 и OpenCord Android v0.4.3 и помечены GitHub как Latest.
3. Все семь ассетов скачаны обратно через gh release download. Размер и SHA-256 каждого совпали с локальными файлами и таблицами выше; оба скачанных manifest.json прошли проверку подписи публичным ключом клиента — OK.
4. Публичные адреса releases/latest/download/manifest.json обоих репозиториев отвечают HTTP 200 и отдают version 0.4.3 с ожидаемыми sha256 и url. Прямые ссылки на setup.exe, msi, APK, manifest.json и SHA256SUMS отвечают HTTP 200.

## Что не проверялось и ограничения

- Не выполнялся живой сетевой прогон звонка, демонстрации и удалённого управления между физическими Windows-ПК и Android-устройством. Проверены исходники, Rust unit-тесты, production-сборки, подписи и Chromium UI-сценарии с заглушками.
- Удалённый ввод исполняется только Windows-хостом. Android не принимает входящее удалённое управление. Передача файлов, буфер обмена, несколько одновременных контроллеров и постоянный агент вне звонка в эту версию не входят.
- Windows-установщики не имеют Authenticode; см. раздел о SmartScreen.
- Установка 0.4.3 на чистый Android-девайс и обновление 0.4.2 → 0.4.3 на устройстве не выполнялись. Проверены versionCode, versionName, подпись APK, manifest и контрольные суммы.
