#!/usr/bin/env bash
# Compare the PR merge commit to its base. Include both sides of renames.
set -euo pipefail
docs=true
ui=false
clerk=false
if [[ "$GITHUB_EVENT_NAME" != pull_request ]]; then
  docs=false
  ui=true
  clerk=true
else
  files=$(mktemp)
  trap 'rm -f "$files"' EXIT
  git diff --no-renames --name-only -z HEAD^1 HEAD > "$files"
  while IFS= read -r -d '' file; do
    case "$file" in
      docs/*.md|README.md|AGENTS.md) continue ;;
      src/server/*|src/db/*|container/*|drizzle/*|tests/integration/*|tests/postgres/*|tests/clickhouse/*) ;;
      src/components/dashboard-*|src/routes/dashboards*.tsx|src/domain/text-*|\
      tests/e2e/builder-*.spec.ts|tests/e2e/dashboard-*.spec.ts|tests/e2e/text-widget.spec.ts)
        ui=true ;;
      *) ui=true; clerk=true ;;
    esac
    docs=false
  done < "$files"
fi
echo "docs=$docs"
echo "ui=$ui"
echo "clerk=$clerk"
