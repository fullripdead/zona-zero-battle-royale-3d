#!/usr/bin/env bash
set -e

echo "========================================================"
echo "  ZONA ZERO: BATTLE ROYALE 3D - INSTALADOR DESKTOP"
echo "========================================================"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERRO] Node.js nao encontrado. Instale o Node.js 20+ primeiro."
  exit 1
fi

echo "[1/3] Instalando dependencias..."
npm install --legacy-peer-deps

echo "[2/3] Compilando jogo 3D e servidor LAN..."
npm run desktop:build

echo "[3/3] Empacotando aplicativo desktop..."
OS_NAME="$(uname -s)"
if [ "$OS_NAME" = "Darwin" ]; then
  npm run desktop:mac
else
  npm run desktop:linux
fi

echo "========================================================"
echo "  SUCESSO! Instalador gerado na pasta release/"
echo "========================================================"
