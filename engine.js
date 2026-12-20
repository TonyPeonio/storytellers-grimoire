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
    return { count: 8, names: D.DEFAULT_NAMES.slice(), script: script, custom: [] };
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
    for (var attempt = 0; attempt < 400; attempt++) {
      var demon = pick(by.demon, rng);
      var minions = shuffle(by.minion, rng).slice(0, base[2]);
      var mod = 0;
      [demon].concat(minions).forEach(function (id) { mod += (ch(g, id).outsiderMod || 0); });
      var o = base[1] + mod, t = base[0] - mod;
      if (t < 0 || o < 0 || o > by.outsider.length) continue;
      var outsiders = shuffle(by.outsider, rng).slice(0, o);
      var hasDrunk = outsiders.indexOf('drunk') >= 0;
      if (by.townsfolk.length < t + (hasDrunk ? 1 : 0)) continue;
      var towns = shuffle(by.townsfolk, rng);
      return {
        chars: towns.slice(0, t).concat(outsiders, minions, [demon]),
        believes: hasDrunk ? towns[t] : null
      };
    }
    return { error: 'This script cannot fill a ' + count + '-player game. It needs about ' + base[0] + ' Townsfolk and ' +
      base[1] + ' Outsider' + (base[1] === 1 ? '' : 's') + ' (more Outsiders if the Fang Gu is drawn); the script has ' +
      by.townsfolk.length + ' Townsfolk and ' + by.outsider.length + ' Outsider' + (by.outsider.length === 1 ? '' : 's') + '.' };
  }

  function makePlayer(i, name) {
    return { id: 'p' + (i + 1), name: name, char: null, believes: null, align: 'good', alive: true, ghostVote: true,
      reminders: [], notes: '', used: {}, died: null, needsTold: false };
  }

  function newGame(setup, rng) {
    var ids = scriptIds(setup);
    var bag = rollBag({ count: setup.count, script: ids, custom: setup.custom, rng: rng });
    if (bag.error) return { error: bag.error };
    var game = {
      id: uid('g'), createdAt: Date.now(), count: setup.count, scriptIds: ids,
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
    var bag = rollBag({ count: game.count, script: game.scriptIds, custom: game.custom, rng: rng });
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
  }

  function setChar(game, pid, charId, rng) {
    var p = P(game, pid);
    p.char = charId; p.align = alignOfChar(game, charId);
    if (charId !== 'drunk') p.believes = null;
    if (game.phase === 'review') tidySetup(game, rng);
    else if (charId === 'drunk' && !p.believes) {
      var playing = inPlay(game);
      var free = scriptByTeam(game, game.scriptIds).townsfolk.filter(function (id) { return playing.indexOf(id) < 0; });
      p.believes = free.length ? pick(free, rng) : null;
    }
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
    if (game.count >= 7 && game.bluffs.length < 3) warn.push('Only ' + game.bluffs.length + ' Demon bluff' + (game.bluffs.length === 1 ? ' is' : 's are') + ' available: the script has too few good characters out of play.');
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
    var t = P(game, targetId), by = scriptByTeam(game, game.scriptIds);
    var goods = by.townsfolk.concat(by.outsider), evils = by.minion.concat(by.demon);
    var isGood = alignOfChar(game, t.char) === 'good';
    var other = (isGood ? evils : goods).filter(function (id) { return id !== 'dreamer'; });
    var decoy = other.length ? pick(other, rng) : null;
    return isGood ? { good: t.char, evil: decoy, truth: 'good' } : { good: decoy, evil: t.char, truth: 'evil' };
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

  // ---------- phases ----------
  function beginFirstNight(game) {
    game.revealed = true;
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
    game.day = { num: game.dayNum, noms: [], block: null, high: 0, executed: undefined, ended: false, timerEnd: null };
    var names = deaths.map(function (id) { return P(game, id).name; });
    log(game, 'Day ' + game.dayNum + ' begins. ' + (names.length ? 'Died in the night: ' + names.join(', ') + '.' : 'No one died in the night.'));
  }

  function nightOrder(game) {
    var base = game.nightNum === 1 ? D.FIRST_NIGHT : D.OTHER_NIGHTS, out = [];
    var first = game.nightNum === 1;
    base.forEach(function (id) {
      if (id === 'custom-early' || id === 'custom-late') {
        var slot = id === 'custom-early' ? 'early' : 'late';
        (game.custom || []).forEach(function (c) {
          if ((c.when || 'late') === slot && (first ? c.first : c.other)) out.push(c.id);
        });
      } else out.push(id);
    });
    return out;
  }
  function stepApplies(game, id) {
    var hasTeam = function (t) { return game.players.some(function (p) { return teamOf(game, p.char) === t; }); };
    switch (id) {
      case 'dusk': case 'dawn': return true;
      case 'minioninfo': return game.count >= 7 && hasTeam('minion') && hasTeam('demon');
      case 'demoninfo': return game.count >= 7 && hasTeam('demon');
      case 'told-pre': case 'told-post': return game.players.some(function (p) { return p.needsTold && p.alive; });
      case 'ravenkeeper':
        return holders(game, 'ravenkeeper').some(function (p) { return game.night && game.night.deaths.indexOf(p.id) >= 0; });
      case 'undertaker':
        return !!livingHolder(game, 'undertaker') && !!game.lastExecuted && game.lastExecuted.dayNum === game.nightNum - 1;
      case 'seamstress':
        return holders(game, 'seamstress').some(function (p) { return p.alive && !p.used.seamstress; });
      default:
        return !!livingHolder(game, id);
    }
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
    } else if (t.id === d.id) {
      if (d.char === 'imp') {
        var aliveNow = alive(game).length;
        var minions = alive(game).filter(function (q) { return teamOf(game, q.char) === 'minion'; });
        minions.sort(function (x, y) { return (y.char === 'scarletwoman' ? 1 : 0) - (x.char === 'scarletwoman' ? 1 : 0); });
        var swMust = minions.length && minions[0].char === 'scarletwoman' && aliveNow >= 5 && !impaired(game, minions[0]);
        minions.forEach(function (m, i) {
          if (swMust && i > 0) return;
          opts.push({ key: 'starpass', to: m.id, label: d.name + ' dies and ' + m.name + ' becomes the Imp',
            detail: m.char === 'scarletwoman' && swMust ? 'The Scarlet Woman takes over whenever 5 or more players are alive.' : m.name + ' is the ' + chName(game, m.char) + '. With more than one Minion alive, you choose who becomes the Imp.' });
        });
        if (!minions.length) opts.push({ key: 'kill', label: d.name + ' dies', detail: 'No Minion is alive to become the Imp, so good wins.' });
      } else {
        opts.push(kill(d.name + ' chose themself. Only the Imp passes the role on.'));
      }
    } else if (hasMark(t, 'protected')) {
      opts.push(none(t.name + ' is protected by the Nun tonight.'));
    } else if (t.char === 'soldier' && !impaired(game, t)) {
      opts.push(none(t.name + ' is the Soldier and is safe from the Demon.'));
    } else if (d.char === 'fanggu' && !game.flags.fangJumped && teamOf(game, t.char) === 'outsider') {
      opts.push({ key: 'jump', label: t.name + ' becomes an evil Fang Gu and ' + d.name + ' dies',
        detail: t.name + ' is an Outsider (' + chName(game, t.char) + '), the first one this Fang Gu has attacked. The Scarlet Woman does not take over in this case.' });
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
      m.char = 'imp'; m.align = 'evil'; m.needsTold = true;
      killPlayer(game, d.id, 'demon', { noSW: true });
    } else if (opt.key === 'jump') {
      text = d.name + ' (Fang Gu) attacks ' + t.name + ' (' + chName(game, t.char) + '). ' + t.name + ' becomes an evil Fang Gu and ' + d.name + ' dies.';
      log(game, text);
      game.flags.fangJumped = true;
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
    TEMP_KINDS.forEach(function (k) { clearMarksBy(game, p.id, k); });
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
    if (game.day) { game.day.executed = pid; game.day.ended = true; game.day.block = null; }
    game.lastExecuted = { pid: pid, char: p.char, dayNum: game.dayNum };
    if (!p.alive) { log(game, p.name + ' is executed, but was already dead.'); return; }
    if (teamOf(game, p.char) === 'demon' && !game.flags.sabUsed) {
      var sab = game.players.filter(function (q) { return q.alive && q.char === 'saboteur' && !impaired(game, q); })[0];
      if (sab) {
        game.flags.sabUsed = true;
        log(game, p.name + ' is executed, but the Saboteur, ' + sab.name + ', dies instead. ' + p.name + ' lives.');
        game.lastExecuted = { pid: sab.id, char: 'saboteur', dayNum: game.dayNum };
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
