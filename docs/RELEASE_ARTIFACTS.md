# OpenCord 0.1.0 — локально собранные Windows-установщики

**Дата:** 23.12.2026. **Команда:** `npm run tauri build` (Tauri bundler, targets `all`). Сборка завершилась с exit 0; установщики пока **не подписаны**, не опубликованы и не проверены установкой/обновлением поверх существующей версии. Версия приложения — `0.1.0` (не 2.0.0: release readiness всё ещё NO-GO).

| Артефакт | Размер | SHA-256 |
|---|---|---|
| [OpenCord_0.1.0_x64-setup.exe](<C:/Users/paanz/OneDrive/Документы/OpenCord/OpenCord/src-tauri/target/release/bundle/nsis/OpenCord_0.1.0_x64-setup.exe>) (NSIS) | 2.62 MiB | `94a1adfab56fb9d0945af85bb016bcfb3b8d77aa8adfbbf077dbd1fc43004633` |
| [OpenCord_0.1.0_x64_en-US.msi](<C:/Users/paanz/OneDrive/Документы/OpenCord/OpenCord/src-tauri/target/release/bundle/msi/OpenCord_0.1.0_x64_en-US.msi>) (MSI) | 3.67 MiB | `22415131de8a1d5e5984d2cace76630b584792f2fdc719f203d81d68a1371df4` |

Эти SHA-256 — хэши текущих локальных артефактов для справки; они **не** являются подписанным манифестом обновлений. Для update-flow нужно:
1. выбрать один установщик;
2. сгенерировать Ed25519 ключ вне репозитория: `npm run update-keygen -- <private-key.pem>`;
3. подписать манифест: `npm run update-sign -- <private-key.pem> manifest.json 0.2.0 https://example.invalid/OpenCord_0.2.0_x64-setup.exe <sha256> "notes"`;
4. опубликовать установщик и manifest по HTTPS; задать `OPENCORD_UPDATE_MANIFEST_URL` и `OPENCORD_UPDATE_PUBLIC_KEY`;
5. проверить установку/обновление и подпись Windows (Authenticode) — отдельная задача, не выполнена.

Не коммитить приватный ключ, установщики и локальные пути пользователя в git. Каталог `src-tauri/target/` обычно игнорируется git — артефакты существуют только на локальной машине и должны быть собраны/заархивированы заново на CI/машине релиза.
