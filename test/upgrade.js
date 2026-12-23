// Saves made by earlier versions of the app, and damaged saves, must open in this version without a fault.
// Usage: OLD=/path/with/one/folder/per/old/version node test/upgrade.js
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
const OLD = process.env.OLD;
const current = 'file://' + path.resolve(__dirname, '../index.html');
function rngFrom(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

(async () => {
  const browser = await chromium.launch();
  const problems = [];
  const saves = [];
  // 1. make saves with each old version by tapping around in it
  const versions = OLD && fs.existsSync(OLD) ? fs.readdirSync(OLD).filter((d) => fs.existsSync(path.join(OLD, d, 'index.html'))) : [];
  for (const v of versions) {
    for (let k = 0; k < 6; k++) {
      const rnd = rngFrom(k * 97 + v.length);
      const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });
      const page = await ctx.newPage();
      await page.route(/botc-release|release\.botc\.app/, (r) => r.abort());
      await page.goto('file://' + path.join(OLD, v, 'index.html'));
      await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
      const steps = 40 + k * 60;
      for (let i = 0; i < steps; i++) {
        await page.evaluate(([a, b]) => {
          const layer = ['#info-layer', '#tv-layer', '#card-layer', '#sheet-layer', '#app'].map((s) => document.querySelector(s)).filter(Boolean).find((el) => el.children.length > 0 || el.id === 'app');
          let els = [...layer.querySelectorAll('[data-act]')].filter((el) => !el.disabled && el.getClientRects().length > 0);
          const rare = ['abandon', 'abandon-ask', 'again', 'to-setup', 'undo', 'menu', 'backup-load', 'win-yes', 'end-set', 'end-open'];
          if (a > 0.05) { const c = els.filter((el) => rare.indexOf(el.dataset.act) < 0); if (c.length) els = c; }
          if (els.length) els[Math.floor(b * els.length)].click();
        }, [rnd(), rnd()]);
      }
      const dump = await page.evaluate(() => ({ main: localStorage.getItem('grimoire.v1'), undo: localStorage.getItem('grimoire.v1.undo') }));
      if (dump.main) saves.push({ from: v + ' #' + k, main: dump.main, undo: dump.undo });
      await ctx.close();
    }
  }
  // 2. damaged saves: take real ones and break them in random ways
  const rnd = rngFrom(777);
  const damage = (json) => {
    const obj = JSON.parse(json);
    const paths = [];
    const walk = (o, p) => { if (o && typeof o === 'object') Object.keys(o).forEach((k) => { paths.push(p.concat(k)); if (paths.length < 4000) walk(o[k], p.concat(k)); }); };
    walk(obj, []);
    for (let n = 0; n < 1 + Math.floor(rnd() * 3); n++) {
      const p = paths[Math.floor(rnd() * paths.length)];
      let o = obj; for (let i = 0; i < p.length - 1 && o; i++) o = o[p[i]];
      if (!o || typeof o !== 'object') continue;
      const key = p[p.length - 1], how = Math.floor(rnd() * 6);
      if (how === 0) delete o[key]; else o[key] = [null, 'zzz', 42, [], {}][how - 1];
    }
    return JSON.stringify(obj);
  };
  const base = saves.slice();
  for (let i = 0; i < 240 && base.length; i++) { const s = base[Math.floor(rnd() * base.length)]; saves.push({ from: s.from + ' damaged ' + i, main: damage(s.main), undo: rnd() < 0.3 ? 'not json' : s.undo }); }
  saves.push({ from: 'not json at all', main: '{{{', undo: null }, { from: 'wrong shape', main: '[1,2,3]', undo: '{}' }, { from: 'empty object', main: '{}', undo: null }, { from: 'v1 with nothing', main: '{"v":1}', undo: null });

  // 3. open each in the current version and use it
  let opened = 0, withGame = 0, dropped = 0, setAside = 0;
  for (const s of saves) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join(' ')));
    await require('./mock-catalog.js').install(page);
    await page.addInitScript((save) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('grimoire.v1', save.main); if (save.undo) localStorage.setItem('grimoire.v1.undo', save.undo); sessionStorage.setItem('seeded', '1'); } }, s);
    await page.goto(current);
    try { await page.waitForFunction(() => window.__grimoire && window.__grimoire.S, null, { timeout: 5000 }); }
    catch (e) { problems.push(s.from + ': the app did not start. ' + errs.join(' | ')); await ctx.close(); continue; }
    opened++;
    const r2 = rngFrom(opened * 31);
    let bad = '';
    for (let i = 0; i < 90 && !bad; i++) {
      bad = await page.evaluate(([a, b]) => {
        const G = window.__grimoire;
        const layer = ['#info-layer', '#tv-layer', '#card-layer', '#sheet-layer', '#app'].map((x) => document.querySelector(x)).find((el) => el.children.length > 0 || el.id === 'app');
        let els = [...layer.querySelectorAll('[data-act]')].filter((el) => !el.disabled && el.getClientRects().length > 0);
        const rare = ['abandon', 'abandon-ask', 'again', 'to-setup', 'menu', 'backup-load', 'report-clear', 'history-clear'];
        if (a > 0.05) { const c = els.filter((el) => rare.indexOf(el.dataset.act) < 0); if (c.length) els = c; }
        if (els.length) els[Math.floor(b * els.length)].click();
        // being told that an unreadable game was set aside is the app working as intended, not a fault
        const real = G.errors.filter((e) => !/could not be opened and was set aside/.test(e.message));
        if (real.length) return 'fault: ' + JSON.stringify(real[real.length - 1]).slice(0, 500);
        if (/could not be shown/.test(document.querySelector('#main').innerText)) return 'crash screen';
        if (/undefined|NaN|\[object /.test(document.querySelector('#app').innerText)) return 'bad text: ' + (document.querySelector('#app').innerText.match(/.{0,50}(undefined|NaN|\[object ).{0,30}/) || [''])[0].replace(/\n/g, ' ');
        return '';
      }, [r2(), r2()]);
    }
    const info = await page.evaluate(() => ({ game: !!window.__grimoire.S.game, aside: !!localStorage.getItem('grimoire.v1.rescue') }));
    if (info.game) withGame++; else dropped++;
    if (info.aside) setAside++;
    if (/^[0-9a-f]{7} #\d+$/.test(s.from) && info.aside) problems.push(s.from + ': an undamaged save from an earlier version was not opened');
    if (bad || errs.length) problems.push(s.from + ': ' + [bad].concat(errs).filter(Boolean).join(' | '));
    await ctx.close();
  }
  await browser.close();
  console.log('old versions used:', versions.join(', ') || 'none', '| saves tried:', saves.length, '| opened:', opened, '| kept a game:', withGame, '| without a game:', dropped, '| unreadable games set aside:', setAside);
  console.log(problems.length ? 'PROBLEMS (' + problems.length + '):\n' + problems.slice(0, 12).join('\n') : 'no problems');
  process.exit(problems.length ? 1 : 0);
})();
