// Teste extremo de FPS do Zona Zero Battle Royale 3D.
//
// Cena de estresse: partida solo com 149 bots no solo + jogador atirando e
// girando a mira por 15 s, na Cidade Central.
//   - cenario "real": bots nos pontos de queda reais (espalhados pelo mapa).
//   - cenario "extremo": todos os 149 bots agrupados em volta do jogador.
//
// Casos medidos:
//   1. GPU atual do PC (1024x576).
//   2. Celular fraco emulado classe Helio P80/G80 (Mali-G52 MC2, 8 nucleos,
//      4 GB, toque, 800x360 CSS DPR 2.7, CPU 4x mais lenta) - cenario real.
//   3. Mesmo celular, cenario extremo (CPU 4x).
//   4. Mesmo celular, cenario extremo no pior caso (CPU 6x).
//
// Uso: node perf_extremo.mjs   (precisa de dist/ compilado: npm run build)
import puppeteer from 'puppeteer-core';
import express from 'express';
import path from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 4183;
const DURATION_MS = 15000;
const WARMUP_MS = 3000;

const app = express();
app.use(express.static(path.resolve('dist')));
const server = await new Promise((resolve) => {
  const s = app.listen(PORT, '127.0.0.1', () => resolve(s));
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runCase({ name, mobile, cpuRate = 4, extreme }) {
  const args = [
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    mobile ? '--window-size=820,380' : '--window-size=1024,576',
  ];
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args,
    defaultViewport: mobile
      ? { width: 800, height: 360, deviceScaleFactor: 2.7, isMobile: true, hasTouch: true }
      : { width: 1024, height: 576 },
  });
  try {
    const page = await browser.newPage();
    if (mobile) {
      await page.setUserAgent(
        'Mozilla/5.0 (Linux; Android 10; Helio P80) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
      );
      await page.evaluateOnNewDocument(() => {
        Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8, configurable: true });
        Object.defineProperty(navigator, 'deviceMemory', { get: () => 4, configurable: true });
        Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5, configurable: true });
        try {
          Object.defineProperty(window, 'ontouchstart', { value: null, configurable: true, writable: true });
        } catch {
          /* ignora */
        }
        const spoof = (param) => {
          if (param === 37446) return 'Mali-G52 MC2'; // UNMASKED_RENDERER_WEBGL
          if (param === 37445) return 'ARM'; // UNMASKED_VENDOR_WEBGL
          return null;
        };
        for (const Ctor of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
          if (!Ctor) continue;
          const orig = Ctor.prototype.getParameter;
          Ctor.prototype.getParameter = function (p) {
            const v = spoof(p);
            return v !== null ? v : orig.call(this, p);
          };
        }
      });
    }
    const cdp = await page.createCDPSession();
    if (mobile && cpuRate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpuRate });

    const logs = [];
    page.on('console', (m) => {
      const t = m.text();
      if (/^\[GPU\]|^\[Qualidade\]/.test(t)) logs.push(t);
    });

    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('!!window.__zzEngine', { timeout: 180000 });
    const bootMs = Date.now() - t0;
    await sleep(2500);

    const setup = await page.evaluate((isExtreme) => {
      const e = window.__zzEngine;
      e.startMatch('solo', 'normal');
      // Coloca a partida direto no solo, na Cidade Central.
      e.phase = 'GROUND';
      e.planeActive = false;
      // Aplica o frustum do solo (no celular fraco corta o mapa em 420 m).
      e.syncCameraFrustum();
      const gy = e.world.getSupportHeight(4, 4, 250).y;
      e.player.position.set(4, gy + 0.15, 4);
      e.player.velocity.set(0, 0, 0);
      e.player.isGrounded = true;
      try {
        e.giveTdmLoadout();
      } catch {
        /* sem loadout: o teste continua */
      }
      let placed = 0;
      const bots = e.bots.bots;
      for (let i = 0; i < bots.length; i++) {
        const b = bots[i];
        if (b.state === 'DEAD' || b.state === 'DYING') continue;
        let x;
        let z;
        if (isExtreme) {
          const ang = i * 2.39996323;
          const r = 10 + (i % 40) * 5.2;
          x = Math.cos(ang) * r;
          z = Math.sin(ang) * r;
        } else {
          // Ponto de queda real do bot (espalhado pelo mapa, como no jogo normal).
          x = b.targetPos ? b.targetPos.x : (Math.random() - 0.5) * 1200;
          z = b.targetPos ? b.targetPos.z : (Math.random() - 0.5) * 1200;
        }
        const y = e.world.getSupportHeight(x, z, 250).y;
        b.position.set(x, y, z);
        b.state = 'LOOT';
        b.stateTimer = 1.2 + (i % 4) * 0.6;
        b.chuteDelay = 0;
        b.rig.parachute.visible = false;
        b.hp = 100;
        b.velY = 0;
        b.isGrounded = true;
        placed++;
      }

      return {
        placed,
        phase: e.phase,
        quality: e.settings.graphicsQuality,
        fpsLimit: e.settings.fpsLimit,
        gpu: e.gpuRendererName,
        deviceTier: e.deviceTier,
        veryLow: e.deviceVeryLow,
        weakMobile: e.deviceWeakMobile,
        isTouch: e.deviceIsTouch,
        dpr: e.renderer.getPixelRatio(),
        camFar: e.camera.far,
        renderSize: [e.renderer.domElement.width, e.renderer.domElement.height],
      };
    }, Boolean(extreme));

    await sleep(WARMUP_MS);

    const result = await page.evaluate(async (durationMs) => {
      const e = window.__zzEngine;
      e.mouseDownLeft = true;
      const dts = [];
      let maxCalls = 0;
      let maxTris = 0;
      let minVisibleBots = 9999;
      let maxVisibleBots = 0;
      const start = performance.now();
      let last = start;
      await new Promise((resolve) => {
        const loop = () => {
          const now = performance.now();
          dts.push(now - last);
          last = now;
          // Estresse: gira a mira, mantem o tiro e impede o jogador de morrer.
          e.player.yaw += 0.03;
          e.player.targetYaw = e.player.yaw;
          e.player.pitch = Math.sin(now * 0.0012) * 0.3;
          e.player.targetPitch = e.player.pitch;
          if (e.player.health < 70) e.player.health = 100;
          if (e.player.isDowned) e.player.isDowned = false;
          if (e.mouseDownLeft !== true) e.mouseDownLeft = true;
          const calls = e.renderer.info.render.calls;
          const tris = e.renderer.info.render.triangles;
          if (calls > maxCalls) maxCalls = calls;
          if (tris > maxTris) maxTris = tris;
          const vb = e.bots.getVisibleBotCount();
          if (vb < minVisibleBots) minVisibleBots = vb;
          if (vb > maxVisibleBots) maxVisibleBots = vb;
          if (now - start >= durationMs) {
            resolve();
            return;
          }
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
      });
      e.mouseDownLeft = false;
      dts.sort((a, b) => a - b);
      const n = dts.length;
      const sum = dts.reduce((a, b) => a + b, 0);
      const avgMs = sum / Math.max(1, n);
      const p = (q) => dts[Math.min(n - 1, Math.floor(q * n))];
      const worst = dts.slice(Math.floor(n * 0.99));
      const avgWorst = worst.reduce((a, b) => a + b, 0) / Math.max(1, worst.length);
      // 3 maiores engasgos com o instante (ms) em que aconteceram.
      const spikes = dts
        .map((ms, idx) => ({ ms, atMs: Math.round(dts.slice(0, idx + 1).reduce((a, b) => a + b, 0)) }))
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 3)
        .map((s) => ({ frameMs: +s.ms.toFixed(0), atMs: s.atMs }));
      return {
        frames: n,
        seconds: +(sum / 1000).toFixed(2),
        fpsAvg: +(1000 / avgMs).toFixed(1),
        fpsMedian: +(1000 / p(0.5)).toFixed(1),
        fps1Low: +(1000 / avgWorst).toFixed(1),
        frameMsP95: +p(0.95).toFixed(1),
        frameMsMax: +dts[n - 1].toFixed(1),
        spikes,
        engineFps: e.currentFps,
        pixelRatio: +e.renderer.getPixelRatio().toFixed(2),
        adaptScale: +e.adaptiveResolution.scale.toFixed(2),
        adaptiveTier: e.adaptivePerfTier,
        quality: e.settings.graphicsQuality,
        drawCallsMax: maxCalls,
        trianglesMax: maxTris,
        visibleBots: [minVisibleBots, maxVisibleBots],
        aliveBots: e.bots.bots.filter((b) => b.state !== 'DEAD' && b.state !== 'DYING').length,
        playerHealth: Math.round(e.player.health),
        particleCount: e.particles.getActiveCount(),
      };
    }, DURATION_MS);

    console.log(JSON.stringify({ name, mobile, cpuRate, extreme, bootMs, setup, result, logs }, null, 1));
    return { name, setup, result };
  } finally {
    await browser.close();
  }
}

const ONLY = process.env.ZZ_ONLY || '';
const cases = [
  {
    id: 'pc',
    name: 'PC (GTX 1650, 1024x576, cenario extremo: 149 bots agrupados)',
    mobile: false,
    extreme: true,
  },
  {
    id: 'mob-real',
    name: 'Celular fraco emulado (Helio P80/G80-class, CPU 4x, cenario real)',
    mobile: true,
    cpuRate: 4,
    extreme: false,
  },
  {
    id: 'mob-extremo',
    name: 'Celular fraco emulado (Helio P80/G80-class, CPU 4x, cenario extremo)',
    mobile: true,
    cpuRate: 4,
    extreme: true,
  },
  {
    id: 'mob-pior',
    name: 'Celular fraco emulado (pior caso, CPU 6x, cenario extremo)',
    mobile: true,
    cpuRate: 6,
    extreme: true,
  },
];
const out = [];
for (const c of cases) {
  if (ONLY && c.id !== ONLY) continue;
  out.push(await runCase(c));
}

console.log('\nRESUMO');
for (const c of out) {
  console.log(
    `${c.name}\n  media ${c.result.fpsAvg} FPS | mediana ${c.result.fpsMedian} | 1% low ${c.result.fps1Low} | ` +
      `draw calls ${c.result.drawCallsMax} | triangulos ${c.result.trianglesMax} | ${c.setup.quality} | ` +
      `weakMobile=${c.setup.weakMobile} | pixelRatio ${c.result.pixelRatio} -> ${c.result.adaptScale}`
  );
}
server.close();
