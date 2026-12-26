package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// The computer's side of the tunnel: routes, DNS and the kill switch. All of it
// lives in memory, so a restart of the computer clears it.

const (
	table = "5511"
	// Tailscale's rules sit at 5210 to 5270 and stay ahead of these, except for DNS.
	prefTailnetOwn = "4998"
	prefTailnetDNS = "4999"
	prefOwn        = "8990"
	prefDNS        = "8991"
	prefLocal      = "8992"
	prefAll        = "8993"
	guardTable     = "underpass"
)

var toolPath = []string{"/usr/sbin", "/usr/bin", "/sbin", "/bin"}

// tool finds a system program only in root's own folders.
func tool(name string) string {
	for _, dir := range toolPath {
		if info, err := os.Stat(dir + "/" + name); err == nil && !info.IsDir() {
			return dir + "/" + name
		}
	}
	return ""
}

func run(input, name string, args ...string) (string, error) {
	path := tool(name)
	if path == "" {
		return "", fmt.Errorf("%s is not installed", name)
	}
	cmd := exec.Command(path, args...)
	cmd.Stdin = strings.NewReader(input)
	cmd.Env = []string{"PATH=" + strings.Join(toolPath, ":"), "LC_ALL=C"}
	out, err := cmd.CombinedOutput()
	if err != nil {
		return string(out), fmt.Errorf("%s %s: %s", name, strings.Join(args, " "), strings.TrimSpace(string(out)))
	}
	return string(out), nil
}

func exists(iface string) bool {
	_, err := os.Stat("/sys/class/net/" + iface)
	return err == nil
}

// isTunnel tells a VPN's interface from a network card.
func isTunnel(iface string) bool {
	if _, err := os.Stat("/sys/class/net/" + iface + "/tun_flags"); err == nil {
		return true
	}
	info, _ := run("", "ip", "-d", "link", "show", "dev", iface)
	for _, kind := range []string{"wireguard", "ppp", "ipip", "gre", "vti", "xfrm"} {
		if strings.Contains(info, "    "+kind) || strings.Contains(info, "link/"+kind) {
			return true
		}
	}
	return false
}

// routesIntact reports whether what routesOn set is still there.
func routesIntact() bool {
	for _, pref := range []string{prefOwn, prefDNS, prefLocal, prefAll} {
		if out, err := run("", "ip", "rule", "show", "pref", pref); err == nil && strings.TrimSpace(out) == "" {
			return false
		}
	}
	out, err := run("", "ip", "route", "show", "table", table)
	return err == nil && strings.Contains(out, tunName)
}

// carried reports whether a ppp link runs over another network, as a VPN does.
// One that is itself the connection (PPPoE, a modem) leaves no other default route.
func carried(iface string) bool {
	out, _ := run("", "ip", "-4", "route", "show", "table", "main", "default")
	for _, line := range strings.Split(out, "\n") {
		f := strings.Fields(line)
		for i := 0; i+1 < len(f); i++ {
			if f[i] == "dev" && f[i+1] != iface && f[i+1] != tunName {
				return true
			}
		}
	}
	return false
}

// otherVPN names the interface of another VPN that carries the internet, or nothing.
func otherVPN() (string, error) {
	// Asked for two far apart addresses, since some VPNs take the internet in halves.
	for _, probe := range []string{"1.1.1.1", "203.0.113.1"} {
		out, err := run("", "ip", "-j", "route", "get", probe)
		if err != nil {
			return "", errors.New("This computer has no network right now.")
		}
		var routes []struct{ Dev string }
		if json.Unmarshal([]byte(out), &routes) != nil || len(routes) == 0 {
			return "", errors.New("This computer has no network right now.")
		}
		dev := routes[0].Dev
		if dev != tunName && isTunnel(dev) && (!strings.HasPrefix(dev, "ppp") || carried(dev)) {
			return dev, nil
		}
	}
	return "", nil
}

func vpnWords(iface string) string {
	if iface == "tailscale0" {
		return "Tailscale is sending everything through an exit node. Turn the exit node off, then connect."
	}
	return `Another VPN is on (` + iface + `). Turn it off (in Karing, disconnect), then connect.`
}

// guardRules is the kill switch: what may leave this computer while Underpass is on.
func guardRules(home, tailnet, vms bool) string {
	var b strings.Builder
	// Replaced as one step, so there is never a moment without it.
	b.WriteString("table inet " + guardTable + " {}\ndelete table inet " + guardTable + "\ntable inet " + guardTable + " {\n")
	for _, chain := range []string{"output", "forward"} {
		b.WriteString(" chain " + chain + " {\n  type filter hook " + chain + " priority 0; policy accept;\n")
		if chain == "output" {
			b.WriteString("  oifname \"lo\" accept\n")
		} else {
			b.WriteString("  iifname \"" + tunName + "\" accept\n")
		}
		b.WriteString("  oifname \"" + tunName + "\" accept\n")
		fmt.Fprintf(&b, "  meta mark %#x accept\n", engineMark)
		// Answers on their way back into a virtual machine.
		if vms && chain == "forward" {
			for _, bridge := range vmBridges {
				fmt.Fprintf(&b, "  oifname %q accept\n", bridge)
			}
		}
		if tailnet {
			b.WriteString("  oifname \"tailscale0\" accept\n  meta mark & 0xff0000 == 0x80000 accept\n")
		}
		// Keeping the network itself alive: addresses and neighbours.
		b.WriteString("  udp sport . udp dport { 68 . 67, 546 . 547 } accept\n")
		b.WriteString("  icmpv6 type { nd-router-solicit, nd-router-advert, nd-neighbor-solicit, nd-neighbor-advert, packet-too-big } accept\n")
		// Names are only ever asked through the tunnel.
		if chain == "output" {
			b.WriteString("  meta l4proto { tcp, udp } th dport 53 reject\n")
		}
		if home {
			b.WriteString("  ip daddr { 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, 224.0.0.0/4, 255.255.255.255 } accept\n")
			b.WriteString("  ip6 daddr { fe80::/10, ff00::/8 } accept\n")
		} else if chain == "forward" {
			// Containers and virtual machines on this computer.
			// One line each: older nftables refuses a set of names with a * in them.
			for _, bridge := range []string{"docker0", "br-*", "virbr*"} {
				fmt.Fprintf(&b, "  oifname %q accept\n", bridge)
			}
		}
		b.WriteString("  reject\n }\n")
	}
	// What virtual machines send gets the engine's mark before it is routed, so it
	// never enters the tunnel. Matched by name, so a network started later counts too.
	if vms {
		b.WriteString(" chain machines {\n  type filter hook prerouting priority mangle; policy accept;\n")
		for _, bridge := range vmBridges {
			fmt.Fprintf(&b, "  iifname %q meta mark set %#x\n", bridge, engineMark)
		}
		b.WriteString(" }\n")
	}
	b.WriteString("}\n")
	return b.String()
}

// vmBridges are the networks libvirt and VMware make for virtual machines.
var vmBridges = []string{"virbr*", "vmnet*"}

// ownDnsmasq reports a dnsmasq that isn't one of libvirt's, such as the one
// NetworkManager can run for the whole computer.
func ownDnsmasq() bool {
	dirs, _ := filepath.Glob("/proc/[0-9]*")
	for _, dir := range dirs {
		name, err := os.ReadFile(dir + "/comm")
		if err != nil || strings.TrimSpace(string(name)) != "dnsmasq" {
			continue
		}
		args, err := os.ReadFile(dir + "/cmdline")
		if err != nil || !strings.Contains(string(args), "/libvirt/dnsmasq/") {
			return true
		}
	}
	return false
}

func guardOn(home, vms bool) error {
	_, err := run(guardRules(home, exists("tailscale0"), vms), "nft", "-f", "-")
	return err
}

func guardIsOn() bool {
	_, err := run("", "nft", "list", "table", "inet", guardTable)
	return err == nil
}

// routesOn sends everything into the tunnel that the engine has made.
func routesOn() error {
	routesOff()
	mark := fmt.Sprintf("%#x", engineMark)
	steps := [][]string{
		{"route", "replace", "default", "dev", tunName, "table", table},
		{"rule", "add", "pref", prefOwn, "fwmark", mark, "lookup", "main"},
		{"rule", "add", "pref", prefDNS, "ipproto", "udp", "dport", "53", "lookup", table},
		{"rule", "add", "pref", prefDNS, "ipproto", "tcp", "dport", "53", "lookup", table},
		// The home network, containers and other specific routes; the default route is skipped.
		{"rule", "add", "pref", prefLocal, "lookup", "main", "suppress_prefixlength", "0"},
		{"rule", "add", "pref", prefAll, "lookup", table},
	}
	if exists("tailscale0") {
		steps = append(steps,
			[]string{"rule", "add", "pref", prefTailnetOwn, "to", magicDNS, "fwmark", mark, "lookup", "52"},
			[]string{"rule", "add", "pref", prefTailnetDNS, "to", magicDNS, "ipproto", "udp", "dport", "53", "lookup", table},
			[]string{"rule", "add", "pref", prefTailnetDNS, "to", magicDNS, "ipproto", "tcp", "dport", "53", "lookup", table})
	}
	for _, step := range steps {
		if _, err := run("", "ip", step...); err != nil {
			return err
		}
	}
	// systemd-resolved asks each link's own servers directly, so it needs telling.
	if tool("resolvectl") != "" {
		if _, err := run("", "resolvectl", "dns", tunName, "172.19.0.2"); err == nil {
			run("", "resolvectl", "domain", tunName, "~.")
			run("", "resolvectl", "default-route", tunName, "yes")
			run("", "resolvectl", "flush-caches")
		}
	}
	return nil
}

func routesOff() {
	for _, pref := range []string{prefTailnetOwn, prefTailnetDNS, prefOwn, prefDNS, prefLocal, prefAll} {
		// A rule's number can be held more than once.
		for i := 0; i < 4; i++ {
			if _, err := run("", "ip", "rule", "del", "pref", pref); err != nil {
				break
			}
		}
	}
	run("", "ip", "route", "flush", "table", table)
}

// restore puts the computer's network back as it was. Safe to call at any time.
func restore() {
	routesOff()
	if guardIsOn() {
		run("", "nft", "delete", "table", "inet", guardTable)
	}
	if tool("resolvectl") != "" {
		run("", "resolvectl", "flush-caches")
	}
}
