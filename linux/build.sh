#!/usr/bin/env bash
# Builds the helper and compiles the ad list, into linux/app/src-tauri/resources.
# The helper's version is a hash of its source: the app asks for the password
# again only when the installed helper is a different one.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")" && pwd)
OUT="$ROOT/app/src-tauri/resources"
mkdir -p "$OUT" "$ROOT/work"
cd "$ROOT/helper"
VERSION=$(cat go.mod go.sum $(ls ./*.go | grep -v _test.go | LC_ALL=C sort) | sha256sum | cut -c1-16)
CGO_ENABLED=0 go build -trimpath -buildvcs=false -tags with_gvisor,with_utls \
  -ldflags "-s -w -buildid= -X main.version=$VERSION" -o "$OUT/underpass-helper" .
curl -sSfL --retry 3 -o "$ROOT/work/adguard.txt" https://adguardteam.github.io/AdGuardSDNSFilter/Filters/filter.txt
# A cut-off or empty list must not ship.
test "$(grep -c '^||' "$ROOT/work/adguard.txt")" -gt 30000
go run -trimpath -tags with_gvisor github.com/sagernet/sing-box/cmd/sing-box@v1.14.11 \
  rule-set convert --type adguard --output "$OUT/adblock.srs" "$ROOT/work/adguard.txt"
ls -l "$OUT"
