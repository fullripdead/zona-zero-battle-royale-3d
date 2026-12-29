#!/usr/bin/env bash
cd "$(dirname "$0")"
echo "Sincronizando sons de public/sounds para dist/sounds..."
if [ -d public/sounds ]; then
  mkdir -p dist/sounds
  cp -r public/sounds/* dist/sounds/ 2>/dev/null
fi
echo "Iniciando servidor web de teste (build existente)..."
PORT=4173 npm run preview -- --host 127.0.0.1 &
sleep 6
if command -v start >/dev/null 2>&1; then
  start "http://127.0.0.1:4173"
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "http://127.0.0.1:4173"
fi
wait