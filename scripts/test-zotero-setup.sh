#!/usr/bin/env bash
# Build/refresh an isolated Zotero profile+data copy for live tests.
# Storage/ PDFs are hardlinked from the real library (no 1.1G duplicate);
# every other file and the sqlite are real copies.
#
#   scripts/test-zotero-setup.sh          # create or refresh
#   scripts/test-zotero-setup.sh --fresh  # wipe and rebuild
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REAL_DATA=/home/jaeho/Zotero
TEST_ROOT="${CITEGRAPH_TEST_ROOT:-$HOME/.local/share/citegraph-test}"
DATA="$TEST_ROOT/data"
PROFILE="$TEST_ROOT/profile"
ID=$(jq -r .applications.zotero.id "$ROOT/addon/manifest.json")

if [[ "${1:-}" == "--fresh" ]]; then
  echo "wiping $TEST_ROOT"
  rm -rf "$TEST_ROOT"
fi

if pgrep -x zotero-bin >/dev/null 2>&1; then
  echo "zotero is running — quit it (or stop the real instance) so the sqlite copy is consistent" >&2
  echo "test instances use their own profile/data and do not need the real one down." >&2
  echo "refusing to copy a live database." >&2
  exit 1
fi

echo "test root: $TEST_ROOT"
mkdir -p "$PROFILE/extensions" "$DATA"

# 1) databases — real copies (never share inodes with the live library)
for db in zotero.sqlite fulltext.sqlite; do
  if [[ -f "$REAL_DATA/$db" ]]; then
    cp -a "$REAL_DATA/$db" "$DATA/$db"
  fi
done
# discard any leftover WAL from a hardlink era
rm -f "$DATA"/zotero.sqlite-wal "$DATA"/zotero.sqlite-shm "$DATA"/zotero.sqlite.tmp-wal

# 2) bulky trees — hardlink where possible (ext4: same filesystem required)
for dir in storage styles translators locate; do
  [[ -d "$REAL_DATA/$dir" ]] || continue
  if [[ -e "$DATA/$dir" ]]; then
    # refresh: pick up newly added files via hardlink; do not delete user-side
    # files the test copy already has (hardlinks share content anyway)
    cp -aln "$REAL_DATA/$dir/." "$DATA/$dir/" 2>/dev/null || true
  else
    cp -al "$REAL_DATA/$dir" "$DATA/$dir" 2>/dev/null || cp -a "$REAL_DATA/$dir" "$DATA/$dir"
  fi
done

# 2b) Zotero writes some of these files in place, which through a hard link
#     changes the real library's copy (#21): the reader saves its position to
#     .zotero-reader-state with IOUtils.writeJSON and no temp file. Only PDFs
#     stay linked; the rest become private copies. Rotating or deleting pages
#     and Import Annotations write a PDF in place too, so the test Zotero
#     must never do those. The temp name is unique so cp can never open, and
#     truncate, another file of the real library.
dirs=()
for dir in storage styles translators locate; do
  [[ -d "$DATA/$dir" ]] && dirs+=("$DATA/$dir")
done
if ((${#dirs[@]})); then
  find "${dirs[@]}" -type f -links +1 ! -iname '*.pdf' -exec sh -c '
    for f; do
      t=$(mktemp "$f.XXXXXX") && cp -p "$f" "$t" && mv -f "$t" "$f" || { rm -f "$t"; exit 1; }
    done' sh {} +
  if find "${dirs[@]}" -type f -links +1 ! -iname '*.pdf' | grep -q .; then
    echo "files other than PDFs are still hard links into $REAL_DATA" >&2
    exit 1
  fi
fi

# 3) plugin cache / misc — real copies, cheap
for extra in citegraph zotero-citation-graph logs; do
  [[ -e "$REAL_DATA/$extra" ]] || continue
  rm -rf "$DATA/$extra"
  cp -a "$REAL_DATA/$extra" "$DATA/$extra"
done

# 4) profile prefs (throwaway; never the real ~/.zotero profile)
cat >"$PROFILE/user.js" <<EOF
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.startupScanScopes", 15);
user_pref("extensions.zotero.dataDir", "$DATA");
user_pref("extensions.zotero.useDataDir", true);
user_pref("extensions.zotero.citegraph.selftest", false);
user_pref("extensions.zoteroOpenOfficeIntegration.skipInstallation", true);
EOF
# skipInstallation: Zotero otherwise runs unopkg at startup, and when the Cite
# pane opens, until the profile has installed its current LibreOffice add-in,
# and unopkg writes into the user's real LibreOffice profile
# (~/.config/libreoffice), which neither -profile nor -datadir isolates
# (jaehho/zotero#21).

# 5) install the working-tree XPI into the test profile only
make -C "$ROOT" xpi >/dev/null
XPI=$(ls -t "$ROOT"/build/zotero-citegraph-*.xpi | head -1)
cp "$XPI" "$PROFILE/extensions/$ID.xpi"
echo "installed $(basename "$XPI") → $PROFILE/extensions/$ID.xpi"

# 6) MCP RDP bridge for the zotero-dev MCP (test profile only, never the
#    user's Zotero). Shared with sibling plugins via ~/projects/zotero/tools/.
UMBRELLA="$(cd "$ROOT/.." && pwd)"
BRIDGE_VER=1.0.6
BRIDGE="$UMBRELLA/tools/zotero-mcp-bridge-$BRIDGE_VER.xpi"
if [[ ! -f "$BRIDGE" ]]; then
  mkdir -p "$UMBRELLA/tools"
  curl -fsSL \
    "https://github.com/introfini/mcp-server-zotero-dev/releases/download/plugin-v$BRIDGE_VER/zotero-mcp-bridge-$BRIDGE_VER.xpi" \
    -o "$BRIDGE"
fi
cp "$BRIDGE" "$PROFILE/extensions/mcp-rdp@zotero.org.xpi"
echo "installed mcp-rdp bridge $BRIDGE_VER → test profile"

# how much is real disk vs shared
echo "data dir:"
du -sh "$DATA" 2>/dev/null || true
echo "test profile ready. launch with:"
echo "  zotero -profile $PROFILE -datadir $DATA -no-remote"
