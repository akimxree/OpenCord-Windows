# Remote connectivity preparation (Stage 7)

This stage makes the desktop client endpoint configurable and documents the reverse-proxy boundary. It does **not** deploy anything to the VPS and does not make the service publicly reachable by itself.

## Desktop client endpoint

The Tauri host reads `OPENCORD_API_BASE` from the environment each time it starts a request. The same value is used for REST and WebSocket (`/ws`).

- Unset: `http://127.0.0.1:3000` (existing local-development behavior).
- Remote: `https://chat.example.com` (origin only; no path, query, fragment, username, or password).
- Release builds reject remote plain HTTP. Localhost HTTP remains allowed for development.

PowerShell, current terminal only:

```powershell
$env:OPENCORD_API_BASE = "https://chat.example.com"
npm run tauri dev
```

Persist for the current Windows user (new terminals and apps inherit it; restart already-open apps):

```powershell
[Environment]::SetEnvironmentVariable("OPENCORD_API_BASE", "https://chat.example.com", "User")
```

To return to local development:

```powershell
[Environment]::SetEnvironmentVariable("OPENCORD_API_BASE", $null, "User")
```

Do not put credentials, tokens, or TURN shared secrets in this variable. It is an address, not a secret.

## Server bind and reverse proxy

The server already supports `OPENCORD_HOST` and `OPENCORD_PORT`. Keep:

```dotenv
OPENCORD_HOST=127.0.0.1
OPENCORD_PORT=3000
```

For the first public deployment, run Caddy on the VPS host and use `deploy/Caddyfile.example` after replacing the example domain. Caddy obtains/renews HTTPS certificates and proxies HTTP plus WebSocket upgrades automatically. The Axum process stays private on loopback.

Required DNS and firewall work (not performed in this stage):

1. Create an A record for the chosen API domain pointing to the VPS public IPv4; add AAAA only if IPv6 is actually configured.
2. Allow inbound TCP 80 and 443 for Caddy.
3. Keep TCP 3000 and PostgreSQL 5432 closed to the public internet.
4. Configure and verify the host firewall and VPS provider firewall independently.
5. Keep SSH access restricted.

Do not deploy the example domain literally. A real domain and DNS control are required.

## TURN status

The `coturn` service is now correctly declared under the Compose `services` section and remains opt-in via the `turn` profile. The current service uses UDP/TCP 3478 plus UDP relay ports 49160–49200 and explicitly disables TURN TLS/DTLS. It is suitable only for controlled local/network testing until public addressing, TLS, firewall rules, and relay behavior are configured.

Do not set public `TURN_URLS` yet. Before internet deployment, choose a TURN hostname and configure `turns:`/TLS (or a separately secured TURN TLS listener), certificates, external IP/NAT mapping if needed, and the full relay port range in both firewalls. Never expose the Coturn shared secret to the desktop client or commit it to source control.

## Verification boundary

Compilation verifies URL parsing and code integration, not DNS, certificates, firewall rules, Caddy, WebSocket connectivity, or TURN relay. Those require a later deployment and two-network test.
