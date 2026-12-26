//! The servers, sealed by the helper with a key only root can read, and the
//! choices that aren't secret.

use std::{
    fs,
    io::Write,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::helper::{checked, Line};

/// A saved server. `link` is secret and never goes to the window.
#[derive(Serialize, Deserialize, Clone)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub link: String,
    #[serde(default)]
    pub pin: String,
}

#[derive(Serialize, Deserialize, Default)]
pub struct Servers {
    pub profiles: Vec<Profile>,
    #[serde(default)]
    pub active: String,
    /// The owner's own DNS address, as typed, and what kind it is.
    #[serde(default)]
    pub dns: String,
    #[serde(default)]
    pub dns_kind: String,
}

impl Servers {
    pub fn active(&self) -> Option<&Profile> {
        self.profiles.iter().find(|p| p.id == self.active)
    }
}

/// The same defaults as the Android app.
#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Prefs {
    pub ads: bool,
    pub dns: String,
    pub home: bool,
    /// Connect when the app opens, if it was connected the last time.
    pub on_start: bool,
    pub wanted: bool,
    /// Websites and addresses, and programs by name, that go around the VPN.
    pub sites: Vec<String>,
    pub programs: Vec<String>,
    /// Virtual machines go around the VPN.
    pub vms: bool,
    /// The car picked in the garage, and the days driven protected that open more of them.
    pub car: String,
    pub days: u32,
    /// The last day that was counted, in days since 1970.
    pub day: u64,
}

impl Prefs {
    /// Counts `today` once. True when it was new.
    pub fn drove(&mut self, today: u64) -> bool {
        if self.day == today {
            return false;
        }
        self.day = today;
        self.days = self.days.saturating_add(1);
        true
    }
}

impl Default for Prefs {
    fn default() -> Self {
        Self { ads: true, dns: "1.1.1.1".into(), home: true, on_start: true, wanted: false, sites: Vec::new(), programs: Vec::new(), vms: false, car: "hatch".into(), days: 0, day: 0 }
    }
}

fn write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let save = || -> std::io::Result<()> {
        if let Some(dir) = path.parent() {
            fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
        }
        let temp: PathBuf = path.with_extension("new");
        let mut file = fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(temp, path)
    };
    save().map_err(|_| "Couldn't save.".to_owned())
}

pub fn load_prefs(dir: &Path) -> Prefs {
    fs::read(dir.join("settings.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

pub fn save_prefs(dir: &Path, prefs: &Prefs) -> Result<(), String> {
    write(&dir.join("settings.json"), &serde_json::to_vec(prefs).map_err(|e| e.to_string())?)
}

/// An error means there is a file that can't be read, so it mustn't be written over.
pub fn load(dir: &Path, line: &mut Line) -> Result<Servers, String> {
    let sealed = match fs::read(dir.join("profiles.bin")) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Servers::default()),
        Err(_) => return Err("Your saved servers can't be read.".to_owned()),
    };
    let answer = checked(line.ask(&json!({"op": "open", "data": B64.encode(sealed)}))?)?;
    let bytes = B64.decode(answer["data"].as_str().unwrap_or("")).map_err(|e| e.to_string())?;
    serde_json::from_slice(&bytes).map_err(|_| "Your saved servers can't be read.".to_owned())
}

pub fn save(dir: &Path, line: &mut Line, servers: &Servers) -> Result<(), String> {
    let plain = serde_json::to_vec(servers).map_err(|e| e.to_string())?;
    let answer = checked(line.ask(&json!({"op": "seal", "data": B64.encode(plain)}))?)?;
    let sealed = B64.decode(answer["data"].as_str().unwrap_or("")).map_err(|e| e.to_string())?;
    write(&dir.join("profiles.bin"), &sealed)
}

#[cfg(test)]
mod tests {
    use super::Prefs;

    #[test]
    fn a_day_counts_once() {
        let mut prefs = Prefs::default();
        assert!(prefs.drove(20_000));
        assert!(!prefs.drove(20_000));
        assert!(prefs.drove(20_001));
        assert_eq!(prefs.days, 2);
    }
}
