#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_SCRIPT="$(cd "$SCRIPT_DIR/.." && pwd)/backup.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "PASS: $*"; }

make_fixture() {
  local name="$1" initial_running="$2" dir
  dir="$TMP/$name"
  mkdir -p "$dir/project/deploy" "$dir/project/data/storage" \
    "$dir/project/data/caddy_data" "$dir/project/data/caddy_config" \
    "$dir/bin" "$dir/state"
  cp "$SOURCE_SCRIPT" "$dir/project/deploy/backup.sh"
  printf 'test-only\n' > "$dir/project/deploy/.env.production"
  printf 'services: {}\n' > "$dir/project/deploy/compose.production.yml"
  printf 'attachment-fixture\n' > "$dir/project/data/storage/test-attachment.bin"
  printf 'caddy-data\n' > "$dir/project/data/caddy_data/test.txt"
  printf 'caddy-config\n' > "$dir/project/data/caddy_config/test.txt"
  printf '%s\n' "$initial_running" > "$dir/state/backend_running"
  printf 'yes\n' > "$dir/state/backend_exists"
  printf '0\n' > "$dir/state/start_failures_left"

  cat > "$dir/bin/docker" <<'DOCKER'
#!/usr/bin/env bash
set -Eeuo pipefail
STATE="${FAKE_STATE:?}"
ARGS="$*"
if [[ "$1" == "inspect" ]]; then
  cat "$STATE/backend_running"
  exit 0
fi
if [[ "$1" != "compose" ]]; then
  echo "unexpected docker invocation: $ARGS" >&2
  exit 90
fi
case "$ARGS" in
  *" config --quiet") exit 0 ;;
  *" exec -T postgres sh -c pg_isready"*) exit 0 ;;
  *" ps -q backend")
    if [[ "$(cat "$STATE/backend_exists")" == yes ]]; then
      echo "fake-backend-container"
    fi
    exit 0
    ;;
  *" stop -t 30 backend")
    echo stop >> "$STATE/actions"
    printf 'false\n' > "$STATE/backend_running"
    exit 0
    ;;
  *" exec -T postgres sh -c pg_dump"*)
    if [[ "${FAKE_DUMP_FAIL:-0}" == 1 ]]; then
      echo "simulated pg_dump failure" >&2
      exit 42
    fi
    printf 'FAKE-POSTGRES-DUMP\n'
    exit 0
    ;;
  *" start backend")
    echo start >> "$STATE/actions"
    LEFT="$(cat "$STATE/start_failures_left")"
    if [[ "$LEFT" -gt 0 ]]; then
      printf '%s\n' "$((LEFT - 1))" > "$STATE/start_failures_left"
      echo "simulated backend start failure" >&2
      exit 43
    fi
    printf 'true\n' > "$STATE/backend_running"
    exit 0
    ;;
  *)
    echo "unexpected compose invocation: $ARGS" >&2
    exit 91
    ;;
esac
DOCKER
  chmod +x "$dir/bin/docker"
  printf '%s\n' "$dir"
}

run_success_case() {
  local dir backup_dir
  dir="$(make_fixture success true)"
  PATH="$dir/bin:$PATH" FAKE_STATE="$dir/state" \
    bash "$dir/project/deploy/backup.sh" >/dev/null
  [[ "$(cat "$dir/state/backend_running")" == true ]] || fail "backend not running after successful backup"
  backup_dir="$(find "$dir/project/backups" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  [[ -n "$backup_dir" ]] || fail "published backup directory missing"
  [[ -s "$backup_dir/opencord-postgres.dump" ]] || fail "dump missing"
  (cd "$backup_dir" && sha256sum --check SHA256SUMS >/dev/null) || fail "checksums failed"
  tar -tzf "$backup_dir/opencord-storage.tar.gz" | grep -q 'test-attachment.bin' || fail "attachment missing"
  pass "running backend is paused, backed up, and restarted"
}

run_stopped_case() {
  local dir
  dir="$(make_fixture stopped false)"
  PATH="$dir/bin:$PATH" FAKE_STATE="$dir/state" \
    bash "$dir/project/deploy/backup.sh" >/dev/null
  [[ "$(cat "$dir/state/backend_running")" == false ]] || fail "script changed initially stopped backend state"
  [[ ! -f "$dir/state/actions" ]] || fail "script unexpectedly stopped/started backend"
  pass "initially stopped backend remains stopped"
}

run_dump_failure_case() {
  local dir status
  dir="$(make_fixture dump-failure true)"
  set +e
  PATH="$dir/bin:$PATH" FAKE_STATE="$dir/state" FAKE_DUMP_FAIL=1 \
    bash "$dir/project/deploy/backup.sh" >/dev/null 2>&1
  status=$?
  set -e
  [[ "$status" -ne 0 ]] || fail "simulated dump failure unexpectedly succeeded"
  [[ "$(cat "$dir/state/backend_running")" == true ]] || fail "backend was not restarted after dump failure"
  if find "$dir/project/backups" -mindepth 1 -maxdepth 1 -type d | grep -q .; then
    fail "failed backup was published"
  fi
  pass "backend is restarted and partial backup removed after dump failure"
}

run_restart_retry_case() {
  local dir status
  dir="$(make_fixture restart-retry true)"
  printf '1\n' > "$dir/state/start_failures_left"
  set +e
  PATH="$dir/bin:$PATH" FAKE_STATE="$dir/state" \
    bash "$dir/project/deploy/backup.sh" >/dev/null 2>&1
  status=$?
  set -e
  [[ "$status" -ne 0 ]] || fail "first restart failure should fail the backup operation"
  [[ "$(cat "$dir/state/backend_running")" == true ]] || fail "EXIT cleanup did not retry backend start"
  pass "failed restart is retried by EXIT cleanup"
}

run_success_case
run_stopped_case
run_dump_failure_case
run_restart_retry_case
echo "All backup-script safety tests passed."
