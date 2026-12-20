/* Draws the public reference sheet as a 1920 x 1080 picture for a TV. Canvas only, no DOM. */
(function (root) {
  'use strict';
  var W = 1920, H = 1080;
  var COL = { bg: '#15111b', panel: '#1f1829', card: '#271e33', bone: '#efe6d3', dim: '#b9aec1', brass: '#dcaa4a',
    townsfolk: '#74aee0', outsider: '#5ec4b2', minion: '#e98a52', demon: '#e0526a' };
  var DISPLAY = '"Grenze Gotisch", "Palatino Linotype", Palatino, Georgia, serif';
  var BODY = '"Alegreya Sans", system-ui, -apple-system, "Segoe UI", sans-serif';
  var EMOJI = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

  function wrap(ctx, text, maxW) {
    var words = String(text).split(/\s+/), lines = [], line = '';
    words.forEach(function (w) {
      var t = line ? line + ' ' + w : w;
      if (line && ctx.measureText(t).width > maxW) { lines.push(line); line = w; } else line = t;
    });
    if (line) lines.push(line);
    return lines;
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  var HEAD = 58, PAD = 14, GAP = 10;
  /* Geometry of one team panel for a given column count and text size; null if the text does not fit. */
  function plan(ctx, rect, chars, cols, f) {
    var innerW = rect.w - PAD * 2, innerH = rect.h - HEAD - PAD;
    var rows = Math.ceil(chars.length / cols);
    var cw = (innerW - GAP * (cols - 1)) / cols, chh = (innerH - GAP * (rows - 1)) / rows;
    var r = Math.max(16, Math.min(chh * 0.36, 40, cw * 0.11));
    var tx = r * 2 + 26, tw = cw - tx - 12, nameSize = Math.round(f * 1.2), lh = f * 1.24;
    if (tw < 120) return null;
    var cards = [];
    for (var i = 0; i < chars.length; i++) {
      ctx.font = '400 ' + f + 'px ' + BODY;
      var lines = wrap(ctx, chars[i].ability, tw);
      var need = nameSize * 1.12 + lines.length * lh;
      if (need > chh - 12) return null;
      cards.push({ c: chars[i], x: rect.x + PAD + (i % cols) * (cw + GAP), y: rect.y + HEAD + Math.floor(i / cols) * (chh + GAP), lines: lines, need: need });
    }
    return { cards: cards, cw: cw, ch: chh, r: r, tx: tx, f: f, nameSize: nameSize, lh: lh };
  }
  function best(ctx, rect, chars, maxF) {
    var out = null;
    for (var cols = 1; cols <= 4; cols++) {
      for (var f = maxF; f >= 12; f--) {
        var p = plan(ctx, rect, chars, cols, f);
        if (p) { if (!out || f > out.f) out = p; break; }
      }
    }
    return out;
  }
  function drawPanel(ctx, rect, group, p) {
    var col = COL[group.team];
    roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 22); ctx.fillStyle = COL.panel; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = col; ctx.stroke();
    ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = '700 40px ' + DISPLAY;
    ctx.fillText(group.name, rect.x + PAD + 8, rect.y + 43);
    if (!p) return;
    p.cards.forEach(function (card) {
      roundRect(ctx, card.x, card.y, p.cw, p.ch, 14); ctx.fillStyle = COL.card; ctx.fill();
      var cx = card.x + 12 + p.r, cy = card.y + p.ch / 2;
      var g = ctx.createRadialGradient(cx - p.r * 0.3, cy - p.r * 0.4, p.r * 0.1, cx, cy, p.r);
      g.addColorStop(0, '#f6eedb'); g.addColorStop(0.6, '#eadfc6'); g.addColorStop(1, '#c9b991');
      ctx.beginPath(); ctx.arc(cx, cy, p.r, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
      ctx.lineWidth = Math.max(3, p.r * 0.1); ctx.strokeStyle = col; ctx.stroke();
      ctx.font = Math.round(p.r * 1.02) + 'px ' + EMOJI; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#2a2118';
      ctx.fillText(card.c.icon, cx, cy + p.r * 0.06);
      var top = card.y + (p.ch - card.need) / 2, x = card.x + p.tx;
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = '700 ' + p.nameSize + 'px ' + BODY; ctx.fillStyle = COL.bone;
      ctx.fillText(card.c.name, x, top + p.nameSize * 0.86);
      ctx.font = '400 ' + p.f + 'px ' + BODY; ctx.fillStyle = COL.dim;
      card.lines.forEach(function (line, i) { ctx.fillText(line, x, top + p.nameSize * 1.12 + p.lh * (i + 0.78)); });
    });
  }

  /* model: { title, subtitle, right: [lines], footer: [lines], groups: [{ team, name, chars: [{ icon, name, ability }] }] } */
  function draw(canvas, model) {
    canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = COL.bg; ctx.fillRect(0, 0, W, H);
    var glow = ctx.createRadialGradient(W / 2, H * 0.35, 100, W / 2, H / 2, W * 0.75);
    glow.addColorStop(0, 'rgba(90,64,120,0.22)'); glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);

    var M = 40;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = '700 68px ' + DISPLAY; ctx.fillStyle = COL.bone; ctx.fillText(model.title, M, 86);
    ctx.font = '400 27px ' + BODY; ctx.fillStyle = COL.dim; ctx.fillText(model.subtitle, M + 2, 126);
    ctx.textAlign = 'right';
    (model.right || []).forEach(function (line, i) {
      ctx.font = (i === 0 ? '700 34px ' : '400 27px ') + BODY; ctx.fillStyle = i === 0 ? COL.brass : COL.dim;
      ctx.fillText(line, W - M, 82 + i * 42);
    });
    ctx.textAlign = 'left';
    ctx.font = '400 24px ' + BODY;
    var foot = [];
    (model.footer || []).forEach(function (t) { wrap(ctx, t, W - M * 2).forEach(function (l) { foot.push(l); }); });
    foot = foot.slice(0, 3);
    foot.forEach(function (l, i) { ctx.fillStyle = COL.dim; ctx.fillText(l, M + 2, H - 26 - (foot.length - 1 - i) * 31); });

    var top = 150, bottom = H - 26 - foot.length * 31 - 12, gap = 18;
    var groups = model.groups.filter(function (g) { return g.chars.length; });
    var left = groups.filter(function (g) { return g.team === 'townsfolk'; });
    var right = groups.filter(function (g) { return g.team !== 'townsfolk'; });
    if (!left.length) { left = right.slice(0, 1); right = right.slice(1); }
    var nL = left[0] ? left[0].chars.length : 0, nR = right.reduce(function (a, g) { return a + g.chars.length; }, 0);
    var frac = right.length ? Math.max(0.46, Math.min(0.64, nL / (nL + nR * 1.1))) : 1;
    var fullW = W - M * 2, leftW = right.length ? Math.round((fullW - gap) * frac) : fullW;
    var rects = [];
    if (left[0]) rects.push({ group: left[0], rect: { x: M, y: top, w: leftW, h: bottom - top } });
    var weights = right.map(function (g) { return Math.ceil(g.chars.length / 2) + 0.55; });
    var total = weights.reduce(function (a, b) { return a + b; }, 0), y = top, availH = bottom - top - gap * (right.length - 1);
    right.forEach(function (g, i) {
      var h = Math.round(availH * weights[i] / total);
      rects.push({ group: g, rect: { x: M + leftW + gap, y: y, w: fullW - leftW - gap, h: h } });
      y += h + gap;
    });
    var plans = rects.map(function (r) { return best(ctx, r.rect, r.group.chars, 34); });
    var f = Math.min.apply(null, plans.map(function (p) { return p ? p.f : 12; }));
    rects.forEach(function (r, i) {
      var p = best(ctx, r.rect, r.group.chars, f) || plans[i];
      drawPanel(ctx, r.rect, r.group, p);
    });
    return { textSize: f, panels: rects.length };
  }

  var API = { draw: draw, W: W, H: H };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.CT_SHEET = API;
})(typeof window !== 'undefined' ? window : globalThis);
