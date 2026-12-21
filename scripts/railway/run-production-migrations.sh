#!/usr/bin/env bash
set -euo pipefail

: "${RAILWAY_TOKEN:?Missing the production migration project token}"
: "${RAILWAY_PROJECT_ID:?}"
: "${RAILWAY_ENVIRONMENT_ID:?}"
: "${RAILWAY_API_SERVICE_ID:?}"
: "${GITHUB_SHA:?}"

if [[ ! "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]; then
    echo "Expected a Git commit SHA." >&2
    exit 1
fi

scope=(--project "$RAILWAY_PROJECT_ID" --environment "$RAILWAY_ENVIRONMENT_ID")
deployed_sha="$(railway deployment list "${scope[@]}" --service "$RAILWAY_API_SERVICE_ID" --limit 25 --json |
    jq -r '[.[] | select(.status == "SUCCESS")][0].meta.commitHash // empty')"

# Compare with the serving release. Comparing only with the previous push would
# miss a migration from a release that failed, was cancelled, or was skipped.
if [[ "$deployed_sha" =~ ^[0-9a-f]{40}$ ]] && git cat-file -e "$deployed_sha^{commit}" 2>/dev/null; then
    if git diff --quiet "$deployed_sha" "$GITHUB_SHA" -- backend/prisma/migrations; then
        echo "Production already serves this migration history. No sandbox started."
        exit 0
    else
        result=$?
        if [[ "$result" != 1 ]]; then
            exit "$result"
        fi
    fi
else
    echo "Could not identify the serving commit. Checking pending migrations directly."
fi

# Never start a migration from a workflow that was overtaken on main.
main_sha="$(git ls-remote --exit-code origin refs/heads/main | cut -f1)"
if [[ "$main_sha" != "$GITHUB_SHA" ]]; then
    echo "Main advanced. The newer release will check production migrations." >&2
    exit 1
fi

sandbox_id=''
cleanup() {
    result=$?
    trap - EXIT
    if [[ -n "$sandbox_id" ]] && ! railway sandbox destroy "${scope[@]}" --id "$sandbox_id"; then
        echo "Sandbox removal failed. Its idle timeout will remove it." >&2
        if [[ "$result" == 0 ]]; then
            result=1
        fi
    fi
    exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Railway resolves the database reference inside the disposable sandbox.
# GitHub and the serving API only ever receive their own separate credentials.
sandbox_id="$(railway sandbox create "${scope[@]}" --private-network --idle-timeout-minutes 5     --variable 'DATABASE_URL=${{Postgres.DATABASE_URL}}' --json |
    jq -er '(.id // .sandbox.id) | select(type == "string" and length > 0)')"

# The source repository is public. The sandbox needs neither a GitHub token nor
# an account SSH key. Fetch the exact reviewed commit, never a moving branch tip.
railway sandbox exec "${scope[@]}" --id "$sandbox_id" --timeout 420 -- bash -euo pipefail -c '
    schema_url="$DATABASE_URL"
    unset DATABASE_URL
    repo="$(mktemp -d)"
    cd "$repo"
    git init --quiet
    git fetch --quiet --depth=1 https://github.com/LamaRoman/School-Management-System.git "$1"
    test "$(git rev-parse FETCH_HEAD)" = "$1"
    git checkout --quiet --detach FETCH_HEAD
    cd backend
    PUPPETEER_SKIP_DOWNLOAD=true npm ci --no-audit --no-fund
    DATABASE_URL="$schema_url" node scripts/verify-migrations.cjs --prepare
    DATABASE_URL="$schema_url" npm run migrate:prod
    DATABASE_URL="$schema_url" node scripts/verify-migrations.cjs
' migration "$GITHUB_SHA"
