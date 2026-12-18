#!/bin/sh
# On-demand synthetic environment. No deployed services or provider credentials.
set -eu
cd "$(dirname "$0")/.."
for file in apps/backend/.env* apps/web/.env*; do
  case "$file" in *.example) continue;; esac
  if [ -f "$file" ]; then echo "Use a clean worktree without dotenv files" >&2; exit 1; fi
done
node --test scripts/scheduler/merchant-cleanup.test.mjs packages/benefits-sdk/index.test.mjs
cd apps/backend
exec env -i PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 NODE_ENV=test AWOOF_MERCHANT_STAGE=1 node scripts/test-postgres.mjs --benefit-browser
