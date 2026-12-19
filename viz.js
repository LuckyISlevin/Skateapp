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

  // --- Draufsicht (Spiel): Kamera fast senkrecht von oben, Nose zeigt nach oben ---------------
  // Höhe wirkt als Zoom (näher an der Kamera) plus Schattenversatz. Mit Achsen und Rollen.
  const TD_CAM = nrm([0, -0.3, 1]);
  const TD_RIGHT = [1, 0, 0];
  const TD_UP = cross(TD_CAM, TD_RIGHT);
  const TD_LIGHT = nrm([-0.35, 0.45, 0.85]);
  function box(c, h, kind) {
    const [x, y, z] = c, [a, b, d] = h;
    const P = (sx, sy, sz) => [x + sx * a, y + sy * b, z + sz * d];
    return {
      center: c, kind, faces: [
        { n: [0, 0, 1], pts: [P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)] },
        { n: [0, 0, -1], pts: [P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1), P(1, -1, -1)] },
        { n: [1, 0, 0], pts: [P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), P(1, -1, 1)] },
        { n: [-1, 0, 0], pts: [P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1)] },
        { n: [0, 1, 0], pts: [P(-1, 1, -1), P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1)] },
        { n: [0, -1, 0], pts: [P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1)] }
      ]
    };
  }
  const TRUCK_Y = 0.56;
  const PARTS = [{ center: [0, 0, 0], kind: 'deck', faces: FACES }];
  [TRUCK_Y, -TRUCK_Y].forEach((y) => {
    PARTS.push(box([0, y, -T - 0.035], [0.08, 0.07, 0.035], 'truck'));      // Grundplatte
    PARTS.push(box([0, y, -T - 0.11], [0.3, 0.035, 0.035], 'truck'));       // Achse
    [-1, 1].forEach((sx) => PARTS.push(box([sx * 0.34, y, -T - 0.11], [0.06, 0.085, 0.085], 'wheel')));
  });
  const TD_COLORS = { top: [50, 54, 61], bottom: [255, 92, 41], side: [214, 168, 112], truck: [168, 176, 186], wheel: [240, 233, 214] };

  function topDown(ctx, pose, cx, cy, scale, height, opt = {}) {
    const k = 1 + 0.4 * height;
    const lift = scale * 0.12 * height;
    const proj = (v) => { const d = pose(v); return [cx + scale * k * dot(d, TD_RIGHT), cy - lift - scale * k * dot(d, TD_UP)]; };
    ctx.save();
    // Schatten: Deck-Umriss auf den Boden geworfen, wandert mit der Höhe nach rechts unten
    const off = scale * (0.08 + 0.55 * height);
    ctx.globalAlpha = (opt.alpha ?? 1) * Math.max(0.12, 0.38 - 0.18 * height);
    ctx.fillStyle = '#000';
    ctx.beginPath();
    OUT.forEach((p, i) => {
      const d = pose([p[0], p[1], 0]);
      const sx = cx + off + scale * d[0], sy = cy + off * 0.8 - scale * d[1];
      i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy);
    });
    ctx.closePath(); ctx.fill();
    ctx.globalAlpha = opt.alpha ?? 1;
    ctx.lineJoin = 'round';
    // Reihenfolge: Deck verdeckt das Fahrwerk, solange der Grip zur Kamera zeigt, sonst umgekehrt
    const under = PARTS.slice(1).map((pt) => ({ pt, depth: dot(pose(pt.center), TD_CAM) })).sort((a, b) => a.depth - b.depth);
    const deck = { pt: PARTS[0] };
    const parts = dot(pose([0, 0, 1]), TD_CAM) > 0 ? under.concat(deck) : [deck].concat(under);
    for (const { pt } of parts) {
      for (const f of pt.faces) {
        const n = pose(f.n);
        if (dot(n, TD_CAM) <= 0.001) continue;
        const kind = pt.kind === 'deck' ? f.kind : pt.kind;
        const shade = 0.5 + 0.5 * Math.max(0, dot(n, TD_LIGHT));
        const c = TD_COLORS[kind].map((x) => Math.round(x * shade));
        ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
        ctx.beginPath();
        f.pts.forEach((p, i) => { const s2 = proj(p); i ? ctx.lineTo(s2[0], s2[1]) : ctx.moveTo(s2[0], s2[1]); });
        ctx.closePath();
        ctx.fill();
        if (pt.kind === 'deck' && f.kind !== 'side') {
          ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.lineWidth = 1.2; ctx.stroke();
          const z = f.kind === 'top' ? T : -T;
          // Deko: Nose-Punkt oben, Streifen unten – zeigt Shove- und Flip-Drehung
          if (f.kind === 'top') {
            ctx.fillStyle = opt.accent || '#ffd43b';
            poly(ctx, proj, [[-0.1, L * 0.72, z], [0.1, L * 0.72, z], [0, L * 0.9, z]]);
          } else {
            ctx.fillStyle = '#fff3bf';
            poly(ctx, proj, [[-W * 0.9, 0.12, z], [W * 0.9, 0.12, z], [W * 0.9, -0.12, z], [-W * 0.9, -0.12, z]]);
          }
        }
      }
    }
    ctx.restore();
  }
  function poly(ctx, proj, pts) {
    ctx.beginPath();
    pts.forEach((p, i) => { const s2 = proj(p); i ? ctx.lineTo(s2[0], s2[1]) : ctx.moveTo(s2[0], s2[1]); });
    ctx.closePath(); ctx.fill();
  }

  root.BoardViz = { trickPose, strobe, frame, animate, stop, topDown };
})(typeof window !== 'undefined' ? window : globalThis);
