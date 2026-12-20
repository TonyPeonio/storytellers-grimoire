// Serves the folder over http and checks the app still opens, with its saved game, when the network is gone.
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = path.resolve(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const out = '/tmp/claude-0/s/985934599581/scratchpad/shots';
(async () => {
  const server = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
  }).listen(0);
  const port = server.address().port;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(800);
  await page.locator('[data-act="deal"]').click();
  await page.locator('.li.tap .clink').first().click();
  await page.screenshot({ path: `${out}/info.png` });
  await page.locator('[data-act="info-close"]').click();
  await page.screenshot({ path: `${out}/deal2.png` });
  await page.locator('[data-act="begin-night1"]').click();
  server.close(); await new Promise((r) => setTimeout(r, 200));
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => window.__grimoire && window.__grimoire.S, null, { timeout: 8000 });
  const phase = await page.evaluate(() => window.__grimoire.S.game && window.__grimoire.S.game.phase);
  const styled = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  console.log('offline reload: phase =', phase, '| background =', styled, '| errors =', errors.length ? errors : 'none');
  await browser.close();
  process.exit(phase === 'night' && styled === 'rgb(21, 17, 27)' && !errors.length ? 0 : 1);
})();
