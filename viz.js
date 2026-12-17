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
    const w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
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
    const { ctx, w, h } = setup(canvas);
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
    const { ctx, w, h } = setup(canvas);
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

  root.BoardViz = { trickPose, strobe, frame, animate, stop };
})(typeof window !== 'undefined' ? window : globalThis);
