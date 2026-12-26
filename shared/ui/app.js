// The Road look, shared by the Android and the Linux app. It draws what the host
// (host-android.js or host-linux.js) says is true and tells it what was tapped.
// Server, app and program names come from outside, so they only ever go in as text.

const $ = (q, n = document) => n.querySelector(q), $$ = (q, n = document) => [...n.querySelectorAll(q)];
const el = (tag, cls, words) => { const n = document.createElement(tag); if (cls) n.className = cls; if (words !== undefined) n.textContent = words; return n; };
const text = (node, words) => { if (node.textContent !== words) node.textContent = words; };
const still = matchMedia("(prefers-reduced-motion: reduce)").matches, SPRING = getComputedStyle(document.documentElement).getPropertyValue("--spring").trim();
const ease = CSS.supports("transition-timing-function", SPRING) ? SPRING : "cubic-bezier(.3,1.5,.5,1)", wait = (ms) => new Promise((r) => setTimeout(r, still ? 0 : ms));
const play = (n, frames, ms = 600, o = {}) => n.animate(frames, { duration: still ? 1 : ms, easing: ease, fill: "backwards", ...o });
const buzz = (p) => { try { navigator.vibrate?.(p); } catch { /* some browsers say no */ } };
const size = (b) => (b < 1e3 ? `${Math.round(b)} B` : b < 1e6 ? `${(b / 1e3).toFixed(0)} kB` : b < 1e9 ? `${(b / 1e6).toFixed(1)} MB` : `${(b / 1e9).toFixed(2)} GB`);
const clock = (s) => `${s >= 3600 ? Math.floor(s / 3600) + ":" : ""}${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

const DNS = { "1.1.1.1": "Cloudflare", "1.0.0.1": "Cloudflare, second", "8.8.8.8": "Google", "94.140.14.14": "AdGuard", own: "My own" };
const COLORS = ["#3f8f7c", "#c98a2c", "#8f6cc0", "#c4573f", "#4b86b8"];
const BOXCAR = "com.boxcar.app";

let host = null, view = null, sample = null, rates = [0, 0], total = 0;

/* ---------- what the scene reads ---------- */

/** `mode` is off, connecting, on or lost; `p` is how far connecting looks to be, 0 to 1. */
const S = { mode: "off", p: 0, down: 0, server: "", color: COLORS[0], ads: true, car: "hatch" };
const hear = {}, say = (e, x) => (hear[e] || []).forEach((f) => f(x));
let sheet = null, fastUntil = 0;
export const core = {
  s: S,
  still,
  on: (e, f) => (hear[e] ||= []).push(f),
  cur: () => ({ n: S.server || "Your server", color: S.color }),
  view: () => sheet?.id || "home",
  // Tapping the toy phone only ever connects: a stray tap must not open the way out.
  main: () => S.mode === "off" && view && !view.setup && go(true),
  servers: () => open($("#servers")),
  tapped: () => buzz(6),
  wake: (s) => { fastUntil = Math.max(fastUntil, performance.now() + s * 1000); },
  arrived: () => { buzz([20, 40, 60]); play($("#go"), [{ transform: "scale(1.05)" }, { transform: "none" }], 700); play($("#sign"), [{ transform: "translateY(9px) scale(1.05)" }, { transform: "none" }], 800); },
  box: (q) => $(q).getBoundingClientRect(),
  floor: () => { const r = $("#bottom").getBoundingClientRect(); if (!sheet) return r.top + (S.mode === "off" || S.mode === "connecting" ? 50 : 0); return innerHeight - $(".body", sheet).offsetHeight - 34; },
  loop(draw) { drawScene = draw; },
};

/* ---------- one clock: 60 pictures a second while something moves, 30 otherwise, none when hidden ---------- */
let last = 0, seconds = 0, drawScene = () => {};
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden || now - last < (now < fastUntil ? 13 : 31)) return;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  seconds += dt;
  if (S.mode === "connecting") S.p = Math.min(0.92, S.p + dt / 3.4);
  carStep(dt);
  needle(dt);
  drawScene(dt, seconds);
}

/* ---------- cars seen from the side ---------- */
// name, protected days that open it, colour
const CARS = { hatch: ["Hatchback", 0, "#ff7a4d"], van: ["Van", 0, "#4fb7b0"], beetle: ["Beetle", 3, "#b7d63f"], taxi: ["Taxi", 5, "#f0b52c"], cream: ["Ice cream", 7, "#f0a3b4"], racer: ["Racer", 14, "#ef4a3c"] };
const glass = "#13211e", HATCH = "M8 44V29Q8 24 14 23L27 21 41 9Q44 6 49 6H75Q80 6 84 10L96 23 109 27Q114 29 114 35V44Z", VAN = "M8 44V13Q8 7 14 7H80Q87 7 91 13L102 27 110 31Q114 33 114 38V44Z";
const ART = {
  hatch: (c) => `<path fill="${c}" d="${HATCH}"/><path fill="${glass}" d="M35 22 46 12H58V22ZM63 12H76L87 22H63Z"/>`,
  van: (c) => `<path fill="${c}" d="${VAN}"/><path fill="${glass}" d="M66 13H79L92 28H66Z"/><path fill="#fff3" d="M14 15H58V30H14Z"/>`,
  beetle: (c) => `<path fill="${c}" d="M6 44Q6 28 26 25 38 5 62 5 84 5 94 25 114 28 114 44Z"/><path fill="${glass}" d="M37 23Q43 11 58 11V23ZM63 11Q78 12 86 23H63Z"/>`,
  taxi: (c) => `<path fill="#fff3c9" d="M52 0H72V8H52Z"/>${ART.hatch(c)}<path fill="#1d2422" d="M12 31H22V36H12ZM32 31H42V36H32ZM52 31H62V36H52ZM72 31H82V36H72ZM92 31H102V36H92Z"/>`,
  cream: (c) => `<path fill="#d79a55" d="M28 -8H44L36 9Z"/><circle fill="#fff6e4" cx="36" cy="-11" r="9"/>${ART.van(c)}<path fill="#fff6e4" d="M8 33H114V38H8Z"/>`,
  racer: (c) => `<path fill="#f3efe0" d="M4 15H26V20H4Z"/><path fill="#1d2422" d="M12 20H17V30H12Z"/><path fill="${c}" d="M6 44V31Q30 27 40 25 50 13 66 14 76 15 84 28L116 36V44Z"/><path fill="${glass}" d="M56 18Q68 16 77 28H54Z"/><circle fill="#f3efe0" cx="44" cy="35" r="7"/>`,
};
const wheel = (x) => `<g class="wh"><circle cx="${x}" cy="46" r="10" fill="#070b09"/><circle cx="${x}" cy="46" r="5" fill="#aeb9b1"/><path d="M${x - 5} 46H${x + 5}M${x} 41V51" stroke="#070b09" stroke-width="2"/></g>`;
// Fixed drawings, no outside text.
const side = (kind) => `<svg class="car" viewBox="0 0 120 58" aria-hidden="true">${ART[kind](CARS[kind][2])}<path fill="#fff3c9" d="M107 30H114V36H107Z"/><path class="tail" fill="#ff4a33" d="M7 28H12V36H7Z"/>${wheel(32)}${wheel(91)}</svg>`;

/* ---------- the car on the big button ---------- */
const my = { x: 0, v: 0, drag: null, end: 0, was: -99, wheels: [] };
const target = () => (S.mode === "off" ? 0 : S.mode === "connecting" ? 0.42 + 0.33 * S.p : 1);
function carStep(dt) {
  const n = $("#mycar");
  if (!my.end) { const w = $(".run").clientWidth; if (!w) return; my.end = w - n.offsetWidth * 0.6; }
  if (my.drag !== null) { my.v = 0; my.x = my.drag; } else if (still) { my.x = target(); my.v = 0; } else {
    const k = S.mode === "on" ? 60 : 90;
    my.v += ((target() - my.x) * k - my.v * (S.mode === "connecting" ? 14 : 12)) * dt;
    my.x += my.v * dt;
  }
  const px = Math.max(-6, my.x * my.end), tilt = Math.max(-9, Math.min(9, -my.v * 6));
  const hum = still ? 0 : S.mode === "connecting" ? Math.sin(seconds * 40) * 1.2 : S.mode === "off" && !sheet ? Math.sin(seconds * 22) * 0.5 : 0;
  n.style.transform = `translate(${px.toFixed(1)}px,${hum.toFixed(1)}px) rotate(${tilt.toFixed(1)}deg)`;
  if (Math.abs(px - my.was) > 0.2) { my.was = px; my.wheels.forEach((w) => { w.style.transform = `rotate(${(px * 5) | 0}deg)`; }); }
}
function paintCar() { $("#mycar").innerHTML = side(S.car); my.wheels = $$(".wh", $("#mycar")); my.was = -99; my.end = 0; }
addEventListener("resize", () => { my.end = 0; });

/** The big button, the pushed car and the toy phone all end up here. */
function go(connecting) {
  if (!view || view.busy) return;
  say("press");
  buzz(connecting ? 18 : 12);
  if (!connecting) host.send("disconnect");
  else if (view.servers.length) host.send("connect");
  else open($("#servers"));
}
{
  const button = $("#go");
  let from = null, moved = false;
  button.addEventListener("pointerdown", (e) => { from = { x: e.clientX, at: target() }; moved = false; });
  button.addEventListener("pointermove", (e) => {
    if (!from || !my.end) return;
    const dx = e.clientX - from.x;
    if (!moved && Math.abs(dx) < 10) return;
    if (!moved) { moved = true; button.setPointerCapture(e.pointerId); }
    my.drag = Math.max(0, Math.min(1, from.at + dx / my.end));
    core.wake(0.3);
  });
  const end = (e) => {
    if (!from) return;
    from = null;
    const x = my.drag;
    my.drag = null;
    if (x === null || e.type === "pointercancel") return;
    if (S.mode === "off" && x > 0.5) go(true);
    else if (S.mode !== "off" && x < 0.5) go(false);
    core.wake(1);
  };
  button.addEventListener("pointerup", end);
  button.addEventListener("pointercancel", end);
  button.onclick = () => { if (moved) { moved = false; return; } go(S.mode === "off"); };
}

/* ---------- the sign with turning slats ---------- */
const HEAD = {
  off: (v) => ["Not protected", v.problem || "Your traffic is not going through your server."],
  connecting: (v) => ["Connecting", v.problem || `Checking that ${v.server} answers.`],
  on: (v) => ["Protected", `through ${v.server}`],
  no_answer: (v) => ["No answer", v.problem || "Your server isn't answering. Traffic is held. Check your internet, or pick another server."],
  held: (v) => ["Traffic is held", v.problem || "Pick another server, or disconnect."],
};
let spinning = 0;
function sign(a, b) {
  const box = $("#sign"), old = $(":scope > .face", box);
  if (old.dataset.m === S.mode && $("h1", old).textContent === a && $("p", old).textContent === b) return;
  const first = !old.dataset.m, next = old.cloneNode(true);
  next.removeAttribute("style");
  next.dataset.m = S.mode;
  $("h1", next).textContent = a;
  $("p", next).textContent = b;
  $$(".slat", box).forEach((n) => n.remove());
  const id = ++spinning;
  if (still || first || document.hidden) return old.replaceWith(next);
  const before = old.cloneNode(true);
  before.removeAttribute("style");
  old.replaceWith(next);
  const N = 9, w = box.clientWidth, sw = w / N;
  next.style.opacity = "0";
  for (let i = 0; i < N; i++) {
    const slat = el("div", "slat");
    slat.setAttribute("aria-hidden", "true");
    slat.style.left = `${i * sw}px`;
    slat.style.width = `${sw + 0.4}px`;
    [before, next].forEach((f, k) => {
      const half = el("div"), c = f.cloneNode(true);
      c.removeAttribute("style");
      c.style.left = `${-i * sw}px`;
      c.style.width = `${w}px`;
      half.style.transform = `rotateY(${k * 180}deg)`;
      half.append(c);
      slat.append(half);
    });
    box.append(slat);
    slat.animate([{ transform: "rotateY(0)" }, { transform: "rotateY(-180deg)" }], { duration: 620, delay: i * 45, easing: "cubic-bezier(.5,-.3,.3,1.35)", fill: "both" });
  }
  setTimeout(() => { if (id !== spinning) return; next.style.opacity = ""; $$(".slat", box).forEach((n) => n.remove()); }, 620 + 45 * N + 30);
}

/* ---------- numbers: a needle and rolling drums ---------- */
const nd = { x: 0, v: 0, was: -1 };
function needle(dt) {
  const to = S.mode === "on" ? Math.min(1, Math.log10(1 + rates[0] / 1e5) / 2) : 0;
  if (still) nd.x = to; else { nd.v += ((to - nd.x) * 80 - nd.v * 9) * dt; nd.x += nd.v * dt; }
  if (Math.abs(nd.x - nd.was) < 0.002) return;
  nd.was = nd.x;
  const x = Math.max(0, Math.min(1, nd.x));
  $("#gauge .needle").setAttribute("transform", `rotate(${-90 + 180 * x} 50 54)`);
  $("#gauge .fill").style.strokeDasharray = `${x * 100} 200`;
}
function drum(node, words) {
  node.setAttribute("aria-label", words);
  let box = $(".drum", node);
  if (!box) { box = el("span", "drum"); box.setAttribute("aria-hidden", "true"); node.append(box); }
  const shape = words.replace(/\d/g, "0");
  if (box.dataset.s !== shape) {
    box.dataset.s = shape;
    box.replaceChildren(...[...words].map((ch) => {
      if (!/\d/.test(ch)) return el("span", "w", ch === " " ? "\u00a0" : ch);
      const s = el("span"), d = el("div");
      for (let i = 0; i < 10; i++) d.append(el("i", "", i));
      s.append(d);
      return s;
    }));
  }
  [...words].forEach((ch, i) => { if (/\d/.test(ch)) box.children[i].firstChild.style.transform = `translateY(${-ch * 23}px)`; });
}

function measure(v) {
  if (v.seconds === null || v.rx === null) { sample = null; rates = [0, 0]; return; }
  const at = performance.now();
  if (!sample) sample = { at, rx: v.rx, tx: v.tx };
  else if (at - sample.at >= 900) {
    const passed = (at - sample.at) / 1000;
    rates = [Math.max(0, v.rx - sample.rx) / passed, Math.max(0, v.tx - sample.tx) / passed];
    sample = { at, rx: v.rx, tx: v.tx };
  }
}

/* ---------- every press answers ---------- */
let pressed = null, pressedAt = 0;
const sparks = (x, y, n = 7) => {
  if (still) return;
  for (let i = 0; i < n; i++) {
    const s = el("span", "spark"), a = (i / n) * 360 + Math.random() * 30;
    s.style.left = `${x}px`;
    s.style.top = `${y}px`;
    ($$("dialog[open]").pop() || document.body).append(s);
    s.animate([{ transform: `rotate(${a}deg) translateY(-10px) scaleY(.4)`, opacity: 1 }, { transform: `rotate(${a}deg) translateY(-${34 + Math.random() * 16}px) scaleY(1)`, opacity: 1, offset: 0.5 }, { transform: `rotate(${a}deg) translateY(-54px) scaleY(.2)`, opacity: 0 }], { duration: 380, easing: "cubic-bezier(.1,.8,.3,1)" }).onfinish = () => s.remove();
  }
};
document.addEventListener("pointerdown", (e) => { const b = e.target.closest(".key, .app, .arm, .line"); if (!b || b.disabled) return; pressed = b; pressedAt = performance.now(); b.classList.add("down"); buzz(8); });
const lift = (e) => { if (!pressed) return; const b = pressed; pressed = null; setTimeout(() => b.classList.remove("down"), Math.max(0, 110 - (performance.now() - pressedAt))); if (e.type === "pointerup" && b.matches(".key")) sparks(e.clientX, e.clientY); };
addEventListener("pointerup", lift);
addEventListener("pointercancel", lift);
document.addEventListener("contextmenu", (e) => { if (!e.target.closest("input, #led")) e.preventDefault(); });

/* ---------- things that open ---------- */
const veil = (d, to, ms) => $(".veil", d).animate([{ opacity: to ? 0 : 1 }, { opacity: to ? 1 : 0 }], { duration: still ? 1 : ms, fill: "forwards" });
/** Tells the host whether anything is open, so that Android's Back closes it. */
const report = () => host?.sheet?.($$("dialog[open]").length > 0);
/** A message stays readable above whatever opens or closes. */
const raiseLed = () => (($$("dialog[open]").pop() || document.body).append($("#led")));
function open(d) {
  if (d.open) return;
  if (d.id === "exceptions") { $("#find").value = ""; drawZones(true); host?.send("programs"); }
  if (d.id === "garage") drawGarage();
  d.showModal();
  sheet = d;
  if (d.id === "servers") drawServers(true);
  report();
  say("space");
  core.wake(1.2);
  veil(d, 1, 260);
  const b = $(".body", d);
  b.style.transform = "";
  play(b, [{ transform: `translateY(${b.offsetHeight + 40}px)` }, { transform: "none" }], 650, { easing: still ? "linear" : "cubic-bezier(.18,1.25,.35,1)" });
  play($("h2", d), [{ transform: "rotate(-9deg) translateY(20px)" }, { transform: "none" }], 1000, { delay: still ? 0 : 130 });
  $$(".scroll > *, #exits li, .app, .bay, #plates li", d).slice(0, 26).forEach((n, i) => play(n, [{ transform: "translateY(34px)", opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: "none", opacity: 1 }], 620, { delay: still ? 0 : 60 + i * 24 }));
}
async function shut(d, from = 0) {
  if (!d.open || d.dataset.going) return;
  d.dataset.going = "1";
  if (sheet === d) { sheet = null; say("space"); core.wake(1.4); }
  veil(d, 0, 200);
  const b = $(".body", d);
  await b.animate([{ transform: `translateY(${from}px)` }, { transform: `translateY(${b.offsetHeight + 60}px)` }], { duration: still ? 1 : 230, easing: "cubic-bezier(.5,0,.9,.6)", fill: "forwards" }).finished.catch(() => {});
  d.close();
  b.getAnimations().forEach((a) => a.cancel());
  b.style.transform = "";
  delete d.dataset.going;
  raiseLed();
  report();
}
for (const d of $$(".sheet")) {
  d.addEventListener("cancel", (e) => { e.preventDefault(); shut(d); });
  $(".veil", d).onclick = () => shut(d);
  const h = $("header", d), b = $(".body", d);
  let y = null, dy = 0, t = 0;
  h.addEventListener("pointerdown", (e) => { y = e.clientY; dy = 0; t = performance.now(); h.setPointerCapture(e.pointerId); });
  h.addEventListener("pointermove", (e) => { if (y === null) return; dy = e.clientY - y; if (dy < 0) dy = -Math.sqrt(-dy) * 2; b.style.transform = `translateY(${dy}px)`; });
  const drop = () => {
    if (y === null) return;
    y = null;
    if (dy > 110 || (dy / (performance.now() - t) > 0.6 && dy > 24)) shut(d, dy);
    else { play(b, [{ transform: `translateY(${dy}px)` }, { transform: "none" }], 600); b.style.transform = ""; if (Math.abs(dy) < 6) play($("h2", d), [{ transform: "rotate(-6deg)" }, { transform: "none" }], 900); }
  };
  h.addEventListener("pointerup", drop);
  h.addEventListener("pointercancel", drop);
}
for (const b of $$("[data-open]")) b.onclick = () => open($(`#${b.dataset.open}`));
$("#srv").onclick = () => open($("#servers"));

/** The drop-down: a post shoots up and its arms swing out. Answers the picked value, or null. */
function signpost(anchor, items, current) {
  const d = $("#post"), arms = $(".arms", d), pole = $(".pole", d), r = anchor.getBoundingClientRect();
  if (d.open) return Promise.resolve(null);
  const H = 64, tall = items.length * H, w = Math.min(290, innerWidth - 48);
  const mid = Math.max(w / 2 + 24, Math.min(innerWidth - w / 2 - 24, r.left + r.width / 2)), top = Math.max(40, Math.min(innerHeight - tall - 60, r.top + r.height / 2 - tall / 2));
  Object.assign(arms.style, { left: `${mid - w / 2}px`, top: `${top}px`, width: `${w}px`, height: `${tall}px` });
  Object.assign(pole.style, { left: `${mid - 7}px`, top: `${top - 18}px`, height: `${innerHeight - top + 18}px` });
  return new Promise((done) => {
    let out = false;
    const tilt = (i) => `translateX(${i % 2 ? -9 : 9}px) rotate(${[-1.2, 0.9, -0.6, 1.3, -1][i % 5]}deg)`;
    const all = items.map(([value, words, look], i) => {
      const a = el("button", `arm ${look || ""}${value === current ? " sel" : ""}`, words);
      a.type = "button";
      if (value === current) a.setAttribute("aria-current", "true");
      a.style.top = `${i * H}px`;
      a.style.transform = tilt(i);
      a.onclick = () => end(value, a);
      return a;
    });
    const leave = (e) => { e.preventDefault(); end(null); };
    const end = async (value, a) => {
      if (out) return;
      out = true;
      if (a) { buzz(14); all.forEach((x) => x.classList.toggle("sel", x === a)); play(a, [{ transform: "scale(1.09)" }, { transform: a.style.transform }], 420); await wait(200); }
      veil(d, 0, 260);
      all.forEach((x, i) => x.animate([{ transform: x.style.transform }, { transform: `${x.style.transform} rotateY(${i % 2 ? -95 : 95}deg)` }], { duration: still ? 1 : 170, delay: still ? 0 : x === a ? 90 : i * 14, easing: "ease-in", fill: "forwards" }));
      pole.animate([{ transform: "none" }, { transform: "scaleY(0)" }], { duration: still ? 1 : 190, delay: still ? 0 : 130, easing: "ease-in", fill: "forwards" });
      await wait(330);
      d.close();
      pole.getAnimations().forEach((x) => x.cancel());
      d.removeEventListener("cancel", leave);
      raiseLed();
      report();
      done(value);
    };
    arms.replaceChildren(...all);
    d.addEventListener("cancel", leave);
    $(".veil", d).onclick = () => end(null);
    d.showModal();
    report();
    (all.find((x) => x.matches(".sel")) || all[0]).focus({ focusVisible: false });
    veil(d, 1, 200);
    play(pole, [{ transform: "scaleY(0)" }, { transform: "none" }], 420);
    all.forEach((a, i) => play(a, [{ transform: `rotateY(${i % 2 ? -100 : 100}deg)`, opacity: 0 }, { opacity: 1, offset: 0.08 }, { transform: a.style.transform, opacity: 1 }], 900, { delay: still ? 0 : 90 + i * 55 }));
  });
}
$("#post").addEventListener("keydown", (e) => { const n = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!n) return; e.preventDefault(); const a = $$(".arm", $("#post")); a[(a.indexOf(document.activeElement) + n + a.length) % a.length].focus(); });

/** A question on a hanging sign. Answers the value of the button, or null. One at a time. */
let asking = Promise.resolve();
function question(title, words, choices, typed) {
  asking = asking.then(() => hang(title, words, choices, typed));
  return asking;
}
function hang(title, words, choices, typed) {
  const d = $("#ask"), box = $(".hang", d), input = $("#answer");
  text($("h2", d), title);
  text($("p", d), words);
  input.hidden = typed === undefined;
  input.value = typed || "";
  box.classList.toggle("name", typed !== undefined);
  return new Promise((done) => {
    let out = false;
    const leave = (e) => { e.preventDefault(); end(null); };
    const end = async (v) => {
      if (out) return;
      out = true;
      await wait(120);
      veil(d, 0, 260);
      await box.animate([{ transform: "none" }, { transform: "translateY(26px)", offset: 0.3 }, { transform: "translateY(-130vh)" }], { duration: still ? 1 : 360, easing: "ease-in", fill: "forwards" }).finished.catch(() => {});
      d.close();
      box.getAnimations().forEach((a) => a.cancel());
      d.removeEventListener("cancel", leave);
      input.onkeydown = null;
      raiseLed();
      report();
      done(v);
    };
    $(".choices", d).replaceChildren(...choices.map(([label, v, look]) => { const b = el("button", `key ${look || ""}`, label); b.type = "button"; b.onclick = () => end(v); return b; }));
    input.onkeydown = (e) => { if (e.key === "Enter") end(choices[0][1]); };
    d.addEventListener("cancel", leave);
    $(".veil", d).onclick = () => end(null);
    d.showModal();
    report();
    veil(d, 1, 220);
    buzz([10, 30, 10]);
    play(box, [{ transform: "translateY(-110vh) rotate(5deg)", easing: "cubic-bezier(.3,.6,.4,1)" }, { transform: "translateY(14px) rotate(-3.4deg)", offset: 0.34, easing: "ease-in-out" }, { transform: "translateY(0) rotate(2.2deg)", offset: 0.54, easing: "ease-in-out" }, { transform: "rotate(-1.2deg)", offset: 0.73, easing: "ease-in-out" }, { transform: "rotate(.5deg)", offset: 0.88, easing: "ease-in-out" }, { transform: "none" }], 1250, { easing: "linear" });
  });
}

/** The amber message board. A command to copy stays until it is clicked twice. */
let ledTimer;
function led(words) {
  const b = $("#led"), stays = words.includes("\n");
  clearTimeout(ledTimer);
  raiseLed();
  b.textContent = words;
  b.hidden = false;
  b.classList.toggle("stays", stays);
  b.ondblclick = () => { b.hidden = true; };
  b.getAnimations().forEach((a) => a.cancel());
  play(b, [{ transform: "scaleY(.04)", opacity: 0 }, { transform: "scaleY(.04)", opacity: 1, offset: 0.12 }, { transform: "none", opacity: 1 }], 560);
  if (!stays) ledTimer = setTimeout(async () => { await b.animate([{ transform: "none" }, { transform: "scaleY(.03)" }], { duration: still ? 1 : 150, easing: "ease-in" }).finished.catch(() => {}); b.hidden = true; }, 4200);
}

/* ---------- servers: exits off one road ---------- */
const ROW = 80, yOf = (i) => i * ROW + ROW / 2, DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="2.3"/><circle cx="12" cy="12" r="2.3"/><circle cx="12" cy="19" r="2.3"/></svg>';
let shownServers = "", driving = false, racing = false, names = new Map();
const activeAt = () => Math.max(0, view.servers.findIndex((s) => s.id === view.active));
function road() {
  const n = view.servers.length, way = (i) => `M16 ${-14}V${yOf(i) - 20}Q16 ${yOf(i)} 36 ${yOf(i)}H58`, all = view.servers.map((_, i) => way(i)).join("");
  $("#trunk").innerHTML = n ? `<path d="${all}"/><path class="dash" d="${all}"/><path class="hot" d="${way(activeAt())}"/>` : ""; // numbers only
  $("#token").hidden = !n;
  $("#token").style.transform = `translate(42px,${yOf(activeAt())}px)`;
}
function drawServers(force) {
  const v = view;
  if (!v) return;
  const key = JSON.stringify([v.servers.map((s) => [s.id, s.name, s.pinned]), v.active]);
  if (force || key !== shownServers) {
    const before = shownServers ? names : new Map();
    shownServers = key;
    names = new Map(v.servers.map((s) => [s.id, s.name]));
    $("#exits ul").replaceChildren(...v.servers.map((s) => {
      const li = el("li"), b = el("button", "key exit"), more = el("button", "key dots");
      li.dataset.id = s.id;
      b.type = more.type = "button";
      b.append(el("b", "", s.name), el("small"));
      b.setAttribute("aria-current", s.id === v.active);
      b.onclick = () => pick(s.id);
      more.innerHTML = DOTS;
      more.setAttribute("aria-label", `More for ${s.name}`);
      more.onclick = () => edit(s.id, more, li);
      li.append(b, more);
      return li;
    }));
    road();
    if (!force && sheet?.id === "servers") $$("#exits li").forEach((li) => {
      const had = before.get(li.dataset.id);
      if (had === undefined) play(li, [{ transform: "translateY(-60px) rotate(-7deg)", opacity: 0 }, { opacity: 1, offset: 0.15 }, { transform: "none", opacity: 1 }], 800);
      else if (had !== names.get(li.dataset.id)) play(li, [{ transform: "rotateX(90deg)" }, { transform: "none" }], 800);
    });
  }
  delays();
}
/** Each row's line: what the last test said, with a car racing along it while it is tested. */
function delays() {
  const v = view, rows = $$("#exits li");
  const testing = (s) => s.delay === "…" || v.busy === "Testing";
  const times = v.servers.map((s) => parseInt(s.delay, 10)).filter((n) => n > 0);
  const most = Math.max(1, ...times), best = Math.min(...times), all = !v.servers.some(testing);
  v.servers.forEach((s, i) => {
    const lane = rows[i] && $("small", rows[i]);
    if (!lane) return;
    if (testing(s)) {
      if (lane.dataset.run === "wait") return;
      lane.dataset.run = "wait";
      racing = true;
      const c = el("span", "rc");
      c.innerHTML = side(Object.keys(CARS)[i % 6]);
      lane.className = "racing";
      lane.replaceChildren(c);
      if (!still) c.animate([{ transform: "none" }, { transform: "translateX(-3px) rotate(-4deg)" }], { duration: 140, iterations: Infinity, direction: "alternate" });
      return;
    }
    const done = () => {
      delete lane.dataset.run;
      lane.className = "";
      lane.textContent = s.delay || (s.id === view.active ? "In use" : "Tap to drive here");
      if (racing && times.length > 1 && parseInt(s.delay, 10) === best) { const f = el("span", "win"); lane.append(f, " Fastest"); play(f, [{ transform: "scale(3) rotate(-30deg)" }, { transform: "none" }], 700); }
    };
    if (lane.dataset.run === "wait") {
      lane.dataset.run = "go";
      const c = $(".rc", lane), ms = parseInt(s.delay, 10) || most;
      c.getAnimations().forEach((a) => a.cancel());
      c.animate([{ transform: "none" }, { transform: `translateX(${lane.clientWidth - 38}px)` }], { duration: still ? 1 : 500 + 1200 * (ms / most), easing: "cubic-bezier(.5,.1,.6,1)", fill: "forwards" }).finished.then(() => { done(); buzz(12); play(lane, [{ transform: "translateX(12px)" }, { transform: "none" }], 500); }, () => {});
    } else if (!lane.dataset.run) {
      const words = s.delay || (s.id === v.active ? "In use" : "Tap to drive here");
      if (!$(".win", lane)) text(lane, words);
    }
  });
  text($("#test"), !all ? "Racing" : racing ? "Race again" : "Test speed");
  $("#test").disabled = !all || !!v.busy;
}
async function pick(id) {
  if (driving || view.busy) return;
  const to = view.servers.findIndex((s) => s.id === id);
  if (to < 0) return;
  if (id === view.active) return shut($("#servers"));
  driving = true;
  const a = yOf(activeAt()), b = yOf(to), down = b > a ? 90 : -90;
  if (!still) await $("#token").animate([{ transform: `translate(42px,${a}px)` }, { transform: `translate(20px,${a}px)`, offset: 0.18 }, { transform: `translate(16px,${a + Math.sign(b - a) * 14}px) rotate(${down}deg)`, offset: 0.3 }, { transform: `translate(16px,${b - Math.sign(b - a) * 14}px) rotate(${down}deg)`, offset: 0.72 }, { transform: `translate(20px,${b}px)`, offset: 0.84 }, { transform: `translate(42px,${b}px)` }], { duration: 480 + (90 * Math.abs(b - a)) / ROW, easing: "cubic-bezier(.45,0,.3,1)" }).finished.catch(() => {});
  buzz(16);
  host.send("select", { id });
  await wait(330);
  await shut($("#servers"));
  driving = false;
  play($("#srv"), [{ transform: "scale(1.08)" }, { transform: "none" }], 700);
}
async function edit(id, at, li) {
  const s = view.servers.find((x) => x.id === id);
  if (!s || view.busy) return;
  const what = await signpost(at, [["name", "Rename"], ...(s.pinned ? [["forget", "Forget its key"]] : []), ["drop", "Remove", "bad"]]);
  if (what === "name") {
    const ok = await question("Name this server", "Leave it empty to use the name from its link.", [["Save", "save", "go"], ["Cancel", "no"]], s.name);
    if (ok === "save") host.send("rename", { id, name: $("#answer").value });
  }
  if (what === "forget") host.send("forget", { id });
  if (what === "drop" && (await question(`Remove ${s.name}?`, "You'd need its link to add it again.", [["Keep it", "keep", "go"], ["Remove", "remove", "stop"]])) === "remove") {
    const fall = li.animate([{ transform: "none" }, { transform: "rotate(9deg)", offset: 0.25 }, { transform: "rotate(5deg)", offset: 0.4 }, { transform: "translateY(70vh) rotate(38deg)", opacity: 0 }], { duration: still ? 1 : 620, easing: "ease-in", fill: "forwards" });
    await fall.finished.catch(() => {});
    host.send("remove", { id });
    // Still here if the host said no.
    setTimeout(() => fall.cancel(), 1500);
  }
}
$("#test").onclick = () => { racing = false; $$("#exits .win").forEach((n) => n.remove()); buzz([10, 60, 10, 60, 30]); host.send("test"); };
$("#addsrv").onclick = async (e) => { const how = await signpost(e.currentTarget, [["paste", "Paste a link"], ["scan", "Scan a QR code"]]); if (how) host.send(how); };
$("#addf").onsubmit = (e) => {
  e.preventDefault();
  const link = $("#link").value;
  $("#link").value = "";
  if (link.trim()) host.send("add", { link });
};

/* ---------- exceptions: apps are little cars in two lanes ---------- */
/** The phone's apps as the host listed them, or the programs running on the computer. */
let apps = null, running = [], machines = [], shownZones = "";
/** A machine's own programs, which show as the machine instead. */
const VM_PROGRAM = /^(qemu-system-.+|qemu-kvm|passt(\.avx2)?|slirp4netns|VirtualBoxVM|VBoxHeadless|VBoxNetNAT|vmware-vmx|vmnet-natd)$/;
const SCREEN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18v12H3zM9 20h6M12 16v4"/></svg>';
const MOST = 60;
function chosen() {
  if (view.platform === "android") return new Set(view.chosen);
  return new Set([...view.programs, ...(view.prefs.vms ? machines.filter((m) => m.kind === "machine").map((m) => `vm:${m.name}`) : [])]);
}
function everyone() {
  if (view.platform !== "android") {
    const programs = [...new Set([...view.programs, ...running.filter((n) => !VM_PROGRAM.test(n))])].sort((a, b) => a.localeCompare(b));
    // Virtual machines first, so they stand out from everything else that runs.
    return [...machines.map((m) => ({ id: `vm:${m.name}`, name: m.name, vm: m.kind })), ...programs.map((n) => ({ id: n, name: n }))];
  }
  return apps || [];
}
function token(a, out) {
  const b = el("button", "app"), i = el("i");
  b.type = "button";
  b.dataset.n = a.id;
  if (a.vm) {
    b.classList.add("vm");
    i.innerHTML = SCREEN;
    b.append(i, el("span", "", a.name), el("small", "", a.vm === "manager" ? "VM manager" : "virtual machine"));
    b.setAttribute("aria-label", `${a.name}, a ${a.vm === "manager" ? "virtual machine manager" : "virtual machine"}`);
    b.onclick = () => askMachines(a);
    return b;
  }
  i.style.background = COLORS[[...a.id].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length];
  if (a.icon) { const img = el("img"); img.alt = ""; img.src = `data:image/png;base64,${a.icon}`; i.append(img); } else i.textContent = a.name.slice(0, 1).toUpperCase();
  b.append(i, el("span", "", a.name));
  b.setAttribute("aria-label", `${a.name}, ${out ? "goes straight out" : "goes through your server"}`);
  b.onclick = () => move(a, !out);
  return b;
}
function drawZones(force) {
  if (!view || view.setup) return;
  const android = view.platform === "android", out = chosen(), find = $("#find").value.trim().toLowerCase();
  const around = android && view.boxcar;
  const key = JSON.stringify([view.platform, [...out].sort(), find, apps?.length, running, machines, around]);
  if (!force && key === shownZones) return;
  shownZones = key;
  text($("#how"), android ? `Tap an app to change which road it takes.${around ? " Boxcar always goes straight out, so it can send files." : ""}` : "Tap a program to change which road it takes.");
  $("#find").placeholder = android ? "Search your apps" : "Search running programs";
  const list = everyone(), is = (a) => out.has(a.id) || (around && a.id === BOXCAR), match = (a) => !find || a.name.toLowerCase().includes(find);
  const rest = list.filter((a) => !is(a) && match(a));
  const fill = (zone, items, away, empty) => zone.replaceChildren(...(items.length ? items.map((a) => token(a, away)) : [el("p", "", empty)]));
  const loading = android && !apps;
  fill($("#open"), list.filter(is), true, loading ? "Looking for your apps…" : "Nothing goes straight out.");
  fill($("#under"), rest.slice(0, MOST), false, loading ? "Looking for your apps…" : find ? "No match." : "Nothing else here.");
  if (rest.length > MOST) $("#under").append(el("p", "", `${rest.length - MOST} more. Search to find them.`));
}
/** Says that this is a virtual machine, and asks which road they all take. */
async function askMachines(a) {
  if (view.busy || $("#ask").open) return;
  localStorage.setItem("vmAsked", "1");
  const on = view.prefs.vms;
  const what = a.vm === "manager"
    ? "virt-manager runs your virtual machines. Its own downloads still go through your server."
    : `${a.name} is a virtual machine.`;
  const choice = await question(
    a.vm === "manager" ? "Virtual machine manager" : "This is a virtual machine",
    on
      ? `${what}\n\nYour virtual machines go straight out now. Send them through your server again?`
      : `${what}\n\nLet all your virtual machines go straight out, not through your server? Their settings aren't changed.`,
    on ? [["Through the server", "off"], ["Keep them out", null, "b1"]] : [["Yes, straight out", "on", "b1"], ["No", null]],
  );
  if (choice) setMachines(choice === "on");
}
function setMachines(on) {
  if (view.busy) return;
  view.prefs.vms = on;
  $("#vms input").checked = on;
  led(on ? "Virtual machines drive straight out." : "Virtual machines take the underpass.");
  drawZones();
  host.send("set", { key: "vms", value: on });
}
function move(a, out) {
  if (view.busy) return;
  if (view.platform === "android" && view.boxcar && a.id === BOXCAR) return led("Boxcar always goes straight out, so it can send files.");
  const at = () => new Map($$(".app").map((n) => [n.dataset.n, n.getBoundingClientRect()])), was = at();
  if (view.platform === "android") {
    view.chosen = out ? [...view.chosen, a.id] : view.chosen.filter((x) => x !== a.id);
    host.send("skip", { id: a.id, on: out });
  } else {
    view.programs = out ? [...view.programs, a.id] : view.programs.filter((x) => x !== a.id);
    host.send(out ? "addProgram" : "removeProgram", { name: a.id });
  }
  drawZones();
  buzz(12);
  const is = at();
  for (const n of $$(".app")) {
    const o = was.get(n.dataset.n), p = is.get(n.dataset.n);
    if (!o) continue;
    const x = o.left - p.left, y = o.top - p.top, me = n.dataset.n === a.id;
    if (!x && !y) continue;
    if (me) n.style.zIndex = "3";
    play(n, me ? [{ transform: `translate(${x}px,${y}px)` }, { transform: `translate(${x / 2}px,${y / 2 - 46}px) scale(1.25) rotate(${out ? -14 : 14}deg)`, offset: 0.45 }, { transform: "scale(1.1,.8)", offset: 0.8 }, { transform: "none" }] : [{ transform: `translate(${x}px,${y}px)` }, { transform: "none" }], me ? 520 : 600, me ? { easing: "ease-in-out" } : {});
    if (me) n.focus({ preventScroll: true, focusVisible: false });
  }
}
$("#find").oninput = () => drawZones();
$("#progf").onsubmit = (e) => { e.preventDefault(); const name = $("#prog").value.trim(); $("#prog").value = ""; if (name) host.send("addProgram", { name }); };

/* websites as number plates */
let shownSites = null;
function plate(site) {
  const li = el("li"), x = el("button", "", "✕");
  li.dataset.site = site;
  x.type = "button";
  x.setAttribute("aria-label", `Remove ${site}`);
  li.append(el("span", "", site), x);
  x.onclick = async () => {
    if (li.dataset.going || view.busy) return;
    li.dataset.going = "1";
    buzz(12);
    const fall = li.animate([{ transform: "none" }, { transform: "rotate(26deg)", offset: 0.3 }, { transform: "rotate(15deg)", offset: 0.48 }, { transform: "rotate(21deg)", offset: 0.6 }, { transform: "translateY(60vh) rotate(60deg)", opacity: 0 }], { duration: still ? 1 : 760, easing: "ease-in-out", fill: "forwards" });
    await fall.finished.catch(() => {});
    host.send("removeSite", { site });
  };
  return li;
}
function drawSites() {
  const key = JSON.stringify(view.sites);
  if (key === shownSites) return;
  const had = shownSites === null ? null : new Set(JSON.parse(shownSites));
  shownSites = key;
  $("#plates").replaceChildren(...view.sites.map((site) => {
    const li = plate(site);
    if (had && !had.has(site)) play(li, [{ transform: "scale(1.5) rotate(-5deg)", opacity: 0 }, { opacity: 1, offset: 0.1 }, { transform: "none", opacity: 1 }], 700);
    return li;
  }));
}
$("#sitef").onsubmit = (e) => {
  e.preventDefault();
  const site = $("#site").value.trim();
  if (!site) return play($("#site"), [{ transform: "translateX(-10px)" }, { transform: "none" }], 600);
  $("#site").value = "";
  buzz(16);
  host.send("addSite", { site });
};

/* ---------- garage ---------- */
function drawGarage() {
  if (!view) return;
  const days = view.days;
  text($("#days"), `You've driven protected on ${days} ${days === 1 ? "day" : "days"}. More days open more cars.`);
  $("#bays").replaceChildren(...Object.entries(CARS).map(([k, [name, need]]) => {
    const locked = need > days, left = need - days, b = el("button", `key bay${locked ? " locked" : ""}`);
    b.type = "button";
    b.dataset.car = k;
    b.innerHTML = side(k);
    b.append(el("span", "", name), el("small", "", locked ? `${left} more ${left === 1 ? "day" : "days"}` : k === S.car ? "Yours" : "Take it"));
    b.setAttribute("aria-pressed", k === S.car);
    b.onclick = () => {
      if (locked) { play($(".car", b), [{ transform: "translateX(-9px)" }, { transform: "none" }], 600); return led(`Opens after ${left} more protected ${left === 1 ? "day" : "days"}.`); }
      if (view.busy) return;
      setCar(k);
      host.send("set", { key: "car", value: k });
      drawGarage();
      const n = $(`.bay[data-car=${k}]`);
      n.focus({ focusVisible: false });
      play($(".car", n), [{ transform: "translateX(-40px)" }, { transform: "none" }], 750);
    };
    return b;
  }));
}
function setCar(k) {
  if (!CARS[k] || S.car === k) return;
  S.car = k;
  paintCar();
  say("car");
}

/* ---------- settings ---------- */
/** "My own" was chosen in the list, and its address may still be typed. */
let typingOwn = false, shownDns = null;
$("#dns").onclick = async () => {
  if (view.busy) return;
  const value = await signpost($("#dns em"), Object.entries(DNS), typingOwn ? "own" : view.prefs.dns);
  if (!value) return;
  typingOwn = value === "own";
  settings(view);
  if (typingOwn && !view.own) { play($("#own"), [{ transform: "translateY(-20px) scaleY(.4)", opacity: 0 }, { transform: "none", opacity: 1 }], 600); return $("#owna").focus(); }
  typingOwn = false;
  host.send("set", { key: "dns", value });
};
function settings(v) {
  const dns = typingOwn ? "own" : v.prefs.dns;
  text($("#dns em"), DNS[dns] || dns);
  if (shownDns !== null && shownDns !== dns) play($("#dns em"), [{ transform: "rotateY(180deg) scale(1.15)" }, { transform: "none" }], 800);
  shownDns = dns;
  if (v.prefs.dns === "own") typingOwn = false;
  $("#own").hidden = !(typingOwn || v.prefs.dns === "own");
  text($("#ownstate"), v.own ? `Saved: ${v.own}. It is kept encrypted and not shown again.` : "Type the address. It is used once it answers.");
  for (const box of $$("[data-k]")) box.checked = v.prefs[box.dataset.k];
}
for (const box of $$("[data-k]")) box.onchange = () => {
  buzz(12);
  if (box.dataset.k === "vms") return setMachines(box.checked);
  host.send("set", { key: box.dataset.k, value: box.checked });
};
$("#ownf").onsubmit = (e) => {
  e.preventDefault();
  const address = $("#owna").value.trim();
  if (!address) return play($("#owna"), [{ transform: "translateX(-10px)" }, { transform: "none" }], 600);
  $("#owna").value = "";
  host.send("dns", { address });
};
$("#upd").onclick = () => host.send(view.update ? "update" : "check");
$("#vpn").onclick = () => host.send("vpnSettings");

$("#ads input").onchange = (e) => {
  const on = e.target.checked;
  buzz(12);
  led(on ? "Ad trucks get thrown out." : view.prefs.dns === "own" ? "Underpass's list is off. Your own DNS may still block ads." : "Ad trucks may pass. Traffic still goes through your server.");
  host.send("set", { key: "ads", value: on });
};
$("#paused button").onclick = () => host.send("resume");
$("#notices button").onclick = () => host.send("notifications");
$("#setup button").onclick = () => host.send("setUp");

/* ---------- what is true ---------- */
function render(v) {
  view = v;
  measure(v);
  const mode = { off: "off", connecting: "connecting", on: "on", no_answer: "lost", held: "lost" }[v.state] || "off";
  const active = v.servers.find((s) => s.id === v.active);
  const server = v.server || active?.name || "";
  const color = COLORS[Math.max(0, v.servers.findIndex((s) => (v.server ? s.name === v.server : s.id === v.active))) % COLORS.length];
  const was = S.mode, moved = mode !== was, renamed = server !== S.server || color !== S.color, filtered = v.prefs.ads !== S.ads;
  const trip = moved && was === "on" && mode === "off" && total ? `Trip over. ${size(total)} went through ${S.server}.` : "";
  if (moved) S.p = 0;
  Object.assign(S, { mode, server, color, ads: v.prefs.ads, down: rates[0] / 1e6 });
  document.body.dataset.m = mode;
  document.body.toggleAttribute("data-setup", !!v.setup);
  total = v.seconds !== null && v.rx !== null ? v.rx + v.tx : 0;

  $("#paused").hidden = !v.paused;
  $("#notices").hidden = v.notices !== false;
  text($("#paused span"), v.paused === 1 ? "Lastgig has paused 1 app." : `Lastgig has paused ${v.paused} apps.`);
  $("#setup").hidden = !v.setup;
  $("#main").hidden = !!v.setup;
  if (v.setup) {
    text($("#setup p"), v.setup === "outdated" ? "This version has a newer helper. Install it to go on."
      : "Underpass needs a small helper to run a VPN on this computer. It asks for your password once.");
    text($("#setup button"), v.busy || (v.setup === "outdated" ? "Update the helper" : "Set up"));
  }
  const [headline, detail] = v.setup ? ["Underpass", "Set up once to begin."] : HEAD[v.state]?.(v) || ["No helper", "Restart Underpass."];
  sign(headline, detail);

  if (moved) { core.wake(2.5); say("mode", mode); say("space"); }
  if (renamed) say("pick");
  if (filtered) say("ads");
  setCar(v.car);
  if (trip) led(trip);

  const live = v.seconds !== null;
  text($("#nd"), live ? `${size(rates[0])}/s` : "–");
  text($("#nu"), live ? `${size(rates[1])}/s` : "–");
  drum($("#nt"), live && v.rx !== null ? size(total) : "–");
  drum($("#ntime"), live ? clock(v.seconds) : "–");

  $("#ads input").checked = v.prefs.ads;
  const count = v.servers.length;
  text($("#srv small"), count > 1 ? `Server, 1 of ${count}` : "Server");
  const named = active?.name || "Add your server", plateName = $("#srv b");
  if (plateName.textContent && plateName.textContent !== named) play(plateName, [{ transform: "translateX(26px)", opacity: 0 }, { transform: "none", opacity: 1 }], 500);
  text(plateName, named);
  const excepted = v.sites.length + (v.platform === "android" ? v.skipped : v.programs.length + (v.prefs.vms ? 1 : 0));
  text($("#exc"), excepted ? `Exceptions ${excepted}` : "Exceptions");
  text($("#go b"), v.busy || (mode === "off" ? "Connect" : mode === "connecting" ? "Cancel" : "Disconnect"));
  $("#more i").hidden = !v.update;

  // Settings
  const android = v.platform === "android";
  settings(v);
  text($("#onstart"), android ? "Connect again after a restart" : "Connect when Underpass opens");
  text($("#note"), android
    ? "For no leaks when the VPN stops: open Android's VPN settings, tap the gear beside Underpass, and turn on Always-on VPN and Block connections without VPN."
    : "Closing this window disconnects and puts your network back.");
  $("#vpn").hidden = !android;
  text($("#upd"), v.update ? `Update to ${v.update}` : "Check for updates");
  text($("#version"), `Version ${v.version}`);

  // Exceptions
  $("#lockdown").hidden = !(v.lockdown && (v.skipped || v.boxcar));
  $("#progf").hidden = android;
  $("#vms").hidden = android;
  if (sheet?.id === "exceptions") drawZones();
  drawSites();

  // Servers. Rebuilt only when they change, so a tap never lands on a button that was just replaced.
  $("#broken").hidden = !v.broken;
  text($("#broken"), v.broken || "");
  $("#none").hidden = count > 0;
  $("#test").hidden = !count;
  $("#addsrv").hidden = !android;
  $("#addf").hidden = android;
  if (!driving) drawServers();

  for (const b of $$("#main .key:not([data-open]):not(#srv), #main input, #setup button, #addsrv, #addf button, #ownf button, #settings input, #dns, #sitef button, #progf button, #vpn, #upd")) {
    b.disabled = !!v.busy;
  }
}

/* ---------- start ---------- */

const ui = {
  render,
  toast: led,
  /** The programs running now, or the phone's apps, to pick exceptions from. */
  programs: (list, vms = []) => {
    running = list;
    machines = vms;
    drawZones();
    // The first time one is found with the exceptions open, say so and ask.
    const found = machines.find((m) => m.kind === "machine") || machines[0];
    if (found && sheet?.id === "exceptions" && !view.prefs.vms && !localStorage.getItem("vmAsked")) askMachines({ name: found.name, vm: found.kind });
  },
  apps: (list) => { apps = list; drawZones(); },
  question,
  /** Android's Back: closes what is on top. */
  back: () => {
    const top = ["#ask", "#post"].map((q) => $(q)).find((d) => d.open);
    if (top) top.dispatchEvent(new Event("cancel", { cancelable: true }));
    else if (sheet) shut(sheet);
  },
};
paintCar();
requestAnimationFrame(frame);
const module = window.Android ? "./host-android.js" : "./host-linux.js";
import(module).then(({ start }) => { host = start(ui); });

// The picture is extra: without it, or after it took the page down (`?flat`), everything still works.
if (!location.search.includes("flat")) {
  import("./road.js").then(({ road }) => road(core)).catch(() => {});
}
