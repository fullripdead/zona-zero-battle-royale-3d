/* eslint-disable @typescript-eslint/no-require-imports */
const { app, BrowserWindow, session, shell } = require('electron');
const path = require('node:path');
const net = require('node:net');
const fs = require('node:fs');
const http = require('node:http');

let mainWindow = null;

/**
 * Testa a porta no MESMO endereço usado pelo servidor embutido (0.0.0.0).
 * Testar apenas em 127.0.0.1 dava falso "livre" quando outra instância/dev server
 * já ocupava a porta, e o app morria com EADDRINUSE ao abrir.
 */
function isPortFree(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => tester.close(() => resolve(true)));
    tester.listen(port, '0.0.0.0');
  });
}

async function findFreePort(preferred = 3000) {
  for (let offset = 0; offset < 12; offset++) {
    if (await isPortFree(preferred + offset)) return preferred + offset;
  }
  const anyPort = net.createServer();
  const port = await new Promise((resolve) => {
    anyPort.once('error', () => resolve(preferred));
    anyPort.listen(0, '0.0.0.0', () => {
      const addr = anyPort.address();
      resolve(typeof addr === 'object' && addr ? addr.port : preferred);
    });
  });
  await new Promise((resolve) => anyPort.close(() => resolve()));
  return port;
}

function isAddressInUse(err) {
  return Boolean(err) && (err.code === 'EADDRINUSE' || /EADDRINUSE|address already in use/i.test(String(err.message || '')));
}

function waitForPort(port, timeoutMs = 8000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const sock = net.connect(port, '127.0.0.1');
      sock.once('connect', () => {
        sock.destroy();
        resolve();
      });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() - start > timeoutMs) {
          reject(new Error('Timeout waiting for local server'));
        } else {
          setTimeout(attempt, 60);
        }
      });
    };
    attempt();
  });
}

/**
 * Sobe o servidor LAN embutido. O `listen()` dele é assíncrono: um EADDRINUSE chega
 * como uncaughtException no processo principal (o famoso "JavaScript error occurred in
 * the main process"). Capturamos durante a inicialização para cair no retry/fallback.
 */
async function startLanServer(port, bundledServer, distDir) {
  process.env.NODE_ENV = 'production';
  process.env.PORT = String(port);
  process.env.STATIC_DIST_DIR = distDir;

  await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      process.removeListener('uncaughtException', onUncaught);
      if (err) reject(err);
      else resolve();
    };
    const onUncaught = (err) => finish(err || new Error('Falha ao iniciar servidor local'));
    process.on('uncaughtException', onUncaught);
    try {
      const resolved = require.resolve(bundledServer);
      delete require.cache[resolved];
      require(bundledServer);
    } catch (err) {
      finish(err);
      return;
    }
    waitForPort(port, 8000).then(() => finish(), (err) => finish(err));
  });
}

// Fallback estático (SPA) usado se o servidor LAN não puder ser iniciado
async function startStaticFallback(port) {
  const rootDir = path.resolve(__dirname, '..');
  const distDir = path.join(rootDir, 'dist');
  process.env.PORT = String(port);
  process.env.STATIC_DIST_DIR = distDir;

  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.json': 'application/json',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
  };
  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    let filePath = path.join(distDir, reqPath === '/' ? 'index.html' : reqPath);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(distDir, 'index.html');
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
}

async function bootLocalServer() {
  const rootDir = path.resolve(__dirname, '..');
  const distDir = path.join(rootDir, 'dist');
  const bundledServer = path.join(rootDir, 'dist-server', 'server.cjs');
  let port = await findFreePort(3000);

  if (fs.existsSync(bundledServer)) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await startLanServer(port, bundledServer, distDir);
        return port;
      } catch (err) {
        console.error(`[Electron] Servidor LAN indisponivel na porta ${port}:`, err);
        port = await findFreePort(port + 1);
      }
    }
  }

  // "Último recurso": o jogo abre mesmo sem servidor LAN/salas online
  console.error(`[Electron] Usando servidor estatico na porta ${port}`);
  await startStaticFallback(port);
  return port;
}

async function createMainWindow() {
  const port = await bootLocalServer();

  // Limpa cache HTTP e service workers antigos a cada abertura (mantém localStorage).
  try {
    await session.defaultSession.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] });
    await session.defaultSession.clearCache();
  } catch (err) {
    console.warn('[Electron] Falha ao limpar cache antigo:', err);
  }

  // Permite Pointer Lock (mira do mouse no 3D FPS), WebGL e conexões multiplayer LAN diretas sem bloqueios
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(true);
  });
  session.defaultSession.setPermissionCheckHandler(() => true);

  // Garante acesso livre a outros Hosts na Rede LAN (CORS / Private Network Access)
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...(details.responseHeaders || {}) };
    const hasOriginHeader = Object.keys(headers).some(
      (k) => k.toLowerCase() === 'access-control-allow-origin'
    );
    if (!hasOriginHeader) {
      headers['Access-Control-Allow-Origin'] = ['*'];
    }
    headers['Access-Control-Allow-Private-Network'] = ['true'];
    callback({ responseHeaders: headers });
  });

  const iconPath =
    process.platform === 'win32'
      ? path.join(__dirname, '..', 'public', 'icon.ico')
      : path.join(__dirname, '..', 'public', 'pwa-512x512.png');

  // Adapta a janela ao formato do monitor: em 21:9 (ultrawide) abre bem maior,
  // aproveitando a largura extra sem estourar a área útil da tela.
  let winWidth = 1440;
  let winHeight = 900;
  try {
    const { screen } = require('electron');
    const area = screen.getPrimaryDisplay().workAreaSize;
    const aspect = area.width / Math.max(1, area.height);
    const targetWidth = aspect >= 2.0 ? area.width * 0.94 : Math.min(1440, area.width * 0.92);
    winWidth = Math.max(1024, Math.round(Math.min(targetWidth, area.width - 40)));
    winHeight = Math.max(680, Math.round(Math.min(winWidth / aspect, area.height - 60)));
  } catch {
    // Sem acesso ao módulo screen: mantém o tamanho padrão
  }

  mainWindow = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    minWidth: 1024,
    minHeight: 680,
    title: 'Zona Zero: Battle Royale 3D (LAN Nativo)',
    backgroundColor: '#090B0E',
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      allowRunningInsecureContent: true,
      // Mantém o loop de render/mouse em tempo real mesmo com a janela sem foco
      backgroundThrottling: false,
    },
  });

  // Nunca abre abas externas no navegador
  mainWindow.webContents.setWindowOpenHandler(() => {
    return { action: 'deny' };
  });

  mainWindow.loadURL(`http://127.0.0.1:${port}`);
}

app.setAppUserModelId('com.fullripdead.zonazero');
app.commandLine.appendSwitch('enable-webgl');
// Deixa o Chromium escolher a GPU automaticamente (evita forçar adaptador incompatível).
app.commandLine.appendSwitch('use-angle', 'd3d11');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('disable-features', 'BlockInsecurePrivateNetworkRequests');

/**
 * Diagnóstico opcional da GPU: com ZZ_GPU_LOG=<arquivo> o app grava qual adaptador
 * está ativo e o status do WebGL, permitindo conferir se a GPU dedicada entrou em uso.
 */
async function writeGpuReport() {
  const outPath = process.env.ZZ_GPU_LOG;
  if (!outPath) return;
  try {
    const info = await app.getGPUInfo('complete');
    const status = app.getGPUFeatureStatus();
    fs.writeFileSync(
      outPath,
      JSON.stringify({ commandLine: app.commandLine.getSwitchValue('use-angle'), gpuDevice: info.gpuDevice, status }, null, 2),
      'utf8'
    );
  } catch (err) {
    try {
      fs.writeFileSync(outPath, `erro: ${String(err)}`, 'utf8');
    } catch {
      // Sem permissão de escrita: ignora o diagnóstico
    }
  }
}

// Instância única: abrir o jogo de novo foca a janela existente em vez de
// tentar subir um segundo servidor na mesma porta.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app
    .whenReady()
    .then(async () => {
      await writeGpuReport();
      await createMainWindow();
    })
    .catch((err) => {
      console.error('[Electron] Falha ao abrir a janela do jogo:', err);
    });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
