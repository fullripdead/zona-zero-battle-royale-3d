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
  const floor = e.tdmArena && e.tdmArena.y !== undefined ? 0 : 0;
  const traces = {};
  for (let t = 0; t < 60; t++) {
    for (const b of e.bots.bots) {
      if (b.state === 'DEAD' || b.state === 'DYING') continue;
      const g = e.groundHeightAt ? e.groundHeightAt(b.position.x, b.position.z) : 0;
      const dy = +(b.position.y - g).toFixed(2);
      if (dy > 0.7 || dy < -0.25) {
        (traces[b.id] ||= []).push({ t, dy, st: b.state });
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  const summary = Object.entries(traces).map(([id, list]) => ({
    id,
    n: list.length,
    maxDy: Math.max(...list.map((x) => x.dy)),
    minDy: Math.min(...list.map((x) => x.dy)),
    states: [...new Set(list.map((x) => x.st))],
  }));
  return { summary, arenaY: e.tdmArena?.x, floorSample: e.bots.bots[0] ? +e.bots.bots[0].position.y.toFixed(2) : 0 };
});
console.log(JSON.stringify(out, null, 1).slice(0, 2500));
await browser.close();
