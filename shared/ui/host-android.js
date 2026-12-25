// The Android app pushes what is true; taps go back to it by name.
export function start(ui) {
  window.underpass = ui;
  const send = (name, arg) => window.Android.send(name, JSON.stringify(arg || {}));
  send("ready");
  return { send, sheet: (open) => send("sheet", { open }) };
}
