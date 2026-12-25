#!/usr/bin/env bash
# Builds the AppImage, then repacks it with linux/AppRun. Run linux/build.sh first.
# Usage: linux/package.sh <version> <output.AppImage>
set -euo pipefail
ROOT=$(cd "$(dirname "$0")" && pwd)
VERSION=$1
OUT=$(realpath -m "$2")
export APPIMAGE_EXTRACT_AND_RUN=1
cd "$ROOT/app"
npm ci --ignore-scripts
npx tauri build --bundles appimage --config "{\"version\":\"$VERSION\",\"bundle\":{\"createUpdaterArtifacts\":false}}"
BUILT=$(realpath src-tauri/target/release/bundle/appimage/*"${VERSION}"*.AppImage)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
(cd "$WORK" && "$BUILT" --appimage-extract >/dev/null)
patchelf --remove-rpath "$WORK/squashfs-root/usr/bin/underpass"
install -m 755 "$ROOT/AppRun" "$WORK/squashfs-root/AppRun"
chmod -R a+rX "$WORK/squashfs-root"
curl -fsSL --retry 5 -o "$WORK/appimagetool" https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-x86_64.AppImage
echo "ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0  $WORK/appimagetool" | sha256sum -c --quiet
chmod +x "$WORK/appimagetool"
# Keep the runtime Tauri built with: otherwise appimagetool downloads an unpinned one.
OFFSET=$(env -u APPIMAGE_EXTRACT_AND_RUN "$BUILT" --appimage-offset)
head -c "$OFFSET" "$BUILT" > "$WORK/runtime"
mkdir -p "$(dirname "$OUT")"
ARCH=x86_64 "$WORK/appimagetool" --no-appstream --runtime-file "$WORK/runtime" "$WORK/squashfs-root" "$OUT"
