# OpenCord FAQ

Short answers for users, operators and reviewers. Detailed technical behavior is in [ARCHITECTURE.md](ARCHITECTURE.md) and [SECURITY_MODEL.md](SECURITY_MODEL.md).

## Product and availability

### What is OpenCord?

OpenCord is a privacy-focused messenger and community client built with Tauri 2, Rust, React and TypeScript. It provides encrypted direct messages, friends and presence, voice/video calls, screen sharing, notifications, guild-style communities, manual-signalling P2P rooms and a self-hostable Axum/PostgreSQL backend. The Windows and Android repositories consume the same backend API.

### Is there a web browser client?

No supported browser-only client is published in these repositories. The product is distributed as native Windows and Android applications. The React interface runs inside the Tauri WebView and talks to Rust through a narrow IPC bridge.

### Is OpenCord open source?

The source is public and licensed under MIT. OpenCord is currently maintained as a closed-contribution project: issues are welcome, while external pull requests are not accepted. This policy affects contribution workflow and does not change the rights granted by the license.

### How do I install it?

Download only from the matching GitHub Releases page. The Windows and Android guides describe checksums, installer warnings, upgrades and removal. Do not install an APK or EXE copied from an untrusted mirror.

## Privacy and encryption

### Are messages end-to-end encrypted?

Direct-message text and attachment contents are encrypted on the user's device. OpenCord uses X3DH key agreement over X25519, HKDF-SHA256, ChaCha20-Poly1305 AEAD and a Double Ratchet with bounded skipped-message keys. The server stores ciphertext, device key material and routing metadata. It cannot read direct-message plaintext when the client and protocol operate as designed.

### What can the server see?

The server can see usernames and display names, public profile data, friend and conversation relationships, timestamps, message sizes, reactions, delivery metadata, attachment names/MIME types/sizes, call signalling and remote-control audit metadata. It can also observe connection timing and IP addresses. Encrypting content does not hide these operational facts.

### Are group or community messages encrypted?

Not yet. Group E2EE is not implemented, so guild message transport is disabled. The community configuration, membership and permissions area can be used, but do not treat guild channels as a replacement for encrypted direct messages.

### Are calls and screen sharing encrypted?

WebRTC media uses DTLS-SRTP. The OpenCord backend carries signalling metadata, and a configured TURN server relays encrypted media when peers cannot connect directly. STUN is enough for many networks; self-hosters should enable Coturn for reliable calls across NAT and restrictive networks.

### Are P2P rooms as private as direct messages?

They use a different security model. P2P rooms use a shared room secret and manual offer/answer exchange. The host relays text/file traffic and can see membership, while the room design has no forward secrecy or metadata anonymity. Microphone-only voice and screen sharing use WebRTC DTLS-SRTP with public STUN, without a TURN relay or camera-video mode. Use P2P rooms for small trusted groups and protect invitation codes.

### Why did OpenCord say that a message could not be decrypted?

That warning means the current device could not authenticate and decrypt the ciphertext with its stored ratchet state. Version 0.4.2 fixed a flow that could repeatedly consume or lose the same state. Messages written by an incompatible or damaged old client, a mismatched device identity, or a message whose key was never available may still remain unreadable.

Do not clear application data, sign out of every device or reinstall immediately after seeing the warning. Capture the app version and a sanitized diagnostic report first, because local cryptographic state and encrypted history can be removed by those actions. Keep the same installation when updating so existing device keys remain available.

### What happens if I forget my password or lose a device?

Use the account recovery flow only if it is enabled on your server. Recovery credentials, recovery codes, private keys and session tokens must be protected like passwords. Server-side account recovery does not automatically reconstruct a deleted local encrypted vault. A lost or erased device may require other trusted devices or a new encrypted session.

### Why does OpenCord ask me to verify a safety number?

A safety number represents the participating device identities for a conversation. Compare it through a separate trusted channel. A changed value can occur after reinstalling or adding a device, but an unexpected change is a reason to verify identity before sharing sensitive information.

## Accounts, devices and content

### Can I use Windows and Android with one account?

Yes, both clients connect to the same OpenCord backend. Device identity and local encrypted history are separate from the account password. Use current clients on both devices, keep each installation's storage intact and verify a device when prompted by an unexpected session change.

### Where are messages stored?

On the server, direct-message content and attachment contents are stored as ciphertext and metadata. On the client, decrypted message text needed for the interface is protected by an encrypted local vault, and attachment keys live in Rust-owned storage. The WebView can see plaintext while rendering it, so a compromised device or injected script remains a risk.

### Are attachments safe to open?

Encryption protects transfer and storage from the server, but it does not make a file harmless. Treat attachments as untrusted input, keep the operating system updated and open files with appropriate applications.

### Does OpenCord provide notification previews?

Notification behavior depends on platform permission and privacy settings. The server may store push-token metadata. If a preview reveals content on a lock screen, reduce previews in system notification settings. Never share push-service credentials or `google-services.json`.

### How do I delete my data?

Delete individual content through the available in-app actions, then sign out to revoke the session and clear local decrypted caches. Uninstalling removes application-private data. To remove server data, an administrator of the selected OpenCord server must handle the request under that server's retention policy; this repository cannot define what an independent operator retains.

## Self-hosting and servers

### How do I run my own server?

Install Docker with Compose v2 and run `docker compose up -d --wait` in the repository root. Read the one-time bootstrap token from the service log, create the first administrator and configure registration, a domain and HTTPS. [SELF_HOST.md](SELF_HOST.md) covers secrets, invites, admin CLI, Coturn, FCM, backups, restore and upgrades.

### Why does a release client reject an HTTP server address?

Release builds require HTTPS for hosts other than `localhost` and `127.0.0.1`. Cleartext HTTP would expose credentials, messages and tokens on the network. Use a publicly trusted certificate for remote servers; a private self-signed CA must be trusted by the device before a TLS connection can work.

### I no longer see a server-address button on the sign-in screen. Why?

The sign-in-screen server picker was removed in the current client. The backend is resolved from `OPENCORD_API_BASE`, then `server.json` in application data, then the compiled default. Windows users can set the environment variable or place the JSON file in the documented application-data directory. Android distributions should use a managed build with the intended HTTPS origin. Changing servers clears session and encrypted cache state to prevent account mixing.

### Are guilds managed from the app or from Git?

The design supports Git-hosted YAML for roles, categories, channels and permissions. Configuration is schema-validated, archived channels retain their history and permissions are enforced server-side. A community operator controls the repository and should review changes just as they would review infrastructure configuration.

## Installation, updates and support

### Why does Windows SmartScreen warn about the installer?

The current EXE and MSI do not carry a trusted Authenticode signature. Windows therefore relies on file reputation and can show a warning. Verify the SHA-256 against `SHA256SUMS` downloaded from the official release. OpenCord's Ed25519 signature protects in-app update manifests, not the Windows publisher identity. A new self-signed certificate does not remove warnings for other users.

### Why does Android warn about installing an APK?

The APK is distributed outside Google Play. Android requires permission for the browser or file manager that opens it. The package uses the OpenCord release signing certificate. Install updates from the same repository; a build signed by another key cannot replace the existing app without uninstalling it and losing local data.

### What is signed in a release?

Android APKs and Windows installers are covered by SHA-256 checksums. `manifest.json` contains an Ed25519 signature that the in-app updater verifies before accepting a version, URL, checksum, date and notes. Windows packages additionally need an Authenticode certificate for publisher verification and SmartScreen reputation. These controls solve different problems and should not be confused with one another.

### Where are the signing keys?

Private keys are never stored in the repository or attached to a release. The maintainer keeps the Android JKS and the Ed25519 update key in protected offline storage. If a private key is lost, a new key cannot transparently update clients that trust the old one. The release runbooks describe key generation for a new fork and the manual migration required for rotation.

### How can I support the project?

OpenCord is free and open source. Financial support is voluntary and does not unlock extra features. Available methods — Boosty, DonationAlerts, ЮMoney and cryptocurrency — are listed on the [funding page](FUNDING.md).

### How do I report a bug or vulnerability?

Use the GitHub issue forms for reproducible product defects and feature requests with sanitized logs. Report security vulnerabilities privately according to [SECURITY.md](../SECURITY.md). Never post passwords, access tokens, recovery codes, private keys, keystores, decrypted messages or personal data.

---

## Коротко по-русски

- Открытые исходники по лицензии MIT не означают открытый процесс участия: внешние pull request сейчас не принимаются, но сообщения об ошибках приветствуются.
- Текст личных сообщений и содержимое вложений шифруются на устройстве. Сервер видит метаданные переписки, профиля, вложений и звонков.
- Сообщения гильдий отключены до появления группового E2EE. P2P-комнаты используют общий ключ и подходят только для небольших доверенных групп.
- После обновления не удаляйте данные приложения при ошибке расшифровки: сначала сохраните обезличенную диагностику. Старые повреждённые сообщения могут остаться нечитаемыми.
- Для собственного сервера нужен HTTPS. В текущем клиенте выбор адреса убран с экрана входа; адрес задаётся конфигурацией сборки или файлом `server.json`.
- Предупреждение Windows SmartScreen связано с отсутствием Authenticode у установщика. Сверьте SHA-256 из `SHA256SUMS` и скачивайте файл только со страницы GitHub Releases.
- Не публикуйте пароли, токены, recovery-коды, закрытые ключи, keystore и расшифрованные сообщения.
- Финансово поддержать проект можно через Boosty, DonationAlerts, ЮMoney или криптовалюту. Реквизиты и предупреждения о сетях — в [FUNDING.md](FUNDING.md).
