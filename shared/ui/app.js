// The Scales look, shared by the Android and the Linux app. It draws what the host
// (host-android.js or host-linux.js) says is true and tells it what was tapped.
// Server, app and program names come from outside, so they only ever go in as text.
import { CO, SKINS, hex, skinAt } from "./skins.js";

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
const COLORS = ["#3f8f7c", "#b9761f", "#8f6cc0", "#c4573f", "#4b86b8"];
const BOXCAR = "com.boxcar.app";

let host = null, view = null, sample = null, rates = [0, 0], total = 0, lastServer = "";

/* ---------- what the scales read ---------- */

/** `mode` is off, connecting, on or lost; `p` is how far connecting looks to be, 0 to 1; `rx` is bytes a second. */
const S = { mode: "off", p: 0, rx: 0, hist: Array(40).fill(0), cur: 0, count: 0, ads: true, skin: 0, days: 0 };
const hear = {}, say = (e, x) => (hear[e] || []).forEach((f) => f(x));
const wide = () => matchMedia("(min-width: 760px), (orientation: landscape) and (max-height: 520px)").matches;
/** The picture, once it has started. Everything works without it. */
let look = null, sheet = null;
const core = {
  s: S,
  still,
  wide,
  buzz,
  play,
  on: (e, f) => (hear[e] ||= []).push(f),
  step: (d) => step(d),
  /** The pictures of the servers are ready. */
  changed: () => drawServers(true),
  /** The room the words above and the controls below leave free, measured from the bottom. */
  box: () => free,
};
let free = { top: 130, bottom: 320 };
// The top is counted from the type's sizes, not from what the words say now, so new text or banners never move the scales.
function measureFree() {
  const dock = $("#dock").getBoundingClientRect(), name = $("#name").getBoundingClientRect(), sd = getComputedStyle($("#sd"));
  // A headline and the two lines the resting words take.
  const words = $("#top").offsetTop + parseFloat(getComputedStyle($("#st")).lineHeight) + parseFloat(sd.marginTop) + 2 * parseFloat(sd.lineHeight);
  free = { top: wide() ? 30 : words + 12, bottom: innerHeight - (name.height ? Math.min(name.top, dock.top) : dock.top) + 4 };
}

/* ---------- one clock: 60 pictures a second, 30 when it dozes or is mostly covered, none when hidden ---------- */
let last = 0, seconds = 0, ticks = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  const full = !sheet && !look?.resting();
  if (now - last < (full ? 13 : 31)) return;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  seconds += dt;
  if (S.mode === "connecting") S.p = Math.min(0.92, S.p + dt / 3.4);
  S.rx += ((S.mode === "on" ? rates[0] : 0) - S.rx) * Math.min(1, dt * 2);
  if ((seconds * 3 | 0) !== ticks) { ticks = seconds * 3 | 0; S.hist.push(S.mode === "on" ? S.rx : 0); S.hist.shift(); }
  look?.draw(dt, seconds, full);
}
const sleeping = () => document.body.classList.toggle("hidden", document.hidden);
document.addEventListener("visibilitychange", sleeping);

/** The big button is the only thing here that connects or disconnects. */
function go(connecting) {
  if (!view || view.busy) return;
  say("press");
  buzz(connecting ? 18 : 12);
  if (!connecting) host.send("disconnect");
  else if (view.servers.length) host.send("connect");
  else open($("#servers"));
}
$("#go").onclick = () => (view?.setup ? host.send("setUp") : go(S.mode === "off"));

/* ---------- the big word and the numbers ---------- */
const HEAD = {
  off: (v) => ["Not protected", v.problem || "Your traffic is not going through your server."],
  connecting: (v) => ["Connecting", v.problem || `Checking that ${v.server} answers.`],
  on: (v) => ["Protected", `through ${v.server}`],
  no_answer: (v) => ["No answer", v.problem || "Your server isn't answering. Traffic is held. Check your internet, or pick another server."],
  held: (v) => ["Traffic is held", v.problem || "Pick another server, or disconnect."],
};
/** The headline falls into place letter by letter; words stay whole when they wrap. */
function headline(a, b) {
  const h = $("#st");
  text($("#sd"), b);
  if (h.getAttribute("aria-label") === a) return;
  const first = !h.hasAttribute("aria-label");
  h.setAttribute("aria-label", a);
  let i = 0;
  h.replaceChildren(...a.split(/(?<= )/).map((word) => {
    const w = el("b");
    w.setAttribute("aria-hidden", "true");
    w.append(...[...word].map((c) => {
      const s = el("span", "", c === " " ? "\u00a0" : c);
      if (!first) play(s, [{ transform: "perspective(300px) rotateX(-110deg)", opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: "perspective(300px) rotateX(0)", opacity: 1 }], 700, { delay: still ? 0 : i * 26 });
      i++;
      return s;
    }));
    return w;
  }));
}
setInterval(() => {
  if (document.hidden || still || sheet) return;
  $$("#st span").forEach((s, i) => s.animate([{ transform: "none" }, { transform: "perspective(300px) translateY(-5px) rotateX(38deg)" }, { transform: "none" }], { duration: 620, delay: i * 42, easing: "ease-in-out" }));
}, 5200);
/** A number whose changed digits roll in. */
function num(n, words) {
  const old = n.getAttribute("aria-label") || "";
  if (old === words) return;
  n.setAttribute("aria-label", words);
  if (old.length !== words.length) return n.replaceChildren(...[...words].map((c) => el("span", "", c === " " ? "\u00a0" : c)));
  [...words].forEach((c, i) => {
    if (c === old[i]) return;
    const s = n.children[i];
    s.textContent = c === " " ? "\u00a0" : c;
    if (!still && !document.hidden) s.animate([{ transform: "translateY(.55em) rotateX(-80deg)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 340, easing: "cubic-bezier(.2,1.4,.4,1)" });
  });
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
document.addEventListener("pointerdown", (e) => { const b = e.target.closest(".key, .app, .arm, .line, nav button"); if (!b || b.disabled) return; pressed = b; pressedAt = performance.now(); b.classList.add("down"); buzz(8); });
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
  if (d.id === "skins") drawSkins();
  d.showModal();
  sheet = d;
  if (d.id === "servers") drawServers(true);
  report();
  veil(d, 1, 260);
  const b = $(".body", d);
  b.style.transform = "";
  const from = wide() ? `translateX(${b.offsetWidth + 40}px)` : `translateY(${b.offsetHeight + 40}px)`;
  play(b, [{ transform: from }, { transform: "none" }], 620, { easing: still ? "linear" : "cubic-bezier(.2,1.12,.35,1)" });
  play($("h2", d), [{ transform: "rotate(-9deg) translateY(20px)" }, { transform: "none" }], 1000, { delay: still ? 0 : 130 });
  $$(".scroll > *, #exits li, .app, .bay, #plates li", d).slice(0, 26).forEach((n, i) => play(n, [{ transform: "translateY(34px)", opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: "none", opacity: 1 }], 620, { delay: still ? 0 : 60 + i * 24 }));
}
async function shut(d, from = 0) {
  if (!d.open || d.dataset.going) return;
  d.dataset.going = "1";
  if (sheet === d) sheet = null;
  veil(d, 0, 200);
  const b = $(".body", d);
  await b.animate([{ transform: `translateY(${from}px)` }, { transform: wide() && !from ? `translateX(${b.offsetWidth + 60}px)` : `translateY(${b.offsetHeight + 60}px)` }], { duration: still ? 1 : 230, easing: "cubic-bezier(.5,0,.9,.6)", fill: "forwards" }).finished.catch(() => {});
  d.close();
  b.getAnimations().forEach((a) => a.cancel());
  b.style.transform = "";
  delete d.dataset.going;
  raiseLed();
  report();
}
for (const d of $$(".sheet")) {
  // The row of scales the sheet hangs from.
  const fringe = el("div", "fringe");
  fringe.setAttribute("aria-hidden", "true");
  fringe.append(...Array.from({ length: 11 }, (_, i) => { const s = el("i"); s.style.animationDelay = `${i * 0.11}s`; return s; }));
  $(".body", d).prepend(fringe);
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
for (const b of $$("[data-open]")) b.onclick = () => { say("press", false); open($(`#${b.dataset.open}`)); };

/** The drop-down: its choices flip open over what was tapped. Answers the picked value, or null. */
function signpost(anchor, items, current) {
  const d = $("#post"), arms = $(".arms", d), r = anchor.getBoundingClientRect();
  if (d.open) return Promise.resolve(null);
  const H = 64, tall = items.length * H, w = Math.min(290, innerWidth - 48);
  const mid = Math.max(w / 2 + 24, Math.min(innerWidth - w / 2 - 24, r.left + r.width / 2)), top = Math.max(16, Math.min(innerHeight - tall - 16, r.top + r.height / 2 - tall / 2));
  Object.assign(arms.style, { left: `${mid - w / 2}px`, top: `${top}px`, width: `${w}px` });
  return new Promise((done) => {
    let out = false;
    const all = items.map(([value, words, look]) => {
      const a = el("button", `arm ${look || ""}${value === current ? " sel" : ""}`, words);
      a.type = "button";
      if (value === current) a.setAttribute("aria-current", "true");
      a.onclick = () => end(value, a);
      return a;
    });
    const leave = (e) => { e.preventDefault(); end(null); };
    const end = async (value, a) => {
      if (out) return;
      out = true;
      if (a) { buzz(14); all.forEach((x) => x.classList.toggle("sel", x === a)); play(a, [{ transform: "scale(1.09)" }, { transform: "none" }], 420); await wait(200); }
      veil(d, 0, 200);
      all.forEach((x, i) => x.animate([{ transform: "none", opacity: 1 }, { transform: "rotateX(-90deg)", opacity: 0 }], { duration: still ? 1 : 150, delay: still ? 0 : i * 14, easing: "ease-in", fill: "forwards" }));
      await wait(250);
      d.close();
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
    all.forEach((a, i) => play(a, [{ transform: "rotateX(-100deg)", opacity: 0 }, { opacity: 1, offset: 0.1 }, { transform: "none", opacity: 1 }], 640, { delay: still ? 0 : i * 45 }));
  });
}
$("#post").addEventListener("keydown", (e) => { const n = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!n) return; e.preventDefault(); const a = $$(".arm", $("#post")); a[(a.indexOf(document.activeElement) + n + a.length) % a.length].focus(); });

/** A question on a card. Answers the value of the button, or null. One at a time. */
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
      await box.animate([{ transform: "none", opacity: 1 }, { transform: "translateY(60px) scale(.9)", opacity: 0 }], { duration: still ? 1 : 220, easing: "ease-in", fill: "forwards" }).finished.catch(() => {});
      d.close();
      box.getAnimations().forEach((a) => a.cancel());
      d.removeEventListener("cancel", leave);
      input.onkeydown = null;
      raiseLed();
      report();
      done(v);
    };
    $(".choices", d).replaceChildren(...choices.map(([label, v, look]) => { const b = el("button", `key ${look === "go" || look === "b1" ? "hot" : look || ""}`, label); b.type = "button"; b.onclick = () => end(v); return b; }));
    input.onkeydown = (e) => { if (e.key === "Enter") end(choices[0][1]); };
    d.addEventListener("cancel", leave);
    $(".veil", d).onclick = () => end(null);
    d.showModal();
    report();
    veil(d, 1, 220);
    buzz([10, 30, 10]);
    play(box, [{ transform: "translateY(60px) scale(.9)", opacity: 0 }, { transform: "none", opacity: 1 }], 600);
  });
}

/** A short message. A command to copy stays until it is clicked twice. */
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

/* ---------- servers, each with its own creature ---------- */
const DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="2.3"/><circle cx="12" cy="12" r="2.3"/><circle cx="12" cy="19" r="2.3"/></svg>';
let shownServers = "", picking = false, testedNow = false, names = new Map();
const activeAt = () => Math.max(0, view.servers.findIndex((s) => s.id === view.active));
/** The colours of the server at `i`, and its creature once it has been drawn. */
const paint = (n, i) => { n.style.setProperty("--c", hex(CO[i % 5][0])); n.style.setProperty("--c2", hex(CO[i % 5][1])); };
function head(i) {
  const picture = look?.faces[i % 5];
  if (!picture) return el("i", "mark");
  const img = el("img", "face");
  img.alt = "";
  img.src = picture;
  img.style.animationDelay = `${-i * 0.7}s`;
  return img;
}
function drawServers(force) {
  const v = view;
  if (!v) return;
  const key = JSON.stringify([v.servers.map((s) => [s.id, s.name, s.pinned]), v.active, !!look?.faces.length]);
  if (force || key !== shownServers) {
    const before = shownServers ? names : new Map();
    shownServers = key;
    names = new Map(v.servers.map((s) => [s.id, s.name]));
    $("#exits").replaceChildren(...v.servers.map((s, i) => {
      const li = el("li", `srv${s.id === v.active ? " sel" : ""}`), b = el("button", "pick"), words = el("span"), more = el("button", "dots");
      li.dataset.id = s.id;
      paint(li, i);
      b.type = more.type = "button";
      words.append(el("b", "", s.name), el("small"), el("em", "bar"));
      b.append(head(i), words);
      b.setAttribute("aria-current", s.id === v.active);
      b.onclick = () => pick(s.id);
      more.innerHTML = DOTS;
      more.setAttribute("aria-label", `More for ${s.name}`);
      more.onclick = () => edit(s.id, more, li);
      li.append(b, more);
      return li;
    }));
    if (!force && sheet?.id === "servers") $$("#exits li").forEach((li) => {
      const had = before.get(li.dataset.id);
      if (had === undefined) play(li, [{ transform: "translateY(-60px) rotate(-7deg)", opacity: 0 }, { opacity: 1, offset: 0.15 }, { transform: "none", opacity: 1 }], 800);
      else if (had !== names.get(li.dataset.id)) play(li, [{ transform: "rotateX(90deg)" }, { transform: "none" }], 800);
    });
    drawPlate();
  }
  delays();
}
/** Each row's line: what the last test said, with its creature running while it is tested. */
function delays() {
  const v = view, rows = $$("#exits li");
  const testing = (s) => s.delay === "…" || v.busy === "Testing";
  const times = v.servers.map((s) => parseInt(s.delay, 10)).filter((n) => n > 0);
  const best = Math.min(...times), any = v.servers.some(testing);
  v.servers.forEach((s, i) => {
    const row = rows[i];
    if (!row) return;
    const now = testing(s), ms = parseInt(s.delay, 10);
    if (row.classList.contains("test") && !now) { testedNow = true; buzz(12); play(row, [{ transform: "scale(1.04)" }, { transform: "none" }], 500); }
    row.classList.toggle("test", now);
    row.style.setProperty("--ms", ms > 0 ? Math.max(0.12, Math.min(1, 1 - ms / 240)) : 0);
    const fastest = testedNow && !any && times.length > 1 && ms === best;
    const words = now ? "Testing" : s.delay ? `${s.delay}${fastest ? ", fastest" : ""}${s.id === v.active ? ", in use" : ""}` : s.id === v.active ? "In use" : "Tap to use it";
    text($("small", row), words);
  });
  text($("#test"), any ? "Testing" : testedNow ? "Test again" : "Test speed");
  $("#test").disabled = any || !!v.busy;
  drawPlate();
}
async function pick(id) {
  if (picking || view.busy) return;
  const to = view.servers.findIndex((s) => s.id === id);
  if (to < 0) return;
  if (id === view.active) return shut($("#servers"));
  picking = true;
  const row = $$("#exits li")[to];
  if (row) play($(".face, .mark", row), [{ transform: "scale(1.5) rotate(-12deg)" }, { transform: "none" }], 600);
  buzz(16);
  direction = to > activeAt() ? 1 : -1;
  host.send("select", { id });
  await wait(330);
  await shut($("#servers"));
  picking = false;
  play($("#srv"), [{ transform: "scale(1.08)" }, { transform: "none" }], 700);
}
/** The next or the one before: the arrows, a swipe on the name, or beside the scales. */
let direction = 1;
function step(d) {
  const n = view?.servers.length || 0;
  if (n < 2 || view.busy) return;
  direction = d;
  buzz(14);
  play($("#srv"), [{ transform: "perspective(400px) rotateX(-95deg)" }, { transform: "none" }], 700);
  host.send("select", { id: view.servers[(activeAt() + d + n) % n].id });
}
for (const b of $$("[data-step]")) b.onclick = () => step(+b.dataset.step);
{
  const b = $("#srv");
  let x = null, swiped = false;
  b.addEventListener("pointerdown", (e) => { x = e.clientX; swiped = false; });
  b.addEventListener("pointerup", (e) => { if (x === null) return; const d = e.clientX - x; x = null; if (Math.abs(d) > 34) { swiped = true; step(d < 0 ? 1 : -1); } });
  b.addEventListener("pointercancel", () => { x = null; });
  b.onclick = () => { if (swiped) { swiped = false; return; } open($("#servers")); };
}
/** The server's name on the main screen, and the list of them in a wide window. */
let shownPlate = "";
function drawPlate() {
  const v = view, at = activeAt(), active = v.servers.find((s) => s.id === v.active);
  const ms = (s) => (parseInt(s?.delay, 10) > 0 ? s.delay : "");
  const key = JSON.stringify([v.servers.map((s) => [s.id, s.name, ms(s)]), v.active, !!look?.faces.length, !!v.busy]);
  if (key === shownPlate) return;
  shownPlate = key;
  const named = active?.name || "Add your server";
  text($("#srv b"), named);
  text($("#srv small"), ms(active));
  $("#srv > i").replaceChildren(...(look?.faces.length && active ? [head(at)] : []));
  for (const b of $$("[data-step]")) { b.classList.toggle("away", v.servers.length < 2); b.disabled = !!v.busy; }
  const all = el("button", "all", v.servers.length ? "Manage servers" : "Add your server");
  all.type = "button";
  all.onclick = () => open($("#servers"));
  $("#chips").replaceChildren(...v.servers.map((s) => {
    const b = el("button"), i = view.servers.indexOf(s);
    b.type = "button";
    paint(b, i);
    b.setAttribute("aria-current", s.id === v.active);
    b.disabled = !!v.busy;
    b.append(head(i), el("b", "", s.name), el("small", "", ms(s)));
    b.onclick = () => { if (s.id === view.active || view.busy) return; direction = i > activeAt() ? 1 : -1; buzz(14); host.send("select", { id: s.id }); };
    return b;
  }), all);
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
$("#test").onclick = () => { testedNow = false; buzz([10, 60, 10, 60, 30]); host.send("test"); };
$("#addsrv").onclick = async (e) => { const how = await signpost(e.currentTarget, [["paste", "Paste a link"], ["scan", "Scan a QR code"]]); if (how) host.send(how); };
$("#addf").onsubmit = (e) => {
  e.preventDefault();
  const link = $("#link").value;
  $("#link").value = "";
  if (link.trim()) host.send("add", { link });
};

/* ---------- exceptions: apps are scales, lifted when they go straight out ---------- */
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
  i.style.backgroundColor = COLORS[[...a.id].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length];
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
  text($("#how"), android ? `Tap an app to change which way it goes.${around ? " Boxcar always goes straight out, so it can send files." : ""}` : "Tap a program to change which way it goes.");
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
  led(on ? "Virtual machines go straight out." : "Virtual machines go through your server.");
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
    play(n, me ? [{ transform: `translate(${x}px,${y}px)` }, { transform: `translate(${x / 2}px,${y / 2 - 30}px) rotateX(${out ? 160 : -160}deg) scale(1.2)`, offset: 0.45 }, { transform: "none" }] : [{ transform: `translate(${x}px,${y}px)` }, { transform: "none" }], me ? 520 : 600, me ? { easing: "ease-in-out" } : {});
    if (me) n.focus({ preventScroll: true, focusVisible: false });
  }
}
$("#find").oninput = () => drawZones();
$("#progf").onsubmit = (e) => { e.preventDefault(); const name = $("#prog").value.trim(); $("#prog").value = ""; if (name) host.send("addProgram", { name }); };

/* websites */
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
    const fall = li.animate([{ transform: "none" }, { transform: "rotate(9deg)", offset: 0.3 }, { transform: "translateY(60vh) rotate(60deg)", opacity: 0 }], { duration: still ? 1 : 620, easing: "ease-in-out", fill: "forwards" });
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

/* ---------- scales: skins that open with protected days ---------- */
const days = (n) => `${n} ${n === 1 ? "day" : "days"}`;
function drawSkins() {
  if (!view) return;
  const pictures = look?.pics() || [];
  text($("#days"), `Protected on ${days(view.days)}. More days open more.`);
  $("#bays").replaceChildren(...SKINS.map((k, i) => {
    const locked = k.need > view.days, left = k.need - view.days, b = el("button", `bay${locked ? " locked" : ""}`);
    b.type = "button";
    b.dataset.skin = k.id;
    let picture = el("i", "mark");
    if (pictures[i]) { picture = el("img"); picture.alt = ""; picture.src = pictures[i]; }
    b.append(picture, el("b", "", k.name), el("small", "", locked ? `${days(left).replace(" ", " more ")}` : i === S.skin ? "In use" : "Use it"));
    b.setAttribute("aria-pressed", i === S.skin);
    b.onclick = () => {
      if (locked && !look) { play(b, [{ transform: "translateX(-9px)" }, { transform: "none" }], 600); return led(`Opens after ${left} more protected ${left === 1 ? "day" : "days"}.`); }
      // A locked one can be tried on for a few seconds.
      if (locked) { look.tryOut(i); led(`Trying ${k.name}. It's yours after ${left} more ${left === 1 ? "day" : "days"}.`); if (!wide()) shut($("#skins")); return; }
      if (view.busy) return;
      setSkin(k.id);
      host.send("set", { key: "car", value: k.id });
      drawSkins();
      const n = $(`.bay[data-skin=${k.id}]`);
      n.focus({ focusVisible: false });
      play(n, [{ transform: "scale(.88)" }, { transform: "none" }], 600);
    };
    return b;
  }));
}
/** The saved name is kept where the Road look kept its car, so an old car still means a skin. */
function setSkin(saved) {
  const i = skinAt(saved);
  if (S.skin === i) return;
  S.skin = i;
  say("skin");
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

$("#ads").onclick = () => {
  if (!view || view.busy) return;
  const on = !view.prefs.ads;
  buzz(12);
  $("#ads").setAttribute("aria-checked", on);
  say("press", true);
  play($("#ads svg"), [{ transform: "perspective(120px) rotateX(-80deg) scale(.8)" }, { transform: "perspective(120px) rotateX(20deg) scale(1.2)", offset: 0.5 }, { transform: "none" }], 700);
  led(on ? "Ads are blocked." : view.prefs.dns === "own" ? "Underpass's list is off. Your own DNS may still block ads." : "Ads can pass. Traffic still goes through your server.");
  host.send("set", { key: "ads", value: on });
};
$("#paused button").onclick = () => host.send("resume");
$("#notices button").onclick = () => host.send("notifications");

/* ---------- what is true ---------- */
let shownMode = false;
function render(v) {
  view = v;
  measure(v);
  const mode = { off: "off", connecting: "connecting", on: "on", no_answer: "lost", held: "lost" }[v.state] || "off";
  const active = v.servers.find((s) => s.id === v.active);
  const server = v.server || active?.name || "";
  const at = Math.max(0, v.servers.findIndex((s) => (v.server ? s.name === v.server : s.id === v.active)));
  const was = S.mode, moved = mode !== was;
  const trip = moved && was === "on" && mode === "off" && total ? `${size(total)} went through ${lastServer}.` : "";
  if (moved) S.p = 0;
  Object.assign(S, { mode, ads: v.prefs.ads, days: v.days, count: v.servers.length });
  document.body.dataset.m = mode;
  document.body.toggleAttribute("data-setup", !!v.setup);
  total = v.seconds !== null && v.rx !== null ? v.rx + v.tx : 0;
  lastServer = server;
  setSkin(v.car);
  if (at !== S.cur || !shownMode) {
    S.cur = at;
    say("pick", direction);
    direction = 1;
  }
  // The sheets and glows wear the colours of the server's armor.
  for (const [name, n] of [["--a", 0], ["--b", 1], ["--g", 4]]) document.documentElement.style.setProperty(name, hex(CO[at % 5][n]));

  $("#paused").hidden = !v.paused;
  $("#notices").hidden = v.notices !== false;
  text($("#paused span"), v.paused === 1 ? "Lastgig has paused 1 app." : `Lastgig has paused ${v.paused} apps.`);
  const [big, detail] = v.setup
    ? ["Underpass", v.setup === "outdated" ? "This version has a newer helper. Install it to go on." : "Underpass needs a small helper to run a VPN on this computer. It asks for your password once."]
    : HEAD[v.state]?.(v) || ["No helper", "Restart Underpass."];
  headline(big, detail);

  if (moved) say("mode", was);
  shownMode = true;
  if (trip) led(trip);

  const live = v.seconds !== null;
  num($("#nd"), live ? `${size(rates[0])}/s` : "–");
  num($("#nu"), live ? `${size(rates[1])}/s` : "–");
  num($("#nt"), live && v.rx !== null ? size(total) : "–");
  num($("#ntime"), live ? clock(v.seconds) : "–");

  $("#ads").setAttribute("aria-checked", v.prefs.ads);
  const excepted = v.sites.length + (v.platform === "android" ? v.skipped : v.programs.length + (v.prefs.vms ? 1 : 0));
  text($("#exc"), excepted ? `Exceptions ${excepted}` : "Exceptions");
  text($("#go b"), v.busy || (v.setup ? (v.setup === "outdated" ? "Update the helper" : "Set up") : mode === "off" ? "Connect" : mode === "connecting" ? "Cancel" : "Disconnect"));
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
  $("#none").hidden = v.servers.length > 0;
  $("#test").hidden = !v.servers.length;
  $("#addsrv").hidden = !android;
  $("#addf").hidden = android;
  drawPlate();
  if (!picking) drawServers();

  for (const b of $$("#go, #ads, #paused button, #notices button, #addsrv, #addf button, #ownf button, #settings input, #dns, #sitef button, #progf button, #vpn, #upd")) {
    b.disabled = !!v.busy;
  }
  measureFree();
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
sleeping();
requestAnimationFrame(frame);
addEventListener("resize", () => { measureFree(); });
new ResizeObserver(measureFree).observe($("#top"));
const module = window.Android ? "./host-android.js" : "./host-linux.js";
import(module).then(({ start }) => { host = start(ui); });

// The picture is extra: without it, or after it took the page down (`?flat`), everything still works.
if (!location.search.includes("flat")) {
  import("./scales.js").then(({ scales }) => {
    look = scales(core);
    if (!look || !view) return;
    say("pick", 1);
    // It missed what happened before it was here.
    if (S.mode !== "off") say("mode", "off");
    drawServers(true);
  }).catch((e) => console.error(e));
}
