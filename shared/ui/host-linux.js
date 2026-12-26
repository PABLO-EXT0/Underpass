// The Linux window: asks the app what is true every second, and runs one change at a time.
export function start(ui) {
  const { invoke } = window.__TAURI__.core;
  let view = null;
  let delays = {};
  let busy = "";
  let found = null;
  let traffic = null;
  // The connect at startup, which is tried until it works. At boot the network may not be up yet.
  let starting = { tries: 0, next: 0, why: "" };

  const waiting = () => Boolean(starting?.tries) && (view.status?.state || "off") === "off";

  function draw() {
    if (!view) return;
    const status = view.status || {};
    ui.render({
      platform: "linux",
      setup: view.helper === "ok" ? null : view.helper,
      // Shown as connecting while it waits, so that Disconnect is there to stop it.
      state: waiting() ? "connecting" : status.state || "off",
      problem: waiting() ? starting.why : status.problem || "",
      server: status.server || "",
      seconds: status.state && status.state !== "off" && status.seconds !== undefined ? status.seconds : null,
      rx: traffic ? traffic[0] : null,
      tx: traffic ? traffic[1] : null,
      paused: 0,
      servers: view.servers.map((s) => ({ ...s, delay: delays[s.id] || "" })),
      active: view.active || "",
      broken: view.broken || "",
      prefs: { ads: view.prefs.ads, dns: view.prefs.dns, home: view.prefs.home, vms: view.prefs.vms, onStart: view.prefs.on_start },
      skipped: 0,
      chosen: [],
      boxcar: false,
      car: view.prefs.car || "hatch",
      days: view.prefs.days || 0,
      sites: view.prefs.sites || [],
      programs: view.prefs.programs || [],
      own: view.own || "",
      lockdown: false,
      notices: true,
      version: view.version,
      update: found,
      busy,
    });
  }

  async function refresh() {
    try {
      view = await invoke("view");
    } catch (e) {
      ui.toast(String(e));
      return;
    }
    draw();
  }

  /** Runs one change at a time, says what went wrong, and shows what is true after. */
  async function act(doing, work) {
    if (busy) return;
    busy = doing;
    draw();
    try {
      await work();
    } catch (e) {
      ui.toast(String(e));
    }
    busy = "";
    await refresh();
  }

  async function connect(startup = false) {
    const answer = await invoke("connect", { startup });
    if (!answer.ask) return;
    const { id, name, pin } = answer.ask;
    const choice = await ui.question(
      "Trust this server?",
      `The certificate of ${name} is self-made or unusual. That is normal for a server you set up yourself.\n\n` +
        `If it is yours, Underpass remembers its key and stops if the key ever changes.\n\nKey: ${pin.slice(0, 16)}`,
      [["Trust", "yes", "b1"], ["Don't connect", "no"]],
    );
    if (choice !== "yes") return;
    await invoke("trust", { id, pin });
    await connect();
  }

  /** Something the engine reads was changed, so a running connection starts again. */
  async function changed() {
    await refresh();
    if (view.status?.state && view.status.state !== "off") await connect();
  }

  /** One more go at connecting at startup, when it is time for one. */
  async function startUp() {
    if (view?.helper !== "ok") return;
    if (!view.prefs.on_start || !view.prefs.wanted || (view.status?.state || "off") !== "off") {
      starting = null;
      return;
    }
    if (Date.now() < starting.next) return;
    await act("Connecting", async () => {
      const mine = starting;
      try {
        await connect(true);
        starting = null;
      } catch (e) {
        // Said once, and then only shown, while it keeps trying: soon at first, then twice a minute.
        if (!mine.tries) ui.toast(String(e));
        mine.why = String(e);
        mine.tries += 1;
        mine.next = Date.now() + Math.min(2000 * mine.tries, 30000);
      }
    });
  }

  const commands = {
    connect: () => act("Connecting", () => connect()),
    disconnect: () => act("Stopping", () => invoke("disconnect")),
    setUp: () => act("Setting up…", () => invoke("set_up")),
    select: ({ id }) => act("Switching", async () => {
      await invoke("select_server", { id });
      await changed();
    }),
    remove: ({ id }) => act("Removing", () => invoke("remove_server", { id })),
    forget: ({ id }) => act("Forgetting", async () => {
      await invoke("trust", { id, pin: "" });
      if (id === view.active) await changed();
    }),
    add: ({ link }) => act("Adding", async () => {
      ui.toast(`Added ${await invoke("add_server", { link })}.`);
      await changed();
    }),
    set: ({ key, value }) => {
      if (busy) return draw(); // Puts the switch back.
      // Only the look: nothing reconnects.
      if (key === "car") {
        view.prefs.car = value;
        return invoke("car", { name: value }).then(refresh, (e) => ui.toast(String(e)));
      }
      const prefs = { ...view.prefs, [key === "onStart" ? "on_start" : key]: value };
      view.prefs = prefs;
      act(key === "onStart" ? "Saving" : "Applying", async () => {
        await invoke("settings", { ads: prefs.ads, dns: prefs.dns, home: prefs.home, vms: prefs.vms, onStart: prefs.on_start });
        if (key !== "onStart") await changed();
      });
    },
    rename: ({ id, name }) => act("Saving", () => invoke("rename_server", { id, name })),
    dns: ({ address }) => act("Checking", async () => {
      ui.toast(`Your DNS answered (${await invoke("own_dns", { address })}) and is in use.`);
      await changed();
    }),
    addSite: ({ site }) => act("Applying", async () => {
      await invoke("add_site", { site });
      await changed();
    }),
    removeSite: ({ site }) => act("Applying", async () => {
      await invoke("remove_site", { site });
      await changed();
    }),
    addProgram: ({ name }) => act("Applying", async () => {
      await invoke("add_program", { name });
      await changed();
    }),
    removeProgram: ({ name }) => act("Applying", async () => {
      await invoke("remove_program", { name });
      await changed();
    }),
    programs: () => Promise.all([invoke("running"), invoke("machines").catch(() => [])]).then(([names, vms]) => ui.programs(names, vms), () => {}),
    test: () => act("Testing", async () => {
      for (const [id, ms] of await invoke("test_speed")) delays[id] = ms === null ? "no answer" : `${ms} ms`;
    }),
    check: () => act("Checking", async () => {
      found = await invoke("newer");
      ui.toast(found ? `Version ${found} is ready.` : "You have the newest version.");
    }),
    update: () => act("Updating…", () => invoke("update")),
  };

  async function tick() {
    if (!busy) {
      try {
        if (starting) await startUp();
        // The helper restarted under us, holding the traffic: ask again.
        if (view?.helper === "ok" && view.prefs.wanted && (await invoke("lost"))) await act("Connecting", () => connect());
        traffic = await invoke("traffic");
        if (!busy) await refresh();
      } catch (e) {
        ui.toast(String(e));
      }
    }
    setTimeout(tick, 1000);
  }

  (async () => {
    await refresh();
    tick();
    invoke("newer").then((v) => { found = v; draw(); }, () => {});
  })();

  return {
    send: (name, arg) => {
      // A choice about the connection replaces the one from startup.
      if ((name === "connect" || name === "disconnect") && !busy) starting = null;
      commands[name]?.(arg || {});
    },
  };
}
