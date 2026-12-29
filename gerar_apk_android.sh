#!/usr/bin/env bash
set -e

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"
APP_VERSION="$(sed -n "s/.*APP_VERSION = '\([0-9.]*\)'.*/\1/p" src/version.ts | head -1)"
APK_NAME="ZonaZero_v${APP_VERSION}_Android.apk"

echo "============================================================================"
echo "  ZONA ZERO v${APP_VERSION} - COMPILADOR DIRETO DE APK ANDROID (SEM ERROS DE GRADLE)"
echo "  Gera ${APK_NAME} assinado (v1+v2+v3) pronto para instalar"
echo "============================================================================"

echo "[1/5] Compilando ativos 3D de produção (dist/)..."
npm run build
rm -f "$ROOT_DIR/dist"/*.apk

TOOLS_DIR="$ROOT_DIR/.android-tools"
BUILD_WORK="$ROOT_DIR/.apk-work"

# Detecta Windows (Git Bash/MSYS) para usar os binarios .exe/.bat do SDK.
IS_WINDOWS=0
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*|Windows_NT) IS_WINDOWS=1 ;;
esac
mkdir -p "$TOOLS_DIR"
rm -rf "$BUILD_WORK"
mkdir -p "$BUILD_WORK/res/mipmap-xxxhdpi" "$BUILD_WORK/res/values" "$BUILD_WORK/compiled_res" "$BUILD_WORK/gen" "$BUILD_WORK/classes" "$BUILD_WORK/dex"

# 1. Garante OpenJDK 17
if [ ! -x "$TOOLS_DIR/jdk/bin/javac" ] && [ ! -f "$TOOLS_DIR/jdk/bin/javac.exe" ]; then
  echo "[2/5] Baixando OpenJDK 17 portátil..."
  if [ "$IS_WINDOWS" -eq 1 ]; then
    curl -L --retry 3 -o "$TOOLS_DIR/jdk17.zip" "https://aka.ms/download-jdk/microsoft-jdk-17-windows-x64.zip"
    rm -rf "$TOOLS_DIR/jdk_tmp"
    mkdir -p "$TOOLS_DIR/jdk_tmp"
    unzip -q -o "$TOOLS_DIR/jdk17.zip" -d "$TOOLS_DIR/jdk_tmp"
    mv "$(find "$TOOLS_DIR/jdk_tmp" -mindepth 1 -maxdepth 1 -type d | head -n 1)" "$TOOLS_DIR/jdk"
    rm -rf "$TOOLS_DIR/jdk_tmp" "$TOOLS_DIR/jdk17.zip"
  else
    curl -L --retry 3 -o "$TOOLS_DIR/jdk17.tar.gz" "https://aka.ms/download-jdk/microsoft-jdk-17-linux-x64.tar.gz"
    mkdir -p "$TOOLS_DIR/jdk"
    tar -xzf "$TOOLS_DIR/jdk17.tar.gz" -C "$TOOLS_DIR/jdk" --strip-components=1
    rm -f "$TOOLS_DIR/jdk17.tar.gz"
  fi
fi

export JAVA_HOME="$TOOLS_DIR/jdk"
export PATH="$JAVA_HOME/bin:$PATH"

# 2. Garante Android Build-Tools 34 (aapt2, d8, zipalign, apksigner)
if [ ! -x "$TOOLS_DIR/build-tools/aapt2" ] && [ ! -f "$TOOLS_DIR/build-tools/aapt2.exe" ]; then
  echo "[3/5] Baixando Android Build-Tools 34 oficial..."
  if [ "$IS_WINDOWS" -eq 1 ]; then
    BT_URL="https://dl.google.com/android/repository/build-tools_r34-windows.zip"
  else
    BT_URL="https://dl.google.com/android/repository/build-tools_r34-linux.zip"
  fi
  curl -L --retry 3 -o "$TOOLS_DIR/build-tools.zip" "$BT_URL"
  unzip -q -o "$TOOLS_DIR/build-tools.zip" -d "$TOOLS_DIR/bt_tmp"
  BT_SUB="$(find "$TOOLS_DIR/bt_tmp" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  mv "$BT_SUB" "$TOOLS_DIR/build-tools"
  rm -rf "$TOOLS_DIR/bt_tmp" "$TOOLS_DIR/build-tools.zip"
  if [ "$IS_WINDOWS" -eq 0 ]; then
    chmod +x "$TOOLS_DIR/build-tools/aapt2" "$TOOLS_DIR/build-tools/zipalign" "$TOOLS_DIR/build-tools/d8" "$TOOLS_DIR/build-tools/apksigner"
  fi
fi

# 3. Garante Android Platform 34 (android.jar)
if [ ! -f "$TOOLS_DIR/platform/android.jar" ]; then
  echo "[3/5] Baixando Android Platform 34 (android.jar)..."
  curl -L --retry 3 -o "$TOOLS_DIR/platform.zip" "https://dl.google.com/android/repository/platform-34-ext7_r02.zip"
  unzip -q -o "$TOOLS_DIR/platform.zip" -d "$TOOLS_DIR/plat_tmp"
  PLAT_SUB="$(find "$TOOLS_DIR/plat_tmp" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  mv "$PLAT_SUB" "$TOOLS_DIR/platform"
  rm -rf "$TOOLS_DIR/plat_tmp" "$TOOLS_DIR/platform.zip"
fi

if [ "$IS_WINDOWS" -eq 1 ]; then
  AAPT2="$TOOLS_DIR/build-tools/aapt2.exe"
  D8="$TOOLS_DIR/build-tools/d8.bat"
  ZIPALIGN="$TOOLS_DIR/build-tools/zipalign.exe"
  APKSIGNER="$TOOLS_DIR/build-tools/apksigner.bat"
else
  AAPT2="$TOOLS_DIR/build-tools/aapt2"
  D8="$TOOLS_DIR/build-tools/d8"
  ZIPALIGN="$TOOLS_DIR/build-tools/zipalign"
  APKSIGNER="$TOOLS_DIR/build-tools/apksigner"
fi
ANDROID_JAR="$TOOLS_DIR/platform/android.jar"

echo "[4/5] Compilando recursos Android, MainActivity.java e Dalvik bytecode (classes.dex)..."
cp "$ROOT_DIR/public/pwa-192x192.png" "$BUILD_WORK/res/mipmap-xxxhdpi/ic_launcher.png"
cp "$ROOT_DIR/android-native/res/values/strings.xml" "$BUILD_WORK/res/values/strings.xml"

# Listas seguras para caminhos com espacos (ex.: pasta "jogo (1)").
GEN_JAVA=()
while IFS= read -r -d '' f; do GEN_JAVA+=("$f"); done < <(find "$BUILD_WORK/gen" -name "*.java" -print0)

"$AAPT2" compile --dir "$BUILD_WORK/res" -o "$BUILD_WORK/compiled_res/resources.zip"

"$AAPT2" link \
  -I "$ANDROID_JAR" \
  --manifest "$ROOT_DIR/android-native/AndroidManifest.xml" \
  -o "$BUILD_WORK/base.apk" \
  --java "$BUILD_WORK/gen" \
  --auto-add-overlay \
  "$BUILD_WORK/compiled_res/resources.zip"

javac -encoding UTF-8 --release 11 \
  -cp "$ANDROID_JAR" \
  -d "$BUILD_WORK/classes" \
  "$ROOT_DIR/android-native/src/com/zonazero/battleroyale3d/MainActivity.java" \
  "${GEN_JAVA[@]}"

# Lista as classes geradas pelo javac (precisa ser depois do javac).
CLASS_FILES=()
while IFS= read -r -d '' f; do CLASS_FILES+=("$f"); done < <(find "$BUILD_WORK/classes" -name "*.class" -print0)

# Chama o d8.jar direto pelo java: o d8.bat quebra quando a pasta do projeto tem
# espacos no nome (ex.: "jogo (1)").
java -Xmx1024M -Xss1m \
  -cp "$TOOLS_DIR/build-tools/lib/d8.jar" com.android.tools.r8.D8 \
  --lib "$ANDROID_JAR" \
  --min-api 21 \
  --output "$BUILD_WORK/dex" \
  "${CLASS_FILES[@]}"

echo "[5/5] Empacotando ativos 3D (dist/), alinhando e assinando o APK..."
if command -v python3 >/dev/null 2>&1 && python3 -c 'import sys' >/dev/null 2>&1; then
  python3 - "$BUILD_WORK/base.apk" "$BUILD_WORK/dex/classes.dex" "$ROOT_DIR/dist" << 'EOF'
import os
import sys
import zipfile

apk_path, dex_path, dist_dir = sys.argv[1], sys.argv[2], sys.argv[3]

with zipfile.ZipFile(apk_path, 'a', compression=zipfile.ZIP_DEFLATED) as zf:
    zf.write(dex_path, 'classes.dex')
    for root, _, files in os.walk(dist_dir):
        for f in files:
            if f.endswith('.apk'):
                continue
            full_path = os.path.join(root, f)
            rel_path = os.path.relpath(full_path, dist_dir).replace('\\', '/')
            arcname = f'assets/public/{rel_path}'
            zf.write(full_path, arcname)
EOF
elif command -v powershell.exe >/dev/null 2>&1; then
  cat > "$BUILD_WORK/append_assets.ps1" << 'EOF'
param([string]$ApkPath, [string]$DexPath, [string]$DistDir)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($ApkPath, 'Update')
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $DexPath, 'classes.dex') | Out-Null
Get-ChildItem -Path $DistDir -Recurse -File | ForEach-Object {
  if ($_.Extension -eq '.apk') { return }
  $rel = 'assets/public/' + $_.FullName.Substring($DistDir.Length + 1).Replace('\', '/')
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel) | Out-Null
}
$zip.Dispose()
EOF
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$BUILD_WORK/append_assets.ps1" -ApkPath "$BUILD_WORK/base.apk" -DexPath "$BUILD_WORK/dex/classes.dex" -DistDir "$ROOT_DIR/dist"
else
  echo "[ERRO] Python 3 ou PowerShell necessario para empacotar os ativos no APK."
  exit 1
fi

"$ZIPALIGN" -f -p 4 "$BUILD_WORK/base.apk" "$BUILD_WORK/aligned.apk"

KEYSTORE="$TOOLS_DIR/zonazero-release.jks"
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair \
    -keystore "$KEYSTORE" \
    -alias zonazero \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass zonazero123 \
    -keypass zonazero123 \
    -dname "CN=Zona Zero Battle Royale, OU=Mobile, O=FullRipDead, L=SP, S=SP, C=BR"
fi

# Chama o apksigner.jar direto pelo java (apksigner.bat quebra com espacos no caminho).
java -Xmx1024M -Xss1m \
  -jar "$TOOLS_DIR/build-tools/lib/apksigner.jar" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias zonazero \
  --ks-pass pass:zonazero123 \
  --key-pass pass:zonazero123 \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$ROOT_DIR/$APK_NAME" \
  "$BUILD_WORK/aligned.apk"

cp "$ROOT_DIR/$APK_NAME" "$ROOT_DIR/public/$APK_NAME"
rm -rf "$BUILD_WORK"

APK_SIZE="$(du -h "$ROOT_DIR/$APK_NAME" | cut -f1)"
echo "============================================================================"
echo "  SUCESSO! APK COMPILADO E ASSINADO COM ZERO ERROS:"
echo "  Arquivo: $ROOT_DIR/$APK_NAME ($APK_SIZE)"
echo "============================================================================"
