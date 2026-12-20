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

console.log(passed + ' engine tests passed');
