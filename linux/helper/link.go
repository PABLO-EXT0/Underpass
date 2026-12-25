package main

import (
	"errors"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

// Link is a server, read from a vless:// link. The same rules as the Android app's Link.kt.
// Never log or show anything but Name.
type Link struct {
	Name, ID, Host                string
	Port                          int
	Transport, Security, SNI      string
	ALPN                          []string
	Fingerprint, Flow             string
	PublicKey, ShortID            string
	Path, HostHeader, ServiceName string
	Insecure                      bool
}

var (
	transports   = map[string]bool{"tcp": true, "ws": true, "grpc": true, "httpupgrade": true, "http": true}
	fingerprints = map[string]bool{"chrome": true, "firefox": true, "edge": true, "safari": true, "360": true, "qq": true, "ios": true, "android": true, "random": true, "randomized": true}
	userID       = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
	hostName     = regexp.MustCompile(`^[0-9A-Za-z._:-]{1,253}$`)
)

// ParseLink's errors are words for the screen.
func ParseLink(text string) (Link, error) {
	var l Link
	s := strings.TrimSpace(text)
	if len(s) < 8 || !strings.EqualFold(s[:8], "vless://") {
		return l, errors.New("That isn't a vless:// link.")
	}
	if len(s) > 4096 {
		return l, errors.New("That link is too long.")
	}
	// Names often hold spaces and emoji, so the name is cut off first.
	s, label, _ := strings.Cut(s, "#")
	rest := s[8:]
	rest, query, _ := strings.Cut(rest, "?")
	rest, _, _ = strings.Cut(rest, "/")
	id, address, found := strings.Cut(rest, "@")
	damaged := errors.New("That link is damaged. Copy it again.")
	if !found {
		return l, damaged
	}
	if !userID.MatchString(id) {
		return l, errors.New("The link has no valid user ID. Copy it again.")
	}
	u, err := url.Parse("vless://" + address)
	if err != nil || !hostName.MatchString(u.Hostname()) {
		return l, damaged
	}
	port, err := strconv.Atoi(u.Port())
	if err != nil || port < 1 || port > 65535 {
		return l, errors.New("The link has no port.")
	}
	q := map[string]string{}
	for _, pair := range strings.Split(query, "&") {
		if k, v, ok := strings.Cut(pair, "="); ok {
			q[k] = decode(v)
		}
	}
	or := func(a, b string) string {
		if a != "" {
			return a
		}
		return b
	}
	cut := func(s string) string { return trim(s, 20) }

	transport := strings.ToLower(or(q["type"], "tcp"))
	switch transport {
	case "raw":
		transport = "tcp"
	case "h2":
		transport = "http"
	}
	if !transports[transport] {
		return l, errors.New(`Underpass can't use the "` + cut(transport) + `" connection type yet.`)
	}
	if transport == "tcp" && or(q["headerType"], "none") != "none" {
		return l, errors.New("Underpass can't use HTTP header disguise yet.")
	}
	security := or(strings.ToLower(q["security"]), "none")
	if security != "none" && security != "tls" && security != "reality" {
		return l, errors.New(`Underpass can't use "` + cut(security) + `" security.`)
	}
	if or(q["encryption"], "none") != "none" {
		return l, errors.New("Underpass can't use VLESS encryption yet.")
	}
	flow := q["flow"]
	if flow != "" && flow != "xtls-rprx-vision" {
		return l, errors.New("Underpass can't use that flow setting.")
	}
	fp := strings.ToLower(q["fp"])
	if security == "reality" && q["pbk"] == "" {
		return l, errors.New("The link is missing its Reality key.")
	}
	if !fingerprints[fp] {
		fp = ""
		if security == "reality" {
			fp = "chrome"
		}
	}
	var alpn []string
	for _, a := range strings.Split(q["alpn"], ",") {
		if a = strings.TrimSpace(a); a != "" {
			alpn = append(alpn, a)
		}
	}
	yes := func(v string) bool { return v == "1" || v == "true" }
	host := u.Hostname()
	return Link{
		Name: or(trim(strings.TrimSpace(decode(label)), 60), "My server"),
		ID:   id, Host: host, Port: port, Transport: transport, Security: security,
		SNI:  or(or(q["sni"], q["peer"]), host),
		ALPN: alpn, Fingerprint: fp, Flow: flow, PublicKey: q["pbk"], ShortID: q["sid"],
		Path: q["path"], HostHeader: q["host"], ServiceName: q["serviceName"],
		Insecure: yes(q["allowInsecure"]) || yes(q["insecure"]),
	}, nil
}

// A plus stays a plus: paths and keys may hold one.
func decode(s string) string {
	if d, err := url.PathUnescape(s); err == nil {
		return d
	}
	return s
}

func trim(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

// certApplies: Reality proves the server its own way, and "insecure" links ask for no check.
func (l Link) certApplies() bool { return l.Security == "tls" && !l.Insecure }
