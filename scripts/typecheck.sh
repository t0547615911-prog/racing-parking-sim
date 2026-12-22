#!/usr/bin/env bash
# Serialized typecheck (one tsc at a time to protect the 1.9GB sandbox). Usage: scripts/typecheck.sh [grep-filter]
cd "$(dirname "$0")/.."
OUT=$(flock /tmp/rps-tsc.lock npx tsc --noEmit -p tsconfig.json 2>&1)
if [ -n "$1" ]; then echo "$OUT" | grep -E "$1" || echo "no errors matching '$1'"; else echo "${OUT:-typecheck clean}"; fi
