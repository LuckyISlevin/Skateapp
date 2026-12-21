(function () {
  'use strict';
  const { TrickEngine, classify, integrateSamples, orientationTrack, turnRates, DEFAULTS } = window.TrickEngineLib;
  const Viz = window.BoardViz;
  const $ = (id) => document.getElementById(id);
  const STORE = 'flipphone.settings.v3'; // v3: Achsen per Wurf kalibrierbar, alte Kalibrierung verwerfen
  const VERSION = '0.20';

  // --- Settings ---------------------------------------------------------------
  const saved = JSON.parse(localStorage.getItem(STORE) || '{}');
  const settings = Object.assign({}, DEFAULTS, { speak: true, axisMap: 'auto', axisCal: {}, stance: 'regular' }, saved);

  // Achsen-Mapping: Roh-Kanäle [alpha, beta, gamma] -> Körperachsen x (quer), y (lang), z (hoch).
  // Ausgangsbasis ist eine Voreinstellung (Spec oder WebKit). Per Kalibrier-Wurf werden
  // y (Kickflip) und z (Shove-it) direkt aus den Daten gelernt, x = y × z.
  // iOS-Erkennung per UA (requestPermission gibt es inzwischen auch in Chrome, taugt also nicht als iOS-Merkmal)
  const isWebKitMotion = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const PRESETS = {
    // Zeilen: x, y, z ; Spalten: alpha, beta, gamma
    spec:   [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
    webkit: [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const collinear = (a, b) => Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) > 0.5;
  const unit = (ch, sign) => { const v = [0, 0, 0]; v[ch] = sign; return v; };
  function axisMatrix() {
    const preset = PRESETS[settings.axisMap] ? settings.axisMap : (isWebKitMotion ? 'webkit' : 'spec');
    const [x0, y0, z0] = PRESETS[preset] || PRESETS.spec;
    const cal = settings.axisCal || {};
    // Kalibrierung legt nur fest, WELCHER Roh-Kanal welche Achse ist (Vorzeichen bleibt physikalisch +).
    // Damit bleibt das Gyro-System deckungsgleich mit dem Beschleunigungssensor (Hochachse aus der Gravitation).
    // Welche Drehrichtung Kick/Heel bzw. BS/FS heißt, regeln allein flipSign/shoveSign.
    let y = cal.y ? unit(cal.y.ch, 1) : null;
    let z = cal.z ? unit(cal.z.ch, 1) : null;
    if (y && z && collinear(y, z)) z = null; // widersprüchlich -> letzte Kalibrierung gewinnt nicht doppelt
    if (!y) y = z && collinear(z, y0) ? x0 : y0;
    if (!z) z = collinear(y, z0) ? x0 : z0;
    return [cross(y, z), y, z];
  }
  let M = axisMatrix();
  function mapRaw(ra, rb, rg) {
    const r = [ra, rb, rg];
    const m = (row) => row[0] * r[0] + row[1] * r[1] + row[2] * r[2];
    return { beta: m(M[0]), gamma: m(M[1]), alpha: m(M[2]) };
  }
  function rawIntegrals(samples) {
    const I = [0, 0, 0];
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1], b = samples[i];
      let dt = (b.t - a.t) / 1000; if (!(dt > 0) || dt > 0.05) dt = 1 / 60;
      I[0] += (a.ra + b.ra) / 2 * dt; I[1] += (a.rb + b.rb) / 2 * dt; I[2] += (a.rg + b.rg) / 2 * dt;
    }
    return I;
  }
  if (settings.calVersion !== 2) {
    // v0.8: Achsen-Kalibrierung ohne Vorzeichen -> alte Kalibrierung ist nicht mehr gültig
    settings.axisCal = {}; settings.flipSign = 1; settings.shoveSign = 1; settings.calVersion = 2;
  }
  const persist = () => localStorage.setItem(STORE, JSON.stringify(settings));

  const engine = new TrickEngine(settings, onEngineEvent);
  const history = [];
  let lastThrow = null;
  let running = false;

  // --- Status -------------------------------------------------------------------
  const statusEl = $('status');
  const STATUS_TEXT = { off: 'Sensoren aus', ready: 'Bereit', air: 'In der Luft', cooldown: 'Gelandet' };
  let shownState = 'off';
  function setStatus(state) {
    if (state === shownState) return;
    shownState = state;
    statusEl.dataset.state = state;
    statusEl.textContent = STATUS_TEXT[state];
    emit('state', state);
  }
  // Schnittstelle für die Spiel-Ansicht (game.js): Ereignisse 'land' und 'state'
  const listeners = [];
  let devAnnounce = true;
  // Fährt das Board rückwärts? Weiß nur das Spiel. In der Dev-Ansicht zählt der gewählte Trick.
  let fakieSource = () => null;
  const rideFakie = () => fakieSource() ?? !!(targetId && trickById(targetId).fakie);
  function emit(type, data) { listeners.forEach((fn) => { try { fn(type, data); } catch (err) { console.error(err); } }); }

  // --- Sensoren -------------------------------------------------------------------
  $('startBtn').addEventListener('click', start);

  async function start() {
    if (running) { unlockAudio(); return { ok: true }; }
    const hint = $('startHint');
    hint.hidden = true;
    if (!window.isSecureContext) {
      hint.textContent = 'Kein HTTPS: iOS liefert Sensordaten nur über eine sichere Verbindung.';
      hint.hidden = false;
      return { ok: false, msg: hint.textContent };
    }
    if (typeof DeviceMotionEvent === 'undefined') {
      hint.textContent = 'Dieser Browser unterstützt DeviceMotion nicht. Simulator unten nutzen.';
      hint.hidden = false;
      return { ok: false, msg: hint.textContent };
    }
    try {
      if (typeof DeviceMotionEvent.requestPermission === 'function') {
        const res = await DeviceMotionEvent.requestPermission();
        if (res !== 'granted') {
          hint.textContent = 'Bewegungssensoren abgelehnt. In Safari: Seite neu laden und erneut erlauben.';
          hint.hidden = false;
          return { ok: false, msg: hint.textContent };
        }
      }
    } catch (err) {
      hint.textContent = 'Berechtigung fehlgeschlagen: ' + err.message;
      hint.hidden = false;
      return { ok: false, msg: hint.textContent };
    }
    unlockAudio();
    requestWakeLock();
    if (running) return { ok: true };
    window.addEventListener('devicemotion', onMotion);
    running = true;
    $('startBtn').textContent = 'Sensoren laufen';
    $('startBtn').disabled = true;
    setStatus('ready');

    setTimeout(() => {
      if (sampleCount === 0) {
        hint.textContent = 'Keine Sensordaten empfangen. Am Desktop gibt es meist keine, dann den Simulator nutzen.';
        hint.hidden = false;
        emit('nodata');
      }
    }, 1500);
    return { ok: true };
  }

  let sampleCount = 0;
  let hzWindow = [];
  let lastT = 0;
  function onMotion(e) {
    const a = e.accelerationIncludingGravity;
    const r = e.rotationRate;
    if (!a || !r || a.x === null || r.alpha === null) return;
    let t = e.timeStamp || performance.now();
    if (t <= lastT) t = lastT + 1; // monotone Zeit erzwingen
    lastT = t;
    const s = Object.assign({ t, ax: a.x, ay: a.y, az: a.z, ra: r.alpha, rb: r.beta, rg: r.gamma }, mapRaw(r.alpha, r.beta, r.gamma));
    feed(s);
  }

  function feed(s) {
    sampleCount++;
    hzWindow.push(s.t);
    while (hzWindow.length && s.t - hzWindow[0] > 1000) hzWindow.shift();
    engine.push(s);
    chartPush(s);
    if (running || simActive) setStatus(engine.state === 'idle' ? 'ready' : engine.state);
  }

  // --- Engine-Events -----------------------------------------------------------
  function onEngineEvent(ev) {
    if (ev.type === 'takeoff') { chartMark(ev.t, 'start'); emit('takeoff'); return; }
    if (ev.type === 'discard') return;
    if (ev.type !== 'land') return;
    chartMark(ev.samples.length ? ev.samples[ev.samples.length - 1].t : ev.airMs, 'end');
    lastThrow = {
      at: new Date().toISOString(),
      flip: ev.flip, shove: ev.shove, imp: ev.imp, upsideDown: ev.upsideDown, up0: ev.up0,
      airMs: ev.airMs, trigger: ev.trigger, reason: ev.reason, peakGyro: ev.peakGyro,
      takeoffT: ev.takeoffT, late: ev.late, lateMs: ev.lateMs,
      nollie: ev.nollie, turned: ev.turned, fakie: rideFakie(),
      result: ev.result, label: null, simulated: simActive, version: VERSION,
      samples: ev.samples
    };
    lastThrow.result = classify(lastThrow, settings); // Fahrtrichtung kennt nur die App, nicht die Engine
    lastThrow.target = targetId;
    $('tgNote').textContent = '';
    if (targetId) {
      const st = statFor(targetId);
      st.tries++;
      if (lastThrow.result.name === trickById(targetId).name) st.hits++;
      saveStats();
    }
    history.unshift(lastThrow);
    renderResult(lastThrow);
    renderTricks();
    renderHistory();
    emit('land', lastThrow);
  }

  function deg(v) { return (v >= 0 ? '+' : '') + Math.round(v) + '°'; }

  function renderResult(t, announce = true) {
    const r = t.result;
    const el = $('trickName');
    el.textContent = r.name;
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
    $('trickNotes').textContent = r.notes.join(' · ');
    $('vFlip').textContent = deg(t.flip);
    $('vShove').textContent = deg(t.shove);
    $('vImp').textContent = deg(t.imp);
    $('vAir').textContent = Math.round(t.airMs) + ' ms';
    $('vPeak').textContent = Math.round(t.peakGyro) + ' °/s';
    $('vTrig').textContent = t.trigger === 'freefall' ? 'Freifall' : 'Rotation';
    const I = t.simulated ? null : rawIntegrals(t.samples);
    $('vRaw').textContent = I ? `∫α ${deg(I[0])} · ∫β ${deg(I[1])} · ∫γ ${deg(I[2])}` : '';
    $('dlLast').disabled = false;
    $('dlAll').disabled = false;
    renderLastViz(t);
    renderTarget();
    if (!announce || !devAnnounce) return; // im Spiel sagt game.js den Trick erst nach dem Replay an
    if (settings.speak) say(r.name);
    beep();
  }

  function renderHistory() {
    const ol = $('history');
    ol.innerHTML = '';
    history.slice(0, 15).forEach((t) => {
      const li = document.createElement('li');
      li.innerHTML = `<strong></strong> <small></small>`;
      li.querySelector('strong').textContent = t.result.name + (t.simulated ? ' (Sim)' : '') + (t.label ? ` · bestätigt: ${t.label}` : '');
      li.querySelector('small').textContent = `Flip ${deg(t.flip)}, Shove ${deg(t.shove)}, ${Math.round(t.airMs)} ms`;
      ol.appendChild(li);
    });
  }

  // Ergebnis neu klassifizieren (nach Kalibrierung)
  function reclassify() {
    M = axisMatrix();
    history.forEach((t) => {
      if (!t.simulated) {
        t.samples.forEach((s) => { Object.assign(s, mapRaw(s.ra, s.rb, s.rg)); if (t.turned) turnRates(s); });
        Object.assign(t, integrateSamples(t.samples, t.up0));
      }
      t.result = classify(t, settings);
    });
    if (lastThrow) renderResult(lastThrow, false);
    renderHistory();
    renderCal();
    renderTricks();
  }

  // --- Kalibrierung -----------------------------------------------------------
  function renderCal() {
    const c = settings.axisCal || {};
    const ax = (k) => c[k] ? ['α', 'β', 'γ'][c[k].ch] : 'Voreinstellung';
    $('calState').textContent =
      `Kalibrierung – Flip-Achse: ${ax('y')} (Kick = ${settings.flipSign > 0 ? '+' : '−'}), ` +
      `Shove-Achse: ${ax('z')} (BS = ${settings.shoveSign > 0 ? '+' : '−'}), Stance: ${settings.stance === 'goofy' ? 'Goofy' : 'Regular'}` +
      (c.y && c.z ? '.' : '. Tipp: Kickflip oder Heelflip und einen Shove-it aus der Trickliste bestätigen.');
  }
  // dominanter Roh-Kanal eines Wurfs = gesuchte Achse
  function dominant(t) {
    const I = rawIntegrals(t.samples);
    let ch = 0;
    for (let i = 1; i < 3; i++) if (Math.abs(I[i]) > Math.abs(I[ch])) ch = i;
    return { ch, sign: Math.sign(I[ch]) || 1, deg: I[ch] };
  }

  // --- Trickliste ---------------------------------------------------------------
  // Soll-Rotation: flip + = Kickflip-Richtung, shove + = BS, imp = Impossible
  const TRICKS = [
    { id: 'ollie', flip: 0, shove: 0 },
    { id: 'bs-shove', flip: 0, shove: 180 },
    { id: 'fs-shove', flip: 0, shove: -180 },
    { id: 'bs-360-shove', flip: 0, shove: 360 },
    { id: 'fs-360-shove', flip: 0, shove: -360 },
    { id: 'kickflip', flip: 360, shove: 0 },
    { id: 'heelflip', flip: -360, shove: 0 },
    { id: 'varial-kickflip', flip: 360, shove: 180 },
    { id: 'hardflip', flip: 360, shove: -180 },
    { id: 'varial-heelflip', flip: -360, shove: -180 },
    { id: 'inward-heelflip', flip: -360, shove: 180 },
    { id: 'tre-flip', flip: 360, shove: 360 },
    { id: 'laser-flip', flip: -360, shove: -360 },
    { id: 'double-kickflip', flip: 720, shove: 0 },
    { id: 'double-heelflip', flip: -720, shove: 0 },
    { id: 'impossible', flip: 0, shove: 0, imp: 360 },
    // Late-Tricks: erst Ollie, Rotation erst in der Luft
    { id: 'late-bs-shove', flip: 0, shove: 180, late: true },
    { id: 'late-fs-shove', flip: 0, shove: -180, late: true },
    { id: 'late-kickflip', flip: 360, shove: 0, late: true },
    { id: 'late-heelflip', flip: -360, shove: 0, late: true },
    // Nollie: Nose vor dem Wurf nach unten kippen
    { id: 'nollie', flip: 0, shove: 0, nollie: true },
    { id: 'nollie-bs-shove', flip: 0, shove: 180, nollie: true },
    { id: 'nollie-fs-shove', flip: 0, shove: -180, nollie: true },
    { id: 'nollie-kickflip', flip: 360, shove: 0, nollie: true },
    { id: 'nollie-heelflip', flip: -360, shove: 0, nollie: true },
    // Fakie: Board fährt rückwärts (z. B. nach einem Shove-it)
    { id: 'fakie-ollie', flip: 0, shove: 0, fakie: true },
    { id: 'fakie-bs-shove', flip: 0, shove: 180, fakie: true },
    { id: 'fakie-fs-shove', flip: 0, shove: -180, fakie: true },
    { id: 'fakie-kickflip', flip: 360, shove: 0, fakie: true },
    { id: 'fakie-heelflip', flip: -360, shove: 0, fakie: true }
  ].map((t) => Object.assign(t, {
    imp: t.imp || 0,
    late: !!t.late, nollie: !!t.nollie, fakie: !!t.fakie
  })).map((t) => {
    const { name, base } = classify(Object.assign({ upsideDown: false }, t), { flipSign: 1, shoveSign: 1 });
    return Object.assign(t, { name, base });
  });
  const trickById = (id) => TRICKS.find((t) => t.id === id);
  const STATS_KEY = 'flipphone.stats.v1';
  let stats = {};
  try { stats = JSON.parse(localStorage.getItem(STATS_KEY) || '{}'); } catch (_) { stats = {}; }
  const statFor = (id) => (stats[id] = stats[id] || { tries: 0, hits: 0, confirmed: 0 });
  const saveStats = () => { try { localStorage.setItem(STATS_KEY, JSON.stringify(stats)); } catch (_) {} };
  let targetId = null;
  try { targetId = localStorage.getItem('flipphone.target') || null; } catch (_) {}
  if (targetId && !trickById(targetId)) targetId = null;

  function rotText(t) {
    const parts = [];
    if (t.flip) parts.push(`Flip ${Math.abs(t.flip)}° ${t.flip > 0 ? 'Kick' : 'Heel'}`);
    if (t.shove) parts.push(`Shove ${Math.abs(t.shove)}° ${t.shove > 0 ? 'BS' : 'FS'}`);
    if (t.imp) parts.push(`Impossible ${Math.abs(t.imp)}°`);
    if (t.late) parts.push('erst Ollie, dann drehen');
    if (t.nollie) parts.push('vorher Nose runter');
    if (t.fakie) parts.push('Board fährt rückwärts');
    return parts.length ? parts.join(' · ') : 'keine Rotation';
  }

  function renderTricks() {
    const ul = $('trickList');
    ul.innerHTML = '';
    TRICKS.forEach((t) => {
      const st = stats[t.id];
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'trick-btn';
      b.setAttribute('aria-pressed', String(t.id === targetId));
      b.innerHTML = '<canvas class="tc" aria-hidden="true"></canvas><span class="tn"></span><span class="tr"></span><span class="ts"></span>';
      b.querySelector('.tn').textContent = t.name;
      b.querySelector('.tr').textContent = rotText(t);
      b.querySelector('.ts').textContent = st ? `${st.confirmed} ✓ · ${st.hits}/${st.tries} erkannt` : '';
      b.addEventListener('click', () => selectTarget(t.id === targetId ? null : t.id));
      li.appendChild(b);
      ul.appendChild(li);
      Viz.strobe(b.querySelector('canvas'), (p) => Viz.trickPose(sollRot(t), p));
    });
  }

  // Soll-Rotation in Sensor-Richtung (Kalibrierung berücksichtigen), damit Soll und Ist gleich drehen
  const sollRot = (t) => ({ flip: t.flip * settings.flipSign, shove: t.shove * settings.shoveSign, imp: t.imp, late: !!t.late, nollie: !!t.nollie });

  // Ist-Pose aus echtem Wurf: p in [0,1] über die Wurfdauer
  function istPoseAt(th) {
    if (!th || th.simulated && !th.samples.length) return null;
    const tr = orientationTrack(th.samples, th.up0);
    const f = tr.frames;
    if (f.length < 2) return null;
    const t0 = f[0].t, t1 = f[f.length - 1].t;
    const pa = (p) => tr.poseAtT(t0 + p * (t1 - t0));
    pa.atTime = tr.poseAtT; // absolute Sensorzeit (ms), für das physikalisch getimte Replay
    return pa;
  }
  function renderLastViz(th) {
    const c = $('vizLast');
    const pa = istPoseAt(th);
    c.hidden = !pa;
    if (pa) Viz.strobe(c, pa, 8);
  }
  let resizeT = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => { renderTricks(); if (lastThrow) renderLastViz(lastThrow); }, 200);
  });

  function selectTarget(id) {
    targetId = id;
    try { id ? localStorage.setItem('flipphone.target', id) : localStorage.removeItem('flipphone.target'); } catch (_) {}
    renderTricks();
    renderTarget();
    if (id) $('target').focus();
  }

  function axisLine(label, want, got, posWord, negWord, tol) {
    const ok = Math.abs(got - want) <= tol;
    const w = want ? `${Math.abs(want)}° ${want > 0 ? posWord : negWord}` : '0°';
    const g = got === null ? '–' : `${Math.abs(Math.round(got))}° ${Math.round(got) === 0 ? '' : got > 0 ? posWord : negWord}`.trim();
    return { html: `<tr><th scope="row">${label}</th><td>${w}</td><td>${g}</td><td>${got === null ? '' : ok ? '✓' : '✗'}</td></tr>`, ok };
  }

  function renderTarget() {
    const box = $('target');
    const t = targetId && trickById(targetId);
    box.hidden = !t;
    if (!t) { Viz.stop($('vizSoll')); Viz.stop($('vizIst')); return; }
    Viz.animate($('vizSoll'), (p) => Viz.trickPose(sollRot(t), p));
    $('tgName').textContent = t.name;
    $('tgRot').textContent = rotText(t);
    // Letzter Wurf gegen diese Auswahl (nur wenn er bei dieser Auswahl geworfen wurde)
    const th = lastThrow && lastThrow.target === t.id ? lastThrow : null;
    const ist = th && istPoseAt(th);
    $('vizIstWrap').dataset.empty = ist ? '' : '1';
    if (ist) Viz.animate($('vizIst'), ist); else Viz.stop($('vizIst'));
    const fs = settings.flipSign, ss = settings.shoveSign, tol = settings.tolDeg;
    const rows = [
      axisLine('Flip', t.flip, th ? th.flip * fs : null, 'Kick', 'Heel', tol),
      axisLine('Shove', t.shove, th ? th.shove * ss : null, 'BS', 'FS', tol)
    ];
    if (t.imp || (th && Math.abs(th.imp) > 90)) rows.push(axisLine('Impossible', t.imp, th ? Math.abs(th.imp) : null, '', '', tol));
    $('tgTable').innerHTML = '<tr><th></th><th scope="col">Soll</th><th scope="col">Ist</th><th></th></tr>' + rows.map((r) => r.html).join('');
    const st = $('tgStatus');
    const conf = $('tgConfirm');
    if (!th) {
      st.textContent = 'Jetzt werfen. Danach siehst du hier Soll und Ist.';
      st.dataset.ok = '';
      conf.disabled = true;
    } else {
      const hit = th.result.name === t.name;
      st.textContent = th.label ? `Bestätigt als ${th.label}.` : hit ? `Erkannt: ${th.result.name}` : `Erkannt als ${th.result.name}`;
      st.dataset.ok = hit ? '1' : '0';
      conf.disabled = !!th.label;
    }
  }

  // Bestätigen: Wurf labeln, Statistik, und daraus kalibrieren wo sinnvoll
  function confirmTarget() {
    const t = trickById(targetId);
    const th = lastThrow;
    if (!t || !th || th.target !== t.id || th.label) return;
    const notes = [];
    if (!th.simulated) {
      const MIN = 90; // Mindest-Rotation, sonst nicht kalibrieren
      if (t.flip && !t.shove && Math.abs(th.flipInt ?? th.flip) >= MIN) {
        const d = dominant(th);
        settings.axisCal = Object.assign({}, settings.axisCal, { y: { ch: d.ch } });
        reclassify(); // neues Mapping anwenden, dann Richtung am Wurf festmachen
        settings.flipSign = (Math.sign(th.flip) || 1) * Math.sign(t.flip);
        notes.push('Flip-Achse und Richtung kalibriert');
      } else if (t.shove && !t.flip && Math.abs(th.shove) >= MIN) {
        const d = dominant(th);
        settings.axisCal = Object.assign({}, settings.axisCal, { z: { ch: d.ch } });
        reclassify(); // neues Mapping anwenden, dann Richtung am Wurf festmachen
        settings.shoveSign = (Math.sign(th.shove) || 1) * Math.sign(t.shove);
        notes.push('Shove-Achse und Richtung kalibriert');
      } else if (t.flip && t.shove && Math.abs(th.flip) >= MIN && Math.abs(th.shove) >= MIN) {
        // Nur Richtungen setzen, die noch nicht über einen Einzel-Trick kalibriert sind.
        // Sonst würde z. B. ein Tre Flip aus der Hand, der anders dreht als der Kickflip, den Kickflip umdrehen.
        const cal = settings.axisCal || {};
        if (!cal.y) { settings.flipSign = (Math.sign(th.flip) || 1) * Math.sign(t.flip); notes.push('Flip-Richtung kalibriert'); }
        else if (Math.sign(th.flip * settings.flipSign) !== Math.sign(t.flip)) notes.push('Flip dreht anders als dein bestätigter Kick-/Heelflip, Kalibrierung bleibt');
        if (!cal.z) { settings.shoveSign = (Math.sign(th.shove) || 1) * Math.sign(t.shove); notes.push('Shove-Richtung kalibriert'); }
        else if (Math.sign(th.shove * settings.shoveSign) !== Math.sign(t.shove)) notes.push('Shove dreht anders als dein bestätigter Shove-it, Kalibrierung bleibt');
      } else if (t.flip || t.shove) {
        notes.push('zu wenig Rotation, nicht kalibriert');
      }
    }
    th.label = t.name;
    th.labelId = t.id;
    th.stance = settings.stance;
    addConfirmed(th);
    statFor(t.id).confirmed++;
    saveStats();
    engine.setOptions(settings); persist(); reclassify();
    $('tgNote').textContent = notes.join(' · ');
  }
  // Stance: Goofy spiegelt Kick/Heel und BS/FS. flipSign/shoveSign sind immer die Werte für die aktuelle Stance,
  // ein Wechsel dreht also beide um. Kalibrierung gilt damit für die Stance, in der geworfen wurde.
  function renderStance() {
    document.querySelectorAll('input[name="stance"]').forEach((r) => { r.checked = r.value === settings.stance; });
  }
  function setStance(stance) {
    if (stance === settings.stance) return;
    settings.stance = stance;
    settings.flipSign *= -1;
    settings.shoveSign *= -1;
    engine.setOptions(settings); persist(); reclassify();
    renderStance();
    emit('stance', stance);
  }
  document.querySelectorAll('input[name="stance"]').forEach((r) => r.addEventListener('change', () => { if (r.checked) setStance(r.value); }));
  renderStance();
  $('tgConfirm').addEventListener('click', confirmTarget);
  $('tgClear').addEventListener('click', () => selectTarget(null));
  $('resetStats').addEventListener('click', () => { stats = {}; saveStats(); renderTricks(); });
  renderTricks();
  renderTarget();

  $('resetCal').addEventListener('click', () => {
    settings.flipSign = settings.shoveSign = settings.stance === 'goofy' ? -1 : 1; // Grundwerte der aktuellen Stance
    settings.axisCal = {};
    engine.setOptions(settings); persist(); reclassify();
  });
  $('resetAll').addEventListener('click', () => {
    Object.assign(settings, DEFAULTS, { speak: true, axisMap: 'auto', axisCal: {}, calVersion: 2, stance: 'regular' });
    renderStance();
    engine.setOptions(settings); persist(); fillSettings(); reclassify();
    emit('stance', settings.stance);
  });

  // --- Einstellungen-Formular ------------------------------------------------------
  const form = $('settings');
  function fillSettings() {
    for (const el of form.elements) {
      if (!el.name) continue;
      if (el.type === 'checkbox') el.checked = !!settings[el.name];
      else el.value = settings[el.name];
    }
  }
  form.addEventListener('change', (e) => {
    const el = e.target;
    if (!el.name) return;
    settings[el.name] = el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' ? el.value : parseFloat(el.value);
    engine.setOptions(settings); persist();
    if (el.name === 'axisMap') reclassify();
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  fillSettings();
  renderCal();

  // --- Download (Rohdaten für späteres ML-Training) ------------------------------
  function download(name, data) {
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
  // --- Bestätigte Würfe: dauerhaft speichern (überleben Reload) und schlank exportieren ----
  const CONF_KEY = 'flipphone.confirmed.v1';
  let confirmed = [];
  try { confirmed = JSON.parse(localStorage.getItem(CONF_KEY) || '[]'); } catch (_) { confirmed = []; }
  const slim = (th) => ({
    at: th.at, version: th.version, label: th.label, labelId: th.labelId, stance: th.stance,
    detected: th.result && th.result.name, flip: th.flip, shove: th.shove, imp: th.imp,
    flipInt: th.flipInt, shoveInt: th.shoveInt, upsideDown: th.upsideDown, up0: th.up0,
    airMs: th.airMs, peakGyro: th.peakGyro, trigger: th.trigger, simulated: th.simulated,
    nollie: th.nollie, fakie: th.fakie, turned: th.turned, // turned: up0 ist umgerechnet, die Roh-Samples nicht
    // Rohdaten pro Sample: Zeit, Beschleunigung, Roh-Gyro (vor Mapping)
    samples: th.samples.map((x) => ({ t: x.t, ax: x.ax, ay: x.ay, az: x.az, ra: x.ra, rb: x.rb, rg: x.rg }))
  });
  function saveConfirmed() {
    try { localStorage.setItem(CONF_KEY, JSON.stringify(confirmed)); }
    catch (_) { $('confInfo').textContent = 'Speicher voll: bitte exportieren und löschen.'; }
  }
  function renderConfirmed() {
    const n = confirmed.length;
    $('dlConfirmed').disabled = !n;
    $('clearConfirmed').disabled = !n;
    $('confInfo').textContent = n ? `${n} bestätigte Würfe gespeichert.` : 'Noch keine bestätigten Würfe.';
  }
  function addConfirmed(th) {
    if (th.simulated) return; // nur echte Würfe als Trainingsdaten
    confirmed.push(slim(th));
    saveConfirmed();
    renderConfirmed();
    if (gh.auto && gh.token) { clearTimeout(ghAutoT); ghAutoT = setTimeout(() => ghUploadConfirmed(true), 1500); }
  }
  function confirmedPayload(throws) {
    const calibration = {
      appVersion: VERSION, stance: settings.stance, flipSign: settings.flipSign, shoveSign: settings.shoveSign,
      axisMap: settings.axisMap, axisCal: settings.axisCal, isWebKitMotion
    };
    const thresholds = {};
    Object.keys(DEFAULTS).forEach((k) => { if (k !== 'flipSign' && k !== 'shoveSign') thresholds[k] = settings[k]; });
    return { exportedAt: new Date().toISOString(), calibration, thresholds, throws };
  }
  $('dlConfirmed').addEventListener('click', () => {
    if (!confirmed.length) return;
    download(`bestaetigt-${stamp()}.json`, confirmedPayload(confirmed));
  });
  $('clearConfirmed').addEventListener('click', () => {
    if ($('clearConfirmed').dataset.armed !== '1') {
      $('clearConfirmed').dataset.armed = '1';
      $('clearConfirmed').textContent = 'Wirklich löschen?';
      setTimeout(() => { $('clearConfirmed').dataset.armed = ''; $('clearConfirmed').textContent = 'Bestätigte löschen'; }, 4000);
      return;
    }
    confirmed = []; saveConfirmed(); renderConfirmed();
    $('clearConfirmed').dataset.armed = ''; $('clearConfirmed').textContent = 'Bestätigte löschen';
  });
  renderConfirmed();

  // --- GitHub-Logs: bestätigte Würfe per API in einen eigenen Branch --------------------------
  // Token liegt in einem eigenen localStorage-Schlüssel, damit er nie in settings / Exporten landet.
  const GH_KEY = 'flipphone.github.v1';
  const gh = Object.assign({ token: '', repo: 'LuckyISlevin/Skateapp', branch: 'logs', auto: true },
    (() => { try { return JSON.parse(localStorage.getItem(GH_KEY) || '{}'); } catch (_) { return {}; } })());
  const ghSave = () => { try { localStorage.setItem(GH_KEY, JSON.stringify(gh)); } catch (_) { /* voll */ } };
  let ghAutoT = 0, ghBusy = false;
  const ghForm = $('ghForm');
  function ghFill() {
    ghForm.elements.token.value = gh.token;
    ghForm.elements.repo.value = gh.repo;
    ghForm.elements.branch.value = gh.branch;
    ghForm.elements.auto.checked = !!gh.auto;
    const pending = confirmed.filter((t) => !t.uploadedAt).length;
    $('ghUpload').textContent = pending ? `Bestätigte hochladen (${pending})` : 'Bestätigte hochladen';
  }
  ghForm.addEventListener('change', (e) => {
    const el = e.target;
    if (!el.name) return;
    gh[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim();
    ghSave();
  });
  ghForm.addEventListener('submit', (e) => e.preventDefault());
  const ghStatus = (msg) => { $('ghStatus').textContent = msg; };

  async function ghApi(path, opts = {}) {
    const res = await fetch(`https://api.github.com/repos/${gh.repo}${path}`, Object.assign({}, opts, {
      headers: { Authorization: `Bearer ${gh.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' }
    }));
    let body = null;
    try { body = await res.json(); } catch (_) { /* leer */ }
    if (!res.ok) {
      const why = res.status === 401 ? 'Token ungültig oder abgelaufen'
        : res.status === 403 || res.status === 404 ? 'kein Zugriff (Repo-Name prüfen, Token braucht „Contents: Read and write“ für dieses Repo)'
        : res.status === 422 ? 'GitHub hat die Anfrage abgelehnt' : `HTTP ${res.status}`;
      const err = new Error(why); err.status = res.status; err.body = body; throw err;
    }
    return body;
  }
  async function ghEnsureBranch() {
    try { await ghApi(`/git/ref/heads/${encodeURIComponent(gh.branch)}`); return; } catch (err) { if (err.status !== 404) throw err; }
    const repo = await ghApi('');
    const base = await ghApi(`/git/ref/heads/${encodeURIComponent(repo.default_branch)}`);
    await ghApi('/git/refs', { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${gh.branch}`, sha: base.object.sha }) });
  }
  function b64(str) { // UTF-8 -> Base64, in Stücken (große JSONs)
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  async function ghPut(name, data, message) {
    const day = new Date().toISOString().slice(0, 10);
    const path = `logs/${day}/${name}`;
    await ghApi(`/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message, branch: gh.branch, content: b64(JSON.stringify(data, null, 1)) }) });
    return path;
  }
  async function ghRun(label, job) {
    if (ghBusy) return;
    if (!gh.token) { ghStatus('Erst einen Token eintragen.'); return; }
    if (!/^[\w.-]+\/[\w.-]+$/.test(gh.repo)) { ghStatus('Repo bitte als Besitzer/Name angeben.'); return; }
    ghBusy = true;
    ghStatus(`${label} …`);
    try { await ghEnsureBranch(); ghStatus(await job()); }
    catch (err) { ghStatus(`${label} fehlgeschlagen: ${err.message === 'Failed to fetch' ? 'keine Verbindung, später nochmal' : err.message}.`); }
    finally { ghBusy = false; ghFill(); }
  }
  function ghUploadConfirmed(auto) {
    const pending = confirmed.filter((t) => !t.uploadedAt);
    if (!pending.length) { if (!auto) ghStatus('Alle bestätigten Würfe sind schon hochgeladen.'); return; }
    return ghRun('Hochladen', async () => {
      const path = await ghPut(`bestaetigt-${stamp()}.json`, confirmedPayload(pending), `Logs: ${pending.length} bestätigte Würfe (${settings.stance})`);
      const at = new Date().toISOString();
      pending.forEach((t) => { t.uploadedAt = at; });
      saveConfirmed();
      return `${pending.length} Würfe hochgeladen (Branch ${gh.branch}, ${path})`;
    });
  }
  $('ghUpload').addEventListener('click', () => ghUploadConfirmed(false));
  $('ghSession').addEventListener('click', () => {
    const real = history.filter((t) => !t.simulated);
    if (!real.length) { ghStatus('Noch keine echten Würfe in dieser Sitzung.'); return; }
    ghRun('Hochladen', async () => {
      const path = await ghPut(`session-${stamp()}.json`, { settings, throws: real }, `Logs: Sitzung mit ${real.length} Würfen`);
      return `Sitzung hochgeladen (Branch ${gh.branch}, ${path})`;
    });
  });
  $('ghForget').addEventListener('click', () => { gh.token = ''; ghSave(); ghFill(); ghStatus('Token gelöscht.'); });
  ghFill();
  // Liegen gebliebene Würfe (z. B. offline bestätigt) beim Start nachreichen
  if (gh.auto && gh.token && confirmed.some((t) => !t.uploadedAt)) setTimeout(() => ghUploadConfirmed(true), 3000);

  $('dlLast').addEventListener('click', () => lastThrow && download(`wurf-${stamp()}.json`, lastThrow));
  $('dlAll').addEventListener('click', () => history.length && download(`session-${stamp()}.json`, { settings, throws: history }));

  // --- Simulator --------------------------------------------------------------
  let simActive = false;
  $('simBtn').addEventListener('click', () => {
    const [flipDeg, shoveDeg, impDeg, late, nollie] = $('simTrick').value.split(',').map(Number);
    simulate(flipDeg, shoveDeg, impDeg, !!late, !!nollie);
  });
  function simulate(flipDeg, shoveDeg, impDeg, late, nollie) {
    if (simActive) return false;
    unlockAudio();
    const samples = window.TrickSim.simulateThrow({ flipDeg, shoveDeg, impDeg, airMs: Math.abs(flipDeg) > 400 ? 600 : 420, lateMs: late ? 260 : 0, pitchDeg: nollie ? -35 : 0, t0: 0 });
    // in Echtzeit abspielen, damit Graph und Status mitlaufen
    const base = performance.now() - samples[0].t;
    let i = 0;
    simActive = true;
    $('simBtn').disabled = true;
    engine.reset();
    (function step() {
      const now = performance.now();
      while (i < samples.length && samples[i].t + base <= now) {
        const s = Object.assign({}, samples[i], { t: samples[i].t + base });
        feed(s); i++;
      }
      if (i < samples.length) requestAnimationFrame(step);
      else { simActive = false; $('simBtn').disabled = false; if (!running) setStatus('off'); }
    })();
    return true;
  }

  // --- Chart ------------------------------------------------------------------
  const canvas = $('chart');
  const ctx = canvas.getContext('2d');
  const chartBuf = [];
  const marks = [];
  const WINDOW = 3000;
  function chartPush(s) {
    chartBuf.push(s);
    while (chartBuf.length && s.t - chartBuf[0].t > WINDOW) chartBuf.shift();
  }
  function chartMark(t, kind) { marks.push({ t, kind }); if (marks.length > 20) marks.shift(); }

  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resizeCanvas);
  resizeCanvas();

  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    ctx.clearRect(0, 0, w, h);
    if (chartBuf.length > 1) {
      const tEnd = chartBuf[chartBuf.length - 1].t;
      const x = (t) => w - ((tEnd - t) / WINDOW) * w;
      const mid = h / 2;
      // Raster: 0-Linie, 9.81 m/s²
      ctx.strokeStyle = '#2c333d'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.stroke();
      const yA = (v) => mid - (v / 40) * mid;      // ±40 m/s²
      const yG = (v) => mid - (v / 2000) * mid;    // ±2000 °/s
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(0, yA(9.81)); ctx.lineTo(w, yA(9.81)); ctx.stroke();
      ctx.setLineDash([]);
      // Marker
      marks.forEach((m) => {
        if (m.t < tEnd - WINDOW) return;
        ctx.strokeStyle = m.kind === 'start' ? '#fcc419' : '#51cf66';
        ctx.beginPath(); ctx.moveTo(x(m.t), 0); ctx.lineTo(x(m.t), h); ctx.stroke();
      });
      const line = (color, fy, fx) => {
        ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.beginPath();
        chartBuf.forEach((s, i) => { const px = x(s.t), py = fy(fx(s)); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
        ctx.stroke();
      };
      line('#ff6b6b', yG, (s) => s.beta);
      line('#4dabf7', yG, (s) => s.gamma);
      line('#ffd43b', yG, (s) => s.alpha);
      line('#f5f5f5', yA, (s) => Math.hypot(s.ax, s.ay, s.az));

      const s = chartBuf[chartBuf.length - 1];
      $('lA').textContent = Math.hypot(s.ax, s.ay, s.az).toFixed(1);
      $('lAl').textContent = Math.round(s.alpha);
      $('lBe').textContent = Math.round(s.beta);
      $('lGa').textContent = Math.round(s.gamma);
      $('lHz').textContent = hzWindow.length + ' Hz';
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);

  // --- Audio / Sprache / Wake Lock --------------------------------------------
  let audioCtx = null;
  function unlockAudio() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      // iOS: Sprachausgabe einmal aus Nutzer-Geste anstoßen
      if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance(''));
    } catch (_) { /* egal */ }
  }
  function tone(freq = 880, dur = 0.08, delay = 0, type = 'sine', vol = 0.08) {
    if (!audioCtx) return;
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    const t0 = audioCtx.currentTime + delay;
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }
  const beep = () => tone();
  function say(text) {
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/\(.*?\)/g, ''));
    u.lang = 'en-US'; // Trick-Namen sind Englisch
    u.rate = 1.05;
    speechSynthesis.speak(u);
  }
  let wakeLock = null;
  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    } catch (_) { /* nicht verfügbar */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && running && !wakeLock) requestWakeLock();
    if (document.visibilityState === 'hidden') wakeLock = null;
  });

  // Wer aufs Display tippt, hält das Handy wieder richtig herum
  document.addEventListener('pointerdown', () => engine.resetHeading(), { passive: true });

  document.querySelectorAll('[data-version]').forEach((el) => { el.textContent = VERSION; });

  window.FlipApp = {
    VERSION, settings, TRICKS, trickById, sollRot, istPoseAt,
    start, simulate, tone, say, unlockAudio, setStance,
    livePose: () => engine.livePose(),
    nollieReady: () => engine.nollieReady(),
    setFakieSource: (fn) => { fakieSource = fn; },
    audio: () => audioCtx,
    on: (fn) => listeners.push(fn),
    setDevAnnounce: (b) => { devAnnounce = !!b; },
    hasSensorData: () => sampleCount > 0,
    isRunning: () => running,
    isSimulating: () => simActive
  };
})();
