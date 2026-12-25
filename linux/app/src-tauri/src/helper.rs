//! Talking to the helper, and putting it in place with one password prompt.

use std::{
    io::{self, BufRead, BufReader, Write},
    os::unix::{fs::MetadataExt, net::UnixStream},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::Duration,
};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const SOCKET: &str = "/run/underpass/helper.sock";
const PKEXEC: &str = "/usr/bin/pkexec";
const SCRIPT: &str = include_str!("setup.sh");

/// One open line to the helper. The one that asked to connect owns the tunnel:
/// when it closes, the helper puts the network back.
#[derive(Default)]
pub struct Line(Option<BufReader<UnixStream>>);

impl Line {
    pub fn ask(&mut self, request: &Value) -> Result<Value, String> {
        self.try_ask(request).map_err(|_| {
            self.0 = None;
            "The helper isn't answering.".to_owned()
        })
    }

    fn try_ask(&mut self, request: &Value) -> io::Result<Value> {
        if self.0.is_none() {
            let stream = UnixStream::connect(SOCKET)?;
            stream.set_read_timeout(Some(Duration::from_secs(60)))?;
            stream.set_write_timeout(Some(Duration::from_secs(20)))?;
            self.0 = Some(BufReader::new(stream));
        }
        let reader = self.0.as_mut().expect("just set");
        let mut bytes = serde_json::to_vec(request)?;
        bytes.push(b'\n');
        reader.get_mut().write_all(&bytes)?;
        let mut answer = String::new();
        if reader.read_line(&mut answer)? == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        Ok(serde_json::from_str(&answer)?)
    }

    pub fn open(&self) -> bool {
        self.0.is_some()
    }

    pub fn close(&mut self) {
        self.0 = None;
    }
}

/// The helper's answer, or its words for what went wrong.
pub fn checked(answer: Value) -> Result<Value, String> {
    if answer["ok"].as_bool() == Some(true) {
        Ok(answer)
    } else {
        Err(answer["error"].as_str().unwrap_or("That didn't work.").to_owned())
    }
}

/// "ok", "missing" or "outdated".
pub fn state(bundled: &Path) -> &'static str {
    let Ok(answer) = Line::default().ask(&json!({"op": "status"})) else {
        return "missing";
    };
    let ours = Command::new(bundled).arg("version").output();
    match ours {
        Ok(out) if String::from_utf8_lossy(&out.stdout).trim() == answer["version"].as_str().unwrap_or("") => "ok",
        _ => "outdated",
    }
}

fn one_line(script: &str) -> String {
    script
        .lines()
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .collect::<Vec<_>>()
        .join("; ")
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Asks for the password once and installs the bundled helper for this user.
/// `folder` gets a copy for the command to type by hand, when no prompt appears.
pub fn install(bundled: &Path, folder: &Path) -> Result<(), String> {
    let bytes = std::fs::read(bundled).map_err(|_| "The helper is missing from this copy of Underpass.".to_owned())?;
    let uid = std::fs::metadata("/proc/self").map_err(|e| e.to_string())?.uid().to_string();
    let hash = hex(&Sha256::digest(&bytes));
    let script = one_line(SCRIPT);
    let by_hand = || {
        let copy: PathBuf = folder.join("underpass-helper");
        match std::fs::create_dir_all(folder).and_then(|()| std::fs::write(&copy, &bytes)) {
            Ok(()) => format!(
                "Your desktop didn't ask for the password. Paste this into a terminal, then reopen Underpass:\n\nsudo sh -c '{script}' sh {hash} {uid} < '{}'",
                copy.display().to_string().replace('\'', "'\\''")
            ),
            Err(_) => "Your desktop didn't ask for the password.".to_owned(),
        }
    };
    let mut child = match Command::new(PKEXEC)
        // Without this, pkexec waits for a password on a terminal that a window
        // does not have, when no desktop prompt is running.
        .arg("--disable-internal-agent")
        .args(["/bin/sh", "-c", &script, "sh", &hash, &uid])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(child) => child,
        Err(_) => return Err(by_hand()),
    };
    let mut stdin = child.stdin.take().expect("piped");
    let input = bytes.clone();
    // A refusal closes the pipe early; the exit code says why.
    let writer = thread::spawn(move || {
        let _ = stdin.write_all(&input);
    });
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let _ = writer.join();
    match out.status.code() {
        Some(0) => {}
        Some(126) => return Err("No password, so nothing was changed.".to_owned()),
        Some(127) => return Err(by_hand()),
        _ => {
            let said = String::from_utf8_lossy(&out.stderr);
            let last = said.lines().rev().find(|l| !l.trim().is_empty());
            return Err(last.unwrap_or("Setting up didn't finish. Try again.").to_owned());
        }
    }
    // The service takes a moment to open its socket.
    for _ in 0..50 {
        if Line::default().ask(&json!({"op": "status"})).is_ok() {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(200));
    }
    Err("The helper was installed but didn't start. Restart the computer, then open Underpass again.".to_owned())
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_setup_script_is_one_safe_line() {
        let line = super::one_line(super::SCRIPT);
        assert!(!line.contains('\'') && !line.contains('\\') && !line.contains('\n'));
        assert!(std::process::Command::new("sh").args(["-n", "-c", &line]).status().unwrap().success());
    }
}
