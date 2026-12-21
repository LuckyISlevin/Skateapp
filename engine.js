/*
 * Trick-Engine: erkennt Wurf (Absprung), integriert die Rotation und klassifiziert den Trick.
 * Läuft im Browser (window.TrickEngine) und in Node (module.exports) – ohne Abhängigkeiten.
 *
 * Achsen (W3C DeviceMotion, Gerätekoordinaten):
 *   x = kurze Achse (nach rechts), y = lange Achse (Richtung Oberkante), z = aus dem Display raus
 *   rotationRate.beta = um x, rotationRate.gamma = um y, rotationRate.alpha = um z  (°/s)
 *
 * Board-Mapping: Handy liegt flach, Display oben, Oberkante = Nose.
 *   Flip (Kickflip/Heelflip) = Rotation um die Board-Längsachse   -> Körper-y
 *   Shove-it                 = Rotation um die Welt-Hochachse      -> ω · up
 *   Impossible               = Rotation um die Board-Querachse     -> Körper-x
 */
(function (root) {
  'use strict';

  const G = 9.81;
  const DEG = Math.PI / 180;

  const DEFAULTS = {
    freefallThresh: 3.5,   // m/s²  |a| darunter = Freifall
    freefallMinMs: 50,     // so lange Freifall, bis Absprung zählt
    throwGyro: 400,        // °/s   alternativ: so schnelle Rotation = Wurf (Zentripetal-Anteil kann Freifall maskieren)
    throwGyroMinMs: 50,
    spinStartGyro: 150,    // °/s   ab hier wird rückwärts im Puffer der Rotationsbeginn gesucht
    preBufferMs: 400,
    calmGyro: 120,         // °/s   darunter = Rotation gestoppt (gefangen)
    calmMs: 100,           // so lange ruhig, bis Landung zählt
    minAirMs: 120,
    maxAirMs: 2500,
    cooldownMs: 700,
    tolDeg: 70,            // Toleranz beim Runden auf 180°-Schritte
    impDeadDeg: 135,       // |Impossible| darunter = keine Impossible-Rotation (Wackeln)
    lateMinMs: 150,        // Late-Trick: so lange nach dem Absprung (Freifall) noch keine Rotation = erst Ollie, dann Trick
    nollieDeg: 20,         // Nollie: Nose vor dem Wurf mindestens so weit unter der Waagrechten (echte Ollie-Würfe: −2 bis +21°)
    turnedMaxMs: 20000,    // so lange nach der letzten Landung gilt die mitgezählte Handy-Drehung noch
    flipSign: 1,           // +1: positive Längsrotation = Kickflip (per Kalibrierung setzen)
    shoveSign: 1           // +1: positive Hochachsen-Rotation = BS (per Kalibrierung setzen)
  };

  // --- kleine Vektor-Helfer -------------------------------------------------
  const norm = (v) => Math.hypot(v[0], v[1], v[2]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const normalize = (v) => { const n = norm(v) || 1; return [v[0] / n, v[1] / n, v[2] / n]; };

  // Rodrigues: v um Achse k (Einheitsvektor) um Winkel th (rad) drehen
  function rotate(v, k, th) {
    const c = Math.cos(th), s = Math.sin(th);
    const kxv = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
    const kdv = dot(k, v);
    return [
      v[0] * c + kxv[0] * s + k[0] * kdv * (1 - c),
      v[1] * c + kxv[1] * s + k[1] * kdv * (1 - c),
      v[2] * c + kxv[2] * s + k[2] * kdv * (1 - c)
    ];
  }

  // --- Klassifikation -------------------------------------------------------
  function quantize(deg, tol) {
    const n = Math.round(deg / 180);
    return { n, clean: Math.abs(deg - n * 180) <= tol };
  }

  function classify(r, opts) {
    const o = Object.assign({}, DEFAULTS, opts);
    const fq = quantize(r.flip * o.flipSign, o.tolDeg);
    const sq = quantize(r.shove * o.shoveSign, o.tolDeg);
    // Impossible-Achse wackelt bei echten Würfen stark mit (bis ~80° gemessen), daher Totzone statt 180°-Raster um 0
    const iq = Math.abs(r.imp) < o.impDeadDeg ? { n: 0, clean: true } : quantize(r.imp, o.tolDeg);
    const f = fq.n, s = sq.n, i = iq.n;
    const notes = [];
    if (!fq.clean || !sq.clean || !iq.clean) notes.push('Rotation nicht sauber auf 180°-Schritten');
    if (r.upsideDown) notes.push('Grip unten gelandet');
    if (r.late) notes.push(`Rotation erst ${Math.round(r.lateMs)} ms nach dem Absprung`);

    const shoveDir = s > 0 ? 'BS' : 'FS';
    const absS = Math.abs(s), absF = Math.abs(f), absI = Math.abs(i);
    const isKick = f > 0;
    const flipBase = isKick ? 'Kickflip' : 'Heelflip';
    const shoveName = (n) => (n === 1 ? 'Shove-it' : n === 2 ? '360 Shove-it' : (n * 180) + ' Shove-it');

    let name;
    if (absI >= 2 && absF === 0) {
      name = absI === 2 ? 'Impossible' : (absI === 4 ? 'Double Impossible' : `Impossible (${absI * 180}°)`);
      if (absS) name += ` + ${shoveDir} ${shoveName(absS)}`;
    } else if (absF === 0 && absS === 0) {
      name = absI === 1 ? 'Halbe Impossible-Rotation' : 'Ollie';
    } else if (absF === 0) {
      name = `${shoveDir} ${shoveName(absS)}`;
    } else if (absF % 2 === 1) {
      name = `Halber ${flipBase} (${absF * 180}°)`;
      if (absS) name += ` + ${shoveDir} ${shoveName(absS)}`;
    } else {
      const prefix = absF === 2 ? '' : absF === 4 ? 'Double ' : absF === 6 ? 'Triple ' : `${absF * 180}° `;
      if (absS === 0) name = prefix + flipBase;
      else if (absF === 2 && absS === 1) {
        if (isKick) name = s > 0 ? 'Varial Kickflip' : 'Hardflip';
        else name = s < 0 ? 'Varial Heelflip' : 'Inward Heelflip';
      } else if (absF === 2 && absS === 2 && isKick && s > 0) name = '360 Flip (Tre Flip)';
      else if (absF === 2 && absS === 2 && !isKick && s < 0) name = 'Laser Flip';
      else name = `${prefix}${flipBase} + ${shoveDir} ${shoveName(absS)}`;
    }

    // Late: erst Ollie (Absprung ohne Drehung), dann der Trick. Nur für ganze Tricks mit Rotation.
    const half = name.startsWith('Halb');
    const late = !!r.late && (f !== 0 || s !== 0 || i !== 0) && !half;
    if (late) name = 'Late ' + name;

    // Pop und Fahrtrichtung: Nose-Pop = Nollie, rückwärts = Fakie, rückwärts mit Nose-Pop = Switch
    const base = name;
    const nollie = !!r.nollie, fakie = !!r.fakie;
    if (!half) {
      if (nollie && !fakie) name = name === 'Ollie' ? 'Nollie' : 'Nollie ' + name;
      else if (fakie) name = (nollie ? 'Switch ' : 'Fakie ') + name;
    }

    return { name, base, nollie, fakie, flipN: f, shoveN: s, impN: i, late, clean: fq.clean && sq.clean && iq.clean, notes };
  }

  // Wann beginnt die Rotation, gemessen ab dem Absprung? Rotationsbeginn = erste 2 Samples in Folge
  // mit |ω| >= spinStartGyro. Late nur bei Freifall-Absprung: dann war das Handy schon ohne Drehung
  // in der Luft (Ollie), bevor der Trick kam. Bei normalen Würfen startet die Drehung schon in der Hand.
  function lateInfo(samples, takeoffT, trigger, opts) {
    const o = Object.assign({}, DEFAULTS, opts);
    const g = (x) => x.gMag ?? Math.hypot(x.alpha || 0, x.beta || 0, x.gamma || 0);
    let onsetT = null;
    for (let k = 0; k + 1 < samples.length; k++) {
      if (g(samples[k]) >= o.spinStartGyro && g(samples[k + 1]) >= o.spinStartGyro) { onsetT = samples[k].t; break; }
    }
    const lateMs = onsetT === null ? 0 : Math.max(0, onsetT - takeoffT);
    return { lateMs, late: trigger === 'freefall' && onsetT !== null && lateMs >= o.lateMinMs };
  }

  // Halbe Drehung um die Hochachse: rechnet Sensorwerte eines umgedreht gehaltenen Handys
  // (Oberkante zeigt zum Körper, z. B. nach einem Shove-it) in die normale Haltung um.
  const turnVec = (v) => [-v[0], -v[1], v[2]];
  const turnRates = (s) => Object.assign(s, { beta: -s.beta, gamma: -s.gamma });
  const wrap180 = (d) => ((d % 360) + 540) % 360 - 180;
  // Neigung der Nose in Grad gegen die Waagrechte, negativ = Nose unten. up mit z >= 0.
  function pitchOf(up) {
    const u = normalize(up);
    return Math.asin(Math.max(-1, Math.min(1, u[2] < 0 ? -u[1] : u[1]))) / DEG;
  }

  // --- Integration (auch offline nutzbar, z. B. nach Achsen-Kalibrierung) -------
  // Zwei Wege parallel:
  //  1) Raten-Integrale (flipInt/shoveInt/imp): einfach, aber nur exakt, wenn die Bewegung
  //     sauber "Flip um Längsachse + Drehung um Hochachse" ist.
  //  2) Orientierung (Quaternion): daraus die sichtbaren Winkel. Shove = wie weit hat sich
  //     die Nose um die Hochachse gedreht, Flip = wie weit hat sich das Grip um die Längsachse
  //     gedreht. Das ist robust bei kombinierten Tricks (360 Flip) und wird bevorzugt.
  const qMul = (a, b) => [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]
  ];
  const qRot = (q, v) => {
    const p = qMul(qMul(q, [0, v[0], v[1], v[2]]), [q[0], -q[1], -q[2], -q[3]]);
    return [p[1], p[2], p[3]];
  };
  const qNorm = (q) => { const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]; };
  const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unwrap = (prev, raw) => { let d = raw - (prev % 360); d = ((d + 540) % 360) - 180; return prev + d; };

  function newAcc(up0) {
    // "oben" = Display-Seite (Handy wird Display oben gehalten). iOS meldet die Gravitation mit
    // umgekehrtem Vorzeichen gegenüber der Spec, daher Vorzeichen hier festnageln: z-Anteil >= 0.
    let up = normalize(up0);
    if (up[2] < 0) up = [-up[0], -up[1], -up[2]];
    // Referenz für die Nose-Richtung: Längsachse in die Horizontale projiziert
    let e1 = [0 - up[0] * up[1], 1 - up[1] * up[1], 0 - up[2] * up[1]];
    if (norm(e1) < 0.2) e1 = [1 - up[0] * up[0], -up[1] * up[0], -up[2] * up[0]];
    e1 = normalize(e1);
    const c = {
      up0: up.slice(), up: up.slice(), e1, e2: cross3(up, e1),
      flipInt: 0, shoveInt: 0, imp: 0,
      q: [1, 0, 0, 0], psi: 0, phi: 0, phi0: null, last: null
    };
    visual(c);
    return c;
  }

  function visual(c) {
    const up = c.up0;
    const y = qRot(c.q, [0, 1, 0]);
    const z = qRot(c.q, [0, 0, 1]);
    // Shove: Heading der Nose um die Hochachse
    const psiRaw = Math.atan2(dot(y, c.e2), dot(y, c.e1)) / DEG;
    // Flip: Grip-Normale um die Längsachse, gemessen gegen "oben"
    let h = [up[0] - dot(up, y) * y[0], up[1] - dot(up, y) * y[1], up[2] - dot(up, y) * y[2]];
    const hn = norm(h);
    c.psi = c.last ? unwrap(c.psi, psiRaw) : psiRaw;
    if (hn > 0.15) { // Längsachse nicht senkrecht, sonst Flip-Winkel undefiniert -> halten
      h = [h[0] / hn, h[1] / hn, h[2] / hn];
      const side = cross3(y, h);
      const phiRaw = Math.atan2(dot(z, side), dot(z, h)) / DEG;
      if (c.phi0 === null) { c.phi0 = phiRaw; c.phi = phiRaw; } else c.phi = unwrap(c.phi, phiRaw);
    }
  }

  function step(c, s) {
    const w = [s.beta, s.gamma, s.alpha]; // °/s in (x, y, z)
    if (c.last) {
      let dt = (s.t - c.last.t) / 1000;
      if (!(dt > 0) || dt > 0.05) dt = 1 / 60; // Lücken / Ausreißer abfangen
      const wl = c.last.w;
      const wm = [(w[0] + wl[0]) / 2, (w[1] + wl[1]) / 2, (w[2] + wl[2]) / 2]; // Trapez
      c.shoveInt += dot(wm, c.up) * dt;
      c.flipInt += wm[1] * dt;
      c.imp += wm[0] * dt;
      const wn = norm(wm);
      if (wn > 1e-6) {
        const k = [wm[0] / wn, wm[1] / wn, wm[2] / wn];
        const th = wn * DEG * dt;
        // up ist im Weltsystem fest -> im Körpersystem mit -ω mitdrehen
        c.up = normalize(rotate(c.up, k, -th));
        // Orientierung Körper->Start: q = q ⊗ Δq(ω_body)
        const sh = Math.sin(th / 2);
        c.q = qNorm(qMul(c.q, [Math.cos(th / 2), k[0] * sh, k[1] * sh, k[2] * sh]));
      }
    }
    c.last = { t: s.t, w };
    visual(c);
  }

  function summarize(c) {
    const shoveVis = c.psi;
    const flipVis = c.phi0 === null ? c.flipInt : c.phi - c.phi0;
    const useInt = Math.abs(c.imp) >= 270; // bei Impossibles steht die Längsachse senkrecht -> Integrale
    return {
      flip: useInt ? c.flipInt : flipVis,
      shove: useInt ? c.shoveInt : shoveVis,
      imp: c.imp,
      flipInt: c.flipInt, shoveInt: c.shoveInt,
      upsideDown: dot(c.up, c.up0) < 0
    };
  }

  function integrateSamples(samples, up0) {
    const c = newAcc(up0 || [0, 0, 1]);
    samples.forEach((s) => step(c, s));
    return summarize(c);
  }

  // Orientierungs-Verlauf für die Ist-Animation
  function orientationTrack(samples, up0) {
    const c = newAcc(up0 || [0, 0, 1]);
    const frames = [];
    samples.forEach((s) => { step(c, s); frames.push({ t: s.t, q: c.q.slice() }); });
    const { up0: up, e1, e2 } = c;
    // Pose: Körper-Vektor -> Anzeige-Welt (X quer, Y = Start-Nose, Z = oben)
    const toPose = (q) => (v) => { const w = qRot(q, v); return [-dot(w, e2), dot(w, e1), dot(w, up)]; };
    const poseAt = (i) => toPose(frames[Math.max(0, Math.min(frames.length - 1, i))].q);
    // Zwischen den Sensor-Frames (60 Hz) per Slerp interpolieren: ruckelfrei auch in Zeitlupe
    let hint = 0;
    const poseAtT = (t) => {
      const n = frames.length;
      if (t <= frames[0].t) return toPose(frames[0].q);
      if (t >= frames[n - 1].t) return toPose(frames[n - 1].q);
      if (frames[hint].t > t) hint = 0;
      while (hint < n - 2 && frames[hint + 1].t <= t) hint++;
      const a = frames[hint], b = frames[hint + 1];
      return toPose(slerp(a.q, b.q, (t - a.t) / Math.max(1e-6, b.t - a.t)));
    };
    return { frames, poseAt, poseAtT };
  }

  function slerp(a, b, u) {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    const s = d < 0 ? -1 : 1; d *= s;
    let ka = 1 - u, kb = u * s;
    if (d < 0.9995) {
      const th = Math.acos(d), sn = Math.sin(th);
      ka = Math.sin((1 - u) * th) / sn; kb = s * Math.sin(u * th) / sn;
    }
    const q = [0, 1, 2, 3].map((i) => a[i] * ka + b[i] * kb);
    const m = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return q.map((x) => x / m);
  }

  // --- Engine ---------------------------------------------------------------
  class TrickEngine {
    constructor(opts, onEvent) {
      this.opts = Object.assign({}, DEFAULTS, opts);
      this.onEvent = onEvent || (() => {});
      this.reset();
    }

    setOptions(opts) { Object.assign(this.opts, opts); }

    reset() {
      this.state = 'idle';
      this.buf = [];
      this.refUp = [0, 0, 1];
      this.hasRef = false;
      this.ffSince = null;
      this.spinSince = null;
      this.calmSince = null;
      this.cooldownUntil = 0;
      this.cur = null;
      this.prev = null;
      this.resetHeading();
    }

    // Handy liegt wieder normal in der Hand (z. B. nach einem Tipp aufs Display)
    resetHeading() { this.heading = 0; this.lastLandT = null; }

    // Drehung des Handys in der Hand zwischen den Würfen mitzählen. Nach einem Shove-it liegt es umgedreht
    // in der Hand: ohne diese Info käme der nächste Kickflip als Heelflip raus.
    _trackHeading(s) {
      const p = this.prev;
      this.prev = s;
      if (p && this.lastLandT !== null) {
        let dt = (s.t - p.t) / 1000;
        if (!(dt > 0) || dt > 0.05) dt = 1 / 60;
        let up = this.refUp[2] < 0 ? this.refUp.map((x) => -x) : this.refUp;
        if (Math.abs(s.aMag - G) < 2) up = [s.ax, s.ay, s.az].map((x) => x / s.aMag * (s.az < 0 ? -1 : 1));
        this.heading += dot([(s.beta + p.beta) / 2, (s.gamma + p.gamma) / 2, (s.alpha + p.alpha) / 2], up) * dt;
        // In Ruhe langsam auf die nächste 180°-Lage ziehen (Sensor-Drift, leicht mitgedrehter Körper)
        if (s.gMag < 20) this.heading += (Math.round(this.heading / 180) * 180 - this.heading) * Math.min(1, dt / 2);
      }
      s.heading = this.heading;
    }

    _isTurned(heading, t) {
      return this.lastLandT !== null && t - this.lastLandT <= this.opts.turnedMaxMs && Math.abs(wrap180(heading)) > 120;
    }

    // Liegt das Handy gerade mit der Nose nach unten in der Hand? (Anzeige „Nollie“)
    nollieReady() {
      if (this.state !== 'idle' || !this.hasRef || !this.prev) return false;
      const p = pitchOf(this.refUp);
      return (this._isTurned(this.heading, this.prev.t) ? -p : p) <= -this.opts.nollieDeg;
    }

    /**
     * sample: { t (ms), ax, ay, az (accelerationIncludingGravity, m/s²), alpha, beta, gamma (°/s) }
     */
    push(s) {
      const o = this.opts;
      s.aMag = Math.hypot(s.ax, s.ay, s.az);
      s.gMag = Math.hypot(s.alpha, s.beta, s.gamma);
      if (this.state !== 'air') this._trackHeading(s);
      this.buf.push(s);
      while (this.buf.length && s.t - this.buf[0].t > o.preBufferMs + 200) this.buf.shift();

      if (this.state === 'cooldown') {
        if (s.t >= this.cooldownUntil) this.state = 'idle';
        else return;
      }

      if (this.state === 'idle') {
        // Referenz "oben" nur in Ruhe nachführen
        if (Math.abs(s.aMag - G) < 1.2 && s.gMag < o.calmGyro) {
          const k = this.hasRef ? 0.1 : 1;
          const g = [s.ax / s.aMag, s.ay / s.aMag, s.az / s.aMag];
          this.refUp = normalize([
            this.refUp[0] + (g[0] - this.refUp[0]) * k,
            this.refUp[1] + (g[1] - this.refUp[1]) * k,
            this.refUp[2] + (g[2] - this.refUp[2]) * k
          ]);
          this.hasRef = true;
        }

        this.ffSince = s.aMag < o.freefallThresh ? (this.ffSince ?? s.t) : null;
        this.spinSince = s.gMag > o.throwGyro ? (this.spinSince ?? s.t) : null;

        const ff = this.ffSince !== null && s.t - this.ffSince >= o.freefallMinMs;
        const spin = this.spinSince !== null && s.t - this.spinSince >= o.throwGyroMinMs;
        if (ff || spin) this._takeoff(s, ff ? this.ffSince : this.spinSince, ff ? 'freefall' : 'spin');
        return;
      }

      if (this.state === 'air') {
        this._integrate(s);
        const c = this.cur;
        const notFalling = s.aMag > o.freefallThresh * 2;
        if (s.gMag < o.calmGyro && notFalling) {
          this.calmSince = this.calmSince ?? s.t;
        } else {
          this.calmSince = null;
        }
        const airMs = s.t - c.takeoffT;
        if (this.calmSince !== null && s.t - this.calmSince >= o.calmMs) {
          this._land(this.calmSince, 'catch');
        } else if (airMs > o.maxAirMs) {
          this._land(s.t, 'timeout');
        }
      }
    }

    _takeoff(s, takeoffT, trigger) {
      const o = this.opts;
      // Rotationsbeginn im Puffer suchen (Flick passiert noch in der Hand)
      let startIdx = this.buf.length - 1;
      while (startIdx > 0) {
        const p = this.buf[startIdx - 1];
        if (p.t < takeoffT - o.preBufferMs) break;
        if (p.t < takeoffT && p.gMag < o.spinStartGyro) break;
        startIdx--;
      }
      this.state = 'air';
      this.calmSince = null;
      const startHeading = this.buf[startIdx].heading || 0; // vor dem Wurf, ohne die schon laufende Trick-Drehung
      const turned = this._isTurned(startHeading, takeoffT);
      const up0 = this.refUp[2] < 0 ? this.refUp.map((x) => -x) : this.refUp;
      this.cur = {
        trigger,
        takeoffT,
        startT: this.buf[startIdx].t,
        startHeading, turned,
        ...newAcc(turned ? turnVec(up0) : up0),
        peakGyro: 0,
        minAcc: Infinity,
        samples: []
      };
      this.onEvent({ type: 'takeoff', trigger, t: takeoffT });
      for (let i = startIdx; i < this.buf.length; i++) this._integrate(this.buf[i]);
    }

    // Aktuelle Lage während des Flugs (gleicher Bezug wie orientationTrack), für die Live-Anzeige
    livePose() {
      const c = this.cur;
      if (this.state !== 'air' || !c) return null;
      const q = c.q.slice(), { up0: up, e1, e2 } = c;
      const pose = (v) => { const w = qRot(q, v); return [-dot(w, e2), dot(w, e1), dot(w, up)]; };
      pose.calm = this.calmSince !== null; // Drehung gestoppt = gefangen, Landung steht kurz bevor
      return pose;
    }

    _integrate(s) {
      const c = this.cur;
      s = Object.assign({}, s);
      delete s.heading;
      if (c.turned) turnRates(s);
      c.samples.push(s);
      c.peakGyro = Math.max(c.peakGyro, s.gMag);
      c.minAcc = Math.min(c.minAcc, s.aMag);
      step(c, s);
    }

    _land(landT, reason) {
      const o = this.opts;
      const c = this.cur;
      const airMs = landT - c.takeoffT;
      this.state = 'cooldown';
      this.cooldownUntil = landT + o.cooldownMs;
      this.cur = null;
      this.ffSince = this.spinSince = this.calmSince = null;
      this.heading = wrap180(c.startHeading + c.psi);
      this.lastLandT = landT;
      this.prev = null;

      if (airMs < o.minAirMs) {
        this.onEvent({ type: 'discard', reason: 'zu kurz', airMs });
        return;
      }
      const raw = {
        ...summarize(c),
        up0: c.up0,
        turned: c.turned,
        nollie: pitchOf(c.up0) <= -o.nollieDeg,
        airMs, reason, trigger: c.trigger,
        peakGyro: c.peakGyro, minAcc: c.minAcc,
        takeoffT: c.takeoffT,
        ...lateInfo(c.samples, c.takeoffT, c.trigger, o),
        samples: c.samples
      };
      raw.result = classify(raw, o);
      this.onEvent({ type: 'land', ...raw });
    }
  }

  const api = { TrickEngine, classify, lateInfo, integrateSamples, orientationTrack, turnRates, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TrickEngineLib = api;
})(typeof window !== 'undefined' ? window : globalThis);
