/* Looks characters up, on request, from the game publisher's public files for tool makers.
   None of that text lives in this app's code: it is fetched when the Storyteller searches, and only the
   characters they choose are kept, on their own device. */
(function (root) {
  'use strict';
  var D = root.CT_DATA || require('./data.js');
  var SOURCES = [
    'https://raw.githubusercontent.com/ThePandemoniumInstitute/botc-release/main/resources/data/',
    'https://release.botc.app/resources/data/'
  ];
  var POLICY = 'https://bloodontheclocktower.com/pages/community-created-content-policy';
  var TEAMS = ['townsfolk', 'outsider', 'minion', 'demon'];

  /* Everyday words and a symbol for each, used to suggest a token symbol from a character's name. */
  var ICONS = { monk: '🙏', chef: '🍳', cook: '🍳', king: '👑', queen: '👑', prince: '👑', knight: '⚔️', sailor: '⚓', pirate: '🏴‍☠️',
    gambl: '🎲', clock: '⏰', tea: '🍵', snake: '🐍', flower: '🌸', garden: '🌿', farm: '🌾', fish: '🎣', hunt: '🏹', butler: '🛎️',
    baron: '🎩', spy: '🕵️', widow: '🕷️', assassin: '🗡️', father: '🎩', priest: '⛪', preach: '📖', librar: '📚', wash: '🧺',
    investigat: '🔎', juggl: '🤹', acrobat: '🤸', fool: '🃏', jester: '🃏', minstrel: '🎻', music: '🎵', choir: '🎶', poet: '✒️',
    scholar: '🎓', professor: '🎓', philosoph: '💭', math: '➗', engineer: '⚙️', tinker: '🔧', barber: '💈', doctor: '⚕️', nurse: '⚕️',
    alchem: '⚗️', wizard: '🪄', magic: '🎩', moon: '🌙', sun: '☀️', star: '⭐', night: '🌃', watch: '👁️', crier: '📣', gossip: '💬',
    general: '🎖️', captain: '🎖️', noble: '💎', steward: '🗝️', inn: '🍻', balloon: '🎈', cannibal: '🍖', goblin: '👺', devil: '😈',
    vampire: '🧛', zombie: '🧟', ghost: '👻', banshee: '👻', dragon: '🐉', wolf: '🐺', lycan: '🐺', cat: '🐈', rat: '🐀', bird: '🐦',
    raven: '🪶', fox: '🦊', leech: '🩸', blood: '🩸', pit: '🕳️', hag: '🧙', harpy: '🦅', vizier: '📜', twin: '👯', cult: '🕯️',
    angel: '😇', heretic: '🔥', atheist: '🚫', sweet: '💗', lover: '💗', damsel: '👗', princess: '👑', child: '🧒', grand: '👵',
    puzzle: '🧩', mutant: '🧬', lunatic: '🌀', klutz: '🤕', golem: '🗿', ogre: '👹', hermit: '🏚️', pixie: '🧚', fairy: '🧚',
    bounty: '💰', thief: '💰', organ: '🎹', summon: '🔔', exorcis: '✝️', court: '🍷', lord: '👑', riot: '🔥', legion: '👥',
    village: '🏘️', town: '🏘️', shaman: '🪶', oracle: '💀', seer: '🔮', mason: '🧱', smith: '⚒️', miner: '⛏️', baker: '🥖', judge: '⚖️',
    law: '⚖️', guard: '🛡️', scout: '🔭', herald: '📯', drunk: '🍺', beggar: '🥣', storm: '🌩️', fear: '😱', plague: '🐀', poison: '🧪' };
  var TEAM_ICON = { townsfolk: '🔷', outsider: '🔶', minion: '🗡️', demon: '👹' };

  function clean(s, max) { return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
  function normId(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function guessIcon(name, team) {
    var n = String(name || '').toLowerCase(), keys = Object.keys(ICONS);
    for (var i = 0; i < keys.length; i++) if (n.indexOf(keys[i]) >= 0) return ICONS[keys[i]];
    return TEAM_ICON[team] || '⭐';
  }
  /* "[+1 Outsider]" style notes are the only setup changes the app can apply by itself. */
  function parseSetup(ability) {
    var m = /\[\s*([+-])\s*(\d)\s*Outsiders?\s*\]/i.exec(String(ability || ''));
    return m ? (m[1] === '-' ? -1 : 1) * parseInt(m[2], 10) : 0;
  }
  function getJson(url, ms) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms);
    return fetch(url, ctrl ? { signal: ctrl.signal } : {}).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (j) { clearTimeout(timer); return j; }, function (e) { clearTimeout(timer); throw e; });
  }
  /* Special rulings for pairs of characters, as { a, b, text } with plain ids. */
  function shapeJinxes(raw) {
    var out = [], seen = {};
    (Array.isArray(raw) ? raw : []).forEach(function (e) {
      var a = e && normId(e.id);
      (e && Array.isArray(e.jinx) ? e.jinx : []).forEach(function (j) {
        var b = j && normId(j.id), text = j && clean(j.reason, 500), key = [a, b].sort().join('+');
        if (a && b && a !== b && text && !seen[key]) { seen[key] = true; out.push({ a: a, b: b, text: text }); }
      });
    });
    return out;
  }
  function shape(roles, sheet, source) {
    if (!Array.isArray(roles)) throw new Error('unexpected data');
    var list = roles.filter(function (r) { return r && typeof r.id === 'string' && typeof r.name === 'string' && TEAMS.indexOf(r.team) >= 0; });
    if (!list.length) throw new Error('no characters found');
    var ids = function (a) { return Array.isArray(a) ? a.filter(function (x) { return typeof x === 'string'; }) : []; };
    return { roles: list, first: ids(sheet && sheet.firstNight), other: ids(sheet && sheet.otherNight), skipped: roles.length - list.length, source: source };
  }
  var cached = null;
  /* Resolves the catalogue, trying each source in turn. */
  function load() {
    if (cached) return Promise.resolve(cached);
    var attempt = function (i, lastErr) {
      if (i >= SOURCES.length) return Promise.reject(lastErr || new Error('unreachable'));
      var base = SOURCES[i];
      return Promise.all([getJson(base + 'roles.json', 12000), getJson(base + 'nightsheet.json', 12000).catch(function () { return null; }),
        getJson(base + 'jinxes.json', 12000).catch(function () { return null; })])
        .then(function (all) { cached = shape(all[0], all[1], base); cached.jinxes = shapeJinxes(all[2]); return cached; })
        .catch(function (e) { return attempt(i + 1, e); });
    };
    return attempt(0, null);
  }
  /* The nearest step before position idx that this app already has in its own night order. */
  function anchor(order, idx, base) {
    for (var k = idx - 1; k >= 0; k--) if (base.indexOf(order[k]) >= 0) return order[k];
    return 'dusk';
  }
  function reminders(role) {
    var out = [];
    (Array.isArray(role.reminders) ? role.reminders : []).concat(Array.isArray(role.remindersGlobal) ? role.remindersGlobal : []).forEach(function (r) {
      var t = clean(r, 40);
      if (t && out.indexOf(t) < 0 && out.length < 8) out.push(t);
    });
    return out;
  }
  /* Turn a catalogue entry into one of this app's own characters. */
  function toCharacter(cat, role) {
    var fi = cat.first.indexOf(role.id), oi = cat.other.indexOf(role.id);
    var ability = clean(role.ability, 400), mod = parseSetup(ability);
    var c = { id: 'x_' + normId(role.id), name: clean(role.name, 40), team: role.team, icon: guessIcon(role.name, role.team), ability: ability,
      first: fi >= 0, other: oi >= 0, when: 'late', outsiderMod: mod, setupByHand: !!role.setup && !mod, reminders: reminders(role), from: 'online' };
    if (fi >= 0) { c.afterFirst = anchor(cat.first, fi, D.FIRST_NIGHT); c.nFirst = fi; }
    if (oi >= 0) { c.afterOther = anchor(cat.other, oi, D.OTHER_NIGHTS); c.nOther = oi; }
    if (fi >= 0 && clean(role.firstNightReminder, 700)) c.firstNote = clean(role.firstNightReminder, 700);
    if (oi >= 0 && clean(role.otherNightReminder, 700)) c.otherNote = clean(role.otherNightReminder, 700);
    return c;
  }
  /* A character written out in full inside a pasted script. */
  function fromHomebrew(o) {
    var team = TEAMS.indexOf(o.team) >= 0 ? o.team : null, name = clean(o.name, 40);
    if (!team || !name) return null;
    var ability = clean(o.ability, 400), mod = parseSetup(ability);
    var c = { id: 'x_' + (normId(o.id) || normId(name)), name: name, team: team, icon: guessIcon(name, team), ability: ability,
      first: Number(o.firstNight) > 0, other: Number(o.otherNight) > 0, when: 'late', outsiderMod: mod, setupByHand: !!o.setup && !mod,
      reminders: reminders(o), from: 'script' };
    if (clean(o.firstNightReminder, 700)) c.firstNote = clean(o.firstNightReminder, 700);
    if (clean(o.otherNightReminder, 700)) c.otherNote = clean(o.otherNightReminder, 700);
    return c;
  }
  /* Reads a script file: a JSON list of character ids, or of objects with an id. */
  function parseScript(text) {
    var data = JSON.parse(text);
    if (!Array.isArray(data)) throw new Error('not a list');
    var out = { name: '', ids: [], homebrew: [] };
    data.forEach(function (e) {
      if (typeof e === 'string') { if (normId(e)) out.ids.push(normId(e)); return; }
      if (!e || typeof e !== 'object') return;
      if (e.id === '_meta') { out.name = clean(e.name, 60); return; }
      if (e.ability && e.name && e.team) { var h = fromHomebrew(e); if (h) out.homebrew.push(h); return; }
      if (e.id && normId(e.id)) out.ids.push(normId(e.id));
    });
    return out;
  }
  function search(cat, q, team) {
    var words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    var hits = cat.roles.filter(function (r) {
      if (team && team !== 'all' && r.team !== team) return false;
      var hay = (r.name + ' ' + (r.ability || '')).toLowerCase();
      return words.every(function (w) { return hay.indexOf(w) >= 0; });
    });
    var first = words[0] || '';
    var rank = function (r) { var n = r.name.toLowerCase(); return first && n.indexOf(first) === 0 ? 0 : first && n.indexOf(first) > 0 ? 1 : 2; };
    return hits.sort(function (a, b) { return rank(a) - rank(b) || a.name.localeCompare(b.name); });
  }

  var API = { SOURCES: SOURCES, POLICY: POLICY, TEAMS: TEAMS, load: load, shape: shape, shapeJinxes: shapeJinxes, toCharacter: toCharacter, fromHomebrew: fromHomebrew,
    parseScript: parseScript, parseSetup: parseSetup, guessIcon: guessIcon, normId: normId, search: search, anchor: anchor, clean: clean,
    reset: function () { cached = null; } };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.CT_CATALOG = API;
})(typeof window !== 'undefined' ? window : globalThis);
