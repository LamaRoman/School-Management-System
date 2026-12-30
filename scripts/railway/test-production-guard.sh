#!/usr/bin/env bash
# Offline test: never creates a Railway sandbox or connects to any database.
set -euo pipefail
cd "$(dirname "$0")"
runner="$PWD/run-production-migrations.sh"
SHA="$(printf '%040d' 1)"
BACKUP="$(printf '%064d' 2)"
common=(PATH=/usr/bin:/bin RAILWAY_PROJECT_ID=e05140a0-5117-4858-af73-cb2da2c2bd96
 RAILWAY_ENVIRONMENT_ID=01160d1e-4b34-41cb-8e91-90cce80bf61c
 RAILWAY_API_SERVICE_ID=9b4b0536-1c94-40ed-a5ff-223979c249e9
 GITHUB_SHA="$SHA" REVIEWED_SHA="$SHA" GITHUB_EVENT_NAME=workflow_dispatch GITHUB_REF=refs/heads/main
 "RELEASE_CONFIRMATION=APPLY VERIFIED PRODUCTION MIGRATIONS" VERIFIED_BACKUP_SHA256="$BACKUP"
 EXPECTED_DATABASE=verified_test_database APP_ROLE=verified_app_role PURGE_ROLE=verified_purge_role)
env -i "${common[@]}" bash "$runner" --check-inputs
test_count=1
reject() {
  if env -i "${common[@]}" "$@" bash "$runner" --check-inputs >/dev/null 2>&1; then
    echo "Unsafe request accepted: $1" >&2; exit 1
  fi
  test_count=$((test_count+1))
}
reject GITHUB_EVENT_NAME=push
reject GITHUB_REF=refs/heads/feature
reject "RELEASE_CONFIRMATION=missing"
reject REVIEWED_SHA=incorrect
reject VERIFIED_BACKUP_SHA256=bad
reject "VERIFIED_BACKUP_SHA256=$(printf '%064d' 0)"
reject RAILWAY_ENVIRONMENT_ID=4d6e2f57-6064-439e-8562-3b6424f7c3ef
reject RAILWAY_PROJECT_ID=unexpected
reject RAILWAY_API_SERVICE_ID=unexpected
reject EXPECTED_DATABASE=staging
reject APP_ROLE=postgres
reject APP_ROLE=verified_purge_role
reject PURGE_ROLE=verified_app_role
reject 'APP_ROLE=bad;role'
reject EXPECTED_DATABASE=
# Executing without --check-inputs and without a token must never reach Railway.
if env -i "${common[@]}" bash "$runner" >/dev/null 2>&1; then
  echo 'Missing token accepted' >&2; exit 1
fi
test_count=$((test_count+1))
echo "Offline production release safeguards: $test_count passed."
