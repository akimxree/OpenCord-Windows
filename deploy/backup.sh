#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

ENV_FILE="deploy/.env.production"
COMPOSE_FILE="deploy/compose.production.yml"
BACKUP_ROOT="$ROOT_DIR/backups"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE. Create it from .env.production.example first." >&2
  exit 1
fi

for cmd in docker tar sha256sum; do
  command -v "$cmd" >/dev/null 2>&1 || {
    echo "$cmd is required." >&2
    exit 1
  }
done

COMPOSE=(docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE")
"${COMPOSE[@]}" config --quiet

for dir in data/storage data/caddy_data data/caddy_config; do
  [[ -d "$ROOT_DIR/$dir" ]] || {
    echo "Required data directory is missing: $dir" >&2
    exit 1
  }
done

"${COMPOSE[@]}" exec -T postgres sh -c \
  'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null'

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_ROOT"
chmod 700 "$BACKUP_ROOT"
STAGE="$(mktemp -d "$BACKUP_ROOT/.${STAMP}.tmp.XXXXXX")"
DEST="$BACKUP_ROOT/$STAMP"
BACKEND_STOPPED_BY_SCRIPT=false

restart_backend() {
  if [[ "$BACKEND_STOPPED_BY_SCRIPT" == true ]]; then
    echo "Restarting backend..." >&2
    # Do not clear the flag unless Docker confirms the start command succeeded.
    # This allows the EXIT trap to retry if the first restart attempt fails.
    if ! "${COMPOSE[@]}" start backend; then
      echo "ERROR: backend restart command failed." >&2
      return 1
    fi
    BACKEND_STOPPED_BY_SCRIPT=false
  fi
}

cleanup() {
  local status=$?
  trap - EXIT INT TERM

  if [[ "$BACKEND_STOPPED_BY_SCRIPT" == true ]]; then
    if ! restart_backend; then
      echo "ERROR: backend may still be stopped; inspect Docker and start it manually." >&2
      status=1
    fi
  fi

  if [[ -n "${STAGE:-}" && -d "$STAGE" ]]; then
    rm -rf -- "$STAGE" || status=1
  fi

  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Pause writes so the DB dump and attachment archive describe one consistent point.
BACKEND_ID="$("${COMPOSE[@]}" ps -q backend)"
if [[ -n "$BACKEND_ID" ]]; then
  BACKEND_RUNNING="$(docker inspect --format '{{.State.Running}}' "$BACKEND_ID")"
  if [[ "$BACKEND_RUNNING" == true ]]; then
    # Set the recovery flag before stop: even a partially successful stop
    # must be followed by a start attempt during cleanup.
    BACKEND_STOPPED_BY_SCRIPT=true
    "${COMPOSE[@]}" stop -t 30 backend
  fi
fi

"${COMPOSE[@]}" exec -T postgres sh -c \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > "$STAGE/opencord-postgres.dump"
test -s "$STAGE/opencord-postgres.dump"

tar -czf "$STAGE/opencord-storage.tar.gz" -C "$ROOT_DIR/data" storage
tar -czf "$STAGE/opencord-caddy.tar.gz" -C "$ROOT_DIR/data" caddy_data caddy_config
tar -tzf "$STAGE/opencord-storage.tar.gz" >/dev/null
tar -tzf "$STAGE/opencord-caddy.tar.gz" >/dev/null

(
  cd "$STAGE"
  sha256sum opencord-postgres.dump opencord-storage.tar.gz opencord-caddy.tar.gz \
    > SHA256SUMS
  sha256sum --check SHA256SUMS
)

restart_backend

if [[ -e "$DEST" ]]; then
  echo "Backup destination already exists: $DEST" >&2
  exit 1
fi

chmod -R go-rwx "$STAGE"
mv -- "$STAGE" "$DEST"
STAGE=""

echo "Backup completed: $DEST"
echo "Copy this directory off the VPS and protect it as sensitive data."
echo "It contains private messages' database records, attachments, and Caddy state."
