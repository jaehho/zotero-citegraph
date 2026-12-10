#!/usr/bin/env bash
# Run the in-Zotero feature suite against an isolated copy of the real library.
# Never touches the user's profile, installed plugin, or running Zotero.
#
#   scripts/test-zotero-setup.sh   # create/refresh the copy (once, and after big library changes)
#
# Builds the current tree's XPI into the test profile, arms the one-shot suite,
# launches a headless Zotero (nothing on the user's display). Writes
# /tmp/citegraph-live-test.json. Exit 1 on any fail.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPORT=/tmp/citegraph-live-test.json
ARM=/tmp/citegraph-armed
TEST_ROOT="${CITEGRAPH_TEST_ROOT:-$HOME/.local/share/citegraph-test}"
DATA="$TEST_ROOT/data"
PROFILE="$TEST_ROOT/profile"
ID=$(jq -r .applications.zotero.id "$ROOT/addon/manifest.json")

if [[ ! -f "$DATA/zotero.sqlite" || ! -f "$PROFILE/user.js" ]]; then
  echo "test Zotero env missing — running scripts/test-zotero-setup.sh"
  "$ROOT/scripts/test-zotero-setup.sh"
fi

# Test what we ship: rebuild and install into the TEST profile only.
echo "building and installing current tree XPI into test profile…"
make -C "$ROOT" xpi >/dev/null
XPI=$(ls -t "$ROOT"/build/zotero-citegraph-*.xpi | head -1)
cp "$XPI" "$PROFILE/extensions/$ID.xpi"

rm -f "$REPORT"
# one-shot sentinel — the plugin consumes and deletes it (prefs stick and leak)
: >"$ARM"

ZPID=""
cleanup() {
  rm -f "$ARM"
  # With no zotero-bin child yet, stopping the wrapper keeps it from starting one.
  if [[ -z "$ZPID" && -n "${WRAPPER:-}" ]]; then ZPID=$(pgrep -P "$WRAPPER" -x zotero-bin || echo "$WRAPPER"); fi
  # It may exit between the check and the kill; under set -e that would turn a pass into exit 1.
  if [[ -n "$ZPID" ]] && kill -0 "$ZPID" 2>/dev/null; then
    kill "$ZPID" 2>/dev/null || true
    for _ in $(seq 1 50); do kill -0 "$ZPID" 2>/dev/null || break; sleep 0.2; done
    if kill -0 "$ZPID" 2>/dev/null; then kill -9 "$ZPID" 2>/dev/null || true; fi
  fi
}
trap cleanup EXIT

# -no-remote: second instance; does not signal the user's Zotero.
# CITEGRAPH_DEBUG=1 adds Zotero's debug output (build timings) to the log.
# /usr/bin/zotero is a wrapper script that runs zotero-bin as a child; stop the child by its PID.
zotero -headless -profile "$PROFILE" -datadir "$DATA" -no-remote -purgecaches \
  ${CITEGRAPH_DEBUG:+-ZoteroDebugText} >/tmp/citegraph-live-zotero.log 2>&1 &
WRAPPER=$!
for _ in $(seq 1 50); do
  ZPID=$(pgrep -P "$WRAPPER" -x zotero-bin || true)
  [[ -n "$ZPID" ]] && break
  sleep 0.1
done
echo "headless test Zotero (pid ${ZPID:-?}) in $TEST_ROOT"

for _ in $(seq 1 60); do
  if [[ -f "$REPORT" ]]; then
    break
  fi
  if ! kill -0 "$WRAPPER" 2>/dev/null; then
    echo "Zotero exited before writing $REPORT"
    tail -40 /tmp/citegraph-live-zotero.log || true
    exit 1
  fi
  sleep 1
done

if [[ ! -f "$REPORT" ]]; then
  echo "timeout waiting for $REPORT"
  tail -40 /tmp/citegraph-live-zotero.log || true
  exit 1
fi

python3 - <<'PY'
import json, sys
r = json.load(open("/tmp/citegraph-live-test.json"))
print(f"{r['passed']} passed, {len(r['failed'])} failed  ({r['at']})")
for c in r["checks"]:
    mark = "ok  " if c["pass"] else "FAIL"
    print(f"  {mark} {c['name']}" + (f"  — {c['detail']}" if c["detail"] else ""))
if r["failed"]:
    print("\nfailed:")
    for f in r["failed"]:
        print(" ", f)
    sys.exit(1)
print("ALL FEATURES OK")
PY
