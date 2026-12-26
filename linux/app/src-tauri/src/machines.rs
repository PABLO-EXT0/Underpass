//! Which running programs are virtual machines, to say so in the exceptions.

use serde::Serialize;

#[derive(Serialize, PartialEq, Debug)]
pub struct Machine {
    pub name: String,
    /// "machine", or "manager" for virt-manager, which runs none itself.
    pub kind: &'static str,
}

/// The machine a command line runs, if it runs one.
fn read(args: &[&str]) -> Option<Machine> {
    let base = |path: &str| path.rsplit('/').next().unwrap_or("").to_owned();
    let exe = base(args.first()?);
    let after = |flag: &str| args.iter().position(|a| *a == flag).and_then(|i| args.get(i + 1)).copied();
    let machine = |name: Option<&str>| {
        let name = name.map(str::trim).filter(|n| !n.is_empty()).unwrap_or("Virtual machine");
        Some(Machine { name: name.chars().take(60).collect(), kind: "machine" })
    };
    if exe.starts_with("qemu-system-") || exe == "qemu-kvm" {
        // "-name guest=win11,debug-threads=on" from libvirt, or "-name win11".
        let name = after("-name").map(|n| n.split(',').next().unwrap_or(""));
        return machine(name.map(|n| n.strip_prefix("guest=").unwrap_or(n)));
    }
    if exe == "VirtualBoxVM" || exe == "VBoxHeadless" {
        return machine(after("--comment"));
    }
    if exe == "vmware-vmx" {
        return machine(args.iter().rev().find_map(|a| base_of(a).strip_suffix(".vmx")));
    }
    let script = args.get(1).map(|a| base(a));
    if exe == "virt-manager" || (exe.starts_with("python") && script.as_deref() == Some("virt-manager")) {
        return Some(Machine { name: "virt-manager".to_owned(), kind: "manager" });
    }
    None
}

fn base_of(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or("")
}

pub fn running() -> Vec<Machine> {
    let mut found: Vec<Machine> = std::fs::read_dir("/proc")
        .into_iter()
        .flatten()
        .filter_map(|entry| std::fs::read(entry.ok()?.path().join("cmdline")).ok())
        .filter_map(|line| {
            let line = String::from_utf8_lossy(&line);
            read(&line.split_terminator('\0').collect::<Vec<_>>())
        })
        .collect();
    found.sort_by(|a, b| a.name.cmp(&b.name));
    found.dedup();
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn name(line: &str) -> Option<String> {
        read(&line.split(' ').collect::<Vec<_>>()).map(|m| m.name)
    }

    #[test]
    fn machines_are_recognised_by_their_command_lines() {
        assert_eq!(name("/usr/bin/qemu-system-x86_64 -name guest=win11,debug-threads=on -m 8192").unwrap(), "win11");
        assert_eq!(name("qemu-system-aarch64 -name pi -m 1024").unwrap(), "pi");
        assert_eq!(name("qemu-system-x86_64 -m 1024").unwrap(), "Virtual machine");
        assert_eq!(name("/usr/lib/virtualbox/VirtualBoxVM --comment Debian --startvm 1").unwrap(), "Debian");
        assert_eq!(name("/usr/lib/vmware/bin/vmware-vmx -s a=b /vm/Kali/Kali.vmx").unwrap(), "Kali");
        assert_eq!(read(&["/usr/bin/python3", "/usr/bin/virt-manager"]).unwrap().kind, "manager");
        assert_eq!(name("python3 /usr/bin/other"), None);
        assert_eq!(name("/usr/bin/qemu-img convert a b"), None);
    }
}
