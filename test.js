const { TrickEngine, classify } = require('./engine.js');
const { simulateThrow } = require('./sim.js');
const cases = [
  ['Ollie', {}],
  ['Kickflip', { flipDeg: 360 }],
  ['Heelflip', { flipDeg: -360 }],
  ['BS Shove-it', { shoveDeg: 180 }],
  ['FS Shove-it', { shoveDeg: -180 }],
  ['BS 360 Shove-it', { shoveDeg: 360 }],
  ['Varial Kickflip', { flipDeg: 360, shoveDeg: 180 }],
  ['Hardflip', { flipDeg: 360, shoveDeg: -180 }],
  ['Varial Heelflip', { flipDeg: -360, shoveDeg: -180 }],
  ['Inward Heelflip', { flipDeg: -360, shoveDeg: 180 }],
  ['360 Flip (Tre Flip)', { flipDeg: 360, shoveDeg: 360 }],
  ['Laser Flip', { flipDeg: -360, shoveDeg: -360 }],
  ['Double Kickflip', { flipDeg: 720, airMs: 600 }],
  ['Impossible', { impDeg: 360 }],
  ['Halber Kickflip (180°)', { flipDeg: 180 }],
  ['Kickflip', { flipDeg: 360, centripetal: 0.02 }],
  ['360 Flip (Tre Flip)', { flipDeg: 360, shoveDeg: 360, airMs: 300, centripetal: 0.03 }],
  ['Late BS Shove-it', { shoveDeg: 180, lateMs: 250 }],
  ['Late FS Shove-it', { shoveDeg: -180, lateMs: 300 }],
  ['Late Kickflip', { flipDeg: 360, lateMs: 250 }],
  ['Late Heelflip', { flipDeg: -360, lateMs: 200, centripetal: 0.02 }],
  ['Late 360 Flip (Tre Flip)', { flipDeg: 360, shoveDeg: 360, lateMs: 250 }],
  ['Ollie', { lateMs: 300 }],
  // Nollie: Nose vor dem Wurf unten. Normale Haltung (leicht rauf oder runter) bleibt ein Ollie.
  ['Nollie', { pitchDeg: -35 }],
  ['Nollie BS Shove-it', { shoveDeg: 180, pitchDeg: -30 }],
  ['Nollie FS Shove-it', { shoveDeg: -180, pitchDeg: -40 }],
  ['Nollie Kickflip', { flipDeg: 360, pitchDeg: -30 }],
  ['Nollie Heelflip', { flipDeg: -360, pitchDeg: -40 }],
  ['Nollie 360 Flip (Tre Flip)', { flipDeg: 360, shoveDeg: 360, pitchDeg: -35 }],
  ['Nollie Late Kickflip', { flipDeg: 360, lateMs: 250, pitchDeg: -35 }],
  ['Ollie', { pitchDeg: -12 }],
  ['Kickflip', { flipDeg: 360, pitchDeg: 25 }],
];
let fail = 0;
for (let run = 0; run < 20; run++) for (const [exp, p] of cases) {
  let res = null;
  const e = new TrickEngine({}, ev => { if (ev.type === 'land') res = ev; });
  for (const s of simulateThrow(p)) e.push(s);
  const got = res ? res.result.name : '(nix)';
  if (got !== exp) { fail++; if (run === 0 || fail < 15) console.log('FAIL', exp, '->', got, res && { f: res.flip.toFixed(0), s: res.shove.toFixed(0), i: res.imp.toFixed(0), up: res.upsideDown, air: res.airMs.toFixed(0), trig: res.trigger }); }
  else if (run === 0) console.log('ok  ', exp.padEnd(22), { f: res.flip.toFixed(0), s: res.shove.toFixed(0), i: res.imp.toFixed(0), air: res.airMs.toFixed(0), trig: res.trigger, late: Math.round(res.lateMs), notes: res.result.notes.join('; ') });
}
// Serien: nach einem Shove-it liegt das Handy umgedreht in der Hand, Kick/Heel und Nollie müssen trotzdem stimmen
const handTurn = (deg) => { // Handy in 600 ms in der Hand drehen (um die Hochachse), dann kurz ruhig
  const out = [];
  for (let i = 0; i < 60; i++) out.push({ ax: 0, ay: 0, az: 9.81, beta: 0, gamma: 0, alpha: i < 36 ? deg / 0.6 : 0 });
  return out;
};
const wait = (ms) => Array.from({ length: Math.round(ms * 0.06) }, () => ({ ax: 0, ay: 0, az: 9.81, beta: 0, gamma: 0, alpha: 0 }));
const T = (p) => simulateThrow(Object.assign({ turned: true }, p)), N = (p) => simulateThrow(p);
const series = [
  ['umgedreht weitergeworfen', [N({ shoveDeg: 180 }), T({ flipDeg: 360 })], ['BS Shove-it', 'Kickflip']],
  ['umgedreht, Nollie', [N({ shoveDeg: -180 }), T({ flipDeg: -360, pitchDeg: -35 })], ['FS Shove-it', 'Nollie Heelflip']],
  ['in der Hand zurückgedreht', [N({ shoveDeg: 180 }), handTurn(-180), N({ flipDeg: 360 })], ['BS Shove-it', 'Kickflip']],
  ['in der Hand weitergedreht', [N({ shoveDeg: 180 }), handTurn(180), N({ flipDeg: 360 })], ['BS Shove-it', 'Kickflip']],
  ['zwei Shove-its', [N({ shoveDeg: 180 }), T({ shoveDeg: 180 }), N({ flipDeg: 360 })], ['BS Shove-it', 'BS Shove-it', 'Kickflip']],
  ['nach Varial Kickflip', [N({ flipDeg: 360, shoveDeg: 180 }), T({ flipDeg: -360 })], ['Varial Kickflip', 'Heelflip']],
  ['nach 360 Flip', [N({ flipDeg: 360, shoveDeg: 360 }), N({ flipDeg: 360 })], ['360 Flip (Tre Flip)', 'Kickflip']],
  ['lange Pause = wieder normal gehalten', [N({ shoveDeg: 180 }), wait(21000), N({ flipDeg: 360 })], ['BS Shove-it', 'Kickflip']],
];
for (const [label, parts, want] of series) {
  const got = [];
  const e = new TrickEngine({}, (ev) => { if (ev.type === 'land') got.push(ev.result.name); });
  parts.flat().forEach((s, i) => e.push(Object.assign({}, s, { t: i * 1000 / 60 })));
  const ok = got.join() === want.join();
  if (!ok) fail++;
  console.log(ok ? 'ok  ' : 'FAIL', 'Serie:', label, '->', got.join(', '));
}

// Namen für Pop und Fahrtrichtung
for (const [r, want] of [[{ fakie: true }, 'Fakie Ollie'], [{ nollie: true }, 'Nollie'], [{ fakie: true, nollie: true }, 'Switch Ollie'],
  [{ flip: 360, fakie: true }, 'Fakie Kickflip'], [{ flip: 360, fakie: true, nollie: true }, 'Switch Kickflip'], [{ flip: 180, fakie: true }, 'Halber Kickflip (180°)']]) {
  const got = classify(Object.assign({ flip: 0, shove: 0, imp: 0 }, r)).name;
  if (got !== want) { fail++; console.log('FAIL Name', want, '->', got); }
}
if (fail) process.exitCode = 1;
console.log('fails', fail, 'of', 20 * cases.length);

// Version muss überall gleich sein, sonst greift die Update-Prüfung nicht
const read = (f) => require('fs').readFileSync(require('path').join(__dirname, f), 'utf8');
const versions = [JSON.parse(read('version.json')).version, read('app.js').match(/VERSION = '([\d.]+)'/)[1],
  read('sw.js').match(/flipphone-v([\d.]+)/)[1], ...[...read('index.html').matchAll(/\?v=([\d.]+)/g)].map((m) => m[1])];
const sameVersion = new Set(versions).size === 1;
console.log(sameVersion ? 'OK  ' : 'FAIL', 'Version überall gleich:', [...new Set(versions)].join(', '));
if (!sameVersion) process.exitCode = 1;
