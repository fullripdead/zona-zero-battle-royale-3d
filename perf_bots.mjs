// Script temporário: mede altura/colisão dos bots no TDM.
import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--window-size=1024,576'],
  defaultViewport: { width: 1024, height: 576 },
});
const page = await browser.newPage();
await page.goto('http://127.0.0.1:4173/', { waitUntil: 'load', timeout: 120000 });
await page.waitForFunction('!!window.__zzEngine', { timeout: 120000 });
await new Promise((r) => setTimeout(r, 6000));

const report = async (label) =>
  page
    .evaluate(async (lab) => {
      const e = window.__zzEngine;
      const worst = [];
      let floating = 0;
      let sunk = 0;
      let inWall = 0;
      let outside = 0;
      for (let step = 0; step < 40; step++) {
        for (const b of e.bots.bots) {
          if (b.state === 'DEAD' || b.state === 'DYING') continue;
          const ground = e.world.getSupportHeight(b.position.x, b.position.z, 200).y;
          const dy = b.position.y - ground;
          if (dy > 0.9) floating++;
          if (dy < -0.25) sunk++;
          // dentro do footprint de um colisor sólido?
          const near = e.world.queryNear(b.position.x, b.position.z, 1.2);
          for (const c of near) {
            if (
              b.position.x > c.minX + 0.15 &&
              b.position.x < c.maxX - 0.15 &&
              b.position.z > c.minZ + 0.15 &&
              b.position.z < c.maxZ - 0.15 &&
              b.position.y + 0.4 < c.maxY &&
              b.position.y + 1.5 > c.minY
            ) {
              inWall++;
              worst.push({
                id: b.id,
                state: b.state,
                dy: +dy.toFixed(2),
                boxTop: +c.maxY.toFixed(2),
              });
              break;
            }
          }
          const arena = e.tdmArena;
          if (arena && Math.hypot(b.position.x - arena.x, b.position.z - arena.z) > arena.size * 0.5) {
            outside++;
          }
        }
        await new Promise((r) => setTimeout(r, 120));
      }
      const ys = e.bots.bots
        .filter((b) => b.state !== 'DEAD' && b.state !== 'DYING')
        .map((b) => +(b.position.y - e.world.getSupportHeight(b.position.x, b.position.z, 200).y).toFixed(2));
      return {
        lab,
        floatingSamples: floating,
        sunkSamples: sunk,
        inWallSamples: inWall,
        outsideSamples: outside,
        worst: worst.slice(0, 5),
        ysNow: ys,
      };
    }, label)
    .then((r) => console.log(JSON.stringify(r)));

await page.evaluate(() => window.__zzEngine.startTdmMatch('tdm4', 'yard', 'normal'));
await new Promise((r) => setTimeout(r, 1200));
await report('TDM inicio');
await new Promise((r) => setTimeout(r, 5000));
await report('TDM 6s');
await new Promise((r) => setTimeout(r, 5000));
await report('TDM 11s');
await browser.close();
