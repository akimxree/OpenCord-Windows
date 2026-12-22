# OpenCord Stage 8 — deployment preparation

This bundle is a preparation artifact, **not an instruction to deploy now**.
It has not been run against the VPS. Do not overwrite the existing VPS
configuration or database.

The production Compose file creates a separate PostgreSQL data directory at
`data/postgres` and attachment storage at `data/storage`. It does not import
the existing local PostgreSQL database or existing attachments. A separate,
verified migration and rollback plan is required before any production start.

## Contents

- `Dockerfile`: multi-stage Linux backend image.
- `deploy/compose.production.yml`: PostgreSQL, backend, Caddy, and opt-in Coturn.
- `deploy/Caddyfile.production.example`: automatic HTTPS reverse proxy.
- `.env.production.example`: tracked template only; contains placeholders.
- `deploy/backup.sh`: PostgreSQL, attachment-storage, and Caddy-state backup.
- Host bind mounts under `data/` make persistence and disk accounting explicit.

## Environment files

The production secret file is `deploy/.env.production`. It must not be committed
to source control or included in project archives shared for review.

Create it on the deployment host from the template:

```bash
cp .env.production.example deploy/.env.production
chmod 600 deploy/.env.production
```

Compose interpolation and the Caddy domain require the file to be passed with
`--env-file`. Compose reads this file for variable interpolation. The backend receives only
the variables it needs (`DATABASE_URL`, logging, STUN/TURN settings); PostgreSQL
initialization credentials are not injected into the backend container. Run all
production Compose commands from the project root and include:

```bash
docker compose --env-file deploy/.env.production \
  -f deploy/compose.production.yml
```

For example, validate configuration without starting containers:

```bash
docker compose --env-file deploy/.env.production \
  -f deploy/compose.production.yml config --quiet
```

Never paste the rendered Compose configuration into public logs or chats:
it may contain expanded secrets.

## Resource budget

Compose memory limits are starting guardrails, not a performance guarantee:
PostgreSQL 512 MiB, backend 512 MiB, Caddy 128 MiB, Coturn 256 MiB.
This leaves room for Ubuntu/Docker, but the 2 GB VPS still needs monitoring.
The Rust Docker build itself can use substantial RAM and disk. Prefer building
the image on a machine with more resources and transferring it to the VPS;
do not assume an on-VPS release build will fit comfortably in 2 GB.

## Before any first deployment

1. Confirm a domain is under your control and create its A record to the VPS
   public IPv4. Do not add AAAA unless IPv6 routing and firewall are configured.
2. Make independent off-server backups of all existing data before migration.
   Do not assume this Compose stack will reuse the old `postgres_data` volume.
3. Create `deploy/.env.production` as described above.
4. Generate independent URL-safe random secrets. On Linux, for example:
   `openssl rand -hex 32` for `POSTGRES_PASSWORD`, and a separate
   `openssl rand -hex 32` for `TURN_SHARED_SECRET`. Hex characters are safe
   in the PostgreSQL URL without percent-encoding.
5. Put the exact same database password in `POSTGRES_PASSWORD` and the
   password portion of `DATABASE_URL`. Set the database hostname in
   `DATABASE_URL` to `postgres`, not `127.0.0.1`.
6. Set `OPENCORD_DOMAIN` to the real API DNS name.
7. For the initial API-only deployment, keep `TURN_URLS` empty. Coturn is
   deliberately not ready for public use: its current command disables TLS
   and DTLS. Do not enable the `turn` profile or advertise TURN URLs until a
   separate TURN deployment stage configures a TURN hostname, TLS listener,
   public IP/NAT mapping, firewalls, and external connectivity tests.
8. Create host directories before deployment:
   - `data/postgres`
   - `data/storage`
   - `data/caddy_data`
   - `data/caddy_config`

   Set ownership and permissions for the actual container users. The backend
   runs as UID/GID 10001, so `data/storage` must be writable by that identity.
   Verify the PostgreSQL and Caddy image UIDs rather than assuming them; the
   official PostgreSQL Alpine image commonly uses UID 70. Do not recursively
   change ownership of existing data directories without inspecting them.
9. Validate with the `config --quiet` command above. This validates Compose
   syntax and variable resolution; it does not prove that images build, DNS,
   TLS, networking, or database migration will work.
10. Build and inspect images/configuration separately. Schedule a controlled
    deployment only after the migration, backup, rollback, firewall, and DNS
    plans are approved.

**Do not run `docker compose up` as part of this preparation stage.**

## Network exposure

Expected public inbound ports for an API-only first deployment:

- TCP 80: Caddy ACME/HTTP redirect.
- TCP 443: HTTPS and WebSocket.
- UDP 443: optional HTTP/3; can be omitted if not wanted.
- SSH: restrict to trusted source IPs where practical.

Keep PostgreSQL 5432 and Axum 3000 unpublished. Do not open them in either
the provider firewall or host firewall. Caddy is the public HTTP entry point.

Coturn is included with profile `turn`, but the current configuration has
TURN TLS/DTLS disabled and is **not ready for public deployment**. Its relay
range is UDP 49160–49200 and listener 3478 TCP/UDP. Before enabling it, a
separate stage must configure a TURN hostname, TLS certificate/listener,
public IP/NAT mapping, both firewalls, `TURN_URLS`, and an external-network
connectivity test.

## Health and logs

- Backend healthcheck calls `/health/ready`, which checks PostgreSQL.
- PostgreSQL uses `pg_isready`.
- Containers use `restart: unless-stopped`.

After a separately approved deployment, inspect with:

```bash
docker compose --env-file deploy/.env.production \
  -f deploy/compose.production.yml ps

docker compose --env-file deploy/.env.production \
  -f deploy/compose.production.yml logs --tail=100 backend caddy postgres
```

## Backups

After deployment, with PostgreSQL running and the bind-mounted directories
present, run from the project root:

```bash
bash deploy/backup.sh
```

The script uses `deploy/.env.production`, briefly stops the backend while it
captures the PostgreSQL dump and attachment files, then restarts the backend.
This maintenance pause prevents uploads/messages from changing between the two
parts of the backup. If the script exits unexpectedly after stopping the
backend, its exit handler attempts to start it again. It creates a private
timestamped directory under `backups/` and stores:

- a custom-format PostgreSQL dump;
- an archive of attachment storage;
- an archive of Caddy data/configuration (which may contain private TLS keys);
- SHA-256 checksums, verified before the backup directory is finalized.

The script does not back up `.env.production`; keep a separate encrypted,
access-controlled copy of deployment secrets. Copy backup directories off the
VPS. A backup on the same disk is not disaster recovery. Test restoration in a
separate disposable environment before relying on backups.

Do not use `docker compose down -v`, `docker volume prune`, or delete
`data/postgres` / `data/storage` as routine troubleshooting. Those actions
can destroy persistent user data.

## Git hygiene

`.gitignore` excludes `.env` files, production bind-mounted `data/`, and
`backups/`, while explicitly allowing `.env.production.example` to be tracked.
The real `deploy/.env.production` must remain private.

## Validation boundary

This archive was reviewed locally. The production image build and isolated
container/database test were completed separately; no production Compose
stack was deployed, and no firewall, DNS, certificate, or VPS changes were
made. The revised backup script has not been executed against a live
production deployment.
