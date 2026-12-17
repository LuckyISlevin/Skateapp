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
    const iq = quantize(r.imp, o.tolDeg);
    const f = fq.n, s = sq.n, i = iq.n;
    const notes = [];
    if (!fq.clean || !sq.clean || !iq.clean) notes.push('Rotation nicht sauber auf 180°-Schritten');
    if (r.upsideDown) notes.push('Grip unten gelandet');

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

    return { name, flipN: f, shoveN: s, impN: i, clean: fq.clean && sq.clean && iq.clean, notes };
  }

  // --- Integration (auch offline nutzbar, z. B. nach Achsen-Kalibrierung) -------
  function newAcc(up0) {
    return { up0: up0.slice(), up: up0.slice(), flip: 0, shove: 0, imp: 0, last: null };
  }

  function step(c, s) {
    const w = [s.beta, s.gamma, s.alpha]; // °/s in (x, y, z)
    if (c.last) {
      let dt = (s.t - c.last.t) / 1000;
      if (!(dt > 0) || dt > 0.05) dt = 1 / 60; // Lücken / Ausreißer abfangen
      const wl = c.last.w;
      const wm = [(w[0] + wl[0]) / 2, (w[1] + wl[1]) / 2, (w[2] + wl[2]) / 2]; // Trapez
      // Shove: Anteil um Welt-Hochachse, mit "up" vom Intervallanfang
      c.shove += dot(wm, c.up) * dt;
      c.flip += wm[1] * dt;
      c.imp += wm[0] * dt;
      // up ist im Weltsystem fest -> im Körpersystem mit -ω mitdrehen
      const wn = norm(wm);
      if (wn > 1e-6) {
        c.up = normalize(rotate(c.up, [wm[0] / wn, wm[1] / wn, wm[2] / wn], -wn * DEG * dt));
      }
    }
    c.last = { t: s.t, w };
  }

  function integrateSamples(samples, up0) {
    const c = newAcc(up0 || [0, 0, 1]);
    samples.forEach((s) => step(c, s));
    return { flip: c.flip, shove: c.shove, imp: c.imp, upsideDown: dot(c.up, c.up0) < 0 };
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
    }

    /**
     * sample: { t (ms), ax, ay, az (accelerationIncludingGravity, m/s²), alpha, beta, gamma (°/s) }
     */
    push(s) {
      const o = this.opts;
      s.aMag = Math.hypot(s.ax, s.ay, s.az);
      s.gMag = Math.hypot(s.alpha, s.beta, s.gamma);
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
      this.cur = {
        trigger,
        takeoffT,
        startT: this.buf[startIdx].t,
        ...newAcc(this.refUp),
        peakGyro: 0,
        minAcc: Infinity,
        samples: []
      };
      this.onEvent({ type: 'takeoff', trigger, t: takeoffT });
      for (let i = startIdx; i < this.buf.length; i++) this._integrate(this.buf[i]);
    }

    _integrate(s) {
      const c = this.cur;
      c.samples.push(Object.assign({}, s));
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

      if (airMs < o.minAirMs) {
        this.onEvent({ type: 'discard', reason: 'zu kurz', airMs });
        return;
      }
      const raw = {
        flip: c.flip, shove: c.shove, imp: c.imp,
        upsideDown: dot(c.up, c.up0) < 0,
        up0: c.up0,
        airMs, reason, trigger: c.trigger,
        peakGyro: c.peakGyro, minAcc: c.minAcc,
        samples: c.samples
      };
      raw.result = classify(raw, o);
      this.onEvent({ type: 'land', ...raw });
    }
  }

  const api = { TrickEngine, classify, integrateSamples, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TrickEngineLib = api;
})(typeof window !== 'undefined' ? window : globalThis);
