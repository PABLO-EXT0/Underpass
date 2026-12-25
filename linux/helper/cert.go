package main

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"net"
	"syscall"
	"time"
)

// dialer goes around the tunnel when asked to, which takes root. Names are then
// looked up at Cloudflare over the same marked path.
func dialer(around bool) *net.Dialer {
	d := &net.Dialer{Timeout: 8 * time.Second}
	if !around {
		return d
	}
	mark := func(_, _ string, c syscall.RawConn) error {
		var err error
		if e := c.Control(func(fd uintptr) {
			err = syscall.SetsockoptInt(int(fd), syscall.SOL_SOCKET, syscall.SO_MARK, engineMark)
		}); e != nil {
			return e
		}
		return err
	}
	d.Control = mark
	d.Resolver = &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
		plain := net.Dialer{Timeout: 5 * time.Second, Control: mark}
		return plain.DialContext(ctx, network, "1.1.1.1:53")
	}}
	return d
}

// Seen is a server's certificate. Trusted: it passes the normal check. Pin: its public key.
type Seen struct {
	Trusted bool   `json:"trusted"`
	Pin     string `json:"pin"`
}

// inspect sends nothing but the TLS greeting, as the Android app's Cert.kt does.
func inspect(l Link, around bool) (Seen, error) {
	raw, err := dialer(around).Dial("tcp4", net.JoinHostPort(l.Host, itoa(l.Port)))
	if err != nil {
		return Seen{}, err
	}
	defer raw.Close()
	raw.SetDeadline(time.Now().Add(8 * time.Second))
	// Accepts anything, only to read it: nothing is sent over this connection.
	c := tls.Client(raw, &tls.Config{ServerName: l.SNI, InsecureSkipVerify: true})
	if err := c.Handshake(); err != nil {
		return Seen{}, err
	}
	chain := c.ConnectionState().PeerCertificates
	if len(chain) == 0 {
		return Seen{}, errors.New("no certificate")
	}
	between := x509.NewCertPool()
	for _, cert := range chain[1:] {
		between.AddCert(cert)
	}
	_, verify := chain[0].Verify(x509.VerifyOptions{DNSName: l.SNI, Intermediates: between})
	sum := sha256.Sum256(chain[0].RawSubjectPublicKeyInfo)
	return Seen{Trusted: verify == nil, Pin: base64.StdEncoding.EncodeToString(sum[:])}, nil
}

// ping is how long the server takes to accept a connection.
func ping(l Link, around bool) (int64, error) {
	d := dialer(around)
	d.Timeout = 5 * time.Second
	from := time.Now()
	c, err := d.Dial("tcp4", net.JoinHostPort(l.Host, itoa(l.Port)))
	if err != nil {
		return 0, err
	}
	c.Close()
	return time.Since(from).Milliseconds(), nil
}
