/*
 * Board-Visualisierung: kleines 3D-Skateboard auf Canvas, ohne Library.
 * - strobe(): Stroboskop-Bild (mehrere Phasen nebeneinander) = statisches Bild der Rotation
 * - Animator: Endlosschleife für Soll- und Ist-Animation
 *
 * Koordinaten (Anzeige-Welt): X quer, Y = Nose-Richtung am Start, Z = oben.
 * Eine "Pose" ist eine Funktion, die einen Körper-Vektor in die Anzeige-Welt dreht.
 */
(function (root) {
  'use strict';
  const DEG = Math.PI / 180;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const nrm = (v) => { const n = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / n, v[1] / n, v[2] / n]; };

  // Kamera: schräg hinter dem Tail und leicht von oben (Blick des Fahrers)
  const CAM = nrm([0.42, -0.8, 0.5]);
  const RIGHT = nrm(cross([0, 0, 1], CAM));
  const UP = cross(CAM, RIGHT);
  const LIGHT = nrm([0.3, -0.4, 0.9]);

  // Board-Geometrie (Körperkoordinaten): Länge entlang y, Breite x, Dicke z
  const L = 1, W = 0.36, T = 0.05;
  const OUT = (() => {
    const pts = [], r = W, cy = L - r, n = 8;
    for (let i = 0; i <= n; i++) { const a = Math.PI * i / n; pts.push([r * Math.cos(a), cy + r * Math.sin(a)]); }
    for (let i = 0; i <= n; i++) { const a = Math.PI + Math.PI * i / n; pts.push([r * Math.cos(a), -cy + r * Math.sin(a)]); }
    return pts; // gegen den Uhrzeigersinn von oben
  })();
  const FACES = (() => {
    const f = [];
    f.push({ kind: 'top', n: [0, 0, 1], pts: OUT.map((p) => [p[0], p[1], T]) });
    f.push({ kind: 'bottom', n: [0, 0, -1], pts: OUT.slice().reverse().map((p) => [p[0], p[1], -T]) });
    for (let i = 0; i < OUT.length; i++) {
      const a = OUT[i], b = OUT[(i + 1) % OUT.length];
      const dx = b[0] - a[0], dy = b[1] - a[1], ln = Math.hypot(dx, dy) || 1;
      f.push({ kind: 'side', n: [dy / ln, -dx / ln, 0], pts: [[a[0], a[1], T], [b[0], b[1], T], [b[0], b[1], -T], [a[0], a[1], -T]] });
    }
    return f;
  })();
  const NOSE = [0, L * 0.7];
  const COLORS = { top: [44, 48, 54], bottom: [232, 89, 12], side: [201, 154, 107] };

  // --- Posen ----------------------------------------------------------------------
  function matPose(m) { return (v) => [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]]; }
  const mul = (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
  const rx = (a) => [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
  const ry = (a) => [[Math.cos(a), 0, Math.sin(a)], [0, 1, 0], [-Math.sin(a), 0, Math.cos(a)]];
  const rz = (a) => [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]];

  // Soll-Pose: Shove um Welt-Hochachse, Flip um Board-Längsachse, Impossible um Querachse
  function trickPose(t, p) {
    return matPose(mul(mul(rz((t.shove || 0) * p * DEG), ry((t.flip || 0) * p * DEG)), rx((t.imp || 0) * p * DEG)));
  }

  // --- Zeichnen -------------------------------------------------------------------
  function drawBoard(ctx, pose, cx, cy, scale, height, alpha) {
    const proj = (v) => { const d = pose(v); return [cx + scale * dot(d, RIGHT), cy - scale * (dot(d, UP) + height * UP[2])]; };
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineJoin = 'round';
    for (const f of FACES) {
      const n = pose(f.n);
      if (dot(n, CAM) <= 0.001) continue;
      const shade = 0.55 + 0.45 * Math.max(0, dot(n, LIGHT));
      const c = COLORS[f.kind].map((x) => Math.round(x * shade));
      ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      ctx.beginPath();
      f.pts.forEach((p, i) => { const s = proj(p); i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]); });
      ctx.closePath();
      ctx.fill();
      if (f.kind !== 'side') {
        ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1; ctx.stroke();
        // Nose-Markierung, damit man die Shove-Drehung sieht
        const z = f.kind === 'top' ? T : -T;
        const ctr = proj([NOSE[0], NOSE[1], z]);
        const ex = proj([NOSE[0] + 0.12, NOSE[1], z]);
        const ey = proj([NOSE[0], NOSE[1] + 0.12, z]);
        ctx.fillStyle = f.kind === 'top' ? '#f1f3f5' : '#fff3bf';
        ctx.beginPath();
        // Ellipse aus projizierten Achsen (Kreis auf dem Deck)
        for (let i = 0; i <= 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          const x = ctr[0] + (ex[0] - ctr[0]) * Math.cos(a) + (ey[0] - ctr[0]) * Math.sin(a);
          const y = ctr[1] + (ex[1] - ctr[1]) * Math.cos(a) + (ey[1] - ctr[1]) * Math.sin(a);
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawShadow(ctx, cx, groundY, scale, height, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha * Math.max(0.15, 0.5 - height * 0.4);
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(cx, groundY, scale * 0.9, scale * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function setup(canvas) {
    const dpr = root.devicePixelRatio || 1;
    // Unsichtbar (z. B. Dev-Ansicht ausgeblendet): nicht zeichnen, sonst wächst canvas.width bei jedem Aufruf um dpr
    if (!canvas.clientWidth || !canvas.clientHeight) return null;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  /** Stroboskop: Phasen nebeneinander, die letzte voll deckend. poseAt(p) mit p in [0,1]. */
  function strobe(canvas, poseAt, n = 5) {
    const su = setup(canvas);
    if (!su) return;
    const { ctx, w, h } = su;
    const scale = Math.min(h / 3.2, w / (n * 1.25));
    const groundY = h - scale * 0.45;
    for (let k = 0; k < n; k++) {
      const p = k / (n - 1);
      const cx = scale * 1.0 + (w - scale * 2.0) * p;
      const height = Math.sin(Math.PI * p) * 0.9;
      drawShadow(ctx, cx, groundY, scale, height, 1);
    }
    for (let k = 0; k < n; k++) {
      const p = k / (n - 1);
      const cx = scale * 1.0 + (w - scale * 2.0) * p;
      const height = Math.sin(Math.PI * p) * 0.9;
      const alpha = k === n - 1 || k === 0 ? 1 : 0.45 + 0.4 * p;
      drawBoard(ctx, poseAt(p), cx, groundY - scale * 0.7, scale, height, alpha);
    }
  }

  /** Einzelbild für Animationen: Phase 0..1 inkl. Ruhephasen vorher/nachher */
  function frame(canvas, pose, height) {
    const su = setup(canvas);
    if (!su) return;
    const { ctx, w, h } = su;
    const scale = Math.min(h / 3.4, w / 2.6);
    const groundY = h - scale * 0.5;
    drawShadow(ctx, w / 2, groundY, scale, height, 1);
    drawBoard(ctx, pose, w / 2, groundY - scale * 0.7, scale, height, 1);
  }

  // --- Animator: eine rAF-Schleife für alle registrierten Canvas --------------------
  const anims = new Map();
  let raf = 0;
  const reduced = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const LOOP_MS = 2400;
  function phaseOf(ms) {
    // 0–18 %: steht, 18–82 %: Trick, 82–100 %: gelandet
    const u = (ms % LOOP_MS) / LOOP_MS;
    if (u < 0.18) return 0;
    if (u > 0.82) return 1;
    return (u - 0.18) / 0.64;
  }
  function tick(now) {
    anims.forEach((a, canvas) => {
      if (!canvas.isConnected) { anims.delete(canvas); return; }
      const p = phaseOf(now - a.start);
      frame(canvas, a.poseAt(p), Math.sin(Math.PI * p) * 1.1);
    });
    raf = anims.size ? requestAnimationFrame(tick) : 0;
  }
  /** Animation starten. poseAt(p) mit p in [0,1]. Bei reduzierter Bewegung: Stroboskop statt Animation. */
  function animate(canvas, poseAt) {
    if (reduced) { anims.delete(canvas); strobe(canvas, poseAt); return; }
    anims.set(canvas, { poseAt, start: performance.now() });
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function stop(canvas) { anims.delete(canvas); }

  // --- Draufsicht (Spiel): realistisches Board, perspektivisch von schräg oben ------------------
  // Maße in Board-Einheiten: 1 = 40 cm. Deck 81 × 20 cm, Kicktails, leichtes Concave,
  // Achsen mit Bushings, runde 54-mm-Rollen, Schrauben auf dem Griptape.
  const RD = (() => {
    const L2 = 1.0, WH = 0.254, TH = 0.015;              // halbe Länge, halbe Breite, halbe Dicke
    const KICK0 = 0.6, KICKH = 0.15;                     // Kick beginnt bei |y| = 0.6, Nose-Spitze 6 cm höher
    const kick = (y) => { const u = (Math.abs(y) - KICK0) / (L2 - KICK0); return u > 0 ? KICKH * Math.pow(u, 1.6) : 0; };
    const conc = (xn) => 0.012 * xn * xn;                // Concave: Ränder 5 mm höher
    const width = (y) => { const a = Math.abs(y), c = L2 - WH; return a <= c ? WH : Math.sqrt(Math.max(0, WH * WH - (a - c) * (a - c))); };
    // Querschnitte: dicht an den runden Enden und im Kick
    const ys = new Set();
    for (let i = 0; i <= 8; i++) { const a = (Math.PI / 2) * (i / 8); const y = (L2 - WH) + WH * Math.sin(a); ys.add(+y.toFixed(4)); ys.add(-(+y.toFixed(4))); }
    for (let y = -0.74; y <= 0.741; y += 0.07) ys.add(+y.toFixed(4));
    const Y = [...ys].sort((a, b) => a - b);
    const XN = [-1, -0.55, 0, 0.55, 1];
    const zTop = (xn, y) => kick(y) + conc(xn) + TH;
    const zBot = (xn, y) => kick(y) + conc(xn) - TH;
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const faces = [];
    function face(pts, kind, ref, extra) {
      let n = nrm(cross(sub(pts[1], pts[0]), sub(pts[pts.length - 1], pts[0])));
      if (!isFinite(n[0]) || Math.hypot(n[0], n[1], n[2]) < 0.5) n = nrm(cross(sub(pts[2], pts[1]), sub(pts[0], pts[1])));
      if (dot(n, ref) < 0) n = [-n[0], -n[1], -n[2]];
      const c = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length, s[2] + p[2] / pts.length], [0, 0, 0]);
      faces.push(Object.assign({ pts, n, c, kind }, extra));
    }
    for (let i = 0; i < Y.length - 1; i++) {
      const y0 = Y[i], y1 = Y[i + 1], w0 = width(y0), w1 = width(y1), ym = (y0 + y1) / 2;
      const kindB = Math.abs(ym) < 0.16 ? 'gfx2' : Math.abs(ym) > 0.8 ? 'gfx3' : 'gfx1';
      for (let j = 0; j < XN.length - 1; j++) {
        const a = XN[j], b = XN[j + 1];
        face([[a * w0, y0, zTop(a, y0)], [b * w0, y0, zTop(b, y0)], [b * w1, y1, zTop(b, y1)], [a * w1, y1, zTop(a, y1)]], 'grip', [0, 0, 1]);
        face([[a * w0, y0, zBot(a, y0)], [a * w1, y1, zBot(a, y1)], [b * w1, y1, zBot(b, y1)], [b * w0, y0, zBot(b, y0)]], kindB, [0, 0, -1]);
      }
      for (const s of [-1, 1]) {
        face([[s * w0, y0, zTop(1, y0)], [s * w1, y1, zTop(1, y1)], [s * w1, y1, zBot(1, y1)], [s * w0, y0, zBot(1, y0)]], 'wood', [s, Math.sign(ym) * (w0 < WH ? 1 : 0), 0]);
      }
    }
    // Nose-Markierung auf dem Griptape (dezent, damit man Shove-Drehungen sieht)
    face([[-0.06, 0.66, kick(0.66) + TH + 0.003], [0.06, 0.66, kick(0.66) + TH + 0.003], [0, 0.78, kick(0.78) + TH + 0.003]], 'mark', [0, -0.3, 1], { decal: true });
    // Fahrwerk
    const TRUCK = 0.46, AXZ = -0.135, WR = 0.0675, WW = 0.04, WX = 0.226;
    function box(cx, cy, cz, hx, hy, hz, kind) {
      const P = (sx, sy, sz) => [cx + sx * hx, cy + sy * hy, cz + sz * hz];
      face([P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)], kind, [0, 0, 1]);
      face([P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1), P(1, -1, -1)], kind, [0, 0, -1]);
      face([P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), P(1, -1, 1)], kind, [1, 0, 0]);
      face([P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1)], kind, [-1, 0, 0]);
      face([P(-1, 1, -1), P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1)], kind, [0, 1, 0]);
      face([P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1)], kind, [0, -1, 0]);
    }
    function wheel(cx, cy) {
      const n = 14, ring = (x) => Array.from({ length: n }, (_, k) => { const a = (k / n) * Math.PI * 2; return [x, cy + WR * Math.cos(a), AXZ + WR * Math.sin(a)]; });
      const r0 = ring(cx - WW), r1 = ring(cx + WW);
      for (let k = 0; k < n; k++) {
        const k2 = (k + 1) % n, a = ((k + 0.5) / n) * Math.PI * 2;
        face([r0[k], r0[k2], r1[k2], r1[k]], 'wheel', [0, Math.cos(a), Math.sin(a)]);
      }
      face(r1.slice(), 'wheelcap', [1, 0, 0]);
      face(r0.slice().reverse(), 'wheelcap', [-1, 0, 0]);
    }
    for (const ty of [TRUCK, -TRUCK]) {
      const sgn = Math.sign(ty);
      box(0, ty, -TH - 0.012, 0.05, 0.065, 0.012, 'base');                 // Grundplatte
      box(0, ty - sgn * 0.02, -TH - 0.045, 0.028, 0.028, 0.022, 'bush');   // Bushing / Kingpin
      box(0, ty, AXZ + 0.012, 0.17, 0.028, 0.03, 'hanger');                // Hanger
      box(0, ty, AXZ, 0.25, 0.007, 0.007, 'axle');                         // Achse
      wheel(WX, ty); wheel(-WX, ty);
      for (const bx of [-0.035, 0.035]) for (const by of [-0.04, 0.04]) {   // Schrauben
        const x = bx, y = ty + by, z = TH + 0.002;
        face([[x - 0.009, y - 0.009, z], [x + 0.009, y - 0.009, z], [x + 0.009, y + 0.009, z], [x - 0.009, y + 0.009, z]], 'bolt', [0, 0, 1], { decal: true });
      }
    }
    // Umriss fürs Schattenwerfen (Deck-Mitte)
    const outline = [];
    Y.forEach((y) => outline.push([width(y), y, kick(y)]));
    Y.slice().reverse().forEach((y) => outline.push([-width(y), y, kick(y)]));
    return { faces, outline, ground: -(AXZ - WR) };
  })();
  const RD_COLORS = {
    grip: [44, 46, 50], mark: [200, 162, 60], wood: [214, 176, 122],
    gfx1: [226, 74, 38], gfx2: [248, 236, 205], gfx3: [40, 96, 160],
    base: [150, 156, 164], bush: [230, 160, 40], hanger: [184, 190, 198], axle: [120, 124, 130],
    wheel: [242, 236, 220], wheelcap: [222, 214, 196], bolt: [18, 18, 20]
  };
  const PV_CAM = nrm([0, -0.42, 1]);        // Blickrichtung: von schräg hinter dem Tail
  const PV_RIGHT = [1, 0, 0];
  const PV_UP = cross(PV_CAM, PV_RIGHT);
  const PV_DIST = 5.5;
  const PV_POS = [PV_CAM[0] * PV_DIST, PV_CAM[1] * PV_DIST, PV_CAM[2] * PV_DIST];
  const SUN = nrm([-0.45, 0.35, 1]);        // Licht von links oben
  let gripPattern = null;
  function makeGrip(ctx) {
    if (gripPattern !== null || typeof document === 'undefined') return gripPattern;
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    for (let i = 0; i < 700; i++) {
      const v = Math.random() < 0.5 ? 0 : 255;
      g.fillStyle = `rgba(${v},${v},${v},${0.05 + Math.random() * 0.12})`;
      g.fillRect(Math.random() * 64, Math.random() * 64, 1, 1);
    }
    gripPattern = ctx.createPattern(c, 'repeat');
    return gripPattern;
  }

  /** pose: Körper-Vektor -> Welt (Rotation um die Board-Mitte). height: 0 = steht auf den Rollen. */
  function topDown(ctx, pose, cx, cy, scale, height) {
    const lift = RD.ground + Math.max(0, height) * 1.1;
    const world = (v) => { const d = pose(v); return [d[0], d[1], d[2] + lift]; };
    const proj = (p) => {
      const depth = PV_DIST - dot(p, PV_CAM);
      const k = scale * PV_DIST / depth;
      return [cx + k * dot(p, PV_RIGHT), cy - k * (dot(p, PV_UP) - RD.ground * PV_UP[2])];
    };
    ctx.save();
    // Schatten aufs Pflaster (z = 0)
    ctx.fillStyle = `rgba(0,0,0,${Math.max(0.14, 0.34 - 0.12 * height)})`;
    ctx.beginPath();
    RD.outline.forEach((v, i) => {
      const p = world(v);
      const s = proj([p[0] - SUN[0] * p[2] / SUN[2], p[1] - SUN[1] * p[2] / SUN[2], 0]);
      i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]);
    });
    ctx.closePath(); ctx.fill();
    // Flächen: Rückseiten weg, dann von hinten nach vorne malen
    const vis = [];
    for (const f of RD.faces) {
      const c = world(f.c);
      const n = pose(f.n);
      const toCam = [PV_POS[0] - c[0], PV_POS[1] - c[1], PV_POS[2] - c[2]];
      if (dot(n, toCam) <= 0) continue;
      vis.push({ f, n, d: dot(toCam, toCam) - (f.decal ? 0.5 : 0) }); // Aufkleber/Schrauben vor dem Deck
    }
    vis.sort((a, b) => b.d - a.d);
    const grip = makeGrip(ctx);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.7;
    for (const { f, n } of vis) {
      const base = RD_COLORS[f.kind];
      const lam = Math.max(0, dot(n, SUN));
      const shade = 0.42 + 0.58 * lam;
      const col = `rgb(${Math.round(base[0] * shade)},${Math.round(base[1] * shade)},${Math.round(base[2] * shade)})`;
      ctx.beginPath();
      f.pts.forEach((p, i) => { const s = proj(world(p)); i ? ctx.lineTo(s[0], s[1]) : ctx.moveTo(s[0], s[1]); });
      ctx.closePath();
      ctx.fillStyle = col; ctx.strokeStyle = col;
      ctx.fill(); ctx.stroke(); // Strich in Flächenfarbe gegen Haarlinien zwischen Flächen
      if (f.kind === 'grip' && grip) { ctx.fillStyle = grip; ctx.fill(); }
    }
    ctx.restore();
  }

  root.BoardViz = { trickPose, strobe, frame, animate, stop, topDown };
})(typeof window !== 'undefined' ? window : globalThis);
