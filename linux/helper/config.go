package main

import (
	"encoding/json"
	"strconv"
	"strings"
)

// Options are the choices that aren't secret. The defaults are the Android app's.
type Options struct {
	BlockAds   bool   `json:"ads"`
	DNS        string `json:"dns"`
	HomeDirect bool   `json:"home"`
	// The owner's own DNS as typed; used when DNS is "own".
	Own string `json:"own"`
	// Websites and addresses, and programs by name, that go around the VPN.
	Sites    []string `json:"sites"`
	Programs []string `json:"programs"`
	// Virtual machines go around the VPN.
	VMs bool `json:"vms"`
	// The computer runs a dnsmasq that isn't a virtual network's, set by the helper.
	ownDnsmasq bool
}

// The first two are the owner's Karing choice.
var dnsChoices = map[string]bool{"1.1.1.1": true, "1.0.0.1": true, "8.8.8.8": true, "94.140.14.14": true}

const (
	tunName = "underpass0"
	// Marks the engine's own connections, which go around the tunnel.
	engineMark = 0x5550
	magicDNS   = "100.100.100.100"
)

type obj = map[string]any

const vmPrograms = `/(qemu-system-[^/]+|qemu-kvm|passt(\.avx2)?|slirp4netns|VirtualBoxVM|VBoxHeadless|VBoxNetNAT|vmware-vmx|vmnet-natd)$`

// with is a copy of a rule with what it does added.
func with(rule obj, key string, value any) obj {
	out := obj{key: value}
	for k, v := range rule {
		out[k] = v
	}
	return out
}

// buildConfig makes the engine's settings, as the Android app's Config.kt does.
// Routes and the kill switch are set by network.go, not by the engine.
func buildConfig(l Link, o Options, adblock, pin string, proxyPort int, tailnet bool) string {
	var own *DNS
	if d, err := ParseDNS(o.Own); err == nil && o.DNS == "own" {
		own = &d
	}
	if !dnsChoices[o.DNS] {
		o.DNS = "1.1.1.1"
	}
	var domains, addresses []string
	for _, text := range o.Sites {
		switch site, err := ParseSite(text); {
		case err != nil:
		case isIPv4(strings.Split(site, "/")[0]):
			addresses = append(addresses, site)
		default:
			domains = append(domains, site)
		}
	}
	ads := o.BlockAds && adblock != ""
	// With blocking off, AdGuard's DNS mustn't go on blocking: its unfiltered one answers instead.
	if !o.BlockAds && o.DNS == "94.140.14.14" {
		o.DNS = "94.140.14.140"
	}
	var dnsRules []obj
	rules := []obj{{"action": "sniff"}, {"protocol": "dns", "action": "hijack-dns"}}
	servers := dnsServers(own, o.DNS, "proxy")
	// Tailscale's own names still go to Tailscale.
	if tailnet {
		servers = append(servers, obj{"type": "udp", "tag": "tailnet-dns", "server": magicDNS})
		dnsRules = append(dnsRules, obj{"domain_suffix": []string{"ts.net"}, "server": "tailnet-dns"})
	}
	// Virtual machines' own programs, for machines that have no network of their
	// own (QEMU user sessions, VirtualBox, VMware). Bridged ones are network.go's.
	if o.VMs {
		programs := obj{"process_path_regex": []string{vmPrograms}}
		dnsRules = append(dnsRules, with(programs, "server", "direct-dns"))
		// libvirt's dnsmasq looks names up for the machines on its networks.
		if !o.ownDnsmasq {
			dnsRules = append(dnsRules, obj{"process_name": []string{"dnsmasq"}, "server": "direct-dns"})
		}
		rules = append(rules, with(programs, "outbound", "direct"))
	}
	if ads {
		dnsRules = append(dnsRules, obj{"rule_set": []string{"adblock"}, "action": "predefined", "rcode": "NXDOMAIN"})
		rules = append(rules, obj{"rule_set": []string{"adblock"}, "action": "reject"})
	}
	// Excepted sites are also looked up at home, so they answer with servers near you.
	if len(domains) > 0 {
		dnsRules = append(dnsRules, obj{"domain_suffix": domains, "server": "direct-dns"})
	}
	if o.HomeDirect {
		rules = append(rules, obj{"ip_is_private": true, "outbound": "direct"})
	}
	if len(o.Programs) > 0 {
		rules = append(rules, obj{"process_name": o.Programs, "outbound": "direct"})
	}
	if len(domains) > 0 {
		rules = append(rules, obj{"domain_suffix": domains, "outbound": "direct"})
	}
	if len(addresses) > 0 {
		rules = append(rules, obj{"ip_cidr": addresses, "outbound": "direct"})
	}
	route := obj{"rules": rules, "final": "proxy", "default_domain_resolver": "direct-dns", "default_mark": engineMark}
	if ads {
		route["rule_set"] = []obj{{"type": "local", "tag": "adblock", "format": "binary", "path": adblock}}
	}
	// gVisor: the computer's own firewall never sees the engine's side of the tunnel.
	inbound := obj{"type": "tun", "tag": "in", "interface_name": tunName,
		"address": []string{"172.19.0.1/30"}, "mtu": 9000, "stack": "gvisor"}
	if proxyPort != 0 {
		inbound = obj{"type": "mixed", "tag": "in", "listen": "127.0.0.1", "listen_port": proxyPort}
		delete(route, "default_mark")
	}
	return marshal(obj{
		"log":       obj{"disabled": true},
		"dns":       obj{"servers": servers, "rules": dnsRules, "final": "remote-dns", "strategy": "ipv4_only"},
		"inbounds":  []obj{inbound},
		"outbounds": []obj{proxyOutbound(l, pin), {"type": "direct", "tag": "direct"}},
		"route":     route,
	})
}

func marshal(config obj) string {
	out, _ := json.Marshal(config)
	return string(out)
}

func proxyOutbound(l Link, pin string) obj {
	o := obj{"type": "vless", "tag": "proxy", "server": l.Host, "server_port": l.Port,
		"uuid": l.ID, "packet_encoding": "xudp", "domain_resolver": "direct-dns"}
	if l.Flow != "" {
		o["flow"] = l.Flow
	}
	if l.Security != "none" {
		tls := obj{"enabled": true, "server_name": l.SNI}
		if len(l.ALPN) > 0 {
			tls["alpn"] = l.ALPN
		}
		if l.Insecure {
			tls["insecure"] = true
		}
		if l.Fingerprint != "" {
			tls["utls"] = obj{"enabled": true, "fingerprint": l.Fingerprint}
		}
		if l.Security == "reality" {
			tls["reality"] = obj{"enabled": true, "public_key": l.PublicKey, "short_id": l.ShortID}
		}
		// A server with a self-made certificate: only the key the owner agreed to is accepted.
		if l.Security == "tls" && pin != "" {
			tls["certificate_public_key_sha256"] = []string{pin}
		}
		o["tls"] = tls
	}
	path := l.Path
	if path == "" {
		path = "/"
	}
	switch l.Transport {
	case "ws":
		t := obj{"type": "ws", "path": path}
		if l.HostHeader != "" {
			t["headers"] = obj{"Host": l.HostHeader}
		}
		o["transport"] = t
	case "grpc":
		o["transport"] = obj{"type": "grpc", "service_name": l.ServiceName}
	case "httpupgrade":
		o["transport"] = obj{"type": "httpupgrade", "path": path, "host": l.HostHeader}
	case "http":
		t := obj{"type": "http", "path": path}
		if l.HostHeader != "" {
			t["host"] = strings.Split(l.HostHeader, ",")
		}
		o["transport"] = t
	}
	return o
}

func itoa(i int) string { return strconv.Itoa(i) }
