@echo off
setlocal
cd /d "%~dp0"
title Zona Zero - Online Cloudflare
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0iniciar_online_cloudflare.ps1" %*
if errorlevel 1 pause
