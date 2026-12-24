/* Game engine: pure functions over a plain-JSON game object. No DOM in here. */
(function (root) {
  'use strict';
  var D = root.CT_DATA || require('./data.js');
  var BY_ID = {};
  D.CHARACTERS.forEach(function (c) { BY_ID[c.id] = c; });

  var TEMP_KINDS = ['poisoned', 'protected', 'cursed'];

  // ---------- small utilities ----------
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function pick(arr, rng) { return arr[Math.floor(rng() * arr.length)]; }
  /* Draw k items without replacement, each with a chance in proportion to its weight. */
  function weightedSample(arr, k, weightOf, rng) {
    var keyed = arr.map(function (x) {
      var w = Math.max(1e-6, weightOf(x));
      return { x: x, key: Math.pow(Math.max(rng(), 1e-12), 1 / w) };
    });
    keyed.sort(function (a, b) { return b.key - a.key; });
    return keyed.slice(0, k).map(function (o) { return o.x; });
  }
  var uidCounter = 0;
  function uid(prefix) { uidCounter++; return (prefix || 'id') + Date.now().toString(36) + uidCounter.toString(36) + Math.floor(Math.random() * 1296).toString(36); }

  // ---------- characters ----------
  function ch(game, id) {
    if (BY_ID[id]) return BY_ID[id];
    var list = game && game.custom ? game.custom : [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function chName(game, id) { var c = ch(game, id); return c ? c.name : 'Unknown'; }
  function teamOf(game, id) { var c = ch(game, id); return c ? c.team : null; }
  function alignOfChar(game, id) { var t = teamOf(game, id); return t ? D.TEAMS[t].align : 'good'; }
  function scriptByTeam(game, ids) {
    var out = { townsfolk: [], outsider: [], minion: [], demon: [] };
    ids.forEach(function (id) { var c = ch(game, id); if (c) out[c.team].push(id); });
    return out;
  }

  // ---------- setup ----------
  function defaultSetup() {
    var script = {};
    D.CHARACTERS.forEach(function (c) { script[c.id] = !c.house; });
    return { count: 8, names: D.DEFAULT_NAMES.slice(), script: script, custom: [], style: { length: 'standard', feel: 'any' },
      small: { mode: 'classic', meet: true, late: true, tune: true }, jinxes: [] };
  }

  // ---------- game-style presets ----------
  function cleanStyle(style) {
    style = style || {};
    return { length: D.STYLES.length[style.length] ? style.length : 'standard', feel: D.STYLES.feel[style.feel] ? style.feel : 'any' };
  }
  /* How much more (above 1) or less (below 1) likely a character is to be dealt under a style. */
  function styleWeight(game, id, style, smallTune) {
    var st = cleanStyle(style), c = ch(game, id);
    if (!c) return 1;
    var pace = D.STYLES.length[st.length].pace, murk = D.STYLES.feel[st.feel].murk;
    return Math.pow(2, (c.pace || 0) * pace + (c.murk || 0) * murk + (smallTune ? (c.small || 0) : 0));
  }

  // ---------- house rules for games of 5 or 6 ----------
  function cleanSmall(small) {
    small = small || {};
    return { mode: small.mode === 'big' ? 'big' : 'classic', meet: small.meet !== false, late: small.late !== false, tune: small.tune !== false };
  }
  /* The rules a game is played under. Games of 7 or more always use the standard ones. */
  function rulesFor(setup) {
    var sm = cleanSmall(setup.small), on = setup.count < 7 && sm.mode === 'big';
    return { evilMeet: on && sm.meet, demonFrom: on && sm.late ? 3 : 2, smallTune: on && sm.tune };
  }
  function evilMeets(game) { return game.count >= 7 || !!(game.rules && game.rules.evilMeet); }
  function demonFrom(game) { return (game.rules && game.rules.demonFrom) || 2; }
  function houseRules(game) {
    var r = game.rules || {}, out = [];
    if (game.count >= 7) return out;
    if (r.evilMeet) out.push('The evil team learn who each other are on night one, and the Demon is shown three characters that are not in play.');
    if (r.demonFrom > 2) out.push('The Demon does not attack until night ' + r.demonFrom + '.');
    return out;
  }
  /* A rough guide to how long a game runs: days until the town is down to two, and minutes at the table. */
  function estimate(count, style, rules) {
    var L = D.STYLES.length[cleanStyle(style).length];
    var maxDays = (count - 2) / L.deaths + (rules && rules.demonFrom > 2 ? rules.demonFrom - 2 : 0);
    var lowDays = Math.max(2, Math.floor(maxDays * 0.65)), highDays = Math.max(lowDays, Math.ceil(maxDays));
    var cycle = L.talk / 60 + (2 + 0.5 * count) + (2 + 0.3 * count);
    var round5 = function (m) { return Math.round(m / 5) * 5; };
    return { lowDays: lowDays, highDays: highDays, lowMin: round5(lowDays * cycle + 5), highMin: round5(highDays * cycle + 5), talk: L.talk };
  }
  function scriptIds(setup) {
    var ids = [];
    D.CHARACTERS.forEach(function (c) { if (setup.script[c.id]) ids.push(c.id); });
    (setup.custom || []).forEach(function (c) { if (setup.script[c.id] !== false) ids.push(c.id); });
    return ids;
  }

  /* Draw the characters for a game. Returns {chars, believes} or {error}. */
  function rollBag(opts) {
    var count = opts.count, rng = opts.rng, g = { custom: opts.custom || [] };
    var base = D.DIST[count];
    if (!base) return { error: 'Player count must be between ' + D.MIN_PLAYERS + ' and ' + D.MAX_PLAYERS + '.' };
    var by = scriptByTeam(g, opts.script);
    if (!by.demon.length) return { error: 'The script needs at least one Demon.' };
    if (by.minion.length < base[2]) {
      return { error: 'A ' + count + '-player game needs ' + base[2] + ' Minion' + (base[2] > 1 ? 's' : '') + ', but the script has ' + by.minion.length + '.' };
    }
    var w = function (id) { return styleWeight(g, id, opts.style, opts.smallTune); };
    for (var attempt = 0; attempt < 400; attempt++) {
      var demon = weightedSample(by.demon, 1, w, rng)[0];
      var minions = weightedSample(by.minion, base[2], w, rng);
      var mod = 0;
      [demon].concat(minions).forEach(function (id) { mod += (ch(g, id).outsiderMod || 0); });
      var o = base[1] + mod, t = base[0] - mod;
      if (t < 0 || o < 0 || o > by.outsider.length) continue;
      var outsiders = weightedSample(by.outsider, o, w, rng);
      var hasDrunk = outsiders.indexOf('drunk') >= 0;
      if (by.townsfolk.length < t + (hasDrunk ? 1 : 0)) continue;
      var towns = weightedSample(by.townsfolk, t, w, rng);
      var spare = by.townsfolk.filter(function (id) { return towns.indexOf(id) < 0; });
      return {
        chars: towns.concat(outsiders, minions, [demon]),
        believes: hasDrunk ? pick(spare, rng) : null
      };
    }
    return { error: 'This script cannot fill a ' + count + '-player game. It needs about ' + base[0] + ' Townsfolk and ' +
      base[1] + ' Outsider' + (base[1] === 1 ? '' : 's') + ' (more Outsiders if the Fang Gu is drawn); the script has ' +
      by.townsfolk.length + ' Townsfolk and ' + by.outsider.length + ' Outsider' + (by.outsider.length === 1 ? '' : 's') + '.' };
  }

  function makePlayer(i, name) {
    return { id: 'p' + (i + 1), name: name, char: null, believes: null, align: 'good', alive: true, ghostVote: true,
      reminders: [], notes: '', used: {}, died: null, needsTold: false, shown: [] };
  }

  function newGame(setup, rng) {
    var ids = scriptIds(setup);
    var rules = rulesFor(setup);
    var bag = rollBag({ count: setup.count, script: ids, custom: setup.custom, style: setup.style, smallTune: rules.smallTune, rng: rng });
    if (bag.error) return { error: bag.error };
    var game = {
      id: uid('g'), createdAt: Date.now(), count: setup.count, scriptIds: ids, style: cleanStyle(setup.style), rules: rules,
      jinxes: (setup.jinxes || []).filter(function (j) { return ids.indexOf(j.a) >= 0 && ids.indexOf(j.b) >= 0; }),
      custom: JSON.parse(JSON.stringify(setup.custom || [])),
      players: [], bluffs: [], phase: 'review', nightNum: 0, dayNum: 0, night: null, day: null,
      lastExecuted: null, lastNightDeaths: [], flags: { fangJumped: false, nunSpent: false, sabUsed: false },
      pendingWin: null, winner: null, winReason: '', log: [], revealIdx: 0, revealed: false
    };
    for (var i = 0; i < setup.count; i++) {
      var nm = String(setup.names[i] || '').trim() || ('Player ' + (i + 1));
      game.players.push(makePlayer(i, nm));
    }
    dealBag(game, bag, rng);
    return game;
  }

  function dealBag(game, bag, rng) {
    var chars = shuffle(bag.chars, rng);
    game.players.forEach(function (p, i) {
      p.char = chars[i]; p.believes = null; p.align = alignOfChar(game, p.char);
      p.reminders = p.reminders.filter(function (r) { return r.kind === 'custom'; });
      if (p.char === 'drunk') p.believes = bag.believes;
    });
    game.bluffs = [];
    tidySetup(game, rng);
  }

  function rerollAll(game, rng) {
    var bag = rollBag({ count: game.count, script: game.scriptIds, custom: game.custom, style: game.style, smallTune: !!(game.rules && game.rules.smallTune), rng: rng });
    if (bag.error) return bag;
    dealBag(game, bag, rng);
    return {};
  }
  function reshuffleSeats(game, rng) {
    var drunk = game.players.filter(function (p) { return p.char === 'drunk'; })[0];
    dealBag(game, { chars: game.players.map(function (p) { return p.char; }), believes: drunk ? drunk.believes : null }, rng);
  }

  function inPlay(game) { return game.players.map(function (p) { return p.char; }); }

  /* Keep the setup extras consistent after a deal or a manual change. */
  function tidySetup(game, rng) {
    var by = scriptByTeam(game, game.scriptIds);
    var playing = inPlay(game);
    var notInPlay = function (id) { return playing.indexOf(id) < 0; };
    // Drunk's false character
    game.players.forEach(function (p) {
      if (p.char !== 'drunk') { p.believes = null; return; }
      if (!p.believes || !notInPlay(p.believes) || teamOf(game, p.believes) !== 'townsfolk') {
        var free = by.townsfolk.filter(notInPlay);
        p.believes = free.length ? pick(free, rng) : (by.townsfolk.length ? pick(by.townsfolk, rng) : null);
      }
    });
    var drunkBelief = game.players.filter(function (p) { return p.char === 'drunk'; }).map(function (p) { return p.believes; });
    // Fortune Teller red herring
    var ft = game.players.filter(function (p) { return p.char === 'fortuneteller'; })[0];
    var herrings = game.players.filter(function (p) { return hasMark(p, 'redherring'); });
    if (!ft) {
      herrings.forEach(function (p) { removeMarks(p, 'redherring'); });
    } else {
      herrings.forEach(function (p) { if (p.align !== 'good') removeMarks(p, 'redherring'); });
      if (!game.players.some(function (p) { return hasMark(p, 'redherring'); })) {
        var goods = game.players.filter(function (p) { return p.align === 'good' && p.id !== ft.id; });
        if (goods.length) addMark(game, pick(goods, rng), { kind: 'redherring', src: 'fortuneteller', text: 'Red herring' });
      }
    }
    // Demon bluffs: three good characters that are not in play
    game.bluffs = game.bluffs.filter(function (id) { return notInPlay(id) && drunkBelief.indexOf(id) < 0; });
    var pool = shuffle(by.townsfolk.filter(notInPlay), rng).concat(shuffle(by.outsider.filter(notInPlay), rng))
      .filter(function (id) { return id !== 'drunk' && drunkBelief.indexOf(id) < 0; });
    pool.forEach(function (id) { if (game.bluffs.length < 3 && game.bluffs.indexOf(id) < 0) game.bluffs.push(id); });
    rollSheetDecoys(game, rng);
  }

  // ---------- the public reference sheet ----------
  function sheetMust(game) {
    var must = inPlay(game).slice();
    game.bluffs.forEach(function (id) { must.push(id); });
    game.players.forEach(function (p) { if (p.char === 'drunk' && p.believes) must.push(p.believes); });
    return must.filter(function (id, i) { return id && must.indexOf(id) === i; });
  }
  /* Pick characters that are not in play to sit beside the real ones, so the sheet gives nothing away. */
  function rollSheetDecoys(game, rng) {
    var by = scriptByTeam(game, game.scriptIds), must = sheetMust(game), out = [];
    var floor = { townsfolk: 7, outsider: 2, minion: 2, demon: 2 }, extra = { townsfolk: 2, outsider: 1, minion: 1, demon: 1 };
    Object.keys(by).forEach(function (team) {
      var have = must.filter(function (id) { return teamOf(game, id) === team; }).length;
      var target = Math.min(by[team].length, Math.max(have + extra[team], floor[team]));
      var pool = shuffle(by[team].filter(function (id) { return must.indexOf(id) < 0; }), rng);
      while (have < target && pool.length) { out.push(pool.pop()); have++; }
    });
    game.sheetDecoys = out;
  }
  /* Character ids for the sheet, in script order. 'full' is the whole script; 'compact' is those in play plus decoys. */
  function sheetIds(game, mode) {
    var want = mode === 'full' ? game.scriptIds.concat(sheetMust(game))
      : (game.sheetCore || []).concat(sheetMust(game), game.sheetDecoys || []);
    var order = D.CHARACTERS.map(function (c) { return c.id; }).concat((game.custom || []).map(function (c) { return c.id; }));
    return order.filter(function (id) { return want.indexOf(id) >= 0; });
  }

  /* The characters this game is played with: what the table has been shown, and the only ones the app
     should ever suggest, show or talk about during the game. Fixed once the first night begins. */
  function gameList(game) { return sheetIds(game, game.sheetMode === 'full' ? 'full' : 'compact'); }
  function freezeList(game) { game.sheetCore = sheetMust(game); }

  /* After the list changes mid-night, drop or redo any answer in progress that names a character no longer on it. */
  function prunePicks(game, rng) {
    if (!game.night) return;
    var list = gameList(game);
    Object.keys(game.night.picks).forEach(function (k) {
      var st = game.night.picks[k];
      if (st.show && list.indexOf(st.show) < 0) delete st.show;
      if ((st.good && list.indexOf(st.good) < 0) || (st.evil && list.indexOf(st.evil) < 0)) {
        var target = st.sel && st.sel[0] ? P(game, st.sel[0]) : null;
        if (target) { var pair = dreamerInfo(game, target.id, rng); st.good = pair.good; st.evil = pair.evil; }
        else { delete st.good; delete st.evil; }
      }
    });
  }

  function setChar(game, pid, charId, rng) {
    var p = P(game, pid);
    if (p.char !== charId) endEffectsOf(game, p);
    p.char = charId; p.align = alignOfChar(game, charId);
    if (charId !== 'drunk') p.believes = null;
    if (game.phase === 'review') tidySetup(game, rng);
    else if (charId === 'drunk' && !p.believes) {
      var playing = inPlay(game);
      var free = scriptByTeam(game, gameList(game)).townsfolk.filter(function (id) { return playing.indexOf(id) < 0; });
      p.believes = free.length ? pick(free, rng) : null;
    }
      // Once a game is running, anything that has been in play stays on its list, even if the decoys are re-picked.
    if (game.sheetCore) [p.char, p.believes].forEach(function (id) { if (id && game.sheetCore.indexOf(id) < 0) game.sheetCore.push(id); });
  }

  function expectedCounts(game) {
    var base = D.DIST[game.count], mod = 0;
    game.players.forEach(function (p) { var c = ch(game, p.char); if (c && c.outsiderMod) mod += c.outsiderMod; });
    return { townsfolk: base[0] - mod, outsider: base[1] + mod, minion: base[2], demon: base[3] };
  }
  function actualCounts(game) {
    var out = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
    game.players.forEach(function (p) { var t = teamOf(game, p.char); if (t) out[t]++; });
    return out;
  }
  function validateSetup(game) {
    var warn = [], exp = expectedCounts(game), act = actualCounts(game);
    ['townsfolk', 'outsider', 'minion', 'demon'].forEach(function (t) {
      if (exp[t] !== act[t]) warn.push('Expected ' + exp[t] + ' ' + (exp[t] === 1 ? D.TEAMS[t].name : D.TEAMS[t].plural) + ', but ' + act[t] + ' ' + (act[t] === 1 ? 'is' : 'are') + ' in play.');
    });
    var seen = {};
    game.players.forEach(function (p) {
      if (seen[p.char]) warn.push(chName(game, p.char) + ' is in play more than once.');
      seen[p.char] = true;
    });
    if (evilMeets(game) && game.bluffs.length < 3) warn.push('Only ' + game.bluffs.length + ' Demon bluff' + (game.bluffs.length === 1 ? ' is' : 's are') + ' available: the script has too few good characters out of play.');
    game.players.forEach(function (p) { if (p.char === 'drunk' && !p.believes) warn.push('The Drunk has no Townsfolk character to believe in.'); });
    return warn;
  }

  // ---------- players, markers, derived state ----------
  function P(game, pid) { for (var i = 0; i < game.players.length; i++) if (game.players[i].id === pid) return game.players[i]; return null; }
  function seatOf(game, pid) { for (var i = 0; i < game.players.length; i++) if (game.players[i].id === pid) return i; return -1; }
  function alive(game) { return game.players.filter(function (p) { return p.alive; }); }
  function actsAs(p) { return p.char === 'drunk' && p.believes ? p.believes : p.char; }
  function holders(game, charId) { return game.players.filter(function (p) { return actsAs(p) === charId; }); }
  function livingHolder(game, charId) { return holders(game, charId).filter(function (p) { return p.alive; })[0] || null; }

  function hasMark(p, kind) { return p.reminders.some(function (r) { return r.kind === kind; }); }
  function removeMarks(p, kind, by) {
    p.reminders = p.reminders.filter(function (r) { return !(r.kind === kind && (by === undefined || r.by === by)); });
  }
  function addMark(game, p, m) {
    var r = { id: uid('r'), kind: m.kind, src: m.src || 'st', by: m.by || null, text: m.text || m.kind, exp: m.exp === undefined ? null : m.exp };
    p.reminders.push(r);
    return r;
  }
  function clearMarksBy(game, byPid, kind) {
    game.players.forEach(function (p) { removeMarks(p, kind, byPid); });
  }
  /* A player who stops being a character takes that character's lasting effects with them:
     a Poisoner's poison, a Witch's curse or a Nun's protection ends the moment they become someone else. */
  function endEffectsOf(game, p) {
    TEMP_KINDS.forEach(function (k) { clearMarksBy(game, p.id, k); });
  }
  function markerImpaired(p) { return hasMark(p, 'poisoned') || hasMark(p, 'drunk'); }

  /* The No Dashii poisons the nearest Townsfolk on each side (dead or alive), while it is alive and healthy. */
  function noDashiiTargets(game) {
    var out = [], n = game.players.length;
    game.players.forEach(function (p, i) {
      if (p.char !== 'nodashii' || !p.alive || markerImpaired(p)) return;
      [1, -1].forEach(function (dir) {
        for (var k = 1; k < n; k++) {
          var q = game.players[((i + dir * k) % n + n) % n];
          if (teamOf(game, q.char) === 'townsfolk') { if (out.indexOf(q.id) < 0) out.push(q.id); break; }
        }
      });
    });
    return out;
  }
  function impairReasons(game, p) {
    var why = [];
    if (p.char === 'drunk') why.push('is the Drunk');
    if (hasMark(p, 'drunk')) why.push('is drunk');
    if (hasMark(p, 'poisoned')) why.push('is poisoned');
    if (noDashiiTargets(game).indexOf(p.id) >= 0) why.push('is poisoned by the No Dashii');
    return why;
  }
  function impaired(game, p) { return impairReasons(game, p).length > 0; }

  function aliveNeighbors(game, pid) {
    var i = seatOf(game, pid), n = game.players.length, out = [];
    [1, -1].forEach(function (dir) {
      for (var k = 1; k < n; k++) {
        var q = game.players[((i + dir * k) % n + n) % n];
        if (q.alive) { if (out.indexOf(q) < 0) out.push(q); break; }
      }
    });
    return out;
  }

  // ---------- information helpers ----------
  function empathInfo(game, pid) {
    var ns = aliveNeighbors(game, pid), notes = [];
    var count = ns.filter(function (q) { return q.align === 'evil'; }).length;
    ns.forEach(function (q) { if (q.char === 'recluse') notes.push(q.name + ' is the Recluse and may register as evil.'); });
    return { count: count, neighbors: ns.map(function (q) { return q.id; }), notes: notes };
  }
  function oracleInfo(game) {
    var dead = game.players.filter(function (p) { return !p.alive; }), notes = [];
    dead.forEach(function (q) { if (q.char === 'recluse') notes.push(q.name + ' is the Recluse and may register as evil.'); });
    return { count: dead.filter(function (p) { return p.align === 'evil'; }).length, dead: dead.length, notes: notes };
  }
  function fortuneInfo(game, ids) {
    var yes = false, reasons = [], notes = [];
    ids.forEach(function (id) {
      var q = P(game, id);
      if (teamOf(game, q.char) === 'demon') { yes = true; reasons.push(q.name + ' is the ' + chName(game, q.char) + '.'); }
      else if (hasMark(q, 'redherring')) { yes = true; reasons.push(q.name + ' is the red herring.'); }
      else if (q.char === 'recluse') notes.push(q.name + ' is the Recluse and may register as a Demon.');
    });
    return { yes: yes, reasons: reasons, notes: notes };
  }
  function seamstressInfo(game, ids) {
    var a = P(game, ids[0]), b = P(game, ids[1]), notes = [];
    [a, b].forEach(function (q) { if (q.char === 'recluse') notes.push(q.name + ' is the Recluse and may register as evil.'); });
    return { same: a.align === b.align, notes: notes };
  }
  function dreamerInfo(game, targetId, rng) {
    var t = P(game, targetId), by = scriptByTeam(game, gameList(game));
    var goods = by.townsfolk.concat(by.outsider), evils = by.minion.concat(by.demon);
    var isGood = alignOfChar(game, t.char) === 'good';
    var other = (isGood ? evils : goods).filter(function (id) { return id !== 'dreamer'; });
    var decoy = other.length ? pick(other, rng) : null;
    return isGood ? { good: t.char, evil: decoy, truth: 'good' } : { good: decoy, evil: t.char, truth: 'evil' };
  }

  /* Things about a fresh deal that a Storyteller would want to notice before starting. */
  function dealNotes(game) {
    var notes = [], n = game.players.length, name = function (p) { return p.name + ' (' + chName(game, p.char) + ')'; };
    var learners = ['oracle', 'undertaker', 'fortuneteller', 'empath', 'dreamer', 'ravenkeeper', 'seamstress', 'artist'];
    var good = game.players.filter(function (p) { return p.align === 'good'; });
    var info = good.filter(function (p) { return learners.indexOf(p.char) >= 0; });
    if (!info.length) notes.push('No one in this deal learns anything. The good team will have only talk to go on, so consider dealing again.');
    else if (info.length === 1 && n >= 7) notes.push('Only ' + name(info[0]) + ' learns anything in this deal, which makes it hard for the good team.');
    game.players.forEach(function (p) {
      if (p.char !== 'nodashii') return;
      var hit = noDashiiTargets(game).map(function (id) { return name(P(game, id)); });
      if (hit.length) notes.push('The No Dashii, ' + p.name + ', poisons ' + hit.join(' and ') + ' from the first night.');
    });
    var pairs = [];
    game.players.forEach(function (p, i) { var q = game.players[(i + 1) % n]; if (n > 2 && p.align === 'evil' && q.align === 'evil') pairs.push(p.name + ' and ' + q.name); });
    if (pairs.length) notes.push('Evil players sit side by side: ' + pairs.join('; ') + '.');
    var em = game.players.filter(function (p) { return p.char === 'empath'; })[0];
    if (em) notes.push('The Empath, ' + em.name + ', has ' + empathInfo(game, em.id).count + ' evil ' + (empathInfo(game, em.id).count === 1 ? 'neighbour' : 'neighbours') + ' on the first night' + (impaired(game, em) ? ', but their ability is not working' : '') + '.');
    var sw = game.players.filter(function (p) { return p.char === 'scarletwoman'; })[0];
    if (sw && n === 5) notes.push('With 5 players the Scarlet Woman, ' + sw.name + ', only takes over if the Demon dies on the first day.');
    var mayor = game.players.filter(function (p) { return p.char === 'mayor'; })[0];
    if (mayor && n <= 6) notes.push('In a game this small the Mayor, ' + mayor.name + ', can win it on day two: three alive and no execution.');
    return notes;
  }

  // ---------- log ----------
  function when(game) {
    if (game.phase === 'night') return 'Night ' + game.nightNum;
    if (game.phase === 'day') return 'Day ' + game.dayNum;
    if (game.phase === 'over') return 'End';
    return 'Setup';
  }
  function log(game, text) {
    game.log.push({ when: when(game), text: text });
    if (game.log.length > 400) game.log.splice(0, game.log.length - 400);
  }

  /* Keep a record of what a player was shown, so the Storyteller can stay consistent from night to night.
     Showing the same step again on the same night replaces the earlier entry. */
  function noteShown(game, pid, step, text) {
    var p = P(game, pid);
    if (!p || !text) return false;
    if (!Array.isArray(p.shown)) p.shown = [];
    var n = game.nightNum, at = -1;
    p.shown.forEach(function (e, i) { if (e.n === n && e.step === step) at = i; });
    if (at >= 0 && p.shown[at].text === text) return false;
    var entry = { n: n, step: step, text: text };
    if (at >= 0) p.shown[at] = entry; else p.shown.push(entry);
    if (p.shown.length > 60) p.shown.shift();
    log(game, (at >= 0 ? 'Changed what ' + p.name + ' was shown' : 'Shown to ' + p.name) + ' (' + chName(game, step) + '): ' + text);
    return true;
  }
  /* Tonight's steps that still look undone: a choice nobody recorded, or a step never visited. */
  function missedSteps(game) {
    var night = game.night, out = [];
    if (!night) return out;
    var choosers = ['poisoner', 'nun', 'witch', 'imp', 'fanggu', 'nodashii'];
    nightSteps(game).forEach(function (id) {
      if (['dusk', 'dawn', 'told-pre', 'told-post'].indexOf(id) >= 0) return;
      var st = night.picks[id] || {};
      if (id === 'witch' && alive(game).length <= 3) return;
      if (choosers.indexOf(id) >= 0) { if (!st.done) out.push({ id: id, why: 'no choice recorded' }); }
      else if (!(night.done[id] || st.shown || st.text)) out.push({ id: id, why: 'not visited' });
    });
    return out;
  }

  // ---------- phases ----------
  function beginFirstNight(game) {
    game.revealed = true;
    if (!game.sheetDecoys) game.sheetDecoys = [];
    freezeList(game);
    startNight(game);
  }
  function startNight(game) {
    game.nightNum++;
    game.phase = 'night';
    game.day = null;
    game.night = { num: game.nightNum, stepId: 'dusk', done: {}, deaths: [], picks: {} };
    game.players.forEach(function (p) {
      p.reminders = p.reminders.filter(function (r) { return !(typeof r.exp === 'number' && r.exp <= game.nightNum); });
    });
    log(game, 'Night ' + game.nightNum + ' begins.');
  }
  function startDay(game) {
    var deaths = game.night ? game.night.deaths.slice() : [];
    game.lastNightDeaths = deaths;
    game.players.forEach(function (p) {
      p.reminders = p.reminders.filter(function (r) { return r.exp !== 'dawn'; });
    });
    game.dayNum = game.nightNum;
    game.phase = 'day';
    game.night = null;
    game.day = { num: game.dayNum, noms: [], block: null, high: 0, executed: null, execDied: null, ended: false };
    var names = deaths.map(function (id) { return P(game, id).name; });
    log(game, 'Day ' + game.dayNum + ' begins. ' + (names.length ? 'Died in the night: ' + names.join(', ') + '.' : 'No one died in the night.'));
  }

  /* The night's steps in order. Added characters that carry a place from a published night sheet go straight
     after their anchor step; the rest go in the early (before the Demon) or late slot. */
  function nightOrderFor(game, n) {
    var first = n === 1, base = first ? D.FIRST_NIGHT : D.OTHER_NIGHTS, out = [];
    var wakes = (game.custom || []).filter(function (c) { return first ? c.first : c.other; });
    var anchorOf = function (c) { return first ? c.afterFirst : c.afterOther; };
    var posOf = function (c) { var v = first ? c.nFirst : c.nOther; return typeof v === 'number' ? v : 1e9; };
    var placed = wakes.filter(function (c) { var a = anchorOf(c); return a && a !== 'dawn' && a.indexOf('custom-') !== 0 && base.indexOf(a) >= 0; })
      .sort(function (a, b) { return posOf(a) - posOf(b); });
    var loose = wakes.filter(function (c) { return placed.indexOf(c) < 0; });
    base.forEach(function (id) {
      if (id === 'custom-early' || id === 'custom-late') {
        var slot = id === 'custom-early' ? 'early' : 'late';
        loose.forEach(function (c) { if ((c.when || 'late') === slot) out.push(c.id); });
      } else {
        out.push(id);
        placed.forEach(function (c) { if (anchorOf(c) === id) out.push(c.id); });
      }
    });
    return out;
  }
  function nightOrder(game) { return nightOrderFor(game, game.nightNum); }
  var DEMON_STEPS = ['imp', 'fanggu', 'nodashii'];
  function appliesOn(game, id, n) {
    var hasTeam = function (t) { return game.players.some(function (p) { return teamOf(game, p.char) === t; }); };
    switch (id) {
      case 'dusk': case 'dawn': return true;
      case 'minioninfo': return evilMeets(game) && hasTeam('minion') && hasTeam('demon');
      case 'demoninfo': return evilMeets(game) && hasTeam('demon');
      case 'told-pre': case 'told-post': return game.players.some(function (p) { return p.needsTold && p.alive; });
      case 'ravenkeeper':
        return holders(game, 'ravenkeeper').some(function (p) { return game.night && game.night.deaths.indexOf(p.id) >= 0; });
      case 'undertaker':
        return !!livingHolder(game, 'undertaker') && !!game.lastExecuted && game.lastExecuted.dayNum === n - 1;
      case 'seamstress':
        return holders(game, 'seamstress').some(function (p) { return p.alive && !p.used.seamstress; });
      default:
        if (DEMON_STEPS.indexOf(id) >= 0 && n < demonFrom(game)) return false;
        return !!livingHolder(game, id);
    }
  }
  function stepApplies(game, id) { return appliesOn(game, id, game.nightNum); }
  function stepActors(game, id) {
    var ofTeam = function (t) { return game.players.filter(function (p) { return teamOf(game, p.char) === t; }); };
    if (id === 'dusk' || id === 'dawn') return [];
    if (id === 'minioninfo') return ofTeam('minion');
    if (id === 'demoninfo') return ofTeam('demon');
    if (id === 'told-pre' || id === 'told-post') return game.players.filter(function (p) { return p.needsTold && p.alive; });
    return holders(game, id).filter(function (p) { return p.alive || (id === 'ravenkeeper' && game.night && game.night.deaths.indexOf(p.id) >= 0); });
  }
  /* What night n is expected to hold, judged from the game as it stands. Steps that hang on something
     still to happen are marked 'maybe' with the condition. */
  function previewNight(game, n) {
    var current = game.phase === 'night' && game.nightNum === n, out = [];
    nightOrderFor(game, n).forEach(function (id) {
      var row = { id: id, state: 'yes', note: '', actors: stepActors(game, id).map(function (p) { return p.id; }) };
      if (id === 'ravenkeeper') {
        if (current && appliesOn(game, id, n)) row.state = 'yes';
        else if (livingHolder(game, id)) { row.state = 'maybe'; row.note = 'Only if they are killed that night.'; }
        else return;
      } else if (id === 'undertaker') {
        if (!livingHolder(game, id)) return;
        if (game.lastExecuted && game.lastExecuted.dayNum === n - 1) row.state = 'yes';
        else if (current || (game.phase === 'day' && game.day && game.day.ended && game.dayNum === n - 1)) return;
        else { row.state = 'maybe'; row.note = 'Only if someone is executed the day before.'; }
      } else if (id === 'told-pre' || id === 'told-post') {
        if (!row.actors.length || (id === 'told-post' && (!current || game.night.stepId !== 'told-post'))) return;
      } else if (!appliesOn(game, id, n)) return;
      out.push(row);
    });
    return out;
  }
  function nightSteps(game) { return nightOrder(game).filter(function (id) { return stepApplies(game, id); }); }
  function nextStep(game) {
    var order = nightOrder(game), i = order.indexOf(game.night.stepId);
    for (var k = i + 1; k < order.length; k++) if (stepApplies(game, order[k])) return order[k];
    return null;
  }
  function prevStep(game) {
    var order = nightOrder(game), i = order.indexOf(game.night.stepId);
    for (var k = i - 1; k >= 0; k--) if (stepApplies(game, order[k])) return order[k];
    return null;
  }

  // ---------- night actions ----------
  function tempExp(game) { return game.phase === 'night' ? game.nightNum + 1 : game.nightNum + 2; }

  /* Poisoner, Nun and Witch all "choose a player" and leave a marker. Returns a sentence for the log. */
  function applyChoice(game, kind, actorId, targetId) {
    var a = P(game, actorId), t = P(game, targetId), real = a.char === kind;
    var def = {
      poisoner: { mark: 'poisoned', text: 'Poisoned', exp: tempExp(game), verb: 'poisons' },
      nun: { mark: 'protected', text: 'Safe from the Demon', exp: 'dawn', verb: 'protects' },
      witch: { mark: 'cursed', text: 'Witch-cursed', exp: tempExp(game), verb: 'curses' }
    }[kind];
    clearMarksBy(game, a.id, def.mark);
    var blocked = '';
    if (!real) blocked = a.name + ' is the Drunk';
    else if (impaired(game, a)) blocked = a.name + ' ' + impairReasons(game, a).join(' and ');
    else if (kind === 'witch' && alive(game).length <= 3) blocked = 'only 3 players are alive';
    var msg;
    if (blocked) {
      msg = a.name + ' (' + chName(game, kind) + ') chooses ' + t.name + ', but it has no effect: ' + blocked + '.';
    } else {
      addMark(game, t, { kind: def.mark, src: kind, by: a.id, text: def.text, exp: def.exp });
      msg = a.name + ' (' + chName(game, kind) + ') ' + def.verb + ' ' + t.name + '.';
    }
    log(game, msg);
    return { effective: !blocked, text: msg };
  }

  /* Work out what the Demon's choice should do. The first option is the one the rules point to. */
  function planDemonKill(game, demonId, targetId) {
    var d = P(game, demonId), t = P(game, targetId), opts = [];
    var none = function (detail) { return { key: 'none', label: 'No one dies', detail: detail }; };
    var kill = function (detail) { return { key: 'kill', label: t.name + ' dies', detail: detail }; };
    if (impaired(game, d)) {
      opts.push(none(d.name + ' ' + impairReasons(game, d).join(' and ') + ', so the attack does nothing.'));
    } else if (!t.alive) {
      opts.push(none(t.name + ' is already dead.'));
    } else if (hasMark(t, 'protected')) {
      var guard = t.reminders.filter(function (r) { return r.kind === 'protected'; })[0];
      opts.push(none(t.name + (guard && guard.src === 'nun' ? ' is protected by the Nun tonight.' : ' is marked safe from the Demon tonight.')));
    } else if (t.id === d.id) {
      if (d.char === 'imp') {
        var aliveNow = alive(game).length;
        var minions = alive(game).filter(function (q) { return teamOf(game, q.char) === 'minion'; });
        minions.sort(function (x, y) { return (y.char === 'scarletwoman' ? 1 : 0) - (x.char === 'scarletwoman' ? 1 : 0); });
        var swMust = minions.length && minions[0].char === 'scarletwoman' && aliveNow >= 5 && !impaired(game, minions[0]);
        minions.forEach(function (m, i) {
          if (swMust && i > 0) return;
          opts.push({ key: 'starpass', to: m.id, label: d.name + ' dies and ' + m.name + ' becomes the Imp',
            detail: m.char === 'scarletwoman' && swMust ? 'The Scarlet Woman takes over whenever 5 or more players are alive.' : m.name + ' is the ' + chName(game, m.char) + (minions.length === 1 ? ', the only living Minion.' : '. With more than one Minion alive, you choose who becomes the Imp.') });
        });
        if (!minions.length) opts.push({ key: 'kill', label: d.name + ' dies', detail: 'No Minion is alive to become the Imp, so good wins.' });
      } else {
        opts.push(kill(d.name + ' chose themself, so they die. The ' + chName(game, d.char) + ' does not pass the role on.'));
      }
    } else if (t.char === 'soldier' && !impaired(game, t)) {
      opts.push(none(t.name + ' is the Soldier and is safe from the Demon.'));
    } else if (d.char === 'fanggu' && !game.flags.fangJumped && teamOf(game, t.char) === 'outsider') {
      opts.push({ key: 'jump', label: t.name + ' becomes an evil Fang Gu and ' + d.name + ' dies',
        detail: t.name + ' is an Outsider (' + chName(game, t.char) + '), the first one this Fang Gu has attacked.' + (game.players.some(function (q) { return q.alive && q.char === 'scarletwoman'; }) ? ' The Scarlet Woman does not take over in this case.' : '') });
      if (t.char === 'recluse') opts.push(kill('The Recluse may register as a Minion or Demon instead of an Outsider. If you rule that way, they simply die.'));
    } else if (t.char === 'mayor' && !impaired(game, t)) {
      opts.push(kill('The Mayor can die as normal.'));
      opts.push({ key: 'bounce', label: 'Another player dies instead', detail: 'The Mayor\'s ability lets you redirect the kill to any other player.' });
    } else {
      opts.push(kill(''));
    }
    var has = function (k) { return opts.some(function (o) { return o.key === k; }); };
    if (!has('kill') && t.alive && !has('starpass')) opts.push({ key: 'kill', label: t.name + ' dies anyway', detail: 'Storyteller override.', override: true });
    if (!has('none')) opts.push({ key: 'none', label: 'No one dies', detail: 'Storyteller override.', override: true });
    return { demonId: demonId, targetId: targetId, options: opts };
  }

  function applyDemonKill(game, plan, opt, bouncePid) {
    var d = P(game, plan.demonId), t = P(game, plan.targetId), text;
    var dName = chName(game, d.char);
    if (opt.key === 'none') {
      text = d.name + ' (' + dName + ') attacks ' + t.name + ', but no one dies.';
      log(game, text);
    } else if (opt.key === 'kill') {
      text = t.id === d.id ? d.name + ' (' + dName + ') chooses themself and dies.' : d.name + ' (' + dName + ') kills ' + t.name + '.';
      log(game, text);
      killPlayer(game, t.id, 'demon');
    } else if (opt.key === 'bounce') {
      var b = P(game, bouncePid);
      text = d.name + ' (' + dName + ') attacks the Mayor, ' + t.name + ', but ' + b.name + ' dies instead.';
      log(game, text);
      killPlayer(game, b.id, 'demon');
    } else if (opt.key === 'starpass') {
      var m = P(game, opt.to);
      text = d.name + ' (Imp) kills themself. ' + m.name + ' (' + chName(game, m.char) + ') becomes the Imp.';
      log(game, text);
      endEffectsOf(game, m);
      m.char = 'imp'; m.align = 'evil'; m.needsTold = true;
      killPlayer(game, d.id, 'demon', { noSW: true });
    } else if (opt.key === 'jump') {
      text = d.name + ' (Fang Gu) attacks ' + t.name + ' (' + chName(game, t.char) + '). ' + t.name + ' becomes an evil Fang Gu and ' + d.name + ' dies.';
      log(game, text);
      game.flags.fangJumped = true;
      endEffectsOf(game, t);
      t.char = 'fanggu'; t.align = 'evil'; t.believes = null; t.needsTold = true;
      removeMarks(t, 'redherring');
      killPlayer(game, d.id, 'demon', { noSW: true });
    }
    return text;
  }

  // ---------- deaths and wins ----------
  function proposeWin(game, team, reason) {
    if (game.winner) return;
    game.pendingWin = { team: team, reason: reason };
  }
  function checkWin(game) {
    if (game.winner) return;
    var living = alive(game);
    var demons = living.filter(function (p) { return teamOf(game, p.char) === 'demon'; });
    if (!demons.length) proposeWin(game, 'good', 'The Demon is dead.');
    else if (living.length <= 2) proposeWin(game, 'evil', 'Only ' + living.length + ' players are alive, and the Demon is one of them.');
  }
  function confirmWin(game, team, reason) {
    game.winner = team; game.winReason = reason || ''; game.pendingWin = null;
    game.phase = 'over';
    log(game, (team === 'good' ? 'Good' : 'Evil') + ' wins. ' + (reason || ''));
  }

  function killPlayer(game, pid, cause, opts) {
    opts = opts || {};
    var p = P(game, pid);
    if (!p || !p.alive) return false;
    var aliveBefore = alive(game).length;
    var worked = !impaired(game, p);
    var ns = aliveNeighbors(game, pid);
    p.alive = false; p.ghostVote = true;
    p.died = { phase: game.phase, n: game.phase === 'night' ? game.nightNum : game.dayNum, cause: cause };
    if (game.phase === 'night' && game.night && game.night.deaths.indexOf(pid) < 0) game.night.deaths.push(pid);
    endEffectsOf(game, p);
    if (p.char === 'plaguecarrier' && worked) {
      ns.forEach(function (q) {
        if (q.id !== p.id) addMark(game, q, { kind: 'poisoned', src: 'plaguecarrier', by: null, text: 'Poisoned (Plague Carrier)', exp: tempExp(game) });
      });
      if (ns.length) log(game, p.name + ' was the Plague Carrier: ' + ns.map(function (q) { return q.name; }).join(' and ') + ' are poisoned for the next night and day.');
    }
    if (teamOf(game, p.char) === 'demon' && !opts.noSW) {
      var sw = game.players.filter(function (q) { return q.alive && q.char === 'scarletwoman' && !impaired(game, q); })[0];
      if (sw && aliveBefore >= 5) {
        log(game, sw.name + ' (Scarlet Woman) becomes the ' + chName(game, p.char) + '.');
        endEffectsOf(game, sw);
        sw.char = p.char; sw.align = 'evil'; sw.needsTold = true;
      }
    }
    checkWin(game);
    return true;
  }
  function revive(game, pid) {
    var p = P(game, pid);
    p.alive = true; p.died = null; p.ghostVote = true;
    if (game.night) game.night.deaths = game.night.deaths.filter(function (id) { return id !== pid; });
    if (game.pendingWin) game.pendingWin = null;
    log(game, p.name + ' is brought back to life by the Storyteller.');
    checkWin(game);
  }

  // ---------- day ----------
  function votesNeeded(game) { return Math.ceil(alive(game).length / 2); }
  function canNominate(game, pid) {
    var p = P(game, pid);
    return !!game.day && p.alive && !game.day.noms.some(function (n) { return n.by === pid; });
  }
  function canBeNominated(game, pid) {
    return !!game.day && !game.day.noms.some(function (n) { return n.on === pid; });
  }
  /* Opens a nomination and reports abilities that fire on it. */
  function nominate(game, byId, onId) {
    var by = P(game, byId), on = P(game, onId);
    var nom = { id: uid('n'), by: byId, on: onId, voters: null, count: null, result: 'open' };
    game.day.noms.push(nom);
    log(game, by.name + ' nominates ' + on.name + '.');
    var triggers = [];
    if (hasMark(by, 'cursed') && by.alive && alive(game).length > 3) triggers.push({ type: 'witch', pid: byId });
    if (on.char === 'nun' && on.alive && !game.flags.nunSpent) {
      game.flags.nunSpent = true;
      var isTown = teamOf(game, by.char) === 'townsfolk';
      if (impaired(game, on)) triggers.push({ type: 'nun-fizzle', pid: byId, why: on.name + ' ' + impairReasons(game, on).join(' and ') + ', so nothing happens. The power is still used up.' });
      else if (isTown) triggers.push({ type: 'nun', pid: byId });
      else triggers.push({ type: 'nun-fizzle', pid: byId, why: by.name + ' is not a Townsfolk, so nothing happens. The power is now used up.' });
    }
    return { nom: nom, triggers: triggers };
  }
  function recordVote(game, nomId, voterIds) {
    var nom = game.day.noms.filter(function (n) { return n.id === nomId; })[0];
    var need = votesNeeded(game), count = voterIds.length;
    voterIds.forEach(function (id) { var v = P(game, id); if (!v.alive) v.ghostVote = false; });
    nom.voters = voterIds.slice(); nom.count = count;
    var on = P(game, nom.on);
    if (count >= need && count > game.day.high) {
      game.day.block = { pid: nom.on, votes: count }; game.day.high = count; nom.result = 'block';
    } else if (count >= need && count === game.day.high) {
      game.day.block = null; nom.result = 'tie';
    } else nom.result = 'fail';
    var tail = nom.result === 'block' ? on.name + ' is about to die.' : nom.result === 'tie' ? 'That ties the highest vote, so no one is about to die.' : 'Not enough to execute.';
    log(game, count + ' vote' + (count === 1 ? '' : 's') + ' on ' + on.name + ' (' + need + ' needed). ' + tail);
    return nom;
  }
  function cancelNomination(game, nomId) {
    var nom = game.day.noms.filter(function (n) { return n.id === nomId; })[0];
    if (nom) nom.result = 'cancelled';
  }
  function execute(game, pid) {
    var p = P(game, pid);
    if (game.day) { game.day.executed = pid; game.day.ended = true; game.day.block = null; game.day.execDied = null; }
    // Only a death by execution counts for the Undertaker: executing a dead player changes nothing.
    if (!p.alive) { log(game, p.name + ' is executed, but was already dead.'); return; }
    game.lastExecuted = { pid: pid, char: p.char, dayNum: game.dayNum };
    if (game.day) game.day.execDied = pid;
    if (teamOf(game, p.char) === 'demon' && !game.flags.sabUsed) {
      var sab = game.players.filter(function (q) { return q.alive && q.char === 'saboteur' && !impaired(game, q); })[0];
      if (sab) {
        game.flags.sabUsed = true;
        log(game, p.name + ' is executed, but the Saboteur, ' + sab.name + ', dies instead. ' + p.name + ' lives.');
        game.lastExecuted = { pid: sab.id, char: 'saboteur', dayNum: game.dayNum };
        if (game.day) game.day.execDied = sab.id;
        killPlayer(game, sab.id, 'execution');
        return;
      }
    }
    var saint = p.char === 'saint' && !impaired(game, p);
    log(game, p.name + ' is executed and dies.');
    killPlayer(game, pid, 'execution');
    if (saint) proposeWin(game, 'evil', p.name + ' was the Saint and died by execution.');
  }
  function noExecution(game) {
    game.day.executed = null; game.day.ended = true; game.day.block = null;
    log(game, 'No one is executed today.');
    var mayor = game.players.filter(function (p) { return p.alive && p.char === 'mayor' && !impaired(game, p); })[0];
    if (mayor && alive(game).length === 3) proposeWin(game, 'good', 'Three players are alive, no one was executed, and ' + mayor.name + ' is the Mayor.');
  }
  function planSlayer(game, slayerId, targetId) {
    var s = P(game, slayerId), t = P(game, targetId);
    var real = s.char === 'slayer' && !impaired(game, s) && !s.used.slayer;
    var hit = real && t.alive && teamOf(game, t.char) === 'demon';
    var note = '';
    if (s.char !== 'slayer') note = s.name + ' is the Drunk, so nothing happens.';
    else if (s.used.slayer) note = s.name + ' has already used this ability.';
    else if (impaired(game, s)) note = s.name + ' ' + impairReasons(game, s).join(' and ') + ', so nothing happens.';
    else if (hit) note = t.name + ' is the ' + chName(game, t.char) + ' and dies.';
    else if (t.char === 'recluse' && t.alive) note = t.name + ' is the Recluse and may register as the Demon. You can let them die.';
    else note = t.name + ' is not the Demon. Nothing happens.';
    return { hit: hit, maybe: real && t.alive && t.char === 'recluse', note: note };
  }
  function slayerShot(game, slayerId, targetId, dies) {
    var s = P(game, slayerId), t = P(game, targetId);
    s.used.slayer = true;
    log(game, s.name + ' uses the Slayer ability on ' + t.name + '. ' + (dies ? t.name + ' dies.' : 'Nothing happens.'));
    if (dies) killPlayer(game, targetId, 'slayer');
  }

  var E = {
    DATA: D, mulberry32: mulberry32, shuffle: shuffle, pick: pick, uid: uid,
    ch: ch, chName: chName, teamOf: teamOf, alignOfChar: alignOfChar, scriptByTeam: scriptByTeam,
    weightedSample: weightedSample, cleanStyle: cleanStyle, styleWeight: styleWeight, estimate: estimate,
    cleanSmall: cleanSmall, rulesFor: rulesFor, evilMeets: evilMeets, demonFrom: demonFrom, houseRules: houseRules,
    sheetMust: sheetMust, rollSheetDecoys: rollSheetDecoys, sheetIds: sheetIds, gameList: gameList, freezeList: freezeList, prunePicks: prunePicks, noteShown: noteShown, missedSteps: missedSteps, dealNotes: dealNotes, endEffectsOf: endEffectsOf,
    nightOrderFor: nightOrderFor, appliesOn: appliesOn, stepActors: stepActors, previewNight: previewNight,
    defaultSetup: defaultSetup, scriptIds: scriptIds, rollBag: rollBag, newGame: newGame, rerollAll: rerollAll,
    reshuffleSeats: reshuffleSeats, tidySetup: tidySetup, setChar: setChar, expectedCounts: expectedCounts,
    actualCounts: actualCounts, validateSetup: validateSetup,
    P: P, seatOf: seatOf, alive: alive, actsAs: actsAs, holders: holders, livingHolder: livingHolder,
    hasMark: hasMark, removeMarks: removeMarks, addMark: addMark, clearMarksBy: clearMarksBy,
    noDashiiTargets: noDashiiTargets, impairReasons: impairReasons, impaired: impaired, aliveNeighbors: aliveNeighbors,
    empathInfo: empathInfo, oracleInfo: oracleInfo, fortuneInfo: fortuneInfo, seamstressInfo: seamstressInfo, dreamerInfo: dreamerInfo,
    when: when, log: log, beginFirstNight: beginFirstNight, startNight: startNight, startDay: startDay,
    nightOrder: nightOrder, stepApplies: stepApplies, nightSteps: nightSteps, nextStep: nextStep, prevStep: prevStep,
    applyChoice: applyChoice, planDemonKill: planDemonKill, applyDemonKill: applyDemonKill,
    proposeWin: proposeWin, checkWin: checkWin, confirmWin: confirmWin, killPlayer: killPlayer, revive: revive,
    votesNeeded: votesNeeded, canNominate: canNominate, canBeNominated: canBeNominated, nominate: nominate,
    recordVote: recordVote, cancelNomination: cancelNomination, execute: execute, noExecution: noExecution,
    planSlayer: planSlayer, slayerShot: slayerShot
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = E;
  root.CT_ENGINE = E;
})(typeof window !== 'undefined' ? window : globalThis);
