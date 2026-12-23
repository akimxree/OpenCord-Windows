# OpenCord 0.1.0 — локально собранные Windows-установщики

**Дата:** 23.12.2026. **Команда:** `npm run tauri build` (Tauri bundler, targets `all`). Сборка завершилась с exit 0; установщики пока **не подписаны**, не опубликованы и не проверены установкой/обновлением поверх существующей версии. Версия приложения — `0.1.0` (не 2.0.0: release readiness всё ещё NO-GO).

| Артефакт | Размер | SHA-256 |
|---|---|---|
| [OpenCord_0.1.0_x64-setup.exe](<C:/Users/paanz/OneDrive/Документы/OpenCord/OpenCord/src-tauri/target/release/bundle/nsis/OpenCord_0.1.0_x64-setup.exe>) (NSIS) | 2.71 MiB | `1bb941b56ac543f4a4ea02a6a58556ea8cee664c84aa7da2e0e27ef8ff625e10` |
| [OpenCord_0.1.0_x64_en-US.msi](<C:/Users/paanz/OneDrive/Документы/OpenCord/OpenCord/src-tauri/target/release/bundle/msi/OpenCord_0.1.0_x64_en-US.msi>) (MSI) | 3.78 MiB | `6261d85f73881644b75bd8be1e819d93d5d73b5d3aad48d25047f84708427c9d` |

Эти SHA-256 — хэши текущих локальных артефактов для справки; они **не** являются подписанным манифестом обновлений. Для update-flow нужно:
1. выбрать один установщик;
2. сгенерировать Ed25519 ключ вне репозитория: `npm run update-keygen -- <private-key.pem>`;
3. подписать манифест: `npm run update-sign -- <private-key.pem> manifest.json 0.2.0 https://example.invalid/OpenCord_0.2.0_x64-setup.exe <sha256> "notes"`;
4. опубликовать установщик и manifest по HTTPS; задать `OPENCORD_UPDATE_MANIFEST_URL` и `OPENCORD_UPDATE_PUBLIC_KEY`;
5. проверить установку/обновление и подпись Windows (Authenticode) — отдельная задача, не выполнена.

Не коммитить приватный ключ, установщики и локальные пути пользователя в git. Каталог `src-tauri/target/` обычно игнорируется git — артефакты существуют только на локальной машине и должны быть собраны/заархивированы заново на CI/машине релиза.
