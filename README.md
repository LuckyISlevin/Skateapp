# Flip Phone – Trick-Erkennung (Prototyp)

Vanilla JS, keine Abhängigkeiten, kein Build.

## Dateien
- `index.html`, `style.css` – UI
- `engine.js` – Wurf-Erkennung, Rotations-Integration, Trick-Klassifikation (Browser + Node)
- `sim.js` – synthetische Würfe zum Testen am Desktop
- `viz.js` – 3D-Board auf Canvas: Stroboskop-Bilder pro Trick, Soll/Ist-Animation (ohne Library)
- `app.js` – Sensor-Zugriff, Live-Graph, Kalibrierung, Export, Sprachausgabe

## Auf dem iPhone testen
iOS liefert `devicemotion` nur über **HTTPS** und erst nach `DeviceMotionEvent.requestPermission()` aus einem Tap.
Den Ordner auf einen beliebigen HTTPS-Host legen (Dev-Server mit Zertifikat, GitHub Pages o. ä.) und in Safari öffnen.

## Bedienung
1. „Sensoren starten“, Bewegungssensoren erlauben.
2. Handy flach, Display oben, Oberkante = Nose. Flippen, fangen.
3. **Kalibrieren:** einen Kickflip werfen → „War ein Kickflip“, einen BS Shove-it → „War ein BS Shove-it“.
   Damit sind Drehrichtung (Kick/Heel, BS/FS) für deine Haltung/Stance festgelegt. Wird in localStorage gespeichert.

## iOS-Achsen
iOS/WebKit liefert `rotationRate` nicht spec-konform: **α = um x, β = um y (Längsachse), γ = um z**.
Mit echten Würfen geprüft (Kickflip = ∫β ≈ +360°, Shove-it = ∫γ). `app.js` mappt das automatisch.
Zusätzlich lernen die Kalibrier-Buttons die Achse aus dem dominanten Roh-Kanal des letzten Wurfs.

## Trickliste
Trick auswählen, werfen, Soll/Ist pro Achse ansehen, bei sauberem Wurf bestätigen.
- Bestätigter Kick-/Heelflip → lernt die Flip-Achse, bestätigter Shove-it → Shove-Achse + BS/FS-Richtung.
- Kombinierte Tricks setzen nur Richtungen, die noch nicht über Einzel-Tricks kalibriert sind.
- „Bestätigte + Kalibrierung als JSON“: alle bestätigten echten Würfe (überleben Reload, localStorage) mit Roh-Samples, Stance, Kalibrierung und Schwellwerten.
- Stance-Schalter Regular/Goofy spiegelt Kick/Heel und BS/FS (dreht flipSign und shoveSign um).
- Statistik pro Trick (bestätigt, erkannt/Versuche) in localStorage; bestätigte Würfe tragen `label` im JSON-Export (Trainingsdaten).

## Erkennung
- **Absprung:** Freifall (|a| < 3,5 m/s² für 50 ms) **oder** schnelle Rotation (> 400 °/s für 50 ms).
  Der zweite Trigger ist nötig, weil bei schnellen Rotationen die Zentripetalbeschleunigung den Freifall überdecken kann.
- Der Rotationsbeginn wird bis 400 ms rückwärts im Puffer gesucht (der Flick passiert noch in der Hand).
- **Landung:** Gyro < 120 °/s **und** kein Freifall, 100 ms lang (= gefangen), Timeout 2,5 s.
- **Flip** = ∫ rotationRate.gamma (Körper-y = Längsachse).
  **Shove** = Drehung der Nose um die Hochachse, **Flip** = Drehung des Grips um die Längsachse, beides aus der per Quaternion integrierten Orientierung (robust bei 360 Flips). Die reinen Raten-Integrale werden zur Diagnose mitgeführt (flipInt/shoveInt).
  (sonst wird bei Tre Flips die Shove-Rotation unterschätzt, weil die Hochachse beim Flippen durchs Gerät wandert).
  **Impossible** = ∫ rotationRate.beta (Querachse).
- Runden auf 180°-Schritte (Toleranz ±70°) → Tabelle: Ollie, (360) Shove-it FS/BS, Kickflip, Heelflip, Double,
  Varial Kickflip, Hardflip, Varial Heelflip, Inward Heelflip, 360 Flip, Laser Flip, Impossible, Halb-Rotationen.

## Bekannte Grenzen
- Schwellwerte sind am Simulator getestet, **nicht** an echten Würfen. Erst mit dem Live-Graph und JSON-Export kalibrieren.
- Gyro kann bei sehr schnellen Flips sättigen; Messbereich hängt vom Gerät ab.
- Integration mit ~60 Hz: bei > 1000 °/s ~17° pro Sample, Trapezregel hilft, Restfehler bleibt.

## Tests
`node` mit `engine.js` + `sim.js`: 17 Trick-Varianten × 20 Läufe mit Rauschen, alle korrekt erkannt (inkl. Zentripetal-Störung).
