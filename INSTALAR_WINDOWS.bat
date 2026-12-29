@echo off
title Zona Zero: Battle Royale 3D - Instalador Windows
echo ========================================================
echo   ZONA ZERO: BATTLE ROYALE 3D - GERADOR DE INSTALADOR
echo ========================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERRO] Node.js nao encontrado! Instale em https://nodejs.org e tente novamente.
  pause
  exit /b 1
)

echo [1/3] Instalando dependencias...
call npm install --legacy-peer-deps
if %errorlevel% neq 0 (
  echo [ERRO] Falha ao instalar dependencias.
  pause
  exit /b 1
)

echo.
echo [2/3] Compilando jogo 3D e servidor LAN...
call npm run desktop:build
if %errorlevel% neq 0 (
  echo [ERRO] Falha ao compilar o projeto.
  pause
  exit /b 1
)

echo.
echo [3/3] Gerando instalador Windows (.exe) na pasta release\...
call npm run desktop:win
if %errorlevel% neq 0 (
  echo [ERRO] Falha ao gerar o instalador .exe.
  pause
  exit /b 1
)

echo.
echo ========================================================
echo   SUCESSO! Instalador gerado na pasta "release\".
echo ========================================================
explorer release
pause
