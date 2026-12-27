# OpenCord Developer Guide (Windows)

This guide describes the local toolchain, repository layout, development workflow, test strategy and debugging practices for OpenCord 0.4.4.

## Toolchain

| Tool | Requirement |
| --- | --- |
| Windows | Windows 10/11 64-bit |
| Node.js | 20 or newer; CI uses Node.js 26 |
| Rust | Current stable toolchain through `rustup` |
| C++ build tools | Visual Studio Build Tools with Desktop development with C++ |
| WebView2 | Microsoft Edge WebView2 Runtime |
| Docker | Docker Desktop or Docker Engine with Compose v2 for the backend stack |
| Chromium | Downloaded by the Playwright-based UI test helper |

Verify the main commands before changing the code:

```powershell
node --version
npm --version
rustc --version
cargo --version
docker compose version
git status
```

The repository does not contain production secrets. Copy only the variables needed for local work from `.env.example` into an untracked `.env`, or pass them through the shell. Never commit populated environment files, keys, keystores, service-account files or database dumps.

## First setup

```powershell
npm ci
rustup component add rustfmt clippy
```

Start the backend and database when working on end-to-end server flows:

```powershell
docker compose -f docker-compose.dev.yml up -d --wait
docker compose -f docker-compose.dev.yml logs -f backend
```

Read the one-time bootstrap value from the service logs only for a fresh local database. Follow [SELF_HOST.md](SELF_HOST.md) for secrets, registration modes and cleanup.

Run the desktop client against a local backend:

```powershell
$env:OPENCORD_API_BASE = 'http://localhost:8080'
npm run tauri dev
```

For frontend-only work:

```powershell
npm run dev -- --host 127.0.0.1 --port 1420
```

## Repository layout

```text
src/                          React + TypeScript interface
  components/                 Shared views, dialogs and visual primitives
  features/chat/              Message models and chat-specific behavior
  features/call-chat/         In-call chat surface
  features/p2p/               Manual-signalling P2P rooms
  features/server/            Server configuration utilities
  hooks/                      Calls, sounds and responsive UI behavior
  localization/               English/Russian strings and language switch
  styles/                     Tokens, shell, responsive and feature styles
src-tauri/                    Tauri shell and Rust client core
  src/e2ee.rs                 Device keys, X3DH/Double Ratchet integration
  src/storage.rs              Encrypted local storage and history
  src/updates.rs              Manifest verification and updater
  src/lib.rs                  IPC commands, WebSocket bridge and app orchestration
server/                       Axum + SQLx backend
  src/routes/                 HTTP and WebSocket route modules
  migrations/                 Ordered forward and rollback SQL migrations
scripts/                      Signing, icon generation, migration and load-test tools
tests/                        Automated Chromium UI and P2P checks
deploy/                       Caddy, backup and migration helpers
docs/                         Architecture, security, installation and operations
```

The UI never owns long-lived cryptographic secrets. Security-sensitive operations live in the Rust client core and are exposed to the frontend through narrow Tauri commands. Keep this boundary when adding features.

## Frontend workflow

```powershell
npm run typecheck
npm run build
npm run test:ui
```

`npm run build` runs TypeScript and creates the production Vite bundle. UI tests use the Vite server at `http://127.0.0.1:1420` and a seeded Tauri IPC mock, so start Vite before running an individual browser test:

```powershell
Start-Process npm.cmd -ArgumentList 'run','dev','--','--host','127.0.0.1','--port','1420'
npm run test:ui
```

The suite covers sheets, desktop and 390 px shells, core views, visual screenshots, P2P and multi-chat behavior. Screenshots are written below `docs/screenshots/`; generated subdirectories are ignored, while curated README images are tracked deliberately.

When changing an interface:

1. Use existing design tokens and primitives where possible.
2. Check keyboard focus, disabled/error states and both English and Russian strings.
3. Verify 1440 px, narrower desktop and 390 px layouts.
4. Check that long lists scroll inside their own pane and do not replace or overlap adjacent content.
5. Update or add assertions that reproduce the user-visible regression.

## Rust client workflow

```powershell
cargo test --lib --locked --manifest-path src-tauri/Cargo.toml
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

Changes to E2EE, local storage, update verification or IPC should include unit tests for invalid input and failure paths, not only the successful path. Never add logging that prints private keys, recovery codes, access tokens, ratchet state or decrypted content.

## Backend workflow

```powershell
cargo test --locked --manifest-path server/Cargo.toml
cargo fmt --manifest-path server/Cargo.toml -- --check
cargo clippy --manifest-path server/Cargo.toml --all-targets -- -D warnings
```

SQLx migrations live in `server/migrations/` and use paired files:

```text
20270106000000_feature_name.up.sql
20270106000000_feature_name.down.sql
```

Use a new UTC timestamp with the next unused value. Migrations are append-only after publication. The rollback file must describe a real, safe reversal where the data model permits it. Adding or removing columns requires checking serializers, queries, authorization tests and indexes in the same change.

Authorization changes must be tested through the public route and include an account that is allowed and an account that must be rejected. Conversation membership, guild permissions, attachment ownership and push-token ownership are security boundaries.

## Running and inspecting the stack

Health checks:

```powershell
Invoke-RestMethod http://localhost:8080/health
Invoke-RestMethod http://localhost:8080/health/ready
docker compose -f docker-compose.dev.yml ps
```

Useful backend commands:

```powershell
docker compose -f docker-compose.dev.yml logs -f backend db
docker compose -f docker-compose.dev.yml exec db psql -U opencord -d opencord
cargo run --manifest-path server/Cargo.toml --bin opencord-admin -- --help
```

For a reproducible API baseline, use `npm run loadtest` only against a disposable local database. Do not point load tests or destructive migration checks at the public server.

## UI test helper pattern

The tests in `tests/` boot a real Chromium page against Vite and inject a Tauri-compatible IPC mock before the application starts. The mock models commands used by authentication, sessions, chats, profiles and settings. Tests should wait for visible UI or an explicit state event instead of arbitrary long sleeps. Restore the viewport and mock state after each scenario so failures remain isolated.

The render suite is also used to create documentation images. Do not hand-edit text into product screenshots. Keep test data free of real names, email addresses, tokens and message history.

## Continuous integration

`.github/workflows/validate.yml` runs on pushes and pull requests to `test` and `stable`:

- frontend installation, type-check, production build and the Chromium UI suite;
- Rust server tests with a locked dependency graph;
- Rust client library tests with a locked dependency graph.

The generated Android project and mobile-only packaging are not part of the Windows workflow. A local failure should be reproduced with the same Node/Rust commands before a push.

## Debugging checklist

- **Frontend:** browser console, Vite terminal and Tauri dev console.
- **IPC/Rust:** `RUST_LOG=opencord=debug` only in a local build; inspect command errors returned to the UI.
- **Backend:** service logs, `/health/ready`, database connectivity and request IDs.
- **WebSocket:** verify authentication, reconnect state and event names before changing message persistence.
- **Encryption:** reproduce with a disposable account and local database; never copy production keys or ciphertext into a bug report.
- **Updates:** test with a copied manifest under a temporary local HTTPS/localhost endpoint and a disposable build.

Before opening a pull request or asking for review:

```powershell
npm run typecheck
npm run build
npm run test:ui
cargo test --locked --manifest-path server/Cargo.toml
cargo test --lib --locked --manifest-path src-tauri/Cargo.toml
git diff --check
git status --short
```

The repository is maintained under the policy in [CONTRIBUTING.md](../CONTRIBUTING.md). External pull requests are not accepted at this time. Use the issue forms for reproducible defects and proposals.
