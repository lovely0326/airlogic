#!/bin/sh
# One-time setup per computer: turns on the AirLogic git hooks
#   - commit-msg : checks the commit message format
#   - pre-push   : design police (blocks new raw colours / off-palette colours / unknown components)
# Run from anywhere inside the repo:   sh scripts/setup-hooks.sh
set -eu
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"
git config core.hooksPath .githooks
chmod +x .githooks/* scripts/design-check.sh scripts/setup-hooks.sh 2>/dev/null || true
echo "Hooks path : $(git config core.hooksPath)"
for h in commit-msg pre-push; do
  if [ -x ".githooks/$h" ]; then echo "  OK       .githooks/$h"; else echo "  NOT EXECUTABLE .githooks/$h"; fi
done
echo "Self-test  :"
sh scripts/design-check.sh --new-only >/dev/null && echo "  design check works (no new problems)" || echo "  design check reports NEW problems in your current changes"
