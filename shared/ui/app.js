// The Road look, shared by the Android and the Linux app. It draws what the host
// (host-android.js or host-linux.js) says is true and tells it what was tapped.
// Server names come from links, so they only ever go in as text.

const $ = (q) => document.querySelector(q);
const DNS = { "1.1.1.1": "Cloudflare", "1.0.0.1": "Cloudflare, second", "8.8.8.8": "Google", "94.140.14.14": "AdGuard", own: "My own" };
const text = (node, words) => { if (node.textContent !== words) node.textContent = words; };
const size = (b) => (b < 1e3 ? `${Math.round(b)} B` : b < 1e6 ? `${(b / 1e3).toFixed(0)} kB` : b < 1e9 ? `${(b / 1e6).toFixed(1)} MB` : `${(b / 1e9).toFixed(2)} GB`);
const clock = (s) => `${s >= 3600 ? Math.floor(s / 3600) + ":" : ""}${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

/* ---------- what the scene reads ---------- */

/** `mode` is off, connecting, on or lost; `p` is how far connecting looks to be, 0 to 1. */
const state = { mode: "off", p: 0, down: 0, up: 0, server: "", ads: true };
const listeners = {};
export const core = {
  s: state,
  on: (event, f) => (listeners[event] ||= []).push(f),
  cur: () => ({ n: state.server || "Your server" }),
  // Tapping the toy phone only ever connects: a stray tap must not open the way out.
  main: () => state.mode === "off" && view && !view.setup && host.send("connect"),
  servers: () => open($("#servers")),
  still: matchMedia("(prefers-reduced-motion: reduce)").matches,
  /** Calls `draw(seconds since the last one, seconds in all)` at most 30 times a second, and not while hidden. */
  loop(draw) {
    let last = 0, total = 0;
    const frame = (now) => {
      requestAnimationFrame(frame);
      if (document.hidden || now - last < 31) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      total += dt;
      if (state.mode === "connecting") state.p = Math.min(0.9, state.p + dt / 3.4);
      draw(dt, total);
    };
    requestAnimationFrame(frame);
  },
};
const say = (event) => (listeners[event] || []).forEach((f) => f());

/* ---------- drawing ---------- */

let host = null;
let view = null;
let sample = null;
let rates = [0, 0];

/** Plays a CSS animation again from the start. */
function replay(node, name) {
  node.classList.remove(name);
  void node.offsetWidth;
  node.classList.add(name);
}

function measure(v) {
  if (v.seconds === null || v.rx === null) { sample = null; rates = [0, 0]; return; }
  const at = performance.now();
  if (!sample) sample = { at, rx: v.rx, tx: v.tx };
  else if (at - sample.at >= 900) {
    const seconds = (at - sample.at) / 1000;
    rates = [Math.max(0, v.rx - sample.rx) / seconds, Math.max(0, v.tx - sample.tx) / seconds];
    sample = { at, rx: v.rx, tx: v.tx };
  }
}

const HEAD = {
  off: (v) => ["Not protected", v.problem || "Your traffic is not going through your server."],
  connecting: (v) => ["Connecting", v.problem || `Checking that ${v.server} answers.`],
  on: (v) => ["Protected", `through ${v.server}`],
  no_answer: (v) => ["No answer", v.problem || "Your server isn't answering. Traffic is held. Check your internet, or pick another server."],
  held: (v) => ["Traffic is held", v.problem || "Pick another server, or disconnect."],
};

let shownList = "";
let shownChips = "";
/** "My own" was chosen in the list, and its address may still be typed. */
let typingOwn = false;

function render(v) {
  view = v;
  measure(v);
  const mode = { off: "off", connecting: "connecting", on: "on", no_answer: "lost", held: "lost" }[v.state] || "off";
  const active = v.servers.find((s) => s.id === v.active);
  const server = v.server || active?.name || "";
  const moved = mode !== state.mode, renamed = server !== state.server;
  if (moved) state.p = 0;
  Object.assign(state, { mode, server, ads: v.prefs.ads, down: rates[0] / 1e6, up: rates[1] / 1e6 });
  if (moved) say("mode");
  if (renamed) say("pick");
  if (moved) replay($("#state"), "swing");
  document.body.dataset.m = mode;

  const [headline, detail] = v.setup ? ["Underpass", "Set up once to begin."] : HEAD[v.state]?.(v) || ["No helper", "Restart Underpass."];
  text($("#state h1"), headline);
  text($("#state p"), detail);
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

  const live = v.seconds !== null;
  text($("#nd"), live ? `${size(rates[0])}/s` : "–");
  text($("#nu"), live ? `${size(rates[1])}/s` : "–");
  text($("#nt"), live && v.rx !== null ? size(v.rx + v.tx) : "–");
  text($("#ntime"), live ? clock(v.seconds) : "–");

  $("#ads input").checked = v.prefs.ads;
  text($("#ads small"), v.prefs.ads ? "Turn off if a site or app breaks."
    : v.prefs.dns === "own" ? "Underpass's list is off. Your own DNS may still block ads." : "Off. Traffic still goes through your server.");
  const count = v.servers.length;
  text($("#srv small"), count > 1 ? `Server, 1 of ${count}` : "Server");
  const named = active?.name || "Add your server";
  if ($("#srv b").textContent && $("#srv b").textContent !== named) replay($("#srv b"), "arrive");
  text($("#srv b"), named);
  text($("#srv em"), count > 1 ? "Switch" : count ? "Add more" : "Add");
  const excepted = v.sites.length + (v.platform === "android" ? v.skipped : v.programs.length);
  text($("#exc"), excepted ? `Exceptions ${excepted}` : "Exceptions");
  text($("#go"), v.busy || (mode === "off" ? "Connect" : mode === "connecting" ? "Cancel" : "Disconnect"));
  $("#more i").hidden = !v.update;

  // Settings
  for (const box of document.querySelectorAll("#settings [data-k]")) {
    if (box.type === "checkbox") box.checked = v.prefs[box.dataset.k];
    else if (document.activeElement !== box) box.value = box.dataset.k === "dns" && typingOwn ? "own" : v.prefs[box.dataset.k];
  }
  const android = v.platform === "android";
  text($("#onstart"), android ? "Connect again after a restart" : "Connect when Underpass opens");
  if (v.prefs.dns === "own") typingOwn = false;
  $("#own").hidden = !(typingOwn || v.prefs.dns === "own");
  text($("#ownstate"), v.own ? `Saved: ${v.own}. It is kept encrypted and not shown again.` : "Type the address. It is used once it answers.");

  // Exceptions
  $("#lockdown").hidden = !(v.lockdown && (v.skipped || v.boxcar));
  $("#boxcar").hidden = !v.boxcar;
  $("#apps").hidden = !android;
  text($("#apps"), v.skipped ? `Choose apps, ${v.skipped} chosen` : "Choose apps");
  $("#progs").hidden = $("#progf").hidden = android;
  const chips = JSON.stringify([v.sites, v.programs]);
  if (chips !== shownChips) {
    shownChips = chips;
    chipList($("#sites"), v.sites, (site) => host.send("removeSite", { site }));
    chipList($("#progs"), v.programs || [], (name) => host.send("removeProgram", { name }));
  }
  $("#vpn").hidden = !android;
  text($("#note"), android
    ? "For no leaks when the VPN stops: open Android's VPN settings, tap the gear beside Underpass, and turn on Always-on VPN and Block connections without VPN."
    : "Closing this window disconnects and puts your network back.");
  text($("#upd"), v.update ? `Update to ${v.update}` : "Check for updates");
  text($("#version"), `Version ${v.version}`);

  // Servers. Rebuilt only when they change, so a tap never lands on a button that was just replaced.
  $("#broken").hidden = !v.broken;
  text($("#broken"), v.broken || "");
  $("#none").hidden = v.servers.length > 0;
  $("#test").hidden = !v.servers.length;
  $("#scan").hidden = !android;
  $("#paste").hidden = !android;
  $("#addf").hidden = android;
  text($("#another"), v.servers.length ? "Add another server" : "Add your server");
  const list = JSON.stringify([v.servers, v.active]);
  if (list !== shownList) {
    shownList = list;
    $("#list").replaceChildren(...v.servers.map((s) => {
      const li = document.createElement("li"), pick = document.createElement("button"), drop = document.createElement("button");
      const name = document.createElement("span"), delay = document.createElement("i"), edit = document.createElement("button");
      pick.type = drop.type = edit.type = "button";
      pick.className = "pick";
      pick.setAttribute("aria-current", s.id === v.active);
      name.textContent = s.name;
      delay.textContent = [s.id === v.active ? "In use" : "", s.delay].filter(Boolean).join(", ");
      pick.append(name, delay);
      pick.onclick = () => { $("#servers").close(); host.send("select", { id: s.id }); };
      edit.className = "drop";
      edit.textContent = "✎";
      edit.setAttribute("aria-label", `Rename ${s.name}`);
      edit.onclick = () => rename(s);
      drop.className = "drop";
      drop.textContent = "✕";
      drop.setAttribute("aria-label", `Remove ${s.name}`);
      drop.onclick = () => remove(s);
      li.append(pick, edit, drop);
      return li;
    }));
  }
  for (const b of document.querySelectorAll("#main button:not(#more):not(#srv):not(#exc), #main input, #setup button, #servers button:not([data-x]), #settings button:not([data-x]), #settings input, #settings select, #exceptions form button, #apps, .chips button")) {
    b.disabled = !!v.busy;
  }
}

function chipList(node, items, drop) {
  node.replaceChildren(...items.map((item) => {
    const li = document.createElement("li"), name = document.createElement("span"), b = document.createElement("button");
    name.textContent = item;
    b.type = "button";
    b.className = "drop";
    b.textContent = "✕";
    b.setAttribute("aria-label", `Remove ${item}`);
    b.onclick = () => drop(item);
    li.append(name, b);
    return li;
  }));
}

/* ---------- sheets, questions and words ---------- */

function sheets() {
  host?.sheet?.(!!document.querySelector("dialog[open]"));
}
function open(dialog) {
  if (!dialog.open) dialog.showModal();
  sheets();
}

/** A question with buttons; answers the value of the one tapped, or null. */
function question(title, words, choices, typed) {
  const dialog = $("#ask"), input = $("#answer");
  input.hidden = typed === undefined;
  input.value = typed || "";
  text(dialog.querySelector("h2"), title);
  text(dialog.querySelector("p"), words);
  return new Promise((done) => {
    dialog.querySelector(".choices").replaceChildren(...choices.map(([label, value, look]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.className = look || "";
      b.onclick = () => dialog.close(value);
      return b;
    }));
    dialog.returnValue = "";
    dialog.addEventListener("close", () => done(dialog.returnValue || null), { once: true });
    open(dialog);
  });
}

async function rename(s) {
  const choice = await question("Name this server", "Leave it empty to use the name from its link.", [["Save", "save", "b1"], ["Cancel", "no"]], s.name);
  if (choice === "save") host.send("rename", { id: s.id, name: $("#answer").value });
}

async function remove(s) {
  const choice = await question(`Remove ${s.name}?`, "You'd need its link to add it again.", [
    ["Keep it", "keep", "b1"], ...(s.pinned ? [["Forget its key", "forget"]] : []), ["Remove", "remove"],
  ]);
  if (choice === "remove") host.send("remove", { id: s.id });
  if (choice === "forget") host.send("forget", { id: s.id });
}

let toastTimer;
function toast(words) {
  const box = $("#toast");
  // Above an open sheet, which is drawn over everything else.
  (document.querySelector("dialog[open]") || document.body).append(box);
  box.textContent = words;
  box.hidden = false;
  clearTimeout(toastTimer);
  // A command to copy stays until it is clicked twice.
  if (!words.includes("\n")) toastTimer = setTimeout(() => (box.hidden = true), 5000);
  box.ondblclick = () => (box.hidden = true);
}

/* ---------- taps ---------- */

$("#go").onclick = () => {
  if (state.mode !== "off") host.send("disconnect");
  else if (view.servers.length) host.send("connect");
  else open($("#servers"));
};
$("#srv").onclick = () => open($("#servers"));
$("#exc").onclick = () => { open($("#exceptions")); host.send("programs"); };
$("#notices button").onclick = () => host.send("notifications");
$("#more").onclick = () => open($("#settings"));
$("#ads input").onchange = (e) => host.send("set", { key: "ads", value: e.target.checked });
$("#paused button").onclick = () => host.send("resume");
$("#setup button").onclick = () => host.send("setUp");
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.addEventListener("click", (e) => (e.target.closest("[data-x]") || e.target === dialog) && dialog.close());
  dialog.addEventListener("close", () => { document.body.append($("#toast")); sheets(); });
}
$('#settings [data-k="dns"]').append(...Object.entries(DNS).map(([value, name]) => new Option(name, value)));
for (const box of document.querySelectorAll("#settings [data-k]")) {
  box.onchange = () => {
    if (box.dataset.k === "dns") {
      // Without a saved address there is nothing to switch to yet.
      typingOwn = box.value === "own";
      if (typingOwn) $("#own").hidden = false;
      if (typingOwn && !view.own) return;
      typingOwn = false;
    }
    host.send("set", { key: box.dataset.k, value: box.type === "checkbox" ? box.checked : box.value });
  };
}
for (const [id, command] of [["test", "test"], ["paste", "paste"], ["scan", "scan"], ["apps", "apps"], ["vpn", "vpnSettings"]]) {
  $(`#${id}`).onclick = () => host.send(command);
}
$("#upd").onclick = () => host.send(view.update ? "update" : "check");
for (const [form, input, command, key] of [["#ownf", "#owna", "dns", "address"], ["#sitef", "#site", "addSite", "site"], ["#progf", "#prog", "addProgram", "name"]]) {
  $(form).onsubmit = (e) => {
    e.preventDefault();
    const value = $(input).value.trim();
    $(input).value = "";
    if (value) host.send(command, { [key]: value });
  };
}
$("#addf").onsubmit = (e) => {
  e.preventDefault();
  const link = $("#link").value;
  $("#link").value = "";
  if (link.trim()) host.send("add", { link });
};

/* ---------- start ---------- */

const ui = {
  render,
  toast,
  /** The programs running now, to pick an exception from. */
  programs: (names) => $("#running").replaceChildren(...names.map((n) => new Option(n))),
  question,
  /** Android's Back: closes the sheet on top. */
  back: () => [...document.querySelectorAll("dialog[open]")].pop()?.close(),
};
const module = window.Android ? "./host-android.js" : "./host-linux.js";
import(module).then(({ start }) => { host = start(ui); });

// The picture is extra: without it, or after it took the page down (`?flat`), everything still works.
if (!location.search.includes("flat")) {
  import("./road.js").then(({ road }) => road(core)).catch(() => {});
}
