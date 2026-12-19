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
    if (dev) { cancelAnimationFrame(raf); raf = 0; window.dispatchEvent(new Event('resize')); } // Dev-Bilder neu zeichnen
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
    'varial-kickflip', 'varial-heelflip', 'hardflip', 'inward-heelflip', 'double-kickflip', 'double-heelflip', 'tre-flip', 'laser-flip']
    .map((id) => A.trickById(id)).filter(Boolean);

  // Punkte aus der Rotation (in 180°-Schritten), Kombi-Tricks bekommen einen Bonus
  function pointsFor(f, s, i) {
    f = Math.abs(f); s = Math.abs(s); i = Math.abs(i);
    return 50 + 100 * f + 50 * s + 125 * i + (f && s ? 100 : 0);
  }
  const trickPoints = (t) => pointsFor(t.flip / 180, t.shove / 180, t.imp / 180);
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
    if (m === 'ladder') enterLevel(lvl ?? level);
    else {
      $('gTarget').hidden = true;
      $('gDemo').hidden = true;
      anim = null;
      setStatus('ready');
      setBanner('', 'Freestyle', 'Wirf irgendeinen Trick', 'info');
    }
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

  // Board macht den Ziel-Trick vor (Soll-Rotation in Sensor-Richtung, wie in der Dev-Ansicht)
  function demo() {
    if (mode !== 'ladder') return;
    const t = LADDER[level];
    const rot = A.sollRot(t);
    setBanner('Schau zu', t.name, `${trickPoints(t)} Punkte`, 'info');
    setStatus('demo');
    playAnim({
      kind: 'demo', dur: 2300,
      poseAt: (p) => Viz.trickPose(rot, trickPhase(p)),
      height: (p) => Math.sin(Math.PI * trickPhase(p)) * 0.9,
      onEnd: () => { setStatus('ready'); setBanner('Dein Zug', t.name, 'Jetzt werfen', 'info'); }
    });
  }
  // 0–15 %: rollt an, 15–80 %: Trick, danach gelandet
  function trickPhase(p) {
    if (p < 0.15) return 0;
    if (p > 0.8) return 1;
    const u = (p - 0.15) / 0.65;
    return u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u); // ease in/out
  }

  $('gDemo').addEventListener('click', () => { A.unlockAudio(); demo(); });
  $('gNext').addEventListener('click', () => { if (level + 1 < LADDER.length) enterLevel(level + 1); });
  $('gReplay').addEventListener('click', () => { if (lastThrow) replay(lastThrow, null); });

  // --- Ereignisse aus der Erkennung -------------------------------------------------------
  A.on((type, data) => {
    if (type === 'nodata') updateSimBtn();
    if (screen !== 'play' || $('gameView').hidden) return;
    if (type === 'takeoff') {
      airborne = true;
      if (anim && anim.kind === 'demo') anim = null; // Vormachen abbrechen, sobald geworfen wird
      setStatus('air');
    } else if (type === 'state') {
      if (data !== 'air' && airborne && data === 'ready') { airborne = false; if (!anim) setStatus('ready'); }
    } else if (type === 'land') {
      airborne = false;
      onThrow(data);
    }
  });

  function judge(th) {
    const r = th.result;
    const bail = th.upsideDown || Math.abs(r.flipN) % 2 === 1 || Math.abs(r.impN) % 2 === 1;
    return { bail, clean: r.clean, pts: pointsFor(r.flipN, r.shoveN, r.impN) };
  }

  function onThrow(th) {
    lastThrow = th;
    $('gReplay').disabled = false;
    replay(th, () => reveal(th));
  }

  // Gemessenen Wurf in Zeitlupe nachspielen
  function replay(th, onEnd) {
    if (anim && anim.kind === 'replay' && anim.onEnd) anim.onEnd(); // laufende Auswertung nicht verlieren
    let poseAt = A.istPoseAt(th);
    let span = th.samples.length > 1 ? th.samples[th.samples.length - 1].t - th.samples[0].t : th.airMs;
    if (!poseAt) { // Fallback: idealer Trick aus dem Ergebnis
      const r = th.result, fs = A.settings.flipSign, ss = A.settings.shoveSign;
      poseAt = (p) => Viz.trickPose({ flip: r.flipN * 180 * fs, shove: r.shoveN * 180 * ss, imp: r.impN * 180 }, p);
      span = th.airMs || 500;
    }
    setStatus('replay');
    if (!onEnd) setBanner('Replay', th.result.name, '', 'info');
    else setBanner('', '', '', '');
    playAnim({
      kind: 'replay', dur: Math.max(1500, Math.min(3200, span * 2.4)),
      poseAt, height: (p) => Math.sin(Math.PI * p) * 1.0,
      onEnd: () => { setStatus('ready'); if (onEnd) onEnd(); }
    });
  }

  function reveal(th) {
    const j = judge(th);
    const name = th.result.name;
    dust();
    if (j.bail) {
      streak = 0; renderCombo();
      setBanner('Bail!', name, 'Grip unten oder halbe Drehung – nochmal', 'bail');
      sfx('bail');
      announce('Bail');
      return;
    }
    if (mode === 'ladder') {
      const t = LADDER[level];
      if (name !== t.name) {
        streak = 0; renderCombo();
        setBanner('Knapp daneben', name, `Ziel: ${t.name}`, 'miss');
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
  const STATUS = { ready: 'Bereit – wirf!', air: 'In der Luft …', demo: 'Board macht vor', replay: 'Replay', off: 'Keine Sensoren' };
  function setStatus(s) {
    const el = $('gStatus');
    if (s === 'ready' && !A.isRunning() && !A.isSimulating()) s = 'off';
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
    if (A.simulate(r.flip, r.shove, r.imp)) {
      $('gSim').disabled = true;
      setTimeout(() => { $('gSim').disabled = false; }, 1500);
    }
  });

  // --- Zeichnen -------------------------------------------------------------------------------
  const cv = $('gCanvas');
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, raf = 0, last = 0, scroll = 0, pattern = null;
  let anim = null, shakeUntil = 0;
  const particles = [];
  const IDENT = (v) => v;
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

  function dust() {
    if (reduced) return;
    shakeUntil = performance.now() + 220;
    const scale = boardScale();
    for (let i = 0; i < 22; i++) {
      const side = i % 2 ? 1 : -1, end = i % 4 < 2 ? 1 : -1;
      particles.push({
        x: W / 2 + side * scale * 0.35, y: boardY() - end * scale * 0.5,
        vx: side * (40 + Math.random() * 120), vy: (Math.random() - 0.5) * 160,
        r: 6 + Math.random() * 10, life: 0, max: 450 + Math.random() * 350
      });
    }
  }

  const boardScale = () => Math.min(W * 0.3, H * 0.14);
  const boardY = () => H * 0.46;

  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    if (!W) return;
    // Boden: das Board rollt nach "oben", also läuft der Boden nach unten
    if (!reduced) scroll = (scroll + dt * (airborne ? 260 : 170)) % TILE;
    ctx.save();
    if (now < shakeUntil) ctx.translate((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8);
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

    // Board
    let pose = IDENT, h = reduced ? 0 : 0.015 * Math.sin(now / 260);
    if (anim) {
      const p = (now - anim.start) / anim.dur;
      if (p >= 1) {
        const a = anim; anim = null;
        if (a.onEnd) a.onEnd();
      } else {
        pose = anim.poseAt(Math.max(0, p)) || IDENT;
        h = anim.height(p);
      }
    } else if (airborne) {
      h = 0.25 + (reduced ? 0 : 0.06 * Math.sin(now / 90));
    }
    Viz.topDown(ctx, pose, W / 2, boardY(), boardScale(), Math.max(0, h));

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

  // --- Start ------------------------------------------------------------------------------------
  show('menu');
  updateSimBtn();
  route();
})();
