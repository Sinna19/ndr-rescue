#!/bin/sh
# Run by the hooks in settings.json. Exit code 2 sends the output back to Claude to fix.
input=$(cat)
cd "$CLAUDE_PROJECT_DIR" || exit 0
# A Stop hook that already sent Claude back once must not loop forever.
case "$input" in *'"stop_hook_active":true'*|*'"stop_hook_active": true'*) exit 0 ;; esac
[ -d node_modules ] || exit 0

out=$(npx tsc --noEmit 2>&1) || { echo "Typecheck failed:" >&2; echo "$out" | head -30 >&2; exit 2; }
if [ "$1" = all ]; then
  out=$(npm test 2>&1) || { echo "Tests failed:" >&2; echo "$out" | grep -A15 '^✖\|not ok\|Error' | head -60 >&2; exit 2; }
fi
exit 0
