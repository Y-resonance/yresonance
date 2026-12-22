#!/usr/bin/env bash
set -euo pipefail
# Blacksmith's Ubuntu image may already have the runtime libraries. Avoid
# updating apt and upgrading unrelated packages on every successful launch.
bunx playwright install --only-shell chromium
if ! node --input-type=module -e "import { chromium } from '@playwright/test'; await (await chromium.launch()).close()"; then
  bunx playwright install-deps chromium
fi
