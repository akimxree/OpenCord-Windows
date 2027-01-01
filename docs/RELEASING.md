# Releasing OpenCord for Windows

This runbook is for maintainers. It covers versioning, reproducible checks, Windows packaging, update-manifest signatures, Authenticode, publication and post-release verification.

> **Maintainer gate:** this is a parameterized runbook, not permission to publish. Confirm the exact approved release version, source commit, final artifact bytes, signing identity, validation results and publication authorization before any tag, push, upload or release edit. Never copy a historical tag into a release command.

Use the following variables in the same PowerShell session, beginning at the verified repository checkout:

```powershell
$Version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$ApprovedVersion = Read-Host 'Enter the explicitly approved release version'
if ($Version -ne $ApprovedVersion) { throw 'Source version is not the approved release version' }
$Tag = "v$Version"
$Exe = "OpenCord_${Version}_x64-setup.exe"
$Msi = "OpenCord_${Version}_x64_en-US.msi"
```

## Release inputs

Keep these items outside the repository and restrict access to them:

- an Ed25519 PKCS#8 private key matching `DEFAULT_UPDATE_PUBLIC_KEY` in `src-tauri/src/updates.rs`;
- an Authenticode code-signing certificate and private key when code signing is available;
- the GitHub release token used by `gh`;
- accounts and credentials for any external service used by the build.

The public update key currently compiled into the client is:

```text
H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY=
```

The private half cannot be derived from this value. If it is lost, an installed client cannot verify a manifest signed with a replacement key. Rotation requires a manually installed client that contains the new public key, followed by manifests signed with the new private key.

## 1. Choose the version

Use semantic versioning. A new updater release needs a version greater than every installed version. Rebuilding an already published version with different binary bytes does not notify an installed client; publish a new, higher patch version instead.

Update every client version source:

- `package.json`
- package lock metadata in `package-lock.json`
- `src-tauri/Cargo.toml`
- `src-tauri/tauri.conf.json`
- the client package entry in `src-tauri/Cargo.lock`

Run `cargo check --locked --manifest-path src-tauri/Cargo.toml` after editing Cargo metadata; if the lockfile must be refreshed, run Cargo without `--locked` and commit the minimal change. The backend has its own version in `server/Cargo.toml` and should only advance when its API/build changes.

Move the relevant entries from `CHANGELOG.md` out of the unreleased section and record user-visible fixes, migration notes and known limitations. Update [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) with the version, test results and limitations.

## 2. Validate the source

Start with a clean dependency install:

```powershell
npm ci
npm run typecheck
npm run build
npm run test:ui
npm run test:ui:054
npm run test:ui:060
# Node.js 24+ for this deterministic SQL fixture; real PostgreSQL/API testing is separate.
node server/tests/qa_presence_privacy.mjs
cargo test --locked --manifest-path server/Cargo.toml
cargo test --lib --locked --manifest-path src-tauri/Cargo.toml
git diff --check
```

The Chromium suite needs Vite at `http://127.0.0.1:1420`. If it is not already running:

```powershell
Start-Process npm.cmd -ArgumentList 'run','dev','--','--host','127.0.0.1','--port','1420'
```

Inspect `git status --short --ignored`. No environment file, private key, signing certificate, installer key, token, database dump or user data may be staged.

## 3. Build the Windows package

```powershell
npm ci
npm run tauri build
```

The Tauri CLI creates the release executable, MSI and NSIS installer below `src-tauri/target/release/bundle/`. Rename copied release assets consistently, for example:

```text
OpenCord_<version>_x64-setup.exe
OpenCord_<version>_x64_en-US.msi
```

Test the installer on a clean Windows user profile or disposable VM. Confirm first launch, sign-in, one encrypted direct message, a voice call, update availability and uninstall. The update check should offer the version published in GitHub Releases.

## Windows Authenticode signing

### Where to get a certificate

Obtain an Authenticode code-signing certificate from a publicly trusted certificate authority, such as DigiCert, Sectigo, GlobalSign or SSL.com. The certificate must be issued to the OpenCord publisher identity used on the release. Choose the format supported by the CA and your `signtool`/HSM workflow. A self-signed certificate is useful only on machines that explicitly trust it and does not remove SmartScreen warnings for users.

Store the private key in a hardware token/HSM or a password-protected certificate store. Exporting a PFX is acceptable only to a protected offline location. Do not place the PFX, password or token PIN in the repository or issue logs.

### Sign before upload

For a PFX on the protected build machine:

```powershell
& signtool.exe sign /fd SHA256 /td SHA256 `
  /tr http://timestamp.digicert.com `
  /f C:\secure\opencord-codesign.pfx `
  /p $env:OPENCORD_CODESIGN_PASSWORD `
  $Exe

& signtool.exe sign /fd SHA256 /td SHA256 `
  /tr http://timestamp.digicert.com `
  /f C:\secure\opencord-codesign.pfx `
  /p $env:OPENCORD_CODESIGN_PASSWORD `
  $Msi
```

For a certificate in the Windows store, use `/sha1 <thumbprint>` instead of `/f` and `/p`.

Verify both files:

```powershell
Get-AuthenticodeSignature $Exe | Format-List
Get-AuthenticodeSignature $Msi | Format-List
```

When Authenticode signing is available, status must be `Valid`, the signer must be the expected publisher and the timestamp must be present. Current unsigned Windows artifacts are acceptable only if explicitly approved and disclosed in release notes; the Ed25519 update manifest remains mandatory. Rebuild the unsigned artifacts if anything is replaced after signing, then sign the final bytes again.

Authenticode and the Ed25519 update signature protect different layers: Authenticode identifies the EXE/MSI to Windows, while the Ed25519 manifest authorizes an update inside OpenCord. Keep both when available. Reputation can still take time to accumulate for a new publisher or certificate.

## 4. Create release notes and checksums

Use concise notes that list fixes, compatibility changes, verification information and the absence/presence of Authenticode. Do not put a signature hash into release notes where users might confuse it with a checksum.

Generate SHA-256 values for the final uploaded binaries:

```powershell
Get-FileHash $Exe -Algorithm SHA256
Get-FileHash $Msi -Algorithm SHA256
```

Create `SHA256SUMS` with lowercase hashes and filenames in the standard two-space format:

```text
<64-hex-sha256>  OpenCord_<version>_x64-setup.exe
<64-hex-sha256>  OpenCord_<version>_x64_en-US.msi
```

## 5. Sign the update manifest

The updater accepts a manifest with `version`, `notes`, `url`, `sha256`, `pubDate` and `signature`. The canonical signed text is:

```text
opencord-update-v1|<version>|<sha256>|<url>|<pubDate>|<notes>
```

When setting up a new update key in a fork, generate a PKCS#8 Ed25519 key outside the repository:

```powershell
node scripts/generate_update_key.mjs C:\secure\opencord-update-key.pem
```

The script prints `publicKeyBase64`. Put that public value in `DEFAULT_UPDATE_PUBLIC_KEY` in `src-tauri/src/updates.rs` or override it at build time through `OPENCORD_UPDATE_PUBLIC_KEY`, then rebuild the application. Run the script on a protected machine and back up the PEM file offline. The private key never belongs in an issue, chat, CI log or repository.

Sign the manifest for the exact EXE asset URL, version, checksum, date and notes:

```powershell
$hash = (Get-FileHash $Exe -Algorithm SHA256).Hash.ToLower()
$date = Get-Date -Format yyyy-MM-dd
$url = "https://github.com/akimxree/OpenCord-Windows/releases/download/$Tag/$Exe"
$notes = Get-Content RELEASE_NOTES.md -Raw

node scripts/sign_update_manifest.mjs `
  C:\secure\opencord-update-key.pem `
  .\manifest.json `
  $Version `
  $url `
  $hash `
  $notes `
  $date
```

The script argument order is `<private-key.pem> <out.json> <version> <url> <sha256> [notes] [pubDate]`. Changing any signed field after creation invalidates the signature. If the notes are translated or the URL changes, sign the manifest again.

The manifest `sha256` is the installer hash. Do not add the manifest's own hash to that field. Verify that the SHA-256 in `manifest.json` and `SHA256SUMS` matches the final EXE.

## 6. Commit, tag and publish

Only after explicit approval of the exact source and public release, commit the source and documentation on `stable`, push it and confirm GitHub Actions succeeds. Then create only a new version tag:

```powershell
git tag -a $Tag -m "OpenCord for Windows $Tag"
git push origin stable
git push origin $Tag
```

If the tag already exists, stop and inspect the associated release; do not rewrite published or historical tags. For an already-published release, add a new patch version.

Publish the EXE, MSI, `SHA256SUMS` and signed `manifest.json` to the matching GitHub Release. With an existing authorized unpublished draft (do not overwrite released assets):

```powershell
gh release upload $Tag $Exe `
  $Msi .\SHA256SUMS .\manifest.json
gh release edit $Tag --notes-file RELEASE_NOTES.md
```

For a new release, use `gh release create $Tag --title "OpenCord for Windows $Version" --notes-file RELEASE_NOTES.md` with the same asset paths.

## 7. Verify the published result

Download every asset again from the public release URL into an empty directory. Recompute its SHA-256 and compare it with `SHA256SUMS`, inspect `manifest.json` and confirm the installer version. Check that the assets are reachable without a signed-in GitHub session:

```powershell
gh release view $Tag --json tagName,assets,url,body
git ls-remote --tags origin
```

Install the downloaded EXE on a clean profile. Let the updater see an older installed version and verify that it downloads, checks the signature/hash and installs the new package. Record any skipped check and the reason in the release checklist.

## Rollback and incident handling

Never replace bytes under an existing tag to repair an update. Remove the broken release or mark it clearly as unusable, publish a higher patch version with a fix and preserve incident evidence. If a private signing key is suspected compromised, stop publication, rotate the update public key in a manually installed client and revoke the Authenticode certificate with its issuer. Do not treat a changed GitHub asset as a security fix: clients may already possess the old file.

## Необходимые подписи

- **Обновления OpenCord:** закрытый Ed25519-ключ, соответствующий открытому ключу `H0iUuVe+rVwp4X7du12sdqHpiUrJgcyi3g8A0OVCayY=`. Без него корректно подписать `manifest.json` для существующих клиентов нельзя.
- **Windows SmartScreen/Authenticode:** сертификат code signing доверенного центра сертификации и закрытый ключ в аппаратном/защищённом хранилище. Самоподписанный сертификат не убирает предупреждения у других пользователей.
