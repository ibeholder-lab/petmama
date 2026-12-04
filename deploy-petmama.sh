#!/usr/bin/env bash

set -Eeuo pipefail

# ============================================================
# Petmama site deploy
#
# SOURCE OF TRUTH:
#   TEST /opt/petmama
#
# TARGET:
#   PROD petmama-prod:/opt/petmama
#
# PM2:
#   site
#
# PROD is runtime only.
# Git state on PROD is intentionally ignored.
# ============================================================

SOURCE_DIR="/opt/petmama"

PROD_HOST="petmama-prod"
PROD_DIR="/opt/petmama"
PM2_PROCESS="site"

PROD_NVM_DIR="/home/petmama/.nvm"
PROD_NODE_BIN="/home/petmama/.nvm/versions/node/v24.18.0/bin"

HEALTH_URL="http://127.0.0.1:3000/"

REMOTE_DEPLOY_ROOT="/home/petmama/.petmama-deploy/site"
REMOTE_STAGING="${REMOTE_DEPLOY_ROOT}/staging"
REMOTE_BACKUPS="${REMOTE_DEPLOY_ROOT}/backups"

WAIT_ONLINE_SECONDS=30
WAIT_HTTP_SECONDS=30
LOG_OBSERVE_SECONDS=15

DRY_RUN=0
YES=0
ALLOW_SOURCE_DIRTY=0

DEPLOY_ID="petmama-site-$(date '+%Y%m%d-%H%M%S')"

RUNTIME_FILES=(
    "client-reviews.js"
    "nannies-cache.js"
    "public-reviews.js"
)

log() {
    printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

warn() {
    printf '[%s] WARNING: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >&2
}

die() {
    printf '[%s] ERROR: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >&2
    exit 1
}

usage() {
    cat <<USAGE
Usage:
  $0 [--dry-run] [--yes] [--allow-source-dirty]

Options:
  --dry-run
      Perform audit and show TEST -> PROD runtime differences.
      PROD files are not changed and PM2 is not restarted.

  --yes
      Skip interactive DEPLOY confirmation.

  --allow-source-dirty
      Allow deployment from dirty TEST Git tree.

  -h, --help
      Show this help.
USAGE
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --dry-run)
            DRY_RUN=1
            ;;
        --yes)
            YES=1
            ;;
        --allow-source-dirty)
            ALLOW_SOURCE_DIRTY=1
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            die "Unknown argument: $1"
            ;;
    esac
    shift
done

cd "$SOURCE_DIR"

log "Deploy ID: $DEPLOY_ID"
log "Source: TEST:$SOURCE_DIR"
log "Target: $PROD_HOST:$PROD_DIR"
log "PM2 process: $PM2_PROCESS"
log "Health URL: $HEALTH_URL"

# ============================================================
# TEST PRE-FLIGHT
# ============================================================

command -v git >/dev/null 2>&1 ||
    die "git not found on TEST"

command -v node >/dev/null 2>&1 ||
    die "node not found on TEST"

command -v npm >/dev/null 2>&1 ||
    die "npm not found on TEST"

command -v rsync >/dev/null 2>&1 ||
    die "rsync not found on TEST"

command -v ssh >/dev/null 2>&1 ||
    die "ssh not found on TEST"

command -v curl >/dev/null 2>&1 ||
    die "curl not found on TEST"

[[ -f app.js ]] ||
    die "$SOURCE_DIR/app.js not found"

[[ -f package.json ]] ||
    die "$SOURCE_DIR/package.json not found"

log "TEST: node=$(node --version), npm=$(npm --version)"

node --check app.js

for file in "${RUNTIME_FILES[@]}"; do
    [[ -f "$file" ]] ||
        die "TEST runtime dependency missing: $file"

    node --check "$file"
done

log "TEST: Node syntax checks passed"

if ! node - <<'NODE'
require.resolve('./client-reviews');
require.resolve('./nannies-cache');
require.resolve('./public-reviews');
console.log('TEST: local runtime dependencies resolve');
NODE
then
    die "TEST local runtime dependencies cannot be resolved"
fi

TEST_HEAD="$(git rev-parse --short=12 HEAD)"

log "TEST git HEAD: $TEST_HEAD"

GIT_STATUS="$(git status --short)"

if [[ -n "$GIT_STATUS" ]]; then
    warn "TEST git working tree is dirty:"
    printf '%s\n' "$GIT_STATUS"

    if [[ "$ALLOW_SOURCE_DIRTY" -ne 1 ]]; then
        die "Refusing to deploy dirty TEST tree. Commit it first or use --allow-source-dirty intentionally."
    fi

    warn "Dirty TEST tree explicitly allowed."
else
    log "TEST git working tree: clean"
fi

# ============================================================
# TEST AUTOMATED TESTS
# ============================================================

HAS_REAL_TEST="$(
node - <<'NODE'
const fs = require('fs');

try {
    const p = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    const script = p.scripts && p.scripts.test;

    if (
        script &&
        !/no test specified/i.test(script) &&
        !/^echo\b.*exit 1/.test(script)
    ) {
        process.stdout.write('yes');
    } else {
        process.stdout.write('no');
    }
} catch {
    process.stdout.write('no');
}
NODE
)"

if [[ "$HAS_REAL_TEST" == "yes" ]]; then
    log "TEST: running npm test"
    npm test
    log "TEST: npm test passed"
else
    warn "TEST: no real npm test script configured; skipping npm test"
fi

# ============================================================
# TEST HTTP CHECK
# ============================================================

log "TEST: checking local site HTTP"

TEST_HTTP="$(
    curl \
        --silent \
        --show-error \
        --output /dev/null \
        --write-out '%{http_code}' \
        --max-time 10 \
        http://127.0.0.1:3000/ \
        || true
)"

if [[ "$TEST_HTTP" != "200" ]]; then
    die "TEST site returned HTTP $TEST_HTTP from http://127.0.0.1:3000/"
fi

log "TEST HTTP check passed: $TEST_HTTP"

# ============================================================
# PROD READ-ONLY AUDIT
# ============================================================

log "PROD: checking SSH connectivity and runtime"

ssh \
    -o BatchMode=yes \
    -o ConnectTimeout=10 \
    "$PROD_HOST" \
    "PROD_DIR='$PROD_DIR' \
     PM2_PROCESS='$PM2_PROCESS' \
     HEALTH_URL='$HEALTH_URL' \
     PROD_NVM_DIR='$PROD_NVM_DIR' \
     PROD_NODE_BIN='$PROD_NODE_BIN' \
     bash -s" <<'REMOTE_AUDIT'

set -Eeuo pipefail

export NVM_DIR="$PROD_NVM_DIR"

if [[ -s "$NVM_DIR/nvm.sh" ]]; then
    source "$NVM_DIR/nvm.sh"
fi

export PATH="$PROD_NODE_BIN:$PATH"

command -v node >/dev/null 2>&1 || {
    echo "ERROR: node not found on PROD"
    exit 20
}

command -v npm >/dev/null 2>&1 || {
    echo "ERROR: npm not found on PROD"
    exit 21
}

command -v pm2 >/dev/null 2>&1 || {
    echo "ERROR: pm2 not found on PROD"
    exit 22
}

command -v rsync >/dev/null 2>&1 || {
    echo "ERROR: rsync not found on PROD"
    exit 23
}

command -v curl >/dev/null 2>&1 || {
    echo "ERROR: curl not found on PROD"
    exit 24
}

test -d "$PROD_DIR" || {
    echo "ERROR: PROD directory missing: $PROD_DIR"
    exit 25
}

test -f "$PROD_DIR/.env" || {
    echo "ERROR: PROD .env missing: $PROD_DIR/.env"
    exit 26
}

pm2 describe "$PM2_PROCESS" >/dev/null 2>&1 || {
    echo "ERROR: PM2 process not found: $PM2_PROCESS"
    exit 27
}

STATUS="$(
    pm2 jlist |
    PM2_PROCESS="$PM2_PROCESS" node -e '
        let data = "";

        process.stdin.on("data", d => data += d);

        process.stdin.on("end", () => {
            const list = JSON.parse(data);
            const p = list.find(
                x => x.name === process.env.PM2_PROCESS
            );

            process.stdout.write(
                p && p.pm2_env && p.pm2_env.status
                    ? p.pm2_env.status
                    : "unknown"
            );
        });
    '
)"

HTTP_CODE="$(
    curl \
        --silent \
        --show-error \
        --output /dev/null \
        --write-out '%{http_code}' \
        --max-time 10 \
        "$HEALTH_URL" \
        || true
)"

echo "PROD node=$(node --version) npm=$(npm --version) pm2=$(pm2 --version)"
echo "PROD PM2 status=$STATUS"
echo "PROD HTTP=$HTTP_CODE"
echo "PROD .env=present"

if [[ "$STATUS" != "online" ]]; then
    echo "WARNING: PROD site is not online before deploy."
    echo "Corrective deployment will still be allowed."
fi

if [[ "$HTTP_CODE" != "200" ]]; then
    echo "WARNING: PROD health URL currently returns HTTP $HTTP_CODE."
    echo "Corrective deployment will still be allowed."
fi

REMOTE_AUDIT

log "PROD read-only audit passed"

# ============================================================
# RSYNC EXCLUDES
# ============================================================

RSYNC_EXCLUDES=(
    "--exclude=.git/"
    "--exclude=.env"
    "--exclude=node_modules/"
    "--exclude=test/"
    "--exclude=coverage/"
    "--exclude=.backups/"
    "--exclude=*.log"
    "--exclude=*.before-*"
    "--exclude=deploy-petmama.sh"
)

# ============================================================
# SHOW TEST -> PROD CHANGES
# ============================================================

log "Calculating TEST -> PROD runtime changes"

rsync \
    -a \
    --delete \
    --dry-run \
    --itemize-changes \
    "${RSYNC_EXCLUDES[@]}" \
    "$SOURCE_DIR/" \
    "$PROD_HOST:$PROD_DIR/"

if [[ "$DRY_RUN" -eq 1 ]]; then
    log "DRY RUN completed successfully."
    log "No PROD runtime files were changed."
    log "PROD PM2 was not restarted."
    exit 0
fi

# ============================================================
# CONFIRMATION
# ============================================================

if [[ "$YES" -ne 1 ]]; then
    printf '\n'
    printf 'Deploy TEST Petmama site to PROD?\n'
    printf 'TEST HEAD: %s\n' "$TEST_HEAD"
    printf 'Target:    %s:%s\n' "$PROD_HOST" "$PROD_DIR"
    printf 'PM2:       %s\n' "$PM2_PROCESS"
    printf '\nType DEPLOY to continue: '

    read -r ANSWER

    if [[ "$ANSWER" != "DEPLOY" ]]; then
        die "Deploy cancelled."
    fi
fi

# ============================================================
# CREATE CLEAN STAGING
# ============================================================

log "Creating clean PROD staging directory"

ssh "$PROD_HOST" \
    "REMOTE_DEPLOY_ROOT='$REMOTE_DEPLOY_ROOT' \
     REMOTE_STAGING='$REMOTE_STAGING' \
     PROD_NVM_DIR='$PROD_NVM_DIR' \
     PROD_NODE_BIN='$PROD_NODE_BIN' \
     bash -s" <<'REMOTE_STAGE_INIT'

set -Eeuo pipefail

export NVM_DIR="$PROD_NVM_DIR"

if [[ -s "$NVM_DIR/nvm.sh" ]]; then
    source "$NVM_DIR/nvm.sh"
fi

export PATH="$PROD_NODE_BIN:$PATH"

mkdir -p "$REMOTE_DEPLOY_ROOT"
rm -rf "$REMOTE_STAGING"
mkdir -p "$REMOTE_STAGING"

REMOTE_STAGE_INIT

# ============================================================
# UPLOAD TEST RUNTIME TO STAGING
# ============================================================

log "Uploading TEST runtime to PROD staging"

rsync \
    -a \
    --delete \
    "${RSYNC_EXCLUDES[@]}" \
    "$SOURCE_DIR/" \
    "$PROD_HOST:$REMOTE_STAGING/"

# ============================================================
# VALIDATE STAGING BEFORE TOUCHING PROD
# ============================================================

log "Validating staging on PROD"

ssh "$PROD_HOST" \
    "REMOTE_STAGING='$REMOTE_STAGING' \
     PROD_NVM_DIR='$PROD_NVM_DIR' \
     PROD_NODE_BIN='$PROD_NODE_BIN' \
     bash -s" <<'REMOTE_STAGE_VALIDATE'

set -Eeuo pipefail

export NVM_DIR="$PROD_NVM_DIR"

if [[ -s "$NVM_DIR/nvm.sh" ]]; then
    source "$NVM_DIR/nvm.sh"
fi

export PATH="$PROD_NODE_BIN:$PATH"

cd "$REMOTE_STAGING"

test -f app.js || {
    echo "ERROR: staging app.js missing"
    exit 30
}

test -f package.json || {
    echo "ERROR: staging package.json missing"
    exit 31
}

for file in \
    client-reviews.js \
    nannies-cache.js \
    public-reviews.js
do
    test -f "$file" || {
        echo "ERROR: staging runtime dependency missing: $file"
        exit 32
    }

    node --check "$file"
done

node --check app.js

if ! node - <<'NODE'
require.resolve('./client-reviews');
require.resolve('./nannies-cache');
require.resolve('./public-reviews');
console.log('PROD staging: local runtime dependencies resolve');
NODE
then
    echo "ERROR: staging local runtime dependencies cannot be resolved"
    exit 33
fi

echo "PROD staging syntax/dependency checks passed"

REMOTE_STAGE_VALIDATE

log "Staging validation passed"

# ============================================================
# BACKUP + ACTIVATE + RESTART + HEALTH CHECK
# ============================================================

log "Starting protected PROD activation"

ssh "$PROD_HOST" \
    "PROD_DIR='$PROD_DIR' \
     PM2_PROCESS='$PM2_PROCESS' \
     HEALTH_URL='$HEALTH_URL' \
     PROD_NVM_DIR='$PROD_NVM_DIR' \
     PROD_NODE_BIN='$PROD_NODE_BIN' \
     REMOTE_STAGING='$REMOTE_STAGING' \
     REMOTE_BACKUPS='$REMOTE_BACKUPS' \
     DEPLOY_ID='$DEPLOY_ID' \
     WAIT_ONLINE_SECONDS='$WAIT_ONLINE_SECONDS' \
     WAIT_HTTP_SECONDS='$WAIT_HTTP_SECONDS' \
     LOG_OBSERVE_SECONDS='$LOG_OBSERVE_SECONDS' \
     bash -s" <<'REMOTE_DEPLOY'

set -Eeuo pipefail

export NVM_DIR="$PROD_NVM_DIR"

if [[ -s "$NVM_DIR/nvm.sh" ]]; then
    source "$NVM_DIR/nvm.sh"
fi

export PATH="$PROD_NODE_BIN:$PATH"

BACKUP_DIR="$REMOTE_BACKUPS/$DEPLOY_ID"

BACKUP_READY=0
ACTIVATION_STARTED=0
ROLLBACK_RUNNING=0

mkdir -p "$REMOTE_BACKUPS"

# ============================================================
# HELPERS
# ============================================================

pm2_status() {
    pm2 jlist |
    PM2_PROCESS="$PM2_PROCESS" node -e '
        let data = "";

        process.stdin.on("data", d => data += d);

        process.stdin.on("end", () => {
            const list = JSON.parse(data);
            const p = list.find(
                x => x.name === process.env.PM2_PROCESS
            );

            process.stdout.write(
                p && p.pm2_env && p.pm2_env.status
                    ? p.pm2_env.status
                    : "unknown"
            );
        });
    '
}

http_status() {
    curl \
        --silent \
        --show-error \
        --output /dev/null \
        --write-out '%{http_code}' \
        --max-time 5 \
        "$HEALTH_URL" \
        2>/dev/null \
        || true
}

# ============================================================
# ROLLBACK
# ============================================================

rollback() {
    local rc="${1:-1}"

    if [[ "$ROLLBACK_RUNNING" -eq 1 ]]; then
        exit "$rc"
    fi

    ROLLBACK_RUNNING=1
    trap - ERR INT TERM
    set +e

    echo "=============================================="
    echo "ROLLBACK STARTED"
    echo "=============================================="

    if [[ "$BACKUP_READY" -ne 1 ]]; then
        echo "ERROR: backup was not completed; automatic rollback unavailable."
        exit "$rc"
    fi

    if [[ "$ACTIVATION_STARTED" -ne 1 ]]; then
        echo "PROD activation had not started; runtime was not changed."
        exit "$rc"
    fi

    ENV_TMP=""

    if [[ -f "$PROD_DIR/.env" ]]; then
        ENV_TMP="$(mktemp)"
        cp -p "$PROD_DIR/.env" "$ENV_TMP"
    fi

    echo "Restoring files from:"
    echo "$BACKUP_DIR"

    rsync \
        -a \
        --delete \
        --exclude='.env' \
        --exclude='node_modules/' \
        "$BACKUP_DIR/" \
        "$PROD_DIR/"

    if [[ -n "$ENV_TMP" && -f "$ENV_TMP" ]]; then
        cp -p "$ENV_TMP" "$PROD_DIR/.env"
        rm -f "$ENV_TMP"
    fi

    cd "$PROD_DIR"

    echo "Restoring production dependencies..."

    if [[ -f package-lock.json ]]; then
        npm ci --omit=dev
    else
        npm install --omit=dev
    fi

    echo "Restarting rolled-back site..."

    pm2 restart "$PM2_PROCESS" || true

    sleep 5

    echo "=== PM2 after rollback ==="
    pm2 status "$PM2_PROCESS" || true

    echo "=== HTTP after rollback ==="
    echo "HTTP $(http_status)"

    echo "=== Recent logs after rollback ==="
    pm2 logs "$PM2_PROCESS" --lines 30 --nostream || true

    echo "=============================================="
    echo "ROLLBACK FINISHED"
    echo "=============================================="

    exit "$rc"
}

fail_deploy() {
    local message="$1"
    local rc="${2:-1}"

    echo "ERROR: $message"
    rollback "$rc"
}

unexpected_error() {
    local rc=$?

    echo "ERROR: unexpected command failure, exit=$rc"
    rollback "$rc"
}

trap unexpected_error ERR
trap 'fail_deploy "deployment interrupted" 130' INT TERM

# ============================================================
# BACKUP CURRENT PROD
# ============================================================

echo "Creating PROD backup:"
echo "$BACKUP_DIR"

mkdir -p "$BACKUP_DIR"

rsync \
    -a \
    --delete \
    --exclude='.env' \
    --exclude='node_modules/' \
    "$PROD_DIR/" \
    "$BACKUP_DIR/"

BACKUP_READY=1

echo "PROD backup completed."

# ============================================================
# RECORD CURRENT PM2 LOG POSITIONS
# ============================================================

OUT_LOG="$(
    pm2 jlist |
    PM2_PROCESS="$PM2_PROCESS" node -e '
        let data = "";

        process.stdin.on("data", d => data += d);

        process.stdin.on("end", () => {
            const list = JSON.parse(data);
            const p = list.find(
                x => x.name === process.env.PM2_PROCESS
            );

            process.stdout.write(
                p && p.pm2_env && p.pm2_env.pm_out_log_path
                    ? p.pm2_env.pm_out_log_path
                    : ""
            );
        });
    '
)"

ERR_LOG="$(
    pm2 jlist |
    PM2_PROCESS="$PM2_PROCESS" node -e '
        let data = "";

        process.stdin.on("data", d => data += d);

        process.stdin.on("end", () => {
            const list = JSON.parse(data);
            const p = list.find(
                x => x.name === process.env.PM2_PROCESS
            );

            process.stdout.write(
                p && p.pm2_env && p.pm2_env.pm_err_log_path
                    ? p.pm2_env.pm_err_log_path
                    : ""
            );
        });
    '
)"

OUT_SIZE=0
ERR_SIZE=0

if [[ -n "$OUT_LOG" && -f "$OUT_LOG" ]]; then
    OUT_SIZE="$(wc -c < "$OUT_LOG")"
fi

if [[ -n "$ERR_LOG" && -f "$ERR_LOG" ]]; then
    ERR_SIZE="$(wc -c < "$ERR_LOG")"
fi

# ============================================================
# ACTIVATE STAGING
# ============================================================

ACTIVATION_STARTED=1

echo "Activating staging..."

ENV_TMP="$(mktemp)"

cp -p "$PROD_DIR/.env" "$ENV_TMP"

rsync \
    -a \
    --delete \
    --exclude='.env' \
    --exclude='node_modules/' \
    "$REMOTE_STAGING/" \
    "$PROD_DIR/"

cp -p "$ENV_TMP" "$PROD_DIR/.env"
rm -f "$ENV_TMP"

cd "$PROD_DIR"

if ! node --check app.js; then
    fail_deploy "app.js syntax check failed after activation" 50
fi

for file in \
    client-reviews.js \
    nannies-cache.js \
    public-reviews.js
do
    if [[ ! -f "$file" ]]; then
        fail_deploy "runtime dependency missing after activation: $file" 51
    fi

    if ! node --check "$file"; then
        fail_deploy "syntax check failed after activation: $file" 52
    fi
done

# IMPORTANT:
# Keep the shell condition outside the heredoc.
# The previous version accidentally put fail_deploy into JavaScript.
if ! node - <<'NODE'
require.resolve('./client-reviews');
require.resolve('./nannies-cache');
require.resolve('./public-reviews');
console.log('PROD runtime: local runtime dependencies resolve');
NODE
then
    fail_deploy "local runtime dependencies cannot be resolved after activation" 53
fi

echo "PROD runtime syntax/dependency checks passed"

# ============================================================
# INSTALL PRODUCTION DEPENDENCIES
# ============================================================

echo "Installing production dependencies..."

if [[ -f package-lock.json ]]; then
    if ! npm ci --omit=dev; then
        fail_deploy "npm ci failed" 54
    fi
else
    if ! npm install --omit=dev; then
        fail_deploy "npm install failed" 55
    fi
fi

# ============================================================
# PM2 RESTART
# ============================================================

echo "Restarting PM2 process: $PM2_PROCESS"

if ! pm2 restart "$PM2_PROCESS"; then
    fail_deploy "PM2 restart failed" 56
fi

# ============================================================
# WAIT FOR PM2 ONLINE
# ============================================================

echo "Waiting for PM2 process to become online..."

ONLINE=0

for ((i=1; i<=WAIT_ONLINE_SECONDS; i++)); do
    STATUS="$(pm2_status)"

    if [[ "$STATUS" == "online" ]]; then
        ONLINE=1
        break
    fi

    sleep 1
done

if [[ "$ONLINE" -ne 1 ]]; then
    pm2 status "$PM2_PROCESS" || true
    fail_deploy "PM2 process did not become online" 57
fi

echo "PM2 process is online."

# ============================================================
# WAIT FOR HTTP 200
# ============================================================

echo "Waiting for HTTP health check..."

HTTP_OK=0
LAST_HTTP=""

for ((i=1; i<=WAIT_HTTP_SECONDS; i++)); do
    LAST_HTTP="$(http_status)"

    if [[ "$LAST_HTTP" == "200" ]]; then
        HTTP_OK=1
        break
    fi

    sleep 1
done

if [[ "$HTTP_OK" -ne 1 ]]; then
    fail_deploy "site did not return HTTP 200; last status=$LAST_HTTP" 58
fi

echo "HTTP health check passed: $LAST_HTTP"

# ============================================================
# OBSERVE ONLY FRESH LOG OUTPUT
# ============================================================

echo "Observing fresh logs for ${LOG_OBSERVE_SECONDS}s..."

sleep "$LOG_OBSERVE_SECONDS"

TMP_LOG="$(mktemp)"

if [[ -n "$OUT_LOG" && -f "$OUT_LOG" ]]; then
    CURRENT_OUT_SIZE="$(wc -c < "$OUT_LOG")"

    if (( CURRENT_OUT_SIZE > OUT_SIZE )); then
        tail -c "+$((OUT_SIZE + 1))" "$OUT_LOG" >> "$TMP_LOG" || true
    fi
fi

if [[ -n "$ERR_LOG" && -f "$ERR_LOG" ]]; then
    CURRENT_ERR_SIZE="$(wc -c < "$ERR_LOG")"

    if (( CURRENT_ERR_SIZE > ERR_SIZE )); then
        tail -c "+$((ERR_SIZE + 1))" "$ERR_LOG" >> "$TMP_LOG" || true
    fi
fi

echo "=== Fresh site logs ==="

if [[ -s "$TMP_LOG" ]]; then
    cat "$TMP_LOG"
else
    echo "(no new log output)"
fi

# ============================================================
# ERROR DETECTION
# ============================================================

ERROR_PATTERN='SyntaxError|ReferenceError|TypeError|MODULE_NOT_FOUND|Cannot find module|UnhandledPromiseRejection|uncaughtException|ECONNREFUSED|EADDRINUSE|ERR_MODULE_NOT_FOUND|FATAL'

if grep -Eiq "$ERROR_PATTERN" "$TMP_LOG"; then
    rm -f "$TMP_LOG"
    fail_deploy "suspicious error detected in fresh site logs" 59
fi

rm -f "$TMP_LOG"

# ============================================================
# FINAL PM2 + HTTP CHECK
# ============================================================

FINAL_STATUS="$(pm2_status)"
FINAL_HTTP="$(http_status)"

if [[ "$FINAL_STATUS" != "online" ]]; then
    fail_deploy "final PM2 status is $FINAL_STATUS" 60
fi

if [[ "$FINAL_HTTP" != "200" ]]; then
    fail_deploy "final HTTP status is $FINAL_HTTP" 61
fi

# ============================================================
# SUCCESS
# ============================================================

trap - ERR INT TERM

echo "PROD final PM2 status=$FINAL_STATUS"
echo "PROD final HTTP=$FINAL_HTTP"
echo "PROD backup=$BACKUP_DIR"
echo "Deploy completed successfully."

REMOTE_DEPLOY

log "=============================================="
log "DEPLOY SUCCESSFUL"
log "TEST HEAD: $TEST_HEAD"
log "Deploy ID: $DEPLOY_ID"
log "PROD: $PROD_HOST:$PROD_DIR"
log "PM2: $PM2_PROCESS online"
log "HTTP: 200"
log "=============================================="
