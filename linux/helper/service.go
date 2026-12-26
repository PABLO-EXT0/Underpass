package main

import (
	"bufio"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"sync"
	"time"

	box "github.com/sagernet/sing-box"
)

// Request is one line from the app.
type Request struct {
	Op   string `json:"op"`
	Link string `json:"link"`
	Pin  string `json:"pin"`
	Data string `json:"data"`
	Options
}

// Reply is one line back.
type Reply struct {
	OK      bool   `json:"ok"`
	Error   string `json:"error,omitempty"`
	Version string `json:"version,omitempty"`
	// off, connecting, on, no_answer or held
	State   string `json:"state,omitempty"`
	Problem string `json:"problem,omitempty"`
	Server  string `json:"server,omitempty"`
	Seconds int64  `json:"seconds,omitempty"`
	Name    string `json:"name,omitempty"`
	CertAsk bool   `json:"cert,omitempty"`
	Trusted bool   `json:"trusted,omitempty"`
	Pin     string `json:"pin,omitempty"`
	Millis  int64  `json:"ms,omitempty"`
	Data    string `json:"data,omitempty"`
}

// The most that one request may be: room for the ad list.
const maxLine = 24 << 20

const probeURL = "http://cp.cloudflare.com/generate_204"

type daemon struct {
	stateDir string

	// Held while the tunnel is changed, one change at a time.
	work     sync.Mutex
	engine   *box.Box
	cancel   context.CancelFunc
	stopping context.CancelFunc
	owner    net.Conn

	// What status answers, never held up by a change in progress.
	mu                     sync.Mutex
	state, problem, server string
	since                  time.Time
}

func (s *daemon) set(state, problem, server string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch {
	case state == "off" || state == "connecting":
		s.since = time.Time{}
	case state == "on" && s.since.IsZero():
		s.since = time.Now()
	}
	s.state, s.problem, s.server = state, problem, server
}

func (s *daemon) status() Reply {
	s.mu.Lock()
	defer s.mu.Unlock()
	r := Reply{OK: true, State: s.state, Problem: s.problem, Server: s.server, Version: version}
	if !s.since.IsZero() {
		r.Seconds = int64(time.Since(s.since).Seconds())
	}
	return r
}

// closeEngine leaves the kill switch in place. Call with work held.
func (s *daemon) closeEngine() {
	if s.stopping != nil {
		s.stopping()
		s.stopping = nil
	}
	if s.engine != nil {
		s.engine.Close()
		s.cancel()
		s.engine = nil
	}
}

// off restores the computer's network. Call with work held.
func (s *daemon) off(problem string) {
	s.closeEngine()
	restore()
	s.owner = nil
	s.set("off", problem, "")
}

func (s *daemon) connect(c net.Conn, r Request) error {
	l, err := ParseLink(r.Link)
	if err != nil {
		return err
	}
	s.work.Lock()
	defer s.work.Unlock()
	if other, err := otherVPN(); err != nil {
		if s.engine == nil && !guardIsOn() {
			return err
		}
	} else if other != "" {
		return errors.New(vpnWords(other))
	}
	// Switching servers, or coming back after a crash: the kill switch stays up.
	held := s.engine != nil || guardIsOn()
	s.closeEngine()
	s.owner = c
	s.set("connecting", "", l.Name)
	fail := func(words string) error {
		s.closeEngine()
		if held {
			s.set("held", words+" Your traffic is held. Pick another server, or disconnect.", l.Name)
		} else {
			s.off(words)
		}
		return errors.New(words)
	}
	adblock := s.stateDir + "/adblock.srs"
	if _, err := os.Stat(adblock); err != nil {
		adblock = ""
	}
	// The engine's words can hold the server's address, so they aren't passed on or logged.
	r.Options.ownDnsmasq = ownDnsmasq()
	engine, cancel, err := startEngine(buildConfig(l, r.Options, adblock, r.Pin, 0, exists("tailscale0")))
	if err != nil {
		return fail("Couldn't start. Check the server's link, then try again.")
	}
	s.engine, s.cancel = engine, cancel
	if err := guardOn(r.HomeDirect, r.VMs); err != nil {
		return fail("Couldn't turn on the leak protection (nftables).")
	}
	if err := routesOn(); err != nil {
		return fail("Couldn't set up the computer's routes.")
	}
	held = true
	ctx, stop := context.WithCancel(context.Background())
	s.stopping = stop
	go s.watch(ctx, l, r.Pin)
	go s.keep(ctx, r.HomeDirect, r.VMs, exists("tailscale0"))
	return nil
}

// watch checks through the tunnel that the server answers, and if not, why.
func (s *daemon) watch(ctx context.Context, l Link, pin string) {
	client := &http.Client{
		Timeout:       7 * time.Second,
		Transport:     &http.Transport{DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	misses := 0
	wait := time.Second
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		ok := false
		if res, err := client.Get(probeURL); err == nil {
			ok = res.StatusCode == 204
			res.Body.Close()
		}
		wait = 15 * time.Second
		if ok {
			misses = 0
		} else {
			misses++
			if misses == 1 {
				wait = 3 * time.Second
			}
		}
		why := ""
		if misses == 2 && l.certApplies() {
			if seen, err := inspect(l, true); err == nil {
				if pin != "" && seen.Pin != pin {
					why = "The server's key has changed. If you didn't change it, don't trust it. Traffic is held."
				} else if pin == "" && !seen.Trusted {
					why = "The server's certificate needs your OK: disconnect, then connect."
				}
			}
		}
		// Another VPN that started since takes the traffic, which the kill switch then stops.
		if !ok {
			if other, err := otherVPN(); err == nil && other != "" {
				why = vpnWords(other)
			}
		}
		// Under the lock, so a disconnect can't be followed by a late "on".
		s.work.Lock()
		if ctx.Err() == nil {
			if ok {
				s.set("on", "", l.Name)
			} else if misses >= 2 {
				s.set("no_answer", why, l.Name)
			}
		}
		s.work.Unlock()
	}
}

// keep puts the kill switch and the routes back when something else removed them,
// such as a firewall or network service that restarted.
func (s *daemon) keep(ctx context.Context, home, vms, tailnet bool) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
		s.work.Lock()
		if ctx.Err() == nil {
			// Tailscale that started or stopped since needs other rules.
			changed := exists("tailscale0") != tailnet
			if changed || !guardIsOn() {
				if guardOn(home, vms) == nil {
					tailnet = exists("tailscale0")
				}
			}
			if changed || !routesIntact() {
				routesOn()
			}
		}
		s.work.Unlock()
	}
}

// key is kept where only root can read it, so a copy of the home folder can't open the saved servers.
func (s *daemon) key() (cipher.AEAD, error) {
	path := s.stateDir + "/key"
	k, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		k = make([]byte, 32)
		if _, err = rand.Read(k); err == nil {
			err = writeFile(path, k, 0o600)
		}
	}
	if err != nil || len(k) != 32 {
		return nil, errors.New("The key for your saved servers can't be read.")
	}
	block, err := aes.NewCipher(k)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func (s *daemon) seal(data string, open bool) (string, error) {
	s.work.Lock()
	defer s.work.Unlock()
	aead, err := s.key()
	if err != nil {
		return "", err
	}
	in, err := base64.StdEncoding.DecodeString(data)
	if err != nil {
		return "", errors.New("Damaged data.")
	}
	n := aead.NonceSize()
	if open {
		if len(in) < n {
			return "", errors.New("Your saved servers can't be read.")
		}
		out, err := aead.Open(nil, in[:n], in[n:], nil)
		if err != nil {
			return "", errors.New("Your saved servers can't be read.")
		}
		return base64.StdEncoding.EncodeToString(out), nil
	}
	nonce := make([]byte, n)
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(aead.Seal(nonce, nonce, in, nil)), nil
}

func (s *daemon) answer(c net.Conn, r Request) Reply {
	problem := func(err error) Reply { return Reply{Error: err.Error(), Version: version} }
	switch r.Op {
	case "status":
		return s.status()
	case "connect":
		if err := s.connect(c, r); err != nil {
			return problem(err)
		}
		return s.status()
	case "disconnect":
		s.work.Lock()
		defer s.work.Unlock()
		s.off("")
		return s.status()
	case "parse", "look", "ping":
		l, err := ParseLink(r.Link)
		if err != nil {
			return problem(err)
		}
		if r.Op == "parse" {
			return Reply{OK: true, Name: l.Name, CertAsk: l.certApplies()}
		}
		around := guardIsOn()
		if r.Op == "ping" {
			ms, err := ping(l, around)
			if err != nil {
				return problem(errors.New("no answer"))
			}
			return Reply{OK: true, Millis: max(ms, 1)}
		}
		seen, err := inspect(l, around)
		if err != nil {
			return problem(errors.New("The server didn't answer."))
		}
		return Reply{OK: true, Trusted: seen.Trusted, Pin: seen.Pin}
	case "site":
		site, err := ParseSite(r.Data)
		if err != nil {
			return problem(err)
		}
		return Reply{OK: true, Data: site}
	case "dns":
		own, err := ParseDNS(r.Own)
		if err != nil {
			return problem(err)
		}
		var link *Link
		if r.Link != "" {
			l, err := ParseLink(r.Link)
			if err != nil {
				return problem(err)
			}
			link = &l
		}
		if err := checkDNS(own, link, r.Pin, true); err != nil {
			through := ""
			if link != nil {
				through = " through your server"
			}
			return problem(errors.New("That DNS didn't answer" + through + ", so nothing was changed. Check the address."))
		}
		return Reply{OK: true, Name: own.kind()}
	case "seal", "open":
		data, err := s.seal(r.Data, r.Op == "open")
		if err != nil {
			return problem(err)
		}
		return Reply{OK: true, Data: data}
	case "adlist":
		list, err := base64.StdEncoding.DecodeString(r.Data)
		// The start of a compiled rule set.
		if err != nil || len(list) < 4 || string(list[:3]) != "SRS" {
			return problem(errors.New("That isn't an ad list."))
		}
		s.work.Lock()
		defer s.work.Unlock()
		if err := writeFile(s.stateDir+"/adblock.srs", list, 0o600); err != nil {
			return problem(errors.New("Couldn't save the ad list."))
		}
		return Reply{OK: true}
	}
	return problem(errors.New("Unknown request."))
}

func (s *daemon) serve(c net.Conn) {
	defer func() {
		c.Close()
		// The app closed or crashed: put the network back.
		s.work.Lock()
		defer s.work.Unlock()
		if s.owner == c {
			s.off("")
		}
	}()
	lines := bufio.NewScanner(c)
	lines.Buffer(make([]byte, 64<<10), maxLine)
	out := json.NewEncoder(c)
	for lines.Scan() {
		var r Request
		var reply Reply
		if err := json.Unmarshal(lines.Bytes(), &r); err != nil {
			reply = Reply{Error: "Unreadable request.", Version: version}
		} else {
			reply = s.answer(c, r)
		}
		c.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if out.Encode(reply) != nil {
			return
		}
	}
	if err := lines.Err(); err != nil && err != io.EOF {
		return
	}
}

func writeFile(path string, data []byte, mode os.FileMode) error {
	temp := path + ".new"
	os.Remove(temp)
	f, err := os.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return err
	}
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	return os.Rename(temp, path)
}
