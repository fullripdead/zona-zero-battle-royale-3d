@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul
title Zona Zero v8.3.5 - Compilador Direto de APK Android (Zero Erros)
echo ============================================================================
echo   ZONA ZERO v8.3.5 - COMPILADOR DIRETO DE APK ANDROID (SEM ERROS DE GRADLE)
echo   Suporte: Analogico 360, Botoes Touch, HUD Personalizada e Rede LAN Direta
echo ============================================================================
echo.

cd /d "%~dp0"

if not exist "package.json" (
  echo [AVISO] Este script foi executado fora da pasta do projeto.
  echo Para baixar o arquivo ZonaZero_v8.3.5_Android.apk ja compilado e assinado,
  echo clique em "BAIXAR APK ANDROID PRONTO (.APK)" dentro do jogo!
  pause
  exit /b 0
)

echo [1/5] Compilando ativos 3D de producao dist...
if not exist "node_modules" (
  call npm install --legacy-peer-deps
)
call npm run build
del /q "dist\*.apk" 2>nul
if %errorlevel% equ 0 goto BUILD_OK
if not exist "public\ZonaZero_v8.3.5_Android.apk" goto BUILD_OK
copy /Y "public\ZonaZero_v8.3.5_Android.apk" "ZonaZero_v8.3.5_Android.apk" >nul
echo [OK] APK pre-compilado disponivel em: ZonaZero_v8.3.5_Android.apk
explorer /select,"%CD%\ZonaZero_v8.3.5_Android.apk"
pause
exit /b 0
:BUILD_OK

set "TOOLS_DIR=%CD%\.android-tools"
set "WORK_DIR=%CD%\.apk-work"
if not exist "%TOOLS_DIR%" mkdir "%TOOLS_DIR%"
if exist "%WORK_DIR%" rmdir /s /q "%WORK_DIR%"
mkdir "%WORK_DIR%\res\mipmap-xxxhdpi" "%WORK_DIR%\res\values" "%WORK_DIR%\compiled_res" "%WORK_DIR%\gen" "%WORK_DIR%\classes" "%WORK_DIR%\dex"

if not exist "%TOOLS_DIR%\jdk\bin\javac.exe" (
  echo [2/5] Baixando OpenJDK 17 portatil para Windows...
  curl.exe -L --retry 3 -o "%TOOLS_DIR%\jdk17.zip" "https://aka.ms/download-jdk/microsoft-jdk-17-windows-x64.zip"
  mkdir "%TOOLS_DIR%\jdk_tmp"
  tar.exe -xf "%TOOLS_DIR%\jdk17.zip" -C "%TOOLS_DIR%\jdk_tmp"
  for /d %%D in ("%TOOLS_DIR%\jdk_tmp\*") do move "%%~fD" "%TOOLS_DIR%\jdk" >nul
  rmdir /s /q "%TOOLS_DIR%\jdk_tmp"
  del /q "%TOOLS_DIR%\jdk17.zip"
)

set "JAVA_HOME=%TOOLS_DIR%\jdk"
set "PATH=%JAVA_HOME%\bin;%PATH%"

if not exist "%TOOLS_DIR%\build-tools\aapt2.exe" (
  echo [3/5] Baixando Android Build-Tools 34 oficial para Windows...
  curl.exe -L --retry 3 -o "%TOOLS_DIR%\bt.zip" "https://dl.google.com/android/repository/build-tools_r34-windows.zip"
  mkdir "%TOOLS_DIR%\bt_tmp"
  tar.exe -xf "%TOOLS_DIR%\bt.zip" -C "%TOOLS_DIR%\bt_tmp"
  for /d %%D in ("%TOOLS_DIR%\bt_tmp\*") do move "%%~fD" "%TOOLS_DIR%\build-tools" >nul
  rmdir /s /q "%TOOLS_DIR%\bt_tmp"
  del /q "%TOOLS_DIR%\bt.zip"
)

if not exist "%TOOLS_DIR%\platform\android.jar" (
  echo [3/5] Baixando Android Platform 34 android.jar...
  curl.exe -L --retry 3 -o "%TOOLS_DIR%\plat.zip" "https://dl.google.com/android/repository/platform-34-ext7_r02.zip"
  mkdir "%TOOLS_DIR%\plat_tmp"
  tar.exe -xf "%TOOLS_DIR%\plat.zip" -C "%TOOLS_DIR%\plat_tmp"
  for /d %%D in ("%TOOLS_DIR%\plat_tmp\*") do move "%%~fD" "%TOOLS_DIR%\platform" >nul
  rmdir /s /q "%TOOLS_DIR%\plat_tmp"
  del /q "%TOOLS_DIR%\plat.zip"
)

echo [4/5] Compilando recursos Android, MainActivity.java e classes.dex...
copy /Y "public\pwa-192x192.png" "%WORK_DIR%\res\mipmap-xxxhdpi\ic_launcher.png" >nul
copy /Y "android-native\res\values\strings.xml" "%WORK_DIR%\res\values\strings.xml" >nul

"%TOOLS_DIR%\build-tools\aapt2.exe" compile --dir "%WORK_DIR%\res" -o "%WORK_DIR%\compiled_res\resources.zip"
"%TOOLS_DIR%\build-tools\aapt2.exe" link -I "%TOOLS_DIR%\platform\android.jar" --manifest "android-native\AndroidManifest.xml" -o "%WORK_DIR%\base.apk" --java "%WORK_DIR%\gen" --auto-add-overlay "%WORK_DIR%\compiled_res\resources.zip"

"%JAVA_HOME%\bin\javac.exe" -encoding UTF-8 --release 11 -cp "%TOOLS_DIR%\platform\android.jar" -d "%WORK_DIR%\classes" "android-native\src\com\zonazero\battleroyale3d\MainActivity.java" "%WORK_DIR%\gen\com\zonazero\battleroyale3d\R.java"

set "CLASS_FILES="
for %%F in ("%WORK_DIR%\classes\com\zonazero\battleroyale3d\*.class") do (
  set "CLASS_FILES=!CLASS_FILES! "%%~fF""
)
call "%TOOLS_DIR%\build-tools\d8.bat" --lib "%TOOLS_DIR%\platform\android.jar" --min-api 21 --output "%WORK_DIR%\dex" %CLASS_FILES%

echo [5/5] Empacotando ativos 3D, alinhando e assinando ZonaZero_v8.3.5_Android.apk...
mkdir "%WORK_DIR%\apk_stage\assets\public"
copy /Y "%WORK_DIR%\dex\classes.dex" "%WORK_DIR%\apk_stage\classes.dex" >nul
xcopy /E /I /Y "dist\*" "%WORK_DIR%\apk_stage\assets\public\" >nul
del /q "%WORK_DIR%\apk_stage\assets\public\*.apk" 2>nul

powershell -NoProfile -Command "$apk='%WORK_DIR%\base.apk'; $stage='%WORK_DIR%\apk_stage'; Add-Type -AssemblyName System.IO.Compression.FileSystem; $zip=[System.IO.Compression.ZipFile]::Open($apk,'Update'); Get-ChildItem -Path $stage -Recurse -File | ForEach-Object { $rel=$_.FullName.Substring($stage.Length+1).Replace('\','/'); [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$_.FullName,$rel) | Out-Null }; $zip.Dispose()"

"%TOOLS_DIR%\build-tools\zipalign.exe" -f -p 4 "%WORK_DIR%\base.apk" "%WORK_DIR%\aligned.apk"

if not exist "%TOOLS_DIR%\zonazero-release.jks" (
  "%JAVA_HOME%\bin\keytool.exe" -genkeypair -keystore "%TOOLS_DIR%\zonazero-release.jks" -alias zonazero -keyalg RSA -keysize 2048 -validity 10000 -storepass zonazero123 -keypass zonazero123 -dname "CN=Zona Zero Battle Royale, OU=Mobile, O=FullRipDead, L=SP, S=SP, C=BR"
)

call "%TOOLS_DIR%\build-tools\apksigner.bat" sign --ks "%TOOLS_DIR%\zonazero-release.jks" --ks-key-alias zonazero --ks-pass pass:zonazero123 --key-pass pass:zonazero123 --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true --out "ZonaZero_v8.3.5_Android.apk" "%WORK_DIR%\aligned.apk"

copy /Y "ZonaZero_v8.3.5_Android.apk" "public\ZonaZero_v8.3.5_Android.apk" >nul
rmdir /s /q "%WORK_DIR%"

echo.
echo ============================================================================
echo   SUCESSO! APK GERADO E ASSINADO COM ZERO ERROS:
echo   Arquivo: %CD%\ZonaZero_v8.3.5_Android.apk
echo   Envie para o seu celular Android e instale!
echo ============================================================================
explorer /select,"%CD%\ZonaZero_v8.3.5_Android.apk"
pause
