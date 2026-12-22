# OpenCord Stage 13B — migration package preparation

Adds `deploy/migration/prepare_migration.ps1`.

## What it does

- Reads the existing local `opencord-postgres` container.
- Refuses to run if TCP port 3000 has a listener. Stop the local OpenCord backend with Ctrl+C first; the script never kills a process.
- Reads only the database name and username from the container (not the password).
- Inventories users, messages, attachments, conversations, members, sessions, and SQLx migrations.
- Verifies every attachment row maps to exactly one file in `storage/`, with matching size; rejects extra files, missing files, nested paths, and unsafe storage keys.
- Creates a PostgreSQL 17 custom-format dump and a gzip storage archive.
- Writes `MIGRATION-MANIFEST.json` and SHA-256 checksums.
- Stores the package under `migration-out/<UTC timestamp>/`.

It does not stop or modify PostgreSQL, alter the source database, revoke source sessions, upload anything, or contact the VPS. It does not include `.env` files, passwords, tokens, Caddy state, or TLS certificates. The output contains private messages and attachments and must be treated as sensitive.

## Run (Windows PowerShell 5.1)

From the project root:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\deploy\migration\prepare_migration.ps1
```

Requirements:
- Docker Desktop running;
- `opencord-postgres` running;
- `storage/` present;
- Windows `tar.exe`;
- PowerShell permission to query local TCP listeners.

If the script reports a listener on port 3000, stop the OpenCord backend in its terminal with Ctrl+C, then rerun. Close the client too so no user-facing activity is in progress.

## Output

The generated `migration-out/<timestamp>/` folder contains:
- `opencord-postgres.dump`
- `opencord-storage.tar.gz`
- `MIGRATION-MANIFEST.json`
- `SHA256SUMS`

The script intentionally does not create a ZIP or upload the data. The next stage will add destination-side restore/verification instructions after the VPS operating system, SSH access, firewall, and target paths are confirmed.

Do not send the generated bundle here; it contains private conversations and attachments. Share only the printed counts and success/error messages.
