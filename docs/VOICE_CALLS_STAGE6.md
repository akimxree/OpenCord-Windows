# Voice Calls Stage 6 — Network configuration and TURN

## What changed

- Added authenticated `GET /calls/ice-config`.
- The endpoint returns STUN URLs and, when configured, short-lived Coturn REST credentials.
- TURN username format is `<expiry-unix>:<authenticated-user-uuid>`.
- TURN password is Base64(HMAC-SHA1(shared-secret, username)); the shared secret is never sent to clients.
- Credential lifetime defaults to 3600 seconds and is clamped to 300–86400 seconds.
- Tauri retrieves ICE settings using the session token from Windows Credential Manager.
- WebRTC uses the returned ICE server list and falls back to public STUN servers if the endpoint is unavailable.
- Added an opt-in Docker Compose `turn` profile. It is not started by the default `docker compose up`.

## Local development

The existing local setup remains unchanged. Without `TURN_URLS` and `TURN_SHARED_SECRET`, the API returns STUN-only configuration and `turnConfigured: false`.

Do not put a real TURN shared secret in source control or in the client. Keep it only in the server `.env`.

## VPS deployment preparation

1. Generate a unique secret (at least 32 random characters) and place it in the server `.env` as `TURN_SHARED_SECRET`.
2. Set `TURN_REALM` to the TURN DNS name or service realm.
3. Set `TURN_URLS`, for example:
   `turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp`
4. If the host is behind NAT, set `TURN_EXTERNAL_IP` to its public IPv4. For a directly public VPS, confirm the provider/network routing before setting it.
5. Start only when ready: `docker compose --profile turn up -d coturn`.
6. Allow inbound TCP/UDP 3478 and UDP 49160–49200 in both the VPS firewall and provider firewall.
7. Check `docker compose --profile turn logs coturn` and verify the service is listening.

The current Compose profile deliberately disables TURN TLS/DTLS. Do not expose it as a production-ready public service until DNS, public IP, firewall rules, TLS certificates, rate limiting/monitoring, and a real two-network call test have been completed. Add TLS on 5349 only as a separate deployment task with valid certificates.

## Security notes

- The API authenticates every ICE config request using the existing bearer session.
- The TURN shared secret is server-only.
- TURN credentials are time-limited and scoped in the username to the authenticated OpenCord account.
- Do not use static TURN usernames/passwords in the desktop client.
- Use HTTPS/WSS for the public API before remote deployment. The current desktop `API_BASE` is still `http://127.0.0.1:3000`; remote API endpoint configuration and TLS reverse proxy are not part of this stage.
- TURN credentials are delivered over the same API transport. Never deploy this endpoint over plain HTTP on the public internet.

## Validation

Run:

```powershell
cargo check --manifest-path server/Cargo.toml
cargo test --manifest-path server/Cargo.toml
npm run build
cargo check --manifest-path src-tauri/Cargo.toml
```

This stage adds configuration and credential issuance; it does not prove that TURN relaying works. A real deployment test must validate UDP and TCP allocations from two separate networks.
