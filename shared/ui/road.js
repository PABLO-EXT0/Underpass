/* Road: cars are your traffic. In the open they pass under cameras; connected, they take the underpass. */
import * as T from './vendor/three.module.min.js';
export function road(core) {
const { s } = core, V = (x, y, z) => new T.Vector3(x, y, z), C = c => new T.Color(c), PI = Math.PI;
const cv = document.getElementById('scene');
const R = new T.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'low-power' });
R.setPixelRatio(Math.min(devicePixelRatio, 2));
const S = new T.Scene(); S.background = C('#0c1311');
const cam = new T.PerspectiveCamera(24, 1, 1, 80), world = new T.Group(); S.add(world);
const W = 3.6, D = 3.3, F = 2.4, CZ = .35, PR = 2.12, HR = 1.5, H = 4.9;

/* ---------- small helpers ---------- */
const lam = (c, o = {}) => new T.MeshLambertMaterial({ color: c, ...o }), bas = (c, o = {}) => new T.MeshBasicMaterial({ color: c, ...o });
const add = (g, m, x = 0, y = 0, z = 0, p = world) => { const o = new T.Mesh(g, m); o.position.set(x, y, z); p.add(o); return o; };
const box = (w, h, d) => new T.BoxGeometry(w, h, d), cyl = (a, b, h, n = 20) => new T.CylinderGeometry(a, b, h, n);
/* many coloured parts in one mesh, so each toy costs one draw */
function merge(parts) {
  const P = [], N = [], K = [];
  for (const [g0, col, x = 0, y = 0, z = 0, ry = 0, rx = 0] of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0.clone(); g.rotateX(rx); g.rotateY(ry); g.translate(x, y, z);
    P.push(...g.attributes.position.array); N.push(...g.attributes.normal.array); const c = C(col);
    for (let i = 0; i < g.attributes.position.count; i++) K.push(c.r, c.g, c.b);
  }
  const g = new T.BufferGeometry(), f = (n, a) => g.setAttribute(n, new T.Float32BufferAttribute(a, 3)); f('position', P); f('normal', N); f('color', K); return g;
}
const vc = lam('#fff', { vertexColors: true });
function rr(w, h, r) { const p = new T.Shape(), x = -w / 2, y = -h / 2; p.moveTo(x + r, y); p.lineTo(x + w - r, y); p.quadraticCurveTo(x + w, y, x + w, y + r); p.lineTo(x + w, y + h - r); p.quadraticCurveTo(x + w, y + h, x + w - r, y + h); p.lineTo(x + r, y + h); p.quadraticCurveTo(x, y + h, x, y + h - r); p.lineTo(x, y + r); p.quadraticCurveTo(x, y, x + r, y); return p; }
const slab = (w, h, d, r, b = .03) => { const g = new T.ExtrudeGeometry(rr(w - 2 * b, h - 2 * b, r), { depth: d - 2 * b, bevelSize: b, bevelThickness: b, bevelSegments: 2, curveSegments: 6 }); g.translate(0, 0, -d / 2 + b); return g; };
function paint(w, h, f) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); f(g, w, h); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; t.redraw = () => { g.clearRect(0, 0, w, h); f(g, w, h); t.needsUpdate = true; }; return t; }
const glowTex = paint(64, 64, g => { const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, '#fff'); r.addColorStop(.3, '#fff6'); r.addColorStop(1, '#fff0'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });
const glow = (c, size, o = .6) => { const p = new T.Sprite(new T.SpriteMaterial({ map: glowTex, color: c, opacity: o, transparent: true, depthWrite: false, blending: T.AdditiveBlending })); p.scale.setScalar(size); return p; };

/* ---------- the block of ground with the shaft cut into it ---------- */
const sh = new T.Shape(); sh.moveTo(-W, -D); sh.lineTo(W, -D); sh.lineTo(W, F); sh.lineTo(PR, F); sh.lineTo(PR, CZ); sh.absarc(0, CZ, PR, 0, PI, true); sh.lineTo(-PR, F); sh.lineTo(-W, F);
const earth = new T.ExtrudeGeometry(sh, { depth: H, bevelEnabled: false, steps: 1, curveSegments: 40 }); earth.rotateX(PI / 2);
const strata = paint(8, 512, (g, w, h) => { let y = 0; for (const [c, d] of [['#2b3a2c', 26], ['#1e2b25', 90], ['#263129', 60], ['#1a2521', 120], ['#222d28', 40], ['#151e1b', 200]]) { g.fillStyle = c; g.fillRect(0, y, w, d); y += d; } });
{ const u = earth.attributes.uv, p = earth.attributes.position; for (let i = 0; i < u.count; i++) u.setXY(i, .5, 1 + p.getY(i) / H); }
add(earth, [lam('#1f3229'), lam('#fff', { map: strata })]);
add(slab(2 * W + .5, D + F + 2.9, .3, .3).rotateX(PI / 2), lam('#1b2622'), 0, -H - .15, (F - D) / 2 + 1.1);
/* tiled wall, bright when the tunnel is open */
const tile = paint(256, 256, g => { g.fillStyle = '#cfdccb'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#8fa396'; g.lineWidth = 3; for (let r = 0; r < 8; r++) { g.beginPath(); g.moveTo(0, r * 32); g.lineTo(256, r * 32); g.stroke(); for (let c = 0; c < 5; c++) { const x = c * 64 + (r % 2) * 32; g.beginPath(); g.moveTo(x, r * 32); g.lineTo(x, r * 32 + 32); g.stroke(); } } g.fillStyle = '#7fae97'; g.fillRect(0, 98, 256, 28); });
tile.wrapS = tile.wrapT = T.RepeatWrapping;
const wallPts = []; for (let i = 0; i <= 5; i++) wallPts.push([PR - .01, F - (F - CZ) * i / 5]); for (let i = 1; i <= 40; i++) { const a = PI * i / 40; wallPts.push([Math.cos(a) * (PR - .01), CZ - Math.sin(a) * (PR - .01)]); } for (let i = 1; i <= 5; i++) wallPts.push([-PR + .01, CZ + (F - CZ) * i / 5]);
const wall = (() => {
  const P = [], U = [], K = [], I = []; let L = 0;
  wallPts.forEach(([x, z], i) => { if (i) L += Math.hypot(x - wallPts[i - 1][0], z - wallPts[i - 1][1]); [[-.12, .35], [-1.2, 1], [-H, .62]].forEach(([y, k]) => { P.push(x, y, z); U.push(L / 1.5, y / 1.5); const q = k * (.55 + .45 * Math.max(0, (CZ + .4 - z) / 2)); K.push(q, q, q); }); if (i) for (let j = 0; j < 2; j++) { const a = (i - 1) * 3 + j, b = i * 3 + j; I.push(a, a + 1, b, b, a + 1, b + 1); } });
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(U, 2)); g.setAttribute('color', new T.Float32BufferAttribute(K, 3)); g.setIndex(I);
  return add(g, bas('#223', { map: tile, vertexColors: true, side: T.DoubleSide }));
})();
add(new T.PlaneGeometry(2 * PR, F + PR).rotateX(-PI / 2), lam('#2b3733'), 0, -H + .01, CZ);

/* ---------- roads ---------- */
const curve = (pts, n) => new T.CatmullRomCurve3(pts, false, 'centripetal').getPoints(n);
const pre = curve([V(-2.85, .02, 1.35), V(-2.85, .02, .2), V(-2.85, .02, -1.3), V(-2.55, .02, -2.25), V(-1.7, .02, -2.6), V(-1.2, .02, -2.6)], 90);
const offTail = curve([V(-1.2, .02, -2.6), V(0, .02, -2.6), V(2, .02, -2.6), V(4.2, .02, -2.6)], 40);
const Y0 = -.42, turns = 2, drop = 2.02;
const helix = curve([V(-1.2, .02, -2.6), V(-.35, .02, -2.32), V(.5, .02, -1.72), V(1.15, -.16, -.9), V(HR - .02, -.34, -.1), V(HR, Y0, CZ)], 60);
for (let i = 1; i <= 220; i++) { const a = i / 220 * turns * 2 * PI; helix.push(V(Math.cos(a) * HR, Y0 - i / 220 * turns * drop, CZ + Math.sin(a) * HR)); }
const yEnd = -H + .06; helix.push(...curve([V(HR, Y0 - turns * drop, CZ + .02), V(HR, yEnd, 1.5), V(HR, yEnd, 3.1)], 30).slice(1));
function track(pts) { const p = pts.filter((q, i) => !i || q.distanceTo(pts[i - 1]) > 1e-4), L = [0]; for (let i = 1; i < p.length; i++) L.push(L[i - 1] + p[i].distanceTo(p[i - 1])); return { p, L, len: L.at(-1), at(d, o) { let a = 0, b = L.length - 1; if (d <= 0) b = 1; else if (d >= this.len) a = b - 1; while (b - a > 1) { const m = (a + b) >> 1; L[m] <= d ? a = m : b = m; } const k = (d - L[a]) / (L[b] - L[a]); o.position.lerpVectors(p[a], p[b], Math.max(0, Math.min(1, k))); _t.copy(p[b]).sub(p[a]); o.rotation.set(0, 0, 0); o.rotation.order = 'YXZ'; o.rotation.y = Math.atan2(_t.x, _t.z); o.rotation.x = -Math.atan2(_t.y, Math.hypot(_t.x, _t.z)); } }; }
const _t = V(0, 0, 0), ON = track([...pre, ...helix.slice(1)]), OFF = track([...pre, ...offTail.slice(1)]), SPLIT = track(pre).len;
function ribbon(p, a, b, y0, y1) { // a strip from offset a to b beside the path
  const P = [], N = [], I = []; p.forEach((q, i) => { const n = p[Math.min(i + 1, p.length - 1)], m = p[Math.max(i - 1, 0)], dx = n.x - m.x, dz = n.z - m.z, l = Math.hypot(dx, dz) || 1, sx = -dz / l, sz = dx / l;
    for (const [o, y] of [[a, y1], [b, y1], [b, y0], [a, y0]]) { P.push(q.x + sx * o, q.y + y, q.z + sz * o); N.push(0, y === y1 ? 1 : -.3, 0); }
    if (i) for (let j = 0; j < 4; j++) { const u = (i - 1) * 4 + j, v = (i - 1) * 4 + (j + 1) % 4; I.push(u, v, u + 4, v, v + 4, u + 4); } });
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(N, 3)); g.setIndex(I); return g; }
const asphalt = lam('#39433f', { side: T.DoubleSide }), line = lam('#d9d6bd', { side: T.DoubleSide });
const shortOff = OFF.p.filter(q => q.x <= W);
add(ribbon(shortOff, -.36, .36, -.02, .015), asphalt); add(ribbon(shortOff, -.33, -.3, 0, .022), line); add(ribbon(shortOff.slice(100), .3, .33, 0, .022), line); add(ribbon(pre, .3, .33, 0, .022), line);
add(ribbon(helix, -.36, .36, -.09, .012), asphalt);
/* light strips on both edges: they fill from top to bottom while connecting */
const strip = bas('#fff', { side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), stripDark = bas('#2c3833', { side: T.DoubleSide }), strips = [];
for (const [a, b] of [[-.4, -.33], [.33, .4]]) { const g = ribbon(helix, a, b, -.1, .06); add(g, stripDark); const m = add(g.clone(), strip); strips.push(m); }

/* ---------- the phone, the server, the city, the cameras ---------- */
const face = paint(256, 512, (g, w, h) => {
  const on = s.mode === 'on', wait = s.mode === 'connecting', c = on ? '#1a7d55' : wait ? '#8a5a0c' : s.mode === 'lost' ? '#454b48' : '#8a2f22';
  g.fillStyle = c; g.fillRect(0, 0, w, h); g.strokeStyle = '#f0f2e6'; g.fillStyle = '#f0f2e6'; g.lineWidth = 20; g.lineCap = g.lineJoin = 'round';
  g.beginPath(); g.arc(128, 190, 42, on || s.mode === 'lost' ? PI : PI * .85, on || s.mode === 'lost' ? 2 * PI : PI * 1.75); g.stroke(); if (on || s.mode === 'lost') { g.beginPath(); g.moveTo(86, 190); g.lineTo(86, 230); g.moveTo(170, 190); g.lineTo(170, 230); g.stroke(); }
  g.beginPath(); g.roundRect(62, 225, 132, 104, 20); g.fill(); g.fillStyle = c; g.beginPath(); g.arc(128, 277, 15, 0, 7); g.fill();
});
const phone = new T.Group(); phone.position.set(-2.85, 0, 1.75); world.add(phone);
add(slab(.98, 1.75, .17, .13), lam('#454f4b'), 0, .95, 0, phone); add(new T.ShapeGeometry(rr(.86, 1.62, .1)), bas('#fff', { map: face }), 0, .95, .09, phone);
{ const u = phone.children[1].geometry.attributes; for (let i = 0; i < u.uv.count; i++) u.uv.setXY(i, u.position.getX(i) / .86 + .5, u.position.getY(i) / 1.62 + .5); }
add(box(.85, .1, .4), lam('#2d3834'), 0, .05, 0, phone);
const name = paint(512, 160, (g, w, h) => { g.fillStyle = '#14704b'; g.beginPath(); g.roundRect(0, 0, w, h, 26); g.fill(); g.strokeStyle = '#e4f4e6'; g.lineWidth = 8; g.beginPath(); g.roundRect(12, 12, w - 24, h - 24, 18); g.stroke(); g.fillStyle = '#f4f8ee'; g.textAlign = 'center'; g.textBaseline = 'middle'; let z = 96; do g.font = `900 ${z -= 4}px Overpass, sans-serif`; while (g.measureText(core.cur().n).width > 440); g.fillText(core.cur().n, w / 2, h / 2 + 8); });
document.fonts.load('900 90px Overpass').then(name.redraw);
const srv = new T.Group(); srv.position.set(HR, -H, 3.35); world.add(srv);
add(merge([[slab(1.75, 1.15, .75, .1), '#4b5a53', 0, .6, 0], [slab(1.9, .13, .9, .05), '#65766d', 0, 1.2, 0], [box(.3, .22, .3), '#65766d', -.6, 1.35, 0], [cyl(.02, .02, .6, 6), '#9aa99f', .62, 1.55, 0], ...[0, 1, 2].map(i => [slab(1.45, .16, .04, .05), '#26312c', 0, .26 + i * .2, .385])]), vc, 0, 0, 0, srv);
const leds = []; for (let r = 0; r < 3; r++) for (let i = 0; i < 6; i++) { const m = add(new T.SphereGeometry(.035, 8, 6), bas('#333'), -.6 + i * .15, .26 + r * .2, .42, srv); m.f = 2 + Math.random() * 7; leds.push(m); }
const sign = add(new T.PlaneGeometry(1.5, .47), bas('#fff', { map: name, transparent: true }), 0, .98, .47, srv);
const beacon = glow('#7dffb8', 1.3, 0); beacon.position.set(.62, 1.86, 0); srv.add(beacon);
{ const parts = [], win = []; for (const [x, z, w, h, c] of [[2.75, -1.35, .7, 1.7, '#2e3d38'], [3.2, -.5, .55, 1.15, '#35443e'], [2.6, -.35, .5, .8, '#293732'], [3.05, .5, .75, 1.4, '#31403a'], [2.75, 1.45, .55, .65, '#2b3934'], [3.25, 1.75, .45, 1, '#35443e']]) { parts.push([slab(w, h, w * .8, .04, .02), c, x, h / 2, z]); for (let y = .2; y < h - .12; y += .21) for (let i = -1; i < 2; i++) if (Math.random() < .5) win.push([new T.PlaneGeometry(.08, .1), Math.random() < .7 ? '#b98f4a' : '#7d9a8c', x + i * w * .27, y, z + w * .4 + .006]); }
  for (const [x, z, k] of [[-3.2, -3, .8], [-3.35, -2.2, .6], [-2.35, -1.1, .55], [.6, -3.05, .7], [1.4, -3.05, .5], [2.45, .95, .5], [-3.35, .6, .6]]) parts.push([new T.SphereGeometry(.24 * k, 10, 8), '#2f5a45', x, .42 * k, z], [new T.SphereGeometry(.17 * k, 10, 8), '#3a6b52', x + .05, .66 * k, z + .03], [cyl(.04 * k, .05 * k, .3 * k, 6), '#4a3b2c', x, .12 * k, z]);
  add(merge(parts), vc); add(merge(win), bas('#fff', { vertexColors: true })); }
const spies = [[-3.3, -1.55, 1.5], [-.55, -3.12, 1.25], [1.75, -3.1, 1.6]].map(([x, z, h]) => {
  add(cyl(.03, .045, h, 8), lam('#56635d'), x, h / 2, z); const g = new T.Group(); g.position.set(x, h, z); world.add(g);
  add(merge([[box(.24, .2, .42), '#aab4ad', 0, 0, .06], [cyl(.1, .1, .1, 16), '#1d2422', 0, 0, .3, 0, PI / 2], [box(.28, .04, .5), '#7d8a83', 0, .12, .1]]), vc, 0, 0, 0, g);
  const eye = add(new T.SphereGeometry(.07, 12, 8), bas('#ff5a40'), 0, 0, .34, g), cone = new T.Mesh(new T.ConeGeometry(.55, 2.3, 24, 1, true).rotateX(-PI / 2).translate(0, 0, 1.45), bas('#ff5a40', { transparent: true, opacity: .16, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending })); g.add(cone); const gl = glow('#ff5a40', .6, .8); gl.position.z = .36; g.add(gl);
  return { g, cone, eye, look: V(x, 0, z + 1), ph: x };
});
/* boom at the fork, and the plate that throws ad trucks out */
const boomTex = paint(128, 16, g => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#e8e4cf' : '#c8432f'; g.fillRect(i * 16, 0, 16, 16); } });
const boom = new T.Group(); boom.position.set(-.55, .32, -3.02); world.add(boom); add(box(.95, .07, .05).translate(.47, 0, 0), bas('#fff', { map: boomTex }), 0, 0, 0, boom); add(box(.13, .42, .13), lam('#65766d'), -.55, .2, -3.02);
const plate = new T.Group(); world.add(plate); const KICK = SPLIT - .55; ON.at(KICK, plate); plate.position.y = .03; add(box(.6, .03, .5).translate(0, 0, .25), bas('#fff', { map: paint(64, 64, g => { g.fillStyle = '#d6a52e'; g.fillRect(0, 0, 64, 64); g.strokeStyle = '#1d2422'; g.lineWidth = 9; for (let i = -64; i < 128; i += 22) { g.beginPath(); g.moveTo(i, 64); g.lineTo(i + 64, 0); g.stroke(); } }) }), 0, 0, -.25, plate);

/* ---------- cars ---------- */
function shape(pts, wid) { const p = new T.Shape(); p.moveTo(...pts[0]); pts.slice(1).forEach(q => p.lineTo(...q)); const g = new T.ExtrudeGeometry(p, { depth: wid - .08, bevelSize: .035, bevelThickness: .04, bevelSegments: 3 }); g.translate(0, 0, -(wid - .08) / 2); g.rotateY(-PI / 2); return g; }
const wheels = (a, b, r = .075) => [a, b].flatMap(z => [-.17, .17].map(x => [cyl(r, r, .07, 14).rotateZ(PI / 2), '#121816', x, r, z]));
const lights = merge([[new T.SphereGeometry(.036, 8, 6), '#fff3c9', -.11, .17, .335], [new T.SphereGeometry(.036, 8, 6), '#fff3c9', .11, .17, .335], [box(.07, .045, .02), '#ff4a33', -.11, .19, -.335], [box(.07, .045, .02), '#ff4a33', .11, .19, -.335]]);
const lightM = bas('#fff', { vertexColors: true });
const hatch = c => merge([[shape([[-.29, .1], [.29, .1], [.28, .2], [.14, .23], [-.29, .24]], .37), c], [shape([[-.24, .24], [.1, .24], [.02, .37], [-.2, .37]], .31), '#1a2a2a'], [slab(.25, .22, .05, .04, .02).rotateX(PI / 2), c, 0, .41, -.09], ...wheels(.17, -.17)]);
const van = c => merge([[shape([[-.3, .1], [.3, .1], [.29, .24], [.2, .42], [-.3, .44]], .38), c], [box(.32, .11, .05), '#1a2a2a', 0, .34, .27, 0, -.42], [box(.43, .1, .16), '#1a2a2a', 0, .35, .06], ...wheels(.18, -.19)]);
const beetle = c => merge([[new T.SphereGeometry(.2, 16, 10, 0, 7, 0, PI / 2), c, 0, .13, 0], [slab(.4, .56, .1, .12, .04).rotateX(PI / 2), c, 0, .15, 0], [new T.SphereGeometry(.165, 14, 8, 0, 7, 0, PI / 2), '#1a2a2a', 0, .185, .03], ...wheels(.17, -.17)]);
const geos = ['#e0603f', '#e8b23c', '#d9d9c6', '#4fa3a5', '#d98a9a', '#7fae5a'].flatMap(c => [hatch(c), van(c), beetle(c)]);
const adGeo = merge([[box(.36, .16, .2), '#b14a8c', 0, .2, .2], [box(.38, .06, .62), '#3b2a38', 0, .12, 0], [box(.05, .62, .5), '#3b2a38', 0, .42, -.08], ...wheels(.19, -.17)]);
const adTex = paint(256, 256, g => { g.fillStyle = '#f05fae'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#ffe069'; g.lineWidth = 16; g.setLineDash([22, 14]); g.strokeRect(18, 18, 220, 220); g.fillStyle = '#ffe069'; g.font = '900 130px Overpass, sans-serif'; g.textAlign = 'center'; g.fillText('AD', 128, 175); });
const adPanel = (() => { const a = new T.PlaneGeometry(.5, .52).rotateY(PI / 2).translate(.03, .43, -.08), b = new T.PlaneGeometry(.5, .52).rotateY(-PI / 2).translate(-.03, .43, -.08); return [a, b]; })(), adM = bas('#fff', { map: adTex });
const cars = [], spare = { car: [], ad: [] };
function make(kind) {
  let c = spare[kind].pop(); if (!c) { c = new T.Group(); c.kind = kind; add(kind === 'ad' ? adGeo : geos[cars.length % geos.length], vc, 0, 0, 0, c); add(lights, lightM, 0, 0, 0, c); const g = glow('#ffe7a8', .55, .45); g.position.set(0, .16, .42); c.add(g); if (kind === 'ad') adPanel.forEach(p => add(p, adM, 0, 0, 0, c)); }
  if (kind === 'car') c.children[0].geometry = geos[Math.random() * geos.length | 0];
  Object.assign(c, { d: 0, v: 0, road: null, fly: null, hop: 0, gone: false }); c.scale.setScalar(.01); c.visible = true; world.add(c); cars.push(c); return c;
}
function retire(c) { c.visible = false; c.gone = true; world.remove(c); spare[c.kind].push(c); }
const gapAhead = c => { let g = 99; for (const o of cars) if (o !== c && !o.fly && o.d > c.d && (c.d < SPLIT || o.road === c.road) && (o.d < SPLIT || !c.road || o.road === c.road)) g = Math.min(g, o.d - c.d); return g; };
let spawn = 0, kick = 0, made = 0;
function drive(dt) {
  const m = s.mode, on = m === 'on', open = on || m === 'off';
  if ((spawn -= dt) < 0 && !cars.some(c => c.d < .8 && !c.fly) && cars.length < 26) {
    if (open || cars.filter(c => c.d < SPLIT && !c.fly).length < 5) { make((on || m === 'off') && ++made % 5 === 0 ? 'ad' : 'car'); }
    spawn = on ? .95 - Math.min(.55, s.down * .05) : .75;
  }
  for (const c of cars) {
    if (c.fly) { const f = c.fly; f.t += dt; f.v.y -= 9 * dt; c.position.addScaledVector(f.v, dt); c.rotation.x += 5 * dt; c.rotation.z += 3.5 * dt; if (f.t > 1.5) retire(c); continue; }
    let max = 2.1 + (on ? Math.min(1.2, s.down * .08) : 0); const g = gapAhead(c);
    if (!c.road && c.d >= SPLIT - .5) { if (on) c.road = ON; else if (m === 'off') c.road = OFF; else max = 0; }
    if (m === 'lost' && c.road === ON) max = Math.min(max, Math.max(0, (ON.len - 1.9 - c.d) * 2));
    max = Math.min(max, Math.max(0, (g - .74) * 4)); c.v += (max - c.v) * Math.min(1, dt * 7); if (g < .74) c.v = 0;
    const was = c.d; c.d += c.v * dt; const r = c.road || ON; r.at(c.d, c); c.position.y += .01;
    if (c.hop > 0) { c.hop -= dt; c.position.y += Math.sin(Math.max(0, c.hop) / .4 * PI) * .35; }
    c.scale.setScalar(Math.min(1, c.d * 2.5, r === OFF ? Math.max(.01, (r.len - c.d) * 2) : 1));
    if (c.kind === 'ad' && on && s.ads && was < KICK && c.d >= KICK) { c.fly = { t: 0, v: V(-1.6 - Math.random(), 4.6, 2.2) }; kick = .45; }
    if (c.d >= r.len) retire(c);
  }
  for (let i = cars.length; i--;) if (cars[i].gone) cars.splice(i, 1);
  kick = Math.max(0, kick - dt); plate.children[0].rotation.x = -Math.sin(kick / .45 * PI) * .9;
}
/* tap a car and it hops */
const ray = new T.Raycaster(); let yaw = -.12, yawTo = -.12, drag = null;
cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y0: yawTo, m: 0 }; cv.setPointerCapture(e.pointerId); });
cv.addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x; drag.m = Math.max(drag.m, Math.abs(dx)); yawTo = Math.max(-.85, Math.min(.45, drag.y0 + dx * .006)); });
cv.addEventListener('pointerup', e => {
  if (drag && drag.m < 8) { ray.setFromCamera(new T.Vector2(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2), cam); const h = ray.intersectObjects([...cars.map(c => c.children[0]), phone.children[0], srv.children[0]], false)[0]; if (h) { const o = h.object.parent; if (o === phone) core.main(); else if (o === srv) core.servers(); else o.hop = .4; } }
  drag = null;
});
cv.addEventListener('pointercancel', () => { drag = null; });

/* ---------- light ---------- */
S.add(new T.HemisphereLight('#9fc4b8', '#1a221f', 1.8)); const moon = new T.DirectionalLight('#dbe9dc', 1.7); moon.position.set(-4, 8, 6); S.add(moon);
const pitA = new T.PointLight('#ffd9a0', 0, 9, 1.4), pitB = new T.PointLight('#ffd9a0', 0, 9, 1.4); pitA.position.set(0, -1.2, 1.2); pitB.position.set(0, -3.6, 1.8); world.add(pitA, pitB);
const WARM = C('#ffd48c'), GOOD = C('#8affc0'), WAIT = C('#ffb43d'), BAD = C('#ff5a40'), DIM = C('#27332e'), tint = C('#fff'), col = C('#fff');
let k = 0, red = 1, warn = 0;
function size() {
  const w = innerWidth, h = innerHeight; R.setSize(w, h, false); cam.aspect = w / h;
  const side = matchMedia('(min-width: 760px), (orientation: landscape) and (max-height: 520px)').matches;
  const box = q => document.querySelector(q).getBoundingClientRect();
  const x0 = side ? 392 : 0, y0 = side ? 10 : box('#top').bottom - 8, y1 = side ? h - 10 : box('#bottom').top + 16;
  const rw = w - x0, rh = Math.max(160, y1 - y0), tan = Math.tan(cam.fov * PI / 360);
  size.d = Math.max((side ? 10.6 : 8.9) / (2 * tan * rh / h), 8.4 / (2 * tan * cam.aspect * rw / w));
  cam.setViewOffset(w, h, w / 2 - (x0 + w) / 2, h / 2 - (y0 + y1) / 2, w, h); cam.updateProjectionMatrix();
}
addEventListener('resize', size); const fit = new ResizeObserver(size); fit.observe(document.querySelector('#top')); fit.observe(document.querySelector('#bottom')); size();
const repaint = () => { face.redraw(); name.redraw(); }; core.on('mode', repaint); core.on('pick', repaint); repaint();
core.loop((dt, t) => {
  const m = s.mode, on = m === 'on', busy = m === 'connecting', ease = x => 1 - Math.exp(-dt * x);
  k += ((on ? 1 : busy ? .25 + .5 * s.p : m === 'lost' ? .28 : .07) - k) * ease(3); red += ((m === 'off' ? 1 : .35) - red) * ease(3); warn += ((m === 'lost' ? 1 : 0) - warn) * ease(4);
  const pulse = .6 + .4 * Math.sin(t * 5);
  tint.copy(DIM).lerp(WARM, k).lerp(BAD, warn * .35 * pulse); wall.material.color.copy(tint); pitA.intensity = pitB.intensity = 26 * k; pitA.color.copy(WARM).lerp(BAD, warn * .7); pitB.color.copy(pitA.color);
  strip.color.copy(on ? GOOD : busy ? WAIT : BAD); if (m === 'lost') strip.color.multiplyScalar(.35 + .65 * pulse);
  const f = on || m === 'lost' ? 1 : busy ? s.p : 0; strips.forEach(q => q.geometry.setDrawRange(0, Math.floor((helix.length - 1) * f) * 24));
  leds.forEach((l, i) => l.material.color.copy(on ? GOOD : m === 'lost' ? BAD : busy ? WAIT : DIM).multiplyScalar(m === 'off' ? 1 : Math.sin(t * l.f + i) > -.2 ? 1 : .2));
  sign.material.color.setScalar(on ? 1 : m === 'lost' ? .3 : .55); beacon.material.opacity += ((on ? .8 : 0) - beacon.material.opacity) * ease(4);
  boom.rotation.z += ((m === 'off' ? 1.35 : 0) - boom.rotation.z) * ease(6);
  spies.forEach((q, i) => { let tgt = null; if (m === 'off') { let b = 9; for (const c of cars) { if (c.fly) continue; const d = Math.hypot(c.position.x - q.g.position.x, c.position.z - q.g.position.z); if (d > .4 && d < b) { b = d; tgt = c.position; } } } col.set(0); _t.set(q.ph + Math.sin(t * .7 + i * 2) * 1.6, 0, -2.2 + Math.cos(t * .5 + i)); q.look.lerp(tgt || _t, ease(tgt ? 5 : 2)); q.g.lookAt(world.localToWorld(_t.copy(q.look))); q.cone.material.opacity = .05 + .15 * red; });
  drive(dt);
  yaw += (yawTo - yaw) * ease(8); const y = yaw + (core.still ? 0 : Math.sin(t * .25) * .04), el = .52, d = size.d; const c = V(.1, -2.25, .5);
  cam.position.set(c.x + Math.sin(y) * Math.cos(el) * d, c.y + Math.sin(el) * d, c.z + Math.cos(y) * Math.cos(el) * d); cam.lookAt(c); cam.near = d - 9; cam.far = d + 12; cam.updateProjectionMatrix();
  R.render(S, cam);
});
}
