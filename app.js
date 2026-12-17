(function () {
  'use strict';
  const { TrickEngine, classify, DEFAULTS } = window.TrickEngineLib;
  const $ = (id) => document.getElementById(id);
  const STORE = 'flipphone.settings.v2'; // v2: Achsen-Mapping, alte Kalibrierung verwerfen

  // --- Settings ---------------------------------------------------------------
  const saved = JSON.parse(localStorage.getItem(STORE) || '{}');
  const settings = Object.assign({}, DEFAULTS, { speak: true, axisMap: 'auto' }, saved);

  // WebKit (iOS) liefert rotationRate abweichend von der Spezifikation:
  //   alpha = um x, beta = um y, gamma = um z  (Spec: alpha = z, beta = x, gamma = y)
  // Intern rechnen wir immer in Spec-Belegung: beta = x, gamma = y, alpha = z.
  const isWebKitMotion = typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function';
  const useWebKitAxes = () => settings.axisMap === 'webkit' || (settings.axisMap === 'auto' && isWebKitMotion);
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
  }

  // --- Sensoren -------------------------------------------------------------------
  $('startBtn').addEventListener('click', start);

  async function start() {
    const hint = $('startHint');
    hint.hidden = true;
    if (!window.isSecureContext) {
      hint.textContent = 'Kein HTTPS: iOS liefert Sensordaten nur über eine sichere Verbindung.';
      hint.hidden = false;
      return;
    }
    if (typeof DeviceMotionEvent === 'undefined') {
      hint.textContent = 'Dieser Browser unterstützt DeviceMotion nicht. Simulator unten nutzen.';
      hint.hidden = false;
      return;
    }
    try {
      if (typeof DeviceMotionEvent.requestPermission === 'function') {
        const res = await DeviceMotionEvent.requestPermission();
        if (res !== 'granted') {
          hint.textContent = 'Bewegungssensoren abgelehnt. In Safari: Seite neu laden und erneut erlauben.';
          hint.hidden = false;
          return;
        }
      }
    } catch (err) {
      hint.textContent = 'Berechtigung fehlgeschlagen: ' + err.message;
      hint.hidden = false;
      return;
    }
    unlockAudio();
    requestWakeLock();
    if (!running) window.addEventListener('devicemotion', onMotion);
    running = true;
    $('startBtn').textContent = 'Sensoren laufen';
    $('startBtn').disabled = true;
    setStatus('ready');

    setTimeout(() => {
      if (sampleCount === 0) {
        hint.textContent = 'Keine Sensordaten empfangen. Am Desktop gibt es meist keine, dann den Simulator nutzen.';
        hint.hidden = false;
      }
    }, 1500);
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
    const s = useWebKitAxes()
      ? { t, ax: a.x, ay: a.y, az: a.z, beta: r.alpha, gamma: r.beta, alpha: r.gamma }
      : { t, ax: a.x, ay: a.y, az: a.z, alpha: r.alpha, beta: r.beta, gamma: r.gamma };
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
    if (ev.type === 'takeoff') { chartMark(ev.t, 'start'); return; }
    if (ev.type === 'discard') return;
    if (ev.type !== 'land') return;
    chartMark(ev.samples.length ? ev.samples[ev.samples.length - 1].t : ev.airMs, 'end');
    lastThrow = {
      at: new Date().toISOString(),
      flip: ev.flip, shove: ev.shove, imp: ev.imp, upsideDown: ev.upsideDown,
      airMs: ev.airMs, trigger: ev.trigger, reason: ev.reason, peakGyro: ev.peakGyro,
      result: ev.result, label: null, simulated: simActive,
      samples: ev.samples
    };
    history.unshift(lastThrow);
    renderResult(lastThrow);
    renderHistory();
  }

  function deg(v) { return (v >= 0 ? '+' : '') + Math.round(v) + '°'; }

  function renderResult(t) {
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
    $('calFlip').disabled = Math.abs(t.flip) < 90;
    $('calShove').disabled = Math.abs(t.shove) < 90;
    $('dlLast').disabled = false;
    $('dlAll').disabled = false;
    if (settings.speak) say(r.name);
    beep();
  }

  function renderHistory() {
    const ol = $('history');
    ol.innerHTML = '';
    history.slice(0, 15).forEach((t) => {
      const li = document.createElement('li');
      li.innerHTML = `<strong></strong> <small></small>`;
      li.querySelector('strong').textContent = t.result.name + (t.simulated ? ' (Sim)' : '');
      li.querySelector('small').textContent = `Flip ${deg(t.flip)}, Shove ${deg(t.shove)}, ${Math.round(t.airMs)} ms`;
      ol.appendChild(li);
    });
  }

  // Ergebnis neu klassifizieren (nach Kalibrierung)
  function reclassify() {
    history.forEach((t) => { t.result = classify(t, settings); });
    if (lastThrow) renderResult(lastThrow);
    renderHistory();
    renderCal();
  }

  // --- Kalibrierung -----------------------------------------------------------
  function renderCal() {
    $('calState').textContent =
      `Kalibrierung: Kickflip = ${settings.flipSign > 0 ? '+' : '−'}Flip, BS = ${settings.shoveSign > 0 ? '+' : '−'}Shove. ` +
      'Einmal einen Kickflip und einen BS Shove-it werfen und hier bestätigen.';
  }
  $('calFlip').addEventListener('click', () => {
    if (!lastThrow) return;
    settings.flipSign = Math.sign(lastThrow.flip) || 1;
    lastThrow.label = 'Kickflip';
    engine.setOptions(settings); persist(); reclassify();
  });
  $('calShove').addEventListener('click', () => {
    if (!lastThrow) return;
    settings.shoveSign = Math.sign(lastThrow.shove) || 1;
    lastThrow.label = 'BS Shove-it';
    engine.setOptions(settings); persist(); reclassify();
  });
  $('resetCal').addEventListener('click', () => {
    settings.flipSign = 1; settings.shoveSign = 1;
    engine.setOptions(settings); persist(); reclassify();
  });
  $('resetAll').addEventListener('click', () => {
    Object.assign(settings, DEFAULTS, { speak: true, axisMap: 'auto' });
    engine.setOptions(settings); persist(); fillSettings(); reclassify();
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
  $('dlLast').addEventListener('click', () => lastThrow && download(`wurf-${stamp()}.json`, lastThrow));
  $('dlAll').addEventListener('click', () => history.length && download(`session-${stamp()}.json`, { settings, throws: history }));

  // --- Simulator --------------------------------------------------------------
  let simActive = false;
  $('simBtn').addEventListener('click', () => {
    unlockAudio();
    const [flipDeg, shoveDeg, impDeg] = $('simTrick').value.split(',').map(Number);
    const samples = window.TrickSim.simulateThrow({ flipDeg, shoveDeg, impDeg, airMs: Math.abs(flipDeg) > 400 ? 600 : 420, t0: 0 });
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
  });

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
  function beep() {
    if (!audioCtx) return;
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = 880; g.gain.value = 0.08;
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + 0.08);
  }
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
})();
