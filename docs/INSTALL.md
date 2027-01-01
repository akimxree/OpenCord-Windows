# Installing and updating OpenCord for Windows

This guide covers supported releases, verification, first launch, updates, removal and troubleshooting.

## Requirements

- Windows 10 or Windows 11, 64-bit.
- Microsoft Edge WebView2 Runtime. Windows 11 normally includes it; on Windows 10 install the Evergreen Runtime when the installer asks for it.
- An OpenCord account on `https://akimx.duckdns.org` or a compatible self-hosted server.
- Network access to the server, including WebSocket and HTTPS endpoints.

## Download a release

Use the [latest GitHub release](https://github.com/akimxree/OpenCord-Windows/releases/latest).

| Asset | Use it when |
| --- | --- |
| `OpenCord_<version>_x64-setup.exe` | Standard per-user installation. This is the recommended download. |
| `OpenCord_<version>_x64_en-US.msi` | An administrator or management tool deploys the MSI package. |
| `SHA256SUMS` | Verify the downloaded executable or MSI before running it. |
| `manifest.json` | Used by the built-in signed updater. It is not an installer. |

The two installer files contain the same application. Choose one format only.

## Verify the download

Open PowerShell in the download directory and compare the hash with the matching line in `SHA256SUMS`:

```powershell
$Installer = Read-Host 'Enter the exact downloaded EXE or MSI filename from SHA256SUMS'
Get-FileHash -LiteralPath $Installer -Algorithm SHA256
Get-Content .\SHA256SUMS
```

The hexadecimal values must match regardless of letter case. A mismatch means the file is incomplete or has been changed. Download it again from GitHub and stop if the new copy still does not match.

The built-in updater verifies the Ed25519 signature in `manifest.json` and the SHA-256 value of the downloaded update. The private signing key is never included in a release.

## Install

1. Run the EXE or MSI.
2. If Microsoft Defender SmartScreen appears, inspect the publisher and file source. The current installers do not carry an Authenticode signature, so SmartScreen can display **Windows protected your PC**. Use **More info** only after verifying the SHA-256 value and obtaining the file from the official GitHub release.
3. Complete the installer and launch OpenCord.
4. Sign in, or create an account if registration is enabled on the selected server.

### Why Windows shows a warning

SmartScreen uses an Authenticode certificate and publisher reputation. OpenCord's assets are signed for the in-app update channel, but the EXE and MSI are not currently signed with an Authenticode certificate. Signing is performed outside the repository with a certificate issued to the publisher. A self-signed certificate does not remove the warning for other users. See [RELEASING.md](RELEASING.md#windows-authenticode-signing) for the steps and certificate requirements.

## Choose a self-hosted server

Release builds resolve the backend in this order:

1. the `OPENCORD_API_BASE` environment variable;
2. the `url` value in `server.json`;
3. the compiled default server.

For the current user, the file is normally:

```text
%APPDATA%\com.opencord.desktop\server.json
```

Example:

```json
{"url":"https://chat.example.com"}
```

You can also start the application from a terminal with an explicit environment variable:

```powershell
$env:OPENCORD_API_BASE = 'http://localhost:8080'
Start-Process 'C:\Program Files\OpenCord\OpenCord.exe'
```

HTTP is allowed only for `localhost` and `127.0.0.1`. Every other release endpoint must use HTTPS. Changing the server clears the session and encrypted local cache so that accounts and E2EE state do not mix.

## Update

OpenCord checks the signed update manifest published with GitHub Releases. Keep the application installed for the same Windows user and allow it to replace its files during an update. Do not install a build signed by a different publisher over an existing installation.

Manual update:

1. Exit OpenCord.
2. Download the newest installer and `SHA256SUMS`.
3. Verify the hash.
4. Run the installer and confirm that the displayed version increases.

## Uninstall

Use **Settings → Apps → Installed apps**, or **Add or remove programs**. Local application data and encrypted chat history may remain after uninstalling. Remove `%APPDATA%\com.opencord.desktop` only if you intentionally want to erase the local session, server selection and cached history. Signing out first is recommended.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Server unreachable | Check the configured URL with `Invoke-WebRequest https://host/health/ready` and confirm that the server has a valid certificate. |
| Blank window | Repair or install WebView2 Runtime, then restart Windows. |
| SmartScreen warning | Verify the SHA-256 value and download hash from the official release page. Report a mismatch privately. |
| Old version after install | Exit every OpenCord process and run the newer installer again. Confirm the version in the application and in Installed apps. |
| Messages cannot be decrypted | Keep the same installation/account and do not clear the encrypted local vault. Export logs without message contents and open a bug report. |
| Calls connect without audio or video | Check Windows microphone/camera permissions and allow OpenCord through the firewall. Self-hosters can configure Coturn as described in [SELF_HOST.md](SELF_HOST.md). |

When reporting a problem, include the OpenCord version, Windows version, server type and sanitized logs. Never post passwords, tokens, recovery codes, private keys, decrypted message contents or authentication headers.

## Русская памятка

Скачайте установщик только со страницы GitHub Releases, сверьте его SHA-256 с файлом `SHA256SUMS` и запустите EXE либо MSI. Установщик пока не подписан Authenticode, поэтому предупреждение SmartScreen возможно. Для собственного сервера задайте `OPENCORD_API_BASE` или `server.json`; для внешнего адреса нужен HTTPS. При обновлении сохраняйте тот же аккаунт Windows и не удаляйте зашифрованное локальное хранилище.
