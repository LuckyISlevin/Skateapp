/*
 * Simulator: erzeugt synthetische Sensordaten für einen Wurf.
 * Zum Testen am Desktop und für automatische Tests. Kein Ersatz für echte Würfe.
 *
 * pitchDeg: Neigung der Nose vor dem Wurf (negativ = Nose unten = Nollie), wird im Flug flach gezogen
 * turned: Handy liegt umgedreht in der Hand (Oberkante zum Körper)
 * flipDeg: Rotation um Board-Längsachse, shoveDeg: um Welt-Hochachse, impDeg: um Querachse
 */
(function (root) {
  'use strict';
  const G = 9.81;
  const DEG = Math.PI / 180;

  function simulateThrow({ flipDeg = 0, shoveDeg = 0, impDeg = 0, airMs = 400, hz = 60, noise = 0.3, t0 = 0, centripetal = 0, lateMs = 0, pitchDeg = 0, turned = false } = {}) {
    const dtMs = 1000 / hz;
    const out = [];
    let t = t0;
    const rnd = () => (Math.random() * 2 - 1) * noise;
    const push = (acc, w) => {
      const k = turned ? -1 : 1;
      out.push({ t, ax: acc[0] * k + rnd(), ay: acc[1] * k + rnd(), az: acc[2] + rnd(), beta: w[0] * k + rnd() * 10, gamma: w[1] * k + rnd() * 10, alpha: w[2] + rnd() * 10 });
      t += dtMs;
    };

    // 1) 400 ms ruhig in der Hand (Display oben)
    const sp = Math.sin(pitchDeg * DEG), cp = Math.cos(pitchDeg * DEG);
    for (let i = 0; i < 400 / dtMs; i++) push([0, G * sp, G * cp], [0, 0, 0]);

    // 1b) Late-Trick: erst Ollie. Hand drückt hoch ohne Drehung, dann lateMs Freifall ohne Rotation,
    //     dann kurzer Kontakt (Finger schnippt das Handy in der Luft an), ab da läuft der Trick wie unten.
    if (lateMs > 0) {
      for (let i = 0; i < 80 / dtMs; i++) push([0, G * 1.8 * sp, G * 1.8 * cp], [0, 0, 0]);
      for (let i = 0; i < lateMs / dtMs; i++) push([0, 0, 0], [0, 0, 0]);
    }

    // 2) Flick (80 ms): Rotation läuft an, Hand beschleunigt
    const flickMs = 80;
    const totalMs = flickMs + airMs;
    const rateFlip = flipDeg / (totalMs / 1000);
    const rateShove = shoveDeg / (totalMs / 1000);
    const rateImp = impDeg / (totalMs / 1000);

    // Orientierung: Körper->Welt  R = Rz(psi) * Rx(tilt) * Ry(phi) * Rx(theta)  (vereinfachtes Modell)
    let phi = 0, psi = 0, theta = 0, tilt = pitchDeg;
    const steps = Math.round(totalMs / dtMs);
    const flickSteps = Math.round(flickMs / dtMs);
    for (let i = 0; i < steps; i++) {
      const ramp = i < flickSteps ? (i + 0.5) / flickSteps : 1;
      // im Flick auf gleiche Gesamtwinkel kommen: Flick-Phase mit halber Rate kompensieren
      const k = i < flickSteps ? ramp : 1;
      const dPhi = rateFlip * k, dPsi = rateShove * k, dTh = rateImp * k;
      // ω im Körpersystem: φ' um y, ψ' um Welt-z (zurückgedreht um Ry(φ)), θ' um x
      // tilt' um die Querachse, ebenfalls um Ry(φ) zurückgedreht
      const dTilt = -pitchDeg / (totalMs / 1000);
      const s = Math.sin(phi * DEG), c = Math.cos(phi * DEG);
      const upY = Math.sin(tilt * DEG), upZ = Math.cos(tilt * DEG); // Hochachse nach Rx(-tilt)
      const wBody = [
        dTh + dTilt * c - dPsi * upZ * s,
        dPhi + dPsi * upY,
        dTilt * s + dPsi * upZ * c
      ];
      let acc;
      if (i < flickSteps) acc = lateMs > 0 ? [0, 0, G * 1.2] : [0, 0, G * 1.8]; // Hand drückt hoch / Finger schnippt an
      else {
        // Freifall: nur Rauschen + optional Zentripetal-Anteil
        const wr = Math.hypot(...wBody) * DEG;
        acc = [wr * wr * centripetal, 0, 0];
      }
      push(acc, wBody);
      phi += dPhi * dtMs / 1000;
      psi += dPsi * dtMs / 1000;
      theta += dTh * dtMs / 1000;
      tilt += dTilt * dtMs / 1000;
    }

    // Kompensation: Restwinkel, der in der Ramp fehlt, am Ende nachschieben
    const missFlip = flipDeg - phi, missShove = shoveDeg - psi, missImp = impDeg - theta;
    const fixSteps = 3;
    for (let i = 0; i < fixSteps; i++) {
      const s = 1000 / (fixSteps * dtMs);
      push([0, 0, 0], [missImp * s - missShove * s * Math.sin(phi * DEG), missFlip * s, missShove * s * Math.cos(phi * DEG)]);
    }

    // 3) Fangen: Stoß + Ruhe. Gravitation zeigt je nach Lage nach +z oder -z
    const upsideDown = Math.abs(((Math.round(flipDeg / 180) % 2) + 2) % 2) === 1 || Math.abs(((Math.round(impDeg / 180) % 2) + 2) % 2) === 1;
    const gz = upsideDown ? -G : G;
    push([0, 0, gz * 2.2], [0, 0, 0]);
    for (let i = 0; i < 500 / dtMs; i++) push([0, 0, gz], [0, 0, 0]);
    return out;
  }

  const api = { simulateThrow };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TrickSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
