// Random tapping on everything, on small and large phones, checking after every tap that nothing broke.
const { chromium } = require('playwright');
const path = require('path');
const RUNS = Number(process.env.RUNS || 12), STEPS = Number(process.env.STEPS || 700);
function rngFrom(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

(async () => {
  const browser = await chromium.launch();
  const problems = [];
  const reached = new Set(), acts = new Set();
  for (let run = Number(process.env.FROM || 0); run < RUNS; run++) {
    const rnd = rngFrom(4242 + run * 131);
    const size = [[390, 760], [320, 568], [430, 932], [844, 390]][run % 4];
    const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    // Seed the app's own randomness too, so a failing run can be replayed exactly.
    await page.addInitScript((seed) => { let a = seed >>> 0; Math.random = () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }, 99 + run);
    await require('./mock-catalog.js').install(page);
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')));
    page.on('console', (m) => { if (m.type() === 'error') pageErrors.push('console: ' + m.text()); });
    await page.goto('file://' + path.resolve(__dirname, '../index.html'));
    await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    // every third run uses the largest text size
    if (run % 3 === 2) await page.evaluate(() => { window.__grimoire.S.ui.text = 'larger'; window.__grimoire.render(); });
    const trail = [];
    for (let step = 0; step < STEPS; step++) {
      const r = [rnd(), rnd(), rnd(), rnd()];
      const res = await page.evaluate(([r0, r1, r2, r3]) => {
        const G = window.__grimoire, out = { did: '', bad: [] };
        const layer = ['#info-layer', '#tv-layer', '#card-layer', '#sheet-layer', '#app'].map((s) => document.querySelector(s)).find((el) => el.children.length > 0 || el.id === 'app');
        // sometimes type into a field
        const fields = [...layer.querySelectorAll('input[type=text], textarea:not([readonly])')].filter((el) => el.getClientRects().length > 0);
        if (fields.length && r0 < 0.06) {
          const el = fields[Math.floor(r1 * fields.length)];
          el.value = ['Zed', '', 'A very long name indeed', '<b>x</b> & "y"', 'Maximilian the Third', "O'Neil"][Math.floor(r2 * 6)];
          el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
          out.did = 'type:' + (el.id || el.dataset.in);
        } else {
          const selects = [...layer.querySelectorAll('select')].filter((el) => el.getClientRects().length > 0);
          if (selects.length && r0 < 0.12) {
            const el = selects[Math.floor(r1 * selects.length)];
            el.selectedIndex = Math.floor(r2 * el.options.length);
            el.dispatchEvent(new Event('change', { bubbles: true }));
            out.did = 'select:' + el.id;
          } else {
            let els = [...layer.querySelectorAll('[data-act]')].filter((el) => !el.disabled && el.getClientRects().length > 0);
            // do not spend the whole run abandoning games or wandering in the menu
            const rare = ['abandon', 'abandon-ask', 'again', 'to-setup', 'undo', 'menu', 'backup-load', 'report-clear', 'win-yes', 'end-set', 'end-open'];
            if (r3 > 0.07) { const common = els.filter((el) => rare.indexOf(el.dataset.act) < 0); if (common.length) els = common; }
            if (!els.length) { out.did = 'nothing-to-tap'; }
            else {
              const el = els[Math.floor(r1 * els.length)]; out.did = el.dataset.act + (el.dataset.step ? ':' + el.dataset.step : '');
              // now and then, check that undo puts the game back exactly as it was before the tap
              const probe = r2 < 0.06 && el.dataset.act !== 'undo';
              // contents are compared with keys in a fixed order: the order a save lists its fields in does not matter
              const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((o, k) => { o[k] = canon(v[k]); return o; }, {}) : v);
              const before = probe ? JSON.stringify(canon(G.S.game)) : '', depth = G.undoDepth, tabBefore = G.S.ui.tab;
              el.click();
              if (probe && G.undoDepth === depth + 1 && !G.errors.length) {
                G.A.undo();
                const now = JSON.stringify(canon(G.S.game));
                if (now !== before) { let at = 0; while (at < before.length && before[at] === now[at]) at++; out.bad.push('undo after "' + out.did + '" did not put the game back exactly: "…' + before.slice(Math.max(0, at - 90), at + 60) + '…" became "…' + now.slice(Math.max(0, at - 90), at + 60) + '…"'); }
                if (G.S.ui.tab !== tabBefore && G.S.game) out.bad.push('undo after "' + out.did + '" left a different tab: ' + tabBefore + ' -> ' + G.S.ui.tab);
                out.did += ' +undo';
              }
            }
          }
        }
        // ---- checks ----
        const S = G.S, g = S.game, E = G.E;
        const text = ['#app', '#sheet-layer', '#card-layer', '#info-layer', '#tv-layer'].map((s) => document.querySelector(s).innerText).join('\n');
        if (/undefined|NaN|\[object |null/.test(text.replace(/"[^"]*"/g, ''))) {
          const m = text.match(/.{0,40}(undefined|NaN|\[object |null).{0,40}/);
          if (!document.querySelector('#backup-out, #report-out')) out.bad.push('bad text: ' + (m ? m[0].replace(/\n/g, ' ') : ''));
        }
        if (document.documentElement.scrollWidth > window.innerWidth + 1) out.bad.push('page scrolls sideways: ' + document.documentElement.scrollWidth + ' > ' + window.innerWidth);
        if (document.querySelector('button button')) out.bad.push('nested buttons');
        { const seen = {}; for (const el of document.querySelectorAll('[id]')) { if (seen[el.id]) { out.bad.push('two elements share the id ' + el.id); break; } seen[el.id] = 1; } }
        for (const el of layer.querySelectorAll('button, input, select, textarea')) {
          if (!el.getClientRects().length) continue;
          const named = (el.textContent || '').trim() || el.getAttribute('aria-label') || (el.id && document.querySelector('label[for="' + el.id + '"]')) || el.closest('label');
          if (!named) { out.bad.push('control with no name: <' + el.tagName.toLowerCase() + ' id="' + el.id + '" class="' + el.className + '" data-act="' + (el.dataset.act || '') + '">'); break; }
        }
        // nothing a person needs to tap or read may hang off the side of the screen
        for (const el of layer.querySelectorAll('button, input, select, textarea, h2, h3, .card, .sheet, .info')) {
          const r = el.getBoundingClientRect();
          if (r.width && r.height && !el.closest('.steps') && (r.right > window.innerWidth + 2 || r.left < -2)) { out.bad.push('off the side of the screen: <' + el.tagName.toLowerCase() + ' class="' + el.className + '"> ' + (el.textContent || '').trim().slice(0, 40)); break; }
        }
        for (const el of layer.querySelectorAll('.btn, .pk, .tab, .mini, .switch, .stp, .icon-btn, .seg button, .opt, .tok')) {
          const r = el.getBoundingClientRect();
          if (r.width && r.height && (r.height < 30 || r.width < 30)) { out.bad.push('tap target too small (' + Math.round(r.width) + 'x' + Math.round(r.height) + '): ' + el.className + ' ' + (el.textContent || '').trim().slice(0, 30)); break; }
        }
        for (const el of layer.querySelectorAll('.btn')) {
          if (el.getClientRects().length && el.scrollWidth > el.clientWidth + 2) { out.bad.push('button text cut off: ' + el.textContent.trim().slice(0, 50)); break; }
        }
        if (G.errors.length) out.bad.push('fault logged: ' + JSON.stringify(G.errors[G.errors.length - 1]).slice(0, 400));
        if (!document.querySelector('#main').children.length) out.bad.push('empty screen');
        try { if (JSON.stringify(JSON.parse(JSON.stringify(S))) !== JSON.stringify(S)) out.bad.push('state not plain JSON'); } catch (e) { out.bad.push('state cannot be saved: ' + e.message); }
        if (g) {
          out.phase = g.phase + (g.night ? ':' + g.night.stepId : '');
          g.players.forEach((p) => { if (!E.ch(g, p.char)) out.bad.push('player with unknown character ' + p.char); if (p.char === 'drunk' && g.phase !== 'review' && !p.believes) out.bad.push('Drunk with no false role'); });
          if (g.phase === 'night' || g.phase === 'day' || g.phase === 'over') {
            const list = E.gameList(g);
            g.players.forEach((p) => { if (list.indexOf(p.char) < 0) out.bad.push('in play but off the list: ' + p.char); });
            document.querySelectorAll('#app [data-char], #sheet-layer [data-char], #card-layer [data-char], #app option, #sheet-layer option').forEach((el) => {
              const id = el.dataset.char || el.value;
              if (id && list.indexOf(id) < 0) out.bad.push('offered off-list: ' + id + ' in <' + (el.parentElement ? el.parentElement.className + '> ' + el.parentElement.textContent.slice(0, 140) : '') + ' | mode ' + g.sheetMode + ' | core ' + (g.sheetCore || []).length);
            });
          }
          if (g.phase === 'day' && !g.day) out.bad.push('day without day record');
          if (g.phase === 'night' && !g.night) out.bad.push('night without night record');
        }
        try { const saved = JSON.parse(localStorage.getItem('grimoire.v1')); if (saved && JSON.stringify(saved.game) !== JSON.stringify(S.game) && !/^type|^select|town-view|^tab|script-tab/.test(out.did)) out.bad.push('saved copy differs from the live game after ' + out.did); } catch (e) { /* storage not required */ }
        return out;
      }, r);
      trail.push(res.did); if (trail.length > 400) trail.shift();
      acts.add(res.did.split(':')[0]); if (res.phase) reached.add(res.phase);
      const bad = res.bad.concat(pageErrors.splice(0));
      if (bad.length) { problems.push(`run ${run} (${size.join('x')}) step ${step} after "${res.did}" [${res.phase || 'setup'}]: ${[...new Set(bad)].join(' | ')}\n   trail: ${trail.filter((x) => !/^(char-info|info-close|tab|script-tab|player|sheet-close|town-view|type|select)/.test(x)).slice(-40).join(' > ')}`); break; }
      if (rnd() < 0.012) {
        // a reload must bring back exactly the same game and setup
        // compared with keys in a fixed order: the order a save lists its fields in does not matter, what they hold does
        const snap = () => page.evaluate(() => { const sort = (v) => (Array.isArray(v) ? v.map(sort) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((o, k) => { o[k] = sort(v[k]); return o; }, {}) : v); const S = window.__grimoire.S; return JSON.stringify(sort({ game: S.game, setup: S.setup, known: S.known, history: S.history })); });
        const before = await snap();
        await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S); trail.push('RELOAD');
        const after = await snap();
        if (before !== after) {
          let at = 0; while (at < before.length && before[at] === after[at]) at++;
          problems.push(`run ${run} step ${step}: a reload changed the saved state near "…${before.slice(Math.max(0, at - 70), at + 50)}…" which became "…${after.slice(Math.max(0, at - 70), at + 50)}…"\n   trail: ${trail.slice(-12).join(' > ')}`); break;
        }
      }
    }
    await ctx.close();
  }
  await browser.close();
  const all = await (async () => { const b = await chromium.launch(); const p = await b.newPage(); await p.goto('file://' + path.resolve(__dirname, '../index.html')); await p.waitForFunction(() => window.__grimoire); const k = await p.evaluate(() => Object.keys(window.__grimoire.A)); await b.close(); return k; })();
  console.log('distinct taps used:', acts.size, 'of', all.length, '| game states reached:', reached.size);
  console.log('never tapped:', all.filter((a) => !acts.has(a)).join(', ') || 'none');
  console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : `no problems in ${RUNS} runs of ${STEPS} random taps`);
  process.exit(problems.length ? 1 : 0);
})();
