package main

import (
	"strings"
	"testing"
)

const testID = "00000000-1111-2222-3333-444444444444"

func TestParseLink(t *testing.T) {
	l, err := ParseLink("  vless://" + testID + "@vpn.example.com:443?type=tcp&security=tls&sni=a.example.org&alpn=h2%2Chttp%2F1.1&fp=ios#My%20server 🚇")
	if err != nil {
		t.Fatal(err)
	}
	if l.Name != "My server 🚇" || l.Host != "vpn.example.com" || l.Port != 443 || l.SNI != "a.example.org" ||
		strings.Join(l.ALPN, ",") != "h2,http/1.1" || l.Fingerprint != "ios" || !l.certApplies() {
		t.Fatalf("read wrong: %+v", l)
	}
	if v6, err := ParseLink("vless://" + testID + "@[2001:db8::1]:8443"); err != nil || v6.Host != "2001:db8::1" || v6.Security != "none" {
		t.Fatalf("IPv6: %v", err)
	}
	for _, bad := range []string{
		"", "https://example.com", "vless://nobody@example.com:443", "vless://" + testID + "@example.com",
		"vless://" + testID + "@example.com:70000", "vless://" + testID + "@exa mple.com:443",
		"vless://" + testID + "@example.com:443?type=quic", "vless://" + testID + "@example.com:443?security=reality",
		"vless://" + testID + "@example.com:443?flow=nope", "vless://" + testID + "@example.com:443?" + strings.Repeat("a", 4096),
	} {
		if _, err := ParseLink(bad); err == nil {
			t.Errorf("accepted %.60q", bad)
		}
	}
}

// Every kind of link must make settings the engine accepts, with the parts built in.
func TestEngineTakesTheSettings(t *testing.T) {
	for _, query := range []string{
		"security=none", "security=tls&fp=chrome&alpn=h2", "security=tls&allowInsecure=1",
		"security=reality&pbk=jNXHt1yRo0vDuchQlIP6Z0ZvjT3KtzVI-T4E7RoLJS0&sid=ab&flow=xtls-rprx-vision",
		"type=ws&path=%2Fa&host=b.example.com", "type=grpc&serviceName=x&security=tls",
		"type=httpupgrade&path=%2Fa", "type=http&host=a.example.com%2Cb.example.com&security=tls",
	} {
		l, err := ParseLink("vless://" + testID + "@127.0.0.1:443?" + query)
		if err != nil {
			t.Fatal(query, err)
		}
		// As a local proxy, which needs no root.
		engine, cancel, err := startEngine(buildConfig(l, Options{BlockAds: true, DNS: "8.8.8.8", HomeDirect: true}, "", "", 23456, true))
		if err != nil {
			t.Fatal(query, err)
		}
		engine.Close()
		cancel()
	}
}

func TestUnknownDNSIsNotUsed(t *testing.T) {
	l, _ := ParseLink("vless://" + testID + "@vpn.example.com:443")
	if c := buildConfig(l, Options{DNS: "6.6.6.6"}, "", "", 0, false); strings.Contains(c, "6.6.6.6") {
		t.Fatal("took a DNS server that isn't offered")
	}
}

func TestSwitchingBlockingOffAlsoStopsAdGuardsDNSBlocking(t *testing.T) {
	l, err := ParseLink("vless://00000000-1111-2222-3333-444444444444@vpn.example.com:443?security=tls")
	if err != nil {
		t.Fatal(err)
	}
	on := buildConfig(l, Options{BlockAds: true, DNS: "94.140.14.14"}, "/x.srs", "", 0, false)
	off := buildConfig(l, Options{DNS: "94.140.14.14"}, "/x.srs", "", 0, false)
	if !strings.Contains(on, `"94.140.14.14"`) || !strings.Contains(on, "adblock") {
		t.Fatal("blocking on: not blocking")
	}
	if strings.Contains(off, `"94.140.14.14"`) || !strings.Contains(off, `"94.140.14.140"`) || strings.Contains(off, "adblock") {
		t.Fatal("blocking off: still blocking")
	}
}

func TestKillSwitch(t *testing.T) {
	away := guardRules(false, false, false)
	if strings.Contains(away, "192.168.0.0/16") || strings.Contains(away, "tailscale") {
		t.Fatal("lets the home network or Tailscale through when not asked to")
	}
	home := guardRules(true, true, false)
	if strings.Index(home, "th dport 53 reject") > strings.Index(home, "192.168.0.0/16") {
		t.Fatal("names could be asked from the router")
	}
}

func TestOwnDNSAndSites(t *testing.T) {
	for text, want := range map[string]DNS{
		"abc.dns.example.com":                   {"tls", "abc.dns.example.com", 853, ""},
		"https://dns.example.com/dns-query/abc": {"https", "dns.example.com", 443, "/dns-query/abc"},
		"quic://dns.example.com:784":            {"quic", "dns.example.com", 784, ""},
		"192.168.1.2":                           {"udp", "192.168.1.2", 53, ""},
	} {
		if got, err := ParseDNS(text); err != nil || got != want {
			t.Error(text, got, err)
		}
	}
	for _, bad := range []string{"", "dns", "sdns://abc", "https://u@dns.example.com", "tls://dns.example.com/x", "2001:db8::1"} {
		if _, err := ParseDNS(bad); err == nil {
			t.Error("accepted", bad)
		}
	}
	for text, want := range map[string]string{"https://www.Example.com/p?x": "example.com", "*.example.com": "example.com", "192.0.2.7:8": "192.0.2.7", "10.1.0.0/16": "10.1.0.0/16"} {
		if got, err := ParseSite(text); err != nil || got != want {
			t.Error(text, got, err)
		}
	}
	l, err := ParseLink("vless://00000000-1111-2222-3333-444444444444@vpn.example.com:443?security=tls")
	if err != nil {
		t.Fatal(err)
	}
	// The engine takes every kind, with sites and programs excepted.
	for _, own := range []string{"a.dns.example.com", "https://dns.example.com/q", "quic://dns.example.com", "192.168.1.2"} {
		c := buildConfig(l, Options{BlockAds: true, DNS: "own", Own: own, Sites: []string{"example.org", "192.0.2.0/24"}, Programs: []string{"curl"}}, "", "", 23457, false)
		engine, cancel, err := startEngine(c)
		if err != nil {
			t.Fatal(own, err)
		}
		engine.Close()
		cancel()
	}
}

func TestVirtualMachines(t *testing.T) {
	if off := guardRules(true, false, false); strings.Contains(off, "virbr") || strings.Contains(off, "prerouting") {
		t.Error("machines are let around the tunnel with the switch off:\n" + off)
	}
	on := guardRules(true, false, true)
	for _, want := range []string{`iifname "virbr*" meta mark set 0x5550`, `iifname "vmnet*" meta mark set 0x5550`, `oifname "virbr*" accept`} {
		if !strings.Contains(on, want) {
			t.Error("missing " + want + ":\n" + on)
		}
	}
	l := Link{Host: "example.org", Port: 443, ID: "x", Security: "none", Transport: "tcp"}
	if c := buildConfig(l, Options{DNS: "1.1.1.1"}, "", "", 0, false); strings.Contains(c, "qemu") || strings.Contains(c, "dnsmasq") {
		t.Error("machines' programs are excepted with the switch off")
	}
	if c := buildConfig(l, Options{DNS: "1.1.1.1", VMs: true}, "", "", 0, false); !strings.Contains(c, "qemu") || !strings.Contains(c, "dnsmasq") {
		t.Error("machines' programs aren't excepted")
	}
	// A dnsmasq that serves the whole computer keeps its lookups in the tunnel.
	if c := buildConfig(l, Options{DNS: "1.1.1.1", VMs: true, ownDnsmasq: true}, "", "", 0, false); strings.Contains(c, "dnsmasq") {
		t.Error("the computer's own dnsmasq was excepted")
	}
}
