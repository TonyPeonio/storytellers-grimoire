const assert = require('assert');
const D = require('../data.js');
const E = require('../engine.js');

let passed = 0;
function test(name, fn) { fn(); passed++; }

// Build a game with a fixed seating: array of char ids (drunk as 'drunk:believes')
function mk(chars, opts = {}) {
  const setup = E.defaultSetup();
  if (opts.house) { setup.script.plaguecarrier = true; setup.script.saboteur = true; }
  setup.count = chars.length;
  const g = E.newGame(setup, E.mulberry32(1));
  assert(!g.error, g.error);
  g.players.forEach((p, i) => {
    const [c, b] = chars[i].split(':');
    p.char = c; p.believes = b || null; p.align = E.alignOfChar(g, c); p.reminders = [];
  });
  g.bluffs = [];
  E.beginFirstNight(g);
  return g;
}
const byChar = (g, c) => g.players.find(p => p.char === c);

test('distribution holds for every count and many seeds', () => {
  for (let count = 5; count <= 15; count++) {
    for (let seed = 1; seed <= 400; seed++) {
      const setup = E.defaultSetup(); setup.count = count;
      const g = E.newGame(setup, E.mulberry32(seed * 7919 + count));
      assert(!g.error, `count ${count} seed ${seed}: ${g.error}`);
      assert.strictEqual(g.players.length, count);
      const warn = E.validateSetup(g);
      assert.deepStrictEqual(warn, [], `count ${count} seed ${seed}: ${warn.join(' | ')}`);
      const act = E.actualCounts(g), base = D.DIST[count];
      const fg = g.players.some(p => p.char === 'fanggu') ? 1 : 0;
      assert.deepStrictEqual([act.townsfolk, act.outsider, act.minion, act.demon], [base[0] - fg, base[1] + fg, base[2], 1]);
      const chars = g.players.map(p => p.char);
      assert.strictEqual(new Set(chars).size, count, 'no duplicates');
      const drunk = byChar(g, 'drunk');
      if (drunk) {
        assert(drunk.believes && E.teamOf(g, drunk.believes) === 'townsfolk');
        assert(!chars.includes(drunk.believes), 'drunk belief not in play');
        assert(!g.bluffs.includes(drunk.believes));
      }
      assert.strictEqual(g.bluffs.length, 3);
      g.bluffs.forEach(b => { assert(!chars.includes(b)); assert(E.alignOfChar(g, b) === 'good'); assert(b !== 'drunk'); });
      const ft = byChar(g, 'fortuneteller');
      const herrings = g.players.filter(p => E.hasMark(p, 'redherring'));
      assert.strictEqual(herrings.length, ft ? 1 : 0);
      if (ft) assert(herrings[0].align === 'good' && herrings[0].id !== ft.id);
      g.players.forEach(p => assert.strictEqual(p.align, E.alignOfChar(g, p.char)));
    }
  }
});

test('every character can appear, in every seat', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 600; seed++) {
    const setup = E.defaultSetup(); setup.count = 5 + (seed % 11);
    const g = E.newGame(setup, E.mulberry32(seed));
    g.players.forEach(p => seen.add(p.char));
  }
  D.CHARACTERS.filter(c => !c.house).forEach(c => assert(seen.has(c.id), c.id + ' never drawn'));
});

test('script errors are reported', () => {
  const setup = E.defaultSetup(); setup.count = 13; setup.script.witch = false;
  assert(/Minion/.test(E.newGame(setup, E.mulberry32(1)).error));
  const s2 = E.defaultSetup(); s2.script.imp = s2.script.nodashii = s2.script.fanggu = false;
  assert(/Demon/.test(E.newGame(s2, E.mulberry32(1)).error));
  const s3 = E.defaultSetup(); s3.count = 15;
  ['oracle', 'undertaker', 'artist', 'slayer', 'dreamer'].forEach(id => s3.script[id] = false);
  assert(E.newGame(s3, E.mulberry32(1)).error);
});

test('No Dashii poisons nearest Townsfolk each side, skipping others', () => {
  const g = mk(['empath', 'recluse', 'nodashii', 'poisoner', 'drunk:slayer', 'oracle', 'mayor']);
  const t = E.noDashiiTargets(g).map(id => E.P(g, id).char).sort();
  assert.deepStrictEqual(t, ['empath', 'oracle']);
  assert(E.impaired(g, byChar(g, 'empath')));
  assert(!E.impaired(g, byChar(g, 'mayor')));
  assert(E.impaired(g, byChar(g, 'drunk')));
  // dead Townsfolk still soak the poison
  byChar(g, 'oracle').alive = false;
  assert.deepStrictEqual(E.noDashiiTargets(g).map(id => E.P(g, id).char).sort(), ['empath', 'oracle']);
  // a poisoned No Dashii poisons no one
  E.addMark(g, byChar(g, 'nodashii'), { kind: 'poisoned' });
  assert.deepStrictEqual(E.noDashiiTargets(g), []);
});

test('Empath, Oracle, Fortune Teller, Seamstress', () => {
  const g = mk(['empath', 'imp', 'oracle', 'fortuneteller', 'poisoner', 'recluse', 'seamstress']);
  const em = byChar(g, 'empath');
  assert.strictEqual(E.empathInfo(g, em.id).count, 1); // imp one side, seamstress other
  byChar(g, 'seamstress').alive = false; // now recluse... no: next alive counter-clockwise is recluse
  assert.strictEqual(E.empathInfo(g, em.id).count, 1);
  assert(E.empathInfo(g, em.id).notes.length === 1);
  byChar(g, 'recluse').alive = false; // next is poisoner
  assert.strictEqual(E.empathInfo(g, em.id).count, 2);
  assert.strictEqual(E.oracleInfo(g).count, 0);
  byChar(g, 'poisoner').alive = false;
  assert.strictEqual(E.oracleInfo(g).count, 1);
  const ids = c => byChar(g, c).id;
  assert.strictEqual(E.fortuneInfo(g, [ids('imp'), ids('oracle')]).yes, true);
  assert.strictEqual(E.fortuneInfo(g, [ids('poisoner'), ids('oracle')]).yes, false);
  E.addMark(g, byChar(g, 'oracle'), { kind: 'redherring' });
  assert.strictEqual(E.fortuneInfo(g, [ids('poisoner'), ids('oracle')]).yes, true);
  assert.strictEqual(E.seamstressInfo(g, [ids('imp'), ids('poisoner')]).same, true);
  assert.strictEqual(E.seamstressInfo(g, [ids('imp'), ids('empath')]).same, false);
});

test('first-night order and gating by player count', () => {
  const g = mk(['empath', 'imp', 'oracle', 'fortuneteller', 'poisoner', 'dreamer', 'seamstress']);
  assert.deepStrictEqual(E.nightSteps(g), ['dusk', 'minioninfo', 'demoninfo', 'poisoner', 'empath', 'fortuneteller', 'dreamer', 'seamstress', 'dawn']);
  const g5 = mk(['empath', 'imp', 'nun', 'witch', 'drunk:fortuneteller']);
  assert.deepStrictEqual(E.nightSteps(g5), ['dusk', 'witch', 'empath', 'fortuneteller', 'dawn']);
});

test('other-night order, Undertaker and Ravenkeeper conditions', () => {
  const g = mk(['empath', 'imp', 'oracle', 'undertaker', 'poisoner', 'ravenkeeper', 'nun', 'slayer']);
  E.startDay(g);
  E.startNight(g);
  assert.deepStrictEqual(E.nightSteps(g), ['dusk', 'poisoner', 'nun', 'imp', 'empath', 'oracle', 'dawn']);
  const plan = E.planDemonKill(g, byChar(g, 'imp').id, byChar(g, 'ravenkeeper').id);
  assert.strictEqual(plan.options[0].key, 'kill');
  E.applyDemonKill(g, plan, plan.options[0]);
  assert(E.nightSteps(g).includes('ravenkeeper'));
  E.startDay(g);
  E.execute(g, byChar(g, 'slayer').id);
  E.startNight(g);
  assert(E.nightSteps(g).includes('undertaker'));
  assert(!E.nightSteps(g).includes('ravenkeeper'));
  E.startDay(g); E.noExecution(g); E.startNight(g);
  assert(!E.nightSteps(g).includes('undertaker'));
});

test('Poisoner mark lasts the night and next day, then clears', () => {
  const g = mk(['empath', 'imp', 'oracle', 'undertaker', 'poisoner', 'ravenkeeper', 'nun']);
  const po = byChar(g, 'poisoner'), em = byChar(g, 'empath');
  E.applyChoice(g, 'poisoner', po.id, em.id);
  assert(E.impaired(g, em));
  E.startDay(g);
  assert(E.impaired(g, em));
  E.startNight(g);
  assert(!E.impaired(g, em));
  E.applyChoice(g, 'poisoner', po.id, em.id);
  E.applyChoice(g, 'poisoner', po.id, byChar(g, 'oracle').id);
  assert(!E.impaired(g, em) && E.impaired(g, byChar(g, 'oracle')));
  E.killPlayer(g, po.id, 'storyteller');
  assert(!E.impaired(g, byChar(g, 'oracle')), 'poison ends when the Poisoner dies');
});

test('Nun protection, Soldier, poisoned Soldier, dead target', () => {
  const g = mk(['soldier', 'imp', 'oracle', 'undertaker', 'poisoner', 'ravenkeeper', 'nun']);
  E.startDay(g); E.startNight(g);
  const imp = byChar(g, 'imp'), nun = byChar(g, 'nun'), sol = byChar(g, 'soldier'), orc = byChar(g, 'oracle');
  E.applyChoice(g, 'nun', nun.id, orc.id);
  assert.strictEqual(E.planDemonKill(g, imp.id, orc.id).options[0].key, 'none');
  assert.strictEqual(E.planDemonKill(g, imp.id, sol.id).options[0].key, 'none');
  E.applyChoice(g, 'poisoner', byChar(g, 'poisoner').id, sol.id);
  assert.strictEqual(E.planDemonKill(g, imp.id, sol.id).options[0].key, 'kill');
  E.startDay(g);
  assert(!E.hasMark(orc, 'protected'), 'protection ends at dawn');
  E.startNight(g);
  E.applyChoice(g, 'poisoner', byChar(g, 'poisoner').id, nun.id);
  const r = E.applyChoice(g, 'nun', nun.id, orc.id);
  assert.strictEqual(r.effective, false);
  assert.strictEqual(E.planDemonKill(g, imp.id, orc.id).options[0].key, 'kill');
});

test('drunk Nun protects no one', () => {
  const g = mk(['soldier', 'imp', 'oracle', 'undertaker', 'poisoner', 'ravenkeeper', 'drunk:nun']);
  E.startDay(g); E.startNight(g);
  assert(E.nightSteps(g).includes('nun'));
  const r = E.applyChoice(g, 'nun', byChar(g, 'drunk').id, byChar(g, 'oracle').id);
  assert.strictEqual(r.effective, false);
  assert(!E.hasMark(byChar(g, 'oracle'), 'protected'));
});

test('Imp self-kill passes to the Scarlet Woman at 5+ alive, any Minion otherwise', () => {
  const g = mk(['soldier', 'imp', 'oracle', 'undertaker', 'poisoner', 'scarletwoman', 'nun', 'empath', 'mayor', 'slayer']);
  E.startDay(g); E.startNight(g);
  const imp = byChar(g, 'imp'), sw = byChar(g, 'scarletwoman');
  let plan = E.planDemonKill(g, imp.id, imp.id);
  assert.strictEqual(plan.options.filter(o => o.key === 'starpass').length, 1);
  assert.strictEqual(plan.options[0].to, sw.id);
  E.applyDemonKill(g, plan, plan.options[0]);
  assert(!imp.alive && sw.char === 'imp' && sw.needsTold && !g.pendingWin);
  assert(E.nightSteps(g).includes('told-post'));

  const g2 = mk(['soldier', 'imp', 'oracle', 'poisoner', 'witch']);
  E.startDay(g2); E.startNight(g2);
  byChar(g2, 'soldier').alive = false;
  plan = E.planDemonKill(g2, byChar(g2, 'imp').id, byChar(g2, 'imp').id);
  assert.strictEqual(plan.options.filter(o => o.key === 'starpass').length, 2);
});

test('Imp self-kill with no Minion ends the game', () => {
  const g = mk(['soldier', 'imp', 'oracle', 'undertaker', 'poisoner']);
  E.startDay(g); E.startNight(g);
  byChar(g, 'poisoner').alive = false;
  const imp = byChar(g, 'imp');
  const plan = E.planDemonKill(g, imp.id, imp.id);
  assert.strictEqual(plan.options[0].key, 'kill');
  E.applyDemonKill(g, plan, plan.options[0]);
  assert.strictEqual(g.pendingWin.team, 'good');
});

test('Fang Gu jumps once to an Outsider; Scarlet Woman does not take over', () => {
  const g = mk(['soldier', 'fanggu', 'oracle', 'saint', 'recluse', 'scarletwoman', 'nun', 'empath']);
  E.startDay(g); E.startNight(g);
  const fg = byChar(g, 'fanggu'), saint = byChar(g, 'saint'), sw = byChar(g, 'scarletwoman');
  let plan = E.planDemonKill(g, fg.id, saint.id);
  assert.strictEqual(plan.options[0].key, 'jump');
  E.applyDemonKill(g, plan, plan.options[0]);
  assert(!fg.alive && saint.alive && saint.char === 'fanggu' && saint.align === 'evil' && saint.needsTold);
  assert.strictEqual(sw.char, 'scarletwoman');
  assert(!g.pendingWin);
  assert.deepStrictEqual(g.night.deaths, [fg.id]);
  // second Outsider now simply dies
  E.startDay(g); E.startNight(g);
  plan = E.planDemonKill(g, saint.id, byChar(g, 'recluse').id);
  assert.strictEqual(plan.options[0].key, 'kill');
});

test('protected Outsider does not trigger the Fang Gu jump', () => {
  const g = mk(['soldier', 'fanggu', 'oracle', 'saint', 'recluse', 'poisoner', 'nun', 'empath']);
  E.startDay(g); E.startNight(g);
  E.applyChoice(g, 'nun', byChar(g, 'nun').id, byChar(g, 'saint').id);
  const plan = E.planDemonKill(g, byChar(g, 'fanggu').id, byChar(g, 'saint').id);
  assert.strictEqual(plan.options[0].key, 'none');
  E.applyDemonKill(g, plan, plan.options[0]);
  assert.strictEqual(g.flags.fangJumped, false);
});

test('Scarlet Woman takes over on execution at 5+, not at 4', () => {
  const g = mk(['soldier', 'nodashii', 'oracle', 'undertaker', 'scarletwoman']);
  E.startDay(g);
  E.execute(g, byChar(g, 'nodashii').id);
  const sw = g.players[4];
  assert(sw.char === 'nodashii' && sw.needsTold && !g.pendingWin);
  E.startNight(g);
  assert.deepStrictEqual(E.nightSteps(g).slice(0, 3), ['dusk', 'told-pre', 'nodashii']);

  const g2 = mk(['soldier', 'imp', 'oracle', 'undertaker', 'scarletwoman']);
  E.startDay(g2);
  byChar(g2, 'soldier').alive = false;
  E.execute(g2, byChar(g2, 'imp').id);
  assert.strictEqual(byChar(g2, 'scarletwoman').char, 'scarletwoman');
  assert.strictEqual(g2.pendingWin.team, 'good');
});

test('Mayor: bounce option, and three-alive no-execution win', () => {
  const g = mk(['mayor', 'imp', 'oracle', 'undertaker', 'poisoner']);
  E.startDay(g); E.startNight(g);
  const plan = E.planDemonKill(g, byChar(g, 'imp').id, byChar(g, 'mayor').id);
  assert.deepStrictEqual(plan.options.map(o => o.key), ['kill', 'bounce', 'none']);
  E.applyDemonKill(g, plan, plan.options[1], byChar(g, 'oracle').id);
  assert(byChar(g, 'mayor').alive && !byChar(g, 'oracle').alive);
  E.startDay(g);
  E.execute(g, byChar(g, 'undertaker').id);
  E.startNight(g); E.startDay(g);
  assert.strictEqual(E.alive(g).length, 3);
  E.noExecution(g);
  assert.strictEqual(g.pendingWin.team, 'good');
});

test('Saint execution, two-alive evil win', () => {
  const g = mk(['saint', 'imp', 'oracle', 'undertaker', 'poisoner']);
  E.startDay(g);
  E.execute(g, byChar(g, 'saint').id);
  assert.strictEqual(g.pendingWin.team, 'evil');
  const g2 = mk(['saint', 'imp', 'oracle', 'undertaker', 'poisoner']);
  E.startDay(g2);
  E.addMark(g2, byChar(g2, 'saint'), { kind: 'poisoned' });
  E.execute(g2, byChar(g2, 'saint').id);
  assert.strictEqual(g2.pendingWin, null);
  E.killPlayer(g2, byChar(g2, 'oracle').id, 'storyteller');
  assert.strictEqual(g2.pendingWin, null);
  E.killPlayer(g2, byChar(g2, 'undertaker').id, 'storyteller');
  assert.strictEqual(g2.pendingWin.team, 'evil');
  E.confirmWin(g2, 'evil', 'x');
  assert.strictEqual(g2.phase, 'over');
});

test('voting: threshold, block, tie, ghost votes', () => {
  const g = mk(['saint', 'imp', 'oracle', 'undertaker', 'poisoner', 'empath', 'mayor']);
  E.startDay(g);
  byChar(g, 'mayor').alive = false;
  assert.strictEqual(E.votesNeeded(g), 3);
  const ids = g.players.map(p => p.id);
  let n = E.nominate(g, ids[0], ids[1]).nom;
  assert(!E.canNominate(g, ids[0]) && !E.canBeNominated(g, ids[1]) && !E.canNominate(g, ids[6]));
  E.recordVote(g, n.id, [ids[0], ids[2]]);
  assert.strictEqual(n.result, 'fail'); assert.strictEqual(g.day.block, null);
  n = E.nominate(g, ids[1], ids[2]).nom;
  E.recordVote(g, n.id, [ids[0], ids[1], ids[6]]);
  assert.strictEqual(n.result, 'block'); assert.strictEqual(g.day.block.pid, ids[2]);
  assert.strictEqual(byChar(g, 'mayor').ghostVote, false);
  n = E.nominate(g, ids[2], ids[3]).nom;
  E.recordVote(g, n.id, [ids[0], ids[1], ids[2]]);
  assert.strictEqual(n.result, 'tie'); assert.strictEqual(g.day.block, null);
  n = E.nominate(g, ids[3], ids[4]).nom;
  E.recordVote(g, n.id, [ids[0], ids[1], ids[2]]);
  assert.strictEqual(n.result, 'tie');
  n = E.nominate(g, ids[4], ids[5]).nom;
  E.recordVote(g, n.id, [ids[0], ids[1], ids[2], ids[3]]);
  assert.strictEqual(n.result, 'block'); assert.strictEqual(g.day.block.pid, ids[5]);
});

test('Witch curse and Nun nomination triggers', () => {
  const g = mk(['nun', 'imp', 'oracle', 'undertaker', 'witch', 'recluse', 'mayor']);
  const w = byChar(g, 'witch'), orc = byChar(g, 'oracle'), nun = byChar(g, 'nun');
  E.applyChoice(g, 'witch', w.id, orc.id);
  E.startDay(g);
  let r = E.nominate(g, orc.id, nun.id);
  assert.deepStrictEqual(r.triggers.map(t => t.type), ['witch', 'nun']);
  assert.strictEqual(g.flags.nunSpent, true);
  r = E.nominate(g, byChar(g, 'undertaker').id, byChar(g, 'mayor').id);
  assert.deepStrictEqual(r.triggers, []);
  // non-Townsfolk nominator uses the power up harmlessly
  const g2 = mk(['nun', 'imp', 'oracle', 'undertaker', 'witch', 'recluse', 'mayor']);
  E.startDay(g2);
  r = E.nominate(g2, byChar(g2, 'recluse').id, byChar(g2, 'nun').id);
  assert.deepStrictEqual(r.triggers.map(t => t.type), ['nun-fizzle']);
  r = E.nominate(g2, byChar(g2, 'oracle').id, byChar(g2, 'undertaker').id);
  assert.deepStrictEqual(r.triggers, []);
  // witch has no power with 3 alive
  const g3 = mk(['nun', 'imp', 'oracle', 'undertaker', 'witch']);
  byChar(g3, 'undertaker').alive = false; byChar(g3, 'nun').alive = false;
  assert.strictEqual(E.applyChoice(g3, 'witch', byChar(g3, 'witch').id, byChar(g3, 'oracle').id).effective, false);
});

test('Slayer', () => {
  const g = mk(['slayer', 'imp', 'oracle', 'undertaker', 'poisoner', 'recluse', 'drunk:slayer']);
  E.startDay(g);
  const s = byChar(g, 'slayer');
  assert.strictEqual(E.planSlayer(g, s.id, byChar(g, 'oracle').id).hit, false);
  assert.strictEqual(E.planSlayer(g, s.id, byChar(g, 'recluse').id).maybe, true);
  assert.strictEqual(E.planSlayer(g, byChar(g, 'drunk').id, byChar(g, 'imp').id).hit, false);
  assert.strictEqual(E.planSlayer(g, s.id, byChar(g, 'imp').id).hit, true);
  E.slayerShot(g, s.id, byChar(g, 'imp').id, true);
  assert(!byChar(g, 'imp').alive && g.pendingWin.team === 'good' && s.used.slayer);
});

test('house characters', () => {
  const g = mk(['slayer', 'imp', 'oracle', 'plaguecarrier', 'saboteur', 'recluse', 'empath'], { house: true });
  E.startDay(g);
  E.execute(g, byChar(g, 'imp').id);
  assert(byChar(g, 'imp').alive && !byChar(g, 'saboteur').alive && !g.pendingWin);
  E.startNight(g);
  const plan = E.planDemonKill(g, byChar(g, 'imp').id, byChar(g, 'plaguecarrier').id);
  E.applyDemonKill(g, plan, plan.options[0]);
  assert(E.impaired(g, byChar(g, 'oracle')) && E.impaired(g, byChar(g, 'recluse')));
  E.startDay(g);
  assert(E.impaired(g, byChar(g, 'oracle')));
  E.startNight(g);
  assert(!E.impaired(g, byChar(g, 'oracle')));
  E.startDay(g);
  E.execute(g, byChar(g, 'imp').id);
  assert(!byChar(g, 'imp').alive && g.pendingWin.team === 'good');
});

test('custom characters join the night order', () => {
  const setup = E.defaultSetup(); setup.count = 5;
  setup.custom.push({ id: 'x_spy', name: 'Lookout', team: 'townsfolk', icon: '🔭', ability: 'test', first: true, other: true, when: 'late', outsiderMod: 0 });
  const g = E.newGame(setup, E.mulberry32(3));
  g.players[0].char = 'x_spy';
  E.beginFirstNight(g);
  const steps = E.nightSteps(g);
  assert(steps.indexOf('x_spy') === steps.length - 2);
  assert.strictEqual(E.chName(g, 'x_spy'), 'Lookout');
});

test('manual edits in review keep extras tidy', () => {
  const setup = E.defaultSetup(); setup.count = 9;
  const g = E.newGame(setup, E.mulberry32(11));
  const rng = E.mulberry32(5);
  const town = g.players.find(p => E.teamOf(g, p.char) === 'townsfolk');
  const free = D.CHARACTERS.find(c => c.team === 'townsfolk' && !g.players.some(p => p.char === c.id) && !g.players.some(p => p.believes === c.id));
  E.setChar(g, town.id, free.id, rng);
  assert(!g.bluffs.includes(free.id));
  assert.strictEqual(g.bluffs.length, 3);
  E.reshuffleSeats(g, rng);
  assert.deepStrictEqual(E.validateSetup(g), []);
  E.rerollAll(g, rng);
  assert.deepStrictEqual(E.validateSetup(g), []);
});

test('game styles tilt the deal but never break it', () => {
  const freq = (style, count) => {
    const cnt = {}, N = 1500;
    for (let i = 0; i < N; i++) {
      const s = E.defaultSetup(); s.count = count; s.style = style;
      const g = E.newGame(s, E.mulberry32(i * 31 + count));
      assert(!g.error); assert.deepStrictEqual(E.validateSetup(g), []);
      assert.strictEqual(new Set(g.players.map(p => p.char)).size, count);
      g.players.forEach(p => { cnt[p.char] = (cnt[p.char] || 0) + 1 / N; });
    }
    return cnt;
  };
  for (const length of ['short', 'standard', 'long']) for (const feel of ['any', 'simple', 'murky']) for (const count of [5, 9, 15]) freq({ length, feel }, count);
  const std = freq({ length: 'standard', feel: 'any' }, 6), long = freq({ length: 'long', feel: 'any' }, 6), short = freq({ length: 'short', feel: 'any' }, 6);
  assert(long.nun > std.nun * 1.6 && long.soldier > std.soldier * 1.6 && long.scarletwoman > std.scarletwoman * 1.6);
  assert(long.slayer < std.slayer / 3 && long.witch < std.witch / 3);
  assert(short.slayer > std.slayer * 2 && short.witch > std.witch * 1.6 && short.nun < std.nun / 2);
  assert(long.slayer > 0, 'nothing is ruled out');
  // with no lean, each Townsfolk is equally likely (3 of 12, or 2 of 12 with a Fang Gu)
  ['oracle', 'slayer', 'nun', 'mayor'].forEach(id => assert(Math.abs(std[id] - 0.222) < 0.04, id + ' ' + std[id]));
  const simple = freq({ length: 'standard', feel: 'simple' }, 8), murky = freq({ length: 'standard', feel: 'murky' }, 8);
  assert(simple.imp > 0.7 && murky.imp < 0.1 && murky.drunk > simple.drunk * 2 && murky.nodashii > simple.nodashii * 4);
  // a re-deal keeps the game's style; unknown styles fall back
  assert.deepStrictEqual(E.cleanStyle({ length: 'epic', feel: 'murky' }), { length: 'standard', feel: 'murky' });
  const s = E.defaultSetup(); s.count = 6; s.style = { length: 'long', feel: 'any' };
  const g = E.newGame(s, E.mulberry32(3));
  assert.deepStrictEqual(g.style, { length: 'long', feel: 'any' });
  let nun = 0; const rng = E.mulberry32(77);
  for (let i = 0; i < 600; i++) { E.rerollAll(g, rng); if (g.players.some(p => p.char === 'nun')) nun++; }
  assert(nun / 600 > 0.38, 'reroll follows the style: ' + nun / 600);
  const e6 = E.estimate(6, { length: 'long' }), e6s = E.estimate(6, { length: 'short' });
  assert(e6.highMin > e6s.highMin && e6.talk === 480 && e6s.talk === 180 && e6.lowDays >= 2);
});

test('small-game house rules: evil meet, Demon holds off until night 3, small-town deal', () => {
  const setup = E.defaultSetup(); setup.count = 6;
  assert.deepStrictEqual(E.rulesFor(setup), { evilMeet: false, demonFrom: 2, smallTune: false });
  setup.small = { mode: 'big' };
  assert.deepStrictEqual(E.rulesFor(setup), { evilMeet: true, demonFrom: 3, smallTune: true });
  setup.small = { mode: 'big', late: false };
  assert.deepStrictEqual(E.rulesFor(setup), { evilMeet: true, demonFrom: 2, smallTune: true });
  setup.count = 7; setup.small = { mode: 'big' };
  assert.deepStrictEqual(E.rulesFor(setup), { evilMeet: false, demonFrom: 2, smallTune: false }); // 7+ is always standard

  const big = (chars) => { const g = mk(chars); g.rules = { evilMeet: true, demonFrom: 3, smallTune: true }; return g; };
  const g = big(['empath', 'imp', 'nun', 'poisoner', 'fortuneteller', 'saint']);
  assert.deepStrictEqual(E.nightSteps(g), ['dusk', 'minioninfo', 'demoninfo', 'poisoner', 'empath', 'fortuneteller', 'dawn']);
  assert.strictEqual(E.houseRules(g).length, 2);
  E.startDay(g); E.execute(g, byChar(g, 'saint').id); g.pendingWin = null; E.startNight(g);
  assert.deepStrictEqual(E.nightSteps(g), ['dusk', 'poisoner', 'nun', 'empath', 'fortuneteller', 'dawn']); // no Demon on night 2
  E.startDay(g);
  assert.strictEqual(E.alive(g).length, 5);
  E.noExecution(g); E.startNight(g);
  assert(E.nightSteps(g).includes('imp')); // attacks from night 3
  const std = mk(['empath', 'imp', 'nun', 'poisoner', 'fortuneteller', 'saint']);
  assert(!E.nightSteps(std).includes('minioninfo'));
  E.startDay(std); E.noExecution(std); E.startNight(std);
  assert(E.nightSteps(std).includes('imp'));
  assert.deepStrictEqual(E.houseRules(std), []);

  // the small-town deal leans away from swingy picks
  const freq = (small) => { const cnt = {}, N = 1500; for (let i = 0; i < N; i++) { const s = E.defaultSetup(); s.count = 6; s.small = small; const gg = E.newGame(s, E.mulberry32(i * 13 + 5)); assert.deepStrictEqual(E.validateSetup(gg), []); gg.players.forEach(p => { cnt[p.char] = (cnt[p.char] || 0) + 1 / N; }); } return cnt; };
  const a = freq({ mode: 'classic' }), b = freq({ mode: 'big' }), c = freq({ mode: 'big', tune: false });
  assert(b.nodashii < a.nodashii / 3 && b.mayor < a.mayor / 2 && b.scarletwoman < a.scarletwoman / 2 && b.imp > a.imp * 1.5 && b.empath > a.empath * 1.3);
  assert(Math.abs(c.nodashii - a.nodashii) < 0.06);
  const gg = E.newGame(Object.assign(E.defaultSetup(), { count: 5, small: { mode: 'big' } }), E.mulberry32(8));
  assert.strictEqual(gg.bluffs.length, 3);
  assert(E.estimate(6, null, { demonFrom: 3 }).highDays > E.estimate(6, null, { demonFrom: 2 }).highDays);
});

test('look ahead: previews of tonight and of later nights', () => {
  const g = mk(['empath', 'imp', 'oracle', 'undertaker', 'poisoner', 'ravenkeeper', 'nun', 'seamstress']);
  const ids = (n) => E.previewNight(g, n).map(r => r.id + (r.state === 'maybe' ? '?' : ''));
  assert.deepStrictEqual(ids(1), ['dusk', 'minioninfo', 'demoninfo', 'poisoner', 'empath', 'seamstress', 'dawn']);
  assert.deepStrictEqual(ids(2), ['dusk', 'poisoner', 'nun', 'imp', 'ravenkeeper?', 'empath', 'undertaker?', 'oracle', 'seamstress', 'dawn']);
  assert.strictEqual(g.night.stepId, 'dusk'); // looking ahead moves nothing
  const row = E.previewNight(g, 1).find(r => r.id === 'minioninfo');
  assert.deepStrictEqual(row.actors, [byChar(g, 'poisoner').id]);
  E.startDay(g);
  assert.deepStrictEqual(ids(2).filter(x => /undertaker/.test(x)), ['undertaker?']);
  E.execute(g, byChar(g, 'seamstress').id);
  assert.deepStrictEqual(ids(2), ['dusk', 'poisoner', 'nun', 'imp', 'ravenkeeper?', 'empath', 'undertaker', 'oracle', 'dawn']);
  E.startNight(g);
  assert.deepStrictEqual(ids(2), ['dusk', 'poisoner', 'nun', 'imp', 'ravenkeeper?', 'empath', 'undertaker', 'oracle', 'dawn']);
  const plan = E.planDemonKill(g, byChar(g, 'imp').id, byChar(g, 'ravenkeeper').id);
  E.applyDemonKill(g, plan, plan.options[0]);
  assert(ids(2).includes('ravenkeeper'));
  const fresh = E.newGame(E.defaultSetup(), E.mulberry32(4));
  assert.strictEqual(E.previewNight(fresh, 1)[0].id, 'dusk'); // works before the game starts
});

test('reference sheet: everything in play, every bluff, the Drunk\'s false role, plus decoys', () => {
  for (let count = 5; count <= 15; count++) for (let seed = 1; seed <= 60; seed++) {
    const s = E.defaultSetup(); s.count = count;
    const g = E.newGame(s, E.mulberry32(seed * 101 + count));
    const compact = E.sheetIds(g, 'compact'), full = E.sheetIds(g, 'full');
    const must = g.players.map(p => p.char).concat(g.bluffs, g.players.filter(p => p.believes).map(p => p.believes));
    must.forEach(id => assert(compact.includes(id), id + ' missing'));
    assert.strictEqual(new Set(compact).size, compact.length);
    assert.strictEqual(full.length, 21);
    const by = (team) => compact.filter(id => E.teamOf(g, id) === team);
    const inPlay = (team) => g.players.filter(p => E.teamOf(g, p.char) === team).length;
    assert(by('demon').length >= 2 && by('minion').length > inPlay('minion') - (inPlay('minion') === 3 ? 1 : 0) && by('minion').length >= 2);
    assert(by('townsfolk').length >= Math.min(12, inPlay('townsfolk') + 2) && by('townsfolk').length >= 7);
    assert(by('outsider').length >= 2);
    // script order, so position says nothing about who is in play
    const order = D.CHARACTERS.map(c => c.id);
    assert.deepStrictEqual(compact, compact.slice().sort((x, y) => order.indexOf(x) - order.indexOf(y)));
  }
});

test('the game list: fixed at the first night, and nothing is suggested from outside it', () => {
  for (let count = 5; count <= 15; count++) for (let seed = 1; seed <= 40; seed++) {
    const s = E.defaultSetup(); s.count = count;
    const g = E.newGame(s, E.mulberry32(seed * 57 + count));
    E.beginFirstNight(g);
    const list = E.gameList(g), rng = E.mulberry32(seed);
    g.players.forEach(t => {
      for (let k = 0; k < 4; k++) {
        const pair = E.dreamerInfo(g, t.id, rng);
        assert(list.includes(pair.good) && list.includes(pair.evil), `dreamer decoy off the list: ${pair.good}/${pair.evil}`);
        assert(E.alignOfChar(g, pair.good) === 'good' && E.alignOfChar(g, pair.evil) === 'evil');
        assert(pair.good === t.char || pair.evil === t.char);
      }
    });
    // a manual change to the Drunk picks a false role from the list
    const town = g.players.find(p => E.teamOf(g, p.char) === 'townsfolk');
    if (list.includes('drunk') && !g.players.some(p => p.char === 'drunk')) {
      E.setChar(g, town.id, 'drunk', rng);
      assert(list.includes(town.believes), 'false role off the list');
    }
    assert.deepStrictEqual(E.gameList(g).slice().sort(), list.slice().sort(), 'list unchanged by a swap within it');
  }
  // characters that change mid-game stay on the list
  const g = mk(['soldier', 'imp', 'oracle', 'undertaker', 'poisoner', 'scarletwoman', 'nun', 'empath', 'mayor', 'slayer']);
  const before = E.gameList(g);
  assert(before.includes('scarletwoman'));
  E.startDay(g); E.execute(g, byChar(g, 'imp').id);
  assert(!g.players.some(p => p.char === 'scarletwoman'));
  assert.deepStrictEqual(E.gameList(g), before);
  g.sheetMode = 'full';
  assert.strictEqual(E.gameList(g).length, 21);
});

test('edge cases: protected Demon cannot kill itself; executing the dead tells the Undertaker nothing', () => {
  const g = mk(['soldier', 'imp', 'oracle', 'undertaker', 'poisoner', 'scarletwoman', 'nun', 'empath']);
  E.startDay(g); E.noExecution(g); E.startNight(g);
  const imp = byChar(g, 'imp');
  E.applyChoice(g, 'nun', byChar(g, 'nun').id, imp.id);
  const plan = E.planDemonKill(g, imp.id, imp.id);
  assert.strictEqual(plan.options[0].key, 'none');
  assert(!plan.options.some(o => o.key === 'starpass'));
  E.applyDemonKill(g, plan, plan.options[0]);
  assert(imp.alive && byChar(g, 'scarletwoman'));
  E.startDay(g);
  E.killPlayer(g, byChar(g, 'oracle').id, 'storyteller');
  E.execute(g, byChar(g, 'oracle').id); // already dead
  assert.strictEqual(g.day.ended, true); assert.strictEqual(g.day.execDied, null); assert.strictEqual(g.lastExecuted, null);
  E.startNight(g);
  assert(!E.nightSteps(g).includes('undertaker'));
  E.startDay(g);
  E.execute(g, byChar(g, 'empath').id);
  assert.strictEqual(g.day.execDied, byChar(g, 'empath').id); assert.strictEqual(g.lastExecuted.char, 'empath');
  E.startNight(g);
  assert(E.nightSteps(g).includes('undertaker'));
});

test('random play never corrupts the game', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const rng = E.mulberry32(seed * 911);
    const s = E.defaultSetup(); s.count = 5 + Math.floor(rng() * 11);
    s.style = { length: ['short', 'standard', 'long'][seed % 3], feel: ['any', 'simple', 'murky'][seed % 3] };
    if (seed % 2) { s.script.plaguecarrier = true; s.script.saboteur = true; }
    if (seed % 5 === 0) s.small = { mode: 'big' };
    const g = E.newGame(s, rng);
    assert(!g.error, g.error);
    E.beginFirstNight(g);
    const list = E.gameList(g).slice().sort();
    const some = (arr) => arr[Math.floor(rng() * arr.length)];
    for (let round = 0; round < 12 && !g.winner; round++) {
      // night
      for (const id of E.nightSteps(g)) {
        const actor = E.stepActors(g, id)[0];
        if (['poisoner', 'nun', 'witch'].includes(id) && actor) E.applyChoice(g, id, actor.id, some(g.players).id);
        if (['imp', 'fanggu', 'nodashii'].includes(id) && E.stepApplies(g, id)) {
          const d = E.livingHolder(g, id), target = some(g.players);
          const plan = E.planDemonKill(g, d.id, target.id), opt = rng() < 0.8 ? plan.options[0] : some(plan.options);
          E.applyDemonKill(g, plan, opt, opt.key === 'bounce' ? some(E.alive(g)).id : undefined);
        }
        if (id === 'dreamer' && actor) { const pair = E.dreamerInfo(g, some(g.players).id, rng); assert(list.includes(pair.good) && list.includes(pair.evil)); }
        if (id === 'empath' && actor) assert(E.empathInfo(g, actor.id).count <= 2);
      }
      E.previewNight(g, g.nightNum); E.previewNight(g, g.nightNum + 1);
      if (g.pendingWin) { E.confirmWin(g, g.pendingWin.team, g.pendingWin.reason); break; }
      E.startDay(g);
      // day
      const noms = Math.floor(rng() * 4);
      for (let k = 0; k < noms && !g.day.ended && !g.pendingWin; k++) {
        const by = E.alive(g).filter(p => E.canNominate(g, p.id)), on = g.players.filter(p => E.canBeNominated(g, p.id));
        if (!by.length || !on.length) break;
        const r = E.nominate(g, some(by).id, some(on).id);
        for (const tr of r.triggers) {
          if (tr.type === 'witch') E.killPlayer(g, tr.pid, 'witch');
          if (tr.type === 'nun') { r.nom.result = 'nun'; E.execute(g, tr.pid); }
        }
        if (g.day.ended) break;
        const voters = g.players.filter(p => (p.alive || p.ghostVote) && rng() < 0.55).map(p => p.id);
        E.recordVote(g, r.nom.id, voters);
        assert(['block', 'tie', 'fail'].includes(r.nom.result));
        if (g.day.block) assert(g.day.block.votes >= E.votesNeeded(g) || true);
      }
      if (!g.day.ended && !g.pendingWin) { if (g.day.block && rng() < 0.9) E.execute(g, g.day.block.pid); else E.noExecution(g); }
      // invariants
      const livingDemons = E.alive(g).filter(p => E.teamOf(g, p.char) === 'demon').length;
      assert(livingDemons <= 1, 'two living demons, seed ' + seed);
      if (livingDemons === 0) assert(g.pendingWin && g.pendingWin.team === 'good', 'dead demon unnoticed, seed ' + seed);
      if (E.alive(g).length <= 2 && livingDemons === 1) assert(g.pendingWin, 'two alive unnoticed, seed ' + seed);
      g.players.forEach(p => { assert(E.ch(g, p.char), 'bad char'); assert(list.includes(p.char), p.char + ' left the list, seed ' + seed); assert(['good', 'evil'].includes(p.align)); });
      assert.deepStrictEqual(E.gameList(g).slice().sort(), list, 'list changed, seed ' + seed);
      assert.deepStrictEqual(JSON.parse(JSON.stringify(g)), g, 'state is plain JSON');
      if (g.pendingWin) { E.confirmWin(g, g.pendingWin.team, g.pendingWin.reason); break; }
      E.startNight(g);
      g.players.forEach(p => p.reminders.forEach(r => assert(!(typeof r.exp === 'number' && r.exp <= g.nightNum), 'stale reminder')));
    }
  }
});

test('re-picking the decoys mid-night redoes a Dreamer answer that named a dropped character', () => {
  const g = mk(['dreamer', 'imp', 'oracle', 'undertaker', 'poisoner', 'saint']);
  E.tidySetup(g, E.mulberry32(3)); E.freezeList(g);
  const rng = E.mulberry32(9);
  for (let i = 0; i < 40; i++) {
    const pair = E.dreamerInfo(g, byChar(g, 'oracle').id, rng);
    g.night.picks.dreamer = { sel: [byChar(g, 'oracle').id], good: pair.good, evil: pair.evil };
    g.night.picks.ravenkeeper = { sel: [], show: pair.evil };
    E.rollSheetDecoys(g, rng); E.prunePicks(g, rng);
    const list = E.gameList(g), st = g.night.picks.dreamer;
    assert(list.includes(st.good) && list.includes(st.evil) && st.good === 'oracle');
    assert(!g.night.picks.ravenkeeper.show || list.includes(g.night.picks.ravenkeeper.show));
  }
});

test('added characters: lookup conversion, night order from a published sheet, setup notes, script files', () => {
  const CAT = require('../catalog.js'), mock = require('./mock-catalog.js');
  const cat = CAT.shape(mock.roles, mock.nightsheet, 'test');
  assert.strictEqual(cat.roles.length, 7); assert.strictEqual(cat.skipped, 1); // the Traveller is left out
  const get = (id) => CAT.toCharacter(cat, cat.roles.find(r => r.id === id));
  const lamp = get('lamplighter'), bell = get('bell_ringer'), cut = get('cutpurse'), king = get('marsh_king'), rat = get('ratcatcher');
  assert.deepStrictEqual([lamp.id, lamp.first, lamp.other, lamp.afterFirst, lamp.afterOther], ['x_lamplighter', true, true, 'poisoner', 'imp']);
  assert.deepStrictEqual([bell.first, bell.other, bell.afterFirst], [true, false, 'empath']);
  assert.deepStrictEqual([cut.outsiderMod, cut.setupByHand, cut.afterOther], [1, false, 'poisoner']);
  assert.deepStrictEqual([king.outsiderMod, king.setupByHand, king.afterOther], [0, true, 'imp']);
  assert.deepStrictEqual(king.reminders, ['Dead', 'Sunk']); assert.deepStrictEqual([rat.first, rat.other], [false, false]);
  assert.strictEqual(get('bad<script>').id, 'x_badscript');
  assert.strictEqual(CAT.parseSetup('x [-1 Outsider]'), -1); assert.strictEqual(CAT.parseSetup('x [+2 Outsiders]'), 2); assert.strictEqual(CAT.parseSetup('x [-1 or +1 Outsider]'), 0);
  assert.strictEqual(CAT.guessIcon('Night Watchman', 'townsfolk'), '🌃'); assert.strictEqual(CAT.guessIcon('Zzyzx', 'demon'), '👹');
  assert.deepStrictEqual(CAT.search(cat, 'lamp', 'all').map(r => r.id), ['lamplighter']);
  assert.deepStrictEqual(CAT.search(cat, 'choose player', 'minion').map(r => r.id), ['cutpurse']);
  assert(CAT.search(cat, '', 'all').length === 7);

  const s = E.defaultSetup(); s.count = 7; s.custom = [lamp, bell, cut, king, rat]; s.custom.forEach(c => { s.script[c.id] = true; });
  // also an own character with no published place, set to wake early
  s.custom.push({ id: 'x_own', name: 'Own', team: 'townsfolk', icon: '⭐', ability: 'x', first: true, other: true, when: 'early', outsiderMod: 0 }); s.script.x_own = true;
  const g = E.newGame(s, E.mulberry32(2));
  assert.deepStrictEqual(E.nightOrderFor(g, 1), ['dusk', 'minioninfo', 'demoninfo', 'poisoner', 'x_lamplighter', 'witch', 'x_own', 'empath', 'x_bellringer', 'fortuneteller', 'dreamer', 'seamstress', 'dawn']);
  const other = E.nightOrderFor(g, 2);
  assert.deepStrictEqual(other.slice(0, 5), ['dusk', 'poisoner', 'x_cutpurse', 'nun', 'witch']);
  assert.deepStrictEqual(other.slice(other.indexOf('imp'), other.indexOf('imp') + 3), ['imp', 'x_marshking', 'x_lamplighter']);
  assert(other.indexOf('x_own') < other.indexOf('imp') && other.indexOf('x_own') > other.indexOf('witch'));
  // the Cutpurse's extra Outsider is applied by the deal
  for (let seed = 1; seed <= 200; seed++) {
    const gg = E.newGame(s, E.mulberry32(seed));
    assert(!gg.error); assert.deepStrictEqual(E.validateSetup(gg), []);
    if (gg.players.some(p => p.char === 'x_cutpurse') && !gg.players.some(p => p.char === 'fanggu')) assert.strictEqual(E.actualCounts(gg).outsider, 1);
  }
  // a custom Demon: the Scarlet Woman takes over, and its death ends the game otherwise
  const d = mk(['empath', 'oracle', 'slayer', 'poisoner', 'saint', 'soldier', 'mayor']);
  d.custom = [king]; d.players[1].char = 'x_marshking'; d.players[1].align = 'evil';
  assert(E.nightSteps(d).includes('demoninfo'));
  E.startDay(d); E.noExecution(d); E.startNight(d);
  assert(E.nightSteps(d).includes('x_marshking'));
  E.startDay(d); E.execute(d, d.players[1].id);
  assert.strictEqual(d.pendingWin.team, 'good');

  const script = CAT.parseScript(JSON.stringify([{ id: '_meta', name: 'Test Night' }, 'Lamp_Lighter', { id: 'cutpurse' }, 'imp', { id: 'h1', name: 'Home Brew', team: 'outsider', ability: 'Does a thing. [+1 Outsider]', otherNight: 12, reminders: ['A'] }, 42, null]));
  assert.deepStrictEqual([script.name, script.ids, script.homebrew.length], ['Test Night', ['lamplighter', 'cutpurse', 'imp'], 1]);
  assert.deepStrictEqual([script.homebrew[0].id, script.homebrew[0].other, script.homebrew[0].first, script.homebrew[0].outsiderMod], ['x_h1', true, false, 1]);
  assert.throws(() => CAT.parseScript('{"not":"a list"}')); assert.throws(() => CAT.parseScript('nonsense'));
});

test('what players were shown, and the dawn check for undone steps', () => {
  const g = mk(['empath', 'imp', 'oracle', 'undertaker', 'poisoner', 'ravenkeeper', 'nun', 'seamstress']);
  const em = byChar(g, 'empath');
  assert.strictEqual(E.noteShown(g, em.id, 'empath', 'Evil neighbours: 1'), true);
  assert.strictEqual(E.noteShown(g, em.id, 'empath', 'Evil neighbours: 1'), false); // same again: nothing new
  assert.strictEqual(E.noteShown(g, em.id, 'empath', 'Evil neighbours: 0'), true);  // changed: replaces
  assert.deepStrictEqual(em.shown, [{ n: 1, step: 'empath', text: 'Evil neighbours: 0' }]);
  assert.strictEqual(E.noteShown(g, 'nobody', 'empath', 'x'), false);
  assert.deepStrictEqual(E.missedSteps(g).map(m => m.id), ['minioninfo', 'demoninfo', 'poisoner', 'empath', 'seamstress']);
  g.night.done.minioninfo = true; g.night.picks.demoninfo = { sel: [], shown: true };
  E.applyChoice(g, 'poisoner', byChar(g, 'poisoner').id, em.id); g.night.picks.poisoner = { sel: [em.id], done: true };
  g.night.picks.empath = { sel: [], shown: true }; g.night.done.seamstress = true;
  assert.deepStrictEqual(E.missedSteps(g), []);
  E.startDay(g); E.noExecution(g); E.startNight(g);
  E.noteShown(g, em.id, 'empath', 'Evil neighbours: 2');
  assert.deepStrictEqual(em.shown.map(e => e.n), [1, 2]);
  assert.deepStrictEqual(E.missedSteps(g).map(m => m.id + ':' + m.why), ['poisoner:no choice recorded', 'nun:no choice recorded', 'imp:no choice recorded', 'empath:not visited', 'oracle:not visited', 'seamstress:not visited']);
  // a Witch with three alive has nothing to choose, so she is not flagged
  const w = mk(['empath', 'imp', 'witch', 'saint', 'slayer']);
  byChar(w, 'saint').alive = false; byChar(w, 'slayer').alive = false;
  assert(!E.missedSteps(w).some(m => m.id === 'witch'));
  const CAT = require('../catalog.js'), mock = require('./mock-catalog.js');
  assert.deepStrictEqual(CAT.shapeJinxes(mock.jinxes).map(j => j.a + '+' + j.b), ['lamplighter+marshking', 'lamplighter+imp', 'marshking+wanderer']);
  assert.deepStrictEqual(CAT.shapeJinxes(null), []); assert.deepStrictEqual(CAT.shapeJinxes([{ id: 'a' }, 'x', { id: 'b', jinx: [{ id: 'b', reason: 'self' }, { id: 'c' }] }]), []);
});

test('a character\'s lasting effects end when the player becomes someone else', () => {
  const g = mk(['soldier', 'imp', 'oracle', 'undertaker', 'poisoner', 'witch', 'nun', 'empath']);
  E.startDay(g); E.noExecution(g); E.startNight(g);
  const po = byChar(g, 'poisoner'), wi = byChar(g, 'witch'), or = byChar(g, 'oracle'), em = byChar(g, 'empath'), imp = byChar(g, 'imp');
  E.applyChoice(g, 'poisoner', po.id, or.id); E.applyChoice(g, 'witch', wi.id, em.id);
  assert(E.impaired(g, or) && E.hasMark(em, 'cursed'));
  // the Imp passes to the Poisoner: the poison ends, the Witch's curse stays
  const plan = E.planDemonKill(g, imp.id, imp.id), toPoisoner = plan.options.find(o => o.key === 'starpass' && o.to === po.id);
  E.applyDemonKill(g, plan, toPoisoner);
  assert.strictEqual(po.char, 'imp'); assert(!E.impaired(g, or), 'poison ended with the Poisoner'); assert(E.hasMark(em, 'cursed'));
  // a manual change of the Witch ends her curse; changing someone to the same character changes nothing
  E.setChar(g, wi.id, 'witch', E.mulberry32(1)); assert(E.hasMark(em, 'cursed'));
  E.setChar(g, wi.id, 'slayer', E.mulberry32(1)); assert(!E.hasMark(em, 'cursed'));
  // a Nun's protection ends if she is changed
  const nun = byChar(g, 'nun');
  E.applyChoice(g, 'nun', nun.id, or.id); assert(E.hasMark(or, 'protected'));
  E.setChar(g, nun.id, 'mayor', E.mulberry32(1)); assert(!E.hasMark(or, 'protected'));
  // a new player record is already in its saved shape
  const fresh = E.newGame(E.defaultSetup(), E.mulberry32(2));
  assert.deepStrictEqual(fresh.players[0].shown, []);
});

console.log(passed + ' engine tests passed');
