@echo off
cd /d "%~dp0"
echo Sincronizando sons de public\sounds para dist\sounds...
if exist "public\sounds" (
  if not exist "dist\sounds" mkdir "dist\sounds"
  xcopy "public\sounds\*" "dist\sounds\" /E /I /Y >nul
)
echo Iniciando servidor web de teste (build existente)...
start "Zona Zero Web" cmd /k "npm run preview -- --host 127.0.0.1"
timeout /t 6 >nul
start "" "http://127.0.0.1:4173"
echo Servidor iniciado. Feche a janela "Zona Zero Web" para parar.