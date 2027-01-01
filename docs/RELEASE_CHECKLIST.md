# OpenCord Windows 0.6.1 - release checklist

Review date: **2027-01-01**. Maintainer approved release after physical and automated QA. The exact runtime is preserved; packaging, coordinated deployment and public distribution must be independently verified.

- [x] Tested Windows candidate `5b21f4aece14d0604f7d693231595abfebb6617d`; version agreement across six client sources (0.6.1). Shared server tree `d8f659b483fcf7ac3eaf6c5e9af199ba0c9b13a8`.
- [x] Final TypeScript/build, 296 targeted regression checks before the pacing change; final pacing and permission isolation 7 groups, actual browser call/share 61/61, cross-platform 15/15. Bilingual Pages 60/60 and 18 verified localized screenshot assets. Native Windows audit 134/134 and exact isolated QA builds.
- [x] Actual Windows–OnePlus LAN direct calls, camera/proximity, presentation both directions, explicit remote-control grant/revoke, P2P invitation/text/roles/voice/share; no active capture remained after teardown. Physical post-pacing latency and cross-network TURN remain unverified. Full results: [validation](VALIDATION_0.6.1.md).
- [x] Original Ed25519 update key continuity verified against the compiled key and prior official 0.6.0 manifest. Windows Authenticode remains unsigned under established approved policy; the signed update manifest is mandatory.
- [ ] Verify production EXE/MSI, version, x64 payload, hashes, original Ed25519 manifest signature, and source/runtime consistency.
- [ ] Push approved source/tag, confirm CI and published asset hashes, updater manifest and GitHub Pages; no clean-profile production installation/uninstallation was performed on the maintainer’s normal profile.
- [ ] Coordinated approved server migration with backup/rollback and production health verification.

---

## Historical 0.6.0 checklist

> Historical pre-publication record; not an attestation of the 0.6.1 release.
# OpenCord Windows 0.6.0 — release checklist

Review date: **2027-01-01**. Maintainer approved the 0.6.0 release after visual review. This is the checked candidate record before publication; final CI, signing, production deployment and public downloads are separate gates, not implied by the approval.

- [x] Windows candidate source `bb4e30802736d2b99d9fc56d04117246d68c6c94`; final runtime tested at `03fb0768fac9b266c75a4773db02bc98d6612ca6`; intervening changes are synthetic screenshot assets. Version metadata agrees on 0.6.0 (npm, lock, Tauri, client/server Cargo).
- [x] Final TypeScript/typecheck, Vite production build, UI 296/14/89/56 checks (455 total) and responsive visual suite: no reported findings. Earlier broader legacy and community regressions recorded in [validation](VALIDATION_0.6.0.md), including the manual DataChannel retry observation.
- [x] Physical Windows interface review: default 1440 × 900, balanced avatar/footer, stationary rail, actual new message/visible section animations and profile access from identity; maintainer accepted final visual design. Synthetic media tests passed; actual mic/camera/FCM delivery not exercised in this release.
- [x] Backend shared tree `393b368`: 43 local Rust tests; Linux library 41/41 and release binary build; isolated PostgreSQL/authenticated HTTP/WebSocket privacy 18/18 after FCM fix. No live production deployment claim.
- [x] Bilingual [release notes](RELEASE_NOTES_0.6.0.md), [changelog](../CHANGELOG.md), README, project website metadata and current product screenshots reviewed. Standard advisory scan and limitations recorded in [validation](VALIDATION_0.6.0.md).
- [ ] Verify exact final GitHub Actions source, locked native Rust validation, release packaging and isolated Windows app startup; record results.
- [ ] Verify exact setup EXE/MSI file version, x64 architecture, installer metadata, Authenticode state, and final SHA-256. Clean physical installation/uninstall is a distinct check when available.
- [ ] Verify original Ed25519 signing continuity, sign final update manifest for the exact approved EXE SHA-256 and validate against the compiled public key; produce SHA256SUMS. No private signing material in repository.
- [ ] Publish approved GitHub release assets, confirm public asset hashes and updater manifest signature; verify release notes/site/description reflect final source.
- [ ] Deploy approved shared backend to production with rollback/backup and verify health, version, authenticated presence privacy and service behavior. No real FCM notification test unless separately verified.

See [0.6.0 validation](VALIDATION_0.6.0.md) for exact evidence and limitations and [release engineering](RELEASING.md) for the parameterized runbook.

---

## Historical 0.5.1 candidate checklist

> **Historical snapshot:** this checklist records older release work and does not attest to the 0.6.0 candidate. For each new release verify the exact commit, CI results, real-device and backend integration checks, original signing continuity, SHA-256, signed update manifest and approved published assets independently. See [release engineering](RELEASING.md) and [release history](../CHANGELOG.md).

- [x] Client package, lock, Tauri and Cargo version metadata all agree on 0.5.1.
- [x] TypeScript typecheck and Vite production build.
- [x] Previous 0.5.0 browser smoke and clear-both suite: 16 scenarios passed.
- [x] 0.5.1 focused browser regressions: 7 scenarios passed.
- [x] Two-peer Chromium WebRTC call/share suite: 39 assertions passed, including narrow conversation composer and call-peer return.
- [ ] Independent authenticated backend PostgreSQL/WebSocket regression results and production deployment review.
- [ ] Windows Actions native Rust tests, release build, isolated native app launch, installer version/architecture and checksum artifact verification.
- [ ] Clean physical Windows profile installation/uninstall and calls; actual installed user profile was not altered.
- [ ] Original Ed25519 key signs the final exact EXE hash and release manifest; validate signature with pinned public key.
- [ ] Publish approved GitHub assets and verify downloaded public bytes. Authenticode unsigned, as before.

See [VALIDATION_0.5.1.md](VALIDATION_0.5.1.md) for what the browser tests exercise. This checklist is a candidate status, not a publication record.

---

## Historical 0.4.8 record

# OpenCord release checklist — 0.4.8 (переключение вкладок во время звонка, аудиообработка, удалённое управление, E2EE-синхронизация и оптимизация демонстрации)

Дата: 2026-12-30. Версия 0.4.8 (поднята с 0.4.7). Установленные клиенты 0.4.7 получат обновление по manifest.json соответствующей платформы.

Каналы обновлений:
- Windows: https://github.com/akimxree/OpenCord-Windows/releases/tag/v0.4.8 — manifest.json, OpenCord_0.4.8_x64-setup.exe, OpenCord_0.4.8_x64_en-US.msi, SHA256SUMS.
- Android: https://github.com/akimxree/OpenCord-Android/releases/tag/v0.4.8 — manifest.json, app-universal-release.apk, SHA256SUMS.

Схема базы данных и миграции не менялись. Серверный код изменён: лимит `remote_input` теперь считается по отправителю (3000 событий за 10 с), рассылка вложений всем участникам переписки (включая собственные устройства отправителя), алиас `conversationId` для истории сообщений. Сервер пересобран и перезапущен на VPS 2026-12-30 (образ opencord-backend, контейнер healthy, `/health/ready` → ready).

## Что вошло в 0.4.8

1. **Звонок не завершается при переключении вкладки или переписки (Windows и Android).** Обработчики сигналов вынесены из пересоздаваемых эффектов, звонок привязан к диалогу, в котором начат; при уходе на другую вкладку показывается подсказка, соединение сохраняется.
2. **Шумоподавление, эхоподавление и автоусиление (Windows и Android).** Ограничения микрофона задаются как `ideal`, поэтому WebView не отбрасывает весь набор; изменение настроек на ходу применяется через `applyConstraints` с пересозданием дорожки без разрыва; в P2P-голосе микрофон также запрашивается с `echoCancellation`, `noiseSuppression`, `autoGainControl`.
3. **Удалённое управление.** Серверный лимит `remote_input` — один счётчик на отправителя, 3000 событий за 10 с (ключ по клиентскому `call_id` позволял обходить лимит и раздувать карту лимитера). Контроллер отправляет ввод с темпом ~60 событий/с, при 429 повторяет то же событие с тем же номером последовательности и экспоненциальной паузой; подсказка про клавишу Delete показывается при выдаче доступа и во время соединения обоим участникам.
4. **E2EE-синхронизация ПК и смартфона.** Double Ratchet-сессии размечены ролью (инициатор/ответчик), расшифровка перебирает всех кандидатов, ответная сессия создаётся отдельно; общий мьютекс на все чтения-записи хранилища сессий (отправка, расшифровка, сброс, импорт истории); старые конверты OCE2E1 перебирают все сессии устройства; запросы roster/identity/bundle ограничены таймаутом 10 с; при смене сервера очищаются кэши в памяти.
5. **Вложения.** Рассылка события вложения и метаданных OCATT1 своим другим устройствам отправителя; проверка магии OCF1 при предпросмотре и скачивании с накоплением первых 4 байт; журнал расшифрованных сообщений стал LRU и помечается на запись при повторном касании; заглушка никогда не заменяет уже видимый текст.
6. **Локализация.** Заглушки шифрования и серверные ошибки переводятся в английской версии.
7. **Демонстрация экрана и оптимизация.** Адаптация качества по двум подряд плохим замерам (каждые 2 с), ступени 30→24→20→15 FPS, лимит битрейта камеры по качеству, P2P-демонстрация 1280×720@15 с лимитом 2.5 Мбит/с на каждого участника (применяется после согласования соединения); кэш ключа подписи и идентификатора устройства, условный опрос 250 мс, ping раз в 2.5 с и не в фоне, троттлинг диагностики.
8. **Версия и документация.** Версия 0.4.8 проставлена в package.json, package-lock.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock, src-tauri/tauri.conf.json, README и docs обоих клиентов. В Android-сборке: versionName=0.4.8, versionCode=4008.

## Версии и проверки

- Windows-репозиторий: `npm run typecheck` — ok; `npm run build` — ok; `cargo test --lib --locked --manifest-path src-tauri/Cargo.toml` — 56 тестов, ok; `npm run test:ui` — 172 проверки в Chromium, ok; `npm run tauri build` — ok.
- Android-репозиторий: `npm run typecheck` — ok; `npm run build` — ok; `cargo test --lib --locked --manifest-path src-tauri/Cargo.toml` — 56 тестов, ok; `npm run test:ui` — 166 проверок в Chromium, ok; `tauri android build --apk` — ok.
- Сервер: `cargo test --manifest-path server/Cargo.toml` — 31 lib + 2 bin, ok (один git-тест пропущен из-за ограничения длины пути Windows в среде сборки).
- `tests/ui-e2ee-sync.mjs` (новая, обе платформы) — 5 проверок: восстановление открытого текста из истории, заглушка не заменяет текст при редактировании, расшифрованное редактирование заменяет текст, обновление списка вложений по метаданным, нет ошибок страницы.
- `tests/ui-call-share.mjs` (Windows) — 33 проверки, `tests/ui-call-mobile.mjs` (Android) — 20 проверок, включая адаптацию к CPU-лимиту кодировщика (снижение до 24 FPS / 8 Мбит/с), подсказку Delete и повтор при 429.
- Chromium UI-проверки используют заглушки Tauri IPC и WebRTC. Сквозной пользовательский путь в браузере пройден; ручная установка на физическое Android-устройство и живой звонок между физическими устройствами не выполнялись.

## Сборка Windows

- `npm run tauri build` завершён успешно 2026-12-30.
- OpenCord_0.4.8_x64-setup.exe — 3 405 636 Б.
- OpenCord_0.4.8_x64_en-US.msi — 4 575 232 Б.
- opencord.exe — 9 235 968 Б; FileVersion 0.4.8, ProductVersion 0.4.8.
- `Get-AuthenticodeSignature` для setup.exe, msi и opencord.exe — NotSigned: сертификата подписи кода в среде нет.
- SHA-256: setup.exe — df0c8952cb227a0a5d3a2b3788d3e283e2dd0d84b662f8505c98f6a2c923a976; msi — 5bb56be1e2e6f0c118fd7fc68212fd83693bc576f90cb6bf19012fc8f8ddf4ec.
- manifest.json подписан ключом C:\secure\opencord-update-key.pem, подпись проверена публичным ключом H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY= — SIGNATURE_OK; manifest.json — 3ad4d3e3832eb856c9204c557ff950fc315fdca334b4e890c234400855d6a5fc; SHA256SUMS — 302c1e051e00c1480f6cf5fab971cb048001074f7ef1e48c01240b1d76c66ba2.

## Сборка Android

- `tauri android build --apk` — успешно, универсальный APK с четырьмя ABI: arm64-v8a, armeabi-v7a, x86, x86_64.
- `apksigner verify --verbose --print-certs` — Verifies, APK Signature Scheme v2: true, один подписант CN=akimxree.
- SHA-256 сертификата подписи: 90c8db7fc180249fdba50ec51f4abf4b8f8ade03cdb59c80ce50e8cfec9f8047 (тот же релизный сертификат, что у предыдущих версий).
- `aapt2 dump badging`: package com.opencord.desktop, versionCode 4008, versionName 0.4.8, minSdkVersion 24, targetSdkVersion 37, application-label OpenCord, нативные коды arm64-v8a, armeabi-v7a, x86, x86_64.
- `src-tauri/gen/android/app/tauri.properties`: tauri.android.versionName=0.4.8, tauri.android.versionCode=4008.
- app-universal-release.apk — 42 627 134 Б; SHA-256 — 34ee5ad2adfe4e6d90d566423cac5bcc00785e6128a27fdd10cbf2b0bd8616ef.
- manifest.json подписан, подпись проверена — SIGNATURE_OK; manifest.json — 36e47ed15e056c19a3d6020fb358d964864e1b9381b65057ca65156cf5e81c01; SHA256SUMS — e92f6213b0f594e386642143de484ac7844b682be431845b3a367aed11074d58.

## Публикация и проверка после выпуска

- Исходники на `stable` (Windows `1e4e7b7`, Android `80ff8f3`) и аннотированные теги `v0.4.8` отправлены на GitHub; релизы помечены как Latest: https://github.com/akimxree/OpenCord-Windows/releases/tag/v0.4.8 и https://github.com/akimxree/OpenCord-Android/releases/tag/v0.4.8.
- Ассеты скачаны обратно с публичных URL в пустой каталог и сверены: `SHA256SUMS` проходит `sha256sum -c` для setup.exe, msi и APK; SHA-256 manifest.json и SHA256SUMS совпадают с записанными выше.
- `releases/latest/download/manifest.json` обеих платформ возвращает версию 0.4.8 с URL и sha256 0.4.8.
- Подпись обоих manifest.json проверена публичным ключом H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY= — SIGNATURE_OK.
- Публикация выполнена через GitHub REST API (токен из системного менеджера учётных данных), `gh auth` в среде сборки содержал недействительный токен.
- Ручная установка на чистом профиле Windows и на физическое Android-устройство не выполнялась.
