/*
 * Spiel-Ansicht: Skateboard in der Draufsicht.
 * - Freestyle: jeder gelandete Trick zählt, Serie gibt Multiplikator.
 * - Trick-Leiter: Ziel-Trick wird vom Board vorgemacht, dann wirfst du. Level für Level freispielen.
 * Nach jedem Wurf spielt das Board deinen gemessenen Wurf in Zeitlupe nach.
 * Erkennung, Kalibrierung und Sensoren kommen unverändert aus app.js (window.FlipApp).
 */
(function () {
  'use strict';
  const A = window.FlipApp;
  const Viz = window.BoardViz;
  const $ = (id) => document.getElementById(id);
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // --- Ansicht umschalten: #dev = bisherige Entwickler-Ansicht ------------------------
  function route() {
    const dev = location.hash === '#dev';
    $('devView').hidden = !dev;
    $('gameView').hidden = dev;
    document.body.classList.toggle('is-game', !dev);
    A.setDevAnnounce(dev);
    if (dev) { Sound.roll(0, 0); cancelAnimationFrame(raf); raf = 0; window.dispatchEvent(new Event('resize')); } // Dev-Bilder neu zeichnen
    else { resize(); if (!raf) raf = requestAnimationFrame(loop); }
  }
  window.addEventListener('hashchange', route);

  // --- Spielstand ------------------------------------------------------------------
  const SAVE_KEY = 'flipphone.game.v1';
  let save = { best: 0, bestStreak: 0, ladder: {}, level: 0 };
  try { save = Object.assign(save, JSON.parse(localStorage.getItem(SAVE_KEY) || '{}')); } catch (_) { /* neu */ }
  const persist = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (_) { /* voll */ } };

  // Reihenfolge der Trick-Leiter (leicht -> schwer)
  const LADDER = ['ollie', 'bs-shove', 'fs-shove', 'bs-360-shove', 'fs-360-shove', 'kickflip', 'heelflip', 'impossible',
    'varial-kickflip', 'varial-heelflip', 'hardflip', 'inward-heelflip', 'double-kickflip', 'double-heelflip', 'tre-flip', 'laser-flip',
    'late-bs-shove', 'late-fs-shove', 'late-kickflip', 'late-heelflip',
    'nollie', 'nollie-bs-shove', 'nollie-fs-shove', 'nollie-kickflip', 'nollie-heelflip',
    'fakie-ollie', 'fakie-bs-shove', 'fakie-fs-shove', 'fakie-kickflip', 'fakie-heelflip'] // Neues immer hinten anhängen, damit gespeicherter Fortschritt passt
    .map((id) => A.trickById(id)).filter(Boolean);

  // Punkte aus der Rotation (in 180°-Schritten), Kombi-, Late-, Nollie- und Fakie-Tricks bekommen einen Bonus
  function pointsFor(f, s, i, { late, nollie, fakie }) {
    f = Math.abs(f); s = Math.abs(s); i = Math.abs(i);
    return 50 + 100 * f + 50 * s + 125 * i + (f && s ? 100 : 0) + (late ? 150 : 0) + (nollie ? 75 : 0) + (fakie ? 50 : 0);
  }
  const trickPoints = (t) => pointsFor(t.flip / 180, t.shove / 180, t.imp / 180, t);
  const landedCount = (t) => save.ladder[t.id] || 0;
  const starsOf = (n) => (n >= 5 ? 3 : n >= 3 ? 2 : n >= 1 ? 1 : 0);
  const starText = (n) => '★'.repeat(starsOf(n)) + '☆'.repeat(3 - starsOf(n));
  const unlocked = (i) => i === 0 || landedCount(LADDER[i - 1]) > 0;
  const cleared = () => LADDER.filter((t) => landedCount(t) > 0).length;

  // --- Bildschirme ----------------------------------------------------------------
  let screen = 'menu';
  let mode = null; // 'free' | 'ladder'
  let level = Math.min(save.level || 0, LADDER.length - 1);
  function show(name) {
    screen = name;
    $('gMenu').hidden = name !== 'menu';
    $('gLadder').hidden = name !== 'ladder';
    $('gPlay').hidden = name !== 'play';
    if (name === 'menu') renderMenu();
    if (name === 'ladder') renderLadder();
    const focusEl = { menu: $('gFree'), ladder: $('gLevels').querySelector('[data-state="open"]') || $('gLevels').querySelector('button'), play: null }[name];
    if (focusEl) focusEl.focus({ preventScroll: true });
  }

  function renderMenu() {
    $('gBest').textContent = save.best;
    $('gBestStreak').textContent = save.bestStreak;
    $('gLadderProg').textContent = `${cleared()}/${LADDER.length}`;
  }

  function renderLadder() {
    $('gLadderProg2').textContent = `${cleared()}/${LADDER.length}`;
    const ol = $('gLevels');
    ol.innerHTML = '';
    LADDER.forEach((t, i) => {
      const n = landedCount(t);
      const st = n > 0 ? 'done' : unlocked(i) ? 'open' : 'locked';
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'g-level-btn';
      b.dataset.state = st;
      b.innerHTML = '<span class="n"></span><span class="t"></span><span class="r"></span><span class="s"><b></b></span>';
      b.querySelector('.n').textContent = st === 'locked' ? '🔒' : String(i + 1);
      b.querySelector('.t').textContent = t.name;
      b.querySelector('.r').textContent = `${trickPoints(t)} Punkte`;
      b.querySelector('.s b').textContent = starText(n);
      b.querySelector('.s').append(n ? `${n}× gelandet` : st === 'locked' ? 'gesperrt' : 'offen');
      b.setAttribute('aria-label', `Level ${i + 1}: ${t.name}, ${st === 'locked' ? 'gesperrt' : n ? `${n} mal gelandet, ${starsOf(n)} von 3 Sternen` : 'offen'}`);
      if (st === 'locked') b.setAttribute('aria-disabled', 'true');
      b.addEventListener('click', () => { if (unlocked(i)) startMode('ladder', i); });
      li.appendChild(b);
      ol.appendChild(li);
    });
  }

  // --- Stance: Umschalter im Menü und während des Spiels -----------------------------------
  // Umrechnung (Kick/Heel und BS/FS spiegeln) macht app.js, hier nur Anzeige und Reaktion.
  const STANCE_NAME = { regular: 'Regular', goofy: 'Goofy' };
  const stanceRadios = document.querySelectorAll('input[name="gStance"]');
  function renderStance() {
    stanceRadios.forEach((r) => { r.checked = r.value === A.settings.stance; });
    $('gStanceBtn').querySelector('b').textContent = STANCE_NAME[A.settings.stance];
  }
  stanceRadios.forEach((r) => r.addEventListener('change', () => { if (r.checked) A.setStance(r.value); }));
  $('gStanceBtn').addEventListener('click', () => {
    if (airborne) return; // nicht mitten im Wurf
    A.setStance(A.settings.stance === 'goofy' ? 'regular' : 'goofy');
    if (anim && anim.kind === 'replay') return; // Ergebnis kommt beim Aufsetzen, schon mit neuer Stance
    if (mode === 'ladder') { // Ziel-Trick dreht jetzt andersrum: nochmal vormachen
      if (anim && anim.kind === 'demo') rest = startRest();
      finishAnim(); demo();
      return;
    }
    setBanner('Stance', STANCE_NAME[A.settings.stance], lastThrow ? `Letzter Wurf wäre: ${lastThrow.result.name}` : 'Wirf irgendeinen Trick', 'info');
  });
  renderStance();

  // --- Sensoren starten (muss aus einem Tap kommen, wegen iOS-Berechtigung) -----------------
  async function ensureSensors() {
    const res = await A.start();
    $('gHint').textContent = res && !res.ok ? res.msg + ' Mit „Sim-Wurf“ kannst du trotzdem spielen.' : '';
    updateSimBtn();
  }

  $('gFree').addEventListener('click', async () => { await ensureSensors(); startMode('free'); });
  $('gLadderBtn').addEventListener('click', async () => { await ensureSensors(); show('ladder'); });
  $('gLadderReset').addEventListener('click', (e) => {
    const b = e.currentTarget;
    if (b.dataset.armed !== '1') {
      b.dataset.armed = '1'; b.textContent = 'Wirklich zurücksetzen?';
      setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Fortschritt zurücksetzen'; }, 4000);
      return;
    }
    b.dataset.armed = ''; b.textContent = 'Fortschritt zurücksetzen';
    save.ladder = {}; save.level = 0; level = 0; persist(); renderLadder();
  });
  document.querySelectorAll('#gameView [data-go]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.go === 'back' && mode === 'ladder') { stopPlay(); show('ladder'); return; }
    stopPlay(); show('menu');
  }));

  // --- Spielrunde -----------------------------------------------------------------
  let score = 0, streak = 0, lastThrow = null, airborne = false;

  function startMode(m, lvl) {
    mode = m;
    score = 0; streak = 0; lastThrow = null;
    $('gScore').textContent = '0';
    renderCombo();
    $('gReplay').disabled = true;
    $('gNext').hidden = true;
    setBanner('', '', '', '');
    show('play');
    rest = M3.I;
    $('gDirBtn').hidden = m === 'ladder'; // in der Leiter gibt das Level die Fahrtrichtung vor
    if (m === 'ladder') enterLevel(lvl ?? level);
    else {
      $('gTarget').hidden = true;
      $('gDemo').hidden = true;
      anim = null;
      setStatus('ready');
      setBanner('', 'Freestyle', 'Wirf irgendeinen Trick', 'info');
    }
    renderDir();
    updateSimBtn();
  }
  function stopPlay() { anim = null; mode = null; }

  function enterLevel(i) {
    level = i; save.level = i; persist();
    const t = LADDER[i];
    $('gTarget').hidden = false;
    $('gLevelNo').textContent = `Level ${i + 1} von ${LADDER.length}`;
    $('gTargetName').textContent = t.name;
    $('gTargetStars').textContent = starText(landedCount(t));
    $('gTargetStars').setAttribute('aria-label', `${starsOf(landedCount(t))} von 3 Sternen`);
    $('gDemo').hidden = false;
    $('gNext').hidden = true;
    demo();
  }

  // --- Lage des Boards als Rotationsmatrix ------------------------------------------------
  // rest = Lage zwischen den Tricks (nach einem Shove-it zeigt die Nose eben nach hinten).
  const M3 = {
    I: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    of: (pose) => { const c = [pose([1, 0, 0]), pose([0, 1, 0]), pose([0, 0, 1])]; return [0, 1, 2].map((i) => [c[0][i], c[1][i], c[2][i]]); },
    mul: (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j])),
    T: (a) => [0, 1, 2].map((i) => [a[0][i], a[1][i], a[2][i]]),
    pose: (m) => (v) => [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]],
    rot(ax, a) { // Rodrigues
      const [x, y, z] = ax, c = Math.cos(a), s = Math.sin(a), t = 1 - c;
      return [[t * x * x + c, t * x * y - s * z, t * x * z + s * y], [t * x * y + s * z, t * y * y + c, t * y * z - s * x], [t * x * z - s * y, t * y * z + s * x, t * z * z + c]];
    },
    axisAngle(r) {
      const ang = Math.acos(Math.max(-1, Math.min(1, (r[0][0] + r[1][1] + r[2][2] - 1) / 2)));
      if (ang < 1e-4) return { ax: [0, 0, 1], ang: 0 };
      if (Math.PI - ang < 1e-3) { // 180°: Achse aus der Diagonale
        const d = [0, 1, 2].map((i) => Math.sqrt(Math.max(0, (r[i][i] + 1) / 2)));
        const k = d.indexOf(Math.max(...d));
        const ax = [0, 1, 2].map((i) => (i === k ? d[k] : r[k][i] / (2 * d[k])));
        return { ax, ang };
      }
      const s2 = 2 * Math.sin(ang);
      return { ax: [(r[2][1] - r[1][2]) / s2, (r[0][2] - r[2][0]) / s2, (r[1][0] - r[0][1]) / s2], ang };
    },
    yaw(m) { // nur die Drehung um die Hochachse, auf 180° gerundet (Board steht wieder auf den Rollen)
      const a = Math.atan2(-m[0][1], m[1][1]);
      return M3.rot([0, 0, 1], Math.round(a / Math.PI) * Math.PI);
    }
  };
  let rest = M3.I;
  // Fahrtrichtung: Das Board rollt am Bildschirm immer nach oben. Zeigt die Nose nach unten, fährt es rückwärts (Fakie).
  const BACK = M3.rot([0, 0, 1], Math.PI);
  const isFakie = () => M3.yaw(rest)[1][1] < 0;
  // Leiter: jedes Level beginnt in seiner festen Fahrtrichtung, auch wenn der letzte Wurf das Board gedreht hat
  const startRest = () => (mode === 'ladder' && LADDER[level].fakie ? BACK : M3.I);
  A.setFakieSource(() => (screen === 'play' && !$('gameView').hidden ? isFakie() : null));
  let shownFakie = null;
  function renderDir() {
    if (shownFakie === isFakie()) return;
    shownFakie = isFakie();
    $('gDirBtn').querySelector('b').textContent = shownFakie ? 'Fakie' : 'Vorwärts';
    $('gDirBtn').setAttribute('aria-label', `Fahrtrichtung: ${shownFakie ? 'rückwärts, Fakie' : 'vorwärts'}. Board umdrehen`);
  }
  $('gDirBtn').addEventListener('click', () => {
    if (airborne || anim) return; // erst fertig landen
    settle(M3.mul(BACK, M3.yaw(rest)));
  });
  const smooth = (u) => u * u * (3 - 2 * u);

  // --- Physik der Animation ----------------------------------------------------------------
  // Höhe: Wurfparabel (konstante Schwerkraft), Drehung: konstante Winkelgeschwindigkeit bis zum Fangen,
  // Landung: harter Aufsetzer, Rollen federn kurz nach. Kein Ease-in/out mehr, das wirkte schwebend.
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const arc = (u, peak) => 4 * peak * u * (1 - u);
  const peakFor = (airMs) => Math.max(0.6, Math.min(1.05, 0.35 + airMs / 900)); // längere Airtime = höher
  const LAND_MS = 360;
  // Anzahl hörbarer Umdrehungen (Whoosh) aus den Trick-Winkeln
  const spins = (f, s, i) => { const d = Math.abs(f) + Math.abs(s) + Math.abs(i); return d < 170 ? 0 : Math.max(1, Math.round(d / 360)); };
  // Nachfedern nach dem Aufsetzen (ms seit Touchdown): zwei kleine, schnell abklingende Hüpfer
  const rebound = (ms) => (ms <= 0 || reduced ? 0 : 0.045 * Math.exp(-ms / 75) * Math.abs(Math.sin(ms / 40)));
  // Pop: Tail schlägt auf, Nose steht kurz hoch und wird im ersten Flugdrittel flach gezogen
  const popPitch = (u) => 0.42 * smooth(clamp01(u / 0.07)) * Math.pow(Math.max(0, 1 - u / 0.45), 2);

  // Board macht den Ziel-Trick vor (Soll-Rotation in Sensor-Richtung, wie in der Dev-Ansicht)
  function demo() {
    if (mode !== 'ladder') return;
    const t = LADDER[level];
    const rot = A.sollRot(t);
    setBanner('Schau zu', t.name, `${trickPoints(t)} Punkte`, 'info');
    setStatus('demo');
    const rest0 = rest = startRest();
    const big = rot.late || Math.abs(rot.flip) > 400 || Math.abs(rot.shove) > 400 || Math.abs(rot.imp) > 400;
    const ROLL = 380, AIR = big ? 900 : 760, dur = ROLL + AIR + LAND_MS;
    const tA = ROLL / dur, tB = (ROLL + AIR) / dur;
    const CATCH = 0.86; // Füße fangen das Board kurz vor dem Aufsetzen
    // Der Trick dreht aus Sicht des Fahrers, also vor der Ausgangslage. So kippt ein Kickflip auch bei Fakie zur selben Seite.
    const end = M3.mul(M3.of(Viz.trickPose(rot, 1)), rest0);
    const popDir = t.nollie ? -1 : 1; // Nollie: Nose schlägt auf, Tail steht hoch
    playAnim({
      kind: 'demo', dur, touch: tB, lift: tA,
      onLift: () => {
        Sound.pop();
        const w0 = rot.late ? 0.4 * AIR * CATCH / 1000 : 0.03; // Late: Drehung erst nach der Ollie-Phase
        Sound.whoosh(w0, AIR * CATCH / 1000 - w0, spins(rot.flip, rot.shove, rot.imp));
      },
      poseAt: (p) => {
        if (p <= tA) return M3.pose(rest0);
        if (p >= tB) return M3.pose(end);
        const u = (p - tA) / (tB - tA);
        const pop = M3.mul(M3.mul(rest0, M3.rot([1, 0, 0], popDir * popPitch(u))), M3.T(rest0));
        return M3.pose(M3.mul(pop, M3.mul(M3.of(Viz.trickPose(rot, clamp01(u / CATCH))), rest0)));
      },
      height: (p) => (p < tA ? 0 : p < tB ? arc((p - tA) / (tB - tA), big ? 1 : 0.85) : rebound((p - tB) * dur)),
      onTouch: () => dust(0.5),
      onEnd: () => {
        rest = M3.yaw(end);
        setStatus('ready'); setBanner('Dein Zug', t.name, t.nollie ? 'Nose nach unten kippen, dann werfen' : 'Jetzt werfen', 'info');
        settle(rest0);
      }
    });
  }

  $('gDemo').addEventListener('click', () => { A.unlockAudio(); demo(); });
  $('gNext').addEventListener('click', () => { if (level + 1 < LADDER.length) enterLevel(level + 1); });
  $('gReplay').addEventListener('click', () => { if (lastThrow && !airborne) replay(lastThrow, { slow: 2.2 }); });

  // --- Ereignisse aus der Erkennung -------------------------------------------------------
  A.on((type, data) => {
    if (type === 'nodata') updateSimBtn();
    if (type === 'stance') renderStance();
    if (screen !== 'play' || $('gameView').hidden) return;
    if (type === 'takeoff') {
      airborne = true;
      if (anim && anim.kind === 'demo') { anim = null; rest = startRest(); } // Vormachen abbrechen, sobald geworfen wird
      finishAnim();
      setStatus('air');
    } else if (type === 'state') {
      if (data !== 'air' && airborne) { // Wurf verworfen (zu kurz), keine Landung
        airborne = false;
        if (!anim) setStatus('ready');
      }
    } else if (type === 'land') {
      airborne = false;
      onThrow(data);
    }
  });

  function judge(th) {
    const r = th.result;
    const bail = th.upsideDown || Math.abs(r.flipN) % 2 === 1 || Math.abs(r.impN) % 2 === 1;
    return { bail, clean: r.clean, pts: pointsFor(r.flipN, r.shoveN, r.impN, r) };
  }

  function onThrow(th) {
    lastThrow = th;
    $('gReplay').disabled = false;
    // Nach der Landung den gemessenen Trick nachspielen (nur Flugphase, leichte Zeitlupe)
    replay(th, { slow: 1.8, onTouch: () => reveal(th) });
  }

  // Laufende Animation sofort abschließen (Landung, Punkte und Lage müssen stimmen)
  function finishAnim() {
    while (anim && anim.kind !== 'demo') {
      const a = anim; anim = null;
      if (a.onTouch && !a.touched) a.onTouch();
      if (a.onEnd) a.onEnd();
    }
  }

  // Gemessenen Wurf nachspielen (nach der Landung: 1,8×, Replay-Knopf: 2,2× Zeitlupe).
  // Nur das Flugfenster (Rotation läuft) wird gezeigt, nicht die Hand-Phase davor und das Fangen danach.
  // Die gemessene Endlage weicht etwas vom erkannten Trick ab (Fangen, Integrationsfehler); diese
  // Abweichung wird über den Flug verteilt herausgedreht, damit das Board exakt in der Trick-Endlage landet.
  function airWindow(samples, th) {
    const g = (x) => x.gMag ?? Math.hypot(x.alpha || 0, x.beta || 0, x.gamma || 0);
    let a = samples.findIndex((x) => g(x) >= 150);
    let b = samples.length - 1;
    while (b > 0 && g(samples[b]) < 120) b--;
    if (a < 0 || samples[b].t - samples[a].t < 120) { a = 0; b = samples.length - 1; }
    // Late-Trick: Replay ab dem Absprung, sonst fehlt die Ollie-Phase vor der Drehung
    const tA = th && th.result && th.result.late && th.takeoffT != null ? Math.max(samples[0].t, Math.min(samples[a].t, th.takeoffT)) : samples[a].t;
    return [tA, samples[b].t];
  }

  function replay(th, opts = {}) {
    finishAnim();
    if (!th.gameRest0) th.gameRest0 = rest;
    const rest0 = th.gameRest0;
    const r = th.result;
    const ideal = M3.of(Viz.trickPose({ flip: r.flipN * 180, shove: r.shoveN * 180, imp: r.impN * 180 }, 1));
    const meas = A.istPoseAt(th);
    let at, tA, tB;
    if (meas && meas.atTime && th.samples.length > 1) {
      [tA, tB] = airWindow(th.samples, th);
      at = meas.atTime;
    } else { // Fallback: idealer Trick aus dem Ergebnis
      const fs = A.settings.flipSign, ss = A.settings.shoveSign;
      tA = 0; tB = th.airMs || 500;
      at = (t) => Viz.trickPose({ flip: r.flipN * 180 * fs, shove: r.shoveN * 180 * ss, imp: r.impN * 180, late: r.late }, t / tB);
    }
    const span = tB - tA;
    const corr = M3.axisAngle(M3.mul(ideal, M3.T(M3.of(at(tB)))));
    const AIR = Math.max(320, Math.min(2400, span * (opts.slow || 1)));
    const dur = AIR + LAND_MS;
    const tTouch = AIR / dur;
    const peak = peakFor(span);
    const endRest = M3.mul(ideal, rest0);
    const tilt0 = M3.axisAngle(M3.T(M3.of(at(tA)))); // gemessene Schräglage beim Absprung weich einblenden
    setStatus('replay');
    if (!opts.onTouch) setBanner('Replay', r.name, '', 'info');
    else setBanner('', '', '', '');
    playAnim({
      kind: 'replay', dur, touch: tTouch, lift: 0,
      onLift: () => {
        Sound.pop();
        const w0 = r.late && th.lateMs ? Math.min(0.7, th.lateMs / span) * AIR / 1000 : 0.03;
        Sound.whoosh(w0, AIR / 1000 - w0, spins(r.flipN * 180, r.shoveN * 180, r.impN * 180));
      },
      poseAt: (p) => {
        if (p >= tTouch) return M3.pose(endRest);
        const u = p / tTouch;
        const c = corr.ang ? M3.rot(corr.ax, corr.ang * smooth(u)) : M3.I;
        const m = M3.mul(M3.mul(c, M3.of(at(tA + u * span))), rest0);
        return M3.pose(u < 0.08 ? M3.mul(M3.rot(tilt0.ax, tilt0.ang * (1 - smooth(u / 0.08))), m) : m);
      },
      height: (p) => (p < tTouch ? arc(p / tTouch, peak) : rebound((p - tTouch) * dur)),
      onTouch: () => { dust(1); if (opts.onTouch) opts.onTouch(); },
      onEnd: () => { rest = endRest; setStatus('ready'); settle(mode === 'ladder' ? startRest() : M3.yaw(rest), 700); }
    });
  }

  // Board in eine neue Ruhelage drehen: nach einem Bail (Grip unten) zurück auf die Rollen, in der Leiter
  // zurück in die Fahrtrichtung des Levels. holdMs: vorher kurz stehen lassen, damit man die Landung sieht.
  function settle(target, holdMs = 0) {
    const d = M3.axisAngle(M3.mul(target, M3.T(rest)));
    if (d.ang < 0.01) { rest = target; return; }
    const from = rest, dur = holdMs + 560;
    const turn = (p) => clamp01((p * dur - holdMs) / 560);
    playAnim({
      kind: 'settle', dur,
      poseAt: (p) => M3.pose(M3.mul(M3.rot(d.ax, d.ang * smooth(turn(p))), from)),
      height: (p) => arc(turn(p), 0.3),
      onEnd: () => { rest = target; }
    });
  }

  function reveal(th) {
    const j = judge(th);
    const name = th.result.name;
    if (j.bail) {
      streak = 0; renderCombo();
      setBanner('Bail!', name, 'Grip unten oder halbe Drehung – nochmal', 'bail');
      Sound.bail();
      announce('Bail');
      return;
    }
    if (mode === 'ladder') {
      const t = LADDER[level];
      // Nollie-Varianten zählen auch für das normale Level, umgekehrt muss ein Nollie-Level wirklich per Nollie kommen
      const sameTrick = th.result.base === t.base;
      if (!sameTrick || (t.nollie && !th.result.nollie)) {
        streak = 0; renderCombo();
        setBanner('Knapp daneben', name, sameTrick ? 'Nollie: vor dem Wurf die Nose deutlich nach unten kippen' : `Ziel: ${t.name}`, 'miss');
        sfx('miss');
        announce(name);
        return;
      }
      const first = landedCount(t) === 0;
      save.ladder[t.id] = landedCount(t) + 1;
      const gained = addPoints(trickPoints(t), j.clean);
      persist();
      $('gTargetStars').textContent = starText(landedCount(t));
      $('gTargetStars').setAttribute('aria-label', `${starsOf(landedCount(t))} von 3 Sternen`);
      const last = level + 1 >= LADDER.length;
      if (first) {
        setBanner(last ? 'Alle Level geschafft!' : 'Level geschafft!', name, gainText(gained, j.clean), 'clear');
        sfx('clear');
        $('gNext').hidden = last;
        if (!last) $('gNext').focus({ preventScroll: true });
      } else {
        setBanner('Landed!', name, gainText(gained, j.clean), 'hit');
        sfx('hit');
        $('gNext').hidden = last;
      }
      announce(name);
      return;
    }
    // Freestyle
    const gained = addPoints(j.pts, j.clean);
    setBanner(streak >= 3 ? `${streak}er Serie!` : 'Landed!', name, gainText(gained, j.clean), 'hit');
    sfx('hit');
    announce(name);
  }

  function addPoints(base, clean) {
    const mult = Math.min(5, 1 + Math.floor(streak / 3));
    const gained = Math.round(base * mult * (clean ? 1 : 0.5));
    streak++;
    score += gained;
    $('gScore').textContent = score;
    if (score > save.best) save.best = score;
    if (streak > save.bestStreak) save.bestStreak = streak;
    persist();
    renderCombo();
    return { gained, mult };
  }
  const gainText = (g, clean) => `+${g.gained}` + (g.mult > 1 ? ` (×${g.mult})` : '') + (clean ? '' : ' · unsauber, halbe Punkte');

  function renderCombo() {
    const c = $('gCombo');
    const mult = Math.min(5, 1 + Math.floor(streak / 3));
    c.hidden = streak < 2;
    c.textContent = mult > 1 ? `×${mult} · ${streak}er Serie` : `${streak}er Serie`;
  }

  // --- Anzeige-Helfer -----------------------------------------------------------------------
  const STATUS = { ready: 'Bereit – wirf!', nollie: 'Bereit – Nollie!', air: 'In der Luft …', demo: 'Board macht vor', replay: 'Replay', off: 'Keine Sensoren' };
  let nollieHeld = false; // Nose zeigt gerade nach unten
  function setStatus(s) {
    const el = $('gStatus');
    if (s === 'ready' && !A.isRunning() && !A.isSimulating()) s = 'off';
    if (s === 'ready' && nollieHeld) s = 'nollie';
    el.dataset.state = s;
    el.textContent = s === 'off' ? 'Keine Sensoren – Sim-Wurf nutzen' : STATUS[s];
  }
  function setBanner(top, main, sub, kind) {
    const b = $('gBanner');
    $('gBannerTop').textContent = top;
    $('gBannerMain').textContent = main;
    $('gBannerSub').textContent = sub;
    b.dataset.kind = kind;
    b.classList.remove('pop'); void b.offsetWidth; if (main) b.classList.add('pop');
  }
  function announce(name) {
    if (A.settings.speak) A.say(name);
  }
  function sfx(kind) {
    const T = A.tone;
    if (kind === 'hit') { T(660, 0.12, 0, 'triangle'); T(990, 0.18, 0.1, 'triangle'); }
    if (kind === 'clear') [523, 659, 784, 1047].forEach((f, i) => T(f, 0.2, i * 0.09, 'square', 0.05));
    if (kind === 'miss') { T(440, 0.15, 0, 'triangle'); T(330, 0.22, 0.13, 'triangle'); }
    if (kind === 'bail') T(150, 0.35, 0, 'sawtooth', 0.06);
  }

  // --- Simulator im Spiel (Desktop ohne Sensoren) ---------------------------------------------
  function updateSimBtn() {
    $('gSim').hidden = A.hasSensorData();
    if (screen === 'play' && !anim && !airborne) setStatus('ready');
  }
  $('gSim').addEventListener('click', () => {
    let t;
    if (mode === 'ladder' && Math.random() < 0.65) t = LADDER[level];
    else t = A.TRICKS[Math.floor(Math.random() * A.TRICKS.length)];
    const r = A.sollRot(t); // in Sensor-Richtung, damit die Kalibrierung den Namen richtig zurückrechnet
    if (A.simulate(r.flip, r.shove, r.imp, r.late, r.nollie)) {
      $('gSim').disabled = true;
      setTimeout(() => { $('gSim').disabled = false; }, 1500);
    }
  });

  // --- Soundeffekte (Web Audio, synthetisch, keine Dateien) -------------------------------------
  // Rollen: Rauschen durch Tiefpass, lauter mit Tempo, in der Luft stumm. Fugen: zwei Klacks (vordere,
  // hintere Achse). Pop: Tail-Schlag + Holz-Tock. Whoosh pro Umdrehung. Landung: dumpfer Schlag + Rollen-Rattern.
  const Sound = (() => {
    const KEY = 'flipphone.sound';
    let on = true;
    try { on = localStorage.getItem(KEY) !== '0'; } catch (_) { /* egal */ }
    let ctx = null, out = null, buf = null, rollGain = null, rollLP = null;
    function init() {
      if (out) return true;
      ctx = A.audio();
      if (!ctx) return false;
      out = ctx.createGain(); out.gain.value = on ? 0.9 : 0;
      const comp = ctx.createDynamicsCompressor();
      out.connect(comp).connect(ctx.destination);
      // 2 s Rauschen, leicht nach unten gewichtet (rumpeliger als weißes Rauschen)
      buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = last * 0.6 + w * 0.4; d[i] = last * 1.6; }
      // Dauer-Rollgeräusch
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      rollLP = ctx.createBiquadFilter(); rollLP.type = 'lowpass'; rollLP.frequency.value = 520; rollLP.Q.value = 0.7;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 70;
      rollGain = ctx.createGain(); rollGain.gain.value = 0;
      src.connect(rollLP).connect(hp).connect(rollGain).connect(out);
      src.start();
      return true;
    }
    const ready = () => on && init() && ctx.state === 'running';
    function noise(t, dur, { type = 'bandpass', f = 1000, f2 = 0, q = 1, vol = 0.3, attack = 0.002 } = {}) {
      const s = ctx.createBufferSource(); s.buffer = buf;
      const fl = ctx.createBiquadFilter(); fl.type = type; fl.Q.value = q;
      fl.frequency.setValueAtTime(f, t);
      if (f2) fl.frequency.exponentialRampToValueAtTime(f2, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(fl).connect(g).connect(out);
      s.start(t, Math.random() * 1.5, dur + 0.05);
    }
    function osc(t, dur, { f = 100, f2 = 0, type = 'sine', vol = 0.3 } = {}) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t);
      if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(out);
      o.start(t); o.stop(t + dur + 0.02);
    }
    return {
      init,
      get on() { return on; },
      toggle() {
        on = !on;
        try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (_) { /* egal */ }
        if (init()) out.gain.setTargetAtTime(on ? 0.9 : 0, ctx.currentTime, 0.02);
        return on;
      },
      // Rollen: level 0..1 (0 = in der Luft)
      roll(level, speed) {
        if (!out || !ctx) return;
        const t = ctx.currentTime;
        rollGain.gain.setTargetAtTime(level * 0.16, t, level ? 0.08 : 0.025);
        rollLP.frequency.setTargetAtTime(380 + speed * 1.4, t, 0.2);
      },
      seam(gapS) { // Rollen über eine Betonfuge: vorne, dann hinten
        if (!ready()) return;
        const t = ctx.currentTime;
        for (const dt of [0, gapS]) {
          noise(t + dt, 0.05, { f: 900, q: 1.5, vol: 0.22 });
          osc(t + dt, 0.06, { f: 140, f2: 70, vol: 0.12 });
        }
      },
      pop() {
        if (!ready()) return;
        const t = ctx.currentTime;
        noise(t, 0.05, { type: 'highpass', f: 1800, vol: 0.5 });        // Tail auf Beton
        osc(t, 0.12, { f: 180, f2: 55, vol: 0.55 });                      // Schlag
        osc(t + 0.004, 0.05, { f: 520, f2: 380, type: 'triangle', vol: 0.18 }); // Holz-Tock
      },
      whoosh(startS, durS, n) { // n Umdrehungen gleichmäßig verteilt
        if (!ready() || n < 1) return;
        const t = ctx.currentTime + startS, step = durS / n;
        for (let i = 0; i < n; i++) noise(t + i * step, Math.max(0.12, step * 0.9), { f: 450, f2: 1500, q: 1.2, vol: 0.14, attack: step * 0.4 });
      },
      land(k = 1) {
        if (!ready()) return;
        const t = ctx.currentTime;
        osc(t, 0.2, { f: 95, f2: 38, vol: 0.75 * k });                    // dumpfer Aufschlag
        noise(t, 0.14, { type: 'lowpass', f: 1400, vol: 0.5 * k });       // Holz + Beton
        for (const dt of [0.035, 0.07, 0.1]) noise(t + dt, 0.03, { f: 2600, q: 3, vol: 0.12 * k }); // Achsen rattern
      },
      bail() {
        if (!ready()) return;
        const t = ctx.currentTime;
        noise(t, 0.55, { f: 3000, f2: 700, q: 2, vol: 0.28, attack: 0.02 }); // Grip schleift
        osc(t, 0.18, { f: 120, f2: 45, vol: 0.5 });
      }
    };
  })();
  const soundBtn = $('gSound');
  const showSound = () => { soundBtn.setAttribute('aria-pressed', String(Sound.on)); soundBtn.textContent = Sound.on ? '🔊' : '🔇'; };
  soundBtn.addEventListener('click', () => { A.unlockAudio(); Sound.toggle(); showSound(); });
  showSound();
  document.addEventListener('visibilitychange', () => { if (document.hidden) Sound.roll(0, 0); });
  // iOS: Audio nur nach Nutzer-Geste
  document.addEventListener('pointerdown', () => { A.unlockAudio(); Sound.init(); }, { passive: true });

  // --- Zeichnen -------------------------------------------------------------------------------
  const cv = $('gCanvas');
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, raf = 0, last = 0, scroll = 0, pattern = null;
  let anim = null, shakeUntil = 0, shakeAmp = 0, speed = 170;
  const particles = [];
  const TILE = 200;

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!pattern) pattern = makePattern();
  }
  window.addEventListener('resize', () => { if (!$('gameView').hidden) resize(); });

  // Betonplatten mit Fugen, Sprenkeln und ein paar Rissen (zufällig, aber fest pro Sitzung)
  function makePattern() {
    const c = document.createElement('canvas');
    c.width = c.height = TILE;
    const g = c.getContext('2d');
    g.fillStyle = '#5d6168'; g.fillRect(0, 0, TILE, TILE);
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 900; i++) {
      const v = 70 + Math.floor(rnd() * 60);
      g.fillStyle = `rgba(${v},${v + 2},${v + 6},${0.25 + rnd() * 0.35})`;
      g.fillRect(rnd() * TILE, rnd() * TILE, 1 + rnd() * 2, 1 + rnd() * 2);
    }
    g.strokeStyle = 'rgba(30,32,36,.55)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, 1.5); g.lineTo(TILE, 1.5); g.moveTo(1.5, 0); g.lineTo(1.5, TILE); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,.08)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, 4); g.lineTo(TILE, 4); g.stroke();
    g.strokeStyle = 'rgba(35,37,40,.4)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(TILE * 0.62, TILE * 0.2); g.lineTo(TILE * 0.7, TILE * 0.38); g.lineTo(TILE * 0.66, TILE * 0.55); g.stroke();
    return ctx.createPattern(c, 'repeat');
  }

  function playAnim(a) {
    a.start = performance.now();
    anim = a;
  }

  function dust(k = 1) {
    Sound.land(k);
    if (reduced) return;
    shakeUntil = performance.now() + 160 * k;
    shakeAmp = 7 * k;
    const scale = boardScale();
    for (let i = 0; i < Math.round(22 * k); i++) {
      const side = i % 2 ? 1 : -1, end = i % 4 < 2 ? 1 : -1;
      particles.push({
        x: W / 2 + side * scale * 0.24, y: boardY() - end * scale * 0.46,
        vx: side * (40 + Math.random() * 120), vy: (Math.random() - 0.5) * 160,
        r: 6 + Math.random() * 10, life: 0, max: 450 + Math.random() * 350
      });
    }
  }

  const boardScale = () => Math.min(W * 0.46, H * 0.23);
  const boardY = () => H * 0.44;

  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    if (!W) return;
    // Boden: das Board rollt nach "oben", also läuft der Boden nach unten
    // Tempo gleitet weich zwischen Rollen und Flug, statt zu springen
    speed += ((airborne ? 240 : 170) - speed) * Math.min(1, dt * 4);
    const prevScroll = scroll;
    if (!reduced) scroll = (scroll + dt * speed) % TILE;
    ctx.save();
    if (now < shakeUntil) { // kurzer, abklingender Stoß beim Aufsetzen
      const k = (shakeUntil - now) / 160;
      ctx.translate(0, Math.sin(now / 18) * shakeAmp * k);
    }
    ctx.fillStyle = '#5d6168';
    ctx.fillRect(-10, -10, W + 20, H + 20);
    ctx.save();
    ctx.translate(0, scroll);
    ctx.fillStyle = pattern;
    ctx.fillRect(-10, -TILE - 10, W + 20, H + TILE + 20);
    ctx.restore();
    // Fahrspur-Markierung
    ctx.fillStyle = 'rgba(255,212,59,.35)';
    for (let y = -80 + (scroll * 2 % 80); y < H; y += 80) { ctx.fillRect(W * 0.08, y, 6, 40); ctx.fillRect(W * 0.92 - 6, y, 6, 40); }
    // Vignette
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.55)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);

    if (screen === 'play') {
      renderDir();
      const st = $('gStatus').dataset.state;
      if (A.nollieReady() !== nollieHeld) { nollieHeld = !nollieHeld; if (st === 'ready' || st === 'nollie') setStatus('ready'); }
    }

    // Board
    // Rollen auf Beton: ganz feines Vibrieren statt langsamem Schweben
    let pose = M3.pose(rest), h = reduced ? 0 : 0.004 * (1 + Math.sin(now / 31) * Math.sin(now / 53));
    if (anim) {
      const p = (now - anim.start) / anim.dur;
      if (anim.lift != null && !anim.lifted && p >= anim.lift) { anim.lifted = true; anim.onLift && anim.onLift(); }
      if (anim.touch != null && !anim.touched && p >= anim.touch) { anim.touched = true; anim.onTouch && anim.onTouch(); }
      if (p >= 1) {
        const a = anim; anim = null;
        if (a.onEnd) a.onEnd();
      } else if (anim) {
        pose = anim.poseAt(Math.max(0, p)) || pose;
        h = anim.height(Math.max(0, p));
      }
    }
    Viz.topDown(ctx, pose, W / 2, boardY(), boardScale(), Math.max(0, h));
    // Sound: Rollen nur mit Bodenkontakt, Klacken über jede Fuge (Radstand 0,92 Board-Einheiten)
    const grounded = screen === 'play' && h < 0.03;
    Sound.roll(grounded ? Math.min(1, speed / 170) : 0, speed);
    if (grounded && !reduced && scroll < prevScroll) Sound.seam(boardScale() * 0.92 / speed);

    // Staub bei der Landung
    for (let i = particles.length - 1; i >= 0; i--) {
      const q = particles[i];
      q.life += dt * 1000;
      if (q.life > q.max) { particles.splice(i, 1); continue; }
      q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 0.94; q.vy *= 0.94;
      const k = q.life / q.max;
      ctx.fillStyle = `rgba(220,214,200,${0.45 * (1 - k)})`;
      ctx.beginPath(); ctx.arc(q.x, q.y, q.r * (1 + k * 1.5), 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // --- Web-App: Service Worker und Installations-Hinweis ----------------------------------------
  const standalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  $('gInstall').hidden = standalone || !isIOS;
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* ohne Offline-Modus weiter */ });
  }

  // --- Aktualisierung ---------------------------------------------------------------------------
  // iOS holt die Web-App oft nur aus dem Hintergrund, ohne neu zu laden. Darum beim Start und bei
  // jeder Rückkehr version.json prüfen und im Menü einen Update-Knopf zeigen.
  const newer = (a, b) => { // '0.18' neuer als '0.9'?
    const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return false;
  };
  const updateBtn = $('gUpdate'), updateMsg = $('gUpdateMsg');
  async function checkUpdate(manual) {
    if (manual) updateMsg.textContent = 'Suche …';
    try {
      const res = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      const { version } = await res.json();
      const found = newer(version, A.VERSION);
      updateBtn.hidden = !found;
      if (found) updateBtn.textContent = `Auf ${version} aktualisieren`;
      if (manual) updateMsg.textContent = found ? `Version ${version} ist da.` : 'Du hast die neueste Version.';
    } catch (_) {
      if (manual) updateMsg.textContent = 'Prüfung fehlgeschlagen. Bist du online?';
    }
  }
  updateBtn.addEventListener('click', async () => {
    updateBtn.disabled = true;
    updateMsg.textContent = 'Lade neue Version …';
    try {
      // version.json geht am Service Worker vorbei: scheitert offline, statt aus dem Cache „Erfolg“ zu melden
      await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
      const res = await fetch(location.pathname, { cache: 'reload' }); // HTTP-Cache der Seite erneuern
      if (!res.ok) throw new Error(res.status);
      location.reload();
    } catch (_) {
      updateBtn.disabled = false;
      updateMsg.textContent = 'Laden fehlgeschlagen. Bist du online?';
    }
  });
  $('gVersion').addEventListener('click', () => checkUpdate(true));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
  checkUpdate();

  // --- Start ------------------------------------------------------------------------------------
  show('menu');
  updateSimBtn();
  route();
})();
