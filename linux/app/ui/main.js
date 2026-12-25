// The placeholder window. It only shows what `view` answers, so a new design
// replaces this folder and nothing else.
"use strict";

const { invoke } = window.__TAURI__.core;
const app = document.getElementById("app");
const DNS = { "1.1.1.1": "Cloudflare", "1.0.0.1": "Cloudflare, second", "8.8.8.8": "Google", "94.140.14.14": "AdGuard, blocks ads too" };

let view = null;
let delays = {};
let busy = "";
let found = null;
let typed = "";
let shown = "";
let traffic = null;
let last = null;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== false));
  return node;
}

function button(words, tap, more = "") {
  return el("button", { textContent: words, className: more, onclick: tap, disabled: !!busy });
}

let toastTimer;
function say(words) {
  const toast = document.getElementById("toast");
  toast.textContent = words;
  toast.hidden = false;
  clearTimeout(toastTimer);
  // A command to copy stays until it is clicked away.
  if (!words.includes("\n")) toastTimer = setTimeout(() => (toast.hidden = true), 6000);
  toast.ondblclick = () => (toast.hidden = true);
}

/** A question with buttons; answers the value of the one tapped, or null. */
function question(title, words, choices) {
  const dialog = document.getElementById("dialog");
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector("p").textContent = words;
  return new Promise((done) => {
    dialog.querySelector(".row").replaceChildren(
      ...choices.map(([label, value]) => el("button", { textContent: label, onclick: () => dialog.close(value) })),
    );
    dialog.returnValue = "";
    dialog.onclose = () => done(dialog.returnValue || null);
    dialog.showModal();
  });
}

/** Runs one change at a time, says what went wrong, and shows what is true after. */
async function act(doing, work) {
  if (busy) return;
  busy = doing;
  draw(true);
  try {
    await work();
  } catch (e) {
    say(String(e));
  }
  busy = "";
  await refresh(true);
}

async function connect() {
  const answer = await invoke("connect");
  if (!answer.ask) return;
  const { id, name, pin } = answer.ask;
  const choice = await question(
    "Trust this server?",
    `The certificate of ${name} is self-made or unusual. That is normal for a server you set up yourself.\n\n` +
      `If it is yours, Underpass remembers its key and stops if the key ever changes.\n\nKey: ${pin.slice(0, 16)}`,
    [["Don't connect", "no"], ["Trust", "yes"]],
  );
  if (choice !== "yes") return;
  await invoke("trust", { id, pin });
  await connect();
}

/** Something the engine reads was changed, so a running connection starts again. */
async function changed() {
  if (view.status?.state !== "off") await connect();
}

function change(key, value) {
  const prefs = { ...view.prefs, [key]: value };
  view.prefs = prefs;
  act("", async () => {
    await invoke("settings", { ads: prefs.ads, dns: prefs.dns, home: prefs.home, onStart: prefs.on_start });
    if (key !== "on_start") await changed();
  });
}

function toggle(words, key) {
  const box = el("input", { type: "checkbox", checked: view.prefs[key], disabled: !!busy });
  box.onchange = () => change(key, box.checked);
  return el("label", {}, words, box);
}

const size = (b) => (b < 1e3 ? `${b} B` : b < 1e6 ? `${(b / 1e3).toFixed(1)} kB` : b < 1e9 ? `${(b / 1e6).toFixed(1)} MB` : `${(b / 1e9).toFixed(2)} GB`);
const clock = (s) => `${s >= 3600 ? Math.floor(s / 3600) + ":" : ""}${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

function liveText() {
  const seconds = view.status?.seconds;
  if (seconds === undefined) return "";
  const lines = [`Connected for ${clock(seconds)}`];
  if (traffic) {
    if (last) lines.push(`↓ ${size(Math.max(0, traffic[0] - last[0]))}/s   ↑ ${size(Math.max(0, traffic[1] - last[1]))}/s`);
    lines.push(`Total ↓ ${size(traffic[0])}   ↑ ${size(traffic[1])}`);
  }
  return lines.join("\n");
}

function setUpScreen() {
  const again = view.helper === "outdated";
  return [
    el("h1", { textContent: "Underpass" }),
    el("p", { textContent: again ? "This version has a newer helper. Install it to go on." : "Underpass needs a small helper to run a VPN on this computer. It asks for your password once." }),
    button(busy || (again ? "Update the helper" : "Set up"), () => act("Setting up…", () => invoke("set_up")), "wide big"),
  ];
}

function mainScreen() {
  const status = view.status || {};
  const state = status.state || "off";
  const server = status.server || "";
  const [headline, detail, color] = {
    off: ["Not connected", status.problem || "Your traffic is not going through your server.", ""],
    connecting: ["Connecting…", `Checking that ${server} answers.`, ""],
    on: ["Connected", `Every app goes through ${server}.`, "good"],
    no_answer: ["The server isn't answering", status.problem || "Traffic is held, not sent around the VPN. Check your internet, or pick another server.", "warn"],
    held: ["Not working, traffic is held", status.problem || "", "warn"],
  }[state] || ["The helper isn't answering", "Restart Underpass.", "bad"];
  const on = state !== "off";

  const servers = view.servers.map((s) =>
    el("div", { className: "row" },
      button(`${s.id === view.active ? "●" : "○"}  ${s.name}${delays[s.id] ? "   " + delays[s.id] : ""}`,
        () => act("", async () => { await invoke("select_server", { id: s.id }); view.active = s.id; await changed(); }), "grow"),
      button("Remove", async () => {
        const choice = await question(`Remove ${s.name}?`, "You'd need its link to add it again.",
          [["Keep", "keep"], ...(s.pinned ? [["Forget its key", "forget"]] : []), ["Remove", "remove"]]);
        if (choice === "remove") act("", () => invoke("remove_server", { id: s.id }));
        if (choice === "forget") act("", async () => { await invoke("trust", { id: s.id, pin: "" }); if (s.id === view.active) await changed(); });
      })));

  const link = el("input", { type: "password", className: "grow", placeholder: "Paste a vless:// link", value: typed, autocomplete: "off", disabled: !!busy });
  link.setAttribute("aria-label", "Server link");
  link.oninput = () => (typed = link.value);
  const add = () => act("", async () => { say(`Added ${await invoke("add_server", { link: typed })}.`); typed = ""; await changed(); });
  link.onkeydown = (e) => e.key === "Enter" && add();

  const dns = el("select", { disabled: !!busy }, ...Object.entries(DNS).map(([value, name]) => el("option", { value, textContent: name })));
  dns.value = view.prefs.dns;
  dns.onchange = () => change("dns", dns.value);

  return [
    el("h1", { textContent: "Underpass" }),
    el("p", { className: `headline ${color}`, textContent: headline }),
    el("p", { textContent: detail }),
    el("p", { id: "live", textContent: liveText() }),
    button(busy === "Connecting…" ? busy : on ? "Disconnect" : "Connect",
      () => (on ? act("Disconnecting…", () => invoke("disconnect")) : act("Connecting…", connect)), "wide big"),
    el("h2", { textContent: "Servers" }),
    view.broken ? el("p", { className: "bad", textContent: view.broken }) : null,
    view.servers.length ? null : el("p", { textContent: "Copy a vless:// link, paste it below and tap Add." }),
    ...servers,
    view.servers.length ? button("Test speed", () => act("", async () => {
      for (const [id, ms] of await invoke("test_speed")) delays[id] = ms === null ? "no answer" : `${ms} ms`;
    }), "wide") : null,
    el("div", { className: "row" }, link, button("Add", add)),
    el("h2", { textContent: "Settings" }),
    toggle("Block ads (AdGuard's list)", "ads"),
    el("label", {}, "DNS", dns),
    toggle("Reach your home network directly", "home"),
    toggle("Connect when Underpass opens", "on_start"),
    el("p", { className: "quiet", textContent: "Closing this window disconnects and puts your network back." }),
    found
      ? button(`Update to ${found}`, () => act("Updating…", () => invoke("update")), "wide")
      : button("Check for updates", () => act("", async () => {
          found = await invoke("newer");
          if (!found) say("You have the newest version.");
        }), "wide"),
    el("p", { className: "quiet", textContent: `Version ${view.version}` }),
  ];
}

/** Redraws only when something changed, so typing and open lists aren't lost. */
function draw(force) {
  if (!view) return;
  const { status, ...rest } = view;
  const now = JSON.stringify([rest, status?.state, status?.problem, status?.server, found, busy]);
  const live = document.getElementById("live");
  if (!force && now === shown) {
    if (live) live.textContent = liveText();
    return;
  }
  shown = now;
  app.replaceChildren(...(view.helper === "ok" ? mainScreen() : setUpScreen()).filter(Boolean));
}

async function refresh(force) {
  try {
    view = await invoke("view");
  } catch (e) {
    say(String(e));
    return;
  }
  draw(force);
}

async function tick() {
  if (!busy) {
    // The helper restarted under us, holding the traffic: ask again.
    if (view?.helper === "ok" && view.prefs.wanted && (await invoke("lost"))) {
      await act("Connecting…", connect);
    }
    last = traffic;
    traffic = await invoke("traffic");
    await refresh(false);
  }
  setTimeout(tick, 1000);
}

(async () => {
  await refresh(true);
  if (view?.helper === "ok" && view.prefs.on_start && view.prefs.wanted) await act("Connecting…", connect);
  tick();
  invoke("newer").then((v) => { found = v; draw(true); }, () => {});
})();
