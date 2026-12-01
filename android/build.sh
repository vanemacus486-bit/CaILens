#!/usr/bin/env bash
# CaILens Android 构建脚本
#
# 不依赖 Gradle / Android Studio：只用 aapt + javac + d8 + zipalign + apksigner，
# 因此在 arm64 的 Linux（含 proot 环境）上也能直接出包。
#
# 用法：
#   npm run build            # 先出网页包 dist/
#   bash android/build.sh    # 再打 APK
#
# 可覆盖的环境变量：
#   ANDROID_SDK   平台与 build-tools 所在目录（默认自动探测）
#   OUT           构建输出目录（默认 android/build）
#   KEYSTORE      签名密钥（默认 ~/.android/cailens-debug.keystore，缺失则自动生成）
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
OUT="${OUT:-$HERE/build}"
KEYSTORE="${KEYSTORE:-$HOME/.android/cailens-debug.keystore}"
PKG="com.vanemacus.cailens"
APP_NAME="CaILens"
VERSION_NAME="${VERSION_NAME:-$(python3 -c "import json,sys;print(json.load(open('$ROOT/package.json'))['version'])")}"
VERSION_CODE="$(python3 -c "v='$VERSION_NAME'.split('.');print(int(v[0])*10000+int(v[1])*100+int(v[2]))")"
MIN_SDK=26
TARGET_SDK=34

log() { printf '\033[36m[android]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[android] %s\033[0m\n' "$*" >&2; exit 1; }

# ── 定位 SDK ────────────────────────────────────────────────
find_sdk() {
  for c in "${ANDROID_SDK:-}" "$HOME/Android/Sdk" "$HOME/android-sdk" /root/workspace/android-env /opt/android-sdk; do
    [ -n "$c" ] && [ -d "$c" ] || continue
    local jar
    jar=$(find "$c" -maxdepth 4 -name android.jar -path '*android-3*' 2>/dev/null | sort -V | tail -1)
    [ -n "$jar" ] || continue
    echo "$c|$jar"
    return 0
  done
  return 1
}

FOUND=$(find_sdk) || die "没找到 Android SDK（需要 android.jar）。设置 ANDROID_SDK 指向 sdk 根目录。"
SDK="${FOUND%%|*}"
PLATFORM="${FOUND##*|}"
log "SDK  = $SDK"
log "jar  = $PLATFORM"

for t in aapt zipalign apksigner java javac; do
  command -v "$t" >/dev/null || die "缺少工具：$t"
done
D8_JAR=$(find "$SDK" -maxdepth 4 -name 'd8.jar' 2>/dev/null | head -1)
[ -n "$D8_JAR" ] || die "缺少 d8.jar（build-tools 里的 lib/d8.jar）"
log "d8   = $D8_JAR"

python3 "$HERE/check-startup-resources.py"

# ── 前置：网页产物 ──────────────────────────────────────────
[ -f "$ROOT/dist/index.html" ] || die "缺少 dist/，先在仓库根目录跑 npm run build"
rm -rf "$HERE/assets/www"
mkdir -p "$HERE/assets"
cp -r "$ROOT/dist" "$HERE/assets/www"
log "assets/www 就绪（$(du -sh "$HERE/assets/www" | cut -f1)）"

rm -rf "$OUT"
mkdir -p "$OUT/classes" "$OUT/dex"

# ── 1. 资源 + 清单 → 未签名 APK ────────────────────────────
log "aapt package"
aapt package -f \
  -M "$HERE/AndroidManifest.xml" \
  -S "$HERE/res" \
  -A "$HERE/assets" \
  -I "$PLATFORM" \
  -F "$OUT/unsigned.apk" \
  --min-sdk-version "$MIN_SDK" \
  --target-sdk-version "$TARGET_SDK" \
  --version-code "$VERSION_CODE" \
  --version-name "$VERSION_NAME"

# ── 2. Java → class → dex ──────────────────────────────────
log "javac"
javac -source 8 -target 8 -encoding UTF-8 -nowarn \
  -classpath "$PLATFORM" \
  -d "$OUT/classes" \
  $(find "$HERE/src" -name '*.java')

log "d8"
java -cp "$D8_JAR" com.android.tools.r8.D8 \
  --release --min-api "$MIN_SDK" --lib "$PLATFORM" \
  --output "$OUT/dex" \
  $(find "$OUT/classes" -name '*.class')

( cd "$OUT/dex" && aapt add -f "$OUT/unsigned.apk" classes.dex >/dev/null )
log "classes.dex 已写入 APK"

# ── 3. 对齐 + 签名 ─────────────────────────────────────────
zipalign -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

if [ ! -f "$KEYSTORE" ]; then
  log "生成调试密钥 $KEYSTORE"
  mkdir -p "$(dirname "$KEYSTORE")"
  keytool -genkeypair -v \
    -keystore "$KEYSTORE" -alias cailens -keyalg RSA -keysize 2048 -validity 10950 \
    -storepass android -keypass android \
    -dname "CN=CaILens Android, OU=Mobile, O=CaILens, C=CN" >/dev/null 2>&1
fi

APK="$OUT/${APP_NAME}-${VERSION_NAME}-android.apk"
log "apksigner sign"
apksigner sign \
  --ks "$KEYSTORE" --ks-pass pass:android --key-pass pass:android \
  --min-sdk-version "$MIN_SDK" \
  --out "$APK" "$OUT/aligned.apk"

apksigner verify --min-sdk-version "$MIN_SDK" "$APK"
log "产物：$APK（$(du -h "$APK" | cut -f1)）"
