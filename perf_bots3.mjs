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
const out = await page.evaluate(async () => {
  const e = window.__zzEngine;
  e.startTdmMatch('tdm4', 'yard', 'normal');
  await new Promise((r) => setTimeout(r, 1500));
  const rows = [];
  for (const b of e.bots.bots) {
    if (b.state === 'DEAD' || b.state === 'DYING') continue;
    const near = e.world.queryNear(b.position.x, b.position.z, 1);
    const under = near
      .filter((c) => b.position.x >= c.minX && b.position.x <= c.maxX && b.position.z >= c.minZ && b.position.z <= c.maxZ)
      .map((c) => ({ top: +c.maxY.toFixed(2), min: +c.minY.toFixed(2), size: [+(c.maxX - c.minX).toFixed(1), +(c.maxZ - c.minZ).toFixed(1)] }));
    rows.push({
      id: b.id,
      y: +b.position.y.toFixed(2),
      ground: +e.world.getSupportHeight(b.position.x, b.position.z, 200).y.toFixed(2),
      supNow: +e.world.getSupportHeight(b.position.x, b.position.z, b.position.y).y.toFixed(2),
      grounded: b.isGrounded,
      velY: +b.velY.toFixed(1),
      under,
    });
  }
  const playerY = +e.player.position.y.toFixed(2);
  return { playerY, rows };
});
console.log(JSON.stringify(out, null, 1).slice(0, 3000));
await browser.close();
