package main

// The owner's own DNS and the sites that go around the VPN. The same rules as the Android app's Dns.kt.

import (
	"context"
	"errors"
	"net"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	mDNS "github.com/miekg/dns"
	"github.com/sagernet/sing-box/adapter"
	"github.com/sagernet/sing/service"
)

// DNS is a server that the owner typed. The address can say who they are: never log or show it.
type DNS struct {
	Type, Host string
	Port       int
	Path       string
}

func (d DNS) kind() string {
	switch d.Type {
	case "udp":
		return "plain DNS"
	case "tls":
		return "DNS over TLS"
	case "https":
		return "DNS over HTTPS"
	}
	return "DNS over QUIC"
}

// home: on the home network, where the server can't reach it.
func (d DNS) home() bool {
	ip := net.ParseIP(d.Host)
	return ip != nil && ip.IsPrivate()
}

var domainName = regexp.MustCompile(`^([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$`)

func isDomain(s string) bool { return len(s) <= 253 && domainName.MatchString(s) }

func isIPv4(s string) bool {
	ip := net.ParseIP(s)
	return ip != nil && ip.To4() != nil && !strings.Contains(s, ":")
}

// ParseDNS's errors are words for the screen.
func ParseDNS(text string) (DNS, error) {
	var d DNS
	bad := errors.New("That doesn't look like a DNS address.")
	s := strings.TrimSpace(text)
	if s == "" || len(s) > 300 || strings.ContainsAny(s, " \t\r\n") {
		return d, bad
	}
	scheme, rest, found := strings.Cut(s, "://")
	if !found {
		scheme, rest = "", s
	}
	scheme = strings.ToLower(scheme)
	switch scheme {
	case "", "udp", "tls", "quic", "https":
	default:
		return d, errors.New("Start it with https://, tls:// or quic://, or type just the name.")
	}
	u, err := url.Parse("x://" + rest)
	if err != nil || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Hostname() == "" {
		return d, bad
	}
	if strings.Contains(u.Hostname(), ":") {
		return d, errors.New("IPv6 addresses aren't supported yet.")
	}
	d.Host = strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	if !isIPv4(d.Host) && !isDomain(d.Host) {
		return d, bad
	}
	d.Type = scheme
	if d.Type == "" {
		d.Type = "tls"
		if isIPv4(d.Host) {
			d.Type = "udp"
		}
	}
	path := u.EscapedPath()
	if d.Type != "https" && path != "" && path != "/" {
		return d, bad
	}
	d.Port = map[string]int{"udp": 53, "tls": 853, "quic": 853, "https": 443}[d.Type]
	if p := u.Port(); p != "" {
		if d.Port, err = strconv.Atoi(p); err != nil || d.Port < 1 || d.Port > 65535 {
			return d, bad
		}
	}
	if d.Type == "https" {
		d.Path = path
		if len(path) < 2 {
			d.Path = "/dns-query"
		}
	}
	return d, nil
}

// ParseSite is what is saved for a website or address that goes around the VPN.
func ParseSite(text string) (string, error) {
	bad := errors.New("Type a website, such as example.com, or an IP address.")
	s := strings.ToLower(strings.TrimSpace(text))
	if s == "" || len(s) > 500 || strings.ContainsAny(s, " \t\r\n") {
		return "", bad
	}
	if _, after, found := strings.Cut(s, "://"); found {
		s = after
	}
	if address, bits, found := strings.Cut(s, "/"); found && isIPv4(address) && bits != "" {
		if n, err := strconv.Atoi(bits); err != nil || n < 8 || n > 32 {
			return "", errors.New("A range ends in /8 to /32.")
		}
		return s, nil
	}
	if i := strings.IndexAny(s, "/?#:"); i >= 0 {
		s = s[:i]
	}
	s = strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(s, "*."), "www."), ".")
	if !isIPv4(s) && !isDomain(s) {
		return "", bad
	}
	return s, nil
}

// dnsServers is the one asked through detour, and "direct-dns" for what is done
// without the server. The owner's own DNS may only answer them, so it is never used for that.
func dnsServers(own *DNS, choice, detour string) []obj {
	direct := choice
	remote := obj{"type": "udp", "tag": "remote-dns", "server": choice}
	var boot obj
	if own != nil {
		direct = "1.1.1.1"
		remote = obj{"type": own.Type, "tag": "remote-dns", "server": own.Host, "server_port": own.Port}
		if own.Type == "https" {
			remote["path"] = own.Path
		}
		// Its name is looked up through the server too: it can say who the owner is.
		if !isIPv4(own.Host) {
			remote["domain_resolver"] = "boot-dns"
			boot = obj{"type": "udp", "tag": "boot-dns", "server": "1.1.1.1"}
		}
	}
	if (own == nil || !own.home()) && detour != "" {
		remote["detour"] = detour
	}
	servers := []obj{remote, {"type": "udp", "tag": "direct-dns", "server": direct}}
	if boot != nil {
		if detour != "" {
			boot["detour"] = detour
		}
		servers = append(servers, boot)
	}
	return servers
}

// checkDNS starts an engine with no way in, asks its DNS one question, through
// the server when there is one, and closes it.
func checkDNS(own DNS, link *Link, pin string, mark bool) error {
	outbounds := []obj{{"type": "direct", "tag": "direct"}}
	detour := ""
	if link != nil {
		outbounds = append(outbounds, proxyOutbound(*link, pin))
		detour = "proxy"
	}
	route := obj{"final": "direct", "default_domain_resolver": "direct-dns"}
	if mark {
		route["default_mark"] = engineMark
	}
	config := marshal(obj{
		"log":       obj{"disabled": true},
		"dns":       obj{"servers": dnsServers(&own, "1.1.1.1", detour), "final": "remote-dns", "strategy": "ipv4_only"},
		"outbounds": outbounds,
		"route":     route,
	})
	ctx, engine, cancel, err := newEngine(config)
	if err != nil {
		return err
	}
	defer cancel()
	defer engine.Close()
	question := new(mDNS.Msg)
	question.SetQuestion("example.com.", mDNS.TypeA)
	ctx, stop := context.WithTimeout(ctx, 12*time.Second)
	defer stop()
	answer, err := service.FromContext[adapter.DNSRouter](ctx).Exchange(ctx, question, adapter.DNSQueryOptions{})
	if err != nil {
		return err
	}
	if answer.Rcode != mDNS.RcodeSuccess || len(answer.Answer) == 0 {
		return errors.New("no answer")
	}
	return nil
}
