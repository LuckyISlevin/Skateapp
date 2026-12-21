# Flip Phone – Trick-Erkennung (Prototyp)

Vanilla JS, keine Abhängigkeiten, kein Build.

## Ansichten
- **Spiel** (Standard, `index.html`): realistisches Skateboard (Kicktails, Concave, Achsen, Rollen, Griptape) perspektivisch von schräg oben. Nach der Landung spielt das Board den gemessenen Trick nach (nur die Flugphase, 1,8× Zeitlupe, Slerp zwischen den 60-Hz-Frames), setzt hart auf, federt kurz nach und staubt; Banner und Punkte kommen beim Aufsetzen. „Nochmal ansehen“ zeigt dasselbe in 2,2× Zeitlupe. Animationen laufen physikalisch: konstante Drehgeschwindigkeit bis zum Fangen, Parabel-Höhe, Pop mit kurz hochstehender Nose beim Vormachen. Die Restabweichung zwischen gemessener End-Lage und erkanntem Trick wird über den Wurf verteilt herausgedreht, damit das Board nicht über- oder zurückdreht. Nach Shove-its bleibt das Board gedreht stehen, nach einem Bail dreht es sich zurück auf die Rollen.
  - *Freestyle*: jeder gelandete Trick gibt Punkte, Serie gibt Multiplikator (×2 ab 3, ×3 ab 6 …, max ×5), unsauber = halbe Punkte, Grip unten / halbe Drehung = Bail.
  - *Trick-Leiter*: 30 Level von Ollie bis Laser Flip, danach Late-, Nollie- und Fakie-Tricks. Das Board macht den Ziel-Trick vor, dann wirfst du. Level gilt beim ersten Treffer als geschafft und schaltet das nächste frei, Sterne bei 1/3/5 Treffern. Fortschritt in localStorage (`flipphone.game.v1`).
  - Stance Regular/Goofy: im Menü und während des Spiels umschaltbar. Falsche Stance spiegelt die Namen (360 Flip ↔ Laser Flip, Kickflip ↔ Heelflip). In der Leiter macht das Board den Trick nach dem Wechsel neu vor.
  - Fahrtrichtung: Im Freestyle rollt das Board nach jeder ungeraden Zahl an 180ern rückwärts, der nächste Trick heißt dann „Fakie …“, der nächste 180er dreht es zurück. Knopf „Fährt“ dreht es von Hand um. In der Leiter gibt das Level die Richtung vor.
  - Ohne Sensoren (Desktop) erscheint „Sim-Wurf“.
  - Soundeffekte (Web Audio, synthetisch): Rollen mit Fugen-Klacken, Pop, Whoosh pro Umdrehung, Landung, Bail-Schleifen. Lautsprecher-Knopf oben rechts (`flipphone.sound`).
  - Deck-Unterseite: Retro-Sonne, Neon-Gitter, „FLIP“ (Canvas-Textur, affin auf die Unterseite gemappt, in viz.js).
- **Dev-Ansicht** (`index.html#dev`): die bisherige Oberfläche mit Live-Graph, Kalibrierung, Trickliste, Export, Simulator und Einstellungen. Kalibrierung und Stance gelten für beide Ansichten.

## Web-App (Homescreen)
In Safari **Teilen → Zum Home-Bildschirm**: startet im Vollbild ohne Browserleiste (`manifest.webmanifest`, Icons in `icons/`).
`sw.js` cached die App (Netz zuerst, offline die zuletzt geladene Version). Die App prüft beim Start und bei jeder Rückkehr `version.json` und bietet im Menü ein Update an. Bei Änderungen die Version an vier Stellen hochzählen: `version.json`, `VERSION` in `app.js`, `CACHE` in `sw.js` und `?v=` in `index.html` (`node test.js` prüft, ob alle gleich sind).

## GitHub-Logs
Dev-Ansicht → Verlauf → „GitHub-Logs“: Fine-grained Token (nur dieses Repo, *Contents: Read and write*) eintragen.
Bestätigte Würfe + Kalibrierung gehen per GitHub-API als JSON nach `logs/<datum>/…` im Branch `logs` (wird bei Bedarf von main abgezweigt).
Automatisch nach jedem Bestätigen oder per Button, offline Bestätigtes wird beim nächsten Start nachgereicht.
Der Token liegt nur im localStorage (`flipphone.github.v1`), nicht in den Settings und in keinem Export.

## Dateien
- `index.html`, `style.css` – UI (Dev-Ansicht), `game.css`, `game.js` – Spiel-Ansicht
- `engine.js` – Wurf-Erkennung, Rotations-Integration, Trick-Klassifikation (Browser + Node)
- `sim.js` – synthetische Würfe zum Testen am Desktop
- `viz.js` – 3D-Board auf Canvas: Stroboskop-Bilder pro Trick, Soll/Ist-Animation, Draufsicht mit Achsen und Rollen fürs Spiel (ohne Library)
- `app.js` – Sensor-Zugriff, Live-Graph, Kalibrierung, Export, Sprachausgabe; stellt `window.FlipApp` (Ereignisse `takeoff`/`land`/`state`, `start`, `simulate`, Trickliste) fürs Spiel bereit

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
- **Late-Tricks:** Absprung per Freifall (Handy erst ohne Drehung in der Luft = Ollie) und die Rotation (|ω| ≥ 150 °/s, 2 Samples) beginnt erst ≥ 150 ms (`lateMinMs`) danach → „Late …“ vor dem Trick-Namen (z. B. Late BS Shove-it), +150 Punkte. Bei normalen Würfen startet die Drehung schon in der Hand, die zählen nie als late. Physik: ein frei fliegendes Handy fängt nicht von selbst an zu drehen, die Drehung braucht in der Luft einen zweiten Kontakt (Finger schnippt an). Hält die Hand dabei länger als 100 ms ruhig fest, zählt das als Landung (Ollie).
- **Nollie:** Nose vor dem Wurf mindestens 20° (`nollieDeg`) unter der Waagrechten, gemessen aus der Gravitation in Ruhe. Mikes 9 bestätigte Würfe lagen bei −2 bis +21°. Rückwärts plus Nollie-Pop = „Switch …“. Nollie-Varianten zählen auch für das normale Leiter-Level. BS/FS und Kick/Heel heißen wie beim normalen Trick (gleiche Drehung).
- **Umgedreht gehaltenes Handy** (nach einem Shove-it): Die Engine zählt die Drehung um die Hochachse auch zwischen den Würfen mit und rechnet umgedrehte Würfe in die normale Haltung um, sonst wären Kick/Heel und Nollie vertauscht. Ein Tipp aufs Display oder 20 s Pause (`turnedMaxMs`) setzt auf „normal gehalten“. Grenze: Dreht sich der ganze Körper in dieser Zeit um 180°, hält die App das für ein gedrehtes Handy.
- Runden auf 180°-Schritte (Toleranz ±70°) → Tabelle: Ollie, (360) Shove-it FS/BS, Kickflip, Heelflip, Double,
  Varial Kickflip, Hardflip, Varial Heelflip, Inward Heelflip, 360 Flip, Laser Flip, Impossible, Halb-Rotationen.

## Bekannte Grenzen
- Schwellwerte sind am Simulator getestet, **nicht** an echten Würfen. Erst mit dem Live-Graph und JSON-Export kalibrieren.
- Gyro kann bei sehr schnellen Flips sättigen; Messbereich hängt vom Gerät ab.
- Integration mit ~60 Hz: bei > 1000 °/s ~17° pro Sample, Trapezregel hilft, Restfehler bleibt.

## Tests
`node test.js`: 32 Trick-Varianten × 20 Läufe mit Rauschen, Wurf-Serien mit umgedrehtem Handy, Namen für Nollie/Fakie/Switch und der Versions-Abgleich.
