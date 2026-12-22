# OpenCord 2.0 — исправление 1.1: звук демонстрации экрана и иконка

**Дата:** 22.12.2026. **Область:** клиент (React + WebRTC), иконки, документация. **Сервер, БД, production:** не изменялись, миграций нет.

Пакет исправляет две проблемы, найденные пользователем после первого пакета Stage 1:
1. при демонстрации экрана собеседник не слышал системный звук, а регулировки этого звука не было;
2. иконка выглядела кривоватой (смещённое кольцо + асимметричный «хвостик»).

## 1. Причина отсутствия звука демонстрации

В `useVoiceCall` для звонка резервируются два аудиотрансивeра: основной (микрофон, отправляется через `addTrack(track, stream)`) и второй — под системный звук (создаётся через `addTransceiver('audio')` без потока, затем в него подставляется `MediaStreamAudioDestinationNode` через `replaceTrack`). На приёмнике оба удалённых аудиотрека попадали в **один** `MediaStream`, который назначался единственному `<audio>`-элементу. Chromium/WebView2 у `HTMLMediaElement` воспроизводит только один выбранный аудиотрек из `MediaStream`, поэтому слышен был только микрофон, а трек системного звука оставался не слышен, хотя RTP-пакеты и приходили. Кроме того, у получателя не было отдельного ползунка громкости для звука демонстрации.

Дополнительно на отправляющей стороне `AudioContext` для микширования/регулировки системного звука создавался уже после `await getDisplayMedia(...)` и `await videoSender.setParameters(...)`. Без активной пользовательской активации браузер мог оставить его в состоянии `suspended` — тогда даже при наличии аудиотрека удалённая сторона получала тишину. `getDisplayMedia` не передавал явные подсказки `systemAudio: 'include'` и `monitorTypeSurfaces: 'include'`.

### Что изменено

**`src/hooks/useVoiceCall.ts`**
- Новые состояния `remoteScreenAudioStream`, `remoteScreenAudioActive`, `remoteScreenVolume` (по умолчанию 0.8, сохраняется в `opencord.call.settings.v1` как `remoteScreenVolume`, старые сохранённые настройки без этого поля совместимы).
- `pc.ontrack`: аудиотрек с пустым `event.streams` (второй audio-transceiver, системный звук) больше не смешивается с микрофонным потоком, а кладётся в отдельный `MediaStream`. Основной микрофонный трек по-прежнему имеет `event.streams.length > 0`.
- Новый `remoteScreenAudioRef` для отдельного `<audio>`; громкость воспроизведения применяется к нему независимо от громкости собеседника; при смене устройства вывода `setSinkId` применяется и к нему. `remoteScreenAudioActive` отслеживает `mute`/`unmute`/`ended` удалённого трека.
- Отправка: `AudioContext` создаётся и переводится в `running` до `await getDisplayMedia` (в пользовательском жесте); если контекст всё же оказался `suspended`, добавляются одноразовые обработчики `pointerdown`/`keydown` для его разблокировки. При отмене/ошибке выбора экрана контекст закрывается, утечки нет.
- Параметры захвата: `systemAudio: 'include'` (или `'exclude'` при выключенном флажке), `monitorTypeSurfaces: 'include'`, аудиоконстрейнты без обработки голоса (`echoCancellation: false`, `noiseSuppression: false`, `autoGainControl: false`, `suppressLocalAudioPlayback: false`), чтобы системный звук не подавлялся как микрофон.
- `closeMedia()` сбрасывает и новый поток/флажок.

**`src/components/call/CallPanel.tsx`, `CallPanel.css`, `src/App.tsx`**
- В панель звонка добавлен отдельный скрытый `<audio ref={remoteScreenAudioRef}>`.
- При получении системного звука демонстрации в строке управления звонком появляется ползунок **«Звук демонстрации»** (0–100%), меняющий громкость только этого потока у получателя. Он не конфликтует с ползунком **«Громкость вашего звука»** (управляет усилением отправляемого системного звука) и громкостью микрофона собеседника.
- Стили для нового ползунка, включая мобильную раскладку.

## 2. Иконка

`scripts/generate_icons.py` переработан:
- кольцо и бирюзовая сфера теперь строго концентричны в центре квадрата 1024×1024 (было смещение `cy = 960`);
- удалён асимметричный треугольный «хвостик», из-за которого знак читался как наклонённая буква Q;
- градиент кольца — ровный диагональный (35°), размеры кольца/сферы сбалансированы;
- перегенерированы все производные: `icon.png`, `icon.ico` (16–256), `icon.icns`, `32x32.png`, `128x128.png`, `128x128@2x.png`, все `Square*Logo.png`, `StoreLogo.png`, `public/opencord-icon.png`;
- обновлены `docs/screenshots/login.png`, `docs/screenshots/call-chat-preview.png` (новый знак), добавлен `docs/screenshots/icon-preview.png`.

## 3. Файлы пакета

- `src/hooks/useVoiceCall.ts`
- `src/components/call/CallPanel.tsx`
- `src/components/call/CallPanel.css`
- `src/App.tsx` (проброс новых props)
- `scripts/generate_icons.py`
- `src-tauri/icons/*`, `public/opencord-icon.png`
- `scripts/tests/webrtc-screen-audio.html` — воспроизводимый WebRTC-стенд
- `docs/webrtc-screen-audio-smoke.json` — сохранённый результат стенда
- `docs/screenshots/login.png`, `docs/screenshots/call-chat-preview.png`, `docs/screenshots/icon-preview.png`
- `docs/PACKAGE-2.0-STAGE1.1.md`, `docs/ROADMAP.md`, `README.md`, `docs/AUDIT_STAGE0.md`

## 4. Проверки

| Проверка | Результат |
|---|---|
| `npx tsc --noEmit` | 0 ошибок |
| `npm run build` | успешно |
| WebRTC-стенд: Edge/Chromium headless, два `RTCPeerConnection` с fake-микрофоном | **PASS**: оба аудиопотока пришли (inbound audio stats: 5941 и 5402 байт), у микрофона `streams.length = 1`, у системного звука `streams.length = 0`, трек разблокирован (`muted = false`), `AudioContext.state = running` до и после `replaceTrack`, отдельный `<audio>` для системного трека играет (`paused=false`, `volume=0.35`, `readyState=4`) |
| `server` и `src-tauri`: `cargo check --locked`, `cargo test --locked` | см. итоговые результаты прогона ниже (Rust-код в этом пакете не менялся) |
| `npm run tauri build -- --no-bundle` | выполнено после изменений; артефакт `src-tauri/target/release/opencord.exe` |
| Визуальный mock-снимок | обновлённые `docs/screenshots/login.png` и `docs/screenshots/call-chat-preview.png`; mock Tauri, не реальный backend |

Стенд `scripts/tests/webrtc-screen-audio.html` можно запустить в Chromium/Edge с флагами `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --autoplay-policy=no-user-gesture-required`; страница выводит JSON-результат в `<pre id="result">`. В сохранённом прогоне использовался headless Edge + CDP-опрос результата. Это проверяет транспортный слой и логику разделения треков, но **не** реальный диалог выбора экрана WebView2 на Windows и не слышимость звука в динамиках.

### 4.1 VPS (только чтение, без изменений)

Через выданный SSH-доступ `ubuntu@195.82.146.42` проверено:
- контейнеры `opencord-backend-1` (healthy), `opencord-coturn-1`, `opencord-caddy-1`, `opencord-postgres-1` запущены;
- `https://akimx.duckdns.org/health/ready` → `{"status":"ready","database":"connected"}`;
- образ backend — `opencord-backend:16.1-candidate` (тот же, что и до этого пакета), в последних 200 строках логов ошибок/паник не найдено;
- на VPS ничего не записывалось, не перезапускалось и не деплоилось. Для исправления звука серверная часть не требуется.

### 4.2 Итоговые результаты Rust-прогона и сборки в этом пакете

- `server`: `cargo check --locked` — OK; `cargo test --locked` — 6 passed, 0 failed.
- `src-tauri`: `cargo check --locked` — OK; `cargo test --locked` — 8 passed, 0 failed.
- `npm run tauri build -- --no-bundle` — exit 0, `src-tauri/target/release/opencord.exe` пересобран с новым фронтендом и иконками.

## 5. Известные ограничения / что нужно проверить на живой машине

- **Обязательно:** два реальных Windows-клиента в звонке: один включает демонстрацию экрана с «Поделиться системным звуком» (весь экран), второй проверяет слышимость и ползунок «Звук демонстрации»; проверить также громкость отправляемого звука и переключение устройства вывода. Только так подтверждается захват системного звука конкретным WebView2/Edge.
- Если диалог выбора экрана WebView2 на конкретной версии Windows не предлагает системный звук, UI покажет предупреждение; в этом случае нужен отдельный fallback захвата через Windows WASAPI loopback в Rust (в этот пакет не входил).
- `getDisplayMedia` с `systemAudio: 'include'` поддерживается современными Chromium/Edge; на старом WebView2 runtime опция может игнорироваться.
- Реальная слышимость в динамиках не проверялась (headless-стенд проверяет только RTP-байты, состояние трека и воспроизведение отдельного элемента).
- Прочие дефекты аудита (D5–D8, D10, D12–D14, D16–D20) и этапы 2–10 остаются в плане.

## 6. Откат

Изменения только в клиентском коде/иконках/документации; схема и сервер не затронуты. Откат — `git revert` коммита этого пакета (или возврат к `a7132ee` — предыдущий пакет). Новое поле `remoteScreenVolume` необязательно при чтении старых настроек; при откате старое приложение просто его игнорирует.
