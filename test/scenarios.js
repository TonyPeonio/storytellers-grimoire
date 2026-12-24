// Scripted checks of specific interface flows.
const { chromium } = require('playwright');
const path = require('path');
const assert = require('assert');
const out = '/tmp/claude-0/s/985934599581/scratchpad/shots';
const url = 'file://' + path.resolve(__dirname, '../index.html');
let passed = 0;

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  let muted = false; // set while a test provokes a fault on purpose
  const mock = require('./mock-catalog.js');
  let failLookup = false;
  async function fresh() {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    failLookup = false;
    await mock.install(page, { fail: () => failLookup });
    page.on('pageerror', (e) => { if (!muted) errors.push('PAGEERROR ' + e.message + '\n' + e.stack); });
    page.on('console', (m) => { if (m.type() === 'error' && !muted) errors.push('CONSOLE ' + m.text()); });
    await page.goto(url);
    await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    page.click2 = (sel) => page.locator(sel).first().click();
    page.g = (fn, arg) => page.evaluate(fn, arg);
    return { ctx, page };
  }
  // Seat a fixed cast through the real deal screen, then start night 1.
  async function cast(page, chars) {
    await page.g((chars) => {
      const { S, E, render } = window.__grimoire;
      S.setup.count = chars.length;
      const g = E.newGame(S.setup, E.mulberry32(5));
      g.players.forEach((p, i) => { const [c, b] = chars[i].split(':'); p.char = c; p.believes = b || null; p.align = E.alignOfChar(g, c); p.reminders = []; });
      E.tidySetup(g, E.mulberry32(9));
      S.game = g; S.ui.tab = 'deal'; render();
    }, chars);
    await page.click2('[data-act="begin-night1"]');
  }
  const state = (page) => page.g(() => JSON.parse(JSON.stringify(window.__grimoire.S.game)));
  const text = (page, sel = '#main') => page.locator(sel).innerText();
  const pickName = (page, scope, name) => page.locator(`${scope} .pk`, { hasText: name }).first().click();
  const next = (page) => page.click2('[data-act="night-next"]');
  async function test(name, fn) {
    const { ctx, page } = await fresh();
    muted = false;
    try { await fn(page); passed++; }
    catch (e) { errors.push(`FAILED: ${name}\n${e.stack}`); await page.screenshot({ path: `${out}/fail-${passed}.png` }); }
    await ctx.close();
  }

  await test('setup: count changes the distribution and seat rows; names persist across reload', async (page) => {
    assert.match(await text(page), /5\s*Townsfolk\s*1\s*Outsider\s*1\s*Minion\s*1\s*Demon/i);
    for (let i = 0; i < 7; i++) await page.click2('[data-act="count"][data-d="1"]');
    assert.strictEqual(await page.locator('#count-val').innerText(), '15');
    assert.match(await text(page), /9\s*Townsfolk\s*2\s*Outsiders\s*3\s*Minions\s*1\s*Demon/i);
    assert.strictEqual(await page.locator('[data-in="name"]').count(), 15);
    assert(await page.locator('[data-act="count"][data-d="1"]').isDisabled());
    for (let i = 0; i < 10; i++) await page.click2('[data-act="count"][data-d="-1"]');
    assert.strictEqual(await page.locator('#count-val').innerText(), '5');
    assert.match(await text(page), /3\s*Townsfolk\s*0\s*Outsiders\s*1\s*Minion\s*1\s*Demon/i);
    assert.match(await text(page), /With 5 or 6 players/);
    await page.fill('#name-0', 'Tony <b>&"x');
    await page.click2('[data-act="move"][data-i="0"][data-d="1"]');
    assert.strictEqual(await page.inputValue('#name-1'), 'Tony <b>&"x');
    await page.reload();
    await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    assert.strictEqual(await page.inputValue('#name-1'), 'Tony <b>&"x');
    assert.strictEqual(await page.locator('#count-val').innerText(), '5');
    await page.click2('[data-act="deal"]');
    assert.match(await text(page), /Tony <b>&"x/);
  });

  await test('script: too few Minions blocks the deal with a clear message', async (page) => {
    for (let i = 0; i < 5; i++) await page.click2('[data-act="count"][data-d="1"]');
    await page.click2('[data-act="edit-script"]');
    await page.click2('[data-act="toggle-char"][data-id="witch"]');
    await page.click2('[data-act="tab"][data-t="setup"]');
    assert.match(await text(page), /needs 3 Minions, but the script has 2/);
    assert(await page.locator('[data-act="deal"]').isDisabled());
    await page.click2('[data-act="edit-script"]');
    await page.click2('[data-act="toggle-char"][data-id="saboteur"]');
    await page.click2('[data-act="tab"][data-t="setup"]');
    assert(!(await page.locator('[data-act="deal"]').isDisabled()));
  });

  await test('deal: manual swap, bluff and red herring edits, hand-out shows the Drunk a false role', async (page) => {
    await cast(page, ['fortuneteller', 'imp', 'drunk:empath', 'poisoner', 'mayor', 'saint', 'soldier']);
    await page.click2('[data-act="undo"]'); // back to the deal
    let g = await state(page);
    assert.strictEqual(g.phase, 'review');
    assert.strictEqual(g.bluffs.length, 3);
    assert(!g.bluffs.includes('empath'), 'the Drunk\'s false role is never a bluff');
    await page.click2('[data-act="sheet-bluff"][data-i="0"]');
    await page.locator('#sheet-layer .pk').first().click();
    await page.click2('[data-act="sheet-herring"]');
    await pickName(page, '#sheet-layer', 'Esme');
    g = await state(page);
    assert(g.players[4].reminders.some((r) => r.kind === 'redherring'));
    assert.strictEqual(g.players.filter((p) => p.reminders.some((r) => r.kind === 'redherring')).length, 1);
    // swap seat 7 to the Slayer by hand
    await page.locator('[data-act="sheet-char"]').nth(6).click();
    await page.locator('#sheet-layer .pk', { hasText: 'Slayer' }).click();
    g = await state(page);
    assert.strictEqual(g.players[6].char, 'slayer');
    await page.click2('[data-act="start-reveal"]');
    assert.strictEqual(await page.locator('#tabs').isVisible(), false);
    await page.click2('[data-act="reveal-show"]'); assert.match(await text(page), /Fortune Teller/);
    await page.click2('[data-act="reveal-hide"]'); await page.click2('[data-act="reveal-show"]'); assert.match(await text(page), /Imp[\s\S]*You are evil/);
    await page.click2('[data-act="reveal-hide"]'); await page.click2('[data-act="reveal-show"]');
    const drunkView = await text(page);
    assert.match(drunkView, /Empath/); assert.doesNotMatch(drunkView, /Drunk/); assert.match(drunkView, /You are good/);
    await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    assert.match(await text(page), /Pass the phone to/); // a reload never leaves a role on screen
  });

  await test('night 1 walk-through, poison carries into the day, then Imp kill and Undo', async (page) => {
    await cast(page, ['fortuneteller', 'imp', 'empath', 'poisoner', 'mayor', 'saint', 'soldier']);
    assert.match(await text(page), /Dusk/);
    await next(page); assert.match(await text(page), /Minion info[\s\S]*Dov/);
    await page.click2('[data-act="card-demon"]'); assert.match(await text(page, '#card-layer'), /This is the Demon[\s\S]*Bram/);
    await page.click2('[data-act="card-close"]');
    await next(page); assert.match(await text(page), /Demon info/);
    await page.click2('[data-act="card-minions"]'); assert.match(await text(page, '#card-layer'), /This is your Minion[\s\S]*Dov/); await page.click2('[data-act="card-close"]');
    await page.click2('[data-act="card-bluffs"]'); assert.strictEqual(await page.locator('#card-layer .tokc').count(), 3); await page.click2('[data-act="card-close"]');
    await next(page); assert.match(await text(page), /Poisoner/);
    assert(await page.locator('[data-act="choice-confirm"]').isDisabled());
    await pickName(page, '#main', 'Cleo');
    await page.click2('[data-act="choice-confirm"]');
    assert.match(await text(page), /poisons Cleo/);
    await next(page); // empath (Cleo), poisoned: neighbours Bram (evil) and Dov (evil) = 2
    assert.match(await text(page), /Empath[\s\S]*not working[\s\S]*Living neighbours: Dov and Bram/);
    assert.strictEqual(await page.locator('.answer .val').innerText(), '2');
    await page.click2('[data-act="num"][data-d="-1"]');
    assert.match(await text(page), /true answer is 2/);
    await page.click2('[data-act="card-num"]'); assert.match(await text(page, '#card-layer'), /Evil neighbours\s*1/); await page.click2('[data-act="card-close"]');
    await next(page); assert.match(await text(page), /Fortune Teller/);
    await pickName(page, '#main', 'Bram'); await pickName(page, '#main', 'Finn');
    assert.match(await text(page), /True answer: YES\. Bram is the Imp/);
    await pickName(page, '#main', 'Greta'); // replaces the oldest pick (Bram)
    const g0 = await state(page);
    assert.deepStrictEqual(g0.night.picks.fortuneteller.sel, ['p6', 'p7']);
    await next(page); assert.match(await text(page), /Dawn[\s\S]*No one died in the night/);
    await page.click2('[data-act="start-day"]');
    let g = await state(page);
    assert.strictEqual(g.phase, 'day'); assert(g.players[2].reminders.some((r) => r.kind === 'poisoned'));
    await page.click2('[data-act="no-exec"]'); await page.click2('[data-act="start-night"]');
    g = await state(page);
    assert(!g.players[2].reminders.some((r) => r.kind === 'poisoned'), 'poison clears at dusk');
    await next(page); // poisoner
    await pickName(page, '#main', 'Greta'); await page.click2('[data-act="choice-confirm"]');
    await next(page); assert.match(await text(page), /Imp/);
    await pickName(page, '#main', 'Greta'); // poisoned Soldier dies
    assert.match(await page.locator('.opt.rec').innerText(), /Greta dies/);
    await pickName(page, '#main', 'Esme');
    assert.match(await text(page), /Esme dies[\s\S]*Another player dies instead/);
    await pickName(page, '#main', 'Ada');
    await page.click2('.opt.rec');
    g = await state(page);
    assert.strictEqual(g.players[0].alive, false);
    assert.doesNotMatch((await page.locator('.steps').innerText()), /Fortune Teller/); // dead FT no longer wakes
    await page.click2('[data-act="undo"]');
    g = await state(page);
    assert.strictEqual(g.players[0].alive, true);
    assert.match(await page.locator('.steps').innerText(), /Fortune Teller/);
  });

  await test('Imp passes to a Minion: the new Imp is told and acts next night', async (page) => {
    await cast(page, ['fortuneteller', 'imp', 'empath', 'poisoner', 'mayor', 'saint', 'soldier']);
    await page.g(() => { const { S, E, render } = window.__grimoire; E.startDay(S.game); E.noExecution(S.game); E.startNight(S.game); render(); });
    await page.click2('[data-act="night-goto"][data-id="imp"]');
    await pickName(page, '#main', 'Bram');
    assert.match(await page.locator('.opt.rec').innerText(), /Bram dies and Dov becomes the Imp/);
    await page.click2('.opt.rec');
    assert.match(await text(page), /Dov is now the Imp and does not know it yet/);
    await page.click2('[data-act="card-youare"]');
    assert.match(await text(page, '#card-layer'), /You are the[\s\S]*Imp[\s\S]*You are evil/);
    await page.click2('[data-act="card-close"]');
    await page.click2('[data-act="told"]');
    let g = await state(page);
    assert.strictEqual(g.players[3].char, 'imp'); assert.strictEqual(g.players[3].needsTold, false); assert.strictEqual(g.pendingWin, null);
    assert.doesNotMatch(await page.locator('.steps').innerText(), /New role/);
    await page.click2('[data-act="night-goto"][data-id="dawn"]');
    assert.match(await text(page), /Last night, Bram died/);
  });

  await test('day: Witch curse, then the Nun executes a Townsfolk nominator and ends the day', async (page) => {
    await cast(page, ['nun', 'imp', 'empath', 'witch', 'mayor', 'saint', 'soldier']);
    await page.click2('[data-act="night-goto"][data-id="witch"]');
    await pickName(page, '#main', 'Cleo'); await page.click2('[data-act="choice-confirm"]');
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]');
    assert.match(await text(page), /4 votes needed/);
    await page.click2('[data-act="nom-open"]');
    await pickName(page, '#sheet-layer', 'Cleo'); await pickName(page, '#sheet-layer', 'Ada');
    assert.match(await text(page, '#sheet-layer'), /Witch's curse[\s\S]*Cleo was cursed/);
    await page.click2('[data-act="trig-yes"]');
    assert.match(await text(page, '#sheet-layer'), /Nun's power[\s\S]*Cleo is a Townsfolk/);
    await page.click2('[data-act="trig-yes"]');
    const g = await state(page);
    assert.strictEqual(g.players[2].alive, false); assert.strictEqual(g.day.ended, true); assert.strictEqual(g.day.executed, 'p3');
    assert.match(await text(page), /Day 1 is over[\s\S]*Cleo was executed/i);
    await page.click2('[data-act="start-night"]');
    assert.doesNotMatch(await page.locator('.steps').innerText(), /Undertaker/);
  });

  await test('day: voting with ghost votes, ties, block, execution, Undertaker next night', async (page) => {
    await cast(page, ['undertaker', 'imp', 'empath', 'poisoner', 'mayor', 'saint', 'soldier', 'oracle']);
    await page.g(() => { const { S, E, render } = window.__grimoire; const g = S.game; E.startDay(g); E.killPlayer(g, 'p8', 'storyteller'); g.pendingWin = null; render(); });
    assert.match(await text(page), /4 votes needed: half of the 7 living/);
    const nominate = async (by, on, voters) => {
      await page.click2('[data-act="nom-open"]');
      await pickName(page, '#sheet-layer', by); await pickName(page, '#sheet-layer', on);
      for (const v of voters) await pickName(page, '#sheet-layer', v);
      await page.click2('[data-act="vote-lock"]');
      const t = await text(page, '#sheet-layer');
      await page.click2('#sheet-layer [data-act="sheet-close"]');
      return t;
    };
    assert.match(await nominate('Ada', 'Bram', ['Ada', 'Cleo', 'Dov']), /3 votes[\s\S]*Not enough/);
    assert.match(await nominate('Bram', 'Cleo', ['Ada', 'Bram', 'Dov', 'Hugo']), /4 votes[\s\S]*Cleo is about to die/);
    let g = await state(page);
    assert.strictEqual(g.players[7].ghostVote, false);
    assert.match(await nominate('Cleo', 'Dov', ['Ada', 'Bram', 'Cleo', 'Esme']), /ties the highest vote/);
    g = await state(page); assert.strictEqual(g.day.block, null);
    // the dead player has no vote left, the nominator and nominee lists respect once-per-day
    await page.click2('[data-act="nom-open"]');
    assert(await page.locator('#sheet-layer .pk', { hasText: 'Ada' }).isDisabled());
    assert(await page.locator('#sheet-layer .pk', { hasText: 'Hugo' }).isDisabled());
    await pickName(page, '#sheet-layer', 'Dov');
    assert(await page.locator('#sheet-layer .pk', { hasText: 'Bram' }).isDisabled());
    await pickName(page, '#sheet-layer', 'Ada');
    assert(await page.locator('#sheet-layer .pk', { hasText: 'Hugo' }).isDisabled());
    for (const v of ['Bram', 'Cleo', 'Dov', 'Esme', 'Finn']) await pickName(page, '#sheet-layer', v);
    await page.click2('[data-act="vote-lock"]'); await page.click2('#sheet-layer [data-act="sheet-close"]');
    assert.match(await text(page), /Ada is about to die with 5 votes/);
    await page.click2('[data-act="tab"][data-t="town"]');
    assert.match(await page.locator('.tok', { hasText: 'Ada' }).innerText(), /5 votes/);
    assert.strictEqual(await page.locator('.block-pip').count(), 1);
    await page.click2('[data-act="town-view"][data-v="pub"]'); assert.strictEqual(await page.locator('.block-pip').count(), 1); // public knowledge, so shown to players too
    await page.click2('[data-act="town-view"][data-v="st"]'); await page.click2('[data-act="tab"][data-t="phase"]');
    await page.click2('[data-act="exec-block"]');
    assert.match(await text(page), /Ada was executed/);
    await page.click2('[data-act="start-night"]');
    assert.doesNotMatch(await page.locator('.steps').innerText(), /Undertaker/); // the Undertaker herself died
    g = await state(page); assert.strictEqual(g.lastExecuted.char, 'undertaker');
  });

  await test('Undertaker sees the executed character; Slayer shot; Scarlet Woman takes over; win banner', async (page) => {
    await cast(page, ['undertaker', 'imp', 'empath', 'scarletwoman', 'mayor', 'saint', 'slayer', 'oracle']);
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]');
    await page.click2('[data-act="tab"][data-t="town"]');
    await page.locator('.tok', { hasText: 'Finn' }).click();
    await page.click2('#sheet-layer [data-act="execute"]');
    let g = await state(page);
    assert.strictEqual(g.pendingWin.team, 'evil'); // the Saint was executed
    assert.match(await text(page), /Evil wins\?[\s\S]*Finn was the Saint/);
    await page.click2('[data-act="win-no"]');
    await page.click2('[data-act="start-night"]');
    assert.match(await page.locator('.steps').innerText(), /Undertaker/);
    await page.click2('[data-act="night-goto"][data-id="undertaker"]');
    assert.match(await text(page), /Finn was executed\. They were the Saint/);
    await page.click2('[data-act="card-char"]'); assert.match(await text(page, '#card-layer'), /Saint/); await page.click2('[data-act="card-close"]');
    await page.click2('[data-act="night-goto"][data-id="oracle"]');
    assert.strictEqual(await page.locator('.answer .val').innerText(), '0');
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]');
    await page.click2('[data-act="slayer-open"]');
    await pickName(page, '#sheet-layer', 'Bram');
    assert.match(await text(page, '#sheet-layer'), /Bram is the Imp and dies/);
    await page.click2('#sheet-layer [data-act="slayer-fire"].primary');
    g = await state(page);
    assert.strictEqual(g.players[1].alive, false); assert.strictEqual(g.players[3].char, 'imp'); assert.strictEqual(g.players[3].needsTold, true); assert.strictEqual(g.pendingWin, null);
    assert.strictEqual(await page.locator('[data-act="slayer-open"]').count(), 0);
    await page.click2('[data-act="no-exec"]'); await page.click2('[data-act="start-night"]');
    assert.match(await page.locator('.steps').innerText(), /New role[\s\S]*Imp/);
    // new Imp is executed later with fewer than 5 alive: good wins
    await page.g(() => { const { S, E, render } = window.__grimoire; const g = S.game; g.players[3].needsTold = false; E.startDay(g); ['p1', 'p3', 'p5'].forEach((id) => E.killPlayer(g, id, 'storyteller')); render(); });
    await page.click2('[data-act="tab"][data-t="town"]');
    await page.locator('.tok', { hasText: 'Dov' }).click();
    await page.click2('#sheet-layer [data-act="execute"]');
    assert.match(await text(page), /Good wins\?[\s\S]*The Demon is dead/);
    await page.click2('[data-act="win-yes"]');
    assert.match(await text(page), /Game over[\s\S]*Good wins[\s\S]*Who was who/i);
    await page.click2('[data-act="again"]');
    assert.match(await text(page), /Who is at the table tonight/);
    assert.strictEqual(await page.inputValue('#name-0'), 'Ada');
  });

  await test('Fang Gu jump through the interface; Recluse alternative offered', async (page) => {
    await cast(page, ['undertaker', 'fanggu', 'empath', 'scarletwoman', 'recluse', 'saint', 'slayer', 'oracle']);
    await page.g(() => { const { S, E, render } = window.__grimoire; E.startDay(S.game); E.noExecution(S.game); E.startNight(S.game); render(); });
    await page.click2('[data-act="night-goto"][data-id="fanggu"]');
    await pickName(page, '#main', 'Esme');
    assert.strictEqual(await page.locator('.opt').count(), 3); // jump, plain kill (Recluse), no one dies
    await pickName(page, '#main', 'Finn');
    assert.match(await page.locator('.opt.rec').innerText(), /Finn becomes an evil Fang Gu and Bram dies/);
    await page.click2('.opt.rec');
    const g = await state(page);
    assert.strictEqual(g.players[5].char, 'fanggu'); assert.strictEqual(g.players[5].align, 'evil'); assert.strictEqual(g.players[1].alive, false);
    assert.strictEqual(g.players[3].char, 'scarletwoman'); assert.strictEqual(g.pendingWin, null);
    assert.match(await text(page), /Bram[\s\S]*Finn is now the Fang Gu/);
    await page.click2('[data-act="tab"][data-t="town"]');
    assert.match(await page.locator('.tok', { hasText: 'Finn' }).innerText(), /Fang Gu/);
    assert.strictEqual(await page.locator('.tok .pip.told').count(), 1);
  });

  await test('town: public view hides roles and blocks taps; sheet edits; reminders; rename; revive', async (page) => {
    await cast(page, ['undertaker', 'nodashii', 'empath', 'scarletwoman', 'recluse', 'saint', 'slayer', 'oracle']);
    await page.click2('[data-act="tab"][data-t="town"]');
    assert.strictEqual(await page.locator('.tok .pip.poisoned').count(), 2); // No Dashii neighbours: Undertaker and Empath
    await page.click2('[data-act="town-view"][data-v="pub"]');
    const pub = await text(page);
    assert.doesNotMatch(pub, /No Dashii|Undertaker|Recluse|Demon bluffs/);
    assert.strictEqual(await page.locator('.pip').count(), 0);
    await page.locator('.tok').first().click();
    assert.strictEqual(await page.locator('#sheet-layer .sheet').count(), 0);
    await page.click2('[data-act="town-view"][data-v="st"]');
    await page.locator('.tok', { hasText: 'Ada' }).click();
    assert.match(await text(page, '#sheet-layer'), /Undertaker[\s\S]*poisoned by the No Dashii/);
    await page.click2('[data-act="rem-open"]'); await page.fill('#rem-text', 'Claims <Oracle>'); await page.click2('[data-act="rem-add-custom"]');
    assert.match(await text(page, '#sheet-layer'), /Claims <Oracle>/);
    await page.fill('#p-name', 'Adelaide'); await page.fill('#p-notes', 'trust?');
    await page.click2('#sheet-layer [data-act="kill"]');
    let g = await state(page);
    assert.strictEqual(g.players[0].name, 'Adelaide'); assert.strictEqual(g.players[0].notes, 'trust?'); assert.strictEqual(g.players[0].alive, false);
    assert.deepStrictEqual(g.night.deaths, ['p1']);
    await page.click2('#sheet-layer [data-act="ghost"]'); await page.click2('#sheet-layer [data-act="revive"]');
    g = await state(page);
    assert.strictEqual(g.players[0].alive, true); assert.deepStrictEqual(g.night.deaths, []);
    await page.click2('#sheet-layer [data-act="sheet-char"]');
    await page.locator('#sheet-layer .pk', { hasText: 'Drunk' }).click();
    g = await state(page);
    assert.strictEqual(g.players[0].char, 'drunk'); assert(g.players[0].believes);
    await page.click2('#sheet-layer [data-act="sheet-close"]');
    assert.match(await text(page), /Adelaide/);
  });

  await test('save code round trip, abandon, undo, and a written message card', async (page) => {
    await cast(page, ['undertaker', 'nodashii', 'empath', 'scarletwoman', 'recluse', 'saint', 'slayer', 'oracle']);
    await page.click2('[data-act="menu"]'); await page.click2('[data-act="backup-open"]');
    const code = await page.inputValue('#backup-out');
    await page.click2('#sheet-layer [data-act="sheet-close"]');
    await page.click2('[data-act="menu"]'); await page.click2('[data-act="abandon-ask"]'); await page.click2('[data-act="abandon"]');
    assert.match(await text(page), /Who is at the table tonight/);
    await page.click2('[data-act="menu"]'); await page.click2('[data-act="backup-open"]');
    await page.fill('#backup-in', 'not a code'); await page.click2('[data-act="backup-load"]');
    assert.match(await page.locator('#toast').innerText(), /not a valid save code/);
    await page.fill('#backup-in', code); await page.click2('[data-act="backup-load"]');
    const g = await state(page);
    assert.strictEqual(g.phase, 'night'); assert.strictEqual(g.players[1].char, 'nodashii');
    await page.click2('[data-act="menu"]'); await page.click2('[data-act="msg-open"]');
    await page.fill('#msg-text', 'Did you nominate today?'); await page.click2('[data-act="msg-show"]');
    assert.match(await text(page, '#card-layer'), /Did you nominate today\?/);
    await page.click2('[data-act="card-close"]');
    await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    assert.strictEqual((await state(page)).phase, 'night');
  });

  await test('own character: appears on the script, in the deal and in the night walk-through', async (page) => {
    await page.click2('[data-act="edit-script"]'); await page.click2('[data-act="custom-new"]'); await page.click2('[data-act="add-tab"][data-t="own"]');
    await page.fill('#cc-name', 'Lookout'); await page.fill('#cc-icon', '🔭'); await page.fill('#cc-ability', 'Each night, you learn whether your left neighbour woke.');
    await page.selectOption('#cc-wake', 'both'); await page.selectOption('#cc-when', 'early'); await page.click2('[data-act="custom-save"]');
    assert.match(await text(page), /Lookout[\s\S]*your own/);
    await page.click2('[data-act="script-tab"][data-t="night"]');
    assert.match(await text(page), /Witch\s*Lookout\s*Empath/);
    await page.click2('[data-act="tab"][data-t="setup"]');
    await page.g(() => {
      const { S, E, render } = window.__grimoire;
      const g = E.newGame(S.setup, E.mulberry32(5));
      const id = S.setup.custom[0].id;
      if (!g.players.some((p) => p.char === id)) { const t = g.players.find((p) => E.teamOf(g, p.char) === 'townsfolk'); t.char = id; }
      S.game = g; S.ui.tab = 'deal'; render();
    });
    assert.match(await text(page), /Lookout/);
    await page.click2('[data-act="begin-night1"]');
    assert.match(await page.locator('.steps').innerText(), /Lookout/);
    await page.locator('.stp', { hasText: 'Lookout' }).click();
    assert.match(await text(page), /Lookout[\s\S]*left neighbour woke[\s\S]*run this ability/);
  });

  await test('role reminders: every shown role name opens what it does, without triggering the row behind it', async (page) => {
    await cast(page, ['fortuneteller', 'imp', 'drunk:empath', 'poisoner', 'mayor', 'saint', 'soldier']);
    await page.click2('[data-act="undo"]'); // the deal
    await page.locator('.li.tap .clink', { hasText: 'Fortune Teller' }).click();
    assert.match(await text(page, '#info-layer'), /Fortune Teller[\s\S]*Townsfolk[\s\S]*choose 2 players[\s\S]*Wakes every night\./);
    assert.strictEqual(await page.locator('#sheet-layer .sheet').count(), 0); // did not open the swap sheet
    await page.click2('[data-act="info-close"]');
    await page.locator('.li.tap .clink', { hasText: 'Empath' }).first().click(); // the Drunk's false role
    assert.match(await text(page, '#info-layer'), /Empath[\s\S]*alive neighbors/);
    await page.mouse.click(5, 5); // tap outside closes it
    assert.strictEqual(await page.locator('#info-layer .info').count(), 0);
    await page.locator('.li.tap').nth(1).click({ position: { x: 20, y: 20 } }); // the rest of the row still swaps
    assert.match(await text(page, '#sheet-layer'), /Character for Bram/);
    await page.locator('#sheet-layer .mini.q').first().click();
    assert.strictEqual(await page.locator('#info-layer .info').count(), 1);
    assert.strictEqual((await state(page)).players[1].char, 'imp'); // reading about a role does not choose it
    await page.click2('[data-act="info-close"]'); await page.click2('[data-act="sheet-close"]');
    await page.click2('[data-act="begin-night1"]');
    await page.click2('[data-act="night-goto"][data-id="demoninfo"]');
    await page.click2('[data-act="card-bluffs"]');
    await page.locator('#card-layer .tokc').first().click();
    assert.strictEqual(await page.locator('#info-layer .info').count(), 1); // works on top of a full-screen card
    await page.click2('[data-act="info-close"]');
    assert.strictEqual(await page.locator('#card-layer .tokc').count(), 3);
    await page.click2('[data-act="card-close"]');
    await page.click2('[data-act="night-goto"][data-id="poisoner"]');
    await page.locator('#main .actor .clink').click();
    assert.match(await text(page, '#info-layer'), /Poisoner[\s\S]*Minion[\s\S]*evil[\s\S]*poisoned tonight/i);
    await page.click2('[data-act="info-close"]');
    await pickName(page, '#main', 'Ada'); await page.click2('[data-act="choice-confirm"]');
    await page.click2('[data-act="tab"][data-t="log"]');
    await page.locator('#main .log-li .clink', { hasText: 'Poisoner' }).click();
    assert.strictEqual(await page.locator('#info-layer .info').count(), 1);
    await page.click2('[data-act="info-close"]');
    await page.click2('[data-act="tab"][data-t="script"]'); await page.click2('[data-act="script-tab"][data-t="night"]');
    await page.locator('#main li .clink', { hasText: 'Ravenkeeper' }).click();
    assert.match(await text(page, '#info-layer'), /Wakes only on a night they are killed/);
    await page.click2('[data-act="info-close"]');
    await page.click2('[data-act="tab"][data-t="town"]');
    assert((await page.locator('#main .clink').count()) >= 3); // bluffs
    const bad = await page.g(() => [...document.querySelectorAll('button button')].length);
    assert.strictEqual(bad, 0, 'no nested buttons');
  });

  await test('game style: choosing a length changes the guide, the deal and the day timer, and is remembered', async (page) => {
    for (let i = 0; i < 2; i++) await page.click2('[data-act="count"][data-d="-1"]'); // 6 players
    assert.match(await page.locator('#estimate').innerText(), /6 players: about 2 days, about 35 minutes[\s\S]*5 minutes of talk/);
    assert.strictEqual(await page.locator('#main .card', { hasText: 'Game style' }).locator('.clink').count(), 0);
    await page.click2('[data-act="style-set"][data-k="length"][data-v="long"]');
    assert.match(await page.locator('#estimate').innerText(), /2 to 3 days, 40 to 55 minutes[\s\S]*8 minutes of talk/);
    assert.match(await page.locator('#length-note').innerText(), /fewer players die each day/);
    const card = await page.locator('#main .card', { hasText: 'Game style' }).innerText();
    assert.match(card, /More likely:[^\n]*Nun[^\n]*\n[\s\S]*Less likely:[^\n]*Slayer/);
    await page.locator('#main .card', { hasText: 'Game style' }).locator('.clink', { hasText: 'Nun' }).click();
    assert.match(await text(page, '#info-layer'), /safe from the Demon tonight/);
    await page.click2('[data-act="info-close"]');
    await page.click2('[data-act="style-set"][data-k="feel"][data-v="simple"]');
    assert.match(await page.locator('#feel-note').innerText(), /new players/);
    await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    assert.deepStrictEqual(await page.g(() => window.__grimoire.S.setup.style), { length: 'long', feel: 'simple' });
    assert(await page.locator('[data-act="style-set"][data-v="long"]').evaluate((el) => el.classList.contains('on')));
    await page.click2('[data-act="deal"]');
    assert.match(await page.locator('#deal-style').innerText(), /long length, simple feel/);
    const g = await state(page);
    assert.deepStrictEqual(g.style, { length: 'long', feel: 'simple' }); assert.strictEqual(g.players.length, 6);
    await page.click2('[data-act="begin-night1"]');
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]');
    assert.strictEqual(await page.locator('#timer').innerText(), '8:00');
  });

  await test('small game: big-game feel is explained on setup and changes the night', async (page) => {
    assert.strictEqual(await page.locator('#small-card').count(), 0); // 8 players: nothing to show
    for (let i = 0; i < 2; i++) await page.click2('[data-act="count"][data-d="-1"]');
    assert.match(await text(page, '#small-card'), /Small game: 6 players[\s\S]*not told who each other are[\s\S]*settled on day two/);
    await page.click2('[data-act="small-set"][data-v="big"]');
    const card = await text(page, '#small-card');
    assert.match(card, /1\. The evil team meets[\s\S]*2\. The Demon holds off until night 3[\s\S]*three days ending in a final three[\s\S]*3\. Deal for a small town/);
    assert.match(await text(page), /evil team learns who each other are/);
    assert.match(await page.locator('#estimate').innerText(), /2 to 3 days/);
    await page.click2('[data-act="count"][data-d="-1"]');
    assert.match(await text(page, '#small-card'), /At 5 players the town can skip one execution/);
    await page.click2('[data-act="count"][data-d="1"]');
    await page.click2('[data-act="small-set"][data-k="tune"]');
    assert.deepStrictEqual(await page.g(() => window.__grimoire.S.setup.small), { mode: 'big', meet: true, late: true, tune: false });
    await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    assert.strictEqual(await page.locator('#small-card .switch.on').count(), 2);
    await page.click2('[data-act="deal"]');
    assert.match(await text(page), /Demon bluffs[\s\S]*House rules for this game[\s\S]*does not attack until night 3/);
    let g = await state(page);
    assert.deepStrictEqual(g.rules, { evilMeet: true, demonFrom: 3, smallTune: false }); assert.strictEqual(g.bluffs.length, 3);
    await page.click2('[data-act="begin-night1"]');
    assert.match(await text(page), /House rules tonight/);
    assert.match(await page.locator('.steps').innerText(), /Minion info[\s\S]*Demon info/);
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]');
    await page.click2('[data-act="no-exec"]'); await page.click2('[data-act="start-night"]');
    assert.match(await text(page), /House rule: the Demon does not attack tonight/);
    assert.doesNotMatch(await page.locator('.steps').innerText(), /Imp|Fang Gu|No Dashii/);
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]');
    g = await state(page); assert.strictEqual(g.players.filter((p) => p.alive).length, 6);
    await page.click2('[data-act="no-exec"]'); await page.click2('[data-act="start-night"]');
    assert.match(await page.locator('.steps').innerText(), /Imp|Fang Gu|No Dashii/);
    // going back to 7+ players hides the card and uses the standard rules
    await page.click2('[data-act="menu"]'); await page.click2('[data-act="abandon-ask"]'); await page.click2('[data-act="abandon"]');
    await page.click2('[data-act="count"][data-d="1"]');
    assert.strictEqual(await page.locator('#small-card').count(), 0);
    await page.click2('[data-act="deal"]');
    assert.deepStrictEqual((await state(page)).rules, { evilMeet: false, demonFrom: 2, smallTune: false });
  });

  await test('look ahead: read the whole night without moving, jump only on request', async (page) => {
    await cast(page, ['fortuneteller', 'imp', 'empath', 'poisoner', 'mayor', 'undertaker', 'ravenkeeper']);
    await page.click2('[data-act="undo"]');
    await page.click2('[data-act="ahead-open"]'); // from the deal
    assert.match(await text(page, '#sheet-layer'), /Night 1 at a glance[\s\S]*Dusk[\s\S]*Minion info · Dov[\s\S]*Demon info · Bram[\s\S]*Poisoner · Dov[\s\S]*Empath · Cleo[\s\S]*Fortune Teller · Ada[\s\S]*Dawn/);
    await page.click2('[data-act="sheet-close"]');
    await page.click2('[data-act="begin-night1"]'); await next(page); // on Minion info
    await page.click2('#main [data-act="ahead-open"]');
    let sh = await text(page, '#sheet-layer');
    assert.match(sh, /Dusk[\s\S]*done[\s\S]*Minion info[\s\S]*you are here/i);
    await page.locator('#sheet-layer .ahead .clink', { hasText: 'Empath' }).click();
    assert.strictEqual(await page.locator('#info-layer .info').count(), 1);
    await page.click2('[data-act="info-close"]');
    await page.locator('#sheet-layer .seg button').nth(1).click(); // night 2 preview
    sh = await text(page, '#sheet-layer');
    assert.match(sh, /Night 2 at a glance[\s\S]*Poisoner[\s\S]*Imp · Bram[\s\S]*Ravenkeeper[\s\S]*Only if they are killed that night[\s\S]*Undertaker[\s\S]*Only if someone is executed the day before/);
    assert.strictEqual((await state(page)).night.stepId, 'minioninfo'); // nothing moved
    await page.locator('#sheet-layer .seg button').nth(0).click();
    await page.locator('#sheet-layer .ahead', { hasText: 'Fortune Teller' }).locator('[data-act="ahead-go"]').click();
    assert.strictEqual((await state(page)).night.stepId, 'fortuneteller');
    assert.strictEqual(await page.locator('#sheet-layer .sheet').count(), 0);
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]');
    await page.click2('#main [data-act="ahead-open"]');
    assert.match(await text(page, '#sheet-layer'), /Night 2 at a glance[\s\S]*Worked out from who is alive right now/);
  });

  await test('TV sheet: a 1920x1080 picture with everything in play plus decoys, and nothing secret', async (page) => {
    await page.click2('[data-act="edit-script"]'); await page.click2('[data-act="tv-open"]');
    assert.match(await text(page, '#tv-layer'), /listing 21 characters[\s\S]*whole script/);
    await page.waitForFunction(() => { const i = document.getElementById('tv-img'); return i && !i.hidden && i.naturalWidth === 1920 && i.naturalHeight === 1080; });
    await page.click2('[data-act="tv-close"]');
    await cast(page, ['fortuneteller', 'imp', 'drunk:empath', 'poisoner', 'mayor', 'saint']);
    await page.click2('[data-act="menu"]'); await page.click2('[data-act="tv-open"]');
    await page.waitForFunction(() => { const i = document.getElementById('tv-img'); return i && !i.hidden && i.naturalWidth === 1920; });
    const tvText = await text(page, '#tv-layer');
    assert.doesNotMatch(tvText, /Ada|Bram|Cleo/);
    const before = await page.g(() => window.__grimoire.E.sheetIds(window.__grimoire.S.game, 'compact'));
    ['fortuneteller', 'imp', 'drunk', 'empath', 'poisoner', 'mayor', 'saint'].forEach((id) => assert(before.includes(id), id));
    (await state(page)).bluffs.forEach((id) => assert(before.includes(id)));
    assert(before.length > 7 && before.length < 21);
    let changed = false;
    for (let i = 0; i < 6 && !changed; i++) { await page.click2('[data-act="tv-shuffle"]'); const now = await page.g(() => window.__grimoire.E.sheetIds(window.__grimoire.S.game, 'compact')); changed = now.join() !== before.join(); }
    assert(changed, 'decoys can be re-picked');
    await page.click2('[data-act="tv-mode"][data-m="full"]');
    assert.match(await text(page, '#tv-layer'), /listing 21 characters/);
    await page.waitForFunction(() => { const i = document.getElementById('tv-img'); return i && !i.hidden && i.naturalWidth === 1920; });
    for (const mode of ['compact', 'full']) {
      const res = await page.g((mode) => window.__grimoireSheet(mode), mode);
      assert(res.info.textSize >= 17, mode + ' text size ' + res.info.textSize);
      require('fs').writeFileSync(`${out}/tv-${mode}.png`, Buffer.from(res.url.split(',')[1], 'base64'));
    }
    await page.screenshot({ path: `${out}/tv-view.png` });
    await page.click2('[data-act="tv-close"]');
    assert.strictEqual(await page.locator('#tv-layer .tv').count(), 0);
  });

  await test('game list: Dreamer, Undertaker and every picker stay inside the list shown on the TV', async (page) => {
    await cast(page, ['dreamer', 'imp', 'undertaker', 'poisoner', 'ravenkeeper', 'saint']);
    const list = await page.g(() => window.__grimoire.E.gameList(window.__grimoire.S.game));
    assert(list.length < 21, 'compact list in use');
    const optionIds = (sel) => page.locator(sel + ' option').evaluateAll((els) => els.map((e) => e.value));
    await page.click2('[data-act="night-goto"][data-id="dreamer"]');
    for (const name of ['Bram', 'Cleo', 'Dov', 'Esme', 'Finn', 'Bram', 'Cleo']) {
      await pickName(page, '#main', name);
      const st = (await state(page)).night.picks.dreamer;
      assert(list.includes(st.good) && list.includes(st.evil), 'dreamer pair on the list');
      for (const id of (await optionIds('#dr-good')).concat(await optionIds('#dr-evil'))) assert(list.includes(id), 'dropdown offers ' + id);
      await page.click2('[data-act="card-two"]');
      for (const id of await page.locator('#card-layer .tokc').evaluateAll((els) => els.map((e) => e.dataset.char))) assert(list.includes(id), 'card shows ' + id);
      await page.click2('[data-act="card-close"]');
    }
    // the Script tab, night order and guide name only this game's characters
    const off = await page.g(() => window.__grimoire.E.DATA.CHARACTERS.filter((c) => window.__grimoire.E.gameList(window.__grimoire.S.game).indexOf(c.id) < 0 && c.id !== 'drunk').map((c) => c.name));
    assert(off.length > 0);
    await page.click2('[data-act="tab"][data-t="script"]');
    for (const tab of ['chars', 'night', 'guide']) {
      await page.click2(`[data-act="script-tab"][data-t="${tab}"]`);
      const body = await page.locator('#main').evaluate((m) => m.textContent);
      off.forEach((name) => assert(!new RegExp('(^|[^A-Za-z])' + name + '(?![A-Za-z])').test(body), tab + ' tab names ' + name));
    }
    await page.click2('[data-act="script-tab"][data-t="chars"]');
    assert.strictEqual(await page.locator('#main .char-row').count(), list.length);
    // a mid-game character change offers only the list
    await page.click2('[data-act="tab"][data-t="town"]'); await page.locator('.tok').first().click();
    await page.click2('#sheet-layer [data-act="sheet-char"]');
    for (const id of await page.locator('#sheet-layer .pk').evaluateAll((els) => els.map((e) => e.dataset.char))) assert(list.includes(id));
    await page.click2('[data-act="sheet-close"]');
    // execution, then the Undertaker's dropdown
    await page.click2('[data-act="tab"][data-t="phase"]');
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]');
    await page.click2('[data-act="timer-toggle"]');
    await page.click2('[data-act="tab"][data-t="town"]'); await page.locator('.tok', { hasText: 'Finn' }).click(); await page.click2('#sheet-layer [data-act="execute"]');
    await page.click2('[data-act="win-no"]'); await page.click2('[data-act="start-night"]');
    assert.strictEqual(await page.g(() => window.__grimoire.U.timer.end), null); // the day timer stops with the day
    await page.click2('[data-act="night-goto"][data-id="undertaker"]');
    for (const id of await optionIds('#ut-show')) assert(list.includes(id));
    // switching to the whole script widens the list everywhere
    await page.click2('[data-act="menu"]'); await page.click2('[data-act="tv-open"]');
    await page.click2('[data-act="tv-mode"][data-m="full"]'); await page.click2('[data-act="tv-close"]');
    assert.strictEqual((await optionIds('#ut-show')).length, 21);
    await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    assert.strictEqual((await state(page)).sheetMode, 'full');
  });

  await test('a game saved before per-game lists existed still loads and plays with the whole script', async (page) => {
    await cast(page, ['dreamer', 'imp', 'undertaker', 'poisoner', 'ravenkeeper', 'saint']);
    await page.g(() => { const g = window.__grimoire.S.game; delete g.sheetDecoys; delete g.sheetCore; delete g.sheetMode; delete g.style; delete g.rules; localStorage.setItem('grimoire.v1', JSON.stringify(window.__grimoire.S)); });
    await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    const g = await state(page);
    assert.strictEqual(g.sheetMode, 'full');
    assert.strictEqual(await page.g(() => window.__grimoire.E.gameList(window.__grimoire.S.game).length), 21);
    await page.click2('[data-act="night-goto"][data-id="dreamer"]'); await pickName(page, '#main', 'Bram');
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]');
    assert.strictEqual(await page.locator('#timer').innerText(), '5:00');
  });

  await test('a trimmed script: setup, small-game card, style card, script tabs and guide name only its characters', async (page) => {
    const cut = ['imp', 'scarletwoman', 'mayor', 'recluse', 'oracle', 'nun'];
    const names = { imp: 'Imp', scarletwoman: 'Scarlet Woman', mayor: 'Mayor', recluse: 'Recluse', oracle: 'Oracle', nun: 'Nun' };
    await page.click2('[data-act="edit-script"]');
    for (const id of cut) await page.click2(`[data-act="toggle-char"][data-id="${id}"]`);
    const check = async (where) => {
      const body = await page.g(() => ['#app', '#sheet-layer', '#tv-layer'].map((s) => document.querySelector(s).textContent).join(' '));
      for (const id of cut) assert(!new RegExp('(^|[^A-Za-z])' + names[id] + '(?![A-Za-z])').test(body), where + ' names ' + names[id]);
    };
    await page.click2('[data-act="script-tab"][data-t="night"]'); await check('night order');
    await page.click2('[data-act="script-tab"][data-t="guide"]'); await check('guide');
    await page.click2('[data-act="tab"][data-t="setup"]');
    for (let i = 0; i < 2; i++) await page.click2('[data-act="count"][data-d="-1"]');
    await page.click2('[data-act="small-set"][data-v="big"]');
    for (const l of ['short', 'long']) for (const f of ['simple', 'murky']) {
      await page.click2(`[data-act="style-set"][data-k="length"][data-v="${l}"]`); await page.click2(`[data-act="style-set"][data-k="feel"][data-v="${f}"]`);
      await check('setup ' + l + ' ' + f);
    }
    await page.click2('[data-act="deal"]'); await check('deal');
    const g = await state(page);
    g.players.forEach((p) => assert(!cut.includes(p.char)));
    await page.click2('[data-act="tv-open"]'); await check('tv sheet');
    await page.click2('[data-act="tv-mode"][data-m="full"]'); await check('tv whole script');
    assert.strictEqual(await page.g(() => window.__grimoire.E.gameList(window.__grimoire.S.game).length), 15);
    await page.click2('[data-act="tv-close"]');
    await page.click2('[data-act="ahead-open"]'); await check('look ahead');
    // with the script back to full, the balance note is the default again
    await page.click2('[data-act="sheet-close"]'); await page.click2('[data-act="to-setup"]'); await page.click2('[data-act="edit-script"]');
    assert.match(await text(page), /cannot fill a game of 13, 14 and 15 players/); // two Minions left
    for (const id of cut) await page.click2(`[data-act="toggle-char"][data-id="${id}"]`);
    assert.match(await text(page), /fills every game from 5 to 15 players/);
    for (const id of ['poisoner', 'witch']) await page.click2(`[data-act="toggle-char"][data-id="${id}"]`);
    assert.match(await text(page), /cannot fill a game of/);
  });

  await test('safety net: a faulting step is put back, a broken screen offers a way out, and a report can be copied', async (page) => {
    await cast(page, ['dreamer', 'imp', 'undertaker', 'poisoner', 'ravenkeeper', 'saint', 'slayer']);
    const before = JSON.stringify(await state(page));
    // a step that half-changes the game and then faults
    await page.g(() => { window.__grimoire.A['night-next'] = () => { window.__grimoire.S.game.players[0].alive = false; throw new Error('test fault in a step'); }; });
    muted = true;
    await page.click2('[data-act="night-next"]');
    muted = false;
    assert.match(await page.locator('#toast').innerText(), /put back/);
    assert.strictEqual(JSON.stringify(await state(page)), before, 'game restored exactly');
    assert.match(await text(page), /Dusk/);
    assert.strictEqual(await page.g(() => window.__grimoire.errors.length), 1);
    await page.click2('[data-act="menu"]');
    assert.match(await text(page, '#sheet-layer'), /Report a problem \(1 logged\)[\s\S]*Version 20/);
    await page.click2('[data-act="report-open"]');
    const report = JSON.parse(await page.inputValue('#report-out'));
    assert.strictEqual(report.faults[0].message, 'test fault in a step'); assert(report.lastSteps.includes('night-next')); assert(report.save.game.players.length === 7);
    await page.click2('[data-act="report-clear"]');
    assert.strictEqual(await page.g(() => window.__grimoire.errors.length), 0);
    await page.click2('[data-act="sheet-close"]');
    // a saved game that cannot be drawn: the app still opens and offers undo and a restart
    await page.g(() => { const S = window.__grimoire.S; S.game.night.stepId = 'empath'; S.game.players.forEach((p) => { if (p.char === 'dreamer') p.char = 'empath'; }); S.game.players[1].reminders = null; localStorage.setItem('grimoire.v1', JSON.stringify(S)); });
    await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    assert.doesNotMatch(await text(page), /could not be shown/); // repaired on load: reminders restored
    await page.g(() => { window.__grimoire.S.game.day = null; window.__grimoire.S.game.phase = 'day'; localStorage.setItem('grimoire.v1', JSON.stringify(window.__grimoire.S)); });
    await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    assert.match(await text(page), /Who is at the table tonight/); // an unplayable save is dropped, names kept
    assert.strictEqual(await page.inputValue('#name-0'), 'Ada');
  });

  await test('executing a player who is already dead ends the day without feeding the Undertaker', async (page) => {
    await cast(page, ['undertaker', 'imp', 'empath', 'poisoner', 'mayor', 'saint', 'slayer']);
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]');
    await page.click2('[data-act="tab"][data-t="town"]'); await page.locator('.tok', { hasText: 'Cleo' }).click();
    await page.click2('#sheet-layer [data-act="kill"]'); await page.click2('[data-act="sheet-close"]');
    await page.click2('[data-act="tab"][data-t="phase"]');
    await page.click2('[data-act="nom-open"]'); await pickName(page, '#sheet-layer', 'Ada'); await pickName(page, '#sheet-layer', 'Cleo');
    for (const v of ['Ada', 'Bram', 'Dov', 'Esme']) await pickName(page, '#sheet-layer', v);
    await page.click2('[data-act="vote-lock"]'); await page.click2('#sheet-layer [data-act="sheet-close"]');
    await page.click2('[data-act="exec-block"]');
    assert.match(await text(page), /Cleo was executed[\s\S]*already dead, so nothing changes/);
    await page.click2('[data-act="start-night"]');
    assert.match(await text(page), /No one died by execution today/);
    assert.doesNotMatch(await page.locator('.steps').innerText(), /Undertaker/);
  });

  await test('a player named after a character is not turned into a role link', async (page) => {
    await page.fill('#name-0', 'Mayor'); await page.fill('#name-1', 'Saint');
    await cast(page, ['undertaker', 'imp', 'empath', 'poisoner', 'mayor', 'saint', 'slayer']);
    await page.click2('[data-act="night-goto"][data-id="poisoner"]');
    await pickName(page, '#main', 'Mayor'); await page.click2('[data-act="choice-confirm"]');
    await page.click2('[data-act="tab"][data-t="log"]');
    assert.match(await text(page), /poisons Mayor/);
    assert.strictEqual(await page.locator('#main .log-li .clink', { hasText: /^Mayor$/ }).count(), 0);
    assert.strictEqual(await page.locator('#main .log-li .clink', { hasText: 'Poisoner' }).count(), 1);
  });

  await test('add characters: search online, add, remove, and keep typing without losing the keyboard', async (page) => {
    await page.click2('[data-act="edit-script"]'); await page.click2('[data-act="custom-new"]');
    await page.waitForSelector('#cat-results .char-row');
    assert.strictEqual(await page.locator('#cat-results .char-row').count(), 7); // the Traveller is left out
    assert.match(await text(page, '#sheet-layer'), /The Pandemonium Institute[\s\S]*community content policy/);
    // markup in looked-up text is shown as text, never run
    assert.strictEqual(await page.locator('#cat-results img, #cat-results b, #cat-results i').count(), 0);
    assert.match(await text(page, '#cat-results'), /<img src=x onerror=alert\(1\)>/);
    await page.locator('#cat-q').pressSequentially('lamp');
    assert.strictEqual(await page.g(() => document.activeElement.id), 'cat-q');
    assert.strictEqual(await page.locator('#cat-results .char-row').count(), 1);
    await page.click2('[data-act="cat-add"]');
    assert.match(await page.locator('#toast').innerText(), /Lamplighter added/);
    assert.match(await text(page, '#cat-results'), /Lamplighter[\s\S]*added[\s\S]*Remove/i);
    let st = await page.g(() => window.__grimoire.S.setup);
    assert.strictEqual(st.custom.length, 1); assert.strictEqual(st.custom[0].id, 'x_lamplighter'); assert.strictEqual(st.script.x_lamplighter, true);
    assert.deepStrictEqual([st.custom[0].afterFirst, st.custom[0].afterOther, st.custom[0].reminders], ['poisoner', 'imp', ['Lit']]);
    await page.fill('#cat-q', 'imp');
    assert.match(await text(page, '#cat-results'), /Imp[\s\S]*on your script/i); // already built in: nothing to add
    assert.strictEqual(await page.locator('#cat-results [data-act="cat-add"]').count(), 0);
    await page.fill('#cat-q', '');
    await page.click2('[data-act="cat-team"][data-t="demon"]');
    assert.strictEqual(await page.locator('#cat-results .char-row').count(), 2);
    await page.click2('[data-act="cat-add"]'); // Marsh King
    await page.click2('[data-act="cat-team"][data-t="all"]');
    await page.fill('#cat-q', 'zzzz'); assert.match(await text(page, '#cat-results'), /Nothing matches/);
    await page.click2('[data-act="sheet-close"]');
    assert.match(await text(page), /Lamplighter[\s\S]*Marsh King/);
    await page.click2('[data-act="script-tab"][data-t="night"]');
    assert.match(await text(page), /Poisoner\s*Lamplighter\s*Witch/); // placed by the published order
    await page.click2('[data-act="script-tab"][data-t="chars"]');
    // edit an added character, then remove one from the search list
    await page.click2('[data-act="custom-edit"][data-id="x_lamplighter"]');
    assert.strictEqual(await page.inputValue('#cc-when'), 'auto');
    await page.fill('#cc-rem', 'Lit, Out'); await page.click2('[data-act="custom-save"]');
    st = await page.g(() => window.__grimoire.S.setup);
    assert.deepStrictEqual(st.custom[0].reminders, ['Lit', 'Out']); assert.strictEqual(st.custom[0].afterFirst, 'poisoner');
    await page.click2('[data-act="custom-new"]'); await page.waitForSelector('#cat-results .char-row');
    await page.fill('#cat-q', 'marsh'); await page.click2('[data-act="cat-remove"]');
    assert.strictEqual((await page.g(() => window.__grimoire.S.setup.custom)).length, 1);
    await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    assert.strictEqual((await page.g(() => window.__grimoire.S.setup.custom))[0].name, 'Lamplighter'); // kept across visits
  });

  await test('add characters: no connection is explained, retry works, and writing your own still does', async (page) => {
    failLookup = true; muted = true;
    await page.click2('[data-act="edit-script"]'); await page.click2('[data-act="custom-new"]');
    await page.waitForSelector('#cat-results .note.warn');
    assert.match(await text(page, '#cat-results'), /Could not reach the character list/);
    failLookup = false; muted = false;
    await page.click2('[data-act="cat-retry"]'); await page.waitForSelector('#cat-results .char-row');
    await page.click2('[data-act="add-tab"][data-t="own"]');
    await page.locator('#cc-name').pressSequentially('Night Baker');
    assert.strictEqual(await page.inputValue('#cc-icon'), '🌃'); // a symbol is suggested from the name
    await page.fill('#cc-icon', '🥖'); await page.locator('#cc-name').press('End'); await page.locator('#cc-name').pressSequentially('s');
    assert.strictEqual(await page.inputValue('#cc-icon'), '🥖'); // but never overwrites your own choice
    await page.fill('#cc-ability', 'Each night, you learn if the player to your left is good.'); await page.selectOption('#cc-wake', 'both');
    await page.fill('#cc-rem', 'Fed'); await page.click2('[data-act="custom-save"]');
    const c = (await page.g(() => window.__grimoire.S.setup.custom))[0];
    assert.deepStrictEqual([c.name, c.icon, c.first, c.other, c.reminders], ['Night Bakers', '🥖', true, true, ['Fed']]);
    assert.match(await text(page), /Night Bakers[\s\S]*your own/);
  });

  await test('add characters: paste a script, make the script exactly that list, then play with it', async (page) => {
    await page.click2('[data-act="edit-script"]'); await page.click2('[data-act="custom-new"]');
    await page.click2('[data-act="add-tab"][data-t="paste"]');
    await page.fill('#script-in', 'not json'); await page.click2('[data-act="script-import"]');
    assert.match(await text(page, '#sheet-layer'), /does not look like a script file/);
    assert.strictEqual(await page.inputValue('#script-in'), 'not json'); // what you pasted is not thrown away
    const script = [{ id: '_meta', name: 'Test Night' }, 'lamplighter', 'bell_ringer', 'ratcatcher', 'cutpurse', 'marsh_king', 'empath', 'Fortune Teller', 'soldier', 'slayer', 'saint',
      { id: 'own1', name: 'Gate Guard', team: 'townsfolk', ability: 'You cannot die on the first day.' }, 'nosuchthing'];
    await page.click2('[data-act="cat-exact"]');
    await page.fill('#script-in', JSON.stringify(script)); await page.click2('[data-act="script-import"]');
    await page.waitForFunction(() => /could not find/.test(document.querySelector('#sheet-layer').innerText));
    const rep = await text(page, '#script-report');
    assert.match(rep, /"Test Night": added Gate Guard, Lamplighter, Bell Ringer, Ratcatcher, Cutpurse and Marsh King; switched on Empath, Fortune Teller, Soldier, Slayer and Saint; could not find nosuchthing/);
    const ids = await page.g(() => window.__grimoire.E.scriptIds(window.__grimoire.S.setup).sort());
    assert.deepStrictEqual(ids, ['empath', 'fortuneteller', 'saint', 'slayer', 'soldier', 'x_bellringer', 'x_cutpurse', 'x_lamplighter', 'x_marshking', 'x_own1', 'x_ratcatcher'].sort());
    await page.click2('[data-act="sheet-close"]'); await page.click2('[data-act="tab"][data-t="setup"]');
    for (let i = 0; i < 3; i++) await page.click2('[data-act="count"][data-d="-1"]'); // 5 players: 3 Townsfolk, 1 Minion, 1 Demon (+1 Outsider from the Cutpurse)
    assert(!(await page.locator('[data-act="deal"]').isDisabled()));
    await page.g(() => {
      const { S, E, render } = window.__grimoire;
      const g = E.newGame(S.setup, E.mulberry32(5));
      ['x_lamplighter', 'x_marshking', 'x_cutpurse', 'x_ratcatcher', 'empath'].forEach((c, i) => { g.players[i].char = c; g.players[i].align = E.alignOfChar(g, c); g.players[i].believes = null; g.players[i].reminders = []; });
      E.tidySetup(g, E.mulberry32(9)); S.game = g; S.ui.tab = 'deal'; render();
    });
    assert.match(await text(page), /Marsh King changes how the game is set up in a way the app cannot apply/);
    assert.deepStrictEqual(await page.g(() => window.__grimoire.E.validateSetup(window.__grimoire.S.game)), []);
    await page.click2('[data-act="begin-night1"]');
    assert.match(await page.locator('.steps').innerText(), /Dusk\s*Lamplighter\s*Ada\s*Empath\s*Esme\s*Dawn/);
    await page.click2('[data-act="night-goto"][data-id="x_lamplighter"]');
    assert.match(await text(page), /Lamplighter[\s\S]*choose a player: you learn if they woke[\s\S]*Nod or shake your head\. \(place a reminder\)/);
    await pickName(page, '#main', 'Dov');
    await page.locator('#main [data-act="gen-mark"]', { hasText: 'Lit' }).click();
    let g = await state(page);
    assert.strictEqual(g.players[3].reminders[0].text, 'Lamplighter: Lit');
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]');
    await page.click2('[data-act="no-exec"]'); await page.click2('[data-act="start-night"]');
    assert.match(await page.locator('.steps').innerText(), /Dusk\s*Cutpurse\s*Cleo\s*Marsh King\s*Bram\s*Lamplighter\s*Ada\s*Empath\s*Esme\s*Dawn/);
    await page.click2('[data-act="night-goto"][data-id="x_marshking"]');
    await pickName(page, '#main', 'Esme'); await page.click2('#main [data-act="gen-kill"]');
    g = await state(page);
    assert.strictEqual(g.players[4].alive, false); assert.deepStrictEqual(g.night.deaths, ['p5']);
    assert.match(await text(page), /Esme dies to Bram \(Marsh King\)/);
    await page.click2('[data-act="night-goto"][data-id="dawn"]');
    assert.match(await text(page), /Last night, Esme died/);
    // the reminder sheet offers this game's added reminders; the TV sheet and look-ahead include added characters
    await page.click2('[data-act="tab"][data-t="town"]'); await page.locator('.tok', { hasText: 'Ada' }).click(); await page.click2('[data-act="rem-open"]');
    assert.match(await text(page, '#sheet-layer'), /Lamplighter\s*Lit[\s\S]*Marsh King\s*Dead\s*Sunk[\s\S]*Cutpurse\s*Robbed/i);
    await page.locator('#sheet-layer [data-act="rem-add"]', { hasText: 'Robbed' }).click();
    assert.match(await text(page, '#sheet-layer'), /Cutpurse: Robbed/);
    await page.click2('[data-act="sheet-close"]');
    await page.click2('[data-act="menu"]'); await page.click2('[data-act="tv-open"]');
    await page.waitForFunction(() => { const i = document.getElementById('tv-img'); return i && !i.hidden && i.naturalWidth === 1920; });
    const res = await page.g(() => window.__grimoireSheet('compact'));
    require('fs').writeFileSync(`${out}/tv-added.png`, Buffer.from(res.url.split(',')[1], 'base64'));
    await page.click2('[data-act="tv-close"]');
    // the Scarlet Woman rule still follows a custom Demon; executing it ends the game
    await page.click2('[data-act="tab"][data-t="phase"]'); await page.click2('[data-act="start-day"]');
    await page.click2('[data-act="tab"][data-t="town"]'); await page.locator('.tok', { hasText: 'Bram' }).click(); await page.click2('#sheet-layer [data-act="execute"]');
    assert.match(await text(page), /Good wins\?[\s\S]*The Demon is dead/);
  });

  await test('what each player was shown is recorded, shown again next night, and never doubled', async (page) => {
    await cast(page, ['fortuneteller', 'imp', 'empath', 'poisoner', 'mayor', 'saint', 'dreamer']);
    await page.click2('[data-act="night-goto"][data-id="empath"]');
    assert.strictEqual(await page.locator('#main .told').count(), 0);
    await page.click2('[data-act="num"][data-d="-1"]'); // true answer is 2 (Imp and Poisoner beside Cleo); show 1
    await page.click2('[data-act="card-num"]'); await page.click2('[data-act="card-close"]');
    await page.click2('[data-act="card-num"]'); await page.click2('[data-act="card-close"]'); // shown twice: one record
    let g = await state(page);
    assert.deepStrictEqual(g.players[2].shown, [{ n: 1, step: 'empath', text: 'Evil neighbours: 1 (false: the true answer was 2)' }]);
    assert.strictEqual(g.log.filter((l) => /Shown to Cleo/.test(l.text)).length, 1);
    await page.click2('[data-act="num"][data-d="1"]'); await page.click2('[data-act="card-num"]'); await page.click2('[data-act="card-close"]');
    g = await state(page);
    assert.strictEqual(g.players[2].shown.length, 1); assert.strictEqual(g.players[2].shown[0].text, 'Evil neighbours: 2');
    assert(g.log.some((l) => /Changed what Cleo was shown \(Empath\): Evil neighbours: 2/.test(l.text)));
    assert.match(await text(page, '#main .told'), /What you have shown Cleo\s*Tonight: Evil neighbours: 2/i);
    await page.click2('[data-act="night-goto"][data-id="fortuneteller"]');
    await pickName(page, '#main', 'Bram'); await pickName(page, '#main', 'Esme');
    await page.click2('#main [data-act="card-yn"][data-val="NO"]'); await page.click2('[data-act="card-close"]');
    await page.click2('[data-act="night-goto"][data-id="dreamer"]'); await pickName(page, '#main', 'Bram');
    await page.click2('[data-act="card-two"]'); await page.click2('[data-act="card-close"]');
    g = await state(page);
    assert.strictEqual(g.players[0].shown[0].text, 'Asked about Bram and Esme: NO (false: the true answer was yes)');
    assert.match(g.players[6].shown[0].text, /^Bram shown as the .+ or the Imp$/);
    // next night the step reminds you what you said, and the player's sheet lists it all
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]'); await page.click2('[data-act="no-exec"]'); await page.click2('[data-act="start-night"]');
    await page.click2('[data-act="night-goto"][data-id="empath"]');
    assert.match(await text(page, '#main .told'), /Night 1: Evil neighbours: 2/);
    await page.click2('[data-act="tab"][data-t="town"]'); await page.locator('.tok', { hasText: 'Ada' }).click();
    assert.match(await text(page, '#sheet-layer'), /What you have shown them\s*Night 1, Fortune Teller: Asked about Bram and Esme: NO/i);
  });

  await test('dawn warns about undone steps; a non-working ability is flagged and a false answer offered', async (page) => {
    await cast(page, ['undertaker', 'nodashii', 'empath', 'poisoner', 'mayor', 'saint', 'slayer']);
    // the No Dashii sits between the Undertaker and the Empath, so the Empath is poisoned
    assert.strictEqual(await page.locator('.stp.off', { hasText: 'Empath' }).count(), 1);
    assert.strictEqual(await page.locator('.stp.off', { hasText: 'Poisoner' }).count(), 0);
    await page.click2('[data-act="night-goto"][data-id="empath"]');
    assert.strictEqual(await page.locator('.answer .val').innerText(), '2'); // No Dashii and Poisoner on either side
    await page.click2('[data-act="num-set"]');
    assert.strictEqual(await page.locator('.answer .val').innerText(), '1');
    assert.strictEqual(await page.locator('[data-act="num-set"]').count(), 0);
    await page.click2('[data-act="night-goto"][data-id="dawn"]');
    assert.match(await text(page, '#missed'), /4 steps look undone[\s\S]*Minion info\s+not visited[\s\S]*Demon info\s+not visited[\s\S]*Poisoner · Dov no choice recorded[\s\S]*Empath · Cleo not visited/);
    await page.locator('#missed [data-act="night-goto"]').first().click();
    await page.click2('[data-act="card-demon"]'); await page.click2('[data-act="card-close"]');
    await page.click2('[data-act="night-goto"][data-id="demoninfo"]'); await page.click2('[data-act="card-bluffs"]'); await page.click2('[data-act="card-close"]');
    await page.click2('[data-act="night-goto"][data-id="dawn"]');
    assert.match(await text(page, '#missed'), /2 steps look undone[\s\S]*Poisoner[\s\S]*Empath/);
    await page.click2('[data-act="night-goto"][data-id="poisoner"]');
    await pickName(page, '#main', 'Ada'); await page.click2('[data-act="choice-confirm"]');
    await page.click2('[data-act="night-goto"][data-id="empath"]'); await page.click2('[data-act="card-num"]'); await page.click2('[data-act="card-close"]');
    await page.click2('[data-act="night-goto"][data-id="dawn"]');
    assert.strictEqual(await page.locator('#missed').count(), 0);
    // a poisoned Undertaker gets a suggested false character from the game's list
    await page.click2('[data-act="start-day"]');
    await page.click2('[data-act="tab"][data-t="town"]'); await page.locator('.tok', { hasText: 'Finn' }).click(); await page.click2('#sheet-layer [data-act="execute"]');
    await page.click2('[data-act="win-no"]'); await page.click2('[data-act="start-night"]');
    await page.click2('[data-act="night-goto"][data-id="undertaker"]');
    assert.strictEqual(await page.inputValue('#ut-show'), 'saint');
    await page.click2('[data-act="show-false"]');
    const shown = await page.inputValue('#ut-show');
    const list = await page.g(() => window.__grimoire.E.gameList(window.__grimoire.S.game));
    assert(shown !== 'saint' && list.includes(shown), 'false suggestion ' + shown);
    await page.click2('[data-act="card-char"]'); await page.click2('[data-act="card-close"]');
    assert.match((await state(page)).players[0].shown[0].text, /^Finn, executed, shown as the .+ \(false: really the Saint\)$/);
  });

  await test('names from a list, remembered names, text size, past games and a shareable result', async (page) => {
    await page.click2('[data-act="names-open"]');
    await page.fill('#names-in', 'Zoe, Yan'); await page.click2('[data-act="names-set"]');
    assert.match(await page.locator('#toast').innerText(), /2 names\. A game needs at least 5/);
    await page.fill('#names-in', 'Zoe\nYan, Xi;Wim\n  Val  \nUma'); await page.click2('[data-act="names-set"]');
    assert.strictEqual(await page.locator('#count-val').innerText(), '6');
    assert.deepStrictEqual(await page.locator('[data-in="name"]').evaluateAll((els) => els.map((e) => e.value)), ['Zoe', 'Yan', 'Xi', 'Wim', 'Val', 'Uma']);
    await page.click2('[data-act="deal"]');
    assert.deepStrictEqual((await page.g(() => window.__grimoire.S.known)).slice(0, 6), ['Zoe', 'Yan', 'Xi', 'Wim', 'Val', 'Uma']);
    await page.click2('[data-act="begin-night1"]');
    await page.click2('[data-act="menu"]'); await page.click2('[data-act="text-size"][data-v="larger"]');
    assert.strictEqual(await page.g(() => document.documentElement.style.fontSize), '125%');
    assert.strictEqual(await page.locator('#sheet-layer .sheet').count(), 1); // the menu stays open
    await page.click2('[data-act="end-open"]'); await page.click2('[data-act="end-set"][data-team="evil"]');
    assert.match(await text(page), /Evil wins[\s\S]*Copy the result to share/i);
    await page.g(() => { navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve(); }; });
    await page.click2('[data-act="summary-copy"]');
    assert.match(await page.g(() => window.__copied), /^Storyteller's Grimoire\nEvil wins after 1 night\. Called by the Storyteller\.\n1\. Zoe: .+\n2\. Yan: /);
    // ending the same game twice after an undo keeps one record
    await page.click2('[data-act="undo"]'); await page.click2('[data-act="menu"]'); await page.click2('[data-act="end-open"]'); await page.click2('[data-act="end-set"][data-team="good"]');
    let hist = await page.g(() => window.__grimoire.S.history);
    assert.strictEqual(hist.length, 1); assert.strictEqual(hist[0].winner, 'good'); assert.strictEqual(hist[0].players.length, 6);
    await page.click2('[data-act="again"]');
    assert.strictEqual(await page.locator('#known-names option').count(), 6);
    await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    assert.strictEqual(await page.g(() => document.documentElement.style.fontSize), '125%');
    await page.click2('[data-act="menu"]');
    assert.match(await text(page, '#sheet-layer'), /Past games \(1\)/);
    await page.click2('[data-act="history-open"]');
    assert.match(await text(page, '#sheet-layer'), /1 game kept on this device: good won 1, evil won 0[\s\S]*6 players[\s\S]*Good won/);
    await page.click2('[data-act="history-clear-ask"]'); await page.click2('[data-act="history-clear"]');
    assert.strictEqual((await page.g(() => window.__grimoire.S.history)).length, 0);
  });

  await test('the discussion timer survives a reload; a second tab picks up the newer game', async (page) => {
    await cast(page, ['undertaker', 'imp', 'empath', 'poisoner', 'mayor', 'saint', 'slayer']);
    await page.click2('[data-act="night-goto"][data-id="dawn"]'); await page.click2('[data-act="start-day"]');
    await page.click2('[data-act="timer-set"][data-s="480"]');
    await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    const left = await page.g(() => { const t = window.__grimoire.U.timer; return t.end ? (t.end - Date.now()) / 1000 : -1; });
    assert(left > 440 && left < 480, 'timer kept running across the reload: ' + left);
    assert.match(await page.locator('#timer').innerText(), /^(8:00|7:5\d)$/);
    await page.click2('[data-act="timer-toggle"]');
    await page.reload(); await page.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    assert.strictEqual(await page.g(() => window.__grimoire.U.timer.end), null); // still paused
    // a second tab on the same device
    const other = await page.context().newPage();
    await other.goto(url); await other.waitForFunction(() => window.__grimoire && window.__grimoire.S);
    await other.locator('[data-act="no-exec"]').first().click();
    await page.waitForFunction(() => window.__grimoire.S.game.day.ended === true);
    assert.match(await text(page), /No one was executed/);
    await other.close();
  });

  await test('special rulings for added characters show on the script, the deal and the character card', async (page) => {
    await page.click2('[data-act="edit-script"]'); await page.click2('[data-act="custom-new"]'); await page.waitForSelector('#cat-results .char-row');
    await page.fill('#cat-q', 'lamp'); await page.click2('[data-act="cat-add"]');
    let j = await page.g(() => window.__grimoire.S.setup.jinxes);
    assert.deepStrictEqual(j.map((x) => x.a + '+' + x.b), ['x_lamplighter+imp']); // the Marsh King is not on the script yet
    await page.fill('#cat-q', 'marsh'); await page.click2('[data-act="cat-add"]');
    j = await page.g(() => window.__grimoire.S.setup.jinxes);
    assert.deepStrictEqual(j.map((x) => x.a + '+' + x.b), ['x_lamplighter+x_marshking', 'x_lamplighter+imp']); // each pair once, unsupported types left out
    await page.click2('[data-act="sheet-close"]');
    assert.match(await text(page, '#jinxes'), /Special rulings[\s\S]*Lamplighter and Marsh King[\s\S]*learns nothing on the first night[\s\S]*Lamplighter and Imp/);
    await page.click2('[data-act="toggle-char"][data-id="imp"]');
    assert.doesNotMatch(await text(page, '#jinxes'), /Lamplighter and Imp/);
    await page.locator('#jinxes .clink', { hasText: 'Marsh King' }).click();
    assert.match(await text(page, '#info-layer'), /With the Lamplighter: If the Marsh King is in play/);
    await page.click2('[data-act="info-close"]');
    await page.click2('[data-act="tab"][data-t="setup"]');
    await page.g(() => {
      const { S, E, render } = window.__grimoire;
      const g = E.newGame(S.setup, E.mulberry32(5));
      g.players[0].char = 'x_lamplighter'; g.players[1].char = 'x_marshking'; g.players[1].align = 'evil';
      g.players.forEach((p, i) => { if (i > 1 && (p.char === 'x_lamplighter' || E.teamOf(g, p.char) === 'demon')) { p.char = 'slayer'; p.align = 'good'; } });
      E.tidySetup(g, E.mulberry32(9)); S.game = g; S.ui.tab = 'deal'; render();
    });
    assert.match(await text(page), /Special rulings in this game[\s\S]*Lamplighter and Marsh King: If the Marsh King is in play/);
    await page.click2('[data-act="begin-night1"]'); await page.click2('[data-act="tab"][data-t="script"]');
    assert.match(await text(page, '#jinxes'), /Lamplighter and Marsh King/);
    // removing a character removes its rulings
    await page.click2('[data-act="menu"]'); await page.click2('[data-act="abandon-ask"]'); await page.click2('[data-act="abandon"]');
    await page.click2('[data-act="edit-script"]'); await page.click2('[data-act="custom-edit"][data-id="x_marshking"]'); await page.click2('[data-act="custom-del"]');
    assert.deepStrictEqual((await page.g(() => window.__grimoire.S.setup.jinxes)).map((x) => x.a + '+' + x.b), ['x_lamplighter+imp']);
    assert.strictEqual(await page.locator('#jinxes').count(), 0); // the Imp is switched off, so nothing applies
  });

  await test('deal notes, duplicate names, the night recap at dawn and a copyable log', async (page) => {
    await page.fill('#name-1', 'ada');
    assert.match(await text(page, '#name-clash'), /More than one player is called ada/);
    await page.fill('#name-1', 'Bram');
    assert.strictEqual((await text(page, '#name-clash')).trim(), '');
    await cast(page, ['undertaker', 'nodashii', 'empath', 'poisoner', 'mayor', 'saint', 'slayer']);
    await page.click2('[data-act="undo"]');
    const notes = await text(page, '#deal-notes');
    assert.match(notes, /The No Dashii, Bram, poisons Cleo \(Empath\) and Ada \(Undertaker\) from the first night/);
    assert.match(notes, /The Empath, Cleo, has 2 evil neighbours on the first night, but their ability is not working/);
    assert.doesNotMatch(notes, /Evil players sit side by side/); // Bram and Dov have Cleo between them
    await page.locator('#deal-notes .clink', { hasText: 'No Dashii' }).first().click();
    assert.strictEqual(await page.locator('#info-layer .info').count(), 1); await page.click2('[data-act="info-close"]');
    await page.click2('[data-act="begin-night1"]');
    await page.click2('[data-act="night-goto"][data-id="poisoner"]'); await pickName(page, '#main', 'Greta'); await page.click2('[data-act="choice-confirm"]');
    await page.click2('[data-act="night-goto"][data-id="empath"]'); await page.click2('[data-act="card-num"]'); await page.click2('[data-act="card-close"]');
    await page.click2('[data-act="night-goto"][data-id="dawn"]');
    await page.locator('#recap summary').click();
    assert.match(await text(page, '#recap'), /What happened tonight \(2\)[\s\S]*Dov \(Poisoner\) poisons Greta[\s\S]*Shown to Cleo \(Empath\): Evil neighbours: 2/);
    await page.click2('[data-act="tab"][data-t="log"]');
    await page.g(() => { navigator.clipboard.writeText = (x) => { window.__copied = x; return Promise.resolve(); }; });
    await page.click2('[data-act="log-copy"]');
    assert.match(await page.g(() => window.__copied), /^Night 1\n- Night 1 begins\.\n- Dov \(Poisoner\) poisons Greta\.\n- Shown to Cleo/);
    // a deal where no one learns anything says so
    const quiet = await page.g(() => { const { E } = window.__grimoire; const s = E.defaultSetup(); s.count = 5; const g = E.newGame(s, E.mulberry32(1)); ['soldier', 'imp', 'slayer', 'poisoner', 'mayor'].forEach((c, i) => { g.players[i].char = c; g.players[i].align = E.alignOfChar(g, c); }); return E.dealNotes(g); });
    assert(quiet.some((n) => /No one in this deal learns anything/.test(n)) && quiet.some((n) => /Mayor, Esme, can win it on day two/.test(n)));
  });

  await test('a Poisoner who becomes the Imp stops poisoning, on screen as well as in the rules', async (page) => {
    await cast(page, ['fortuneteller', 'imp', 'empath', 'poisoner', 'mayor', 'saint', 'soldier']);
    await page.g(() => { const { S, E, render } = window.__grimoire; E.startDay(S.game); E.noExecution(S.game); E.startNight(S.game); render(); });
    await page.click2('[data-act="night-goto"][data-id="poisoner"]'); await pickName(page, '#main', 'Cleo'); await page.click2('[data-act="choice-confirm"]');
    assert.strictEqual(await page.locator('.stp.off', { hasText: 'Empath' }).count(), 1);
    await page.click2('[data-act="night-goto"][data-id="imp"]'); await pickName(page, '#main', 'Bram');
    assert.match(await page.locator('.opt.rec').innerText(), /Dov is the Poisoner, the only living Minion/);
    await page.click2('.opt.rec');
    assert.strictEqual(await page.locator('.stp.off', { hasText: 'Empath' }).count(), 0); // the new Imp no longer poisons
    assert(!(await state(page)).players[2].reminders.some((r) => r.kind === 'poisoned'));
  });

  await browser.close();
  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n\n') : passed + ' interface scenarios passed');
  if (!errors.length && passed !== 33) { console.log('but ' + passed + ' is not the 33 expected'); process.exit(1); }
  process.exit(errors.length ? 1 : 0);
})();
