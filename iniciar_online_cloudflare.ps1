# Zona Zero - jogo online pelo Cloudflare em um clique.
# Sobe o servidor de producao na porta 3000, abre o tunel do cloudflared
# e mostra a URL publica para os amigos.
param(
  [switch]$SemNavegador
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Set-Location $root
$porta = 3000
$localUrl = "http://127.0.0.1:$porta"

function Write-Step([string]$msg) {
  Write-Host "[ZONA ZERO] $msg" -ForegroundColor Cyan
}

function Test-Servidor {
  try {
    $r = Invoke-WebRequest -Uri "$localUrl/api/ping" -UseBasicParsing -TimeoutSec 3
    return ($r.StatusCode -eq 200 -and $r.Content.Trim() -eq 'ok')
  } catch {
    return $false
  }
}

function Test-UrlPublica([string]$u) {
  try {
    $r = Invoke-WebRequest -Uri "$u/api/ping" -UseBasicParsing -TimeoutSec 5
    return ($r.StatusCode -eq 200 -and $r.Content.Trim() -eq 'ok')
  } catch {
    return $false
  }
}

# 1) Localiza o cloudflared
$cf = $null
$cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
if ($cmd) { $cf = $cmd.Source }
if (-not $cf) {
  foreach ($p in @("${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe", "$env:ProgramFiles\cloudflared\cloudflared.exe")) {
    if (Test-Path $p) { $cf = $p; break }
  }
}
if (-not $cf) {
  Write-Host "[ERRO] cloudflared nao encontrado." -ForegroundColor Red
  Write-Host "Instale com: winget install --id Cloudflare.cloudflared" -ForegroundColor Yellow
  exit 1
}

# 2) Garante o build de producao
if (-not (Test-Path (Join-Path $root 'dist\index.html'))) {
  Write-Step "Build nao encontrado. Gerando build de producao (npm run build)..."
  & npm run build
  if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERRO] Falha no build de producao." -ForegroundColor Red
    exit 1
  }
}

$logDir = Join-Path $env:TEMP 'zona-zero-online'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$serverLog = Join-Path $logDir 'servidor.log'
$tunnelLog = Join-Path $logDir 'tunel.log'
$tunnelOut = Join-Path $logDir 'tunel.out.log'

# 3) Sobe o servidor de producao (se ainda nao estiver rodando)
$serverProc = $null
if (Test-Servidor) {
  Write-Step "Servidor de producao ja esta rodando na porta $porta."
} else {
  Write-Step "Subindo servidor de producao na porta $porta..."
  Remove-Item $serverLog -ErrorAction SilentlyContinue
  $serverProc = Start-Process -FilePath 'cmd.exe' `
    -ArgumentList "/c set NODE_ENV=production&&set PORT=$porta&&npx tsx server.ts > `"$serverLog`" 2>&1" `
    -WorkingDirectory $root -WindowStyle Hidden -PassThru
  $ok = $false
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 1000
    if (Test-Servidor) { $ok = $true; break }
    if ($serverProc.HasExited) { break }
  }
  if (-not $ok) {
    Write-Host "[ERRO] O servidor nao respondeu na porta $porta." -ForegroundColor Red
    if (Test-Path $serverLog) { Get-Content $serverLog -Tail 20 }
    if ($serverProc -and -not $serverProc.HasExited) { & taskkill /PID $serverProc.Id /T /F | Out-Null }
    exit 1
  }
  Write-Step "Servidor online: $localUrl"
}

# 4) Abre o tunel do Cloudflare
$tunnelProc = $null
$publicUrl = $null
try {
  Remove-Item $tunnelLog, $tunnelOut -ErrorAction SilentlyContinue
  Write-Step "Abrindo tunel do Cloudflare..."
  $tunnelProc = Start-Process -FilePath $cf `
    -ArgumentList "tunnel --url $localUrl --no-autoupdate" `
    -WorkingDirectory $root -WindowStyle Hidden -PassThru `
    -RedirectStandardError $tunnelLog -RedirectStandardOutput $tunnelOut

  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 1000
    foreach ($f in @($tunnelLog, $tunnelOut)) {
      if (Test-Path $f) {
        $m = Select-String -Path $f -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -AllMatches -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($m) { $publicUrl = $m.Matches[0].Value; break }
      }
    }
    if ($publicUrl) { break }
    if ($tunnelProc.HasExited) { break }
  }
  if (-not $publicUrl) {
    Write-Host "[ERRO] Nao foi possivel obter a URL do tunel." -ForegroundColor Red
    if (Test-Path $tunnelLog) { Get-Content $tunnelLog -Tail 20 }
    exit 1
  }

  try { Set-Clipboard -Value $publicUrl } catch {}

  Write-Host ""
  Write-Host "==================================================================" -ForegroundColor Green
  Write-Host "  ZONA ZERO - ONLINE PELO CLOUDFLARE" -ForegroundColor Green
  Write-Host ""
  Write-Host "  URL PUBLICA (mande para os amigos):" -ForegroundColor Yellow
  Write-Host "  $publicUrl" -ForegroundColor White
  Write-Host "  (copiada para a area de transferencia)" -ForegroundColor DarkGray
  Write-Host ""
  Write-Host "  1. Abra a URL no navegador e crie a sala no modo Online." -ForegroundColor Gray
  Write-Host "  2. Clique em 'Copiar Link de Convite' e envie aos amigos." -ForegroundColor Gray
  Write-Host "  3. No APK/EXE, cole a URL no campo 'Host LAN' e digite o codigo." -ForegroundColor Gray
  Write-Host "==================================================================" -ForegroundColor Green
  Write-Host ""

  # 5) Espera a URL publica responder (o DNS do trycloudflare pode levar alguns minutos)
  Write-Step "Aguardando a URL publica ficar acessivel (pode levar alguns minutos)..."
  try { & ipconfig /flushdns | Out-Null } catch {}
  $acessivel = $false
  for ($i = 0; $i -lt 60; $i++) {
    if (Test-UrlPublica $publicUrl) { $acessivel = $true; break }
    if ($tunnelProc.HasExited) { break }
    Start-Sleep -Milliseconds 1000
    if (($i % 15) -eq 14) { try { & ipconfig /flushdns | Out-Null } catch {} }
  }
  if ($acessivel) {
    Write-Step "URL publica acessivel!"
    if (-not $SemNavegador) {
      Write-Step "Abrindo o jogo no navegador..."
      try { Start-Process $publicUrl } catch {}
    }
  } else {
    Write-Host "[AVISO] A URL ainda nao respondeu. Continuo tentando e abro o navegador assim que ela responder." -ForegroundColor Yellow
  }

  Write-Host ""
  Write-Host "  Online ativo. MANTENHA ESTA JANELA ABERTA." -ForegroundColor Yellow
  Write-Host "  Pressione Ctrl+C para encerrar o servidor e o tunel." -ForegroundColor Yellow
  Write-Host ""

  # 6) Mantem tudo rodando ate o usuario fechar
  $tentativa = 0
  while ($true) {
    Start-Sleep -Seconds 2
    if ($tunnelProc.HasExited) {
      Write-Host "[ERRO] O tunel do Cloudflare caiu. Feche esta janela e abra o atalho de novo." -ForegroundColor Red
      break
    }
    if ($serverProc -and $serverProc.HasExited) {
      Write-Host "[ERRO] O servidor caiu. Feche esta janela e abra o atalho de novo." -ForegroundColor Red
      break
    }
    if (-not $acessivel) {
      $tentativa++
      if (($tentativa % 10) -eq 0) {
        if (Test-UrlPublica $publicUrl) {
          $acessivel = $true
          Write-Step "URL publica acessivel! Jogue agora: $publicUrl"
          if (-not $SemNavegador) {
            Write-Step "Abrindo o jogo no navegador..."
            try { Start-Process $publicUrl } catch {}
          }
        }
      }
    }
  }
} finally {
  if ($tunnelProc -and -not $tunnelProc.HasExited) { & taskkill /PID $tunnelProc.Id /T /F | Out-Null }
  if ($serverProc -and -not $serverProc.HasExited) { & taskkill /PID $serverProc.Id /T /F | Out-Null }
}
