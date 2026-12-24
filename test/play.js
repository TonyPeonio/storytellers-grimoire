// Plays whole games through the real interface with random choices, at every player count.
const { chromium } = require('playwright');
const path = require('path');
const out = process.env.OUT || '/tmp/claude-0/s/985934599581/scratchpad/shots';
require('fs').mkdirSync(out, { recursive: true });
const GAMES = Number(process.env.GAMES || 44);
const SHOTS = process.env.SHOTS === '1';

function rngFrom(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const seenSteps = new Set(), seenOpts = new Set(), outcomes = {};
  let shotN = 0, checks = 0;
  for (let gi = 0; gi < GAMES; gi++) {
    const count = 5 + (gi % 11);
    const rnd = rngFrom(1000 + gi * 77);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await require('./mock-catalog.js').install(page);
    page.on('pageerror', (e) => errors.push(`game ${gi} (${count}p) PAGEERROR ${e.message}\n${e.stack}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`game ${gi} CONSOLE ${m.text()}`); });
    await page.goto('file://' + path.resolve(__dirname, '../index.html'));
    await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    const shot = async (name) => { if (!SHOTS) return; shotN++; await page.screenshot({ path: `${out}/p${String(shotN).padStart(3, '0')}-${name}.png` }); };
    const has = (sel) => page.locator(sel).count().then((n) => n > 0);
    const click = async (sel) => { await page.locator(sel).first().click(); };
    let auditFn = async () => {};
    const closeCard = async () => { if (await has('#card-layer [data-act="card-close"]')) { await auditFn('card'); await shot('card'); await click('#card-layer [data-act="card-close"]'); } };
    const pickRandom = async (scope, n) => {
      for (let k = 0; k < n; k++) {
        const els = page.locator(`${scope} .pk:not([disabled]):not(.on)`);
        const c = await els.count();
        if (!c) return;
        await els.nth(Math.floor(rnd() * c)).click();
      }
    };
    // setup: set the count
    let cur = await page.evaluate(() => window.__grimoire.S.setup.count);
    while (cur !== count) { await click(`[data-act="count"][data-d="${cur < count ? 1 : -1}"]`); cur += cur < count ? 1 : -1; }
    if (gi % 4 === 1) { await click('[data-act="edit-script"]'); await click('[data-act="toggle-char"][data-id="plaguecarrier"]'); await click('[data-act="toggle-char"][data-id="saboteur"]'); await click('[data-act="tab"][data-t="setup"]'); }
    if (count < 7 && gi % 2 === 0) await click('[data-act="small-set"][data-v="big"]');
    await click(`[data-act="style-set"][data-k="length"][data-v="${['short', 'standard', 'long'][gi % 3]}"]`);
    await click(`[data-act="style-set"][data-k="feel"][data-v="${['any', 'simple', 'murky'][Math.floor(gi / 3) % 3]}"]`);
    if (gi % 4 === 2) {
      await click('[data-act="edit-script"]'); await click('[data-act="custom-new"]');
      await page.waitForSelector('#cat-results .char-row');
      for (const q of ['lamplighter', 'bell', 'ratcatcher', 'cutpurse', 'marsh']) { await page.fill('#cat-q', q); await click('#cat-results [data-act="cat-add"]'); }
      await click('#sheet-layer [data-act="sheet-close"]'); await click('[data-act="tab"][data-t="setup"]');
    }
    await click('[data-act="deal"]');
    if (gi === 0) await shot('deal');
    if (gi % 3 === 0) { await click('[data-act="reroll"]'); await click('[data-act="reseat"]'); }
    if (gi % 5 === 0) {
      await click('[data-act="start-reveal"]');
      for (let i = 0; i < count; i++) { await click('[data-act="reveal-show"]'); await click('[data-act="reveal-hide"]'); }
    }
    await click('[data-act="begin-night1"]');

    // Every character the app shows, offers or names must be on this game's own list.
    const audit = async (where) => {
      const bad = await page.evaluate(() => {
        const { S, E } = window.__grimoire, g = S.game, D = E.DATA;
        if (!g) return [];
        const list = E.gameList(g), out = [];
        const all = D.CHARACTERS.concat(g.custom || []);
        document.querySelectorAll('#app [data-char], #sheet-layer [data-char], #card-layer [data-char], #app option, #sheet-layer option').forEach((el) => {
          const id = el.dataset.char || el.value;
          if (id && list.indexOf(id) < 0) out.push('offered: ' + id);
        });
        const text = ['#app', '#sheet-layer', '#card-layer'].map((s) => document.querySelector(s).textContent).join(' ');
        all.forEach((c) => {
          if (list.indexOf(c.id) >= 0 || c.id === 'drunk') return;
          if (new RegExp('(^|[^A-Za-z])' + c.name + '(?![A-Za-z])').test(text)) out.push('named: ' + c.name);
        });
        return out;
      });
      if (bad.length) errors.push(`game ${gi} (${count}p) ${where}: off-list characters: ${[...new Set(bad)].join(', ')}`);
    };
    auditFn = audit;
    let guard = 0;
    while (guard++ < 400) {
      await audit('loop ' + guard);
      const st = await page.evaluate(() => { const g = window.__grimoire.S.game; return { phase: g.phase, step: g.night && g.night.stepId, pending: !!g.pendingWin, ended: g.day && g.day.ended, night: g.nightNum }; });
      if (st.phase === 'over') break;
      if (st.pending) {
        if (rnd() < 0.9) { await click('[data-act="win-yes"]'); continue; }
        await click('[data-act="win-no"]');
        // keep playing would loop forever if the demon is dead; end by hand
        await click('[data-act="menu"]'); await click('[data-act="end-open"]'); await click('[data-act="end-set"]');
        continue;
      }
      if (st.phase === 'night') {
        seenSteps.add(st.step);
        const card = '#main .card';
        // Work the answer out again from the raw game, by a separate route, and compare with what is on screen.
        const check = async (when) => {
          const diff = await page.evaluate((step) => {
            const g = window.__grimoire.S.game, ps = g.players, n = ps.length, card = document.querySelector('#main .card');
            const TEAM = {}; window.__grimoire.E.DATA.CHARACTERS.concat(g.custom || []).forEach((c) => { TEAM[c.id] = c.team; });
            const acts = (p) => (p.char === 'drunk' && p.believes ? p.believes : p.char);
            const me = ps.findIndex((p) => p.alive && acts(p) === step);
            const sel = ((g.night.picks[step] || {}).sel || []).map((id) => ps.find((p) => p.id === id));
            const shown = card.querySelector('.answer .val');
            if (step === 'empath' && me >= 0 && shown && (g.night.picks.empath || {}).val === undefined) {
              const side = (dir) => { for (let k = 1; k < n; k++) { const q = ps[(me + dir * k + n * k) % n]; if (q.alive) return q; } return null; };
              const set = new Set([side(1), side(-1)].filter(Boolean));
              const want = [...set].filter((q) => q.align === 'evil').length;
              if (String(want) !== shown.textContent.trim()) return 'Empath shows ' + shown.textContent + ' but should show ' + want;
            }
            if (step === 'oracle' && shown && (g.night.picks.oracle || {}).val === undefined) {
              const want = ps.filter((p) => !p.alive && p.align === 'evil').length;
              if (String(want) !== shown.textContent.trim()) return 'Oracle shows ' + shown.textContent + ' but should show ' + want;
            }
            if (step === 'fortuneteller' && sel.length === 2) {
              const want = sel.some((q) => TEAM[q.char] === 'demon' || q.reminders.some((r) => r.kind === 'redherring')) ? 'YES' : 'NO';
              const m = card.textContent.match(/True answer: (YES|NO)/);
              if (!m || m[1] !== want) return 'Fortune Teller shows ' + (m && m[1]) + ' but should show ' + want;
            }
            if (step === 'seamstress' && sel.length === 2) {
              const want = sel[0].align === sel[1].align ? 'the same' : 'different';
              const m = card.textContent.match(/True answer: (the same|different)/);
              if (m && m[1] !== want) return 'Seamstress shows ' + m[1] + ' but should show ' + want;
            }
            if (step === 'undertaker' && g.lastExecuted) {
              const sel2 = card.querySelector('#ut-show');
              if (sel2 && (g.night.picks.undertaker || {}).show === undefined && sel2.value !== g.lastExecuted.char) return 'Undertaker offers ' + sel2.value + ' but the executed player was ' + g.lastExecuted.char;
            }
            if (step === 'ravenkeeper' && sel.length === 1) {
              const sel2 = card.querySelector('#rk-show');
              if (sel2 && (g.night.picks.ravenkeeper || {}).show === undefined && sel2.value !== sel[0].char) return 'Ravenkeeper offers ' + sel2.value + ' but the player is ' + sel[0].char;
            }
            if (step === 'dreamer' && sel.length === 1) {
              const a = card.querySelector('#dr-good'), b = card.querySelector('#dr-evil');
              if (a && b && a.value !== sel[0].char && b.value !== sel[0].char) return 'Dreamer offers ' + a.value + ' and ' + b.value + ' but the player is ' + sel[0].char;
            }
            return '';
          }, st.step);
          if (diff) errors.push(`game ${gi} (${count}p) night ${st.night} ${when}: ${diff}`);
          else checks++;
        };
        await check('on arrival');
        if (gi < 3) await shot('night-' + st.step);
        // selections
        const grid = page.locator(`${card} .picks`).first();
        if (await grid.count()) {
          const max = Number(await page.locator(`${card} .pk`).first().getAttribute('data-max')) || 1;
          const skipSeam = st.step === 'seamstress' && rnd() < 0.5;
          if (!skipSeam) await pickRandom(card, max);
          if (gi < 6) await shot('night-' + st.step + '-picked');
        }
        await audit('night ' + st.step + ' picked');
        await check('after choosing');
        if (gi % 4 === 0 && await has('#main [data-act="ahead-open"]')) { await click('#main [data-act="ahead-open"]'); await audit('look ahead'); await page.locator('#sheet-layer .seg button').nth(1).click(); await audit('look ahead next'); await click('#sheet-layer [data-act="sheet-close"]'); }
        if (await has(`${card} [data-act="gen-mark"]`)) {
          const marks = page.locator(`${card} [data-act="gen-mark"]`);
          await marks.nth(Math.floor(rnd() * await marks.count())).click();
          if (/^x_marshking/.test(st.step) && await has(`${card} [data-act="gen-kill"]`)) { await click(`${card} [data-act="gen-kill"]`); seenOpts.add('ADDED-DEMON-KILL'); }
          seenOpts.add('ADDED-MARK');
        }
        if (await has(`${card} [data-act="choice-confirm"]:not([disabled])`)) await click(`${card} [data-act="choice-confirm"]`);
        if (await has(`${card} .opt`)) {
          const opts = page.locator(`${card} .opt`);
          const c = await opts.count();
          const idx = rnd() < 0.75 ? 0 : Math.floor(rnd() * c);
          const label = await opts.nth(idx).innerText();
          seenOpts.add(label.replace(/\n.*/s, '').replace(/^[A-Z ]+\n/, '').slice(0, 40));
          await opts.nth(idx).click();
          if (await has(`${card} [data-act="bounce-confirm"]`)) { await page.locator(`${card} .picks`).nth(1).locator('.pk:not([disabled])').first().click(); await click(`${card} [data-act="bounce-confirm"]`); seenOpts.add('BOUNCE'); }
          if (gi < 6) await shot('night-' + st.step + '-killed');
        }
        for (const a of ['card-num', 'card-char', 'card-two', 'card-demon', 'card-minions', 'card-bluffs']) {
          if (await has(`${card} [data-act="${a}"]`)) { await click(`${card} [data-act="${a}"]`); await closeCard(); }
        }
        if (await has(`${card} [data-act="num"]`) && rnd() < 0.3) await click(`${card} [data-act="num"][data-d="1"]`);
        if (await has(`${card} [data-act="card-yn"]`)) { await page.locator(`${card} [data-act="card-yn"]`).nth(rnd() < 0.5 ? 0 : 1).click(); await closeCard(); }
        if (await has(`${card} [data-act="seam"]`)) { await page.locator(`${card} [data-act="seam"]`).nth(rnd() < 0.5 ? 0 : 1).click(); await closeCard(); }
        while (await has(`${card} [data-act="card-youare"]`)) { await click(`${card} [data-act="card-youare"]`); await closeCard(); await click(`${card} [data-act="told"]`); seenOpts.add('TOLD'); }
        if (await has('[data-act="start-day"]')) await click('[data-act="start-day"]');
        else await click('[data-act="night-next"]');
        continue;
      }
      if (st.phase === 'day') {
        if (st.ended) { await click('[data-act="start-night"]'); continue; }
        if (gi < 2) await shot('day');
        // maybe a slayer shot or artist question
        if (await has('[data-act="slayer-open"]') && rnd() < 0.5) {
          await click('[data-act="slayer-open"]'); await pickRandom('#sheet-layer', 1);
          if (gi < 8) await shot('slayer');
          await page.locator('#sheet-layer [data-act="slayer-fire"]').nth(rnd() < 0.8 ? ((await page.locator('#sheet-layer [data-act="slayer-fire"].primary').getAttribute('data-dies')) === '1' ? 0 : 1) : 0).click();
          continue;
        }
        if (await has('[data-act="artist-used"]') && rnd() < 0.5) await click('[data-act="artist-used"]');
        const noms = 1 + Math.floor(rnd() * 3);
        for (let k = 0; k < noms; k++) {
          const s2 = await page.evaluate(() => { const g = window.__grimoire.S.game; return { ended: g.phase !== 'day' || g.day.ended, pending: !!g.pendingWin }; });
          if (s2.ended || s2.pending) break;
          await click('[data-act="nom-open"]');
          if (!(await has('#sheet-layer .pk:not([disabled])'))) { await click('[data-act="sheet-close"]'); break; }
          await pickRandom('#sheet-layer', 1);
          if (!(await has('#sheet-layer .pk:not([disabled])'))) { await click('[data-act="sheet-close"]'); break; }
          await pickRandom('#sheet-layer', 1);
          let tg = 0;
          while (await has('#sheet-layer [data-act="trig-no"]') && tg++ < 5) {
            if (gi < 20) await shot('trigger');
            seenOpts.add('TRIGGER:' + (await page.locator('#sheet-layer h3').innerText()));
            if (await has('#sheet-layer [data-act="trig-yes"]') && rnd() < 0.85) await click('#sheet-layer [data-act="trig-yes"]');
            else await click('#sheet-layer [data-act="trig-no"]');
          }
          if (!(await has('#sheet-layer [data-act="vote-lock"]'))) continue; // nun execution closed the sheet
          const voters = page.locator('#sheet-layer .pk:not([disabled])');
          const vc = await voters.count();
          for (let v = 0; v < vc; v++) if (rnd() < 0.55) await voters.nth(v).click();
          if (gi < 2 && k === 0) await shot('vote');
          if (rnd() < 0.08) { await click('[data-act="nom-cancel"]'); continue; }
          await click('[data-act="vote-lock"]');
          if (gi < 2 && k === 0) await shot('vote-result');
          await click('#sheet-layer [data-act="sheet-close"]');
        }
        const s3 = await page.evaluate(() => { const g = window.__grimoire.S.game; return { ended: g.phase !== 'day' || g.day.ended, pending: !!g.pendingWin }; });
        if (s3.ended || s3.pending) continue;
        if (await has('[data-act="exec-block"]') && rnd() < 0.9) await click('[data-act="exec-block"]');
        else await click('[data-act="no-exec"]');
        continue;
      }
      throw new Error('unexpected phase ' + st.phase);
    }
    const end = await page.evaluate(() => {
      const g = window.__grimoire.S.game, E = window.__grimoire.E;
      const problems = [];
      const livingDemons = g.players.filter((p) => p.alive && E.teamOf(g, p.char) === 'demon').length;
      if (livingDemons > 1) problems.push('more than one living demon');
      if (g.phase !== 'over') problems.push('game did not finish, phase ' + g.phase + ' night ' + g.nightNum);
      g.players.forEach((p) => { if (!E.ch(g, p.char)) problems.push('bad char ' + p.char); });
      const text = document.body.innerText;
      if (/undefined|NaN|\[object/.test(text)) problems.push('bad text on result screen');
      return { winner: g.winner, reason: g.winReason, nights: g.nightNum, problems, log: g.log.map((l) => l.when + ': ' + l.text) };
    });
    if (gi === 0) await shot('over');
    outcomes[end.winner + ' / ' + end.reason.replace(/^[A-Z][a-z]+ (was|is)/, 'X $1').replace(/and [A-Z][a-z]+ is the Mayor/, 'and X is the Mayor')] = (outcomes[end.winner + ' / ' + end.reason.replace(/^[A-Z][a-z]+ (was|is)/, 'X $1').replace(/and [A-Z][a-z]+ is the Mayor/, 'and X is the Mayor')] || 0) + 1;
    if (end.problems.length) errors.push(`game ${gi} (${count}p): ${end.problems.join('; ')}\n  ` + end.log.slice(-12).join('\n  '));
    // check every screen for stray "undefined"
    for (const st of ['chars', 'night', 'guide']) { await click('[data-act="tab"][data-t="script"]'); await click(`[data-act="script-tab"][data-t="${st}"]`); await audit('script ' + st); }
    for (const t of ['town', 'script', 'log']) {
      await click(`[data-act="tab"][data-t="${t}"]`);
      await audit('tab ' + t);
      const bad = await page.evaluate(() => /undefined|NaN|\[object/.test(document.body.innerText));
      if (bad) errors.push(`game ${gi}: bad text on ${t} tab`);
    }
    await ctx.close();
  }
  await browser.close();
  console.log('steps seen:', [...seenSteps].sort().join(', '));
  console.log('outcomes seen:', [...seenOpts].sort().join(' | '));
  console.log('endings:', JSON.stringify(outcomes, null, 1));
  console.log('answers cross-checked by a second calculation:', checks);
  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : `no errors in ${GAMES} games`);
  process.exit(errors.length ? 1 : 0);
})();
