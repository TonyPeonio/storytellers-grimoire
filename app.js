/* Storyteller's Grimoire: interface. State lives in S (saved) and U (this visit only). */
(function () {
  'use strict';
  const D = window.CT_DATA, E = window.CT_ENGINE, CAT = window.CT_CATALOG;
  const KEY = 'grimoire.v1';
  const TEXT_SIZES = { normal: '100%', large: '112.5%', larger: '125%' };
  const VERSION = '2026-12-24 a';
  const rng = Math.random;
  const $ = (sel) => document.querySelector(sel);

  let S = null;
  const U = { cat: { state: 'idle', q: '', team: 'all', data: null, msg: '', exact: false }, sheet: null, card: null, info: null, tv: null, nom: null, scriptTab: 'chars', reveal: false, remote: null,
    timer: { dur: 300, left: 300, end: null, rang: false } };
  let undoStack = [];
  let hadLocal = false, touched = false, started = false;

  // ---------- problem log: what went wrong, for a report the Storyteller can copy ----------
  let errLog = [];
  const recent = [];
  try { errLog = JSON.parse(localStorage.getItem(KEY + '.errors') || '[]') || []; } catch (e) { errLog = []; }
  function noteError(where, err) {
    const g = S && S.game;
    errLog.push({ at: new Date().toISOString(), version: VERSION, where: where, message: String((err && err.message) || err),
      stack: String((err && err.stack) || '').split('\n').slice(0, 6).join('\n'), recent: recent.slice(-14),
      phase: g ? g.phase : 'setup', night: g ? g.nightNum : 0, step: g && g.night ? g.night.stepId : null });
    errLog = errLog.slice(-10);
    try { localStorage.setItem(KEY + '.errors', JSON.stringify(errLog)); } catch (e) { /* storage may be unavailable */ }
  }
  window.addEventListener('error', (ev) => noteError('page', ev.error || ev.message));
  window.addEventListener('unhandledrejection', (ev) => noteError('promise', ev.reason));

  // ---------- helpers ----------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const G = () => S.game;
  const ctx = () => S.game || { custom: S.setup.custom };
  const C = (id) => E.ch(ctx(), id) || { id: id, name: 'Unknown', team: 'townsfolk', icon: '?', ability: '' };
  const cname = (id) => C(id).name;
  const P = (pid) => E.P(G(), pid);
  const seatNo = (pid) => E.seatOf(G(), pid) + 1;
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
  const listAnd = (arr) => arr.length <= 1 ? arr.join('') : arr.slice(0, -1).join(', ') + ' and ' + arr[arr.length - 1];
  const teamName = (t) => D.TEAMS[t].name;

  function fresh() {
    return { v: 1, savedAt: 0, setup: E.defaultSetup(), game: null, known: [], history: [], ui: { tab: 'setup', townView: 'st', text: 'normal', tipSeen: false } };
  }
  // ---------- loading: repair what can be repaired, refuse what cannot be played ----------
  const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const str = (x, max) => (typeof x === 'string' ? x.slice(0, max || 400) : '');
  const TEAM_NAMES = ['townsfolk', 'outsider', 'minion', 'demon'];
  const MARK_KINDS = ['poisoned', 'drunk', 'protected', 'cursed', 'redherring', 'custom'];
  /* Characters the Storyteller added: keep the well-formed ones, with every field the right type. */
  function soundCustom(list) {
    const seen = {};
    return (Array.isArray(list) ? list : []).filter((c) => isObj(c) && typeof c.id === 'string' && /^x_[A-Za-z0-9_]+$/.test(c.id) && !seen[c.id] && str(c.name).trim() && TEAM_NAMES.indexOf(c.team) >= 0 && (seen[c.id] = true)).map((c) => {
      const out = { id: c.id, name: str(c.name, 40), team: c.team, icon: str(c.icon, 8) || '⭐', ability: str(c.ability, 400), first: !!c.first, other: !!c.other,
        when: c.when === 'early' ? 'early' : 'late', outsiderMod: Math.max(-2, Math.min(2, Number(c.outsiderMod) | 0)), setupByHand: !!c.setupByHand,
        reminders: (Array.isArray(c.reminders) ? c.reminders : []).filter((r) => typeof r === 'string' && r).slice(0, 8).map((r) => r.slice(0, 40)) };
      if (c.from === 'online' || c.from === 'script') out.from = c.from;
      if (typeof c.afterFirst === 'string') { out.afterFirst = c.afterFirst; out.nFirst = Number(c.nFirst) || 0; }
      if (typeof c.afterOther === 'string') { out.afterOther = c.afterOther; out.nOther = Number(c.nOther) || 0; }
      if (str(c.firstNote)) out.firstNote = str(c.firstNote, 700);
      if (str(c.otherNote)) out.otherNote = str(c.otherNote, 700);
      return out;
    });
  }
  const soundJinxes = (list) => (Array.isArray(list) ? list : []).filter((j) => isObj(j) && typeof j.a === 'string' && typeof j.b === 'string' && str(j.text)).map((j) => ({ a: j.a, b: j.b, text: str(j.text, 500) }));
  /* Fill in anything a saved game might lack, and refuse one that cannot be played. */
  function soundGame(g) {
    try {
      if (!isObj(g) || !Array.isArray(g.players) || g.players.length < 1 || ['review', 'reveal', 'night', 'day', 'over'].indexOf(g.phase) < 0) return false;
      g.custom = soundCustom(g.custom);
      const ids = {};
      const known = (id) => typeof id === 'string' && !!E.ch(g, id);
      g.players.forEach((p) => {
        if (!isObj(p) || typeof p.id !== 'string' || !p.id || ids[p.id] || typeof p.name !== 'string' || !known(p.char)) throw new Error('bad player');
        ids[p.id] = true;
        p.name = p.name.slice(0, 40) || 'Player';
        p.reminders = (Array.isArray(p.reminders) ? p.reminders : []).filter(isObj).map((r) => ({ id: str(r.id) || E.uid('r'), kind: MARK_KINDS.indexOf(r.kind) >= 0 ? r.kind : 'custom',
          src: str(r.src) || 'st', by: typeof r.by === 'string' ? r.by : null, text: str(r.text, 60) || 'Reminder', exp: typeof r.exp === 'number' || r.exp === 'dawn' ? r.exp : null }));
        p.used = isObj(p.used) ? p.used : {};
        p.notes = str(p.notes, 2000);
        p.shown = (Array.isArray(p.shown) ? p.shown : []).filter((e) => isObj(e) && known(e.step) && str(e.text)).map((e) => ({ n: e.n | 0, step: e.step, text: str(e.text, 300) }));
        if (typeof p.alive !== 'boolean') p.alive = true;
        if (typeof p.ghostVote !== 'boolean') p.ghostVote = true;
        if (p.align !== 'good' && p.align !== 'evil') p.align = E.alignOfChar(g, p.char);
        if (!known(p.believes)) p.believes = null;
        p.needsTold = !!p.needsTold;
        p.died = isObj(p.died) ? p.died : null;
      });
      const pid = (id) => typeof id === 'string' && !!ids[id];
      const chars = (list) => (Array.isArray(list) ? list : []).filter(known);
      g.count = g.players.length;
      if (!D.DIST[g.count]) return false;
      g.id = str(g.id) || E.uid('g');
      g.scriptIds = chars(g.scriptIds); g.bluffs = chars(g.bluffs).slice(0, 3);
      if (Array.isArray(g.sheetDecoys)) g.sheetDecoys = chars(g.sheetDecoys);
      if (g.sheetCore !== undefined) g.sheetCore = chars(g.sheetCore);
      if (g.sheetMode !== 'full' && g.sheetMode !== 'compact') delete g.sheetMode;
      g.style = E.cleanStyle(g.style);
      g.rules = isObj(g.rules) ? { evilMeet: !!g.rules.evilMeet, demonFrom: g.rules.demonFrom === 3 ? 3 : 2, smallTune: !!g.rules.smallTune } : { evilMeet: false, demonFrom: 2, smallTune: false };
      g.jinxes = soundJinxes(g.jinxes).filter((j) => known(j.a) && known(j.b));
      g.log = (Array.isArray(g.log) ? g.log : []).filter((l) => isObj(l) && str(l.text)).map((l) => ({ when: str(l.when, 20) || 'Earlier', text: str(l.text, 400) })).slice(-400);
      g.flags = { fangJumped: !!(g.flags && g.flags.fangJumped), nunSpent: !!(g.flags && g.flags.nunSpent), sabUsed: !!(g.flags && g.flags.sabUsed) };
      g.lastNightDeaths = (Array.isArray(g.lastNightDeaths) ? g.lastNightDeaths : []).filter(pid);
      g.lastExecuted = isObj(g.lastExecuted) && pid(g.lastExecuted.pid) && known(g.lastExecuted.char) ? { pid: g.lastExecuted.pid, char: g.lastExecuted.char, dayNum: g.lastExecuted.dayNum | 0 } : null;
      g.nightNum = Math.max(0, g.nightNum | 0); g.dayNum = Math.max(0, g.dayNum | 0); g.revealIdx = Math.max(0, g.revealIdx | 0);
      g.pendingWin = isObj(g.pendingWin) && (g.pendingWin.team === 'good' || g.pendingWin.team === 'evil') ? { team: g.pendingWin.team, reason: str(g.pendingWin.reason) } : null;
      g.winner = g.winner === 'good' || g.winner === 'evil' ? g.winner : null;
      g.winReason = str(g.winReason);
      if (g.phase === 'over' && !g.winner) return false;
      if ((g.phase === 'night' || g.phase === 'day') && g.nightNum < 1) return false;
      if (g.phase === 'night' || (g.phase === 'over' && isObj(g.night))) {
        if (!isObj(g.night)) return false;
        const n = g.night, picks = {};
        Object.keys(isObj(n.picks) ? n.picks : {}).forEach((k) => {
          const st = n.picks[k];
          if (!isObj(st)) return;
          st.sel = (Array.isArray(st.sel) ? st.sel : []).filter(pid).slice(0, 2);
          ['show', 'good', 'evil'].forEach((f) => { if (st[f] !== undefined && !known(st[f])) delete st[f]; });
          if (st.actor !== undefined && !pid(st.actor)) delete st.actor;
          if (st.text !== undefined) st.text = str(st.text);
          if (st.val !== undefined) st.val = Math.max(0, st.val | 0);
          picks[k] = st;
        });
        n.picks = picks; n.done = isObj(n.done) ? n.done : {}; n.deaths = (Array.isArray(n.deaths) ? n.deaths : []).filter(pid); n.num = g.nightNum;
        if (typeof n.stepId !== 'string' || E.nightOrder(g).indexOf(n.stepId) < 0) n.stepId = 'dusk';
        if (g.phase === 'night') g.day = null;
      } else if (g.night !== null && g.night !== undefined) g.night = null;
      if (g.phase === 'day' || (g.phase === 'over' && isObj(g.day))) {
        if (!isObj(g.day)) return false;
        const d = g.day;
        d.noms = (Array.isArray(d.noms) ? d.noms : []).filter((m) => isObj(m) && pid(m.by) && pid(m.on)).map((m) => ({ id: str(m.id) || E.uid('n'), by: m.by, on: m.on,
          voters: Array.isArray(m.voters) ? m.voters.filter(pid) : null, count: typeof m.count === 'number' ? m.count : null,
          result: ['open', 'block', 'tie', 'fail', 'cancelled', 'nun'].indexOf(m.result) >= 0 ? m.result : 'cancelled' }));
        d.noms.forEach((m) => { if (m.result !== 'open' && m.result !== 'cancelled' && m.result !== 'nun' && m.count === null) m.result = 'cancelled'; });
        d.high = Math.max(0, d.high | 0);
        d.block = isObj(d.block) && pid(d.block.pid) && typeof d.block.votes === 'number' ? { pid: d.block.pid, votes: d.block.votes } : null;
        d.ended = !!d.ended;
        d.executed = pid(d.executed) ? d.executed : null;
        d.execDied = pid(d.execDied) ? d.execDied : (d.execDied === undefined ? undefined : null);
        if (d.execDied === undefined) delete d.execDied;
        d.num = g.dayNum;
      } else if (g.day) g.day = null;
      // A game dealt before the app kept a per-game character list plays with the whole script.
      if (!g.sheetDecoys) { g.sheetDecoys = []; g.sheetMode = 'full'; }
      return true;
    } catch (e) { return false; }
  }
  function normalizeInner(s) {
    const f = fresh();
    if (!isObj(s) || s.v !== 1) return f;
    const su = isObj(s.setup) ? s.setup : {};
    const names = (Array.isArray(su.names) ? su.names : []).map((n) => str(n, 20));
    const custom = soundCustom(su.custom);
    const script = Object.assign({}, f.setup.script);
    if (isObj(su.script)) Object.keys(su.script).forEach((k) => { if ((script[k] !== undefined || custom.some((c) => c.id === k)) && typeof su.script[k] === 'boolean') script[k] = su.script[k]; });
    const setup = { count: Math.max(D.MIN_PLAYERS, Math.min(D.MAX_PLAYERS, (su.count | 0) || 8)), names: (Array.isArray(su.names) ? names : f.setup.names).slice(0, D.MAX_PLAYERS),
      script: script, custom: custom, style: E.cleanStyle(su.style), small: E.cleanSmall(su.small), jinxes: soundJinxes(su.jinxes) };
    while (setup.names.length < D.MAX_PLAYERS) setup.names.push('');
    const ui = isObj(s.ui) ? s.ui : {};
    const out = { v: 1, savedAt: Number(s.savedAt) || 0, setup: setup, game: null,
      known: (Array.isArray(s.known) ? s.known : []).filter((n) => typeof n === 'string' && n).map((n) => n.slice(0, 20)).slice(0, 80),
      history: (Array.isArray(s.history) ? s.history : []).filter((h) => isObj(h) && Array.isArray(h.players) && (h.winner === 'good' || h.winner === 'evil'))
        .map((h) => ({ at: Number(h.at) || 0, id: str(h.id), winner: h.winner, reason: str(h.reason), nights: h.nights | 0, count: h.players.length,
          players: h.players.filter(isObj).map((p) => ({ name: str(p.name, 40), char: str(p.char, 40), team: TEAM_NAMES.indexOf(p.team) >= 0 ? p.team : 'townsfolk', believes: str(p.believes, 40), alive: !!p.alive })) })).slice(0, 30),
      ui: { tab: str(ui.tab, 20) || 'setup', townView: ui.townView === 'pub' ? 'pub' : 'st', text: TEXT_SIZES[ui.text] !== undefined ? ui.text : 'normal', tipSeen: !!ui.tipSeen } };
    if (s.game && soundGame(s.game)) out.game = s.game;
    return out;
  }
  /* Whatever was saved, the app must open. A save that cannot be read at all gives a clean start. */
  function normalize(s) {
    try { return normalizeInner(s); }
    catch (e) { noteError('load', e); return fresh(); }
  }

  // ---------- persistence ----------
  let saveWarned = false;
  function saveLocal() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); }
    catch (e) {
      // Private browsing or a full phone: say so once, since nothing else would show it.
      if (!saveWarned && !window.claude) { saveWarned = true; setTimeout(() => toast('This phone is not letting the app save. Keep this page open, and use Menu, Back up, to copy your game.'), 50); }
    }
    try { localStorage.setItem(KEY + '.undo', JSON.stringify(undoStack.slice(-25))); } catch (e) { /* too large or unavailable */ }
  }
  function save() {
    S.savedAt = Date.now();
    touched = true;
    saveLocal();
    scheduleCloud();
  }
  function readUndo() {
    try { const u = JSON.parse(localStorage.getItem(KEY + '.undo') || '[]'); return Array.isArray(u) ? u.filter((x) => typeof x === 'string').slice(-40) : []; }
    catch (e) { return []; }
  }
  function loadLocal() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      undoStack = readUndo();
      return s;
    } catch (e) { return null; }
  }

  /* Cloud copy of the save, private to the signed-in viewer. Best effort: the app works without it. */
  const cloud = { ref: null, ready: false, writing: false, dirty: false, timer: null, hold: false };
  async function initCloud() {
    try {
      if (!window.claude || typeof window.claude.use !== 'function') return;
      const both = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      const db = both[0], user = both[1];
      if (!db || !user) return;
      const id = await user.id();
      if (!id) return;
      cloud.ref = db.doc('data/users/' + id + '/save');
      readCloud(0);
    } catch (e) { /* no cloud copy this visit */ }
  }
  function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), ms);
      promise.then((v) => { clearTimeout(t); resolve(v); }, (err) => { clearTimeout(t); reject(err); });
    });
  }
  async function readCloud(attempt) {
    try {
      const snap = await withTimeout(cloud.ref.get(), 10000);
      if (!snap.exists && snap.metadata && snap.metadata.fromCache) throw new Error('unconfirmed');
      if (snap.exists) {
        const d = snap.data();
        let remote = null;
        try { remote = JSON.parse(d.json); } catch (e) { remote = null; }
        if (remote && remote.v === 1) offerRemote(remote);
      }
      cloud.ready = true;
      if (cloud.dirty) scheduleCloud();
    } catch (e) {
      if (attempt < 20) setTimeout(() => readCloud(attempt + 1), 15000);
    }
  }
  function offerRemote(remote) {
    if (!hadLocal && !touched) {
      S = normalize(remote);
      saveLocal();
      softRender();
      if (S.game) toast('Picked up your saved game.');
    } else if (remote.game && (remote.savedAt || 0) > (S.savedAt || 0) + 5000) {
      U.remote = remote; cloud.hold = true;
      softRender();
    } else if (remote.game && !hadLocal && !S.game) {
      U.remote = remote; cloud.hold = true;
      softRender();
    }
  }
  function scheduleCloud() {
    cloud.dirty = true;
    if (!cloud.ready || cloud.hold || !cloud.ref) return;
    clearTimeout(cloud.timer);
    cloud.timer = setTimeout(pushCloud, 2000);
  }
  async function pushCloud() {
    if (cloud.writing) { scheduleCloud(); return; }
    cloud.writing = true; cloud.dirty = false;
    try {
      await cloud.ref.set({ v: 1, savedAt: S.savedAt, json: JSON.stringify(S) });
    } catch (e) {
      const code = e && e.code;
      if (code === 'revoked' || code === 'not_granted' || code === 'invalid_argument' || code === 'quota_exceeded') cloud.ready = false;
    }
    cloud.writing = false;
    if (cloud.dirty) scheduleCloud();
  }

  // ---------- state changes ----------
  function pushUndo() {
    undoStack.push(JSON.stringify({ game: S.game, tab: S.ui.tab }));
    if (undoStack.length > 40) undoStack.shift();
  }
  /* A step the Storyteller might want to take back. */
  function commit(fn) { pushUndo(); fn(); save(); render(); }
  /* A small change (a selection, a page turn) that is not worth an undo entry. */
  function mutate(fn) { fn(); save(); render(); }
  function undo() {
    const raw = undoStack.pop();
    if (!raw) { toast('Nothing to undo.'); return; }
    let prev = null;
    try { prev = JSON.parse(raw); } catch (e) { prev = null; }
    if (!isObj(prev) || (prev.game && !soundGame(prev.game))) { toast('That earlier step could not be read, so it was skipped.'); render(); return; }
    S.game = prev.game || null; S.ui.tab = str(prev.tab, 20) || 'setup';
    U.sheet = null; U.nom = null; U.card = null; U.reveal = false; U.info = null; U.tv = null;
    save(); render(); renderInfo(); renderTv(); toast('Undone.');
  }
  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.textContent = ''; }, 2600);
  }

  // ---------- small view pieces ----------
  function disc(charId, cls) {
    const c = C(charId);
    return `<span class="disc ${cls || ''} t-${c.team}"><span class="ico">${esc(c.icon)}</span></span>`;
  }
  function teamPill(team) { return `<span class="pill c-${team}">${teamName(team)}</span>`; }
  function pk(stepId) {
    const n = G().night;
    if (!n.picks[stepId]) n.picks[stepId] = { sel: [] };
    return n.picks[stepId];
  }
  function peek(stepId) { const n = G().night; return (n && n.picks[stepId]) || { sel: [] }; }
  function picksGrid(stepId, opt) {
    opt = opt || {};
    const st = peek(stepId), g = G();
    return `<div class="picks">${g.players.map((p, i) => {
      const off = (opt.exclude || []).indexOf(p.id) >= 0 || (opt.aliveOnly && !p.alive);
      const on = st.sel.indexOf(p.id) >= 0;
      return `<button class="pk ${on ? 'on' : ''} ${p.alive ? '' : 'dead'}" ${off ? 'disabled' : ''} data-act="pick" data-step="${esc(stepId)}" data-pid="${p.id}" data-max="${opt.max || 1}" aria-pressed="${on}"><span class="s">${i + 1}</span><span class="n">${esc(p.name)}</span>${p.alive ? '' : '<span class="x">dead</span>'}</button>`;
    }).join('')}</div>`;
  }
  function charSelect(id, value, teams, act) {
    const g = ctx();
    const by = E.scriptByTeam(g, listIds());
    return `<select id="${id}" data-change="${act}">${teams.map((t) => `<optgroup label="${D.TEAMS[t].plural}">${by[t].map((cid) => `<option value="${esc(cid)}" ${cid === value ? 'selected' : ''}>${esc(cname(cid))}</option>`).join('')}</optgroup>`).join('')}</select>`;
  }
  const ALL_TEAMS = ['townsfolk', 'outsider', 'minion', 'demon'];
  /* The characters to offer and talk about: the game's own list once one is dealt, else the script being set up. */
  const listIds = () => (G() ? E.gameList(G()) : E.scriptIds(S.setup));
  const onList = (id) => listIds().indexOf(id) >= 0;
  const inPlayNow = (id) => !!G() && G().players.some((p) => p.char === id || (p.char === 'drunk' && p.believes === id));
  function impairTags(p) {
    const g = G(), tags = [];
    if (p.char === 'drunk') tags.push(`<span class="tag warn">${lk('The Drunk, thinks they are the ' + cname(p.believes))}</span>`);
    E.impairReasons(g, p).forEach((r) => { if (r !== 'is the Drunk') tags.push(`<span class="tag bad">${esc(r.replace(/^is /, ''))}</span>`); });
    if (!p.alive) tags.push('<span class="tag">dead</span>');
    return tags.join('');
  }
  function actor(p, charId) {
    return `<div class="actor">${disc(charId || E.actsAs(p), 'md')}<div class="grow"><div class="who">${esc(p.name)}</div>
      <div class="small muted">Seat ${seatNo(p.id)} · ${cl(charId || E.actsAs(p))}</div><div class="tags">${impairTags(p)}</div></div></div>`;
  }
  function impairNote(p) {
    const g = G();
    if (!E.impaired(g, p)) return '';
    const why = p.char === 'drunk' ? 'they are really the Drunk' : 'they ' + E.impairReasons(g, p).map((r) => r.replace(/^is /, 'are ')).join(' and ');
    return `<p class="note warn">This ability is not working: ${lk(why)}. Run the step as usual so nothing looks odd. What you show them may be false, and usually should be.</p>`;
  }
  /* A character name the Storyteller can tap for a reminder of what it does. */
  function cl(id, label) {
    return `<button class="clink c-${C(id).team}" data-act="char-info" data-char="${esc(id)}">${esc(label || cname(id))}</button>`;
  }
  let nameRe = null, nameKey = '', nameMap = {};
  /* Turns every character name inside already-escaped, tag-free text into a tappable reminder. */
  function linkNames(safe) {
    const taken = G() ? G().players.map((p) => p.name.toLowerCase()) : [];
    const all = D.CHARACTERS.concat(ctx().custom || []).filter((c) => c.name && taken.indexOf(c.name.toLowerCase()) < 0);
    const key = all.map((c) => c.id + ':' + c.name).join('|');
    if (!all.length) return safe;
    if (key !== nameKey) {
      nameKey = key; nameMap = {};
      const names = all.map((c) => { const n = esc(c.name); nameMap[n] = c.id; return n; }).sort((a, b) => b.length - a.length);
      nameRe = new RegExp('(^|[^A-Za-z0-9])(' + names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?![A-Za-z0-9])', 'g');
    }
    return safe.replace(nameRe, (m, pre, name) => `${pre}<button class="clink" data-act="char-info" data-char="${esc(nameMap[name])}">${name}</button>`);
  }
  const lk = (t) => linkNames(esc(t));
  function wakeText(c) {
    const special = { ravenkeeper: 'Wakes only on a night they are killed.', undertaker: 'Wakes on any night after an execution, except the first.', seamstress: 'Wakes each night until the ability has been used.' };
    if (special[c.id]) return special[c.id];
    const first = c.id.indexOf('x_') === 0 ? !!c.first : D.FIRST_NIGHT.indexOf(c.id) >= 0;
    const other = c.id.indexOf('x_') === 0 ? !!c.other : D.OTHER_NIGHTS.indexOf(c.id) >= 0;
    return first && other ? 'Wakes every night.' : other ? 'Wakes every night except the first.' : first ? 'Wakes on the first night only.' : 'Does not wake at night.';
  }
  const say = (t) => `<p class="say">${t}</p>`;
  const todo = (t) => `<p class="do">${t}</p>`;

  // ---------- tabs & frame ----------
  function tabsFor() {
    const g = G();
    if (!g) return [['setup', 'Setup'], ['script', 'Script']];
    if (g.phase === 'review') return [['deal', 'The deal'], ['script', 'Script']];
    if (g.phase === 'reveal') return [];
    const label = g.phase === 'night' ? 'Night ' + g.nightNum : g.phase === 'day' ? 'Day ' + g.dayNum : 'Result';
    return [['town', 'Town'], ['phase', label], ['script', 'Script'], ['log', 'Log']];
  }
  function currentTab() {
    const tabs = tabsFor().map((t) => t[0]);
    if (!tabs.length) return 'reveal';
    if (tabs.indexOf(S.ui.tab) < 0) S.ui.tab = tabs.indexOf('phase') >= 0 ? 'phase' : tabs[0];
    return S.ui.tab;
  }
  function phasePill() {
    const g = G();
    if (!g) return '<span class="phase">Setup</span>';
    if (g.phase === 'night') return `<span class="phase night">Night ${g.nightNum}</span>`;
    if (g.phase === 'day') return `<span class="phase day">Day ${g.dayNum}</span>`;
    if (g.phase === 'over') return '<span class="phase over">Game over</span>';
    if (g.phase === 'reveal') return '<span class="phase">Handing out</span>';
    return '<span class="phase">The deal</span>';
  }

  let lastView = '', lastSheet = '';
  function render() {
    if (!S) return;
    document.documentElement.style.fontSize = TEXT_SIZES[S.ui.text] || '100%';
    const tab = currentTab();
    const g = G();
    const hidden = g && g.phase === 'reveal';
    $('#top').innerHTML = `<span class="brand">Grimoire</span>${phasePill()}<span class="top-sp"></span>` +
      (hidden ? '' : `<button class="icon-btn" data-act="undo" aria-label="Undo last action" ${undoStack.length ? '' : 'disabled'}>↶</button>
       <button class="icon-btn" data-act="menu" aria-label="Menu">☰</button>`);
    const tabs = tabsFor();
    $('#tabs').style.display = tabs.length ? '' : 'none';
    $('#tabs').innerHTML = tabs.map((t) => `<button class="tab ${t[0] === tab ? 'on' : ''}" data-act="tab" data-t="${t[0]}">${esc(t[1])}</button>`).join('');

    const main = $('#main');
    const key = tab + ':' + (g ? g.phase + (g.night ? g.night.stepId : '') : '') + ':' + (tab === 'script' ? U.scriptTab : '');
    const keep = key === lastView ? main.scrollTop : 0;
    let body = '';
    if (tab === 'setup') body = vSetup();
    else if (tab === 'deal') body = vDeal();
    else if (tab === 'reveal') body = vReveal();
    else if (tab === 'town') body = vTown();
    else if (tab === 'phase') body = g.phase === 'night' ? vNight() : g.phase === 'day' ? vDay() : vOver();
    else if (tab === 'script') body = vScript();
    else if (tab === 'log') body = vLog();
    main.innerHTML = (hidden ? '' : banners()) + body;
    main.scrollTop = keep;
    lastView = key;
    if (tab === 'phase' && g && g.phase === 'night') {
      const on = main.querySelector('.stp.on');
      if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
    renderSheet();
    renderCard();
    tickTimer();
  }
  /* For callers outside a tap (start-up, timers, resizes): never let a drawing fault take the app down. */
  function safeRender() {
    try { render(); }
    catch (e) { noteError('render', e); crashScreen(); }
  }
  function crashScreen() {
    try {
      U.sheet = null; U.card = null; U.info = null; U.tv = null; U.nom = null;
      ['#sheet-layer', '#card-layer', '#info-layer', '#tv-layer'].forEach((id) => { $(id).innerHTML = ''; });
      $('#tabs').style.display = 'none';
      $('#main').innerHTML = `<div class="banner evil"><p class="eyebrow">Something went wrong</p><h3>This screen could not be shown</h3>
        <p>Your game is still saved. Undo usually gets you past it. If it keeps happening, copy the report and send it to whoever looks after this app.</p>
        <div class="stack"><button class="btn primary block" data-act="undo" ${undoStack.length ? '' : 'disabled'}>Undo the last step</button>
        <button class="btn block" data-act="report-open">Copy a problem report</button>
        <button class="btn block" data-act="backup-open">Back up this game</button>
        <button class="btn block danger" data-act="abandon">Abandon this game and start over</button></div></div>`;
    } catch (e) { /* nothing more to try */ }
  }
  function softRender() {
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { setTimeout(softRender, 1200); return; }
    safeRender();
  }
  function banners() {
    const g = G();
    let out = '';
    if (U.remote) {
      out += `<div class="banner"><b>A newer saved game was found from another device.</b>
        <div class="btns"><button class="btn primary sm" data-act="remote-load">Load it</button><button class="btn sm" data-act="remote-skip">Keep this one</button></div></div>`;
    }
    if (g && g.pendingWin && g.phase !== 'over') {
      const w = g.pendingWin;
      out += `<div class="banner ${w.team}"><p class="eyebrow">The game looks finished</p><h3>${w.team === 'good' ? 'Good wins?' : 'Evil wins?'}</h3><p>${lk(w.reason)}</p>
        <div class="btns"><button class="btn primary" data-act="win-yes">End the game: ${w.team === 'good' ? 'good' : 'evil'} wins</button><button class="btn" data-act="win-no">Keep playing</button></div></div>`;
    }
    return out;
  }

  // ---------- setup ----------
  function distGrid(arr, exp) {
    return `<div class="dist">${ALL_TEAMS.map((t, i) => `<div class="c-${t}"><b class="num">${arr[i]}${exp && exp[i] !== arr[i] ? '<small class="c-warn"> /' + exp[i] + '</small>' : ''}</b><span>${arr[i] === 1 ? D.TEAMS[t].name : D.TEAMS[t].plural}</span></div>`).join('')}</div>`;
  }
  const LENGTH_NOTES = {
    short: 'Leans towards extra deaths and decisive answers, so the game moves fast.',
    standard: 'No lean on pace: every character is as likely as the next.',
    long: 'Leans towards protection, survival and reasons to hold back an execution, so fewer players die each day.'
  };
  const FEEL_NOTES = {
    any: 'No lean on complexity.',
    simple: 'Leans towards characters that are easy to play and to run. Good with new players.',
    murky: 'Leans towards drunkenness, poison and false information.'
  };
  function styleCard() {
    const st = S.setup, style = E.cleanStyle(st.style), ids = E.scriptIds(st), g = { custom: st.custom };
    const rules = E.rulesFor(st), est = E.estimate(st.count, style, rules);
    const seg = (k, label) => `<div class="seg" role="group" aria-label="${label}">${Object.keys(D.STYLES[k]).map((v) => `<button class="${style[k] === v ? 'on' : ''}" data-act="style-set" data-k="${k}" data-v="${v}" aria-pressed="${style[k] === v}">${D.STYLES[k][v].name}</button>`).join('')}</div>`;
    const ranked = ids.map((id) => [id, E.styleWeight(g, id, style, rules.smallTune)]);
    const more = ranked.filter((x) => x[1] >= 1.9).sort((a, b) => b[1] - a[1]).slice(0, 7).map((x) => cl(x[0]));
    const less = ranked.filter((x) => x[1] <= 0.55).sort((a, b) => a[1] - b[1]).slice(0, 7).map((x) => cl(x[0]));
    const span = (a, b, unit) => a === b ? 'about ' + a + ' ' + unit : a + ' to ' + b + ' ' + unit;
    return `<div class="card">
      <div><h3>Game style</h3><p class="small muted">Tilts which characters get dealt. Team sizes stay the same, and any character can still turn up.</p></div>
      <div class="stack"><span class="eyebrow">Length</span>${seg('length', 'Game length')}<p class="small muted" id="length-note">${LENGTH_NOTES[style.length]}</p></div>
      <div class="stack"><span class="eyebrow">Feel</span>${seg('feel', 'Game feel')}<p class="small muted" id="feel-note">${FEEL_NOTES[style.feel]}</p></div>
      ${more.length ? `<p class="small"><span class="c-ok">More likely:</span> ${more.join(', ')}</p>` : ''}
      ${less.length ? `<p class="small"><span class="c-warn">Less likely:</span> ${less.join(', ')}</p>` : ''}
      <p class="note" id="estimate">Rough guide for ${st.count} players: ${span(est.lowDays, est.highDays, 'days')}, ${span(est.lowMin, est.highMin, 'minutes')} at the table, with ${est.talk / 60} minutes of talk each day. Every group is different.</p>
    </div>`;
  }
  function smallCard() {
    const st = S.setup;
    if (st.count >= 7) return '';
    const sm = E.cleanSmall(st.small), big = sm.mode === 'big';
    const sw = (k, title, body) => `<div class="char-row"><div class="grow"><span class="t1">${title}</span><p>${linkNames(body)}</p></div>
      <button class="switch ${sm[k] ? 'on' : ''}" data-act="small-set" data-k="${k}" role="switch" aria-checked="${sm[k]}" aria-label="${title}"></button></div>`;
    const WHY = { nodashii: 'poisons most of a three-Townsfolk town', mayor: 'meets a final three almost at once', scarletwoman: 'rarely has five alive',
      drunk: 'costs the town a third of its abilities', fanggu: 'takes a Townsfolk out of an already small town', oracle: 'has few dead players to count', saboteur: 'drags a short game out' };
    const sids = E.scriptIds(st), towards = sids.filter((id) => (C(id).small || 0) >= 1).map(cname), away = sids.filter((id) => WHY[id] && (C(id).small || 0) <= -1);
    const tuneText = 'The deal leans towards characters that hold up with few players' + (towards.length ? ', such as the ' + listAnd(towards) : '') + '.' +
      (away.length ? ' It leans away from ones that swing a tiny game: ' + away.map((id) => 'the ' + cname(id) + ' ' + WHY[id]).join('; ') + '.' : '');
    const late = st.count === 6 ? 'At 6 players that makes three days ending in a final three, the same rhythm as a 7-player game.'
      : 'At 5 players the town can skip one execution and still reach a final three on day three.';
    return `<div class="card" id="small-card">
      <div><h3>Small game: ${st.count} players</h3><p class="small muted">By the standard rules a game this size is short and blind. The Minion and Demon are not told who each other are, the Demon gets no bluffs, and it is usually settled on day two.</p></div>
      <div class="seg" role="group" aria-label="Small game rules"><button class="${big ? '' : 'on'}" data-act="small-set" data-k="mode" data-v="classic" aria-pressed="${!big}">Standard rules</button><button class="${big ? 'on' : ''}" data-act="small-set" data-k="mode" data-v="big" aria-pressed="${big}">Big-game feel</button></div>
      ${big ? `<p class="note warn">Three house rules, written for this app and not playtested by the game's makers. Tell the table about the first two before you start. Switch any of them off to taste.</p>
        <div>${sw('meet', '1. The evil team meets', 'On night one the Minion and Demon learn who each other are, and the Demon is shown three characters that are safe to claim. Exactly as in a game of 7 or more.')}
        ${sw('late', '2. The Demon holds off until night 3', 'No one is attacked on night 2, so the town gets one more day and night of information before the killing starts. ' + late)}
        ${sw('tune', '3. Deal for a small town', tuneText)}</div>`
      : `<p class="small muted">Big-game feel adds three house rules that make ${st.count} players play more like a full table: the evil team meets, the Demon holds off for a night, and the deal avoids characters that swing a tiny game. Each one is explained and can be switched off.</p>`}
    </div>`;
  }
  /* On an iPhone in Safari, the app is safer and nicer from the Home Screen. Say so once. */
  /* Two players with the same name are hard to tell apart on every later screen. */
  function nameClash() {
    const seen = {}, twice = [];
    S.setup.names.slice(0, S.setup.count).forEach((n) => { const k = String(n || '').trim().toLowerCase(); if (!k) return; if (seen[k] === 1) twice.push(String(n).trim()); seen[k] = (seen[k] || 0) + 1; });
    return twice.length ? `<p class="note warn">More than one player is called ${esc(listAnd(twice))}. Give them different names so you can tell them apart later.</p>` : '';
  }
  function installTip() {
    let show = false;
    try { show = !window.claude && !S.ui.tipSeen && /iPhone|iPad|iPod/.test(navigator.userAgent) && navigator.standalone === false; } catch (e) { show = false; }
    if (!show) return '';
    return `<div class="banner" id="install-tip"><b>Put this on your Home Screen</b>
      <p class="small">Tap the Share button, then Add to Home Screen. It then opens full screen, works with no signal, and your saved names and games are safe from Safari's clean-ups.</p>
      <button class="btn sm" data-act="tip-seen">Got it</button></div>`;
  }
  function talkTimer() {
    const g = G(), sec = E.estimate(g ? g.count : S.setup.count, g ? g.style : S.setup.style).talk;
    return { dur: sec, left: sec, end: null, rang: false };
  }
  /* The discussion timer is remembered for the day it belongs to, so a reload or a locked phone does not reset it. */
  function keepTimer() {
    const g = G();
    try { localStorage.setItem(KEY + '.timer', JSON.stringify({ game: g ? g.id : '', day: g ? g.dayNum : 0, t: U.timer })); } catch (e) { /* optional */ }
  }
  function restoreTimer() {
    const g = G();
    try {
      const saved = JSON.parse(localStorage.getItem(KEY + '.timer') || 'null');
      if (g && g.phase === 'day' && saved && saved.game === g.id && saved.day === g.dayNum && saved.t && typeof saved.t.dur === 'number') { U.timer = saved.t; return; }
    } catch (e) { /* fall through */ }
    U.timer = talkTimer();
  }
  function vSetup() {
    const st = S.setup, dist = D.DIST[st.count];
    const ids = E.scriptIds(st), by = E.scriptByTeam({ custom: st.custom }, ids);
    const check = E.rollBag({ count: st.count, script: ids, custom: st.custom, rng: E.mulberry32(7) });
    let rows = '';
    for (let i = 0; i < st.count; i++) {
      rows += `<div class="li"><span class="seat">${i + 1}</span><input type="text" id="name-${i}" class="grow" data-in="name" data-i="${i}" list="known-names" value="${esc(st.names[i] || '')}" placeholder="Player ${i + 1}" maxlength="20" autocomplete="off" autocapitalize="words" enterkeyhint="next" aria-label="Name for seat ${i + 1}">
        <button class="mini" data-act="move" data-i="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
        <button class="mini" data-act="move" data-i="${i}" data-d="1" ${i === st.count - 1 ? 'disabled' : ''} aria-label="Move down">↓</button></div>`;
    }
    return `<div><p class="eyebrow">New game</p><h2>Who is at the table tonight?</h2></div>
    ${installTip()}
    <datalist id="known-names">${S.known.map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
    <div class="card">
      <div class="row"><div class="grow"><h3>Players</h3><p class="small muted">5 to 15, not counting you.</p></div>
        <div class="stepper"><button data-act="count" data-d="-1" aria-label="One fewer player" ${st.count <= D.MIN_PLAYERS ? 'disabled' : ''}>−</button><span class="val num" id="count-val">${st.count}</span><button data-act="count" data-d="1" aria-label="One more player" ${st.count >= D.MAX_PLAYERS ? 'disabled' : ''}>+</button></div></div>
      ${distGrid(dist)}
      <p class="note">${st.count < 7 && !E.rulesFor(st).evilMeet ? 'With 5 or 6 players, the Minion and Demon are not told who each other are, and the Demon gets no bluffs.' : 'On the first night the evil team learns who each other are, and the Demon is shown three characters that are safe to claim.'}
      ${ids.indexOf('fanggu') >= 0 ? ' If the Fang Gu is drawn, one Townsfolk is swapped for an extra Outsider.' : ''}</p>
    </div>
    ${smallCard()}
    ${styleCard()}
    <div class="card">
      <div><h3>Seating</h3><p class="small muted">Seat 1 can be anyone. Carry on clockwise around the circle.</p></div>
      <div class="list">${rows}</div>
      <div id="name-clash">${nameClash()}</div>
      <div class="btns"><button class="btn sm" data-act="names-open">Type or paste a list</button><button class="btn sm" data-act="shuffle-seats">Shuffle the seating</button></div>
    </div>
    <div class="card">
      <div class="row"><div class="grow"><h3>Script</h3><p class="small muted">${plural(ids.length, 'character')} to draw from</p></div><button class="btn sm" data-act="edit-script">View and edit</button></div>
      ${distGrid(ALL_TEAMS.map((t) => by[t].length))}
      ${check.error ? `<p class="note bad">${esc(check.error)}</p>` : ''}
    </div>
    <div class="foot"><button class="btn primary" data-act="deal" ${check.error ? 'disabled' : ''}>Deal the characters</button></div>`;
  }

  // ---------- the deal (review) ----------
  function playerLine(p) {
    const g = G(), c = C(p.char), bits = [];
    if (p.char === 'drunk') bits.push('thinks they are the ' + cname(p.believes));
    if (E.hasMark(p, 'redherring')) bits.push('red herring');
    return `<span class="t1">${esc(p.name)}</span><span class="t2">${cl(c.id)}${bits.length ? ' · ' + lk(bits.join(' · ')) : ''}</span>`;
  }
  function vDeal() {
    const g = G(), exp = E.expectedCounts(g), act = E.actualCounts(g), warn = E.validateSetup(g);
    const herring = g.players.filter((p) => E.hasMark(p, 'redherring'))[0];
    const drunk = g.players.filter((p) => p.char === 'drunk')[0];
    const hasFT = g.players.some((p) => p.char === 'fortuneteller');
    return `<div><p class="eyebrow">For your eyes only</p><h2>The deal</h2></div>
    <div class="card">${distGrid(ALL_TEAMS.map((t) => act[t]), ALL_TEAMS.map((t) => exp[t]))}
      ${warn.map((w) => `<p class="note warn">${esc(w)}</p>`).join('')}
      ${g.players.map((q) => C(q.char)).filter((c) => c.setupByHand).map((c) => `<p class="note warn">${esc(c.name)} changes how the game is set up in a way the app cannot apply by itself. Read its ability and adjust the deal by hand if needed.</p>`).join('')}
      <div class="list">${g.players.map((p, i) => `<div class="li tap" role="button" tabindex="0" data-act="sheet-char" data-pid="${p.id}"><span class="seat">${i + 1}</span>${disc(p.char, 'sm')}<span class="grow stack" style="gap:1px">${playerLine(p)}</span><span class="chev">swap ›</span></div>`).join('')}</div>
      <p class="small muted">Tap a character's name to see what it does. Tap anywhere else on a row to swap that player's character by hand.</p>
      ${E.dealNotes(g).length ? `<div class="stack" id="deal-notes"><span class="eyebrow">Worth knowing about this deal</span>${E.dealNotes(g).map((t) => `<p class="note">${lk(t)}</p>`).join('')}</div>` : ''}
      <div class="btns"><button class="btn sm" data-act="reroll">Deal again</button><button class="btn sm" data-act="reseat">Same characters, new seats</button></div>
      <p class="small muted" id="deal-style">Game style: ${D.STYLES.length[E.cleanStyle(g.style).length].name.toLowerCase()} length, ${D.STYLES.feel[E.cleanStyle(g.style).feel].name.toLowerCase()} feel. Dealing again keeps to it.</p>
    </div>
    <div class="card"><h3>Extras the app set up</h3>
      <div class="list">
      ${E.evilMeets(g) ? `<div class="li" style="align-items:flex-start"><span class="grow stack" style="gap:6px"><span class="t1">Demon bluffs</span><span class="t2">Three good characters that are not in play. The Demon sees these on night one.</span>
        <span class="stack" style="gap:4px">${g.bluffs.map((b, i) => `<span class="row">${disc(b, 'sm')}<span class="grow">${cl(b)}</span><button class="btn sm" data-act="sheet-bluff" data-i="${i}">Change</button></span>`).join('') || '<span class="muted small">None available</span>'}</span></span></div>`
      : '<div class="li"><span class="grow"><span class="t1">No Demon bluffs</span><br><span class="t2">Games of 5 or 6 skip them.</span></span></div>'}
      ${hasFT ? `<button class="li" data-act="sheet-herring"><span class="grow stack" style="gap:1px"><span class="t1">Fortune Teller's red herring</span><span class="t2">${herring ? esc(herring.name) + ' reads as a Demon to the Fortune Teller' : 'Not set'}</span></span><span class="chev">›</span></button>` : ''}
      ${drunk ? `<div class="li tap" role="button" tabindex="0" data-act="sheet-believes" data-pid="${drunk.id}"><span class="grow stack" style="gap:1px"><span class="t1">The Drunk's false character</span><span class="t2">${esc(drunk.name)} will be told they are the ${cl(drunk.believes)}</span></span><span class="chev">change ›</span></div>` : ''}
      </div>
    </div>
    ${jinxesAmong(g.players.map((q) => q.char)).length ? `<div class="card"><h3>Special rulings in this game</h3>${jinxesAmong(g.players.map((q) => q.char)).map((j) => `<p class="note warn">${cl(j.a)} and ${cl(j.b)}: ${esc(j.text)}</p>`).join('')}</div>` : ''}
    ${E.houseRules(g).length ? `<div class="card"><h3>House rules for this game</h3><ol class="plain">${E.houseRules(g).map((r) => `<li>${esc(r)}</li>`).join('')}</ol><p class="small muted">Tell the table before you start.</p></div>` : ''}
    <div class="card"><h3>Before you start</h3>
      <button class="btn block col" data-act="tv-open">Make the sheet for the TV<span class="sub">A picture of tonight's characters, with decoys, for everyone to see</span></button>
      <button class="btn block col" data-act="ahead-open" data-n="1">Look ahead at night 1<span class="sub">Who wakes, in order, and what each one does</span></button></div>
    <div class="stack">
      <button class="btn primary block col" data-act="start-reveal">Hand out characters<span class="sub">Pass the phone around; each player sees only their own</span></button>
      <button class="btn block col" data-act="begin-night1">Skip to Night 1<span class="sub">You have told everyone another way</span></button>
      <button class="btn ghost block sm" data-act="to-setup">Back to setup</button>
    </div>`;
  }

  // ---------- handing out characters ----------
  function vReveal() {
    const g = G(), n = g.players.length, i = g.revealIdx;
    if (i >= n) {
      return `<div class="reveal"><p class="eyebrow">All ${n} players have seen their character</p><h2>Hand the phone back to the Storyteller</h2>
        <button class="btn primary block" data-act="begin-night1">Storyteller: start Night 1</button>
        <button class="btn ghost sm" data-act="reveal-restart">Go through the players again</button></div>`;
    }
    const p = g.players[i];
    if (!U.reveal) {
      return `<div class="reveal"><p class="eyebrow">Player ${i + 1} of ${n} · Seat ${i + 1}</p><p class="muted">Pass the phone to</p><div class="name">${esc(p.name)}</div>
        <p class="muted">Make sure nobody else can see the screen.</p>
        <button class="btn primary block" data-act="reveal-show">I am ${esc(p.name)}. Show my character</button>
        <div class="btns">${i > 0 ? '<button class="btn ghost sm" data-act="reveal-back">Previous player</button>' : ''}<button class="btn ghost sm" data-act="reveal-skip">Storyteller: stop handing out</button></div></div>`;
    }
    const c = C(E.actsAs(p));
    const align = p.char === 'drunk' ? 'good' : p.align;
    return `<div class="reveal"><p class="eyebrow">${esc(p.name)}, you are the</p>${disc(c.id, 'lg')}<div class="name">${esc(c.name)}</div>
      <div class="row wrap" style="justify-content:center">${teamPill(c.team)}<span class="pill c-${align}">You are ${align}</span></div>
      <p style="max-width:32ch">${esc(c.ability)}</p>
      <p class="muted small">Remember it and keep it secret.</p>
      <button class="btn primary block" data-act="reveal-hide">Hide it${i + 1 < n ? ' and pass to ' + esc(g.players[i + 1].name) : ''}</button></div>`;
  }

  // ---------- town square ----------
  function ellipsePoints(n, rx, ry) {
    const M = 720, pts = [], len = [0];
    for (let i = 0; i <= M; i++) {
      const t = -Math.PI / 2 + 2 * Math.PI * i / M;
      pts.push([rx * Math.cos(t), ry * Math.sin(t)]);
      if (i) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    }
    const out = [];
    let j = 0;
    for (let k = 0; k < n; k++) {
      const target = len[M] * k / n;
      while (j < M - 1 && len[j + 1] < target) j++;
      const f = (target - len[j]) / ((len[j + 1] - len[j]) || 1);
      out.push([pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f]);
    }
    return out;
  }
  const PIPS = { poisoned: 'P', drunk: 'D', protected: 'S', cursed: 'W', redherring: 'R', custom: '•' };
  const PIP_NAMES = { poisoned: 'Poisoned', drunk: 'Drunk', protected: 'Safe from the Demon tonight', cursed: 'Witch-cursed', redherring: 'Red herring', custom: 'Your own note', told: 'Needs to be told their new role' };
  function currentActors() {
    const g = G();
    if (!g || g.phase !== 'night') return [];
    const id = g.night.stepId;
    if (id === 'minioninfo') return g.players.filter((p) => E.teamOf(g, p.char) === 'minion').map((p) => p.id);
    if (id === 'demoninfo') return g.players.filter((p) => E.teamOf(g, p.char) === 'demon').map((p) => p.id);
    const a = stepActor(id);
    return a ? [a.id] : [];
  }
  function vTown() {
    const g = G(), n = g.players.length, pub = S.ui.townView === 'pub';
    const main = $('#main');
    const W = Math.max(280, Math.min((main && main.clientWidth) || 390, 560) - 32);
    const size = n <= 7 ? 64 : n <= 9 ? 58 : n <= 11 ? 54 : n <= 13 ? 50 : 46;
    // Space tokens evenly along an oval that is tall enough for every label to clear its neighbours.
    const boxH = size + 34, need = Math.max(boxH + 2, 84), rx = W / 2 - 40;
    const k = n * need / (2 * Math.PI);
    const ry = Math.max(rx * 1.02, Math.sqrt(Math.max(0, 2 * k * k - rx * rx)));
    const H = Math.round(2 * ry + boxH + 6);
    const pts = ellipsePoints(n, rx, ry);
    const nd = E.noDashiiTargets(g), acting = currentActors();
    const used = {};
    const toks = g.players.map((p, i) => {
      const c = C(p.char);
      let pips = '';
      if (!pub) {
        const kinds = [];
        p.reminders.forEach((r) => { if (kinds.indexOf(r.kind) < 0) kinds.push(r.kind); });
        if (nd.indexOf(p.id) >= 0 && kinds.indexOf('poisoned') < 0) kinds.push('poisoned');
        if (p.needsTold) kinds.push('told');
        kinds.forEach((k) => { used[k] = true; });
        pips = kinds.length ? `<span class="pips">${kinds.map((k) => `<span class="pip ${k}">${k === 'told' ? '!' : (PIPS[k] || '•')}</span>`).join('')}</span>` : '';
      }
      const vote = p.alive ? '' : `<span class="vote-pip ${p.ghostVote ? '' : 'spent'}">vote</span>`;
      const onBlock = g.phase === 'day' && g.day && g.day.block && g.day.block.pid === p.id ? `<span class="block-pip">${g.day.block.votes} votes</span>` : '';
      const label = pub ? '' : `<span class="cn">${esc(c.name)}${p.char === 'drunk' ? ' (' + esc(cname(p.believes)) + ')' : ''}</span>`;
      const inner = pub ? `<span class="seatn">${i + 1}</span>` : `<span class="ico">${esc(c.icon)}</span>`;
      return `<button class="tok ${pub ? '' : 't-' + c.team} ${p.alive ? '' : 'dead'} ${!pub && acting.indexOf(p.id) >= 0 ? 'acting' : ''}" style="left:${(W / 2 + pts[i][0]).toFixed(1)}px;top:${(H / 2 + pts[i][1]).toFixed(1)}px" data-act="player" data-pid="${p.id}" aria-label="${esc(p.name)}${pub ? '' : ', ' + esc(c.name)}${p.alive ? '' : ', dead'}${onBlock ? ', about to be executed' : ''}">
        <span class="disc" style="--s:${size}px">${inner}${pips}${vote}${onBlock}</span><span class="pn">${esc(p.name)}</span>${label}</button>`;
    }).join('');
    const aliveN = E.alive(g).length;
    const title = g.phase === 'night' ? 'Night ' + g.nightNum : g.phase === 'day' ? 'Day ' + g.dayNum : (g.winner === 'good' ? 'Good won' : 'Evil won');
    const cta = g.phase === 'night' ? `Tonight: ${esc(stepTitle(g.night.stepId))}` : g.phase === 'day' ? 'Go to today' : 'See the result';
    const legend = Object.keys(used).map((k) => `<span><span class="pip ${k}">${k === 'told' ? '!' : PIPS[k]}</span>${PIP_NAMES[k]}</span>`).join('');
    return `<div class="seg" role="group" aria-label="Who is looking"><button class="${pub ? '' : 'on'}" data-act="town-view" data-v="st">Storyteller view</button><button class="${pub ? 'on' : ''}" data-act="town-view" data-v="pub">Safe to show players</button></div>
      <div class="ring-wrap" style="width:${W}px;height:${H}px">${toks}
        <div class="ring-mid" style="max-width:${W - 2 * (size + 44)}px"><span class="big">${title}</span>
        <span class="small muted num">${aliveN} alive · ${n - aliveN} dead${g.phase === 'day' ? '<br>' + E.votesNeeded(g) + ' votes to execute' : ''}</span>
        <button class="btn primary sm" data-act="tab" data-t="phase">${cta}</button></div></div>
      ${pub ? '<p class="small muted center">Characters and reminders are hidden. Dead players show whether their one ghost vote is left.</p>' : `
      ${legend ? `<div class="legend">${legend}</div>` : ''}
      ${E.evilMeets(g) && g.bluffs.length ? `<p class="small muted">Demon bluffs: ${listAnd(g.bluffs.map((b) => cl(b)))}.</p>` : ''}
      <p class="small muted">Tap a token to see what that character does, mark a death, add a reminder or change a character.</p>`}`;
  }

  // ---------- night ----------
  function stepTitle(id) {
    const fixed = { dusk: 'Dusk', minioninfo: 'Minion info', demoninfo: 'Demon info', 'told-pre': 'New role', 'told-post': 'New role', dawn: 'Dawn' };
    return fixed[id] || cname(id);
  }
  function stepActor(id) {
    const g = G();
    if (!g || !g.night) return null;
    if (id === 'ravenkeeper') return E.holders(g, 'ravenkeeper').filter((p) => g.night.deaths.indexOf(p.id) >= 0)[0] || null;
    if (['dusk', 'dawn', 'minioninfo', 'demoninfo', 'told-pre', 'told-post'].indexOf(id) >= 0) return null;
    return E.livingHolder(g, id);
  }
  /* Everything recorded tonight, for a last look before the town wakes. */
  function nightRecap() {
    const g = G(), label = 'Night ' + g.nightNum;
    const lines = g.log.filter((l) => l.when === label && !/^Night \d+ begins\.$/.test(l.text));
    if (!lines.length) return '';
    return `<details id="recap"><summary>What happened tonight (${lines.length})</summary><div class="stack">${lines.map((l) => `<p>${lk(l.text)}</p>`).join('')}</div></details>`;
  }
  function missedHtml() {
    const missed = E.missedSteps(G());
    if (!missed.length) return '';
    return `<div class="banner" id="missed"><b>Before the town wakes: ${missed.length === 1 ? 'one step looks' : missed.length + ' steps look'} undone.</b>
      ${missed.map((m) => { const a = stepActor(m.id); return `<div class="row"><span class="grow">${esc(stepTitle(m.id))}${a ? ' · ' + esc(a.name) : ''} <span class="small muted">${m.why}</span></span><button class="btn sm" data-act="night-goto" data-id="${esc(m.id)}">Go</button></div>`; }).join('')}
      <p class="small muted">Skip this if you left them out on purpose.</p></div>`;
  }
  function toldBlock() {
    const g = G();
    const list = g.players.filter((p) => p.needsTold && p.alive);
    if (!list.length) return '';
    return `<div class="stack">${list.map((p) => `<div class="card flat"><p><b>${esc(p.name)}</b> is now the ${cl(p.char)} and does not know it yet. Wake them and show them.</p>
      <div class="btns"><button class="btn primary sm" data-act="card-youare" data-pid="${p.id}">Show ${esc(p.name)} the card</button><button class="btn sm" data-act="told" data-pid="${p.id}">They know now</button></div></div>`).join('')}</div>`;
  }
  /* Offered only when the ability is not working: fill in a believable wrong answer in one tap. */
  const falseBtn = (id, p) => (E.impaired(G(), p) ? `<button class="btn sm block" data-act="show-false" data-step="${esc(id)}">Their ability is not working: suggest a false answer</button>` : '');
  const whatLink = (id) => `<p class="small" style="margin-top:-6px">${cl(id, 'What does the ' + cname(id) + ' do?')}</p>`;
  /* What this player was shown for this step on earlier nights and tonight, to help the Storyteller stay consistent. */
  function shownBefore(p, id) {
    const list = (p.shown || []).filter((e) => e.step === id).slice(-3);
    if (!list.length) return '';
    return `<div class="told"><span class="eyebrow">What you have shown ${esc(p.name)}</span>${list.map((e) => `<p class="small">${e.n === G().nightNum ? 'Tonight' : 'Night ' + e.n}: ${lk(e.text)}</p>`).join('')}</div>`;
  }
  const falseNote = (wrong, truth) => (wrong ? ' (false: ' + truth + ')' : '');
  const noteAttrs = (id, p, note) => `data-step="${esc(id)}" data-pid="${p.id}" data-note="${esc(note)}"`;
  function numberStep(id, p, truth, max, lines, question) {
    const st = peek(id), val = st.val === undefined ? truth : st.val;
    const lie = truth > 0 ? truth - 1 : Math.min(max, truth + 1);
    return `${actor(p)}${impairNote(p)}${shownBefore(p, id)}${todo('Wake ' + esc(p.name) + ' and show them a number.')}
      ${lines.map((l) => `<p class="note">${lk(l)}</p>`).join('')}
      <div class="answer"><button class="mini" data-act="num" data-step="${id}" data-d="-1" data-truth="${truth}" data-max="${max}" aria-label="Lower">−</button><span class="val num">${val}</span><button class="mini" data-act="num" data-step="${id}" data-d="1" data-truth="${truth}" data-max="${max}" aria-label="Higher">+</button></div>
      <p class="small center ${val === truth ? 'c-ok' : 'c-warn'}">${val === truth ? 'This is the true answer.' : 'The true answer is ' + truth + '. You are about to show a false number.'}</p>
      ${E.impaired(G(), p) && val === truth && lie !== truth ? `<button class="btn sm block" data-act="num-set" data-step="${id}" data-v="${lie}">Their ability is not working: use ${lie} instead</button>` : ''}
      <button class="btn primary block" data-act="card-num" data-val="${val}" data-title="${esc(question)}" ${noteAttrs(id, p, question + ': ' + val + falseNote(val !== truth, 'the true answer was ' + truth))}>Show ${esc(p.name)} the number</button>
      ${todo('Then put them back to sleep.')}`;
  }
  function choiceStep(id, p, cfg) {
    const st = peek(id), g = G();
    if (st.done) {
      return `${actor(p)}<p class="note ${st.effective ? 'ok' : 'warn'}">${lk(st.text)}</p>${todo('Put ' + esc(p.name) + ' back to sleep.')}
        <button class="btn sm" data-act="rechoose" data-step="${id}">They changed their mind</button>`;
    }
    const sel = st.sel[0] ? P(st.sel[0]) : null;
    return `${actor(p)}${impairNote(p)}${cfg.pre || ''}${todo('Wake ' + esc(p.name) + '. ' + cfg.ask)}
      ${picksGrid(id, { max: 1, exclude: cfg.exclude })}
      <button class="btn primary block" data-act="choice-confirm" data-step="${id}" ${sel ? '' : 'disabled'}>${sel ? esc(cfg.verb + ' ' + sel.name) : 'Tap the player they point at'}</button>`;
  }
  function renderStep(id) {
    const g = G(), night = g.night, first = g.nightNum === 1;
    const structural = ['dusk', 'dawn', 'minioninfo', 'demoninfo', 'told-pre', 'told-post'].indexOf(id) >= 0;
    let p = stepActor(id);
    const saved = peek(id);
    if (saved.actor && (saved.done || !p)) p = P(saved.actor) || p;
    if (!p && !structural) return `<h2>${esc(stepTitle(id))}</h2><p class="note">No one needs to wake for this step any more. Go on to the next one.</p>`;
    switch (id) {
      case 'dusk':
        if (first) {
          return `<h2>Dusk</h2>${say('Night falls on the town. Everyone, close your eyes, and keep them closed until I tap you or the sun comes up.')}
            ${todo('Wait until every eye is shut.')}${todo('You will wake players one at a time by tapping them, and talk only in gestures.')}
            ${!E.evilMeets(g) ? '<p class="note">With ' + g.count + ' players, the Minion and Demon are not introduced to each other, and there are no Demon bluffs.</p>' : ''}
            ${E.houseRules(g).length ? '<p class="note warn">House rules tonight. Make sure the table knows: ' + esc(E.houseRules(g).join(' ')) + '</p>' : ''}`;
        }
        return `<h2>Dusk</h2>${say('Night falls again. Everyone, close your eyes.')}
          ${todo('Yesterday\'s poison and curses have worn off. The app has cleared them.')}
          ${g.nightNum < E.demonFrom(g) ? '<p class="note warn">House rule: the Demon does not attack tonight. The first attack comes on night ' + E.demonFrom(g) + '.</p>' : ''}
          ${g.lastExecuted && g.lastExecuted.dayNum === g.nightNum - 1 ? todo(esc(P(g.lastExecuted.pid).name) + ' died by execution today.') : todo('No one died by execution today.')}`;
      case 'minioninfo': {
        const ms = g.players.filter((q) => E.teamOf(g, q.char) === 'minion');
        const ds = g.players.filter((q) => E.teamOf(g, q.char) === 'demon');
        if (!ms.length || !ds.length) return `<h2>Minion info</h2><p class="note">There is no ${ms.length ? 'Demon' : 'Minion'} in play right now, so there is nothing to show. Go on to the next step.</p>`;
        return `<h2>Minion info</h2><div class="stack">${ms.map((m) => actor(m)).join('')}</div>
          ${todo('Wake ' + (ms.length > 1 ? 'all the Minions together so they see each other' : esc(ms[0].name)) + '.')}
          <button class="btn primary block" data-act="card-demon">Show: this is the Demon</button>
          ${todo('The Demon is ' + esc(listAnd(ds.map((d) => d.name))) + '. Point them out as well if you like.')}${todo('Put the Minions back to sleep.')}`;
      }
      case 'demoninfo': {
        const ds = g.players.filter((q) => E.teamOf(g, q.char) === 'demon');
        const ms = g.players.filter((q) => E.teamOf(g, q.char) === 'minion');
        if (!ds.length) return '<h2>Demon info</h2><p class="note">There is no Demon in play right now, so there is nothing to show. Go on to the next step.</p>';
        return `<h2>Demon info</h2>${ds.map((d) => actor(d)).join('')}
          ${todo('Wake ' + esc(ds[0].name) + '.')}
          <button class="btn primary block" data-act="card-minions">Show: these are your Minions</button>
          <button class="btn primary block" data-act="card-bluffs">Show: these characters are not in play</button>
          ${todo('Minions: ' + esc(listAnd(ms.map((m) => m.name)) || 'none') + '. Bluffs: ' + (listAnd(g.bluffs.map((b) => cl(b))) || 'none') + '.')}${todo('Put the Demon back to sleep.')}`;
      }
      case 'poisoner':
        return `<h2>Poisoner</h2>` + choiceStep(id, p, { ask: 'They point at a player to poison.', verb: 'Poison' });
      case 'nun':
        return `<h2>Nun</h2>` + choiceStep(id, p, { ask: 'They point at another player to keep safe from the Demon tonight.', verb: 'Protect', exclude: [p.id],
          pre: g.nightNum < E.demonFrom(g) ? '<p class="note">House rule: the Demon does not attack tonight, so this choice cannot matter. Wake them anyway to keep the routine.</p>' : '' });
      case 'witch':
        return `<h2>Witch</h2>` + choiceStep(id, p, { ask: 'They point at a player to curse. If that player nominates tomorrow, they die.', verb: 'Curse',
          pre: E.alive(g).length <= 3 ? '<p class="note warn">Only 3 players are alive, so the Witch has lost this ability. You can skip this step.</p>' : '' });
      case 'told-pre': case 'told-post':
        return `<h2>A new role</h2>${toldBlock() || '<p class="note ok">Everyone knows who they are.</p>'}`;
      case 'imp': case 'fanggu': case 'nodashii': {
        const st = peek(id);
        let head = `<h2>${esc(cname(id))}</h2>${actor(p, id)}`;
        if (id === 'nodashii') {
          const nd = E.noDashiiTargets(g).map((x) => P(x).name);
          head += `<p class="note">Poisoned by the ${cl('nodashii')} right now: ${esc(listAnd(nd) || 'no one')}. This follows the nearest Townsfolk on each side, dead or alive.</p>`;
        }
        if (id === 'fanggu') head += `<p class="note">${g.flags.fangJumped ? 'The Fang Gu has already jumped once. Outsiders now die like anyone else.' : 'If they attack an Outsider, that player becomes the Fang Gu and this one dies.'}</p>`;
        if (st.done) {
          return `${head}<p class="note ok">${lk(st.text)}</p>${toldBlock()}${todo('Put them back to sleep.')}
            <button class="btn sm" data-act="undo">Undo the last step</button>`;
        }
        let out = `${head}${impairNote(p)}${todo('Wake ' + esc(p.name) + '. They point at a player to kill.')}${picksGrid(id, { max: 1 })}`;
        if (st.sel.length === 1) {
          const plan = E.planDemonKill(g, p.id, st.sel[0]);
          if (st.bounce) {
            const b = peek(id + ':b');
            out += `<h3>Who dies instead of the Mayor?</h3>${picksGrid(id + ':b', { max: 1, exclude: [st.sel[0]], aliveOnly: true })}
              <div class="btns"><button class="btn primary" data-act="bounce-confirm" data-step="${id}" ${b.sel.length ? '' : 'disabled'}>${b.sel.length ? esc(P(b.sel[0]).name) + ' dies instead' : 'Choose a player'}</button><button class="btn" data-act="bounce-cancel" data-step="${id}">Back</button></div>`;
          } else {
            out += `<h3>What happens</h3><div class="stack">${plan.options.map((o, i) => `<button class="opt ${i === 0 ? 'rec' : ''}" data-act="kill-opt" data-step="${id}" data-i="${i}"><b>${esc(o.label)}</b>${o.detail ? `<span class="small">${esc(o.detail)}</span>` : ''}</button>`).join('')}</div>`;
          }
        }
        return out;
      }
      case 'ravenkeeper': {
        const st = peek(id);
        let out = `<h2>Ravenkeeper</h2>${actor(p)}${impairNote(p)}${todo(esc(p.name) + ' died tonight. Wake them. They point at any player.')}${picksGrid(id, { max: 1 })}`;
        if (st.sel.length) {
          const t = P(st.sel[0]), show = st.show || t.char;
          out += `<p class="note">${esc(t.name)} is the ${cl(t.char)}.${t.char === 'recluse' ? ' The Recluse may register as a Minion or Demon.' : ''}</p>
            <label class="field" for="rk-show">Character to show${charSelect('rk-show', show, ALL_TEAMS, 'set-show:' + id)}</label>${whatLink(show)}
            ${falseBtn(id, p)}
            <button class="btn primary block" data-act="card-char" data-char="${esc(show)}" data-title="${esc(t.name)} is the" ${noteAttrs(id, p, t.name + ' shown as the ' + cname(show) + falseNote(show !== t.char, 'really the ' + cname(t.char)))}>Show ${esc(p.name)} the character</button>`;
        }
        return out + todo('Then put them back to sleep.');
      }
      case 'empath': {
        const info = E.empathInfo(g, p.id);
        const ns = info.neighbors.map((x) => P(x).name);
        return `<h2>Empath</h2>` + numberStep(id, p, info.count, 2, ['Living neighbours: ' + listAnd(ns) + '.'].concat(info.notes), 'Evil neighbours');
      }
      case 'oracle': {
        const info = E.oracleInfo(g);
        return `<h2>Oracle</h2>` + numberStep(id, p, info.count, Math.max(info.dead, 1), [plural(info.dead, 'player is', 'players are') + ' dead.'].concat(info.notes), 'Dead players who are evil');
      }
      case 'fortuneteller': {
        const st = peek(id);
        const herring = g.players.filter((q) => E.hasMark(q, 'redherring'))[0];
        let out = `<h2>Fortune Teller</h2>${actor(p)}${impairNote(p)}${shownBefore(p, id)}${todo('Wake ' + esc(p.name) + '. They point at two players.')}
          ${herring && p.char === 'fortuneteller' ? `<p class="note">Red herring: ${esc(herring.name)}.</p>` : ''}${picksGrid(id, { max: 2 })}`;
        if (st.sel.length === 2) {
          const info = E.fortuneInfo(g, st.sel);
          out += `<p class="note ${info.yes ? 'bad' : 'ok'}">True answer: <b>${info.yes ? 'YES' : 'NO'}</b>. ${lk(info.reasons.join(' ') || 'Neither is a Demon or the red herring.')} ${lk(info.notes.join(' '))}</p>
            ${E.impaired(g, p) ? `<p class="note warn">Their ability is not working. The false answer here is ${info.yes ? 'NO' : 'YES'}.</p>` : ''}
            <div class="btns"><button class="btn ${info.yes ? 'primary' : ''}" data-act="card-yn" data-val="YES" data-title="Is one of them a Demon?" ${noteAttrs(id, p, 'Asked about ' + listAnd(st.sel.map((x) => P(x).name)) + ': YES' + falseNote(!info.yes, 'the true answer was no'))}>Nod: show YES</button>
            <button class="btn ${info.yes ? '' : 'primary'}" data-act="card-yn" data-val="NO" data-title="Is one of them a Demon?" ${noteAttrs(id, p, 'Asked about ' + listAnd(st.sel.map((x) => P(x).name)) + ': NO' + falseNote(info.yes, 'the true answer was yes'))}>Shake: show NO</button></div>`;
        }
        return out + todo('Then put them back to sleep.');
      }
      case 'undertaker': {
        const st = peek(id), ex = g.lastExecuted;
        if (!ex || !P(ex.pid)) return `<h2>Undertaker</h2>${actor(p)}<p class="note">No one died by execution today, so there is nothing to show. Go on to the next step.</p>`;
        const t = P(ex.pid), show = st.show || ex.char;
        return `<h2>Undertaker</h2>${actor(p)}${impairNote(p)}${shownBefore(p, id)}${todo('Wake ' + esc(p.name) + ' and show them who died by execution today.')}
          <p class="note">${esc(t.name)} was executed. They were the ${cl(ex.char)}.${ex.char === 'recluse' ? ' The Recluse may register as a Minion or Demon.' : ''}</p>
          <label class="field" for="ut-show">Character to show${charSelect('ut-show', show, ALL_TEAMS, 'set-show:' + id)}</label>${whatLink(show)}
          ${falseBtn(id, p)}
          <button class="btn primary block" data-act="card-char" data-char="${esc(show)}" data-title="Executed today: the" ${noteAttrs(id, p, t.name + ', executed, shown as the ' + cname(show) + falseNote(show !== ex.char, 'really the ' + cname(ex.char)))}>Show ${esc(p.name)} the character</button>${todo('Then put them back to sleep.')}`;
      }
      case 'dreamer': {
        const st = peek(id);
        let out = `<h2>Dreamer</h2>${actor(p)}${impairNote(p)}${shownBefore(p, id)}${todo('Wake ' + esc(p.name) + '. They point at another player.')}${picksGrid(id, { max: 1, exclude: [p.id] })}`;
        if (st.sel.length && st.good && st.evil) {
          const t = P(st.sel[0]);
          out += `<p class="note">${esc(t.name)} is the ${cl(t.char)}. Show one good and one evil character; one of the two should be right.</p>
            <label class="field" for="dr-good">Good character${charSelect('dr-good', st.good, ['townsfolk', 'outsider'], 'set-field:' + id + ':good')}</label>${whatLink(st.good)}
            <label class="field" for="dr-evil">Evil character${charSelect('dr-evil', st.evil, ['minion', 'demon'], 'set-field:' + id + ':evil')}</label>${whatLink(st.evil)}
            ${falseBtn(id, p)}
            <button class="btn primary block" data-act="card-two" data-a="${esc(st.good)}" data-b="${esc(st.evil)}" data-title="${esc(t.name)} is one of these" ${noteAttrs(id, p, t.name + ' shown as the ' + cname(st.good) + ' or the ' + cname(st.evil) + falseNote(st.good !== t.char && st.evil !== t.char, 'really the ' + cname(t.char)))}>Show ${esc(p.name)} both characters</button>`;
        }
        return out + todo('Then put them back to sleep.');
      }
      case 'seamstress': {
        const st = peek(id);
        if (p.used.seamstress) return `<h2>Seamstress</h2>${actor(p)}<p class="note ok">${esc(p.name)} has now used this ability. Put them back to sleep.</p>`;
        let out = `<h2>Seamstress</h2>${actor(p)}${impairNote(p)}${todo('Wake ' + esc(p.name) + '. This works once per game. If they shake their head, they are saving it: go to the next step.')}
          ${todo('If they want to use it, they point at two other players.')}${picksGrid(id, { max: 2, exclude: [p.id] })}`;
        if (st.sel.length === 2) {
          const info = E.seamstressInfo(g, st.sel);
          out += `<p class="note">True answer: <b>${info.same ? 'the same' : 'different'}</b> alignment. ${lk(info.notes.join(' '))}</p>
            ${E.impaired(g, p) ? `<p class="note warn">Their ability is not working. The false answer here is ${info.same ? 'DIFFERENT' : 'SAME'}.</p>` : ''}
            <div class="btns"><button class="btn ${info.same ? 'primary' : ''}" data-act="seam" data-val="SAME">Nod: show SAME</button>
            <button class="btn ${info.same ? '' : 'primary'}" data-act="seam" data-val="DIFFERENT">Shake: show DIFFERENT</button></div>
            <p class="small muted">Showing an answer uses up the ability.</p>`;
        }
        return out;
      }
      case 'dawn': {
        const names = night.deaths.map((x) => P(x).name);
        return `<h2>Dawn</h2>${say('The sun rises. Everyone, open your eyes.' + (names.length ? ' Last night, ' + esc(listAnd(names)) + ' died.' : ' No one died in the night.'))}
          ${toldBlock()}
          ${missedHtml()}
          ${nightRecap()}
          ${names.length ? todo('Do not say how they died or what they were. Dead players still talk, and each keeps one vote for the rest of the game.') : ''}
          ${first ? todo('Day one: give the town a few minutes to talk before you open nominations.') : ''}`;
      }
      default: {
        const c = C(id), st = peek(id), note = first ? c.firstNote : c.otherNote;
        const sel = st.sel[0] ? P(st.sel[0]) : null;
        const marks = [['poisoned', 'Poisoned'], ['drunk', 'Drunk'], ['protected', 'Safe from the Demon']].concat((c.reminders || []).map((r) => ['custom', r]));
        return `<h2>${esc(c.name)}</h2>${actor(p)}${impairNote(p)}<p>${esc(c.ability)}</p>
          ${note ? `<p class="note">${esc(note.replace(/:reminder:/g, '(place a reminder)'))}</p>` : ''}
          ${todo('Wake ' + esc(p.name) + ' and run this ability. If it affects someone, tap them below to record it.')}
          ${picksGrid(id, { max: 1 })}
          ${sel ? `<div class="stack"><span class="eyebrow">${esc(sel.name)}</span><div class="btns">
            ${sel.alive ? `<button class="btn sm danger" data-act="gen-kill" data-step="${esc(id)}">Dies tonight</button>` : ''}
            ${marks.map((m) => `<button class="btn sm" data-act="gen-mark" data-step="${esc(id)}" data-kind="${m[0]}" data-text="${esc(m[1])}">${esc(m[1])}</button>`).join('')}</div>
            <p class="small muted">Reminders placed here stay until you remove them from the player's token, except Safe from the Demon, which clears at dawn.</p></div>` : ''}
          ${st.text ? `<p class="note ok">${lk(st.text)}</p>` : ''}`;
      }
    }
  }
  function vNight() {
    const g = G(), night = g.night;
    const steps = E.nightSteps(g);
    if (steps.indexOf(night.stepId) < 0) steps.push(night.stepId);
    const order = E.nightOrder(g);
    steps.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const curIdx = order.indexOf(night.stepId);
    const shown = steps.filter((s) => s === night.stepId || night.done[s] || order.indexOf(s) > curIdx || s.indexOf('told-') !== 0);
    const next = E.nextStep(g), prev = E.prevStep(g);
    const off = (id) => { const a = stepActor(id); return !!a && E.impaired(g, a); };
    const who = (id) => { const a = stepActor(id); return a ? `<span class="who3">${esc(a.name)}</span>` : ''; };
    const nextActor = next ? stepActor(next) : null;
    return `<div class="steps">${shown.map((s) => `<button class="stp ${s === night.stepId ? 'on' : night.done[s] ? 'done' : ''} ${off(s) ? 'off' : ''}" data-act="night-goto" data-id="${esc(s)}"${off(s) ? ' aria-label="' + esc(stepTitle(s)) + ', ability not working"' : ''}>${night.done[s] && s !== night.stepId ? '✓ ' : ''}${esc(stepTitle(s))}${who(s)}${off(s) ? '<span class="offdot" aria-hidden="true"></span>' : ''}</button>`).join('')}</div>
      <div class="card">${renderStep(night.stepId)}</div>
      <button class="btn sm ghost" data-act="ahead-open" data-n="${g.nightNum}">Look ahead: the whole night at a glance</button>
      <div class="foot">${prev ? '<button class="btn back" data-act="night-prev" aria-label="Previous step">‹ Back</button>' : ''}
      ${night.stepId === 'dawn' ? `<button class="btn primary" data-act="start-day">Start Day ${g.nightNum}</button>` : `<button class="btn primary" data-act="night-next">Next: ${esc(stepTitle(next || 'dawn'))}${nextActor ? ' (' + esc(nextActor.name) + ')' : ''}</button>`}</div>`;
  }

  // ---------- day ----------
  function fmtTime(sec) { sec = Math.max(0, Math.ceil(sec)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
  function timerLeft() { const t = U.timer; return t.end ? (t.end - Date.now()) / 1000 : t.left; }
  function tickTimer() {
    const el = document.getElementById('timer');
    const t = U.timer;
    if (t.end && timerLeft() <= 0) {
      t.end = null; t.left = 0;
      if (!t.rang) { t.rang = true; toast('Time is up.'); if (el) safeRender(); return; }
    }
    if (el) { el.textContent = fmtTime(timerLeft()); el.classList.toggle('out', timerLeft() <= 0); }
  }
  function nomLine(nm) {
    const by = P(nm.by).name, on = P(nm.on).name;
    const res = { open: '<span class="c-warn">vote not finished</span>', block: `<span class="c-brass">${nm.count} votes · about to die</span>`, tie: `${nm.count} votes · tied, no one is about to die`, fail: `${nm.count} ${nm.count === 1 ? 'vote' : 'votes'} · not enough`, cancelled: 'withdrawn', nun: `<span class="c-brass">the Nun's power executed ${esc(by)}</span>` }[nm.result];
    return `<div class="li"><span class="grow stack" style="gap:1px"><span class="t1">${esc(by)} → ${esc(on)}</span><span class="t2">${res}</span></span>
      ${nm.result === 'open' ? `<button class="btn sm primary" data-act="nom-resume" data-id="${nm.id}">Take the vote</button>` : ''}</div>`;
  }
  function vDay() {
    const g = G(), day = g.day, aliveN = E.alive(g).length, need = E.votesNeeded(g);
    const deaths = (g.lastNightDeaths || []).map((x) => P(x).name);
    const slayers = E.holders(g, 'slayer').filter((p) => p.alive && !p.used.slayer);
    const artists = E.holders(g, 'artist').filter((p) => p.alive && !p.used.artist);
    const t = U.timer;
    if (day.ended) {
      const ex = day.executed ? P(day.executed) : null;
      // Who actually died: the executed player, someone in their place, or no one (they were already dead).
      const diedId = day.execDied !== undefined ? day.execDied : (g.lastExecuted && g.lastExecuted.dayNum === g.dayNum ? g.lastExecuted.pid : day.executed);
      const died = diedId ? P(diedId) : null;
      const swapped = ex && died && died.id !== ex.id;
      const head = !ex ? 'No one was executed' : swapped ? esc(died.name) + ' died in place of ' + esc(ex.name) : esc(ex.name) + ' was executed';
      const line = !ex ? 'There is no execution today.' : swapped ? esc(ex.name) + ' was to be executed, but ' + esc(died.name) + ' dies in their place.'
        : died ? esc(ex.name) + ' has been executed and dies.' : esc(ex.name) + ' has been executed. They were already dead, so nothing changes.';
      return `<div><p class="eyebrow">Day ${g.dayNum} is over</p><h2>${head}</h2></div>
        <div class="card">${say(line + ' The day is over. Night falls: everyone, close your eyes.')}
          ${swapped ? `<p class="note warn">${lk(died.name + ' was the ' + cname(died.char) + '.')}</p>` : ''}
          ${todo(aliveN + ' players are alive.')}</div>
        <button class="btn primary block" data-act="start-night">Begin Night ${g.nightNum + 1}</button>
        <button class="btn sm ghost" data-act="ahead-open" data-n="${g.nightNum + 1}">Look ahead: tonight's steps</button>`;
    }
    return `<div><p class="eyebrow">Day ${g.dayNum} · ${aliveN} alive</p><h2>${deaths.length ? esc(listAnd(deaths)) + ' died in the night' : 'No one died in the night'}</h2></div>
      <div class="card"><div class="row"><div class="grow"><h3>Discussion</h3><p class="small muted">Let them talk, then call them back to the circle.</p></div><span class="timer" id="timer">${fmtTime(timerLeft())}</span></div>
        <div class="btns"><button class="btn sm ${t.end ? '' : 'primary'}" data-act="timer-toggle">${t.end ? 'Pause' : 'Start'}</button>
        ${[3, 5, 8].map((m) => `<button class="btn sm" data-act="timer-set" data-s="${m * 60}">${m} min</button>`).join('')}</div></div>
      <div class="card"><div class="row"><div class="grow"><h3>Nominations</h3><p class="small muted">${need} ${need === 1 ? 'vote' : 'votes'} needed: half of the ${aliveN} living players, rounded up.</p></div></div>
        ${say('Nominations are open. Who would you like to nominate?')}
        ${day.block ? `<p class="note warn"><b>${esc(P(day.block.pid).name)}</b> is about to die with ${day.block.votes} votes. A later vote must beat that; a tie frees them.</p>` : day.high ? `<p class="note">No one is about to die. The vote to beat is ${day.high}.</p>` : ''}
        ${day.noms.length ? `<div class="list">${day.noms.map(nomLine).join('')}</div>` : '<p class="small muted">Each living player may nominate once a day, and each player can be nominated once a day.</p>'}
        <button class="btn primary block" data-act="nom-open">Open a nomination</button></div>
      ${slayers.length || artists.length ? `<div class="card"><h3>Day abilities</h3>
        ${slayers.map((p) => `<button class="btn block col" data-act="slayer-open" data-pid="${p.id}">${esc(p.name)} claims Slayer and shoots<span class="sub">Works once${p.char === 'drunk' ? ' · they are the Drunk' : ''}</span></button>`).join('')}
        ${artists.map((p) => `<button class="btn block col" data-act="artist-used" data-pid="${p.id}">${esc(p.name)} asked their Artist question<span class="sub">Answer yes or no in private${E.impaired(g, p) ? ' · not working, so your answer may be false' : ', truthfully'}</span></button>`).join('')}</div>` : ''}
      <div class="card"><h3>End the day</h3>
        ${day.block ? `<button class="btn primary block" data-act="exec-block">Execute ${esc(P(day.block.pid).name)}</button>` : ''}
        <button class="btn block ${day.block ? '' : 'primary'}" data-act="no-exec">${day.block ? 'Skip the execution' : 'No execution today'}</button>
        <p class="small muted">To execute someone else, or mark another death, tap their token on the Town tab.</p></div>
      <button class="btn sm ghost" data-act="ahead-open" data-n="${g.nightNum + 1}">Look ahead: tonight's steps</button>`;
  }

  // ---------- result ----------
  function vOver() {
    const g = G();
    return `<div class="banner ${g.winner}"><p class="eyebrow">Game over</p><h2>${g.winner === 'good' ? 'Good wins' : 'Evil wins'}</h2><p>${esc(g.winReason)}</p></div>
      <div class="card"><h3>Who was who</h3><div class="list">${g.players.map((p, i) => `<div class="li"><span class="seat">${i + 1}</span>${disc(p.char, 'sm')}<span class="grow stack" style="gap:1px">${playerLine(p)}</span><span class="small ${p.alive ? 'c-ok' : 'muted'}">${p.alive ? 'alive' : 'dead'}</span></div>`).join('')}</div></div>
      <button class="btn primary block" data-act="again">New game with these players</button>
      <button class="btn block" data-act="summary-copy">Copy the result to share</button>
      <p class="small muted center">Ended it by mistake? Use undo at the top. Finished games are kept under Menu, Past games.</p>`;
  }

  // ---------- script ----------
  function nightList(first) {
    const g = G(), ids = listIds(), out = [];
    // The same order the night walk-through uses, so the two can never disagree.
    E.nightOrderFor({ custom: g ? g.custom : S.setup.custom }, first ? 1 : 2).forEach((id) => {
      if (id === 'dusk') out.push('Dusk: everyone closes their eyes');
      else if (id === 'dawn') out.push('Dawn: announce who died');
      else if (id === 'minioninfo') out.push('Minions learn the Demon (7 or more players)');
      else if (id === 'demoninfo') out.push('Demon learns the Minions and three bluffs (7 or more players)');
      else if (id === 'told-pre') { if (ids.indexOf('scarletwoman') >= 0) out.push('Scarlet Woman, if she became the Demon today'); }
      else if (id === 'told-post') out.push('Anyone who just became the Demon');
      else if (ids.indexOf(id) >= 0) out.push(cname(id) + ({ ravenkeeper: ', if killed tonight', undertaker: ', if someone was executed today', seamstress: ', until the ability is used' }[id] || ''));
    });
    return `<ol class="plain">${out.map((t) => `<li>${lk(t)}</li>`).join('')}</ol>`;
  }
  function vScript() {
    const g = G(), st = S.setup, editing = !g;
    const ids = listIds();
    const seg = `<div class="seg" role="group" aria-label="Script section">${[['chars', 'Characters'], ['night', 'Night order'], ['guide', 'How to run']].map((x) => `<button class="${U.scriptTab === x[0] ? 'on' : ''}" data-act="script-tab" data-t="${x[0]}">${x[1]}</button>`).join('')}</div>`;
    if (U.scriptTab === 'night') {
      return seg + `<div class="card"><h3>First night</h3>${nightList(true)}</div><div class="card"><h3>Every other night</h3>${nightList(false)}</div>
        <p class="small muted">During a game, the night tab walks you through only the steps that apply.</p>`;
    }
    if (U.scriptTab === 'guide') return seg + guideHtml();
    const tvBtn = `<button class="btn block col" data-act="tv-open">Make the sheet for the TV<span class="sub">${g ? 'Tonight\'s characters with decoys, as a picture for everyone to see' : 'The whole script as a picture for everyone to see'}</span></button>`;
    const all = D.CHARACTERS.concat(g ? g.custom : st.custom);
    const teams = ALL_TEAMS.map((t) => {
      const list = all.filter((c) => c.team === t && (editing || ids.indexOf(c.id) >= 0));
      if (!list.length) return '';
      const on = list.filter((c) => ids.indexOf(c.id) >= 0).length;
      return `<div class="card"><div class="team-h c-${t}">${D.TEAMS[t].plural}<small>${editing ? on + ' on the script' : ''}</small></div>
        <div>${list.map((c) => `<div class="char-row">${disc(c.id, 'sm')}<div class="grow"><span class="t1">${esc(c.name)}</span>${c.house ? ' <span class="tag">house character</span>' : ''}${c.id.indexOf('x_') === 0 ? ` <span class="tag">${c.from === 'online' || c.from === 'script' ? 'added' : 'your own'}</span>` : ''}<p>${esc(c.ability)}</p>
          ${editing && c.id.indexOf('x_') === 0 ? `<button class="btn sm" style="margin-top:6px" data-act="custom-edit" data-id="${esc(c.id)}">Edit</button>` : ''}</div>
          ${editing ? `<button class="switch ${ids.indexOf(c.id) >= 0 ? 'on' : ''}" data-act="toggle-char" data-id="${esc(c.id)}" role="switch" aria-checked="${ids.indexOf(c.id) >= 0}" aria-label="${esc(c.name)} on the script"></button>` : ''}</div>`).join('')}</div></div>`;
    }).join('');
    const intro = editing ? balanceCard()
      : `<p class="small muted">These are the ${ids.length} characters this game is played with: ${g.sheetMode === 'full' ? 'the whole script' : 'everything in play, mixed with some that are not'}. It is the same list as the sheet for the TV, and nothing here is secret, so you can hand it to a player.</p>`;
    const rulings = jinxesAmong(ids);
    const jinxCard = rulings.length ? `<div class="card" id="jinxes"><div><h3>Special rulings</h3><p class="small muted">When both characters of a pair are in the same game, this replaces the usual reading of their abilities.</p></div>
      <div>${rulings.map((j) => `<div class="char-row"><div class="grow"><span class="t1">${cl(j.a)} and ${cl(j.b)}</span><p>${esc(j.text)}</p></div></div>`).join('')}</div></div>` : '';
    return seg + tvBtn + intro + teams + jinxCard + '<p class="small muted">* Not on the first night.</p>';
  }
  function balanceCard() {
    const st = S.setup, sids = E.scriptIds(st), by = E.scriptByTeam({ custom: st.custom }, sids);
    const cannot = [];
    for (let n = D.MIN_PLAYERS; n <= D.MAX_PLAYERS; n++) if (E.rollBag({ count: n, script: sids, custom: st.custom, rng: E.mulberry32(n) }).error) cannot.push(n);
    const notes = [];
    if (by.minion.length === 3) notes.push('with 13 or more players all three Minions are always in play');
    if (sids.indexOf('fanggu') >= 0 && by.outsider.length === 3) notes.push('in 9, 12 and 15 player games a Fang Gu puts all three Outsiders in play');
    const houseOff = D.CHARACTERS.filter((c) => c.house && sids.indexOf(c.id) < 0);
    return `<div class="card"><h3>Is this script balanced?</h3>
      <p class="small">${cannot.length ? 'Not for every table: it cannot fill a game of ' + listAnd(cannot.map(String)) + ' players. Switch more characters on to fix that.' : 'Yes, as it stands it fills every game from 5 to 15 players.'}${notes.length ? ' ' + linkNames('Worth knowing: ' + notes.join(', and ') + ', so sharp players can work those out.') : ''}</p>
      <p class="small muted">${houseOff.length ? linkNames('For more variety, switch on the house ' + (houseOff.length > 1 ? 'characters' : 'character') + ' below (' + listAnd(houseOff.map((c) => c.name)) + ', written for this app and not playtested), or add characters of your own.') : 'You can also add characters of your own.'}</p>
      <button class="btn primary block col" data-act="custom-new">Add characters<span class="sub">Search online, paste a script, or write your own</span></button></div>`;
  }
  function guideHtml() {
    const WATCH = [
      ['fanggu', 'Fang Gu: the first Outsider it attacks becomes the Demon instead of dying. Wake that player and show them their new role.' + (onList('scarletwoman') ? ' The Scarlet Woman does not take over when this happens.' : '')],
      ['imp', 'Imp: if it picks itself, a living Minion becomes the Imp. Show that player their new role the same night.'],
      ['scarletwoman', 'Scarlet Woman: takes over when the Demon dies with 5 or more players alive, counting the Demon.'],
      ['nun', 'Nun: the first time she is nominated, a Townsfolk nominator is executed on the spot and the day ends. Any other nominator just uses the power up.'],
      ['witch', 'Witch: a cursed player who nominates dies at once. The nomination still goes to a vote.'],
      ['mayor', 'Mayor: if the Demon attacks the Mayor you may kill someone else instead. With three alive and no execution, good wins.'],
      ['recluse', 'Recluse: you may let them read as evil, as a Minion or as the Demon whenever an ability checks.'],
      ['saint', 'Saint: if the town executes them, evil wins on the spot. The app will ask you to confirm.'],
      ['ravenkeeper', 'Ravenkeeper: wakes only on the night the Demon kills them, to learn one player\'s character.'],
      ['plaguecarrier', 'Plague Carrier: when they die, the app poisons their two living neighbours for the next night and day.'],
      ['saboteur', 'Saboteur: the first time the Demon would be executed, the Saboteur dies in its place.']
    ];
    const watch = WATCH.filter((w) => onList(w[0])).map((w) => w[1]);
    const sec = (title, items) => `<details><summary>${title}</summary><div class="stack">${items.map((i) => `<p>${linkNames(i)}</p>`).join('')}</div></details>`;
    return `<div class="card">
      ${sec('Before you start', ['Sit everyone in a circle and enter the names clockwise. Deal the characters, check the deal, then either pass the phone around or tell each player in private.', 'Game style on the setup page tilts the deal. A long game favours protection and survival so fewer players die each day; a short one favours extra deaths and decisive answers. Simple suits new players; murky adds false information.', 'Explain the aim: the good team wins by executing the Demon. The evil team wins when only two players are left alive.', 'You are neutral. Your job is a close, exciting game, so use your judgement whenever the app offers a choice.'])}
      ${sec('Games of 5 or 6', ['By the standard rules the Minion and Demon are not told who each other are, there are no Demon bluffs, and the game is usually settled on day two.', 'Big-game feel on the setup page adds three house rules: the evil team meets on night one, the Demon holds off until night 3, and the deal avoids characters that swing a tiny game. The app follows whichever of them you leave switched on.'])}
      ${sec('Running a night', ['Everyone closes their eyes. Follow the night tab from top to bottom. Tap a player to wake them, and communicate silently: they point, you nod, shake your head, hold up fingers or show a card on the phone.', 'The app shows the true answer for every piece of information. When a player is drunk or poisoned it warns you, and you decide what false thing to show.', 'At dawn, announce who died and nothing more.', 'Use Look ahead on the night or day tab to read the whole night in order without moving from the step you are on.'])}
      ${sec('Running a day', ['Players talk freely, in public or in whispers. Dead players keep talking but lose their ability.', 'Call everyone back and open nominations. Each living player may nominate once per day; each player may be nominated once per day.', 'For each nomination, count raised hands clockwise. Dead players have one vote for the rest of the game.', 'A vote needs at least half of the living players. The highest such vote of the day is executed; a tie for highest means nobody is. One execution per day at most, then night falls.'])}
      ${sec('Drunk and poisoned players', ['Their ability does not work, but they must not find out. Wake them as usual. Information you give them can be false; choices they make have no effect.']
        .concat(onList('drunk') ? ['The Drunk is told they are a Townsfolk. Only you know better. The app wakes them for that character\'s steps.'] : [])
        .concat(onList('nodashii') ? ['The No Dashii poisons the nearest Townsfolk on each side, skipping Outsiders and Minions. The app tracks this for you.'] : []))}
      ${watch.length ? sec('Characters to watch in this ' + (G() ? 'game' : 'script'), watch) : ''}
      ${sec('Fixing mistakes', ['The arrow at the top undoes your last step, including kills and votes.', 'Tap any token on the Town tab to mark a death by hand, bring someone back, add or clear reminders, or change a character.', 'If you gave wrong information by accident, let it stand or quietly correct it at night. Never reveal hidden information to fix an error.'])}
    </div>
    <p class="small muted">An unofficial helper for running the social deduction game Blood on the Clocktower in person. It is not made or endorsed by the game's publisher, The Pandemonium Institute. You still need the game itself to play.</p>`;
  }

  // ---------- log ----------
  function vLog() {
    const g = G();
    let out = '', last = '';
    g.log.forEach((l) => {
      if (l.when !== last) { out += `<div class="log-when">${esc(l.when)}</div>`; last = l.when; }
      out += `<div class="log-li">${lk(l.text)}</div>`;
    });
    return `<div><p class="eyebrow">For your eyes only</p><h2>What has happened</h2></div><div class="stack" style="gap:4px">${out || '<p class="muted">Nothing yet.</p>'}</div>
      ${g.log.length ? '<button class="btn sm" data-act="log-copy">Copy the whole log</button>' : ''}`;
  }

  // ---------- sheets ----------
  function sheetWrap(title, body) {
    return `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="sheet-head"><h3>${esc(title)}</h3><button class="icon-btn" data-act="sheet-close" aria-label="Close">✕</button></div><div class="sheet-body">${body}</div></div>`;
  }
  function charChoices(act, extra, filter) {
    const g = ctx(), ids = G() && G().phase === 'review' ? G().scriptIds : listIds(), by = E.scriptByTeam(g, ids);
    const playing = G() ? G().players.map((p) => p.char) : [];
    return ALL_TEAMS.map((t) => {
      const list = by[t].filter((id) => !filter || filter(id, t));
      if (!list.length) return '';
      return `<div class="stack"><div class="team-h c-${t}">${D.TEAMS[t].plural}</div><div class="picks wide">${list.map((id) => `<div class="pkw"><button class="pk" data-act="${act}" data-char="${esc(id)}" ${extra || ''}><span class="n">${esc(C(id).icon)} ${esc(cname(id))}</span>${playing.indexOf(id) >= 0 ? '<span class="x">in play</span>' : ''}</button><button class="mini q" data-act="char-info" data-char="${esc(id)}" aria-label="What the ${esc(cname(id))} does">?</button></div>`).join('')}</div></div>`;
    }).join('');
  }
  function sheetPlayer(sh) {
    const g = G(), p = P(sh.pid), c = C(p.char), day = g.day;
    const why = E.impairReasons(g, p).filter((r) => r !== 'is the Drunk');
    const nd = E.noDashiiTargets(g).indexOf(p.id) >= 0;
    const rem = p.reminders.map((r) => `<button class="btn sm" data-act="rem-del" data-pid="${p.id}" data-id="${r.id}" aria-label="Remove reminder ${esc(r.text)}">${esc(r.text)} ✕</button>`).join('');
    const inGame = g.phase === 'night' || g.phase === 'day';
    return sheetWrap(p.name, `
      <div class="actor">${disc(p.char, 'md')}<div class="grow"><div class="who">${esc(c.name)}</div><div class="small muted">Seat ${seatNo(p.id)} · ${teamName(c.team)} · ${p.align}</div>
        <div class="tags"><span class="tag ${p.alive ? 'ok' : ''}">${p.alive ? 'alive' : 'dead'}</span>${why.map((r) => `<span class="tag bad">${esc(r.replace(/^is /, ''))}</span>`).join('')}${p.needsTold ? '<span class="tag warn">not told yet</span>' : ''}</div></div></div>
      <p class="small">${esc(c.ability)}</p>
      ${p.char === 'drunk' ? `<p class="note warn">Thinks they are the ${cl(p.believes)}: ${esc(C(p.believes).ability)}</p>` : ''}
      ${nd ? '<p class="note bad">Poisoned by the No Dashii while it lives next to them.</p>' : ''}
      ${(p.shown || []).length ? `<div class="stack"><span class="eyebrow">What you have shown them</span>${p.shown.map((e) => `<p class="small">Night ${e.n}, ${esc(cname(e.step))}: ${lk(e.text)}</p>`).join('')}</div>` : ''}
      <div class="stack"><span class="eyebrow">Reminders</span><div class="row wrap">${rem || '<span class="small muted">None</span>'}<button class="btn sm" data-act="rem-open" data-pid="${p.id}">+ Add</button></div></div>
      ${inGame ? `<div class="stack"><span class="eyebrow">Life and death</span><div class="btns">
        ${p.alive ? `<button class="btn danger" data-act="kill" data-pid="${p.id}">Dies</button>${day && !day.ended ? `<button class="btn danger" data-act="execute" data-pid="${p.id}">Is executed</button>` : ''}`
        : `<button class="btn" data-act="revive" data-pid="${p.id}">Bring back to life</button><button class="btn" data-act="ghost" data-pid="${p.id}">Ghost vote: ${p.ghostVote ? 'unused' : 'spent'}</button>`}</div></div>` : ''}
      <div class="stack"><span class="eyebrow">Character</span><div class="btns">
        <button class="btn sm" data-act="card-youare" data-pid="${p.id}">Show them their card</button>
        <button class="btn sm" data-act="sheet-char" data-pid="${p.id}">Change character</button>
        <button class="btn sm" data-act="flip-align" data-pid="${p.id}">Make ${p.align === 'good' ? 'evil' : 'good'}</button>
        ${p.char === 'drunk' ? `<button class="btn sm" data-act="sheet-believes" data-pid="${p.id}">Change false character</button>` : ''}
        ${p.needsTold ? `<button class="btn sm" data-act="told" data-pid="${p.id}">They know their new role</button>` : ''}</div></div>
      <label class="field" for="p-name">Name<input type="text" id="p-name" data-in="pname" data-pid="${p.id}" value="${esc(p.name)}" maxlength="20" autocomplete="off"></label>
      <label class="field" for="p-notes">Your notes<textarea id="p-notes" data-in="pnotes" data-pid="${p.id}" placeholder="Claims, hunches, anything to remember">${esc(p.notes)}</textarea></label>`);
  }
  function sheetNom() {
    const g = G(), nm = U.nom, need = E.votesNeeded(g);
    const grid = (act, ok) => `<div class="picks">${g.players.map((p, i) => `<button class="pk ${p.alive ? '' : 'dead'}" data-act="${act}" data-pid="${p.id}" ${ok(p) ? '' : 'disabled'}><span class="s">${i + 1}</span><span class="n">${esc(p.name)}</span>${p.alive ? '' : '<span class="x">dead</span>'}</button>`).join('')}</div>`;
    if (nm.step === 'by') {
      return sheetWrap('Who is nominating?', `<p class="small muted">Only living players who have not nominated today.</p>${grid('nom-by', (p) => E.canNominate(g, p.id))}`);
    }
    if (nm.step === 'on') {
      return sheetWrap(P(nm.by).name + ' nominates…', `<p class="small muted">Anyone who has not been nominated today, dead or alive.</p>${grid('nom-on', (p) => E.canBeNominated(g, p.id))}
        <button class="btn ghost sm" data-act="nom-restart">Pick a different nominator</button>`);
    }
    if (nm.step === 'trig') {
      const t = nm.triggers[nm.trigIdx], who = P(t.pid);
      if (t.type === 'witch') {
        return sheetWrap('The Witch\'s curse', `<p><b>${esc(who.name)}</b> was cursed by the ${cl('witch')} last night and has just nominated. They die on the spot.</p>${say(esc(who.name) + ' dies.')}
          <p class="small muted">The nomination still goes to a vote afterwards.</p>
          <div class="btns"><button class="btn danger" data-act="trig-yes">${esc(who.name)} dies</button><button class="btn" data-act="trig-no">Ignore the curse</button></div>`);
      }
      if (t.type === 'nun') {
        return sheetWrap('The Nun\'s power', `<p>This is the first time the ${cl('nun')} has been nominated, and <b>${esc(who.name)}</b> is a Townsfolk. ${esc(who.name)} is executed at once, and the day ends with no vote.</p>
          ${say(esc(who.name) + ' is executed. The day is over.')}
          <div class="btns"><button class="btn danger" data-act="trig-yes">Execute ${esc(who.name)}</button><button class="btn" data-act="trig-no">Ignore and vote as normal</button></div>`);
      }
      return sheetWrap('The Nun was nominated', `<p>${lk(t.why)}</p><p class="small muted">Give nothing away. Carry on to the vote.</p><button class="btn primary block" data-act="trig-no">Carry on</button>`);
    }
    if (nm.step === 'vote') {
      const n = g.players.length, start = E.seatOf(g, nm.on), order = [];
      for (let k = 1; k <= n; k++) order.push(g.players[(start + k) % n]);
      const count = nm.voters.length;
      return sheetWrap('Vote on ' + P(nm.on).name, `${say('Hands up if you vote to execute ' + esc(P(nm.on).name) + '. I will count clockwise, starting with ' + esc(order[0].name) + '.')}
        <div class="row"><span class="timer num ${count >= need ? 'c-brass' : ''}">${count}</span><span class="grow small muted">of ${need} needed${g.day.high ? '. Must beat ' + g.day.high + ' to take the block; equal is a tie.' : '.'}</span></div>
        <div class="picks">${order.map((p) => {
          const can = p.alive || p.ghostVote, on = nm.voters.indexOf(p.id) >= 0;
          return `<button class="pk ${on ? 'on' : ''} ${p.alive ? '' : 'dead'}" data-act="vote-toggle" data-pid="${p.id}" ${can ? '' : 'disabled'} aria-pressed="${on}"><span class="s">${seatNo(p.id)}</span><span class="n">${esc(p.name)}</span>${p.alive ? '' : `<span class="x">${p.ghostVote ? 'ghost vote' : 'no vote'}</span>`}</button>`;
        }).join('')}</div>
        <p class="small muted">A dead player who votes spends their only ghost vote.</p>
        <div class="btns"><button class="btn primary" data-act="vote-lock">Lock in ${plural(count, 'vote')}</button><button class="btn" data-act="nom-cancel">Withdraw nomination</button></div>`);
    }
    const res = g.day.noms.filter((x) => x.id === nm.nomId)[0];
    const on = P(nm.on).name;
    const text = res.result === 'block' ? `${on} is about to die. They will be executed at the end of the day unless a later vote gets more than ${res.count}.`
      : res.result === 'tie' ? `That ties the highest vote today, so now nobody is about to die. A later vote needs more than ${res.count}.`
      : `Not enough. ${on} is safe from this nomination.`;
    return sheetWrap(plural(res.count, 'vote') + ' on ' + on, `${say(esc(plural(res.count, 'vote') + '. ' + text))}<button class="btn primary block" data-act="sheet-close">Done</button>`);
  }
  function sheetSlayer(sh) {
    const g = G(), s = P(sh.pid);
    let body = `<p class="small muted">${esc(s.name)} publicly picks a player. This works once per game.</p><div class="picks">${g.players.map((p, i) => `<button class="pk ${sh.target === p.id ? 'on' : ''} ${p.alive ? '' : 'dead'}" data-act="slayer-target" data-pid="${p.id}"><span class="s">${i + 1}</span><span class="n">${esc(p.name)}</span></button>`).join('')}</div>`;
    if (sh.target) {
      const plan = E.planSlayer(g, s.id, sh.target), t = P(sh.target);
      body += `<p class="note ${plan.hit ? 'bad' : ''}">${lk(plan.note)}</p><div class="btns">
        <button class="btn ${plan.hit ? 'primary' : ''}" data-act="slayer-fire" data-dies="1">${esc(t.name)} dies</button>
        <button class="btn ${plan.hit ? '' : 'primary'}" data-act="slayer-fire" data-dies="0">Nothing happens</button></div>`;
    }
    return sheetWrap('Slayer shot', body);
  }
  const STEP_SUMMARY = {
    dusk: 'Everyone closes their eyes.',
    minioninfo: 'The Minions wake together and are shown who the Demon is.',
    demoninfo: 'The Demon is shown the Minions, then three characters that are not in play.',
    poisoner: 'Points at a player, who is poisoned until the next dusk.',
    nun: 'Points at another player, who is safe from the Demon tonight.',
    witch: 'Points at a player. If that player nominates tomorrow, they die.',
    'told-pre': 'Wake them and show them their new character.',
    'told-post': 'Wake them and show them their new character.',
    imp: 'Points at a player to kill. Choosing themself passes the role to a Minion.',
    fanggu: 'Points at a player to kill. The first Outsider attacked becomes the Fang Gu instead.',
    nodashii: 'Points at a player to kill.',
    ravenkeeper: 'Points at any player and is shown that player\'s character.',
    empath: 'Is shown how many of their two living neighbours are evil.',
    fortuneteller: 'Points at two players and learns whether either is a Demon.',
    undertaker: 'Is shown the character of the player executed today.',
    dreamer: 'Points at another player and is shown one good and one evil character.',
    oracle: 'Is shown how many dead players are evil.',
    seamstress: 'May point at two other players to learn whether they share an alignment. Once per game.',
    dawn: 'Everyone opens their eyes. You announce who died.'
  };
  function sheetAhead(sh) {
    const g = G(), n = sh.n, rows = E.previewNight(g, n);
    const current = g.phase === 'night' && g.nightNum === n;
    const base = g.phase === 'night' ? g.nightNum : g.nightNum + 1;
    const tabs = [base, base + 1].map((k) => `<button class="${k === n ? 'on' : ''}" data-act="ahead-open" data-n="${k}" aria-pressed="${k === n}">Night ${k}${k === base ? (g.phase === 'night' ? ', now' : ', next') : ''}</button>`).join('');
    const body = rows.map((r, i) => {
      const actors = r.actors.map((pid) => P(pid));
      const here = current && g.night.stepId === r.id, done = current && g.night.done[r.id] && !here;
      const who = actors.map((p) => `${esc(p.name)}${E.impaired(g, p) ? ' <span class="tag bad">not working</span>' : ''}`).join(', ');
      const structural = ['dusk', 'dawn', 'minioninfo', 'demoninfo', 'told-pre', 'told-post'].indexOf(r.id) >= 0;
      return `<div class="ahead ${here ? 'here' : ''} ${r.state === 'maybe' ? 'maybe' : ''}"><span class="seat">${i + 1}</span><div class="grow stack" style="gap:2px">
        <span class="t1">${structural ? esc(stepTitle(r.id)) : cl(r.id)}${who ? ' <span class="who2">· ' + who + '</span>' : ''}${here ? ' <span class="tag warn">you are here</span>' : ''}${done ? ' <span class="tag ok">done</span>' : ''}</span>
        <span class="small muted">${esc(STEP_SUMMARY[r.id] || C(r.id).ability)}</span>
        ${r.note ? `<span class="small c-warn">${esc(r.note)}</span>` : ''}</div>
        ${current && !here ? `<button class="btn sm" data-act="ahead-go" data-id="${esc(r.id)}">Go</button>` : ''}</div>`;
    }).join('');
    const later = !current && n > 1;
    return sheetWrap('Night ' + n + ' at a glance', `
      ${g.phase === 'night' || g.phase === 'day' ? `<div class="seg" role="group" aria-label="Which night">${tabs}</div>` : ''}
      <p class="small muted">${current ? 'Reading this moves nothing. You stay on the step marked below.' : later ? 'Worked out from who is alive right now. It will change if players die or roles change first.' : 'Who wakes on the first night, in order.'}</p>
      ${n < E.demonFrom(g) && n > 1 ? '<p class="note warn">House rule: the Demon does not attack on this night.</p>' : ''}
      <div>${body}</div>`);
  }
  function summaryText(h) {
    return [(h.winner === 'good' ? 'Good wins' : 'Evil wins') + ' after ' + plural(h.nights, 'night') + '. ' + h.reason].concat(
      h.players.map((p, i) => (i + 1) + '. ' + p.name + ': ' + p.char + (p.believes ? ' (thought they were the ' + p.believes + ')' : '') + (p.alive ? '' : ', dead'))).join('\n');
  }
  function gameRecord(g) {
    return { at: Date.now(), id: g.id, winner: g.winner, reason: g.winReason, nights: g.nightNum, count: g.players.length,
      players: g.players.map((p) => ({ name: p.name, char: cname(p.char), team: C(p.char).team, believes: p.char === 'drunk' && p.believes ? cname(p.believes) : '', alive: p.alive })) };
  }
  /* Keep a short record of a finished game. Ending the same game twice (after an undo) replaces its record. */
  function remember(g) {
    S.history = [gameRecord(g)].concat(S.history.filter((h) => h.id !== g.id)).slice(0, 30);
  }
  function sheetHistory() {
    if (!S.history.length) return sheetWrap('Past games', '<p class="muted">No finished games yet. They appear here once you end one.</p>');
    const good = S.history.filter((h) => h.winner === 'good').length;
    return sheetWrap('Past games', `<p class="small muted">${plural(S.history.length, 'game')} kept on this device: good won ${good}, evil won ${S.history.length - good}.</p>
      <div>${S.history.map((h, i) => `<details><summary><span class="grow">${new Date(h.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · ${h.count} players · <span class="c-${h.winner}">${h.winner === 'good' ? 'Good' : 'Evil'} won</span></span></summary>
        <div class="stack"><p>${esc(h.reason)} ${plural(h.nights, 'night')}.</p>${h.players.map((p, k) => `<p>${k + 1}. ${esc(p.name)}: <span class="c-${p.team}">${esc(p.char)}</span>${p.believes ? ' (thought they were the ' + esc(p.believes) + ')' : ''}${p.alive ? '' : ', dead'}</p>`).join('')}
        <button class="btn sm" data-act="history-copy" data-i="${i}">Copy this result</button></div></details>`).join('')}</div>
      <button class="btn sm danger" data-act="history-clear-ask">Clear past games</button>`);
  }
  function copyText(text, done) {
    try { navigator.clipboard.writeText(text).then(() => toast(done), () => { U.sheet = { type: 'copy', text: text }; renderSheet(); }); }
    catch (e) { U.sheet = { type: 'copy', text: text }; renderSheet(); }
  }
  function rescued() { try { const r = localStorage.getItem(KEY + '.rescue'); return r ? JSON.parse(r) : null; } catch (e) { return null; } }
  function reportText() {
    let ua = '';
    try { ua = navigator.userAgent; } catch (e) { ua = ''; }
    return JSON.stringify({ app: 'Storyteller\'s Grimoire', version: VERSION, at: new Date().toISOString(), device: ua,
      screen: window.innerWidth + 'x' + window.innerHeight, faults: errLog, lastSteps: recent.slice(-30), save: S, setAside: rescued() });
  }
  function sheetMenu() {
    const g = G();
    const playing = g && (g.phase === 'night' || g.phase === 'day');
    return sheetWrap('Menu', `<div class="stack">
      <button class="btn block" data-act="undo" ${undoStack.length ? '' : 'disabled'}>Undo the last step</button>
      <button class="btn block" data-act="msg-open">Show a player a written message</button>
      <button class="btn block" data-act="tv-open">Make the sheet for the TV</button>
      ${!playing ? '' : g.night ? `<button class="btn block" data-act="ahead-open" data-n="${g.nightNum}">Look ahead at tonight</button>` : g.day ? `<button class="btn block" data-act="ahead-open" data-n="${g.nightNum + 1}">Look ahead at tonight</button>` : ''}
      ${playing ? '<button class="btn block" data-act="end-open">End the game and name the winner</button>' : ''}
      ${g ? '<button class="btn block danger" data-act="abandon-ask">Abandon this game and start over</button>' : ''}
      <button class="btn block" data-act="history-open">Past games${S.history.length ? ' (' + S.history.length + ')' : ''}</button>
      <button class="btn block" data-act="backup-open">Back up or move this game</button>
      <div class="stack"><span class="eyebrow">Text size</span><div class="seg" role="group" aria-label="Text size">${[['normal', 'Normal'], ['large', 'Large'], ['larger', 'Larger']].map((t) => `<button class="${S.ui.text === t[0] ? 'on' : ''}" data-act="text-size" data-v="${t[0]}" aria-pressed="${S.ui.text === t[0]}">${t[1]}</button>`).join('')}</div></div>
      <button class="btn block" data-act="report-open">Report a problem${errLog.length ? ' (' + errLog.length + ' logged)' : ''}</button>
      <claude-share></claude-share></div>
      <p class="small muted">Version ${VERSION}. Your game is saved on this device as you go, and the screen stays awake during a game where the phone allows it. Unofficial helper for running Blood on the Clocktower in person; not affiliated with The Pandemonium Institute.</p>`);
  }
  function customForm(sh) {
    const c = sh.char;
    const opt = (v, label, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${label}</option>`;
    const wake = c.first && c.other ? 'both' : c.first ? 'first' : c.other ? 'other' : 'none';
    const placed = !!(c.afterFirst || c.afterOther);
    return `
      <label class="field" for="cc-name">Name<input type="text" id="cc-name" data-in="ccname" value="${esc(c.name)}" maxlength="40" autocomplete="off" autocapitalize="words"></label>
      <div class="row"><label class="field" for="cc-icon" style="width:96px">Symbol<input type="text" id="cc-icon" data-in="ccicon" ${c.icon ? 'data-touched="1"' : ''} value="${esc(c.icon)}" maxlength="8" autocomplete="off"></label>
      <label class="field grow" for="cc-team">Type<select id="cc-team">${ALL_TEAMS.map((t) => opt(t, teamName(t), c.team)).join('')}</select></label></div>
      <label class="field" for="cc-ability">Ability, as you would read it to a player<textarea id="cc-ability" maxlength="400">${esc(c.ability)}</textarea></label>
      <label class="field" for="cc-wake">Wakes at night<select id="cc-wake">${opt('none', 'Never', wake)}${opt('first', 'First night only', wake)}${opt('other', 'Every night except the first', wake)}${opt('both', 'Every night', wake)}</select></label>
      <label class="field" for="cc-when">Position in the night<select id="cc-when">${placed ? opt('auto', 'Where the published night order puts it', 'auto') : ''}${opt('early', 'Before the Demon acts', placed ? '' : c.when)}${opt('late', 'After the Demon acts', placed ? '' : c.when)}</select></label>
      <label class="field" for="cc-mod">Effect on setup<select id="cc-mod">${opt(0, 'None', c.outsiderMod)}${opt(1, 'One extra Outsider, one fewer Townsfolk', c.outsiderMod)}${opt(2, 'Two extra Outsiders, two fewer Townsfolk', c.outsiderMod)}${opt(-1, 'One fewer Outsider, one extra Townsfolk', c.outsiderMod)}</select></label>
      <label class="field" for="cc-rem">Reminders to offer, separated by commas<input type="text" id="cc-rem" value="${esc((c.reminders || []).join(', '))}" maxlength="200" autocomplete="off" placeholder="e.g. Chosen, No ability"></label>
      <p class="small muted">The app wakes this character at the right time and shows its ability, with quick buttons to mark a death or place a reminder. You decide what the ability does.</p>
      <div class="btns"><button class="btn primary" data-act="custom-save">Save character</button>${sh.isNew ? '' : '<button class="btn danger" data-act="custom-del">Delete</button>'}</div>`;
  }
  function sheetCustom(sh) { return sheetWrap('Edit ' + (sh.char.name || 'character'), customForm(sh)); }

  // ---------- adding characters: search online, paste a script, or write your own ----------
  const builtIn = (id) => D.CHARACTERS.filter((c) => c.id === id)[0] || null;
  const added = (id) => S.setup.custom.filter((c) => c.id === id)[0] || null;
  /* Pair rulings that apply to the script being set up, taken from the online list while it is loaded. */
  function syncJinxes() {
    const cat = U.cat.data;
    const have = (id) => !!builtIn(id) || !!added(id);
    if (cat && cat.jinxes) {
      const scriptId = (n) => (builtIn(n) ? n : added('x_' + n) ? 'x_' + n : null);
      S.setup.jinxes = cat.jinxes.map((j) => ({ a: scriptId(j.a), b: scriptId(j.b), text: j.text })).filter((j) => j.a && j.b);
    } else {
      S.setup.jinxes = (S.setup.jinxes || []).filter((j) => have(j.a) && have(j.b));
    }
  }
  /* The rulings that matter for a set of characters. */
  function jinxesAmong(ids) {
    const all = G() ? (G().jinxes || []) : (S.setup.jinxes || []);
    return all.filter((j) => ids.indexOf(j.a) >= 0 && ids.indexOf(j.b) >= 0);
  }
  function ensureCatalog() {
    const cat = U.cat;
    if (cat.state === 'ready' || cat.state === 'loading') return;
    cat.state = 'loading'; cat.msg = '';
    CAT.load().then((data) => { cat.data = data; cat.state = 'ready'; const was = JSON.stringify(S.setup.jinxes || []); syncJinxes(); if (JSON.stringify(S.setup.jinxes) !== was) saveLocal(); }, (err) => {
      cat.state = 'error';
      cat.msg = window.claude ? 'The online lookup cannot run inside Claude, which blocks pages from reaching other sites. Open the app at its own web address to search, or write the character yourself here.'
        : 'Could not reach the character list. Check your connection and try again, or write the character yourself.';
      if (!window.claude) noteError('catalogue', err);
    }).then(() => { if (U.sheet && U.sheet.type === 'addchar') { if (document.activeElement && document.activeElement.id === 'cat-q') paintResults(); else renderSheet(); } });
  }
  function catResults() {
    const cat = U.cat;
    if (cat.state === 'idle' || cat.state === 'loading') return '<p class="muted">Looking up characters…</p>';
    if (cat.state === 'error') return `<p class="note warn">${esc(cat.msg)}</p><button class="btn sm" data-act="cat-retry">Try again</button>`;
    const hits = CAT.search(cat.data, cat.q, cat.team), shown = hits.slice(0, 30);
    if (!hits.length) return '<p class="muted">Nothing matches. Try fewer or different words, or write the character yourself.</p>';
    return `<p class="small muted">${hits.length > shown.length ? 'Showing 30 of ' + hits.length + '. Type more to narrow it down.' : plural(hits.length, 'character')}</p>
      <div>${shown.map((r) => {
        const id = 'x_' + CAT.normId(r.id), own = builtIn(CAT.normId(r.id)), mine = added(id);
        const on = own ? !!S.setup.script[own.id] : !!mine && S.setup.script[id] !== false;
        const btn = own ? (on ? '<span class="tag ok">on your script</span>' : `<button class="btn sm" data-act="cat-on" data-id="${esc(own.id)}">Switch on</button>`)
          : mine ? `<button class="btn sm" data-act="cat-remove" data-id="${esc(id)}">Remove</button>` : `<button class="btn sm primary" data-act="cat-add" data-id="${esc(r.id)}">Add</button>`;
        return `<div class="char-row"><span class="disc sm t-${r.team}"><span class="ico">${esc(mine ? mine.icon : own ? own.icon : CAT.guessIcon(r.name, r.team))}</span></span>
          <div class="grow"><span class="t1">${esc(CAT.clean(r.name, 40))}</span> <span class="small c-${r.team}">${teamName(r.team)}</span>${mine ? ' <span class="tag ok">added</span>' : ''}<p>${esc(CAT.clean(r.ability, 400))}</p></div>${btn}</div>`;
      }).join('')}</div>`;
  }
  function paintResults() { const el = document.getElementById('cat-results'); if (el) el.innerHTML = catResults(); }
  function sheetAddChar(sh) {
    const cat = U.cat;
    const tabs = `<div class="seg" role="group" aria-label="How to add">${[['find', 'Search online'], ['paste', 'Paste a script'], ['own', 'Write your own']].map((t) => `<button class="${sh.tab === t[0] ? 'on' : ''}" data-act="add-tab" data-t="${t[0]}" aria-pressed="${sh.tab === t[0]}">${t[1]}</button>`).join('')}</div>`;
    const credit = `<p class="small muted">Character details are looked up live from the game publisher's files for tool makers. They belong to The Pandemonium Institute and are used under its <a href="${CAT.POLICY}" target="_blank" rel="noopener">community content policy</a>. Only the characters you add are kept, on this device.</p>`;
    let body = '';
    if (sh.tab === 'own') body = customForm(sh);
    else if (sh.tab === 'paste') {
      body = `<p class="small muted">Paste the contents of a script file: a JSON list of character names, as made by the official script tool and most script sites.</p>
        <label class="field" for="script-in">Script<textarea id="script-in" placeholder='["chef", "empath", "imp"]' autocapitalize="off" autocomplete="off" spellcheck="false"></textarea></label>
        <div class="char-row"><div class="grow"><span class="t1">Make my script exactly this list</span><p>Switches off everything that is not in the pasted script. Leave off to add to what you have.</p></div>
          <button class="switch ${cat.exact ? 'on' : ''}" data-act="cat-exact" role="switch" aria-checked="${cat.exact}" aria-label="Make my script exactly this list"></button></div>
        <button class="btn primary block" data-act="script-import">Add from this script</button>
        ${cat.report ? `<p class="note ${cat.reportBad ? 'warn' : 'ok'}" id="script-report">${esc(cat.report)}</p>` : ''}${credit}`;
    } else {
      body = `<label class="field" for="cat-q">Search by name, or by what it does<input type="text" id="cat-q" data-in="catq" value="${esc(cat.q)}" placeholder="e.g. protect, learn, poison" autocomplete="off" autocapitalize="off" enterkeyhint="search"></label>
        <div class="seg wrap" role="group" aria-label="Type">${[['all', 'All']].concat(ALL_TEAMS.map((t) => [t, D.TEAMS[t].plural])).map((t) => `<button class="${cat.team === t[0] ? 'on' : ''}" data-act="cat-team" data-t="${t[0]}" aria-pressed="${cat.team === t[0]}">${t[1]}</button>`).join('')}</div>
        <div id="cat-results">${catResults()}</div>
        <p class="small muted">Travellers and Fabled are left out: the app does not run them yet.</p>${credit}`;
    }
    return sheetWrap('Add characters', tabs + body);
  }
  /* Add one catalogue character to the script being set up. Returns its name, or '' if it could not be added. */
  function addFromCatalog(rawId) {
    const role = U.cat.data.roles.filter((r) => r.id === rawId)[0];
    if (!role) return '';
    const c = CAT.toCharacter(U.cat.data, role);
    if (builtIn(CAT.normId(role.id)) || !c.name) return '';
    const list = S.setup.custom, i = list.findIndex((x) => x.id === c.id);
    if (i >= 0) list[i] = Object.assign({}, c, { icon: list[i].icon }); else list.push(c);
    S.setup.script[c.id] = true;
    return c.name;
  }
  function renderSheet() {
    const layer = $('#sheet-layer');
    // A sheet about the game cannot outlive the game.
    if (U.sheet && !G() && ['menu', 'custom', 'addchar', 'confirm', 'backup', 'report', 'msg', 'history', 'copy', 'names'].indexOf(U.sheet.type) < 0) { U.sheet = null; U.nom = null; }
    if (U.sheet && G() && (U.sheet.type === 'addchar' || U.sheet.type === 'custom')) U.sheet = null; // the script is locked during a game
    const sh = U.sheet;
    if (!sh) { layer.innerHTML = ''; lastSheet = ''; return; }
    const g = G();
    let html = '';
    if (sh.type === 'player') html = sheetPlayer(sh);
    else if (sh.type === 'char') html = sheetWrap('Character for ' + P(sh.pid).name, (g.phase === 'review' ? '' : '<p class="small muted">Only characters on this game\'s list are offered, so nothing new appears mid-game.</p>') + charChoices('char-set', `data-pid="${sh.pid}"`));
    else if (sh.type === 'believes') html = sheetWrap('The Drunk thinks they are…', `<p class="small muted">Choose a Townsfolk that is not in play.</p>` + charChoices('believes-set', `data-pid="${sh.pid}"`, (id, t) => t === 'townsfolk' && !g.players.some((p) => p.char === id)));
    else if (sh.type === 'bluff') html = sheetWrap('Choose a bluff', charChoices('bluff-set', `data-i="${sh.i}"`, (id, t) => (t === 'townsfolk' || t === 'outsider') && !g.players.some((p) => p.char === id) && g.bluffs.indexOf(id) < 0));
    else if (sh.type === 'herring') html = sheetWrap('Red herring', `<p class="small muted">One good player who reads as a Demon to the Fortune Teller.</p><div class="picks">${g.players.map((p, i) => `<button class="pk ${E.hasMark(p, 'redherring') ? 'on' : ''}" data-act="herring-set" data-pid="${p.id}" ${p.align === 'good' ? '' : 'disabled'}><span class="s">${i + 1}</span><span class="n">${esc(p.name)}</span></button>`).join('')}</div>`);
    else if (sh.type === 'reminder') html = sheetWrap('Reminder for ' + P(sh.pid).name, `<div class="stack">
        ${[['poisoned', 'Poisoned', 'Ability stops working'], ['drunk', 'Drunk', 'Ability stops working'], ['protected', 'Safe from the Demon', 'Clears at dawn'], ['cursed', 'Witch-cursed', 'Dies if they nominate', 'witch'], ['redherring', 'Red herring', 'Reads as a Demon to the Fortune Teller', 'fortuneteller']].filter((r) => !r[3] || inPlayNow(r[3])).map((r) => `<button class="btn block col" data-act="rem-add" data-pid="${sh.pid}" data-kind="${r[0]}" data-text="${r[1]}">${r[1]}<span class="sub">${r[2]}</span></button>`).join('')}</div>
        ${g.players.map((q) => C(q.char)).filter((c, i, arr) => (c.reminders || []).length && arr.indexOf(c) === i).map((c) => `<div class="stack"><span class="eyebrow">${esc(c.name)}</span><div class="btns">${c.reminders.map((r) => `<button class="btn sm" data-act="rem-add" data-pid="${sh.pid}" data-kind="custom" data-text="${esc(c.name + ': ' + r)}">${esc(r)}</button>`).join('')}</div></div>`).join('')}
        <label class="field" for="rem-text">Or write your own<input type="text" id="rem-text" maxlength="30" placeholder="e.g. Claimed Empath" autocomplete="off"></label>
        <button class="btn block" data-act="rem-add-custom" data-pid="${sh.pid}">Add this note</button>
        <p class="small muted">Reminders you add by hand stay until you remove them.</p>`);
    else if (sh.type === 'nom') html = sheetNom();
    else if (sh.type === 'slayer') html = sheetSlayer(sh);
    else if (sh.type === 'menu') html = sheetMenu();
    else if (sh.type === 'ahead') html = sheetAhead(sh);
    else if (sh.type === 'history') html = sheetHistory();
    else if (sh.type === 'copy') html = sheetWrap('Copy this text', `<p class="small muted">Select it all and copy.</p><textarea id="copy-out" readonly aria-label="Text to copy">${esc(sh.text)}</textarea>`);
    else if (sh.type === 'names') html = sheetWrap('Who is playing?', `<label class="field" for="names-in">One name per line, or separated by commas, in seating order clockwise<textarea id="names-in" autocapitalize="words" autocomplete="off" placeholder="Ada, Bram, Cleo…">${esc(S.setup.names.slice(0, S.setup.count).filter(Boolean).join('\n'))}</textarea></label>
        <p class="small muted">The number of players is set from the list. A game seats ${D.MIN_PLAYERS} to ${D.MAX_PLAYERS}.</p><button class="btn primary block" data-act="names-set">Seat these players</button>`);
    else if (sh.type === 'report') html = sheetWrap('Report a problem', `<p class="small muted">${errLog.length ? 'The app logged ' + plural(errLog.length, 'fault') + '. ' : 'No faults have been logged. If something looked wrong anyway, this still helps. '}Copy this report and paste it to whoever looks after the app, with a line about what you saw. It includes the current game, secrets and all.</p>
        <textarea id="report-out" readonly aria-label="Problem report">${esc(reportText())}</textarea>
        <div class="btns"><button class="btn primary" data-act="report-copy">Copy the report</button>${errLog.length ? '<button class="btn" data-act="report-clear">Clear the fault log</button>' : ''}</div>`);
    else if (sh.type === 'custom') html = sheetCustom(sh);
    else if (sh.type === 'addchar') html = sheetAddChar(sh);
    else if (sh.type === 'confirm') html = sheetWrap(sh.title, `<p>${esc(sh.text)}</p><div class="btns"><button class="btn ${sh.danger ? 'danger' : 'primary'}" data-act="${sh.act}">${esc(sh.yes)}</button><button class="btn" data-act="sheet-close">Cancel</button></div>`);
    else if (sh.type === 'end') html = sheetWrap('End the game', `<p>Who won?</p><div class="btns"><button class="btn" data-act="end-set" data-team="good">Good wins</button><button class="btn" data-act="end-set" data-team="evil">Evil wins</button></div>`);
    else if (sh.type === 'msg') html = sheetWrap('Message for a player', `<label class="field" for="msg-text">What should the card say?<textarea id="msg-text" maxlength="140" placeholder="e.g. Did you nominate today?"></textarea></label><button class="btn primary block" data-act="msg-show">Show it full screen</button>`);
    else if (sh.type === 'backup') html = sheetWrap('Back up or move this game', `<p class="small muted">Copy this code to keep a backup, or to carry the game to another device. It contains every secret, so keep it away from players.</p>
        <textarea id="backup-out" readonly aria-label="Save code">${esc(JSON.stringify(S))}</textarea><button class="btn block" data-act="backup-copy">Copy the code</button>
        <label class="field" for="backup-in">Restore from a code<textarea id="backup-in" placeholder="Paste a save code here"></textarea></label><button class="btn block" data-act="backup-load">Restore</button>`);
    const key = sh.type + (sh.pid || '') + (sh.n || '') + (sh.tab || '') + (U.nom ? U.nom.step : '');
    const old = layer.querySelector('.sheet-body');
    const keep = old && key === lastSheet ? old.scrollTop : 0;
    layer.innerHTML = html;
    const body = layer.querySelector('.sheet-body');
    if (body) body.scrollTop = keep;
    lastSheet = key;
  }

  // ---------- full-screen cards for players ----------
  function renderCard() {
    const layer = $('#card-layer'), c = U.card;
    if (!c) { layer.innerHTML = ''; return; }
    layer.innerHTML = `<div class="show">${c.title ? `<h2>${esc(c.title)}</h2>` : ''}
      ${c.big !== undefined ? `<div class="big num">${esc(c.big)}</div>` : ''}
      ${c.names ? `<div class="names">${c.names.map(esc).join('<br>')}</div>` : ''}
      ${c.tokens ? `<div class="toks">${c.tokens.map((id) => `<button class="tokc" data-act="char-info" data-char="${esc(id)}" aria-label="What the ${esc(cname(id))} does">${disc(id, 'lg')}<b>${esc(cname(id))}</b>${c.text ? '' : '<span class="small muted">tap to read</span>'}</button>`).join('')}</div>` : ''}
      ${c.text ? `<p class="abil">${esc(c.text)}</p>` : ''}</div>
      <div class="show-foot"><button class="btn block" data-act="card-close">Storyteller: close</button></div>`;
  }
  function showCard(card) { U.card = card; renderCard(); }
  function sheetModel(mode) {
    const g = G(), count = g ? g.count : S.setup.count, dist = D.DIST[count];
    const ids = g ? E.sheetIds(g, mode) : E.scriptIds(S.setup);
    const rules = (g ? E.houseRules(g) : []).map((r) => 'House rule: ' + r);
    return {
      title: 'Tonight\'s characters',
      subtitle: g && mode === 'compact' ? 'Every character in play is on this sheet. So are several that are not.' : 'Any of these characters could be in play.',
      right: [count + ' players', 'Usual split: ' + dist[0] + ' Townsfolk · ' + plural(dist[1], 'Outsider') + ' · ' + plural(dist[2], 'Minion') + ' · ' + dist[3] + ' Demon'],
      footer: ['* Not on the first night.'].concat(rules),
      count: ids.length,
      groups: ALL_TEAMS.map((t) => ({ team: t, name: D.TEAMS[t].plural, chars: ids.filter((id) => C(id).team === t).map((id) => { const c = C(id); return { icon: c.icon, name: c.name, ability: c.ability }; }) }))
    };
  }
  let tvBlob = null, tvUrl = null, tvJob = 0;
  function renderTv() {
    const layer = $('#tv-layer'), tv = U.tv;
    if (!tv) { layer.innerHTML = ''; return; }
    const g = G(), model = sheetModel(tv.mode);
    layer.innerHTML = `<div class="tv" role="dialog" aria-modal="true" aria-label="Sheet for the TV">
      <div class="sheet-head"><h3>Sheet for the TV</h3><button class="icon-btn" data-act="tv-close" aria-label="Close">✕</button></div>
      <div class="sheet-body">
        <p class="small muted">A picture listing ${model.count} characters and what they do. It never shows who is who, so it is safe for every player to see.</p>
        <div class="tv-frame"><img id="tv-img" alt="Reference sheet listing ${model.count} characters and their abilities" hidden><p id="tv-wait" class="muted small">Drawing the sheet…</p></div>
        ${g ? `<div class="seg" role="group" aria-label="What to include"><button class="${tv.mode === 'compact' ? 'on' : ''}" data-act="tv-mode" data-m="compact" aria-pressed="${tv.mode === 'compact'}">In play, plus decoys</button><button class="${tv.mode === 'full' ? 'on' : ''}" data-act="tv-mode" data-m="full" aria-pressed="${tv.mode === 'full'}">Whole script</button></div>
        <p class="small muted">${tv.mode === 'compact' ? 'Shows every character in play' + (E.evilMeets(g) ? ', the Demon\'s bluffs' : '') + (g.players.some((p) => p.char === 'drunk') ? ', the Drunk\'s false character' : '') + ' and a few more that are not in play, all mixed in script order.' : 'Shows every character on the script.'} This is the game\'s list: the app only ever suggests or shows characters from it.${g.phase === 'night' || g.phase === 'day' ? ' If you change it now, put the new picture up.' : ''}</p>` : '<p class="small muted">No game is dealt yet, so this shows the whole script. Open it again after the deal for a sheet built around tonight\'s game.</p>'}
        <div class="btns"><button class="btn primary" data-act="tv-save">Save or share the picture</button>${g && tv.mode === 'compact' ? '<button class="btn" data-act="tv-shuffle">Pick different decoys</button>' : ''}</div>
        <p class="small muted">To put it on the TV from an iPhone: save it to Photos, open it there, and use AirPlay or Screen Mirroring. You can also touch and hold the picture to save or copy it.</p>
      </div></div>`;
    const job = ++tvJob;
    const fonts = (document.fonts && document.fonts.load) ? Promise.all([document.fonts.load('700 40px "Grenze Gotisch"'), document.fonts.load('400 20px "Alegreya Sans"'), document.fonts.load('700 20px "Alegreya Sans"')]) : Promise.resolve();
    Promise.race([fonts, new Promise((r) => setTimeout(r, 2500))]).catch(() => {}).then(() => {
      if (job !== tvJob || !U.tv) return;
      const canvas = document.createElement('canvas');
      window.CT_SHEET.draw(canvas, model);
      canvas.toBlob((blob) => {
        if (job !== tvJob || !blob) return;
        if (tvUrl) URL.revokeObjectURL(tvUrl);
        tvBlob = blob; tvUrl = URL.createObjectURL(blob);
        const img = document.getElementById('tv-img'), wait = document.getElementById('tv-wait');
        if (img) { img.src = tvUrl; img.hidden = false; }
        if (wait) wait.remove();
      }, 'image/png');
    });
  }
  async function saveTv() {
    if (!tvBlob) { toast('The picture is still being drawn.'); return; }
    const name = 'tonights-characters.png';
    try {
      const dl = window.claude && window.claude.use ? await Promise.race([window.claude.use('downloads'), new Promise((r) => setTimeout(() => r(null), 1500))]) : null;
      if (dl) { await dl.save({ filename: name, data: tvBlob }); toast('Saved.'); return; }
    } catch (e) {
      if (e && e.code === 'declined') return;
    }
    try {
      const file = new File([tvBlob], name, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    try {
      const a = document.createElement('a');
      a.href = tvUrl; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      toast('If nothing was saved, touch and hold the picture instead.');
    } catch (e) { toast('Touch and hold the picture to save it.'); }
  }
  function renderInfo() {
    const layer = $('#info-layer'), id = U.info;
    if (!id) { layer.innerHTML = ''; return; }
    const c = C(id), align = D.TEAMS[c.team].align;
    layer.innerHTML = `<div class="info" role="dialog" aria-modal="true" aria-label="${esc(c.name)}">${disc(id, 'lg')}<h2>${esc(c.name)}</h2>
      <div class="row wrap" style="justify-content:center">${teamPill(c.team)}<span class="pill c-${align}">${align}</span></div>
      <p class="abil">${esc(c.ability)}</p><p class="small muted">${wakeText(c)}</p>
      ${jinxesAmong(listIds()).filter((j) => j.a === id || j.b === id).map((j) => `<p class="note" style="text-align:left">With the ${esc(cname(j.a === id ? j.b : j.a))}: ${esc(j.text)}</p>`).join('')}
      <button class="btn block" data-act="info-close">Close</button></div>`;
  }

  // ---------- actions ----------
  const A = {
    tab(d) { S.ui.tab = d.t; saveLocal(); render(); $('#main').scrollTop = 0; },
    undo() { undo(); },
    menu() { U.sheet = { type: 'menu' }; renderSheet(); },
    'ahead-open'(d) { U.sheet = { type: 'ahead', n: Number(d.n) || 1 }; renderSheet(); },
    'ahead-go'(d) { U.sheet = null; mutate(() => { G().night.stepId = d.id; }); $('#main').scrollTop = 0; },
    'tv-open'() { U.sheet = null; U.tv = { mode: G() ? (G().sheetMode === 'full' ? 'full' : 'compact') : 'full' }; render(); renderTv(); },
    'tv-close'() { U.tv = null; renderTv(); },
    'tv-mode'(d) { U.tv.mode = d.m; if (G()) commit(() => { G().sheetMode = d.m; E.prunePicks(G(), rng); }); renderTv(); },
    'tv-shuffle'() { if (G()) { commit(() => { E.rollSheetDecoys(G(), rng); E.prunePicks(G(), rng); }); renderTv(); } },
    'tv-save'() { saveTv(); },
    'sheet-close'() { U.sheet = null; U.nom = null; render(); },
    'card-close'() { U.card = null; renderCard(); },
    'char-info'(d) { U.info = d.char; renderInfo(); },
    'info-close'() { U.info = null; renderInfo(); },

    // setup
    'small-set'(d) {
      const sm = E.cleanSmall(S.setup.small);
      if (d.k === 'mode') sm.mode = d.v; else sm[d.k] = !sm[d.k];
      S.setup.small = sm; save(); render();
    },
    'style-set'(d) { S.setup.style = E.cleanStyle(Object.assign({}, S.setup.style, { [d.k]: d.v })); save(); render(); },
    count(d) { const st = S.setup; st.count = Math.max(D.MIN_PLAYERS, Math.min(D.MAX_PLAYERS, st.count + Number(d.d))); save(); render(); },
    move(d) {
      const i = Number(d.i), j = i + Number(d.d), n = S.setup.names;
      if (j < 0 || j >= S.setup.count) return;
      const t = n[i]; n[i] = n[j]; n[j] = t; save(); render();
    },
    'shuffle-seats'() {
      const st = S.setup, part = E.shuffle(st.names.slice(0, st.count), rng);
      st.names = part.concat(st.names.slice(st.count)); save(); render(); toast('Seating shuffled.');
    },
    'edit-script'() { S.ui.tab = 'script'; U.scriptTab = 'chars'; render(); $('#main').scrollTop = 0; },
    'script-tab'(d) { U.scriptTab = d.t; render(); $('#main').scrollTop = 0; },
    'toggle-char'(d) { const on = E.scriptIds(S.setup).indexOf(d.id) >= 0; S.setup.script[d.id] = !on; save(); render(); },
    'custom-new'() { U.cat.q = ''; U.cat.team = 'all'; U.cat.report = ''; U.sheet = { type: 'addchar', tab: 'find', isNew: true, char: blankChar() }; renderSheet(); ensureCatalog(); },
    'add-tab'(d) { U.sheet.tab = d.t; if (d.t === 'own' && !U.sheet.char) U.sheet.char = blankChar(); U.cat.report = ''; renderSheet(); if (d.t === 'find') ensureCatalog(); },
    'cat-team'(d) { U.cat.team = d.t; renderSheet(); },
    'cat-retry'() { U.cat.state = 'idle'; CAT.reset(); renderSheet(); ensureCatalog(); },
    'cat-exact'() { U.cat.exact = !U.cat.exact; const keep = document.getElementById('script-in').value; renderSheet(); document.getElementById('script-in').value = keep; },
    'cat-add'(d) { const name = addFromCatalog(d.id); if (name) { syncJinxes(); save(); render(); toast(name + ' added to your script.'); } },
    'cat-remove'(d) { S.setup.custom = S.setup.custom.filter((x) => x.id !== d.id); delete S.setup.script[d.id]; syncJinxes(); save(); render(); },
    'cat-on'(d) { S.setup.script[d.id] = true; save(); render(); },
    'script-import'() {
      const cat = U.cat, text = document.getElementById('script-in').value.trim();
      let parsed = null;
      try { parsed = CAT.parseScript(text); } catch (e) { parsed = null; }
      if (!parsed || (!parsed.ids.length && !parsed.homebrew.length)) { cat.report = 'That does not look like a script file. It should be a list in square brackets.'; cat.reportBad = true; renderSheet(); document.getElementById('script-in').value = text; return; }
      const finish = () => {
        const wanted = [], addedNames = [], onNames = [], missing = [];
        parsed.homebrew.forEach((c) => { const list = S.setup.custom, i = list.findIndex((x) => x.id === c.id); if (i >= 0) list[i] = c; else list.push(c); S.setup.script[c.id] = true; wanted.push(c.id); addedNames.push(c.name); });
        parsed.ids.forEach((id) => {
          const own = builtIn(id);
          if (own) { S.setup.script[own.id] = true; wanted.push(own.id); onNames.push(own.name); return; }
          const role = cat.data ? cat.data.roles.filter((r) => CAT.normId(r.id) === id)[0] : null;
          const name = role ? addFromCatalog(role.id) : '';
          if (name) { wanted.push('x_' + id); addedNames.push(name); } else if (added('x_' + id)) { S.setup.script['x_' + id] = true; wanted.push('x_' + id); onNames.push(added('x_' + id).name); } else missing.push(id);
        });
        if (cat.exact && wanted.length) E.scriptIds(S.setup).forEach((id) => { if (wanted.indexOf(id) < 0) S.setup.script[id] = false; });
        syncJinxes();
        cat.reportBad = missing.length > 0;
        cat.report = (parsed.name ? '"' + parsed.name + '": ' : '') + [addedNames.length ? 'added ' + listAnd(addedNames) : '', onNames.length ? 'switched on ' + listAnd(onNames) : '',
          missing.length ? 'could not find ' + listAnd(missing) + (cat.state === 'error' ? ' (the online list could not be reached)' : ' (Travellers and Fabled are not supported)') : ''].filter(Boolean).join('; ') + '.';
        save(); render();
      };
      const needsLookup = parsed.ids.some((id) => !builtIn(id) && !added('x_' + id));
      if (!needsLookup || cat.state === 'ready') { finish(); return; }
      cat.report = 'Looking up characters…'; cat.reportBad = false; renderSheet(); document.getElementById('script-in').value = text;
      CAT.load().then((data) => { cat.data = data; cat.state = 'ready'; }, () => { cat.state = 'error'; }).then(() => { try { finish(); } catch (e) { noteError('script import', e); } });
    },
    'custom-edit'(d) { const c = S.setup.custom.filter((x) => x.id === d.id)[0]; if (c) { U.sheet = { type: 'custom', isNew: false, char: JSON.parse(JSON.stringify(c)) }; renderSheet(); } },
    'custom-save'() {
      const c = U.sheet.char, val = (id) => document.getElementById(id).value;
      const name = val('cc-name').trim();
      if (!name) { toast('Give the character a name.'); return; }
      const wake = val('cc-wake');
      const when = val('cc-when');
      Object.assign(c, { name: name, icon: val('cc-icon').trim() || CAT.guessIcon(name, val('cc-team')), team: val('cc-team'), ability: val('cc-ability').trim(),
        first: wake === 'first' || wake === 'both', other: wake === 'other' || wake === 'both', outsiderMod: Number(val('cc-mod')),
        reminders: val('cc-rem').split(',').map((r) => r.trim().slice(0, 40)).filter(Boolean).slice(0, 8) });
      if (when !== 'auto') { c.when = when; delete c.afterFirst; delete c.afterOther; }
      if (c.outsiderMod) c.setupByHand = false;
      const list = S.setup.custom, i = list.findIndex((x) => x.id === c.id);
      if (i >= 0) list[i] = c; else { list.push(c); S.setup.script[c.id] = true; }
      U.sheet = null; save(); render(); toast(name + ' saved.');
    },
    'custom-del'() {
      const id = U.sheet.char.id;
      S.setup.custom = S.setup.custom.filter((x) => x.id !== id); delete S.setup.script[id];
      syncJinxes();
      U.sheet = null; save(); render();
    },
    deal() {
      const g = E.newGame(S.setup, rng);
      if (g.error) { toast(g.error); return; }
      const seen = g.players.map((p) => p.name).filter((n) => !/^Player \d+$/.test(n));
      S.known = seen.concat(S.known.filter((n) => seen.indexOf(n) < 0)).slice(0, 80);
      pushUndo(); S.game = g; S.ui.tab = 'deal'; save(); render(); $('#main').scrollTop = 0;
    },

    // the deal
    reroll() { commit(() => { const r = E.rerollAll(G(), rng); if (r.error) toast(r.error); }); },
    reseat() { commit(() => E.reshuffleSeats(G(), rng)); },
    'to-setup'() { commit(() => { S.game = null; S.ui.tab = 'setup'; }); },
    'sheet-char'(d) { U.sheet = { type: 'char', pid: d.pid }; renderSheet(); },
    'char-set'(d) {
      commit(() => {
        const g = G(), p = P(d.pid), was = cname(p.char);
        E.setChar(g, d.pid, d.char, rng);
        if (g.phase !== 'review') E.log(g, 'Storyteller changes ' + p.name + ' from ' + was + ' to ' + cname(d.char) + '.');
        U.sheet = g.phase === 'review' ? null : { type: 'player', pid: d.pid };
      });
    },
    'sheet-believes'(d) { U.sheet = { type: 'believes', pid: d.pid }; renderSheet(); },
    'believes-set'(d) { commit(() => { P(d.pid).believes = d.char; if (G().phase === 'review') E.tidySetup(G(), rng); U.sheet = null; }); },
    'sheet-bluff'(d) { U.sheet = { type: 'bluff', i: Number(d.i) }; renderSheet(); },
    'bluff-set'(d) { commit(() => { G().bluffs[Number(d.i)] = d.char; U.sheet = null; }); },
    'sheet-herring'() { U.sheet = { type: 'herring' }; renderSheet(); },
    'herring-set'(d) {
      commit(() => {
        G().players.forEach((p) => E.removeMarks(p, 'redherring'));
        E.addMark(G(), P(d.pid), { kind: 'redherring', src: 'fortuneteller', text: 'Red herring' });
        U.sheet = null;
      });
    },
    'start-reveal'() { commit(() => { const g = G(); g.phase = 'reveal'; g.revealIdx = 0; U.reveal = false; }); },
    'reveal-show'() { U.reveal = true; render(); },
    'reveal-hide'() { U.reveal = false; mutate(() => { G().revealIdx++; }); },
    'reveal-back'() { U.reveal = false; mutate(() => { G().revealIdx = Math.max(0, G().revealIdx - 1); }); },
    'reveal-skip'() { U.reveal = false; mutate(() => { G().revealIdx = G().players.length; }); },
    'reveal-restart'() { U.reveal = false; mutate(() => { G().revealIdx = 0; }); },
    'begin-night1'() { U.reveal = false; commit(() => { E.beginFirstNight(G()); S.ui.tab = 'phase'; }); $('#main').scrollTop = 0; },

    // town
    'town-view'(d) { S.ui.townView = d.v; saveLocal(); render(); },
    player(d) { if (S.ui.townView === 'pub') { toast('Switch to Storyteller view to open a player.'); return; } U.sheet = { type: 'player', pid: d.pid }; renderSheet(); },
    'rem-open'(d) { U.sheet = { type: 'reminder', pid: d.pid }; renderSheet(); },
    'rem-add'(d) { commit(() => { E.addMark(G(), P(d.pid), { kind: d.kind, src: 'st', text: d.text, exp: d.kind === 'protected' ? 'dawn' : null }); U.sheet = { type: 'player', pid: d.pid }; }); },
    'rem-add-custom'(d) {
      const text = document.getElementById('rem-text').value.trim();
      if (!text) { toast('Type a note first.'); return; }
      commit(() => { E.addMark(G(), P(d.pid), { kind: 'custom', src: 'st', text: text }); U.sheet = { type: 'player', pid: d.pid }; });
    },
    'rem-del'(d) { commit(() => { const p = P(d.pid); p.reminders = p.reminders.filter((r) => r.id !== d.id); }); },
    kill(d) { commit(() => { const g = G(), p = P(d.pid); E.log(g, p.name + ' dies (marked by the Storyteller).'); E.killPlayer(g, d.pid, 'storyteller'); }); },
    execute(d) { commit(() => { E.execute(G(), d.pid); U.sheet = null; S.ui.tab = 'phase'; }); },
    revive(d) { commit(() => E.revive(G(), d.pid)); },
    ghost(d) { commit(() => { const p = P(d.pid); p.ghostVote = !p.ghostVote; }); },
    'flip-align'(d) { commit(() => { const p = P(d.pid); p.align = p.align === 'good' ? 'evil' : 'good'; E.log(G(), 'Storyteller makes ' + p.name + ' ' + p.align + '.'); }); },
    told(d) { commit(() => { P(d.pid).needsTold = false; }); },

    // night
    'night-next'() { mutate(() => { const n = G().night; n.done[n.stepId] = true; n.stepId = E.nextStep(G()) || 'dawn'; }); $('#main').scrollTop = 0; },
    'night-prev'() { mutate(() => { const prev = E.prevStep(G()); if (prev) G().night.stepId = prev; }); $('#main').scrollTop = 0; },
    'night-goto'(d) { mutate(() => { G().night.stepId = d.id; }); $('#main').scrollTop = 0; },
    'start-day'() { commit(() => { const g = G(); g.night.done.dawn = true; E.startDay(g); }); U.timer = talkTimer(); keepTimer(); render(); $('#main').scrollTop = 0; },
    'start-night'() { U.timer.end = null; commit(() => E.startNight(G())); $('#main').scrollTop = 0; },
    pick(d) {
      mutate(() => {
        const st = pk(d.step), max = Number(d.max) || 1, i = st.sel.indexOf(d.pid);
        if (i >= 0) st.sel.splice(i, 1);
        else { if (st.sel.length >= max) st.sel.shift(); st.sel.push(d.pid); }
        delete st.show; delete st.bounce; delete st.good; delete st.evil;
        if (d.step === 'dreamer' && st.sel.length) { const pair = E.dreamerInfo(G(), st.sel[0], rng); st.good = pair.good; st.evil = pair.evil; }
      });
    },
    'gen-kill'(d) {
      commit(() => {
        const g = G(), st = pk(d.step), t = P(st.sel[0]), a = stepActor(d.step);
        if (!t || !t.alive) return;
        st.text = t.name + ' dies' + (a ? ' to ' + a.name + ' (' + cname(d.step) + ')' : '') + '.';
        E.log(g, st.text); E.killPlayer(g, t.id, 'ability');
      });
    },
    'gen-mark'(d) {
      commit(() => {
        const g = G(), st = pk(d.step), t = P(st.sel[0]), a = stepActor(d.step);
        if (!t) return;
        E.addMark(g, t, { kind: d.kind, src: d.step, by: a ? a.id : null, text: d.kind === 'custom' ? cname(d.step) + ': ' + d.text : d.text, exp: d.kind === 'protected' ? 'dawn' : null });
        const plain = { poisoned: 'as poisoned', drunk: 'as drunk, so their ability stops working', protected: 'as safe from the Demon tonight' }[d.kind];
        st.text = t.name + ' is marked ' + (plain || '"' + d.text + '"') + (a ? ' by ' + a.name + ' (' + cname(d.step) + ')' : '') + '.';
        E.log(g, st.text);
      });
    },
    'choice-confirm'(d) {
      commit(() => {
        const g = G(), st = pk(d.step), a = stepActor(d.step);
        const r = E.applyChoice(g, d.step, a.id, st.sel[0]);
        st.done = true; st.text = r.text; st.effective = r.effective; st.actor = a.id;
      });
    },
    rechoose(d) { mutate(() => { const st = pk(d.step); st.done = false; }); },
    'kill-opt'(d) {
      const g = G(), st = pk(d.step), a = stepActor(d.step);
      const plan = E.planDemonKill(g, a.id, st.sel[0]), opt = plan.options[Number(d.i)];
      if (opt.key === 'bounce') { mutate(() => { st.bounce = true; pk(d.step + ':b').sel = []; }); return; }
      commit(() => { st.text = E.applyDemonKill(g, plan, opt); st.done = true; st.actor = a.id; });
    },
    'bounce-cancel'(d) { mutate(() => { delete pk(d.step).bounce; }); },
    'bounce-confirm'(d) {
      const a = stepActor(d.step);
      commit(() => {
        const g = G(), st = pk(d.step), b = pk(d.step + ':b');
        const plan = E.planDemonKill(g, a.id, st.sel[0]);
        st.text = E.applyDemonKill(g, plan, { key: 'bounce' }, b.sel[0]); st.done = true; st.actor = a.id; delete st.bounce;
      });
    },
    num(d) { mutate(() => { const st = pk(d.step), cur = st.val === undefined ? Number(d.truth) : st.val; st.val = Math.max(0, Math.min(Number(d.max), cur + Number(d.d))); }); },
    'card-num'(d) { noteCard(d); showCard({ title: d.title, big: d.val }); },
    'card-yn'(d) { noteCard(d); showCard({ title: d.title, big: d.val }); },
    'card-char'(d) { noteCard(d); showCard({ title: d.title, tokens: [d.char] }); },
    'card-two'(d) { noteCard(d); showCard({ title: d.title, tokens: [d.a, d.b] }); },
    'num-set'(d) { mutate(() => { pk(d.step).val = Number(d.v); }); },
    'show-false'(d) {
      mutate(() => {
        const g = G(), st = pk(d.step), list = E.gameList(g), inPlay = g.players.map((q) => q.char);
        const pickFrom = (ids, not) => { const pool = ids.filter((id) => id !== not); const quiet = pool.filter((id) => inPlay.indexOf(id) < 0); return E.pick(quiet.length ? quiet : pool, rng); };
        const teamIds = (teams) => list.filter((id) => teams.indexOf(C(id).team) >= 0);
        if (d.step === 'dreamer') {
          const t = P(st.sel[0]); if (!t) return;
          st.good = pickFrom(teamIds(['townsfolk', 'outsider']), t.char) || st.good; st.evil = pickFrom(teamIds(['minion', 'demon']), t.char) || st.evil;
        } else {
          const truth = d.step === 'undertaker' ? (g.lastExecuted ? g.lastExecuted.char : null) : (st.sel[0] ? P(st.sel[0]).char : null);
          if (!truth) return;
          const same = teamIds([C(truth).team]);
          st.show = pickFrom(same.length > 1 ? same : list, truth) || truth;
        }
      });
    },
    'card-demon'() { markShown('minioninfo'); const g = G(); showCard({ title: 'This is the Demon', names: g.players.filter((p) => E.teamOf(g, p.char) === 'demon').map((p) => p.name) }); },
    'card-minions'() { markShown('demoninfo'); const g = G(), ms = g.players.filter((p) => E.teamOf(g, p.char) === 'minion').map((p) => p.name); showCard({ title: ms.length === 1 ? 'This is your Minion' : 'These are your Minions', names: ms.length ? ms : ['No Minions'] }); },
    'card-bluffs'() { markShown('demoninfo'); showCard({ title: 'These characters are not in play', tokens: G().bluffs }); },
    'card-youare'(d) { const p = P(d.pid), id = E.actsAs(p), al = p.char === 'drunk' ? 'good' : p.align; showCard({ title: 'You are the', tokens: [id], text: C(id).ability + ' You are ' + al + '.' }); },
    seam(d) {
      commit(() => {
        const g = G(), p = stepActor('seamstress'), n = g.night, sel = pk('seamstress').sel;
        if (p) {
          p.used.seamstress = true;
          const truth = sel.length === 2 ? E.seamstressInfo(g, sel).same : null, said = d.val === 'SAME';
          E.noteShown(g, p.id, 'seamstress', 'Asked about ' + listAnd(sel.map((x) => P(x).name)) + ': ' + d.val + falseNote(truth !== null && truth !== said, 'they are really ' + (truth ? 'the same' : 'different')));
        }
        n.done.seamstress = true;
      });
      showCard({ title: 'Are they the same alignment?', names: [d.val] });
    },

    // day
    'timer-toggle'() { const t = U.timer; if (t.end) { t.left = timerLeft(); t.end = null; } else { if (t.left <= 0) t.left = t.dur; t.end = Date.now() + t.left * 1000; t.rang = false; } keepTimer(); render(); },
    'timer-set'(d) { const s = Number(d.s); U.timer = { dur: s, left: s, end: Date.now() + s * 1000, rang: false }; keepTimer(); render(); },
    'nom-open'() { U.nom = { step: 'by' }; U.sheet = { type: 'nom' }; renderSheet(); },
    'nom-restart'() { U.nom = { step: 'by' }; renderSheet(); },
    'nom-by'(d) { U.nom.by = d.pid; U.nom.step = 'on'; renderSheet(); },
    'nom-on'(d) {
      const nm = U.nom; nm.on = d.pid;
      commit(() => {
        const r = E.nominate(G(), nm.by, nm.on);
        nm.nomId = r.nom.id; nm.triggers = r.triggers; nm.trigIdx = 0; nm.voters = [];
        nm.step = r.triggers.length ? 'trig' : 'vote';
      });
    },
    'nom-resume'(d) { const nom = G().day.noms.filter((x) => x.id === d.id)[0]; U.nom = { step: 'vote', by: nom.by, on: nom.on, nomId: nom.id, triggers: [], trigIdx: 0, voters: [] }; U.sheet = { type: 'nom' }; renderSheet(); },
    'trig-yes'() {
      const nm = U.nom, t = nm.triggers[nm.trigIdx];
      if (t.type === 'witch') {
        commit(() => { const g = G(), p = P(t.pid); E.log(g, p.name + ' was Witch-cursed and dies for nominating.'); E.killPlayer(g, t.pid, 'witch'); advanceTrigger(); });
      } else {
        commit(() => {
          const g = G(), nom = g.day.noms.filter((x) => x.id === nm.nomId)[0];
          nom.result = 'nun';
          E.log(g, 'The Nun\'s power: ' + P(t.pid).name + ', a Townsfolk, nominated her and is executed.');
          E.execute(g, t.pid);
          U.sheet = null; U.nom = null;
        });
      }
    },
    'trig-no'() { advanceTrigger(); renderSheet(); },
    'vote-toggle'(d) { const v = U.nom.voters, i = v.indexOf(d.pid); if (i >= 0) v.splice(i, 1); else v.push(d.pid); renderSheet(); },
    'vote-lock'() { commit(() => { E.recordVote(G(), U.nom.nomId, U.nom.voters); U.nom.step = 'result'; }); },
    'nom-cancel'() { commit(() => { E.cancelNomination(G(), U.nom.nomId); E.log(G(), 'The nomination is withdrawn.'); U.sheet = null; U.nom = null; }); },
    'exec-block'() { U.timer.end = null; commit(() => E.execute(G(), G().day.block.pid)); $('#main').scrollTop = 0; },
    'no-exec'() { U.timer.end = null; commit(() => E.noExecution(G())); $('#main').scrollTop = 0; },
    'slayer-open'(d) { U.sheet = { type: 'slayer', pid: d.pid, target: null }; renderSheet(); },
    'slayer-target'(d) { U.sheet.target = d.pid; renderSheet(); },
    'slayer-fire'(d) { const sh = U.sheet; commit(() => { E.slayerShot(G(), sh.pid, sh.target, d.dies === '1'); U.sheet = null; }); },
    'artist-used'(d) { commit(() => { const p = P(d.pid); p.used.artist = true; E.log(G(), p.name + ' asks their Artist question.'); }); },

    // endings and menu
    'win-yes'() { commit(() => { const g = G(), w = g.pendingWin; E.confirmWin(g, w.team, w.reason); remember(g); S.ui.tab = 'phase'; U.sheet = null; }); $('#main').scrollTop = 0; },
    'win-no'() { commit(() => { G().pendingWin = null; }); },
    'end-open'() { U.sheet = { type: 'end' }; renderSheet(); },
    'end-set'(d) { commit(() => { E.confirmWin(G(), d.team, 'Called by the Storyteller.'); remember(G()); S.ui.tab = 'phase'; U.sheet = null; }); },
    'log-copy'() { const g = G(); let last = ''; copyText(g.log.map((l) => { const head = l.when !== last ? '\n' + l.when + '\n' : ''; last = l.when; return head + '- ' + l.text; }).join('\n').trim(), 'Log copied.'); },
    'summary-copy'() { copyText('Storyteller\'s Grimoire\n' + summaryText(gameRecord(G())), 'Result copied.'); },
    'history-open'() { U.sheet = { type: 'history' }; renderSheet(); },
    'history-copy'(d) { const h = S.history[Number(d.i)]; if (h) copyText('Storyteller\'s Grimoire\n' + summaryText(h), 'Result copied.'); },
    'history-clear-ask'() { U.sheet = { type: 'confirm', title: 'Clear past games?', text: 'This removes the record of every finished game from this device. It cannot be undone.', yes: 'Clear them', danger: true, act: 'history-clear' }; renderSheet(); },
    'history-clear'() { S.history = []; U.sheet = null; save(); render(); toast('Past games cleared.'); },
    'text-size'(d) { S.ui.text = d.v; saveLocal(); render(); },
    'tip-seen'() { S.ui.tipSeen = true; saveLocal(); render(); },
    'names-open'() { U.sheet = { type: 'names' }; renderSheet(); },
    'names-set'() {
      const raw = document.getElementById('names-in').value;
      const names = raw.split(/[\n,;]+/).map((n) => n.trim().slice(0, 20)).filter(Boolean);
      if (names.length < D.MIN_PLAYERS) { toast('That is ' + plural(names.length, 'name') + '. A game needs at least ' + D.MIN_PLAYERS + '.'); return; }
      const used = names.slice(0, D.MAX_PLAYERS);
      S.setup.count = used.length;
      S.setup.names = used.concat(S.setup.names.filter((n) => used.indexOf(n) < 0)).slice(0, D.MAX_PLAYERS);
      while (S.setup.names.length < D.MAX_PLAYERS) S.setup.names.push('');
      U.sheet = null; save(); render();
      toast(names.length > D.MAX_PLAYERS ? 'Used the first ' + D.MAX_PLAYERS + ' names. That is the most a game can seat.' : plural(used.length, 'player') + ' seated in that order.');
    },
    again() { commit(() => { S.game = null; S.ui.tab = 'setup'; }); $('#main').scrollTop = 0; },
    'abandon-ask'() { U.sheet = { type: 'confirm', title: 'Abandon this game?', text: 'The current game is cleared and you go back to setup. Player names are kept. You can undo this straight afterwards.', yes: 'Abandon the game', danger: true, act: 'abandon' }; renderSheet(); },
    abandon() { commit(() => { S.game = null; S.ui.tab = 'setup'; U.sheet = null; }); },
    'msg-open'() { U.sheet = { type: 'msg' }; renderSheet(); },
    'msg-show'() { const t = document.getElementById('msg-text').value.trim(); if (!t) { toast('Type a message first.'); return; } U.sheet = null; renderSheet(); showCard({ names: [t] }); },
    'backup-open'() { U.sheet = { type: 'backup' }; renderSheet(); },
    'report-open'() { U.sheet = { type: 'report' }; renderSheet(); },
    'report-copy'() {
      const el = document.getElementById('report-out');
      el.focus(); el.select();
      try { navigator.clipboard.writeText(el.value).then(() => toast('Report copied.'), () => toast('Select the text and copy it by hand.')); }
      catch (e) { toast('Select the text and copy it by hand.'); }
    },
    'report-clear'() { errLog = []; try { localStorage.removeItem(KEY + '.errors'); } catch (e) { /* ignore */ } renderSheet(); },
    'backup-copy'() {
      const el = document.getElementById('backup-out');
      el.focus(); el.select();
      try { navigator.clipboard.writeText(el.value).then(() => toast('Copied.'), () => toast('Select the code and copy it by hand.')); }
      catch (e) { toast('Select the code and copy it by hand.'); }
    },
    'backup-load'() {
      let s = null;
      try { s = JSON.parse(document.getElementById('backup-in').value); } catch (e) { s = null; }
      if (!s || s.v !== 1 || !s.setup) { toast('That is not a valid save code.'); return; }
      pushUndo(); S = normalize(s); U.sheet = null; save(); render(); toast('Game restored.');
    },
    'remote-load'() { pushUndo(); S = normalize(U.remote); U.remote = null; cloud.hold = false; saveLocal(); render(); toast('Loaded.'); },
    'remote-skip'() { U.remote = null; cloud.hold = false; scheduleCloud(); render(); }
  };
  function markShown(step) { const g = G(); if (g && g.night && g.night.stepId === step && !peek(step).shown) mutate(() => { pk(step).shown = true; }); }
  /* Record what a card told a player, at the moment it is shown. */
  function noteCard(d) {
    if (!d.step || !d.pid || !d.note || !G() || !G().night) return;
    mutate(() => { E.noteShown(G(), d.pid, d.step, d.note); pk(d.step).shown = true; });
  }
  function blankChar() { return { id: 'x_' + E.uid(''), name: '', team: 'townsfolk', icon: '', ability: '', first: false, other: false, when: 'late', outsiderMod: 0, reminders: [] }; }
  function advanceTrigger() {
    const nm = U.nom;
    if (!nm) return;
    nm.trigIdx++;
    if (nm.trigIdx >= nm.triggers.length) nm.step = 'vote';
  }

  // ---------- events ----------
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-act]');
    if (!el || el.disabled) {
      if (ev.target.id === 'info-layer') { U.info = null; renderInfo(); }
      else if (ev.target.id === 'sheet-layer') { U.sheet = null; U.nom = null; safeRender(); }
      return;
    }
    runAction(el.dataset.act, el.dataset, el);
  });
  /* Run one tap. If it faults, put the game back exactly as it was and say so, rather than leave it half-changed. */
  function runAction(name, d, el) {
    const fn = A[name];
    if (!fn) return;
    recent.push(name + (d.step ? ':' + d.step : '') + (d.id ? ':' + d.id : '') + (d.t ? ':' + d.t : ''));
    if (recent.length > 40) recent.shift();
    let before = null;
    const depth = undoStack.length;
    try { before = JSON.stringify({ game: S.game, tab: S.ui.tab }); } catch (e) { before = null; }
    try { fn(d, el); keepAwake(); }
    catch (err) {
      noteError('tap ' + name, err);
      try {
        if (before) { const prev = JSON.parse(before); S.game = prev.game; S.ui.tab = prev.tab; }
        if (undoStack.length > depth) undoStack.length = depth;
        U.sheet = null; U.nom = null; U.card = null; U.info = null; U.tv = null;
        saveLocal();
      } catch (e) { /* keep going to the redraw */ }
      safeRender(); renderInfo(); renderTv();
      toast('That step hit a problem and was put back. Nothing was lost.');
    }
  }
  const guard = (where, fn) => (ev) => { try { fn(ev); } catch (err) { noteError(where, err); } };
  /* Keep the screen on while a game is running, where the phone allows it. */
  let wake = null;
  function keepAwake() {
    try {
      const g = G();
      if (!('wakeLock' in navigator) || wake || document.visibilityState !== 'visible' || !g || g.phase === 'over') return;
      navigator.wakeLock.request('screen').then((lock) => {
        wake = lock;
        lock.addEventListener('release', () => { wake = null; });
      }, () => { wake = null; });
    } catch (e) { wake = null; }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
  document.addEventListener('input', guard('input', (ev) => {
    const el = ev.target, k = el.dataset && el.dataset.in;
    if (!k) return;
    if (k === 'catq') { U.cat.q = el.value; paintResults(); return; }
    if (k === 'ccicon') { el.dataset.touched = '1'; return; }
    if (k === 'ccname') { const ic = document.getElementById('cc-icon'), team = document.getElementById('cc-team'); if (ic && !ic.dataset.touched) ic.value = el.value.trim() ? CAT.guessIcon(el.value, team ? team.value : 'townsfolk') : ''; return; }
    if (k === 'name') { S.setup.names[Number(el.dataset.i)] = el.value.slice(0, 20); save(); const clash = document.getElementById('name-clash'); if (clash) clash.innerHTML = nameClash(); }
    else if (k === 'pname') {
      const p = P(el.dataset.pid);
      if (p && el.value.trim()) {
        p.name = el.value.trim().slice(0, 20); save();
        const head = document.querySelector('#sheet-layer .sheet-head h3');
        if (head) head.textContent = p.name;
      }
    }
    else if (k === 'pnotes') { const p = P(el.dataset.pid); if (p) { p.notes = el.value; save(); } }
  }));
  document.addEventListener('change', guard('change', (ev) => {
    const el = ev.target, k = el.dataset && el.dataset.change;
    if (!k) return;
    const parts = k.split(':');
    if (parts[0] === 'set-show') mutate(() => { pk(parts[1]).show = el.value; });
    else if (parts[0] === 'set-field') mutate(() => { pk(parts[1])[parts[2]] = el.value; });
  }));
  document.addEventListener('keydown', (ev) => {
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.getAttribute && ev.target.getAttribute('role') === 'button') { ev.preventDefault(); ev.target.click(); return; }
    if (ev.key === 'Escape' && U.info) { U.info = null; renderInfo(); return; }
    if (ev.key === 'Escape' && U.tv) { U.tv = null; renderTv(); return; }
    if (ev.key === 'Escape') { if (U.card) { U.card = null; renderCard(); } else if (U.sheet) { U.sheet = null; U.nom = null; safeRender(); } }
    if (ev.key === 'Enter' && ev.target.dataset && ev.target.dataset.in === 'name') {
      const next = document.getElementById('name-' + (Number(ev.target.dataset.i) + 1));
      if (next) next.focus(); else ev.target.blur();
    }
  });
  window.addEventListener('storage', guard('storage', (ev) => {
    if (ev.key !== KEY || !ev.newValue || !S) return;
    const other = JSON.parse(ev.newValue);
    if (!other || other.v !== 1 || (other.savedAt || 0) <= (S.savedAt || 0)) return;
    S = normalize(other);
    undoStack = readUndo();
    U.sheet = null; U.nom = null; U.card = null; U.info = null; U.tv = null;
    softRender(); renderInfo(); renderTv();
    toast('Updated from the app open in another tab.');
  }));
  let resizeTimer = null;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (S && currentTab() === 'town') softRender(); }, 150); });
  setInterval(tickTimer, 500);

  // ---------- boot ----------
  function start(hotData) {
    if (started) return;
    started = true;
    const local = loadLocal();
    hadLocal = !!local;
    let chosen = local;
    if (hotData && hotData.v === 1 && (!local || (hotData.savedAt || 0) > (local.savedAt || 0))) chosen = hotData;
    S = normalize(chosen);
    try {
      // A game that could not be opened is set aside, not thrown away, so it can still be sent in a report.
      if (isObj(chosen) && chosen.game && !S.game) { localStorage.setItem(KEY + '.rescue', JSON.stringify(chosen).slice(0, 400000)); noteError('load', new Error('A saved game could not be opened and was set aside.')); setTimeout(() => toast('The saved game could not be opened, so the app started fresh. Menu, Report a problem, has the details.'), 300); }
    } catch (e) { /* optional */ }
    // Loading tidies the save; write the tidied copy back so what is stored always matches what is on screen.
    if (hadLocal) saveLocal();
    try { restoreTimer(); } catch (e) { noteError('start', e); }
    // Ask the browser not to clear saved names and games when it tidies up storage.
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { /* optional */ }
    safeRender();
    initCloud();
    try { if (window.claude && window.claude.hot && window.claude.hot.snapshot) window.claude.hot.snapshot(() => S); } catch (e) { /* optional */ }
  }
  try {
    if (window.claude && window.claude.hot && window.claude.hot.ready) {
      window.claude.hot.ready(start);
      setTimeout(() => start(null), 1500);
    } else {
      start(window.claude && window.claude.hot ? window.claude.hot.data : null);
    }
  } catch (e) { start(null); }

  /* On its own web address the app keeps a copy of itself for use without a signal. */
  try {
    if ('serviceWorker' in navigator && !window.claude && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  } catch (e) { /* offline copy is optional */ }

  window.__grimoireSheet = (mode) => { const c = document.createElement('canvas'); const info = window.CT_SHEET.draw(c, sheetModel(mode)); return { info: info, url: c.toDataURL('image/png') }; };
  window.__grimoire = { get S() { return S; }, E: E, render: render, A: A, U: U, VERSION: VERSION, get errors() { return errLog; }, get undoDepth() { return undoStack.length; } };
})();
