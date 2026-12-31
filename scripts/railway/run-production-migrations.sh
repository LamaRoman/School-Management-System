#!/usr/bin/env bash
set -euo pipefail

# The only allowed remote target is the existing production environment.
# A workflow dispatch, reviewed SHA, verified backup and role identities must
# be supplied explicitly. This preflight is safe to execute without tokens.
: "${RAILWAY_PROJECT_ID:?}"
: "${RAILWAY_ENVIRONMENT_ID:?}"
: "${RAILWAY_API_SERVICE_ID:?}"
: "${GITHUB_SHA:?}"
: "${GITHUB_EVENT_NAME:?}"
: "${GITHUB_REF:?}"
: "${REVIEWED_SHA:?}"
: "${RELEASE_CONFIRMATION:?}"
: "${VERIFIED_BACKUP_SHA256:?}"
: "${EXPECTED_DATABASE:?}"
: "${APP_ROLE:?}"
: "${PURGE_ROLE:?}"

[[ "$RAILWAY_PROJECT_ID" == e05140a0-5117-4858-af73-cb2da2c2bd96 &&
   "$RAILWAY_ENVIRONMENT_ID" == 01160d1e-4b34-41cb-8e91-90cce80bf61c &&
   "$RAILWAY_API_SERVICE_ID" == 9b4b0536-1c94-40ed-a5ff-223979c249e9 ]] ||
   { echo "Unexpected Railway target." >&2; exit 1; }
[[ "$GITHUB_EVENT_NAME" == workflow_dispatch && "$GITHUB_REF" == refs/heads/main &&
   "$RELEASE_CONFIRMATION" == 'APPLY VERIFIED PRODUCTION MIGRATIONS' ]] ||
   { echo "Explicit production authorization required." >&2; exit 1; }
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ && "$REVIEWED_SHA" == "$GITHUB_SHA" &&
   "$VERIFIED_BACKUP_SHA256" =~ ^[0-9a-f]{64}$ &&
   ! "$VERIFIED_BACKUP_SHA256" =~ ^0+$ ]] ||
   { echo "Reviewed SHA and verified backup checksum required." >&2; exit 1; }
[[ "$EXPECTED_DATABASE" =~ ^[A-Za-z_][A-Za-z0-9_-]{0,62}$ &&
   "$APP_ROLE" =~ ^[A-Za-z_][A-Za-z0-9_-]{0,62}$ &&
   "$PURGE_ROLE" =~ ^[A-Za-z_][A-Za-z0-9_-]{0,62}$ &&
   "$APP_ROLE" != "$PURGE_ROLE" ]] ||
   { echo "Distinct explicit database and role identifiers required." >&2; exit 1; }
[[ ! "$EXPECTED_DATABASE" =~ [Ss][Tt][Aa][Gg] && ! "$APP_ROLE" =~ [Ss][Tt][Aa][Gg] && ! "$PURGE_ROLE" =~ [Ss][Tt][Aa][Gg] &&
   "$APP_ROLE" != postgres && "$PURGE_ROLE" != postgres ]] ||
   { echo "Unsafe production role/database identifiers." >&2; exit 1; }

if [[ "${1:-}" == --check-inputs ]]; then
  echo 'Manual release request inputs validated (offline only).'
  exit 0
fi
[[ $# == 0 ]] || { echo "Unexpected argument." >&2; exit 1; }
: "${RAILWAY_TOKEN:?Missing the production migration project token}"

scope=(--project "$RAILWAY_PROJECT_ID" --environment "$RAILWAY_ENVIRONMENT_ID")
# Verify the live scope before starting the private owner sandbox. Extract only
# identity metadata and never print connection URLs or deployment variables.
railway status "${scope[@]}" --json | jq -e \
  --arg env "$RAILWAY_ENVIRONMENT_ID" --arg api "$RAILWAY_API_SERVICE_ID" '
  [.environments.edges[].node | select(.id == $env and (.name|ascii_downcase) == "production")] as $target |
  ($target|length)==1 and (.environments.edges|length)==1 and
  ([$target[0].serviceInstances.edges[].node | select(.serviceId == $api and .serviceName == "api")]|length)==1 and
  ([$target[0].serviceInstances.edges[].node | select(.serviceName == "Postgres")]|length)==1
  ' >/dev/null

# Prevent a stale dispatch from migrating after main has advanced.
main_sha="$(git ls-remote --exit-code origin refs/heads/main | cut -f1)"
[[ "$main_sha" == "$GITHUB_SHA" ]] || { echo "Main advanced. Re-review before migration." >&2; exit 1; }

sandbox_id=''
cleanup() {
  local result=$?
  trap - EXIT
  if [[ -n "$sandbox_id" ]] && ! railway sandbox destroy "${scope[@]}" --id "$sandbox_id"; then
    echo "Sandbox removal failed. Its idle timeout will remove it." >&2
    if [[ "$result" == 0 ]]; then result=1; fi
  fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Owner credential resolves only in this short-lived private-network sandbox.
sandbox_id="$(railway sandbox create "${scope[@]}" --private-network --idle-timeout-minutes 5 \
  --variable 'DATABASE_URL=${{Postgres.DATABASE_URL}}' \
  --variable 'APP_DATABASE_URL=${{api.DATABASE_URL}}' \
  --variable 'PURGE_DATABASE_URL=${{api.SCHOOL_PURGE_DATABASE_URL}}' --json |
  jq -er '(.id // .sandbox.id) | select(type == "string" and length > 0)')"

# Both preflight and the explicit release grants are required even if Prisma
# reports no pending migrations (e.g. retry after a grant failure).
railway sandbox exec "${scope[@]}" --id "$sandbox_id" --timeout 720 -- bash -euo pipefail -c '
  schema_url="$DATABASE_URL"
  # These credentials resolve only inside the private sandbox. Never print or
  # transfer them. Verify that actual API/purge settings target the exact same
  # endpoint/schema and the two reviewed restricted identities.
  node -e "try{const urls=[process.env.DATABASE_URL,process.env.APP_DATABASE_URL,process.env.PURGE_DATABASE_URL].map(x=>new URL(x));const [owner,app,purge]=urls;const same=(a,b)=>(a.searchParams.get(\"host\")||a.hostname)===(b.searchParams.get(\"host\")||b.hostname)&&(a.port||\"5432\")===(b.port||\"5432\")&&a.pathname===b.pathname&&(a.searchParams.get(\"schema\")||\"public\")===(b.searchParams.get(\"schema\")||\"public\");if(!owner.hostname.endsWith(\".railway.internal\")||!same(owner,app)||!same(owner,purge)||decodeURIComponent(owner.pathname.slice(1))!==process.argv[1]||decodeURIComponent(app.username)!==process.argv[2]||decodeURIComponent(purge.username)!==process.argv[3]||owner.username===app.username||owner.username===purge.username)process.exit(1)}catch{process.exit(1)}" "$2" "$3" "$4"
  unset DATABASE_URL APP_DATABASE_URL PURGE_DATABASE_URL
  repo="$(mktemp -d)"
  cd "$repo"
  git init --quiet
  git fetch --quiet --depth=1 https://github.com/LamaRoman/School-Management-System.git "$1"
  test "$(git rev-parse FETCH_HEAD)" = "$1"
  git checkout --quiet --detach FETCH_HEAD
  test "$(git ls-remote --exit-code https://github.com/LamaRoman/School-Management-System.git refs/heads/main | cut -f1)" = "$1"
  cd backend
  # Install a compatible PostgreSQL client in sandbox, not the database service.
  if ! command -v psql >/dev/null; then
    apt-get update -qq
    apt-get install -y -qq postgresql-client >/dev/null
  fi
  PUPPETEER_SKIP_DOWNLOAD=true npm ci --no-audit --no-fund
  test "$(psql -X "$schema_url" -Atc "SELECT current_database()")" = "$2"
  # Schema-owner database and both restricted roles must be verified BEFORE
  # migrations. Fail closed; never provision or elevate a runtime role here.
  DATABASE_URL="$schema_url" node scripts/verify-migrations.cjs --prepare
  psql -X "$schema_url" -v ON_ERROR_STOP=1 -v expected_db="$2" -v app_role="$3" -v purge_role="$4" -f scripts/fee-notice-rls/release-role-preflight.sql
  DATABASE_URL="$schema_url" npm run migrate:prod
  psql -X "$schema_url" -v expected_db="$2" -v app_role="$3" -v purge_role="$4" -f scripts/fee-notice-rls/grant-release-20261229.sql
  psql -X "$schema_url" -v ON_ERROR_STOP=1 -v app_role="$3" -v purge_role="$4" -f scripts/fee-notice-rls/grant-student-refund-credit.sql
  DATABASE_URL="$schema_url" node scripts/verify-migrations.cjs
  # Run the release verifier as the exact restricted application user without
  # exposing its password or acquiring a separate application credential.
  psql -X "$schema_url" -v ON_ERROR_STOP=1 -v app_role="$3" -v purge_role="$4" -f scripts/fee-notice-rls/release-role-postcheck.sql
' migration "$GITHUB_SHA" "$EXPECTED_DATABASE" "$APP_ROLE" "$PURGE_ROLE"
