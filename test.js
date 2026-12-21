const { TrickEngine } = require('./engine.js');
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
console.log('fails', fail, 'of', 20 * cases.length);

// Version muss überall gleich sein, sonst greift die Update-Prüfung nicht
const read = (f) => require('fs').readFileSync(require('path').join(__dirname, f), 'utf8');
const versions = [JSON.parse(read('version.json')).version, read('app.js').match(/VERSION = '([\d.]+)'/)[1],
  read('sw.js').match(/flipphone-v([\d.]+)/)[1], ...[...read('index.html').matchAll(/\?v=([\d.]+)/g)].map((m) => m[1])];
const sameVersion = new Set(versions).size === 1;
console.log(sameVersion ? 'OK  ' : 'FAIL', 'Version überall gleich:', [...new Set(versions)].join(', '));
if (!sameVersion) process.exitCode = 1;
