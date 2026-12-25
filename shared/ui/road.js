/* Road: cars are your traffic. In the open they pass under cameras; connected, they take the underpass.
   Your own car jumps out of the phone and races down, and the camera goes where you are looking. */
import * as T from './vendor/three.module.min.js';
export function road(core) {
const { s } = core, still = core.still, V = (x, y, z) => new T.Vector3(x, y, z), C = c => new T.Color(c), PI = Math.PI;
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
    P.push(...g.attributes.position.array); N.push(...g.attributes.normal.array); if (g.attributes.color) { K.push(...g.attributes.color.array); continue; } const c = C(col);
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

/** A damped spring: set `to`, read `x`. `k` is how stiff, `z` how damped (1 does not overshoot). */
class Spring { constructor(x, k = 90, z = 1) { this.x = this.to = x; this.v = 0; this.k = k; this.z = z; }
  step(dt) { if (still) { this.x = this.to; this.v = 0; return this.x; } const c = 2 * this.z * Math.sqrt(this.k); for (let i = 0; i < 4; i++) { this.v += ((this.to - this.x) * this.k - this.v * c) * dt / 4; this.x += this.v * dt / 4; } return this.x; } }

/* ---------- the block of ground with the shaft cut into it ---------- */
const sh = new T.Shape(); sh.moveTo(-W, -D); sh.lineTo(W, -D); sh.lineTo(W, F); sh.lineTo(PR, F); sh.lineTo(PR, CZ); sh.absarc(0, CZ, PR, 0, PI, true); sh.lineTo(-PR, F); sh.lineTo(-W, F);
const earth = new T.ExtrudeGeometry(sh, { depth: H, bevelEnabled: false, steps: 1, curveSegments: 40 }); earth.rotateX(PI / 2);
const strata = paint(8, 512, (g, w, h) => { let y = 0; for (const [c, d] of [['#2b3a2c', 26], ['#1e2b25', 90], ['#263129', 60], ['#1a2521', 120], ['#222d28', 40], ['#151e1b', 200]]) { g.fillStyle = c; g.fillRect(0, y, w, d); y += d; } });
{ const u = earth.attributes.uv, p = earth.attributes.position; for (let i = 0; i < u.count; i++) u.setXY(i, .5, 1 + p.getY(i) / H); }
const earth3 = add(earth, [lam('#1f3229'), lam('#fff', { map: strata })]);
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
const _t = V(0, 0, 0), _c = V(0, 0, 0), ON = track([...pre, ...helix.slice(1)]), OFF = track([...pre, ...offTail.slice(1)]), SPLIT = track(pre).len;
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
const strip = bas('#fff', { side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), stripDark = bas('#2c3833', { side: T.DoubleSide }), strips = [], pulses = [], pulseM = bas('#f4fff8', { side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }); let runT = 0;
for (const [a, b] of [[-.4, -.33], [.33, .4]]) { const g = ribbon(helix, a, b, -.1, .06); add(g, stripDark); const m = add(g.clone(), strip); strips.push(m); pulses.push(add(g.clone(), pulseM)); }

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
const srv = new T.Group(), roofM = lam('#3f8f7c'); srv.position.set(HR, -H, 3.35); world.add(srv);
add(merge([[slab(1.75, 1.15, .75, .1), '#4b5a53', 0, .6, 0], [box(.3, .22, .3), '#65766d', -.6, 1.35, 0], [cyl(.02, .02, .6, 6), '#9aa99f', .62, 1.55, 0], ...[0, 1, 2].map(i => [slab(1.45, .16, .04, .05), '#26312c', 0, .26 + i * .2, .385])]), vc, 0, 0, 0, srv); add(slab(1.9, .13, .9, .05), roofM, 0, 1.2, 0, srv);
const leds = []; for (let r = 0; r < 3; r++) for (let i = 0; i < 6; i++) { const m = add(new T.SphereGeometry(.035, 8, 6), bas('#333'), -.6 + i * .15, .26 + r * .2, .42, srv); m.f = 2 + Math.random() * 7; leds.push(m); }
const sign = add(new T.PlaneGeometry(1.5, .47), bas('#fff', { map: name, transparent: true }), 0, .98, .47, srv);
const beacon = glow('#7dffb8', 1.3, 0); beacon.position.set(.62, 1.86, 0); srv.add(beacon);
const toys = [], winM = bas('#fff', { vertexColors: true });
{ const parts = [], win = []; for (const [x, z, w, h, c] of [[2.75, -1.35, .7, 1.7, '#2e3d38'], [3.2, -.5, .55, 1.15, '#35443e'], [2.6, -.35, .5, .8, '#293732'], [3.05, .5, .75, 1.4, '#31403a'], [2.75, 1.45, .55, .65, '#2b3934'], [3.25, 1.75, .45, 1, '#35443e']]) { parts.push([slab(w, h, w * .8, .04, .02), c, x, h / 2, z]); for (let y = .2; y < h - .12; y += .21) for (let i = -1; i < 2; i++) if (Math.random() < .5) win.push([new T.PlaneGeometry(.08, .1), Math.random() < .7 ? '#b98f4a' : '#7d9a8c', x + i * w * .27, y, z + w * .4 + .006]); }
  add(merge(win), winM); parts.forEach(([g, c, x, y, z]) => { const h = y; const o = add(merge([[g, c, 0, h, 0]]), vc, x, 0, z); toys.push(o); });
  for (const [x, z, k] of [[-3.2, -3, .8], [-3.35, -2.2, .6], [-2.35, -1.1, .55], [.6, -3.05, .7], [1.4, -3.05, .5], [2.45, .95, .5], [-3.35, .6, .6]])
    toys.push(add(merge([[new T.SphereGeometry(.24 * k, 10, 8), '#2f5a45', 0, .42 * k, 0], [new T.SphereGeometry(.17 * k, 10, 8), '#3a6b52', .05, .66 * k, .03], [cyl(.04 * k, .05 * k, .3 * k, 6), '#4a3b2c', 0, .12 * k, 0]]), vc, x, 0, z));
  toys.forEach(o => { o.wob = new Spring(1, 260, .16); }); }
const spies = [[-3.3, -1.55, 1.5], [-.55, -3.12, 1.25], [1.75, -3.1, 1.6]].map(([x, z, h]) => {
  add(cyl(.03, .045, h, 8), lam('#56635d'), x, h / 2, z); const g = new T.Group(); g.position.set(x, h, z); world.add(g);
  add(merge([[box(.24, .2, .42), '#aab4ad', 0, 0, .06], [cyl(.1, .1, .1, 16), '#1d2422', 0, 0, .3, 0, PI / 2], [box(.28, .04, .5), '#7d8a83', 0, .12, .1]]), vc, 0, 0, 0, g);
  const eye = add(new T.SphereGeometry(.07, 12, 8), bas('#ff5a40'), 0, 0, .34, g), cone = new T.Mesh(new T.ConeGeometry(.55, 2.3, 24, 1, true).rotateX(-PI / 2).translate(0, 0, 1.45), bas('#ff5a40', { transparent: true, opacity: .16, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending })); g.add(cone); const gl = glow('#ff5a40', .6, .8); gl.position.z = .36; g.add(gl);
  return { g, cone, eye, gl, look: V(x, 0, z + 1), ph: x, up: new Spring(1, 130, .3), spin: new Spring(0, 60, .35), body: g.children[0] };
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
const racer = c => merge([[shape([[-.32, .08], [.36, .08], [.34, .13], [.08, .2], [-.32, .22]], .36), c], [shape([[-.16, .2], [.08, .2], [-.02, .3], [-.12, .3]], .2), '#1a2a2a'], [box(.42, .03, .1), '#f3efe0', 0, .36, -.29], [box(.03, .14, .06), '#1d2422', -.14, .28, -.29], [box(.03, .14, .06), '#1d2422', .14, .28, -.29], [box(.1, .012, .66), '#f3efe0', 0, .235, 0], ...wheels(.2, -.2, .085)]);
const taxi = () => merge([[hatch('#f0b52c'), '#fff'], [box(.2, .08, .1), '#fff3c9', 0, .47, -.07]]);
const cream = () => merge([[van('#f0a3b4'), '#fff'], [new T.ConeGeometry(.07, .2, 12).rotateX(PI), '#d79a55', 0, .54, -.1], [new T.SphereGeometry(.085, 12, 8), '#fff6e4', 0, .67, -.1], [box(.42, .05, .5), '#fff6e4', 0, .2, -.02]]);
const MINE = { hatch: () => hatch('#ff7a4d'), van: () => van('#4fb7b0'), beetle: () => beetle('#b7d63f'), taxi, cream, racer: () => racer('#ef4a3c') };
const adGeo = merge([[box(.36, .16, .2), '#b14a8c', 0, .2, .2], [box(.38, .06, .62), '#3b2a38', 0, .12, 0], [box(.05, .62, .5), '#3b2a38', 0, .42, -.08], ...wheels(.19, -.17)]);
const adTex = paint(256, 256, g => { g.fillStyle = '#f05fae'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#ffe069'; g.lineWidth = 16; g.setLineDash([22, 14]); g.strokeRect(18, 18, 220, 220); g.fillStyle = '#ffe069'; g.font = '900 130px Overpass, sans-serif'; g.textAlign = 'center'; g.fillText('AD', 128, 175); });
const adPanel = (() => { const a = new T.PlaneGeometry(.5, .52).rotateY(PI / 2).translate(.03, .43, -.08), b = new T.PlaneGeometry(.5, .52).rotateY(-PI / 2).translate(-.03, .43, -.08); return [a, b]; })(), adM = bas('#fff', { map: adTex });
let mineGeo = MINE[s.car](), shown = 0;
const cars = [], spare = { car: [], ad: [] };
function make(kind) {
  let c = spare[kind].pop(); if (!c) { c = new T.Group(); c.kind = kind; add(kind === 'ad' ? adGeo : geos[cars.length % geos.length], vc, 0, 0, 0, c); add(lights, lightM, 0, 0, 0, c); const g = glow('#ffe7a8', .55, .45); g.position.set(0, .16, .42); c.add(g); if (kind === 'ad') adPanel.forEach(p => add(p, adM, 0, 0, 0, c)); }
  if (kind === 'car') c.children[0].geometry = ++shown % 7 === 0 ? mineGeo : geos[Math.random() * geos.length | 0];
  Object.assign(c, { d: 0, v: 0, road: null, fly: null, hop: 0, gone: false }); c.scale.setScalar(.01); c.visible = true; world.add(c); cars.push(c); return c;
}
function retire(c) { c.visible = false; c.gone = true; world.remove(c); spare[c.kind].push(c); }
const gapAhead = c => { let g = 99; for (const o of cars) if (o !== c && !o.fly && o.d > c.d && (c.d < SPLIT || o.road === c.road) && (o.d < SPLIT || !c.road || o.road === c.road)) g = Math.min(g, o.d - c.d); return g; };
let spawn = 0, kick = 0, made = 0;

/* ---------- your own car: phone, jump, spiral, server ---------- */
const lead = new T.Group(); lead.visible = false; world.add(lead);
const leadBody = add(mineGeo, vc, 0, 0, 0, lead); add(lights, lightM, 0, 0, 0, lead); { const g = glow('#ffe7a8', 1, .8); g.position.set(0, .16, .45); lead.add(g); }
const run = { on: '', t: 0, d: 0, v: V(0, 0, 0) }, DOOR = SPLIT + .9, END = ON.len - 1.15, from = V(-2.75, .95, 1.95), land = new T.Object3D(); ON.at(DOOR, land);
function leave() { if (still) return; Object.assign(run, { on: 'jump', t: 0, d: DOOR }); lead.visible = true; phoneHop.v = 9; puff(from, 14, 2.2, .5); }
function follow(dt) {
  if (run.on === 'jump') { const u = Math.min(1, (run.t += dt) / .62); lead.position.lerpVectors(from, land.position, u); lead.position.y += Math.sin(u * PI) * 1.7; lead.rotation.set(-Math.cos(u * PI) * .7, 2.3 + (land.rotation.y - 2.3) * u + u * 2 * PI, 0); lead.scale.setScalar(.3 + 1.2 * Math.min(1, u * 1.6)); if (u === 1) { run.on = 'race'; puff(land.position, 16, 2, .7); shake.v += 1.6; } return; }
  if (run.on === 'race') {
    const home = s.mode === 'on', to = home ? END : DOOR + (END - 1.5 - DOOR) * s.p;
    const v = home ? Math.max(16, (END - run.d) * 4) : Math.min(15, Math.max(0, (to - run.d) * 5)); run.d = Math.min(home ? END : 1e3, run.d + v * dt); ON.at(run.d, lead); lead.position.y += .02; lead.scale.setScalar(1.35);
    if (home && run.d >= END) { run.on = ''; lead.visible = false; celebrate(); } return; }
  if (run.on === 'out') { run.t += dt; run.v.y -= 9 * dt; lead.position.addScaledVector(run.v, dt); lead.rotation.x += 6 * dt; lead.rotation.z += 4 * dt; if (run.t > 1.3) { run.on = ''; lead.visible = false; } }
}
/* bits of coloured card, thrown from a spot */
const N = 170, bits = new T.InstancedMesh(box(.1, .015, .15), new T.MeshLambertMaterial({ color: '#fff' }), N), bit = Array.from({ length: N }, () => ({ p: V(0, 0, 0), v: V(0, 0, 0), r: V(0, 0, 0), t: 0, l: 1, z: 1 })), mat = new T.Object3D(); let nextBit = 0, flying = 0;
const PAPER = ['#ff7a4d', '#ffcf5a', '#8affc0', '#4fb7b0', '#f0a3b4', '#f3efe0'].map(C); bits.frustumCulled = false; bits.visible = false; for (let i = 0; i < N; i++) bits.setColorAt(i, PAPER[i % 6]); world.add(bits);
function puff(at, n, up, wide, life = .7, z = .7) { if (still) return; for (let i = 0; i < n; i++) { const b = bit[nextBit = (nextBit + 1) % N], a = Math.random() * 7; b.p.copy(at); b.v.set(Math.cos(a) * wide * (1 + Math.random()), up * (.5 + Math.random() * .7), Math.sin(a) * wide * (1 + Math.random())); b.r.set(a, a * 2, a * 3); b.t = 0; b.l = life * (.7 + Math.random() * .6); b.z = z * (.7 + Math.random() * .6); } flying = Math.max(flying, life * 1.4); core.wake(life + .3); }
function flutter(dt) { bits.visible = flying > 0; if (!bits.visible) return; flying -= dt; bit.forEach((b, i) => { b.t += dt; b.v.y -= 6.5 * dt; b.v.multiplyScalar(1 - 1.1 * dt); b.p.addScaledVector(b.v, dt); mat.position.copy(b.p); mat.rotation.set(b.r.x + b.t * 9, b.r.y + b.t * 5, b.r.z); mat.scale.setScalar(b.t < b.l ? b.z * Math.min(1, (b.l - b.t) * 4) : 0); mat.updateMatrix(); bits.setMatrixAt(i, mat.matrix); }); bits.instanceMatrix.needsUpdate = true; }
/* rings of light that climb the shaft and spread over the ground */
const rings = [0, .16, .32].map(w => { const m = add(new T.TorusGeometry(1, .035, 6, 60).rotateX(PI / 2), bas('#b9ffdc', { transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false }), 0, -H, CZ); m.visible = false; m.wait = w; return m; }); let ringT = 9;
function climb(dt) { ringT += dt; for (const m of rings) { const u = (ringT - m.wait) / .75; m.visible = u > 0 && u < 1.7; if (!m.visible) continue; const c = Math.min(1, u), o = Math.max(0, u - 1) / .7; m.position.y = -H + (H + .12) * c * c * (3 - 2 * c); m.scale.setScalar((PR - .12) * (1 + o * 1.1)); m.material.opacity = (u < 1 ? .9 : .9 * (1 - o)); } }
const bump = new Spring(0, 240, .2), shake = new Spring(0, 200, .3), phoneHop = new Spring(0, 260, .22), rise = new Spring(1, 120, .42); let flash = 0, party = 0;
function celebrate() { ringT = 0; flash = 1; party = .55; bump.v = -9; shake.v -= 3.2; core.arrived(); puff(V(HR, -H + 1.5, 3.3), 46, 5, 1.1, 1.3, 1); setTimeout(() => s.mode === 'on' && puff(V(0, .1, CZ), 90, 6.5, 1.5, 1.7, 1.15), still ? 0 : 560); core.wake(3.4); }
core.on('mode', m => {
  core.wake(2);
  if (m === 'connecting') { drain = 0; leave(); }
  else if (m === 'on') { drain = 0; if (run.on !== 'race' && run.on !== 'jump') celebrate(); }
  else if (m === 'off') { drain = .001; shake.v += 2; spies.forEach((q, i) => setTimeout(() => { q.spin.v = 9; }, 160 * i)); if (run.on) { Object.assign(run, { on: 'out', t: 0 }); run.v.set(-1.5, 5, 3); } }
  else { shake.v += 3; }
});
let drain = 1;
core.on('pick', () => { if (still) return paintSrv(); rise.to = 0; rise.k = 420; rise.z = 1; core.wake(1.4); setTimeout(() => { paintSrv(); rise.to = 1; rise.k = 150; rise.z = .34; rise.v = 4; puff(V(HR, -H + .2, 3.6), 22, 2.4, 1.3); }, 230); });
const paintSrv = () => { name.redraw(); roofM.color.set(core.cur().color); };
core.on('car', () => { mineGeo = MINE[s.car](); leadBody.geometry = mineGeo; show.children[0].geometry = mineGeo; showHop.v = 7; puff(V(-.65, -H + .3, 1.7), 18, 3, .9); });
core.on('ads', () => { kick = .45; const f = V(0, .3, 0).add(plate.position); s.ads ? puff(f, 20, 3, .8) : puff(f, 6, 1.4, .5); core.wake(1); });
core.on('press', () => { shake.v -= 1.3; core.wake(.6); });
/* the garage: your car on a turning plate at the bottom of the shaft */
const show = new T.Group(), showHop = new Spring(0, 220, .25), showIn = new Spring(0, 120, .5); add(mineGeo, vc, 0, .06, 0, show); add(lights, lightM, 0, .06, 0, show); add(cyl(.52, .55, .06, 40), lam('#33433c'), 0, .03, 0, show); add(new T.TorusGeometry(.53, .018, 6, 48).rotateX(PI / 2), bas('#ffcf5a'), 0, .06, 0, show); show.position.set(-.65, -H + .02, 1.7); show.visible = false; world.add(show);

function drive(dt) {
  const m = s.mode, on = m === 'on', open = on || m === 'off';
  if ((spawn -= dt) < 0 && !cars.some(c => c.d < .8 && !c.fly) && cars.length < 26) {
    if (open || cars.filter(c => c.d < SPLIT && !c.fly).length < 5) { make((on || m === 'off') && ++made % 5 === 0 ? 'ad' : 'car'); }
    spawn = on ? .95 - Math.min(.55, s.down * .05) : .75;
  }
  for (const c of cars) {
    if (c.fly) { const f = c.fly; f.t += dt; f.v.y -= 9 * dt; c.position.addScaledVector(f.v, dt); c.rotation.x += 5 * dt; c.rotation.z += 3.5 * dt; if (f.t > 1.5) retire(c); continue; }
    let max = (still ? 1.2 : 2.1) + (on ? Math.min(1.2, s.down * .08) : 0); const g = gapAhead(c);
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
  if (drag && drag.m < 8) { ray.setFromCamera(new T.Vector2(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2), cam); const h = ray.intersectObjects([...cars.map(c => c.children[0]), phone.children[0], srv.children[0], srv.children[1], ...toys, ...spies.map(q => q.body), earth3], false)[0]; if (h) { const o = h.object.parent, spy = spies.find(q => q.g === o); core.tapped(); core.wake(1);
    if (o === phone) { phoneHop.v = 7; core.main(); } else if (o === srv) { bump.v = -7; core.servers(); } else if (spy) { spy.spin.v = 26; puff(o.position, 8, 2, .6); } else if (toys.includes(h.object)) { h.object.wob.v = -9; puff(V(h.object.position.x, .9, h.object.position.z), 7, 1.6, .5); }
    else if (h.object === earth3) { puff(world.worldToLocal(h.point.clone()), 6, 1.6, .5); shake.v -= .7; } else if (o.kind === 'ad') { o.fly = { t: 0, v: V(-1 + Math.random() * 2, 5, 2) }; puff(o.position, 16, 3, .8); } else { o.hop = .4; puff(o.position, 7, 1.8, .5); } } }
  drag = null;
});
cv.addEventListener('pointercancel', () => { drag = null; });

/* ---------- light ---------- */
S.add(new T.HemisphereLight('#9fc4b8', '#1a221f', 1.8)); const moon = new T.DirectionalLight('#dbe9dc', 1.7); moon.position.set(-4, 8, 6); S.add(moon);
const pitA = new T.PointLight('#ffd9a0', 0, 9, 1.4), pitB = new T.PointLight('#ffd9a0', 0, 9, 1.4); pitA.position.set(0, -1.2, 1.2); pitB.position.set(0, -3.6, 1.8); world.add(pitA, pitB);
const WARM = C('#ffd48c'), GOOD = C('#8affc0'), WAIT = C('#ffb43d'), BAD = C('#ff5a40'), DIM = C('#27332e'), tint = C('#fff'), col = C('#fff');
let k = 0, red = 1, warn = 0;
/* Where the picture may be: between the sign and whatever is open below it. It glides when that changes. */
const top0 = new Spring(0, 110, 1), low = new Spring(0, 110, .82); let side = false, w = 1, h = 1, x0 = 0;
function size() {
  if (w !== innerWidth || h !== innerHeight) { w = innerWidth; h = innerHeight; R.setSize(w, h, false); cam.aspect = w / h; size.cut = true; }
  side = matchMedia('(min-width: 760px), (orientation: landscape) and (max-height: 520px)').matches; x0 = side ? 392 : 0;
  top0.to = side ? 10 : core.box('#top').bottom - 8; low.to = side ? h - 10 : core.floor() + 14;
  if (size.cut) { top0.x = top0.to; low.x = low.to; size.cut = false; } core.wake(.8);
}
function reach() { const rw = w - x0, rh = Math.max(110, low.x - top0.x), tan = Math.tan(cam.fov * PI / 360); cam.setViewOffset(w, h, w / 2 - (x0 + w) / 2, h / 2 - (top0.x + low.x) / 2, w, h); return Math.max((side ? 10.6 : 8.9) / (2 * tan * rh / h), 8.4 / (2 * tan * cam.aspect * rw / w)); }
addEventListener('resize', size); core.on('space', size); const fit = new ResizeObserver(size); fit.observe(document.querySelector('#top')); fit.observe(document.querySelector('#bottom')); size();
/* Shots: where to look (x, y, z), how near, how high, how far round. */
const SHOT = { home: [.1, -2.25, .5, 1, .52, 0], servers: [1.3, -3.95, 2.9, .5, .3, .2], exceptions: [-.3, -.1, -1.7, .43, .66, .1], settings: [.1, -1.7, .2, .8, .62, -.35], garage: [-.6, -4.5, 1.7, .33, .3, .1], arrive: [1.2, -3.7, 2.4, .55, .34, .3] };
const eye = SHOT.home.map(x => new Spring(x, 34, .9));
function aim(dt) {
  let a = SHOT[core.view()] || SHOT.home, stiff = 38, damp = .88;
  if (a === SHOT.home && !still) { if (party > 0) { party -= dt; a = SHOT.arrive; stiff = 60; if (party <= 0) eye[3].v += 1.2; } else if (run.on === 'race' || run.on === 'jump') { const q = lead.position; a = [q.x * .45, q.y * .8 - .5, q.z * .4 + .3, .6, .42, .28 * Math.sin(run.d * .16)]; stiff = 46; damp = .95; } else { stiff = 20; damp = .62; } }
  eye.forEach((e, i) => { e.to = i === 3 && side && a[3] < .9 && core.view() !== 'home' ? a[3] * 1.5 : a[i]; e.k = stiff; e.z = damp; e.step(dt); });
}
core.on('mode', () => face.redraw()); face.redraw(); paintSrv();
core.loop((dt, t) => {
  const m = s.mode, on = m === 'on', busy = m === 'connecting', ease = x => 1 - Math.exp(-dt * x);
  k += ((on ? 1 : busy ? .25 + .5 * s.p : m === 'lost' ? .28 : .07) - k) * ease(3); red += ((m === 'off' ? 1 : .35) - red) * ease(3); warn += ((m === 'lost' ? 1 : 0) - warn) * ease(4);
  const pulse = .6 + .4 * Math.sin(t * 5);
  tint.copy(DIM).lerp(WARM, k).lerp(BAD, warn * .35 * pulse); wall.material.color.copy(tint); pitA.intensity = pitB.intensity = 26 * k; pitA.color.copy(WARM).lerp(BAD, warn * .7); pitB.color.copy(pitA.color);
  strip.color.copy(on ? GOOD : busy ? WAIT : BAD); if (m === 'off') strip.color.copy(GOOD); if (m === 'lost') strip.color.multiplyScalar(.35 + .65 * pulse);
  const n1 = helix.length - 1, f = on || m === 'lost' ? 1 : busy ? (still ? s.p : Math.max(0, (run.d - SPLIT) / (ON.len - SPLIT))) : 0; if (drain > 0 && drain < 1) drain = Math.min(1, drain + dt * 1.7);
  const a0 = m === 'off' ? Math.floor(n1 * drain) : 0; strips.forEach(q => q.geometry.setDrawRange(a0 * 24, Math.max(0, Math.floor(n1 * (m === 'off' ? 1 : f)) - a0) * 24));
  flash = Math.max(0, flash - dt * .9); strip.color.lerp(PAPER[5], flash); runT = (runT + dt * .55) % 1.25; pulses.forEach(q => { q.visible = on && !still; q.geometry.setDrawRange(Math.floor(n1 * Math.max(0, runT - .09)) * 24, Math.floor(n1 * Math.max(0, Math.min(1, runT) - Math.max(0, runT - .09))) * 24); });
  leds.forEach((l, i) => l.material.color.copy(on ? GOOD : m === 'lost' ? BAD : busy ? WAIT : DIM).multiplyScalar(m === 'off' ? 1 : Math.sin(t * l.f + i) > -.2 ? 1 : .2));
  sign.material.color.setScalar(on ? 1 : m === 'lost' ? .3 : .55); beacon.material.opacity += ((on ? .8 : 0) - beacon.material.opacity) * ease(4);
  boom.rotation.z += ((m === 'off' ? 1.35 : 0) - boom.rotation.z) * ease(6);
  spies.forEach((q, i) => { let tgt = null; if (m === 'off') { let b = 9; for (const c of cars) { if (c.fly) continue; const d = Math.hypot(c.position.x - q.g.position.x, c.position.z - q.g.position.z); if (d > .4 && d < b) { b = d; tgt = c.position; } } } col.set(0); _t.set(q.ph + Math.sin(t * .7 + i * 2) * 1.6, 0, -2.2 + Math.cos(t * .5 + i)); q.look.lerp(tgt || _t, ease(tgt ? 5 : 2)); q.g.lookAt(world.localToWorld(_t.copy(q.look))); q.up.to = on ? 0 : 1; const up = q.up.step(dt); q.spin.step(dt); q.g.rotateX((1 - up) * .75); q.g.rotateY(q.spin.x); q.cone.material.opacity = Math.max(0, up) * (.05 + .15 * red); q.eye.material.color.copy(DIM).lerp(BAD, Math.max(0, Math.min(1, up))); q.gl.material.opacity = Math.max(0, up) * .8; });
  toys.forEach(o => { const y = o.wob.step(dt); o.scale.set(2 - y, y, 2 - y); }); winM.color.setScalar(1 + .7 * flash);
  const b = bump.step(dt), up = Math.max(.001, rise.step(dt)); srv.scale.set((1 - b * .35) * (.4 + .6 * up), Math.max(.001, up * (1 + b * .6)), (1 - b * .35) * (.4 + .6 * up));
  phone.position.y = Math.max(0, phoneHop.step(dt)) * .8; phone.scale.set(1 - phoneHop.x * .12, 1 + phoneHop.x * .2, 1); world.position.y = shake.step(dt) * .35;
  showIn.to = core.view() === 'garage' ? 1 : 0; const si = showIn.step(dt); show.visible = si > .02; if (show.visible) { show.scale.setScalar(Math.max(.01, si) * 1.75); show.rotation.y += dt * (still ? 0 : .9); show.children[0].position.y = show.children[1].position.y = .06 + Math.abs(showHop.step(dt)) * .5; pitB.intensity = Math.max(pitB.intensity, 26 * si); }
  follow(dt); climb(dt); flutter(dt);
  drive(dt);
  yaw += (yawTo - yaw) * ease(8); top0.step(dt); low.step(dt); aim(dt); const [ex, ey, ez, zoom, el, turn] = eye.map(e => e.x), y = yaw + turn + (still ? 0 : Math.sin(t * .25) * .04), d = reach() * zoom, c = _c.set(ex, ey, ez);
  cam.position.set(c.x + Math.sin(y) * Math.cos(el) * d, c.y + Math.sin(el) * d, c.z + Math.cos(y) * Math.cos(el) * d); cam.lookAt(c); cam.near = Math.max(.5, d - 10); cam.far = d + 16; cam.updateProjectionMatrix();
  R.render(S, cam);
});
}
