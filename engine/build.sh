#!/usr/bin/env bash
# Builds the engine (sing-box's libbox, GPL-3.0-or-later) from its pinned source,
# and compiles AdGuard's DNS filter into the list the app ships.
# Needs Go, ANDROID_HOME, and ANDROID_NDK_HOME.
set -euo pipefail
VERSION=1.14.11
COMMIT=dd41fd809165ededc39f55d8017713cc7a223b30
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC="$ROOT/engine/work/sing-box"
export PATH="$PATH:$(go env GOPATH)/bin"
if [ ! -d "$SRC" ]; then
  git clone -q --depth 1 --branch "v$VERSION" https://github.com/SagerNet/sing-box "$SRC"
fi
test "$(git -C "$SRC" rev-parse HEAD)" = "$COMMIT" || { echo "sing-box v$VERSION is not the pinned commit" >&2; exit 1; }
cd "$SRC"
# The engine keeps a plain copy of its settings, server secrets and all, in a file. Stop that.
grep -q '^func saveConfigSnapshot(configContent string) {$' experimental/libbox/log.go
sed -i '/^func saveConfigSnapshot(configContent string) {$/a\\treturn // Underpass: never write the settings to disk' experimental/libbox/log.go
grep -A1 '^func saveConfigSnapshot' experimental/libbox/log.go | grep -q 'Underpass'
go install github.com/sagernet/gomobile/cmd/gomobile@v0.1.13 github.com/sagernet/gomobile/cmd/gobind@v0.1.13
mkdir -p "$ROOT/app/libs" "$ROOT/app/src/main/assets"
# Underpass's check of a typed DNS address.
cp "$ROOT/engine/libbox/underpass_dns.go" experimental/libbox/
gomobile bind -o "$ROOT/app/libs/libbox.aar" -target "android/${ABI:-arm64}" -androidapi 26 \
  -javapkg=io.nekohasekai -libname=box -trimpath -buildvcs=false \
  -ldflags "-X github.com/sagernet/sing-box/constant.Version=$VERSION -s -w -buildid= -checklinkname=0 -extldflags=-Wl,-z,max-page-size=16384" \
  -tags with_gvisor,with_quic,with_utls,with_clash_api,badlinkname,tfogo_checklinkname0 \
  ./experimental/libbox
rm -f "$ROOT/app/libs/libbox-sources.jar"
curl -sSfL --retry 3 -o "$ROOT/engine/work/adguard.txt" https://adguardteam.github.io/AdGuardSDNSFilter/Filters/filter.txt
# A cut-off or empty list must not ship.
test "$(grep -c '^||' "$ROOT/engine/work/adguard.txt")" -gt 30000
go run -tags with_gvisor ./cmd/sing-box rule-set convert --type adguard \
  --output "$ROOT/app/src/main/assets/adblock.srs" "$ROOT/engine/work/adguard.txt"
ls -l "$ROOT/app/libs/libbox.aar" "$ROOT/app/src/main/assets/adblock.srs"
