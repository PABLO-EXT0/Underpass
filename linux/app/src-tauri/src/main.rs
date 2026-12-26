//! The window and what it asks for. It holds no network logic: the helper does
//! the VPN, and this file passes requests to it.

mod helper;
mod machines;
mod store;

use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, MutexGuard,
    },
};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use helper::{checked, Line};
use serde_json::{json, Value};
use store::{Prefs, Profile, Servers};
use tauri::{path::BaseDirectory, AppHandle, Manager, State};
use tauri_plugin_updater::UpdaterExt;

#[derive(Default)]
struct Lines {
    /// Owns the tunnel. Busy while it connects.
    tunnel: Mutex<Line>,
    /// Everything else, so the window never waits for a connect.
    side: Mutex<Line>,
    /// Held while the saved files are read and written.
    files: Mutex<()>,
    /// The helper went away under a connection: ask again until it takes the request.
    dropped: AtomicBool,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(|e| e.to_string())
}

fn resource(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    app.path()
        .resolve(format!("resources/{name}"), BaseDirectory::Resource)
        .map_err(|e| e.to_string())
}

fn servers(app: &AppHandle) -> Result<Servers, String> {
    store::load(&folder(app)?, &mut lock(&app.state::<Lines>().side))
}

fn change<T>(app: &AppHandle, edit: impl FnOnce(&mut Servers) -> T) -> Result<T, String> {
    let lines = app.state::<Lines>();
    let _files = lock(&lines.files);
    let dir = folder(app)?;
    let mut line = lock(&lines.side);
    let mut all = store::load(&dir, &mut line)?;
    let out = edit(&mut all);
    store::save(&dir, &mut line, &all)?;
    Ok(out)
}

fn set_prefs(app: &AppHandle, edit: impl FnOnce(&mut Prefs)) -> Result<(), String> {
    let lines = app.state::<Lines>();
    let _files = lock(&lines.files);
    let dir = folder(app)?;
    let mut prefs = store::load_prefs(&dir);
    edit(&mut prefs);
    store::save_prefs(&dir, &prefs)
}

fn ask(app: &AppHandle, request: Value) -> Result<Value, String> {
    let answer = lock(&app.state::<Lines>().side).ask(&request)?;
    checked(answer)
}

/// Runs off the window's thread: all of these may wait.
async fn work<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

/// Everything the window shows.
#[tauri::command]
async fn view(app: AppHandle) -> Result<Value, String> {
    work(move || {
        let version = app.package_info().version.to_string();
        let helper = helper::state(&resource(&app, "underpass-helper")?);
        let mut prefs = store::load_prefs(&folder(&app)?);
        if helper != "ok" {
            return Ok(json!({"helper": helper, "prefs": prefs, "version": version, "servers": []}));
        }
        let saved = servers(&app);
        // Not being able to tell the other apps never stops this one.
        if let (Ok(s), Ok(data)) = (&saved, app.path().data_dir()) {
            let _ = store::share(&data, s);
        }
        let (list, active, own, broken) = match saved {
            Ok(s) => (
                s.profiles.iter().map(|p| json!({"id": p.id, "name": p.name, "pinned": !p.pin.is_empty()})).collect(),
                s.active,
                s.dns_kind,
                String::new(),
            ),
            Err(e) => (Vec::new(), String::new(), String::new(), e),
        };
        let status = ask(&app, json!({"op": "status"})).unwrap_or_default();
        // Closing the window disconnects, so a protected day is one that is seen here.
        let today = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() / 86_400);
        if status["state"] == "on" && prefs.drove(today) {
            set_prefs(&app, |p| {
                p.drove(today);
            })?;
        }
        Ok(json!({"helper": helper, "prefs": prefs, "version": version, "servers": list,
                  "active": active, "own": own, "broken": broken, "status": status}))
    })
    .await
}

#[tauri::command]
async fn set_up(app: AppHandle) -> Result<(), String> {
    work(move || {
        let dir = folder(&app)?;
        lock(&app.state::<Lines>().side).close();
        lock(&app.state::<Lines>().tunnel).close();
        helper::install(&resource(&app, "underpass-helper")?, &dir)?;
        send_ad_list(&app)
    })
    .await
}

/// The ad list comes with each version of the app; the helper keeps the newest.
fn send_ad_list(app: &AppHandle) -> Result<(), String> {
    let list = std::fs::read(resource(app, "adblock.srs")?).map_err(|_| "The ad list is missing.".to_owned())?;
    ask(app, json!({"op": "adlist", "data": B64.encode(list)})).map(|_| ())
}

#[tauri::command]
async fn add_server(app: AppHandle, link: String) -> Result<String, String> {
    work(move || {
        let link = link.trim().to_owned();
        let parsed = ask(&app, json!({"op": "parse", "link": link}))?;
        let name = parsed["name"].as_str().unwrap_or("My server").to_owned();
        let id = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_nanos()
            .to_string();
        change(&app, |s| {
            let id = match s.profiles.iter().find(|p| p.link == link) {
                Some(same) => same.id.clone(),
                None => {
                    s.profiles.push(Profile { id: id.clone(), name: name.clone(), link, pin: String::new() });
                    id
                }
            };
            s.active = id;
        })?;
        Ok(name)
    })
    .await
}

#[tauri::command]
async fn select_server(app: AppHandle, id: String) -> Result<(), String> {
    work(move || change(&app, |s| s.active = id)).await
}

#[tauri::command]
async fn remove_server(app: AppHandle, id: String) -> Result<(), String> {
    work(move || {
        let was_active = change(&app, |s| {
            let was = s.active == id;
            s.profiles.retain(|p| p.id != id);
            if was {
                s.active = s.profiles.first().map(|p| p.id.clone()).unwrap_or_default();
            }
            was
        })?;
        if was_active {
            stop(&app)?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
async fn trust(app: AppHandle, id: String, pin: String) -> Result<(), String> {
    work(move || {
        change(&app, |s| {
            if let Some(p) = s.profiles.iter_mut().find(|p| p.id == id) {
                p.pin = pin;
            }
        })
    })
    .await
}

/// Connects with the chosen server. Answers `{"ask": …}` when the owner must first
/// say whether to trust a self-made certificate. A failure at `startup`, such as
/// no network yet, keeps the wish to be connected.
#[tauri::command]
async fn connect(app: AppHandle, startup: Option<bool>) -> Result<Value, String> {
    work(move || {
        let all = servers(&app)?;
        let p = all.active().ok_or("Add a server first.")?.clone();
        let parsed = ask(&app, json!({"op": "parse", "link": p.link}))?;
        if parsed["cert"].as_bool() == Some(true) && p.pin.is_empty() {
            // No answer means no question: it connects and says the server isn't answering.
            if let Ok(seen) = ask(&app, json!({"op": "look", "link": p.link})) {
                if seen["trusted"].as_bool() != Some(true) {
                    let pin = seen["pin"].as_str().unwrap_or("");
                    return Ok(json!({"ask": {"id": p.id, "name": p.name, "pin": pin}}));
                }
            }
        }
        let prefs = store::load_prefs(&folder(&app)?);
        // An older list still blocks ads, so a failure here doesn't stop the VPN.
        let _ = send_ad_list(&app);
        let answer = lock(&app.state::<Lines>().tunnel).ask(&json!({
            "op": "connect", "link": p.link, "pin": p.pin,
            "ads": prefs.ads, "dns": prefs.dns, "home": prefs.home,
            "own": all.dns, "sites": prefs.sites, "programs": prefs.programs, "vms": prefs.vms,
        }))?;
        app.state::<Lines>().dropped.store(false, Ordering::SeqCst);
        // A refusal that left the traffic held is still "wanted".
        let held = ask(&app, json!({"op": "status"})).is_ok_and(|s| s["state"] != "off");
        set_prefs(&app, |p| p.wanted = held || startup == Some(true))?;
        checked(answer)?;
        Ok(json!({}))
    })
    .await
}

fn stop(app: &AppHandle) -> Result<(), String> {
    set_prefs(app, |p| p.wanted = false)?;
    app.state::<Lines>().dropped.store(false, Ordering::SeqCst);
    let lines = app.state::<Lines>();
    let mut line = lock(&lines.tunnel);
    let answer = line.ask(&json!({"op": "disconnect"}))?;
    line.close();
    checked(answer).map(|_| ())
}

#[tauri::command]
async fn disconnect(app: AppHandle) -> Result<(), String> {
    work(move || stop(&app)).await
}

/// True while a connection the helper lost, by restarting, needs asking again and
/// the helper is there to ask. It holds the traffic only for a short while.
#[tauri::command]
fn lost(lines: State<'_, Lines>) -> bool {
    // Never waits: a busy line is connecting.
    if let Ok(mut line) = lines.tunnel.try_lock() {
        if line.open() && line.ask(&json!({"op": "status"})).is_err() {
            lines.dropped.store(true, Ordering::SeqCst);
        }
    }
    lines.dropped.load(Ordering::SeqCst) && Line::default().ask(&json!({"op": "status"})).is_ok()
}

#[tauri::command]
async fn settings(app: AppHandle, ads: bool, dns: String, home: bool, vms: bool, on_start: bool) -> Result<(), String> {
    work(move || {
        set_prefs(&app, |p| {
            p.ads = ads;
            p.dns = dns;
            p.home = home;
            p.vms = vms;
            p.on_start = on_start;
        })
    })
    .await
}

/// The car picked in the garage.
#[tauri::command]
async fn car(app: AppHandle, name: String) -> Result<(), String> {
    work(move || set_prefs(&app, |p| p.car = name.chars().take(20).collect())).await
}

/// An empty name goes back to the one in the link.
#[tauri::command]
async fn rename_server(app: AppHandle, id: String, name: String) -> Result<(), String> {
    work(move || {
        let mut name: String = name.trim().chars().take(60).collect();
        if name.is_empty() {
            if let Some(p) = servers(&app)?.profiles.iter().find(|p| p.id == id) {
                let parsed = ask(&app, json!({"op": "parse", "link": p.link}))?;
                name = parsed["name"].as_str().unwrap_or("My server").to_owned();
            }
        }
        change(&app, |s| {
            if let Some(p) = s.profiles.iter_mut().find(|p| p.id == id) {
                p.name = name;
            }
        })
    })
    .await
}

/// Uses the typed DNS only after it has answered through the chosen server.
#[tauri::command]
async fn own_dns(app: AppHandle, address: String) -> Result<String, String> {
    work(move || {
        let all = servers(&app)?;
        let (link, pin) = all.active().map(|p| (p.link.clone(), p.pin.clone())).unwrap_or_default();
        let address = address.trim().to_owned();
        let answer = ask(&app, json!({"op": "dns", "own": address, "link": link, "pin": pin}))?;
        let kind = answer["name"].as_str().unwrap_or("").to_owned();
        change(&app, |s| {
            s.dns = address;
            s.dns_kind = kind.clone();
        })?;
        set_prefs(&app, |p| p.dns = "own".into())?;
        Ok(kind)
    })
    .await
}

#[tauri::command]
async fn add_site(app: AppHandle, site: String) -> Result<(), String> {
    work(move || {
        let answer = ask(&app, json!({"op": "site", "data": site}))?;
        let site = answer["data"].as_str().ok_or("That didn't work.")?.to_owned();
        set_prefs(&app, |p| {
            if !p.sites.contains(&site) {
                p.sites.push(site);
            }
        })
    })
    .await
}

#[tauri::command]
async fn remove_site(app: AppHandle, site: String) -> Result<(), String> {
    work(move || set_prefs(&app, |p| p.sites.retain(|s| *s != site))).await
}

#[tauri::command]
async fn add_program(app: AppHandle, name: String) -> Result<(), String> {
    work(move || {
        let name = name.trim().to_owned();
        if name.is_empty() || name.len() > 255 || name.contains('/') {
            return Err("Type the program's name, such as steam.".to_owned());
        }
        set_prefs(&app, |p| {
            if !p.programs.contains(&name) {
                p.programs.push(name);
            }
        })
    })
    .await
}

#[tauri::command]
async fn remove_program(app: AppHandle, name: String) -> Result<(), String> {
    work(move || set_prefs(&app, |p| p.programs.retain(|n| *n != name))).await
}

/// The names of this user's running programs, to pick an exception from. Other
/// users' programs can't be read, so they don't show.
#[tauri::command]
async fn running() -> Result<Vec<String>, String> {
    work(|| {
        let mut names: Vec<String> = std::fs::read_dir("/proc")
            .map_err(|e| e.to_string())?
            .filter_map(|entry| std::fs::read_link(entry.ok()?.path().join("exe")).ok())
            .filter_map(|exe| exe.file_name()?.to_str().map(str::to_owned))
            .filter(|name| !name.starts_with("underpass"))
            .collect();
        names.sort();
        names.dedup();
        Ok(names)
    })
    .await
}

/// The virtual machines that are running, by name, and virt-manager when it is
/// open. Command lines can be read for every user's programs, so this also finds
/// the machines libvirt runs as its own user.
#[tauri::command]
async fn machines() -> Result<Vec<machines::Machine>, String> {
    work(|| Ok(machines::running())).await
}

/// How long each server takes to answer.
#[tauri::command]
async fn test_speed(app: AppHandle) -> Result<Vec<(String, Option<u64>)>, String> {
    work(move || {
        Ok(servers(&app)?
            .profiles
            .iter()
            .map(|p| {
                let ms = ask(&app, json!({"op": "ping", "link": p.link})).ok().and_then(|a| a["ms"].as_u64());
                (p.id.clone(), ms)
            })
            .collect())
    })
    .await
}

/// Bytes down and up through the tunnel since it was made.
#[tauri::command]
fn traffic() -> Option<(u64, u64)> {
    let read = |name| std::fs::read_to_string(format!("/sys/class/net/underpass0/statistics/{name}")).ok()?.trim().parse().ok();
    // What the engine writes into the tunnel is what was downloaded.
    Some((read("rx_bytes")?, read("tx_bytes")?))
}

#[tauri::command]
async fn newer(app: AppHandle) -> Result<Option<String>, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let found = updater.check().await.map_err(|_| "Couldn't check for updates. Try again later.".to_owned())?;
    Ok(found.map(|u| u.version))
}

#[tauri::command]
async fn update(app: AppHandle) -> Result<(), String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let found = updater.check().await.map_err(|_| "Couldn't check for updates. Try again later.".to_owned())?;
    let Some(found) = found else { return Ok(()) };
    found
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|_| "The update didn't install. Try again. If it keeps failing, download it from GitHub.".to_owned())?;
    // Closing the line puts the network back; the new version connects again if wanted.
    app.restart()
}

fn main() {
    // Everything is dark, the parts GTK draws too (menus, the title bar).
    std::env::set_var("GTK_THEME", "Adwaita:dark");
    // NVIDIA's driver leaves WebKit's window blank unless these are set.
    if std::path::Path::new("/proc/driver/nvidia/version").exists() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1");
    }
    tauri::Builder::default()
        // A second window would fight the first over the tunnel.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Lines::default())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                window.with_webview(|webview| {
                    use webkit2gtk::WebViewExt;
                    // The moving picture can take the page down (NVIDIA's driver). Load it
                    // again without the picture, once: the controls must not go missing.
                    webview.inner().connect_web_process_terminated(|view, _| {
                        if let Some(url) = view.uri().filter(|url| !url.contains("?flat")) {
                            view.load_uri(&format!("{}?flat", url));
                        }
                    });
                })?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            view, set_up, add_server, select_server, remove_server, trust, connect, disconnect, lost, settings, test_speed,
            traffic, newer, update, rename_server, own_dns, add_site, remove_site, add_program, remove_program, running,
            machines,
            car
        ])
        .run(tauri::generate_context!())
        .expect("the window could not open");
}
