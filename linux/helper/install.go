package main

import (
	"fmt"
	"os"
)

const (
	installDir  = "/usr/local/lib/underpass"
	installed   = installDir + "/underpass-helper"
	unitPath    = "/etc/systemd/system/underpass-helper.service"
	serviceName = "underpass-helper.service"
)

func unit(uid int) string {
	return fmt.Sprintf(`# Written by "underpass-helper install".
[Unit]
Description=Underpass helper: the VPN and its leak protection
After=network.target
# Always brought back: it holds the kill switch.
StartLimitIntervalSec=0

[Service]
ExecStart=%s run --uid %d
Restart=always
RestartSec=2
RuntimeDirectory=underpass
RuntimeDirectoryMode=0755
StateDirectory=underpass
StateDirectoryMode=0700
CapabilityBoundingSet=CAP_NET_ADMIN CAP_NET_RAW CAP_NET_BIND_SERVICE CAP_CHOWN CAP_SYS_PTRACE CAP_DAC_READ_SEARCH
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
RestrictNamespaces=yes
RestrictRealtime=yes
LockPersonality=yes
MemoryDenyWriteExecute=yes
ProtectClock=yes
ProtectHostname=yes
ProtectKernelModules=yes
SystemCallArchitectures=native

[Install]
WantedBy=multi-user.target
`, installed, uid)
}

// nftables is what the kill switch is made of. Most systems have it.
func needNftables() error {
	if tool("nft") != "" {
		return nil
	}
	for _, m := range [][]string{
		{"pacman", "-S", "--noconfirm", "--needed", "nftables"},
		{"apt-get", "install", "-y", "nftables"},
		{"dnf", "install", "-y", "nftables"},
		{"zypper", "--non-interactive", "install", "nftables"},
	} {
		if tool(m[0]) != "" {
			if _, err := run("", m[0], m[1:]...); err == nil && tool("nft") != "" {
				return nil
			}
		}
	}
	return fmt.Errorf("Underpass needs nftables, and couldn't install it. Install the nftables package, then try again.")
}

func install(uid int) error {
	if uid <= 0 {
		return fmt.Errorf("install needs --uid of the person who uses the app")
	}
	if err := needNftables(); err != nil {
		return err
	}
	self, err := os.ReadFile("/proc/self/exe")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(installDir, 0o755); err != nil {
		return err
	}
	// The umask may be tight; everyone may read the folder, only root changes it.
	os.Chmod(installDir, 0o755)
	if err := writeFile(installed, self, 0o755); err != nil {
		return err
	}
	os.Chmod(installed, 0o755)
	if err := writeFile(unitPath, []byte(unit(uid)), 0o644); err != nil {
		return err
	}
	for _, args := range [][]string{{"daemon-reload"}, {"enable", serviceName}, {"restart", serviceName}} {
		if _, err := run("", "systemctl", args...); err != nil {
			return err
		}
	}
	return nil
}

func uninstall() error {
	run("", "systemctl", "disable", "--now", serviceName)
	restore()
	os.Remove(unitPath)
	run("", "systemctl", "daemon-reload")
	os.RemoveAll(stateDir)
	return os.RemoveAll(installDir)
}
